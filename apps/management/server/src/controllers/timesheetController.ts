/* ========================================================================
   TIMESHEET CONTROLLER (PUANTAJ YÖNETİMİ)
   Puantaj listeleme, toplu kaydetme, dönem kilitleme ve dönem yönetimi.
   ======================================================================== */
import type { Request, Response } from 'express';
import { db, withDrizzleTransaction } from '../config/database.js';
import { formatPeriodLabel } from '../utils/dateUtils.js';
import { clock } from '../utils/clock.js';
import { createAuditLog, buildActor, truncateChanges } from '../utils/auditLogger.js';
import {
  AUDIT_ACTION, AUDIT_ENTITY_TYPE, PAID_CODES, isAdminRole,
  addDays, getWeekStart, getWeekEnd, getDayEditability, findWeeklyLimitIncreases,
  formatWeekRangeLabel, describeWeekUsage, DAY_LOCK_REASON,
} from '@timesheet/shared';
import type { MarkerCode, TimesheetSaveType, TimesheetRuleContext, DayMark, UserRole } from '@timesheet/shared';
import { asyncHandler } from '../middlewares/asyncHandler.js';
import { badRequest, forbidden, notFound, locked } from '../utils/AppError.js';
import { buildPagination } from '../utils/pagination.js';
import { periodRepo } from '../repositories/periodRepo.js';
import { timesheetRepo } from '../repositories/timesheetRepo.js';
import type { DayRange } from '../repositories/timesheetRepo.js';
import { settings } from '../../database/schema.js';
import type { TimesheetDayInsert, PeriodRow } from '../../database/schema.js';
import type { DbExecutor } from '../types/db.js';

// ======================== ORTAK YARDIMCILAR ========================

/** Hata mesajlarında listelenecek en fazla öğe; fazlası "ve N … daha" olarak özetlenir. */
const MESSAGE_LIST_LIMIT = 5;

function summarizeList(items: string[], unit: string): string {
  const shown = items.slice(0, MESSAGE_LIST_LIMIT).join('; ');
  const rest = items.length - MESSAGE_LIST_LIMIT;
  return rest > 0 ? `${shown}; ve ${rest} ${unit} daha` : shown;
}

