/* ========================================================================
   GELECEK TARİHLİ PUANTAJ TEMİZLİĞİ — VERİ BÜTÜNLÜĞÜ TESTLERİ
   runFutureEntryPurge gerçek PostgreSQL üzerinde:
   - Önizleme hiçbir satıra dokunmaz.
   - Uygulama yalnızca bugünden sonraki günleri siler; bugün ve öncesindeki
     her satır alan alan aynı kalır, diğer tablolar hiç değişmez.
   - Herhangi bir kontrol tutmazsa her şey geri alınır, dosya da oluşmaz.
   ======================================================================== */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { eq, sql } from 'drizzle-orm'

import { db } from '../../src/config/database.js'
import { auditLogs, periods, timesheetDays, timesheets, users } from '../../database/schema.js'
import { timesheetRepo } from '../../src/repositories/timesheetRepo.js'
import { runFutureEntryPurge } from '../../src/utils/futureEntryPurge.js'
import {
  SUMMARY_SHEET_NAME,
  ENTRIES_SHEET_NAME,
  INFO_SHEET_NAME,
  NO_ROWS_MESSAGE,
} from '../../src/utils/excel/futureEntryPurgeReport.js'
import {
  cleanDb,
  createLocation,
  createUnit,
  createEmployee,
  createPeriod,
  createSettings,
  createResponsibleUser,
  createAdminUser,
} from '../helpers/testDb.js'

const TODAY = '2026-12-21'

/** Tablodaki tüm satırlar, id sırasıyla — önce/sonra karşılaştırması için */
async function snapshot(table: string) {
  const res = await db.execute(sql.raw(`SELECT * FROM app.${table} ORDER BY id`))
  return res.rows
}

async function allDays() {
  return (await db.select().from(timesheetDays).orderBy(timesheetDays.id))
}

async function readWorkbook(file: string) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  return wb
}

function sheetRows(wb: ExcelJS.Workbook, name: string): unknown[][] {
  const rows: unknown[][] = []
  wb.getWorksheet(name)!.eachRow((row, n) => {
    if (n > 1) rows.push((row.values as unknown[]).slice(1))
  })
  return rows
}

function infoValue(wb: ExcelJS.Workbook, key: string): unknown {
  let value: unknown
  wb.getWorksheet(INFO_SHEET_NAME)!.eachRow((row) => {
    if (row.getCell(1).value === key) value = row.getCell(2).value
  })
  return value
}

async function addDays(timesheetId: string, days: { day: string; markerCode: string; note?: string | null }[]) {
  await db.insert(timesheetDays).values(days.map((d) => ({ timesheetId, day: d.day, markerCode: d.markerCode, note: d.note ?? null })))
}

async function createTimesheet(employeeId: string, periodId: string, unitId: string) {
  const [ts] = await db.insert(timesheets).values({ employeeId, periodId, unitId }).returning()
  return ts!
}

/**
 * Gerçekçi bir karışım kurar:
 *  - Geçmiş dönem (Kasım), içinde bulunulan dönem (Aralık, bugün dahil),
 *    gelecek dönem (Ocak) ve gelecek tarihli silinmiş dönem (Şubat)
 *  - Notlu/notsuz, NULL ve boş metin notlu, ücretli ve ücretsiz işaretler
 *  - Aktif sorumlu, süresi dolmuş sorumlu, onay bekleyen sorumlu
 *  - Sorumlusu olmayan birim, pasif çalışan, birim değiştirmiş çalışan
 */
