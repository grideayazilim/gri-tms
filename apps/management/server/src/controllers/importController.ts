/* ========================================================================
   IMPORT CONTROLLER (İÇE AKTARIM KONTROLCÜSÜ)
   Excel'den puantaj verisi veya toplu çalışan listesi içe aktarımını yönetir.
   ======================================================================== */
import { sql } from 'drizzle-orm';

import { withDrizzleTransaction } from '../config/database.js';
import type { TransactionClient } from '../config/database.js';
import { createAuditLog, buildActor, truncateChanges } from '../utils/auditLogger.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, BulkImportEnvelopeType, bulkImportEmployeeSchema, normalizePhone } from '@timesheet/shared';
import type { BulkImportResult } from '@timesheet/shared';
import { asyncHandler } from '../middlewares/asyncHandler.js';
import { isUniqueViolation } from '../utils/AppError.js';
import { createLocationMatcher } from '../utils/locationMatcher.js';
import type { LocationMatcher } from '../utils/locationMatcher.js';
import { importRepo } from '../repositories/importRepo.js';
import * as locationRepo from '../repositories/locationRepo.js';
import logger from '../utils/logger.js';

/* Kullanıcıya gösterilmesi güvenli satır hataları. Bu tipte olmayan hatalar (ham
   Postgres mesajları gibi) safeImportMessage tarafından genel bir mesajla gizlenir. */
class RowValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RowValidationError';
  }
}

// Kontrol ile ekleme arasında başka bir işlem aynı TC'yi kaydederse satır yine atlanır
class AlreadyRegisteredError extends Error {
  constructor() {
    super('Bu TC No zaten sistemde kayıtlı');
    this.name = 'AlreadyRegisteredError';
  }
}

function safeImportMessage(err: unknown): string {
  if (err instanceof RowValidationError) return err.message;
  const raw = err instanceof Error ? err.message : String(err);
  logger.warn('Toplu içe aktarım satır hatası', { error: raw });
  return 'Kayıt eklenemedi (veri formatı hatalı olabilir)';
}

/* Doğrulanmamış satırdan görüntülenecek adı çıkarır — satır şemadan geçmemiş
   olabileceği için tip garantisi yoktur. */
function rowName(row: unknown): string {
  const value = (row as { fullName?: unknown } | null)?.fullName;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : 'Bilinmiyor';
}

// Doğrulanmamış satırdan, kayıt kontrolünde kullanılabilecek biçimdeki TC No'yu çıkarır
function rowTcNo(row: unknown): string | null {
  const value = (row as { tcNo?: unknown } | null)?.tcNo;
  if (typeof value !== 'string') return null;
  const tcNo = value.trim();
  return /^\d{11}$/.test(tcNo) ? tcNo : null;
}

// ============================================================
// Yerleşke / birim yerleşimi
// ============================================================

type AuditActor = ReturnType<typeof buildActor>;

interface Placement {
  location: { id: string; name: string; programNo: string; isNew: boolean };
  unit: { id: string; locationId: string; name: string; isNew: boolean };
}

interface PlacementRequest {
  locationName: string;
  programNo: string | null;
  unitName: string;
}

// Elle yerleşke/birim ekleme import kilidini almadığı için aynı anda oluşan kayıt çakışabilir
function rethrowAsConcurrentCreate(err: unknown): never {
  if (isUniqueViolation(err)) {
    throw new RowValidationError('Yerleşke veya birim aynı anda başka bir işlemle oluşturuldu, lütfen tekrar deneyin');
  }
  throw err;
}

/* Satırın yerleşke ve birimini bulur, sistemde yoksa oluşturur. Oluşturulan kayıtlar
   eşleştiriciye burada eklenmez; satır geri alınabileceği için RELEASE sonrası eklenir. */
