import { describe, it, expect } from 'vitest'
import ExcelJS from 'exceljs'

import { generateBotExcel } from '../../../src/utils/excelHandler.js'
import type { BotExcelOptions, ExcelEmployee } from '../../../src/utils/excelHandler.js'
import { dateOf, makeEmployees, MONTH, YEAR } from '../../helpers/excelFixtures.js'

/* Bot girdisi şablonsuz üretilir ve İŞKUR botu tarafından okunur
   (apps/bot/server/excelParser.js: 1. satır başlık, sonra IBAN | TC | AD SOYAD
   | gün1..günN, geldi = 1). Maaş tablosunun testleri tests/unit/utils/excel/. */

async function read(buffer: Buffer): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  const ws = wb.worksheets[0]!
  const rows: unknown[][] = []
  ws.eachRow((row) => {
    const values = row.values as unknown[]
    rows.push(values.slice(1))
  })
  return rows
}

function options(employees: ExcelEmployee[], daysMap: BotExcelOptions['daysMap'] = {}): BotExcelOptions {
  return { employees, daysMap, year: YEAR, month: MONTH, locationName: 'MERKEZ' }
}

describe('generateBotExcel', () => {
  it('başlık: IBAN, TC KİMLİK NO, ADI SOYADI ve ayın günleri', async () => {
    const [header] = await read(await generateBotExcel(options([])))
    expect(header).toEqual(['IBAN', 'TC KİMLİK NO', 'ADI SOYADI', ...Array.from({ length: 31 }, (_, i) => i + 1)])
  })

  it('çalışan yoksa yalnızca başlık satırı olur', async () => {
    expect(await read(await generateBotExcel(options([])))).toHaveLength(1)
  })

  it('geldi, izinli ve raporlu günler 1; diğerleri 0', async () => {
    const emp: ExcelEmployee = { id: 'e1', tcNo: '12345678901', firstName: 'Ahmet', lastName: 'Yılmaz', ibanNo: 'TR00' }
    const daysMap = { e1: { [dateOf(1)]: 'X', [dateOf(2)]: 'İ', [dateOf(3)]: 'R', [dateOf(4)]: 'DT', [dateOf(5)]: 'RT' } } as BotExcelOptions['daysMap']
    const [, row] = await read(await generateBotExcel(options([emp], daysMap)))
    expect(row!.slice(0, 3)).toEqual(['TR00', '12345678901', 'AHMET YILMAZ'])
    expect(row!.slice(3, 8)).toEqual([1, 1, 1, 0, 0])
    expect(row!.slice(8).every((v) => v === 0)).toBe(true)
  })

  it('çalışanlar Türkçe alfabeye göre sıralanır', async () => {
    const employees: ExcelEmployee[] = [
      { id: 'a', tcNo: '1', firstName: 'Zeynep', lastName: 'A' },
      { id: 'b', tcNo: '2', firstName: 'Çağrı', lastName: 'B' },
      { id: 'c', tcNo: '3', firstName: 'Cem', lastName: 'C' },
    ]
    const rows = await read(await generateBotExcel(options(employees)))
    expect(rows.slice(1).map((r) => r[2])).toEqual(['CEM C', 'ÇAĞRI B', 'ZEYNEP A'])
  })

  it('1500 çalışan için 1500 satır üretir (bot okuyucusunun 5000 satır sınırının altında)', async () => {
    const rows = await read(await generateBotExcel(options(makeEmployees(1500))))
    expect(rows).toHaveLength(1501)
    expect(new Set(rows.slice(1).map((r) => r[2])).size).toBe(1500)
  })
})