async function seed() {
  const location = await createLocation({ name: 'Merkez' })
  const unitA = await createUnit(location.id, { name: 'Kütüphane' })
  const unitB = await createUnit(location.id, { name: 'Spor' })
  const unitC = await createUnit(location.id, { name: 'Yemekhane' })

  const r1 = await createResponsibleUser(location.id, unitA.id, { username: 'aysel' })
  const r2 = await createResponsibleUser(location.id, unitA.id, { username: 'burak' })
  const r3 = await createResponsibleUser(location.id, unitA.id, { username: 'cemre' })
  await db.update(users).set({ status: 'EXPIRED' }).where(eq(users.id, r2.id))
  await db.update(users).set({ status: 'PENDING' }).where(eq(users.id, r3.id))
  await createResponsibleUser(location.id, unitC.id, { username: 'deniz' })
  await createAdminUser()

  const nov = await createPeriod(2026, 11, { startDate: '2026-11-01', endDate: '2026-11-30', isLocked: true })
  const dec = await createPeriod(2026, 12, { startDate: '2026-12-01', endDate: '2026-12-31', isLocked: false })
  const jan = await createPeriod(2027, 1, { startDate: '2027-01-01', endDate: '2027-01-31', isLocked: true })
  const feb = await createPeriod(2027, 2, { startDate: '2027-02-01', endDate: '2027-02-28', isLocked: true })
  await db.update(periods).set({ isDeleted: true }).where(eq(periods.id, feb.id))

  const ayse = await createEmployee(unitA.id, { tcNo: '01234567890' })
  const pasif = await createEmployee(unitB.id, { isActive: false })
  const gecmis = await createEmployee(unitA.id)
  // Kayıt Yemekhane'de girilmiş, çalışan sonra Kütüphane'ye geçmiş
  const tasinan = await createEmployee(unitA.id)

  const ayseNov = await createTimesheet(ayse.id, nov.id, unitA.id)
  await addDays(ayseNov.id, [
    { day: '2026-11-02', markerCode: 'X', note: 'kasım notu' },
    { day: '2026-11-03', markerCode: 'R' },
  ])
  const ayseDec = await createTimesheet(ayse.id, dec.id, unitA.id)
  await addDays(ayseDec.id, [
    { day: '2026-12-01', markerCode: 'X', note: '' },        // boş metin not
    { day: '2026-12-21', markerCode: 'X', note: 'bugün' },   // bugün — korunmalı
    { day: '2026-12-22', markerCode: 'X', note: 'yarın' },   // gelecek
    { day: '2026-12-31', markerCode: 'İ' },                  // gelecek, ücretsiz
  ])
  const ayseJan = await createTimesheet(ayse.id, jan.id, unitA.id)
  await addDays(ayseJan.id, [{ day: '2027-01-04', markerCode: 'X' }])

  const pasifDec = await createTimesheet(pasif.id, dec.id, unitB.id)
  await addDays(pasifDec.id, [
    { day: '2026-12-20', markerCode: 'X' },
    { day: '2026-12-23', markerCode: 'X' },
  ])
  const pasifFeb = await createTimesheet(pasif.id, feb.id, unitB.id)
  await addDays(pasifFeb.id, [{ day: '2027-02-01', markerCode: 'X' }])

  const gecmisDec = await createTimesheet(gecmis.id, dec.id, unitA.id)
  await addDays(gecmisDec.id, [{ day: '2026-12-15', markerCode: 'X' }])

  const tasinanDec = await createTimesheet(tasinan.id, dec.id, unitC.id)
  await addDays(tasinanDec.id, [{ day: '2026-12-24', markerCode: 'X' }])

  return { ayse, pasif, gecmis, tasinan, unitA, unitB, unitC, r1 }
}

const FUTURE_DAYS = ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-31', '2027-01-04', '2027-02-01']

