import { describe, it, expect } from 'vitest'
import {
  buildWeeklyLimitWorkbook,
  VIOLATIONS_SHEET_NAME,
  INFO_SHEET_NAME,
  VIOLATION_COLUMNS,
  type WeeklyLimitReportRow,
} from '../../../../src/utils/excel/weeklyLimitReport.js'

const meta = { generatedAt: new Date('2026-12-21T09:00:00Z'), maxWeeklyDays: 3 }

const row: WeeklyLimitReportRow = {
  firstName: 'AYŞE',
  lastName: 'YILMAZ',
  tcNo: '01234567890',
  isActive: false,
  unitName: 'Kütüphane',
  locationName: 'Esenboğa',
  weekStart: '2026-12-28',
  days: ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-02'],
}

describe('buildWeeklyLimitWorkbook', () => {
  it('başlıkları sırasıyla yazar', () => {
    const sheet = buildWeeklyLimitWorkbook([row], meta).getWorksheet(VIOLATIONS_SHEET_NAME)!
    const headers = VIOLATION_COLUMNS.map((_, i) => sheet.getRow(1).getCell(i + 1).value)
    expect(headers).toEqual(VIOLATION_COLUMNS.map((c) => c.header))
  })

  it('aşım satırını okunur biçimde yazar', () => {
    const sheet = buildWeeklyLimitWorkbook([row], meta).getWorksheet(VIOLATIONS_SHEET_NAME)!
    const r = sheet.getRow(2)
    expect(r.getCell('location').value).toBe('Esenboğa')
    expect(r.getCell('unit').value).toBe('Kütüphane')
    expect(r.getCell('name').value).toBe('AYŞE YILMAZ')
    // Baştaki sıfır korunmalı
    expect(r.getCell('tcNo').value).toBe('01234567890')
    expect(r.getCell('status').value).toBe('Pasif')
    expect(r.getCell('week').value).toBe('28.12.2026 – 03.01.2027')
    expect(r.getCell('paidDays').value).toBe(4)
    expect(r.getCell('limit').value).toBe(3)
    expect(r.getCell('excess').value).toBe(1)
    expect(r.getCell('distribution').value).toBe('Aralık: 3, Ocak: 1')
    expect(r.getCell('days').value).toBe('29.12.2026, 30.12.2026, 31.12.2026, 02.01.2027')
  })

  it('aşım yoksa bunu açıkça yazar', () => {
    const sheet = buildWeeklyLimitWorkbook([], meta).getWorksheet(VIOLATIONS_SHEET_NAME)!
    expect(sheet.getRow(2).getCell(1).value).toBe('Aşım bulunamadı.')
  })

  it('bilgi sayfasında sınır ve aşım sayısı yer alır', () => {
    const info = buildWeeklyLimitWorkbook([row, row], meta).getWorksheet(INFO_SHEET_NAME)!
    const values = new Map<string, unknown>()
    info.eachRow((r) => values.set(String(r.getCell(1).value), r.getCell(2).value))
    expect(values.get('Haftalık sınır')).toBe('3 gün')
    expect(values.get('Aşım sayısı')).toBe(2)
  })
})