/** '2026-12-22' → '22.12.2026' */
function formatDayTR(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}.${m}.${y}`;
}

/** Puantaj ekranının ve kaydetmenin ihtiyaç duyduğu sistem ayarları. */
async function readTimesheetSettings(executor: DbExecutor): Promise<{ dailyWage: number; maxWeeklyDays: number }> {
  const [row] = await executor
    .select({ dailyWage: settings.dailyWage, maxWeeklyDays: settings.maxWeeklyDays })
    .from(settings)
    .limit(1);
  // Varsayılanlar şemadaki DEFAULT değerleriyle aynı
  return { dailyWage: Number(row?.dailyWage ?? 0), maxWeeklyDays: row?.maxWeeklyDays ?? 6 };
}

// ======================== GET /timesheets ========================

type TimesheetQueryParams = {
  month: string | undefined;
  year: string | undefined;
  status: string | undefined;
  search: string | undefined;
  unitId: string | undefined;
  locationId: string | undefined;
  pageNum: number;
  limitNum: number;
  offset: number;
};

function parseTimesheetQuery(query: Request['query']): TimesheetQueryParams {
  const str = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : undefined);
  const pageNum = Math.max(1, parseInt(str('page') ?? '1', 10));
  const limitNum = Math.min(100, Math.max(1, parseInt(str('limit') ?? '50', 10)));
  return {
    month: str('month'),
    year: str('year'),
    status: str('status'),
    search: str('search'),
    unitId: str('unitId'),
    locationId: str('locationId'),
    pageNum,
    limitNum,
    offset: (pageNum - 1) * limitNum,
  };
}

type TimesheetDayEntry = { id: string; day: string; markerCode: MarkerCode; note: string | null };
type PeriodSnapshot = { id: string; year: number; month: number; startDate: string; endDate: string; isLocked: boolean };

function buildDaysMap(daysResult: { timesheetId: string; id: string; day: string; markerCode: string; note: string | null }[]): Record<string, TimesheetDayEntry[]> {
  const map: Record<string, TimesheetDayEntry[]> = {};
  for (const d of daysResult) {
    if (!map[d.timesheetId]) map[d.timesheetId] = [];
    map[d.timesheetId]!.push({ id: d.id, day: d.day, markerCode: d.markerCode as MarkerCode, note: d.note });
  }
  return map;
}

function toTimesheetRow(
  row: { employeeId: string; firstName: string; lastName: string; tcNo: string | null; ibanNo: string | null; timesheetId: string | null; unitId: string | null; unitName: string | null; locationId: string | null; locationName: string | null },
  daysMap: Record<string, TimesheetDayEntry[]>,
  period: PeriodSnapshot,
  dailyWage: number,
  outsidePeriodPaidDays: string[],
) {
  const days = row.timesheetId ? (daysMap[row.timesheetId] ?? []) : [];
  const totalWorkDays = days.filter((d) => PAID_CODES.has(d.markerCode)).length;
  return {
    employee: { id: row.employeeId, firstName: row.firstName, lastName: row.lastName, tcNo: row.tcNo, ibanNo: row.ibanNo, isActive: true, startDate: null, endDate: null },
    unit: row.unitId ? { id: row.unitId, name: row.unitName } : null,
    location: row.locationId ? { id: row.locationId, name: row.locationName } : null,
    timesheet: { id: row.timesheetId, periodId: period.id, days },
    period,
    totalWorkDays,
    totalPaidAmount: totalWorkDays * dailyWage,
    outsidePeriodPaidDays,
  };
}

/**
 * Dönemin ilk ve son haftasının dönem dışına taşan kısımları.
 * Örn. 1–31 Aralık dönemi için 30 Kasım ve 1–3 Ocak (haftalar Pazartesi başlar).
 */
function boundaryWeekRanges(period: { startDate: string; endDate: string }): DayRange[] {
  const ranges: DayRange[] = [];
  const firstWeekStart = getWeekStart(period.startDate);
  if (firstWeekStart < period.startDate) {
    ranges.push({ from: firstWeekStart, to: addDays(period.startDate, -1) });
  }
  const lastWeekEnd = getWeekEnd(period.endDate);
  if (lastWeekEnd > period.endDate) {
    ranges.push({ from: addDays(period.endDate, 1), to: lastWeekEnd });
  }
  return ranges;
}

export const getTimesheets = asyncHandler(async (req: Request, res: Response) => {
  const user = req.user;
  if (!user) throw forbidden('Yetkisiz erişim');
  const scope = req.scope;

  const { month, year, status, search, unitId, locationId, pageNum, limitNum, offset } = parseTimesheetQuery(req.query);

  // Admin dışındaki roller (Birim Sorumlusu, Birim Yöneticisi) başka birimi sorgulayamaz
  if (!isAdminRole(user.role)) {
    if ((unitId && unitId !== user.unitId) || (locationId && locationId !== user.locationId)) {
      throw forbidden('Bu birim veya yerleşkeye erişim yetkiniz yok');
    }
  }

  const { dailyWage, maxWeeklyDays } = await readTimesheetSettings(db);
  // İstemci kuralları bu bilgilerle uygular; "bugün" kullanıcının saatinden değil sunucudan gelir
  const context: TimesheetRuleContext = { today: clock.todayISO(), maxWeeklyDays };

  const emptyPage = { success: true, data: { timesheets: [], pagination: buildPagination(pageNum, limitNum, 0), context } };

  const period = await periodRepo.findActive(db, { ...(month ? { month } : {}), ...(year ? { year } : {}) });
  if (!period) { res.json(emptyPage); return; }
  if (status === 'locked' && !period.isLocked) { res.json(emptyPage); return; }
  if (status === 'unlocked' && period.isLocked) { res.json(emptyPage); return; }

  const { data: timesheetData, totalRecords } = await timesheetRepo.listWithEmployees(db, {
    periodId: period.id,
    search,
    unitId,
    locationId,
    scope,
    role: user.role,
    limit: limitNum,
    offset,
  });

  const timesheetIds = timesheetData.map((r) => r.timesheetId).filter((id): id is string => id != null);
  const daysMap = timesheetIds.length > 0
    ? buildDaysMap(await timesheetRepo.getTimesheetDays(db, timesheetIds))
    : {};

  // Ay geçişindeki haftalarda komşu dönemin ücretli günleri — istemcideki anlık sınır kontrolü için
  const outsideDays = await timesheetRepo.getPaidDaysInRanges(
    db,
    timesheetData.map((r) => r.employeeId),
    boundaryWeekRanges(period),
  );
  const outsideDaysByEmployee = new Map<string, string[]>();
  for (const d of outsideDays) {
    const list = outsideDaysByEmployee.get(d.employeeId);
    if (list) list.push(d.day);
    else outsideDaysByEmployee.set(d.employeeId, [d.day]);
  }

  const periodSnapshot: PeriodSnapshot = { id: period.id, year: period.year, month: period.month, startDate: period.startDate, endDate: period.endDate, isLocked: period.isLocked };
  const timesheets = timesheetData.map((row) =>
    toTimesheetRow(row, daysMap, periodSnapshot, dailyWage, outsideDaysByEmployee.get(row.employeeId) ?? []),
  );

  res.json({ success: true, data: { timesheets, pagination: buildPagination(pageNum, limitNum, totalRecords), context } });
});

// ======================== POST /timesheets ========================
// Gelen request body'deki puantaj girişi tipi
interface TimesheetEntry {
  employeeId: string;
  days: { markerCode: MarkerCode | null; day: string; note?: string | null | undefined }[];
}

type EmployeeInfo = { id: string; unitId: string; firstName: string; lastName: string; locationId: string };

/**
 * Gönderilen her günün yazılabilir olduğunu doğrular:
 *  - Gün seçili dönemin aralığında olmalı. Aksi halde bir aya ait gün başka
 *    dönemin puantajına kaydedilebiliyor ve haftalık sayımı bozuyordu.
 *  - Gün gelecekte olmamalı (admin dahil). Kural ortak paketteki
 *    getDayEditability'den gelir; istemci hücreleri aynı fonksiyonla kapatır.
 * Görüntüleme rolü (READ_ONLY_ROLE) buraya gelmez: route'taki
 * timesheetEditorMiddleware onu istek başında 403 ile durdurur.
 */
function assertDaysWritable(entries: TimesheetEntry[], period: PeriodRow, today: string, role: UserRole): void {
  const outOfRange = new Set<string>();
  const future = new Set<string>();

  for (const entry of entries) {
    for (const { day } of entry.days) {
      if (day < period.startDate || day > period.endDate) {
        outOfRange.add(day);
        continue;
      }
      const { editable, reason } = getDayEditability({ day, today, isPeriodLocked: period.isLocked, role });
      if (!editable && reason === DAY_LOCK_REASON.FUTURE_DAY) future.add(day);
      // PERIOD_LOCKED + düzenlenemez durum, dönem seviyesindeki kontrolde zaten reddedildi
    }
  }

  if (outOfRange.size > 0) {
    const days = [...outOfRange].sort().map(formatDayTR);
    throw badRequest(`Seçili dönemin dışındaki günlere giriş yapılamaz: ${summarizeList(days, 'gün')}`);
  }
  if (future.size > 0) {
    const days = [...future].sort().map(formatDayTR);
    throw badRequest(`Gelecek tarihlere giriş yapılamaz: ${summarizeList(days, 'gün')}`);
  }
}

/**
 * Haftalık çalışma sınırını dönemlerden bağımsız kontrol eder.
 *
 * Hafta Pazartesi–Pazar'dır ve ay sınırını aşabilir (ör. 28 Aralık – 3 Ocak).
 * Bu yüzden çalışanın değişen günlerinin haftalarındaki ücretli günleri tüm
 * (silinmemiş) dönemlerden okunur. Yalnızca sınırı aşan ve gün sayısını artıran
 * değişiklik reddedilir; kural ortak paketteki findWeeklyLimitIncreases'tir.
 * Çalışan satırları çağrıdan önce kilitlenmiş olmalıdır.
 */
async function assertWeeklyLimit(
  tx: DbExecutor,
  entries: TimesheetEntry[],
  employeeMap: Map<string, EmployeeInfo>,
  maxWeeklyDays: number,
): Promise<void> {
  const changedDays = entries.flatMap((e) => e.days.map((d) => d.day)).sort();
  const firstDay = changedDays[0];
  const lastDay = changedDays[changedDays.length - 1];
  if (!firstDay || !lastDay) return;

  const storedPaidDays = await timesheetRepo.getPaidDaysInRanges(
    tx,
    entries.map((e) => e.employeeId),
    [{ from: getWeekStart(firstDay), to: getWeekEnd(lastDay) }],
  );

  /* Gün anahtarlı harita: eski bir hatayla aynı gün iki dönemde kayıtlıysa
     iki kez sayılmaz. */
  const storedByEmployee = new Map<string, Map<string, MarkerCode>>();
  for (const row of storedPaidDays) {
    let days = storedByEmployee.get(row.employeeId);
    if (!days) {
      days = new Map();
      storedByEmployee.set(row.employeeId, days);
    }
    days.set(row.day, row.markerCode);
  }

  const toMarks = (days: Map<string, MarkerCode>): DayMark[] =>
    [...days].map(([day, markerCode]) => ({ day, markerCode }));

  const violations: string[] = [];
  for (const entry of entries) {
    const before = storedByEmployee.get(entry.employeeId) ?? new Map<string, MarkerCode>();
    const after = new Map(before);
    for (const { day, markerCode } of entry.days) {
      if (markerCode === null) after.delete(day);
      else after.set(day, markerCode);
    }

    const increases = findWeeklyLimitIncreases({ before: toMarks(before), after: toMarks(after), maxWeeklyDays });
    const emp = employeeMap.get(entry.employeeId);
    const empName = emp ? `${emp.firstName} ${emp.lastName}` : entry.employeeId;
    for (const inc of increases) {
      violations.push(
        `${empName} — ${formatWeekRangeLabel(inc.weekStart)} haftası: ${inc.afterDays.length} gün (${describeWeekUsage(inc.weekStart, inc.afterDays)})`,
      );
    }
  }

  if (violations.length > 0) {
    throw badRequest(`Haftalık çalışma sınırı (${maxWeeklyDays} gün) aşılıyor: ${summarizeList(violations, 'ihlal')}`);
  }
}

/**
 * PUANTAJ GÜNLERİNİ DİFF BAZLI (KAYIT SEVİYESİNDE) KAYDEDER VE GÜNCELLER.
 *
 * Eşzamanlı veri girişlerinde veri kaybını önlemek için şu mantık kullanılır:
 * 1. UI sadece kullanıcının değiştirdiği (eklediği, değiştirdiği veya null yaparak sildiği) günleri yollar.
 * 2. Yazmadan önce sırayla: dönem kilidi (admin aşabilir), dönem aralığı ve gelecek gün,
 *    çalışan satır kilitleri, dönemlerden bağımsız haftalık sınır.
 * 3. Sadece değişen günler için:
 *    - markerCode değeri null ise veritabanından silinir (deleteSpecificDays).
 *    - markerCode değeri geçerli bir işaretçi ise veritabanına eklenir veya güncellenir (upsertDays).
 */
export const createOrUpdateTimesheets = asyncHandler<Record<string, string>, unknown, TimesheetSaveType>(async (req, res) => {
  const user = req.user;
  if (!user) throw forbidden('Yetkisiz erişim');
  const isAdmin = isAdminRole(user.role);

  const { periodId, timesheets: incomingTimesheets } = req.body;
  const scope = req.scope;

  /* Satır kilitlerini her zaman aynı sırayla al. Deterministik sıra,
     iki eşzamanlı kaydetmenin birbirini beklemesini (deadlock) yapısal olarak
     imkânsız kılar. Sıralama olmadan kilit sırası kullanıcının hangi hücreye
     önce dokunduğuna bağlıydı. */
  const timesheets = [...incomingTimesheets].sort((a, b) =>
    a.employeeId.localeCompare(b.employeeId),
  );

  await withDrizzleTransaction(async (tx) => {
    const period = await periodRepo.findById(tx, periodId);
    if (!period || period.isDeleted) throw badRequest('Geçersiz dönem');

    /* Dönem kilidi bir erişim kuralıdır: kilidi açıp kapatabilen admin,
       dönemi herkese açmadan doğrudan yazabilir. Bu girişler denetim
       kaydında ayrı bir action ile izlenir. */
    if (period.isLocked && !isAdmin) throw locked('Bu dönem kilitlenmiş. Puantaj girişi yapılamaz');
    const isLockedPeriodOverride = period.isLocked;

    assertDaysWritable(timesheets, period, clock.todayISO(), user.role);

    // Önce çalışan satırlarını kilitle (bkz. lockEmployeesForSave), sonra bilgilerini çek
    const employeeIds = timesheets.map((t) => t.employeeId);
    await timesheetRepo.lockEmployeesForSave(tx, employeeIds);
    const empInfoRows = await timesheetRepo.getEmployeeInfoForBulk(tx, employeeIds);

    const employeeMap = new Map(empInfoRows.map((row) => [row.id, row] as const));

    const missingIds = employeeIds.filter((id: string) => !employeeMap.has(id));
    if (missingIds.length > 0) {
      throw badRequest(`Geçersiz çalışan ID'leri: ${missingIds.join(', ')}`);
    }

    if (scope) {
      const unauthorizedEmps = empInfoRows.filter(
        (r) => r.unitId !== scope.unitId || (scope.locationId && r.locationId !== scope.locationId),
      );
      if (unauthorizedEmps.length > 0) throw forbidden('Bu çalışanlar üzerinde işlem yetkiniz yok');
    }

    const { maxWeeklyDays } = await readTimesheetSettings(tx);
    await assertWeeklyLimit(tx, timesheets, employeeMap, maxWeeklyDays);

    const existingRows = await timesheetRepo.getExistingTimesheets(tx, employeeIds, periodId);
    const existingTimesheetMap = new Map<string, string>();
    for (const row of existingRows) {
      existingTimesheetMap.set(row.employeeId, row.id);
    }

    // Mevcut puantaj günlerini önceden çek (diff hesabı için)
    const existingTimesheetIds = [...existingTimesheetMap.values()];
    const existingDaysRows = existingTimesheetIds.length > 0
      ? await timesheetRepo.getTimesheetDays(tx, existingTimesheetIds)
      : [];

    // employeeId -> Map of day -> dayInfo
    const employeeExistingDays = new Map<string, Map<string, { markerCode: MarkerCode; note: string | null }>>();
    for (const employeeId of employeeIds) {
      employeeExistingDays.set(employeeId, new Map());
    }

    const timesheetIdToEmployeeId = new Map<string, string>();
    for (const row of existingRows) {
      timesheetIdToEmployeeId.set(row.id, row.employeeId);
    }

    for (const d of existingDaysRows) {
      const empId = timesheetIdToEmployeeId.get(d.timesheetId);
      if (empId) {
        employeeExistingDays.get(empId)!.set(d.day, {
          markerCode: d.markerCode as MarkerCode,
          note: d.note,
        });
      }
    }

    /* Mevcut satırların tamamı TEK UPDATE ile dokunulur — sıralı id
       listesiyle, satır başına ayrı sorgu atmadan. */
    const existingIdsToTouch = timesheets
      .map((ts) => existingTimesheetMap.get(ts.employeeId))
      .filter((id): id is string => id != null)
      .sort();
    await timesheetRepo.touchTimesheets(tx, existingIdsToTouch);

    // 1. Aşama: Eksik timesheet satırlarını oluştur
    const employeeTimesheetIds = new Map<string, string>();
    for (const ts of timesheets) {
      const emp = employeeMap.get(ts.employeeId);
      if (!emp) throw badRequest(`Çalışan bulunamadı: ${ts.employeeId}`);

      let timesheetId = existingTimesheetMap.get(ts.employeeId);
      if (!timesheetId) {
        timesheetId = await timesheetRepo.insertTimesheet(tx, {
          employeeId: ts.employeeId,
          periodId: periodId,
          unitId: emp.unitId,
        });
      }
      employeeTimesheetIds.set(ts.employeeId, timesheetId);
    }

    // 2. Aşama: Değişiklikleri uygula (Upsert / Delete)
    let totalDaysChanged = 0;
    const affectedEmployees: { name: string; daysCount: number }[] = [];
    const allUpsertRows: TimesheetDayInsert[] = [];

    for (const ts of timesheets) {
      const emp = employeeMap.get(ts.employeeId);
      const timesheetId = employeeTimesheetIds.get(ts.employeeId)!;
      const existing = employeeExistingDays.get(ts.employeeId) ?? new Map();

      let daysChanged = 0;
      const deletesForThisTs: string[] = [];

      for (const dayEntry of ts.days) {
        const prev = existing.get(dayEntry.day);
        const prevCode = prev?.markerCode ?? null;

        if (dayEntry.markerCode !== prevCode) {
          daysChanged++;
          if (dayEntry.markerCode === null) {
            deletesForThisTs.push(dayEntry.day);
          } else {
            allUpsertRows.push({
              timesheetId,
              day: dayEntry.day,
              markerCode: dayEntry.markerCode,
              note: dayEntry.note ?? null,
            });
          }
        }
      }

      totalDaysChanged += daysChanged;

      if (daysChanged > 0) {
        affectedEmployees.push({
          name: emp ? `${emp.firstName} ${emp.lastName}` : ts.employeeId,
          daysCount: daysChanged,
        });
      }

      if (deletesForThisTs.length > 0) {
        await timesheetRepo.deleteSpecificDays(tx, timesheetId, deletesForThisTs);
      }
    }

    if (allUpsertRows.length > 0) {
      await timesheetRepo.upsertDays(tx, allUpsertRows);
    }

    const periodLabel = formatPeriodLabel(period.year, period.month);
    const empCount = affectedEmployees.length;
    const allChanges = affectedEmployees.map((e) => `${e.name}: ${e.daysCount} gün değişti`);

    // Hiç değişiklik yoksa log atmıyoruz
    if (totalDaysChanged > 0) {
      const summary = `${periodLabel} dönemi — ${empCount} çalışan için toplam ${totalDaysChanged} gün değişti.`;
      await createAuditLog(tx, {
        action: isLockedPeriodOverride ? AUDIT_ACTION.TIMESHEET_SAVE_LOCKED_PERIOD : AUDIT_ACTION.TIMESHEET_SAVE,
        actor: buildActor(req),
        entityType: AUDIT_ENTITY_TYPE.TIMESHEET,
        entityId: period.id,
        summary: isLockedPeriodOverride ? `Kilitli döneme yönetici girişi — ${summary}` : summary,
        changes: truncateChanges(allChanges, 50),
        metadata: {
          periodLabel,
          periodId: period.id,
          employeeCount: empCount,
          totalDaysChanged,
          ...(isLockedPeriodOverride ? { lockedPeriodOverride: true } : {}),
        },
      });
    }
  });

  res.json({ success: true, message: 'Puantaj kaydedildi' });
});

