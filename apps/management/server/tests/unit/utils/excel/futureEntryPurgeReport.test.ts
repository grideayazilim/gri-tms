import { describe, it, expect } from 'vitest'
import type ExcelJS from 'exceljs'
import {
  buildFutureEntryPurgeWorkbook,
  formatResponsibles,
  formatPeriodName,
  groupByEmployeePeriod,
  SUMMARY_SHEET_NAME,
  ENTRIES_SHEET_NAME,
  INFO_SHEET_NAME,
  SUMMARY_COLUMNS,
  ENTRY_COLUMNS,
  NO_ROWS_MESSAGE,
  type FutureEntryReportRow,
} from '../../../../src/utils/excel/futureEntryPurgeReport.js'

const meta = { generatedAt: new Date('2026-12-21T09:00:00Z'), today: '2026-12-21', applied: true }

const base: FutureEntryReportRow = {
  employeeId: 'e1',
  firstName: 'AYŞE',
  lastName: 'YILMAZ',
  tcNo: '01234567890',
  isActive: true,
  unitName: 'Kütüphane',
  locationName: 'Esenboğa',
  periodYear: 2026,
  periodMonth: 12,
  periodIsDeleted: false,
  day: '2026-12-22',
  markerCode: 'X',
  note: null,
  responsibles: [{ username: 'aysel', status: 'ACTIVE' }],
}

const rows: FutureEntryReportRow[] = [
  base,
  { ...base, day: '2026-12-23', markerCode: 'R', note: 'raporlu' },
  { ...base, periodYear: 2027, periodMonth: 1, day: '2027-01-04' },
  { ...base, employeeId: 'e2', firstName: 'ALİ', tcNo: null, isActive: false, responsibles: [] },
]

function info(wb: ExcelJS.Workbook): Map<string, unknown> {
  const values = new Map<string, unknown>()
  wb.getWorksheet(INFO_SHEET_NAME)!.eachRow((r) => values.set(String(r.getCell(1).value), r.getCell(2).value))
  return values
}

describe('formatResponsibles', () => {
  it('sorumlu yoksa açıkça yazar', () => {
    expect(formatResponsibles([])).toBe('Sorumlu yok')
  })

  it('süresi dolmuş hesabı belirtir', () => {
    expect(formatResponsibles([
      { username: 'aysel', status: 'ACTIVE' },
      { username: 'burak', status: 'EXPIRED' },
    ])).toBe('aysel, burak (süresi dolmuş)')
  })
})

describe('formatPeriodName', () => {
  it('Türkçe ay adıyla yazar, silinmiş dönemi belirtir', () => {
    expect(formatPeriodName(2027, 1, false)).toBe('Ocak 2027')
    expect(formatPeriodName(2027, 2, true)).toBe('Şubat 2027 (silinmiş dönem)')
  })
})

describe('groupByEmployeePeriod', () => {
  it('çalışan + dönem başına gruplar, sırayı korur', () => {
    const groups = groupByEmployeePeriod(rows)
    expect(groups.map((g) => g.map((r) => r.day))).toEqual([
      ['2026-12-22', '2026-12-23'],
      ['2027-01-04'],
      ['2026-12-22'],
    ])
  })
})

describe('buildFutureEntryPurgeWorkbook', () => {
  it('başlıkları sırasıyla yazar', () => {
    const wb = buildFutureEntryPurgeWorkbook(rows, meta)
    const headers = (name: string, count: number) =>
      Array.from({ length: count }, (_, i) => wb.getWorksheet(name)!.getRow(1).getCell(i + 1).value)
    expect(headers(SUMMARY_SHEET_NAME, SUMMARY_COLUMNS.length)).toEqual(SUMMARY_COLUMNS.map((c) => c.header))
    expect(headers(ENTRIES_SHEET_NAME, ENTRY_COLUMNS.length)).toEqual(ENTRY_COLUMNS.map((c) => c.header))
  })

  it('özet satırında sorumlu, gün sayısı, ücretli gün ve günler yer alır', () => {
    const sheet = buildFutureEntryPurgeWorkbook(rows, meta).getWorksheet(SUMMARY_SHEET_NAME)!
    const r = sheet.getRow(2)
    expect(r.getCell('responsibles').value).toBe('aysel')
    expect(r.getCell('tcNo').value).toBe('01234567890')
    expect(r.getCell('status').value).toBe('Aktif')
    expect(r.getCell('period').value).toBe('Aralık 2026')
    expect(r.getCell('dayCount').value).toBe(2)
    expect(r.getCell('paidCount').value).toBe(1) // R ücretli değil
    expect(r.getCell('days').value).toBe('22.12.2026, 23.12.2026')

    const passive = sheet.getRow(4)
    expect(passive.getCell('responsibles').value).toBe('Sorumlu yok')
    expect(passive.getCell('tcNo').value).toBe('')
    expect(passive.getCell('status').value).toBe('Pasif')
  })

  it('kayıtlar sayfası her günü işaret ve notuyla yazar', () => {
    const sheet = buildFutureEntryPurgeWorkbook(rows, meta).getWorksheet(ENTRIES_SHEET_NAME)!
    expect(sheet.rowCount).toBe(rows.length + 1)
    const r = sheet.getRow(3)
    expect(r.getCell('day').value).toBe('23.12.2026')
    expect(r.getCell('marker').value).toBe('R')
    expect(r.getCell('note').value).toBe('raporlu')
  })

  it('bilgi sayfası uygulamayı, bugünü ve sayıları yazar', () => {
    const values = info(buildFutureEntryPurgeWorkbook(rows, meta))
    expect(String(values.get('İşlem'))).toContain('UYGULANDI')
    expect(String(values.get('Bugün kabul edilen gün'))).toContain('21.12.2026')
    expect(values.get('Gün sayısı')).toBe(4)
    expect(values.get('Çalışan sayısı')).toBe(2)
  })

  it('önizlemede hiçbir şeyin silinmediğini yazar', () => {
    const values = info(buildFutureEntryPurgeWorkbook(rows, { ...meta, applied: false }))
    expect(String(values.get('İşlem'))).toContain('ÖNİZLEME — hiçbir kayıt silinmedi')
  })

  it('kayıt yoksa bunu açıkça yazar', () => {
    const wb = buildFutureEntryPurgeWorkbook([], meta)
    expect(wb.getWorksheet(SUMMARY_SHEET_NAME)!.getRow(2).getCell(1).value).toBe(NO_ROWS_MESSAGE)
    expect(wb.getWorksheet(ENTRIES_SHEET_NAME)!.getRow(2).getCell(1).value).toBe(NO_ROWS_MESSAGE)
  })
})