async function resolvePlacement(
  tx: TransactionClient,
  actor: AuditActor,
  matcher: LocationMatcher,
  { locationName, programNo, unitName }: PlacementRequest,
): Promise<Placement> {
  const locationResolution = matcher.resolveLocation(locationName, programNo);
  if (locationResolution.status === 'conflict') throw new RowValidationError(locationResolution.message);

  let location: Placement['location'];
  if (locationResolution.status === 'existing') {
    const { id, name, programNo: existingProgramNo } = locationResolution.location;
    location = { id, name, programNo: existingProgramNo, isNew: false };
  } else {
    const { name, programNo: newProgramNo } = locationResolution;
    const created = await locationRepo
      .createLocation(tx, { name, programNo: newProgramNo })
      .catch(rethrowAsConcurrentCreate);

    await createAuditLog(tx, {
      action: AUDIT_ACTION.LOCATION_CREATE,
      actor,
      entityType: AUDIT_ENTITY_TYPE.LOCATION,
      entityId: created.id,
      summary: `${created.name} adlı yeni yerleşke Excel içe aktarımıyla oluşturuldu.`,
      metadata: { programNo: created.programNo },
    });
    location = { id: created.id, name: created.name, programNo: created.programNo, isNew: true };
  }

  const unitResolution = matcher.resolveUnit(location, unitName);
  if (unitResolution.status === 'conflict') throw new RowValidationError(unitResolution.message);

  if (unitResolution.status === 'existing') {
    const { id, locationId, name } = unitResolution.unit;
    return { location, unit: { id, locationId, name, isNew: false } };
  }

  const createdUnit = await locationRepo
    .createUnit(tx, { locationId: location.id, name: unitResolution.name })
    .catch(rethrowAsConcurrentCreate);

  await createAuditLog(tx, {
    action: AUDIT_ACTION.UNIT_CREATE,
    actor,
    entityType: AUDIT_ENTITY_TYPE.UNIT,
    entityId: createdUnit.id,
    summary: `${location.name} yerleşkesinde "${createdUnit.name}" adlı yeni birim Excel içe aktarımıyla oluşturuldu.`,
    metadata: { locationId: location.id, locationName: location.name },
  });

  return {
    location,
    unit: { id: createdUnit.id, locationId: createdUnit.locationId, name: createdUnit.name, isNew: true },
  };
}

// ============================================================
// Toplu çalışan içe aktarımı
// ============================================================