// ======================== PATCH /timesheets/:periodId/lock ========================
export const toggleLockPeriod = asyncHandler<{ periodId: string }>(async (req, res) => {
  const { periodId } = req.params;

  let updatedPeriod: { id: string; year: number; month: number; startDate: string; endDate: string; isLocked: boolean } | null = null;

  await withDrizzleTransaction(async (tx) => {
    const period = await periodRepo.findById(tx, periodId!);
    if (!period || period.isDeleted) throw notFound('Dönem bulunamadı');

    const newLockState = !period.isLocked;
    await periodRepo.updateLockStatus(tx, periodId!, newLockState);

    updatedPeriod = {
      id: period.id,
      year: period.year,
      month: period.month,
      startDate: period.startDate,
      endDate: period.endDate,
      isLocked: newLockState,
    };

    const periodLabel = formatPeriodLabel(period.year, period.month);
    await createAuditLog(tx, {
      action: newLockState ? AUDIT_ACTION.PERIOD_LOCK : AUDIT_ACTION.PERIOD_UNLOCK,
      actor: buildActor(req),
      entityType: AUDIT_ENTITY_TYPE.PERIOD,
      entityId: periodId,
      summary: newLockState
        ? `${periodLabel} dönemi kilitlendi.`
        : `${periodLabel} döneminin kilidi açıldı.`,
      metadata: { periodLabel, year: period.year, month: period.month },
    });
  });

  res.json({
    success: true,
    message: updatedPeriod!.isLocked ? 'Dönem kilitlendi' : 'Dönem kilidi açıldı',
    data: { period: updatedPeriod },
  });
});

// ======================== GET /timesheets/periods ========================
export const getPeriods = asyncHandler(async (req: Request, res: Response) => {
  const activePeriods = await periodRepo.findActivePeriods(db);
  // Response transformation: Drizzle returns standard field names mapping from schema
  const periods = activePeriods.map(p => ({
    id: p.id,
    year: p.year,
    month: p.month,
    startDate: p.startDate,
    endDate: p.endDate,
    isLocked: p.isLocked
  }));
  res.json({ success: true, data: { periods } });
});
