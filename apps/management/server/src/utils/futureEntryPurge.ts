/* ========================================================================
   GELECEK TARİHLİ PUANTAJLARIN TEMİZLİĞİ
   Gelecek gün kuralı devreye girmeden önce ileri tarihlere girilmiş
   puantaj günlerini siler ve silinenleri Excel'e döker. Tek seferliktir;
   kural artık yeni gelecek tarihli girişe izin vermez.

   Güvenlik:
   - Önizleme (apply=false) READ ONLY transaction'da çalışır; PostgreSQL
     bu bağlantıdan gelen her yazmayı reddeder.
   - Uygulama tek transaction'dır (REPEATABLE READ). Aşağıdakilerden biri
     tutmazsa hata fırlatılır ve hiçbir şey silinmez:
       * kilitlenen, raporlanan ve silinen satırlar birebir aynı olmalı
       * bugün ve öncesindeki günlerin parmak izi silmeden önce ve sonra
         aynı olmalı (sayı + tüm alanların md5 toplamı)
       * silmeden sonra gelecek tarihli gün kalmamalı
   - Excel önce geçici dosyaya transaction içinde yazılır, commit başarılı
     olunca asıl adına taşınır. Böylece "UYGULANDI" yazan bir dosya ancak
     silme gerçekten kalıcı olduysa ortaya çıkar.
   ======================================================================== */
import { promises as fs } from 'node:fs';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE } from '@timesheet/shared';
import { db } from '../config/database.js';
import { timesheetRepo } from '../repositories/timesheetRepo.js';
import * as userRepo from '../repositories/userRepo.js';
import { createAuditLog, SYSTEM_SCRIPT_ACTOR, truncateChanges } from './auditLogger.js';
import {
  buildFutureEntryPurgeWorkbook,
  formatDayTR,
  formatPeriodName,
  groupByEmployeePeriod,
} from './excel/futureEntryPurgeReport.js';
import type { FutureEntryReportRow, FutureEntryResponsible } from './excel/futureEntryPurgeReport.js';

export interface FutureEntryPurgeOptions {
  /** 'YYYY-MM-DD' — bundan SONRAKİ günler silinir */
  today: string;
  /** false: yalnızca önizleme Excel'i, hiçbir şey silinmez */
  apply: boolean;
  outputPath: string;
  generatedAt?: Date;
}

export interface FutureEntryPurgeResult {
  applied: boolean;
  dayCount: number;
  employeeCount: number;
  keptDayCount: number;
  outputPath: string;
}

/** İki id kümesi birebir aynı değilse hata fırlatır (silme geri alınır). */
function assertSameIds(label: string, expected: string[], actual: string[]): void {
  const expectedSet = new Set(expected);
  const same = expected.length === actual.length
    && actual.length === new Set(actual).size
    && actual.every((id) => expectedSet.has(id));
  if (!same) {
    throw new Error(`${label}: beklenen ${expected.length} satır, bulunan ${actual.length} — işlem geri alındı`);
  }
}

function toReportRows(
  details: Awaited<ReturnType<typeof timesheetRepo.getFutureDayDetails>>,
  responsibles: Awaited<ReturnType<typeof userRepo.getResponsiblesByUnitIds>>,
): FutureEntryReportRow[] {
  const byUnit = new Map<string, FutureEntryResponsible[]>();
  for (const r of responsibles) {
    const list = byUnit.get(r.unitId) ?? [];
    list.push({ username: r.username, status: r.status });
    byUnit.set(r.unitId, list);
  }
  return details.map((d) => ({
    employeeId: d.employeeId,
    firstName: d.firstName,
    lastName: d.lastName,
    tcNo: d.tcNo,
    isActive: d.isActive,
    unitName: d.unitName,
    locationName: d.locationName,
    periodYear: d.periodYear,
    periodMonth: d.periodMonth,
    periodIsDeleted: d.periodIsDeleted,
    day: d.day,
    markerCode: d.markerCode,
    note: d.note,
    responsibles: byUnit.get(d.unitId) ?? [],
  }));
}