export const bulkImportEmployees = asyncHandler<Record<string, string>, unknown, BulkImportEnvelopeType>(async (req, res) => {
  const { employees } = req.body;

  if (!Array.isArray(employees)) {
    throw new Error("Geçersiz veri formatı. 'employees' dizisi bekleniyor.");
  }

  const actor = buildActor(req);
  const results: Required<BulkImportResult> = {
    successCount: 0,
    successes: [],
    failures: [],
    skipped: [],
    createdLocations: [],
    createdUnits: [],
  };

  await withDrizzleTransaction(async (tx) => {
    // Kilit alınmadan okunan liste, eşzamanlı import'un oluşturduğu kayıtları kaçırır
    await importRepo.lockBulkImport(tx);
    const matcher = createLocationMatcher(
      await importRepo.getAllLocations(tx),
      await importRepo.getAllUnits(tx),
    );
    const registeredTcNos = await importRepo.findExistingTcNos(
      tx,
      employees.flatMap((emp) => rowTcNo(emp) ?? []),
    );

    for (const [index, emp] of employees.entries()) {
      const rowNumber = index + 2;
      /* PostgreSQL'de bir statement hata verirse tüm transaction ABORTED olur;
         hatayı JS tarafında yakalamak bunu değiştirmez. SAVEPOINT her satırı
         izole eder, böylece tek bozuk satır partinin tamamını götürmez.
         Savepoint adı index (sayı) ile üretilir, kullanıcı girdisi değildir. */
      const savepoint = `sp_import_${index}`;
      // Hata raporunda satır adı görünebilsin diye ham değer (doğrulanmamış)
      const rawName = rowName(emp);

      /* Kayıtlı kişi hata değildir; satırın diğer alanları doğrulanmaz ve yerleşke/birim
         oluşturulmaz. Aynı dosyada tekrar eden TC de ilk satır eklendikten sonra buraya düşer. */
      const registeredTcNo = rowTcNo(emp);
      if (registeredTcNo && registeredTcNos.has(registeredTcNo)) {
        results.skipped.push({ row: rowNumber, name: rawName });
        continue;
      }

      try {
        await tx.execute(sql.raw(`SAVEPOINT ${savepoint}`));

        /* Satır doğrulaması artık burada. Rota tüm diziyi tek parça
           doğruladığı için tek hatalı satır 500 geçerli satırı da 400 ile
           reddettiriyordu; şimdi hatalı satır rapora yazılır, diğerleri geçer. */
        const parsed = bulkImportEmployeeSchema.safeParse(emp);
        if (!parsed.success) {
          throw new RowValidationError(parsed.error.errors[0]?.message ?? 'Satır doğrulanamadı');
        }

        const {
          tcNo,
          fullName,
          locationName,
          programNo,
          unitName,
          ibanNo,
          phoneNo,
          startDate,
          endDate,
        } = parsed.data;

        if (!startDate) throw new RowValidationError('İşe Giriş tarihi eksik');
        if (!ibanNo) throw new RowValidationError('IBAN eksik');
        if (!unitName) throw new RowValidationError('Birim adı zorunludur');

        const placement = await resolvePlacement(tx, actor, matcher, {
          locationName,
          programNo: programNo || null,
          unitName,
        });

        // Çalışan adı her zaman büyük harfle kaydedilir (resmi belge gereği)
        const nameParts = fullName.trim().toLocaleUpperCase('tr-TR').split(/\s+/);
        const lastName = nameParts.length > 1 ? nameParts.pop()! : '';
        const firstName = nameParts.join(' ');

        const insertRes = await importRepo.insertEmployeeOnConflictDoNothing(tx, {
          tcNo,
          firstName,
          lastName,
          ibanNo,
          phoneNo: phoneNo ? normalizePhone(phoneNo) : null,
          unitId: placement.unit.id,
          startDate,
          endDate: endDate || null,
          isActive: true,
        });

        if (!insertRes) throw new AlreadyRegisteredError();

        await tx.execute(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
        registeredTcNos.add(tcNo);

        const { location, unit } = placement;
        if (location.isNew) {
          matcher.addLocation(location);
          results.createdLocations.push({ name: location.name, programNo: location.programNo });
        }
        if (unit.isNew) {
          matcher.addUnit(unit);
          results.createdUnits.push({ locationName: location.name, name: unit.name });
        }

        results.successes.push({
          row: rowNumber,
          name: fullName,
        });
        results.successCount++;
      } catch (err: unknown) {
        // Transaction'ı kurtar — bu satır atlanır, diğerleri devam eder
        await tx.execute(sql.raw(`ROLLBACK TO SAVEPOINT ${savepoint}`));
        await tx.execute(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));

        if (err instanceof AlreadyRegisteredError) {
          results.skipped.push({ row: rowNumber, name: rawName });
          continue;
        }

        results.failures.push({
          row: rowNumber,
          name: rawName,
          error: safeImportMessage(err),
        });
      }
    }

    if (results.successCount > 0 || results.failures.length > 0 || results.skipped.length > 0) {
      const totalAttempted = employees.length;
      const failureCount = results.failures.length;
      const skippedCount = results.skipped.length;

      const changes: string[] = [];
      for (const s of results.successes) {
        changes.push(`Satır ${s.row} (${s.name}): Başarılı`);
      }
      for (const s of results.skipped) {
        changes.push(`Satır ${s.row} (${s.name}): Zaten kayıtlı, atlandı`);
      }
      for (const f of results.failures) {
        changes.push(`Satır ${f.row} (${f.name}): Hata - ${f.error}`);
      }

      await createAuditLog(tx, {
        action: AUDIT_ACTION.BULK_EMPLOYEE_IMPORT,
        actor,
        entityType: AUDIT_ENTITY_TYPE.EMPLOYEE,
        entityId: null,
        summary: `Toplu çalışan içe aktarımı: ${results.successCount} başarılı, ${skippedCount} zaten kayıtlı, ${failureCount} hatalı (toplam ${totalAttempted}).`,
        changes: truncateChanges(changes, 50),
        metadata: {
          totalAttempted,
          successCount: results.successCount,
          failureCount,
          skippedCount,
          failedItems: results.failures.slice(0, 50),
          successItems: results.successes.slice(0, 50),
          skippedItems: results.skipped.slice(0, 50),
          createdLocations: results.createdLocations.slice(0, 50),
          createdUnits: results.createdUnits.slice(0, 50),
        },
      });
    }
  });

  res.json({ success: true, data: results });
});
