/* Maaş tablosu Excel testleri için ortak veri ve okuma yardımcıları. */
import JSZip from 'jszip'
import XlsxPopulate from 'xlsx-populate'
import type { MarkerCode } from '@timesheet/shared'

import type { ExcelEmployee, TimesheetExcelOptions } from '../../src/utils/excelHandler.js'

const FIRST = ['AHMET', 'Ayşe', 'çağrı', 'İrem', 'şükrü', 'Özge', 'ümit', 'Gül']
const LAST = ['Yılmaz', 'KAYA', 'demir', 'Çelik', 'Şahin', 'Öztürk']
const MARKER_CYCLE: (MarkerCode | null)[] = ['X', 'X', 'X', 'İ', 'X', 'R', null, 'DT', 'X', 'RT']

export const YEAR = 2026
export const MONTH = 3 // 31 gün

export function makeEmployees(n: number): ExcelEmployee[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `emp-${i}`,
    tcNo: i % 97 === 5 ? null : String(10000000000 + i * 13),
    firstName: FIRST[i % FIRST.length]!,
    lastName: `${LAST[i % LAST.length]!}${i}`,
    ibanNo: i % 53 === 7 ? null : `TR${String(i).padStart(24, '0')}`,
    unitId: `unit-${i % 3}`,
    unitName: `birim ${i % 3}`,
    startDate: '2026-02-01',
    endDate: i % 11 === 0 ? '2026-03-20' : null,
  }))
}

export function dateOf(day: number): string {
  return `${YEAR}-${String(MONTH).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** i. çalışanın d. günündeki işaret (null = boş). */
export function markerOf(i: number, day: number): MarkerCode | null {
  return MARKER_CYCLE[(i + day) % MARKER_CYCLE.length] ?? null
}

export function makeOptions(n: number): TimesheetExcelOptions {
  const employees = makeEmployees(n)
  const daysMap: Record<string, Record<string, MarkerCode>> = {}
  employees.forEach((e, i) => {
    const days: Record<string, MarkerCode> = {}
    for (let d = 1; d <= 31; d++) {
      const m = markerOf(i, d)
      if (m) days[dateOf(d)] = m
    }
    daysMap[e.id] = days
  })
  return {
    employees,
    daysMap,
    dailyWage: 1375.5,
    year: YEAR,
    month: MONTH,
    locationName: 'merkez',
    programNo: 'PRG-1',
    periodStartDate: '2026-02-01',
    periodEndDate: '2026-12-31',
  }
}

/** Şablondaki sayfa sırası (xl/worksheets/sheetN.xml). */
export const SHEET_FILE = {
  'VERİLER': 1,
  'İşçi Bilgileri': 2,
  'Puantaj': 3,
  'MAAŞ BORDROSU': 4,
  'banka listesi son': 5,
} as const

export interface OpenedWorkbook {
  wb: XlsxPopulate.Workbook
  /** Bir sayfanın ham XML'i; kişisel görünüm (customSheetViews) bloğu çıkarılmış. */
  sheetXml(name: keyof typeof SHEET_FILE): string
  workbookXml: string
}

export async function openWorkbook(buffer: Buffer): Promise<OpenedWorkbook> {
  const zip = await JSZip.loadAsync(buffer)
  const files: Record<string, string> = {}
  for (const [name, n] of Object.entries(SHEET_FILE)) {
    const xml = await zip.file(`xl/worksheets/sheet${n}.xml`)!.async('string')
    files[name] = xml.replace(/<customSheetViews>[\s\S]*?<\/customSheetViews>/g, '')
  }
  const workbookXml = await zip.file('xl/workbook.xml')!.async('string')
  const wb = await XlsxPopulate.fromDataAsync(buffer)
  return { wb, sheetXml: (name) => files[name]!, workbookXml }
}

/** Sayfada değeri ya da formülü olan son satır. */
export function lastUsedRow(ws: XlsxPopulate.Sheet): number {
  let last = 0
  ws._rows.forEach((row, r) => {
    if (!row) return
    const used = row._cells.some((c) => c && (c.formula() !== undefined || (c.value() !== undefined && c.value() !== '')))
    if (used) last = r
  })
  return last
}

export function sheet(wb: XlsxPopulate.Workbook, name: string): XlsxPopulate.Sheet {
  const ws = wb.sheet(name)
  if (!ws) throw new Error(`sayfa yok: ${name}`)
  return ws
}