describe('Gelecek tarihli puantaj temizliği', () => {
  let dir: string

  beforeEach(async () => {
    await cleanDb()
    await createSettings()
    dir = await mkdtemp(path.join(tmpdir(), 'purge-test-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  // ─── Önizleme ─────────────────────────────────────────────────────────
  describe('önizleme', () => {
    it('hiçbir tabloya dokunmaz ve silinecekleri listeler', async () => {
      await seed()
      const tables = ['timesheet_days', 'timesheets', 'periods', 'employees', 'users', 'units', 'locations', 'audit_logs']
      const before = await Promise.all(tables.map(snapshot))
      const out = path.join(dir, 'onizleme.xlsx')

      const result = await runFutureEntryPurge({ today: TODAY, apply: false, outputPath: out })

      expect(await Promise.all(tables.map(snapshot))).toEqual(before)
      expect(result).toMatchObject({ applied: false, dayCount: FUTURE_DAYS.length, employeeCount: 3 })

      const wb = await readWorkbook(out)
      expect(String(infoValue(wb, 'İşlem'))).toContain('ÖNİZLEME')
      expect(sheetRows(wb, ENTRIES_SHEET_NAME).map((r) => r[5]).sort()).toEqual(
        ['01.02.2027', '04.01.2027', '22.12.2026', '23.12.2026', '24.12.2026', '31.12.2026'],
      )
    })
  })

  // ─── Uygulama ─────────────────────────────────────────────────────────
  describe('uygulama', () => {
    it('yalnızca bugünden sonraki günleri siler; geri kalan her satır alan alan aynı kalır', async () => {
      await seed()
      const daysBefore = await allDays()
      const otherTables = ['timesheets', 'periods', 'employees', 'users', 'units', 'locations', 'settings']
      const othersBefore = await Promise.all(otherTables.map(snapshot))

      const result = await runFutureEntryPurge({ today: TODAY, apply: true, outputPath: path.join(dir, 'silinenler.xlsx') })
      expect(result).toMatchObject({ applied: true, dayCount: FUTURE_DAYS.length, employeeCount: 3 })

      const daysAfter = await allDays()
      // Kalanlar: önceki listeden gelecek günler çıkarılmış hali, birebir
      expect(daysAfter).toEqual(daysBefore.filter((d) => d.day <= TODAY))
      // Silinenler: tam olarak gelecek günler
      expect(daysBefore.filter((d) => d.day > TODAY).map((d) => d.day).sort()).toEqual(FUTURE_DAYS)
      // Bugünün kaydı ve notlar (NULL / boş metin) korunur
      expect(daysAfter.find((d) => d.day === TODAY)?.note).toBe('bugün')
      expect(daysAfter.find((d) => d.day === '2026-12-01')?.note).toBe('')
      expect(daysAfter.find((d) => d.day === '2026-11-03')?.note).toBeNull()
      // Diğer tablolar hiç değişmez (puantaj satırları boş kalsa bile silinmez)
      expect(await Promise.all(otherTables.map(snapshot))).toEqual(othersBefore)
    })

    it('tek bir denetim kaydı düşer', async () => {
      await seed()

      await runFutureEntryPurge({ today: TODAY, apply: true, outputPath: path.join(dir, 's.xlsx') })

      const logs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'TIMESHEET_FUTURE_PURGE'))
      expect(logs).toHaveLength(1)
      expect(logs[0]).toMatchObject({ actorUsername: 'SYSTEM_SCRIPT', actorRole: 'SYSTEM' })
      expect(logs[0]?.summary).toContain('21.12.2026 tarihinden sonraki günlere girilmiş 6 puantaj günü silindi (3 çalışan)')
      expect(logs[0]?.metadata).toMatchObject({ today: TODAY, deletedDayCount: 6, employeeCount: 3 })
      // KVKK: denetim kaydında TC tutulmaz
      expect(JSON.stringify(logs[0])).not.toContain('01234567890')
    })

    it('Excel silinen her günü işaret ve notuyla, birim sorumlularıyla birlikte yazar', async () => {
      const { ayse, pasif, tasinan } = await seed()
      const out = path.join(dir, 'silinenler.xlsx')

      await runFutureEntryPurge({ today: TODAY, apply: true, outputPath: out })
      const wb = await readWorkbook(out)

      expect(String(infoValue(wb, 'İşlem'))).toContain('UYGULANDI')
      expect(infoValue(wb, 'Gün sayısı')).toBe(6)

      const summary = sheetRows(wb, SUMMARY_SHEET_NAME)
      const byName = (emp: { firstName: string; lastName: string }) =>
        summary.filter((r) => r[3] === `${emp.firstName} ${emp.lastName}`)

      // Ayşe: aktif + süresi dolmuş sorumlu; onay bekleyen yazılmaz. TC baştaki sıfırıyla.
      const [ayseDec, ayseJan] = byName(ayse)
      expect(ayseDec).toEqual([
        'Merkez', 'Kütüphane', 'aysel, burak (süresi dolmuş)', `${ayse.firstName} ${ayse.lastName}`,
        '01234567890', 'Aktif', 'Aralık 2026', 2, 1, '22.12.2026, 31.12.2026',
      ])
      expect(ayseJan?.[6]).toBe('Ocak 2027')

      // Pasif çalışan, sorumlusu olmayan birim, silinmiş dönem
      const pasifRows = byName(pasif)
      expect(pasifRows.map((r) => [r[1], r[2], r[5], r[6]])).toEqual([
        ['Spor', 'Sorumlu yok', 'Pasif', 'Aralık 2026'],
        ['Spor', 'Sorumlu yok', 'Pasif', 'Şubat 2027 (silinmiş dönem)'],
      ])

      // Birim değiştiren: kaydın girildiği birim ve onun sorumlusu
      expect(byName(tasinan)[0]?.slice(1, 3)).toEqual(['Yemekhane', 'deniz'])

      // Kayıtlar sayfası: işaret ve not
      const entries = sheetRows(wb, ENTRIES_SHEET_NAME)
      expect(entries.find((r) => r[5] === '22.12.2026')?.slice(6)).toEqual(['X', 'yarın'])
      expect(entries.find((r) => r[5] === '31.12.2026')?.slice(6)).toEqual(['İ', ''])
    })

    it('ikinci çalıştırmada silinecek bir şey kalmaz, denetim kaydı da düşmez', async () => {
      await seed()
      await runFutureEntryPurge({ today: TODAY, apply: true, outputPath: path.join(dir, '1.xlsx') })
      const daysAfterFirst = await allDays()
      const out = path.join(dir, '2.xlsx')

      const second = await runFutureEntryPurge({ today: TODAY, apply: true, outputPath: out })

      expect(second.dayCount).toBe(0)
      expect(await allDays()).toEqual(daysAfterFirst)
      expect(await db.select().from(auditLogs).where(eq(auditLogs.action, 'TIMESHEET_FUTURE_PURGE'))).toHaveLength(1)
      expect(sheetRows(await readWorkbook(out), SUMMARY_SHEET_NAME)[0]?.[0]).toBe(NO_ROWS_MESSAGE)
    })
  })

  // ─── Geri alma (hiçbir şey silinmemeli) ───────────────────────────────
  describe('bir kontrol tutmazsa her şey geri alınır', () => {
    async function expectNothingChanged(run: () => Promise<unknown>, out: string) {
      const daysBefore = await allDays()
      await expect(run()).rejects.toThrow()
      expect(await allDays()).toEqual(daysBefore)
      expect(await db.select().from(auditLogs).where(eq(auditLogs.action, 'TIMESHEET_FUTURE_PURGE'))).toHaveLength(0)
      await expect(access(out)).rejects.toThrow()
      await expect(access(`${out}.tmp-${process.pid}`)).rejects.toThrow()
    }

    it('Excel yazılamazsa', async () => {
      await seed()
      const out = path.join(dir, 'olmayan-klasor', 'x.xlsx')
      await expectNothingChanged(() => runFutureEntryPurge({ today: TODAY, apply: true, outputPath: out }), out)
    })

    it('korunan günlerin parmak izi değişirse', async () => {
      await seed()
      const real = timesheetRepo.getKeptDaysFingerprint.bind(timesheetRepo)
      vi.spyOn(timesheetRepo, 'getKeptDaysFingerprint')
        .mockImplementationOnce(real)
        .mockImplementationOnce(async (ex, today) => ({ ...(await real(ex, today)), hash: 'farkli' }))
      const out = path.join(dir, 'x.xlsx')
      await expectNothingChanged(() => runFutureEntryPurge({ today: TODAY, apply: true, outputPath: out }), out)
    })

    it('silinen satırlar raporlananlarla birebir aynı değilse', async () => {
      await seed()
      const real = timesheetRepo.deleteFutureDays.bind(timesheetRepo)
      vi.spyOn(timesheetRepo, 'deleteFutureDays').mockImplementationOnce(async (ex, today) => (await real(ex, today)).slice(1))
      const out = path.join(dir, 'x.xlsx')
      await expectNothingChanged(() => runFutureEntryPurge({ today: TODAY, apply: true, outputPath: out }), out)
    })
  })

  // ─── Parmak izinin hassasiyeti ────────────────────────────────────────
  describe('parmak izi', () => {
    it('korunan bir satırdaki en küçük değişikliği yakalar, gelecek günlere bakmaz', async () => {
      await seed()
      const base = await timesheetRepo.getKeptDaysFingerprint(db, TODAY)
      const nullNote = (await allDays()).find((d) => d.day === '2026-11-03')!

      // NULL not → boş metin
      await db.update(timesheetDays).set({ note: '' }).where(eq(timesheetDays.id, nullNote.id))
      const changedNote = await timesheetRepo.getKeptDaysFingerprint(db, TODAY)
      expect(changedNote.count).toBe(base.count)
      expect(changedNote.hash).not.toBe(base.hash)

      // Geri al → aynı parmak izi
      await db.update(timesheetDays).set({ note: null }).where(eq(timesheetDays.id, nullNote.id))
      expect(await timesheetRepo.getKeptDaysFingerprint(db, TODAY)).toEqual(base)

      // İşaret değişimi
      await db.update(timesheetDays).set({ markerCode: 'X' }).where(eq(timesheetDays.id, nullNote.id))
      expect((await timesheetRepo.getKeptDaysFingerprint(db, TODAY)).hash).not.toBe(base.hash)
      await db.update(timesheetDays).set({ markerCode: 'R' }).where(eq(timesheetDays.id, nullNote.id))

      // Gelecek gün değişimi korunan parmak izini etkilemez
      await db.delete(timesheetDays).where(eq(timesheetDays.day, '2027-01-04'))
      expect(await timesheetRepo.getKeptDaysFingerprint(db, TODAY)).toEqual(base)
    })
  })
})
