/* ========================================================================
   HAFTALIK SINIR AŞIM RAPORU — SORGU TESTLERİ
   timesheetRepo.findWeeklyLimitViolations gerçek PostgreSQL üzerinde:
   dönemler arası sayım, silinmiş dönem, pasif çalışan, ücretsiz işaret ve
   SQL hafta tanımının ortak paketle aynı olması.
   ======================================================================== */
import { describe, it, expect, beforeEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { getWeekStart } from '@timesheet/shared'

import { db } from '../../src/config/database.js'
import { periods } from '../../database/schema.js'
import { timesheetRepo } from '../../src/repositories/timesheetRepo.js'
import { buildWeeklyLimitWorkbook, VIOLATIONS_SHEET_NAME } from '../../src/utils/excel/weeklyLimitReport.js'
import {
  cleanDb,
  createLocation,
  createUnit,
  createEmployee,
  createPeriod,
  createSettings,
  createTimesheetsBulk,
} from '../helpers/testDb.js'

const MAX = 3
const marks = (days: string[], markerCode = 'X') => days.map((day) => ({ day, markerCode }))

describe('Haftalık sınır aşım raporu sorgusu', () => {
  beforeEach(async () => {
    await cleanDb()
    await createSettings({ maxWeeklyDays: MAX })
  })

  async function setup() {
    const location = await createLocation()
    const unit = await createUnit(location.id)
    const december = await createPeriod(2026, 12, { startDate: '2026-12-01', endDate: '2026-12-31' })
    const january = await createPeriod(2027, 1, { startDate: '2027-01-01', endDate: '2027-01-31' })
    return { unit, december, january }
  }

  it('ay ve yıl geçişindeki haftayı iki dönemden birlikte sayar', async () => {
    const { unit, december, january } = await setup()
    const emp = await createEmployee(unit.id)
    await createTimesheetsBulk(december.id, unit.id, [emp.id], marks(['2026-12-29', '2026-12-30', '2026-12-31']))
    await createTimesheetsBulk(january.id, unit.id, [emp.id], marks(['2027-01-02']))

    const rows = await timesheetRepo.findWeeklyLimitViolations(db, MAX)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      employeeId: emp.id,
      weekStart: '2026-12-28',
      days: ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-02'],
      isActive: true,
    })
  })

  it('SQL hafta tanımı ortak paketteki getWeekStart ile aynıdır', async () => {
    const { unit, december, january } = await setup()
    const emp = await createEmployee(unit.id)
    // Hafta başı Pazartesi, sonu Pazar: 28 Aralık – 3 Ocak
    await createTimesheetsBulk(december.id, unit.id, [emp.id], marks(['2026-12-28', '2026-12-31']))
    await createTimesheetsBulk(january.id, unit.id, [emp.id], marks(['2027-01-01', '2027-01-03']))

    const [row] = await timesheetRepo.findWeeklyLimitViolations(db, MAX)

    expect(row).toBeDefined()
    for (const day of row!.days) {
      expect(getWeekStart(day)).toBe(row!.weekStart)
    }
  })

  it('sınıra eşit hafta, ücretsiz işaret ve silinmiş dönem listelenmez', async () => {
    const { unit, december, january } = await setup()
    const atLimit = await createEmployee(unit.id)
    const withUnpaid = await createEmployee(unit.id)
    const inDeleted = await createEmployee(unit.id)

    await createTimesheetsBulk(january.id, unit.id, [atLimit.id], marks(['2027-01-04', '2027-01-05', '2027-01-06']))
    await createTimesheetsBulk(january.id, unit.id, [withUnpaid.id], [
      ...marks(['2027-01-04', '2027-01-05', '2027-01-06']),
      ...marks(['2027-01-07'], 'R'),
      ...marks(['2027-01-08'], 'İ'),
    ])
    await createTimesheetsBulk(december.id, unit.id, [inDeleted.id], marks(['2026-12-29', '2026-12-30', '2026-12-31']))
    await createTimesheetsBulk(january.id, unit.id, [inDeleted.id], marks(['2027-01-02']))
    await db.update(periods).set({ isDeleted: true }).where(eq(periods.id, december.id))

    expect(await timesheetRepo.findWeeklyLimitViolations(db, MAX)).toEqual([])
  })

  it('pasif çalışanlar listelenir', async () => {
    const { unit, january } = await setup()
    const passive = await createEmployee(unit.id, { isActive: false })
    await createTimesheetsBulk(january.id, unit.id, [passive.id], marks(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07']))

    const rows = await timesheetRepo.findWeeklyLimitViolations(db, MAX)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ employeeId: passive.id, isActive: false })
  })

  it('aynı gün eski bir hatayla iki dönemde kayıtlıysa bir kez sayılır', async () => {
    const { unit, december, january } = await setup()
    const emp = await createEmployee(unit.id)
    // 31 Aralık hem Aralık'ta hem Ocak'ta kayıtlı — gerçekte 3 gün
    await createTimesheetsBulk(december.id, unit.id, [emp.id], marks(['2026-12-29', '2026-12-30', '2026-12-31']))
    await createTimesheetsBulk(january.id, unit.id, [emp.id], marks(['2026-12-31']))

    expect(await timesheetRepo.findWeeklyLimitViolations(db, MAX)).toEqual([])
  })

  it('sorgu sonucu Excel çalışma kitabına aktarılır', async () => {
    const { unit, january } = await setup()
    const emp = await createEmployee(unit.id)
    await createTimesheetsBulk(january.id, unit.id, [emp.id], marks(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07']))

    const rows = await timesheetRepo.findWeeklyLimitViolations(db, MAX)
    const workbook = buildWeeklyLimitWorkbook(rows, { generatedAt: new Date(), maxWeeklyDays: MAX })
    const sheet = workbook.getWorksheet(VIOLATIONS_SHEET_NAME)!

    expect(sheet.rowCount).toBe(2)
    expect(sheet.getRow(2).getCell('name').value).toBe(`${emp.firstName} ${emp.lastName}`)
    expect(sheet.getRow(2).getCell('paidDays').value).toBe(4)
  })
})
