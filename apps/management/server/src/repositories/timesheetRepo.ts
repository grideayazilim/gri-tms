import { eq, and, or, inArray, ilike, sql, asc, between, gt } from 'drizzle-orm';
import { employees, units, locations, timesheets, timesheetDays, periods } from '../../database/schema.js';
import type { DbExecutor } from '../types/db.js';
import type { TimesheetDayInsert, TimesheetInsert, TimesheetRow } from '../../database/schema.js';
import { USER_ROLE, PAID_CODES } from '@timesheet/shared';
import type { MarkerCode } from '@timesheet/shared';

/** Tarih aralığı, iki uç dahil ('YYYY-MM-DD'). */
export interface DayRange {
  from: string;
  to: string;
}
import type { TimesheetListFilters } from './types.js';

export type { TimesheetListFilters } from './types.js';


export const timesheetRepo = {
  /**
   * Çalışan listesi ve onlara ait dönem puantaj verilerini getirir.
   */
  async listWithEmployees(executor: DbExecutor, filters: TimesheetListFilters) {
    const conditions = [eq(employees.isActive, true)];

    // Scope (Sorumlu) yetki filtresi
    if (filters.scope) {
      if (filters.scope.unitId) conditions.push(eq(employees.unitId, filters.scope.unitId));
      if (filters.scope.locationId) conditions.push(eq(units.locationId, filters.scope.locationId));
    } else if (filters.role === USER_ROLE.ADMIN) {
      if (filters.unitId) conditions.push(eq(employees.unitId, filters.unitId));
      if (filters.locationId) conditions.push(eq(units.locationId, filters.locationId));
    }

    if (filters.search) {
      const s = filters.search.trim();
      const isNumeric = /^\d+$/.test(s);

      if (isNumeric) {
        // Sayısal ise TC No ile başlangıç kontrolü (prefix match)
        conditions.push(ilike(employees.tcNo, `${s}%`));
      } else {
        // Metin ise isim/soyad içerisinde substring kontrolü
        const pattern = `%${s}%`;
        const searchCondition = or(
          ilike(employees.firstName, pattern),
          ilike(employees.lastName, pattern),
          ilike(sql`${employees.firstName} || ' ' || ${employees.lastName}`, pattern)
        );
        if (searchCondition) conditions.push(searchCondition);
      }
    }

    const validConditions = conditions.filter(c => c !== undefined) as import('drizzle-orm').SQL<unknown>[];
    const whereClause = validConditions.length > 0 ? and(...validConditions) : undefined;

    // Total Count
    const countResult = await executor.select({ count: sql<number>`COUNT(*)::int` })
      .from(employees)
      .innerJoin(units, eq(units.id, employees.unitId))
      .where(whereClause);
    const totalRecords = countResult[0]?.count || 0;

    // Data Fetch
    const data = await executor.select({
      timesheetId: timesheets.id,
      timesheetCreatedAt: timesheets.createdAt,
      timesheetUpdatedAt: timesheets.updatedAt,
      employeeId: employees.id,
      firstName: employees.firstName,
      lastName: employees.lastName,
      tcNo: employees.tcNo,
      ibanNo: employees.ibanNo,
      unitId: units.id,
      unitName: units.name,
      locationId: locations.id,
      locationName: locations.name,
      programNo: locations.programNo,
    })
    .from(employees)
    .innerJoin(units, eq(units.id, employees.unitId))
    .innerJoin(locations, eq(locations.id, units.locationId))
    .leftJoin(timesheets, and(
      eq(timesheets.employeeId, employees.id),
      eq(timesheets.periodId, filters.periodId)
    ))
    .where(whereClause)
    .orderBy(asc(employees.firstName), asc(employees.lastName))
    .limit(filters.limit)
    .offset(filters.offset);

    return { data, totalRecords };
  },

  /**
   * Verilen timesheet ID'leri için gün detaylarını getirir
   */
  async getTimesheetDays(executor: DbExecutor, timesheetIds: string[]) {
    if (timesheetIds.length === 0) return [];
    
    // We return dates as Date objects or strings based on Drizzle's pg date mapping.
    // Drizzle maps 'date' to string.
    return await executor.select()
      .from(timesheetDays)
      .where(inArray(timesheetDays.timesheetId, timesheetIds))
      .orderBy(asc(timesheetDays.day));
  },

  /**
   * Kaydetme süresince çalışan satırlarını transaction sonuna kadar kilitler.
   *
   * Haftalık sınır dönemlerden bağımsız sayıldığı için aynı çalışana farklı
   * dönemlerden eşzamanlı yapılan iki kayıt, birbirinin henüz kaydedilmemiş
   * gününü göremez ve sınırı birlikte aşabilirdi (write skew). Kilit bu
   * kayıtları sıraya koyar.
   *  - Kilitler id sırasıyla alınır; iki kayıt birbirini bekleyerek kilitlenemez.
   *  - FOR NO KEY UPDATE, puantaj eklerken yapılan foreign key kontrolünü
   *    (KEY SHARE) bloklamaz; yalnızca aynı çalışana yazan kayıtları sıralar.
   *  - Sıra her yolda çalışan → puantaj; çalışan silme (cascade) de böyledir.
   *  - Tek tablolu sorgu: join'li sorguda `FOR ... OF` gerekir ve Drizzle onu
   *    şema adıyla yazar, PostgreSQL bunu kabul etmez.
   */
  async lockEmployeesForSave(executor: DbExecutor, employeeIds: string[]): Promise<void> {
    if (employeeIds.length === 0) return;

    await executor.select({ id: employees.id })
      .from(employees)
      .where(inArray(employees.id, employeeIds))
      .orderBy(asc(employees.id))
      .for('no key update');
  },

  /**
   * Toplu kaydetme öncesi çalışan bilgilerini (unitId, locationId vb.) alır
   */
  async getEmployeeInfoForBulk(executor: DbExecutor, employeeIds: string[]) {
    if (employeeIds.length === 0) return [];

    return await executor.select({
      id: employees.id,
      unitId: employees.unitId,
      firstName: employees.firstName,
      lastName: employees.lastName,
      locationId: units.locationId,
    })
    .from(employees)
    .innerJoin(units, eq(units.id, employees.unitId))
    .where(and(
      inArray(employees.id, employeeIds),
      eq(employees.isActive, true)
    ));
  },

  /**
   * Çalışanların verilen aralıklardaki ücretli günlerini, dönemden bağımsız
   * olarak getirir. Silinmiş dönemlerin günleri sayılmaz.
   * Haftalık sınır ay geçişinde iki döneme yayıldığı için kullanılır.
   */
  async getPaidDaysInRanges(
    executor: DbExecutor,
    employeeIds: string[],
    ranges: DayRange[],
  ): Promise<{ employeeId: string; day: string; markerCode: MarkerCode }[]> {
    if (employeeIds.length === 0 || ranges.length === 0) return [];

    const rangeCondition = or(...ranges.map((r) => between(timesheetDays.day, r.from, r.to)));

    const rows = await executor.select({
      employeeId: timesheets.employeeId,
      day: timesheetDays.day,
      markerCode: timesheetDays.markerCode,
    })
    .from(timesheetDays)
    .innerJoin(timesheets, eq(timesheets.id, timesheetDays.timesheetId))
    .innerJoin(periods, eq(periods.id, timesheets.periodId))
    .where(and(
      inArray(timesheets.employeeId, employeeIds),
      eq(periods.isDeleted, false),
      inArray(timesheetDays.markerCode, [...PAID_CODES]),
      rangeCondition,
    ))
    .orderBy(asc(timesheets.employeeId), asc(timesheetDays.day));

    return rows.map((r) => ({ ...r, markerCode: r.markerCode as MarkerCode }));
  },

  /* ── Gelecek tarihli günlerin tek seferlik temizliği ─────────────────────
     src/scripts/purgeFutureEntries.ts kullanır. "Gelecek" her yerde aynı
     koşuldur: day > today. Bugünün kaydı gelecek sayılmaz ve dokunulmaz.  */

  /**
   * Silinecek günleri transaction sonuna kadar kilitler; komut çalışırken
   * aynı satırlar başka bir işlemle değiştirilemez. Tek tablolu sorgu:
   * join'li FOR UPDATE çalışan/dönem satırlarını da gereksiz yere kilitlerdi.
   */
  async lockFutureDays(executor: DbExecutor, today: string): Promise<string[]> {
    const rows = await executor.select({ id: timesheetDays.id })
      .from(timesheetDays)
      .where(gt(timesheetDays.day, today))
      .orderBy(asc(timesheetDays.id))
      .for('update');
    return rows.map((r) => r.id);
  },

  /**
   * Gelecek tarihli günleri rapor için ayrıntılarıyla getirir. Birim, kaydın
   * girildiği birimdir (timesheets.unit_id): çalışan sonradan başka birime
   * geçtiyse bile kaydı o birimin sorumlusu girmiştir.
   * Silinmiş dönemler de dahildir; tarih kuralı dönemden bağımsızdır.
   */
  async getFutureDayDetails(executor: DbExecutor, today: string) {
    return await executor.select({
      dayId: timesheetDays.id,
      day: timesheetDays.day,
      markerCode: timesheetDays.markerCode,
      note: timesheetDays.note,
      periodYear: periods.year,
      periodMonth: periods.month,
      periodIsDeleted: periods.isDeleted,
      employeeId: employees.id,
      firstName: employees.firstName,
      lastName: employees.lastName,
      tcNo: employees.tcNo,
      isActive: employees.isActive,
      unitId: units.id,
      unitName: units.name,
      locationName: locations.name,
    })
    .from(timesheetDays)
    .innerJoin(timesheets, eq(timesheets.id, timesheetDays.timesheetId))
    .innerJoin(periods, eq(periods.id, timesheets.periodId))
    .innerJoin(employees, eq(employees.id, timesheets.employeeId))
    .innerJoin(units, eq(units.id, timesheets.unitId))
    .innerJoin(locations, eq(locations.id, units.locationId))
    .where(gt(timesheetDays.day, today))
    .orderBy(
      asc(locations.name), asc(units.name), asc(employees.firstName), asc(employees.lastName),
      asc(employees.id), asc(timesheetDays.day),
    );
  },

  /** Gelecek tarihli günleri siler ve silinen satırların id'lerini döner. */
  async deleteFutureDays(executor: DbExecutor, today: string): Promise<string[]> {
    const rows = await executor.delete(timesheetDays)
      .where(gt(timesheetDays.day, today))
      .returning({ id: timesheetDays.id });
    return rows.map((r) => r.id);
  },

  /**
   * Bugün ve öncesindeki tüm günlerin parmak izi: satır sayısı + her satırın
   * tüm alanlarından üretilen md5'in ilk 64 bitinin toplamı. Silmeden önce
   * ve sonra aynı olmalı; tek bir karakter değişse bile toplam değişir.
   *  - Toplam sıradan bağımsızdır ve satır satır akar; yüz binlerce satırda
   *    dev bir metin birleştirmeden (string_agg) hesaplanır.
   *  - Not alanında NULL ile boş metin ayrı kodlanır ('N' / 'V…').
   */
  async getKeptDaysFingerprint(executor: DbExecutor, today: string): Promise<{ count: number; hash: string }> {
    const rowText = sql`${timesheetDays.id}::text || '|' || ${timesheetDays.timesheetId}::text || '|' ||
      ${timesheetDays.day}::text || '|' || ${timesheetDays.markerCode} || '|' ||
      CASE WHEN ${timesheetDays.note} IS NULL THEN 'N' ELSE 'V' || ${timesheetDays.note} END`;

    const result = await executor.execute<{ count: number; hash: string }>(sql`
      SELECT
        count(*)::int AS count,
        coalesce(sum(('x' || substr(md5(${rowText}), 1, 16))::bit(64)::bigint::numeric), 0)::text AS hash
      FROM ${timesheetDays}
      WHERE ${timesheetDays.day} <= ${today}::date
    `);
    const row = result.rows[0];
    if (!row) throw new Error('Parmak izi hesaplanamadı');
    return { count: Number(row.count), hash: row.hash };
  },

  /**
   * Haftalık çalışma sınırını aşan haftaları listeler (geçiş raporu için).
   *
   * Hafta PostgreSQL'in date_trunc('week') fonksiyonuyla bulunur; bu ISO
   * haftasıdır (Pazartesi), ortak paketteki getWeekStart ile aynı tanım.
   * Gruplama veritabanında yapılır; tüm günleri belleğe çekmek gerekmez.
   *  - Dönemlerden bağımsızdır; ay geçişindeki haftalar birlikte sayılır.
   *  - Silinmiş dönemler hariç, pasif çalışanlar dahil.
   *  - Aynı gün eski bir hatayla iki dönemde kayıtlıysa bir kez sayılır.
   */
  async findWeeklyLimitViolations(executor: DbExecutor, maxWeeklyDays: number) {
    const weekStartExpr = sql`date_trunc('week', ${timesheetDays.day})`;

    return await executor.select({
      employeeId: employees.id,
      firstName: employees.firstName,
      lastName: employees.lastName,
      tcNo: employees.tcNo,
      isActive: employees.isActive,
      unitName: units.name,
      locationName: locations.name,
      // Metin olarak seçilir: pg sürücüsü çıplak date değerini JS Date'e çevirir
      weekStart: sql<string>`to_char(${weekStartExpr}, 'YYYY-MM-DD')`,
      days: sql<string[]>`array_agg(DISTINCT to_char(${timesheetDays.day}, 'YYYY-MM-DD') ORDER BY to_char(${timesheetDays.day}, 'YYYY-MM-DD'))`,
    })
    .from(timesheetDays)
    .innerJoin(timesheets, eq(timesheets.id, timesheetDays.timesheetId))
    .innerJoin(periods, eq(periods.id, timesheets.periodId))
    .innerJoin(employees, eq(employees.id, timesheets.employeeId))
    .innerJoin(units, eq(units.id, employees.unitId))
    .innerJoin(locations, eq(locations.id, units.locationId))
    .where(and(
      eq(periods.isDeleted, false),
      inArray(timesheetDays.markerCode, [...PAID_CODES]),
    ))
    .groupBy(employees.id, units.id, locations.id, weekStartExpr)
    .having(sql`count(DISTINCT ${timesheetDays.day}) > ${maxWeeklyDays}`)
    .orderBy(asc(locations.name), asc(units.name), asc(employees.firstName), asc(employees.lastName), weekStartExpr);
  },

  /**
   * Çalışanların belirli döneme ait mevcut puantaj ID'lerini getirir
   */
  async getExistingTimesheets(executor: DbExecutor, employeeIds: string[], periodId: string) {
    if (employeeIds.length === 0) return [];

    return await executor.select({
      id: timesheets.id,
      employeeId: timesheets.employeeId,
    })
    .from(timesheets)
    .where(and(
      inArray(timesheets.employeeId, employeeIds),
      eq(timesheets.periodId, periodId)
    ));
  },

  /* Puantaj satırlarını tek UPDATE ile günceller. Satır başına ayrı UPDATE,
     kilitleri istemciden gelen sıraya göre aldığı için eşzamanlı kaydetmelerde
     deadlock üretiyordu. */
  async touchTimesheets(executor: DbExecutor, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await executor.update(timesheets)
      .set({ updatedAt: new Date() })
      .where(inArray(timesheets.id, ids));
  },

  /* Yeni puantaj satırı ekler. Aynı çalışanın ilk puantajını iki kullanıcı aynı
     anda kaydedebiliyor; ON CONFLICT DO UPDATE çakışmada da satırı döndürdüğü
     için kaybeden kullanıcının girişi rollback olmuyor. */
  async insertTimesheet(executor: DbExecutor, data: TimesheetInsert): Promise<string> {
    const res = await executor.insert(timesheets)
      .values(data)
      .onConflictDoUpdate({
        target: [timesheets.employeeId, timesheets.periodId],
        set: { updatedAt: new Date() },
      })
      .returning({ id: timesheets.id });
    return res[0]!.id;
  },

  /**
   * Mevcut gün detaylarını temizler
   */
  async deleteDays(executor: DbExecutor, timesheetIds: string[]): Promise<void> {
    if (timesheetIds.length === 0) return;
    await executor.delete(timesheetDays)
      .where(inArray(timesheetDays.timesheetId, timesheetIds));
  },

  /**
   * Yeni gün detaylarını topluca ekler
   */
  async insertDays(executor: DbExecutor, rows: TimesheetDayInsert[]): Promise<void> {
    if (rows.length === 0) return;
    
    // Chunking to avoid parameter limits (Postgres max 65535 parameters)
    const chunkSize = 5000;
    for (let i = 0; i < rows.length; i += chunkSize) {
      await executor.insert(timesheetDays).values(rows.slice(i, i + chunkSize));
    }
  },

  /**
   * Belirli gün detaylarını siler
   */
  async deleteSpecificDays(executor: DbExecutor, timesheetId: string, days: string[]): Promise<void> {
    if (days.length === 0) return;
    await executor.delete(timesheetDays)
      .where(and(
        eq(timesheetDays.timesheetId, timesheetId),
        inArray(timesheetDays.day, days)
      ));
  },

  /**
   * Gün detaylarını ekler veya günceller (upsert)
   */
  async upsertDays(executor: DbExecutor, rows: TimesheetDayInsert[]): Promise<void> {
    if (rows.length === 0) return;
    
    // Chunking to avoid parameter limits (Postgres max 65535 parameters)
    const chunkSize = 5000;
    for (let i = 0; i < rows.length; i += chunkSize) {
      await executor.insert(timesheetDays)
        .values(rows.slice(i, i + chunkSize))
        .onConflictDoUpdate({
          target: [timesheetDays.timesheetId, timesheetDays.day],
          set: {
            markerCode: sql`excluded.marker_code`,
            note: sql`excluded.note`,
          },
        });
    }
  }
};