export async function runFutureEntryPurge(options: FutureEntryPurgeOptions): Promise<FutureEntryPurgeResult> {
  const { today, apply, outputPath, generatedAt = new Date() } = options;
  const tempPath = `${outputPath}.tmp-${process.pid}`;

  try {
    const result = await db.transaction(async (tx) => {
      const before = await timesheetRepo.getKeptDaysFingerprint(tx, today);
      // Uygulamada satırlar önce kilitlenir: rapor ile silme arasında değişemez
      const lockedIds = apply ? await timesheetRepo.lockFutureDays(tx, today) : null;

      const details = await timesheetRepo.getFutureDayDetails(tx, today);
      const unitIds = [...new Set(details.map((d) => d.unitId))];
      const responsibles = await userRepo.getResponsiblesByUnitIds(tx, unitIds);
      const rows = toReportRows(details, responsibles);
      const reportedIds = details.map((d) => d.dayId);
      const employeeCount = new Set(rows.map((r) => r.employeeId)).size;

      if (apply && lockedIds && reportedIds.length > 0) {
        assertSameIds('Kilitlenen ve raporlanan satırlar farklı', lockedIds, reportedIds);

        const deletedIds = await timesheetRepo.deleteFutureDays(tx, today);
        assertSameIds('Silinen ve raporlanan satırlar farklı', reportedIds, deletedIds);

        const changes = groupByEmployeePeriod(rows).flatMap((group) => {
          const first = group[0];
          if (!first) return [];
          return [`${first.firstName} ${first.lastName} (${first.unitName}, ${formatPeriodName(first.periodYear, first.periodMonth, first.periodIsDeleted)}): `
            + `${group.length} gün — ${group.map((r) => formatDayTR(r.day)).join(', ')}`];
        });
        // createAuditLog hatayı yutar ama başarısız INSERT transaction'ı bozar;
        // aşağıdaki parmak izi sorgusu bu durumda hata verir ve her şey geri alınır.
        await createAuditLog(tx, {
          action: AUDIT_ACTION.TIMESHEET_FUTURE_PURGE,
          actor: SYSTEM_SCRIPT_ACTOR,
          entityType: AUDIT_ENTITY_TYPE.TIMESHEET,
          summary: `${formatDayTR(today)} tarihinden sonraki günlere girilmiş ${deletedIds.length} puantaj günü silindi (${employeeCount} çalışan).`,
          changes: truncateChanges(changes, 50),
          metadata: { today, deletedDayCount: deletedIds.length, employeeCount },
        });

        const after = await timesheetRepo.getKeptDaysFingerprint(tx, today);
        if (after.count !== before.count || after.hash !== before.hash) {
          throw new Error(
            `Bugün ve öncesindeki kayıtlar değişti (önce ${before.count}, sonra ${after.count}) — işlem geri alındı`,
          );
        }
        const remaining = await timesheetRepo.lockFutureDays(tx, today);
        if (remaining.length > 0) {
          throw new Error(`Silmeden sonra ${remaining.length} gelecek tarihli gün kaldı — işlem geri alındı`);
        }
      }

      const workbook = buildFutureEntryPurgeWorkbook(rows, { generatedAt, today, applied: apply });
      // Dosya yazılamazsa transaction da geri alınır
      await workbook.xlsx.writeFile(tempPath);

      return { applied: apply, dayCount: rows.length, employeeCount, keptDayCount: before.count };
    }, { isolationLevel: 'repeatable read', accessMode: apply ? 'read write' : 'read only' });

    await fs.rename(tempPath, outputPath);
    return { ...result, outputPath };
  } catch (err) {
    // Commit olmadıysa yarım dosya kalmasın
    await fs.rm(tempPath, { force: true });
    throw err;
  }
}
