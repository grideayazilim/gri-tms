import { describe, it, expect, beforeAll } from 'vitest'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import XlsxPopulate from 'xlsx-populate'

import {
  BANKA_LAYOUT,
  BORDRO_LAYOUT,
  ISCI_LAYOUT,
  LIST_LAYOUTS,
  PUANTAJ_LAYOUT,
  bankaRowFormulas,
  bordroRowFormulas,
  footerCells,
  isciRowFormulas,
  puantajRowFormulas,
  type FormulaMap,
} from '../../../../src/utils/excel/timesheetTemplate.js'
import { numberToColumn } from '../../../../src/utils/excel/listSheet.js'
import { sheet } from '../../../helpers/excelFixtures.js'

/* Şablon sözleşmesi: kod, memurlardan alınan şablon dosyasındaki formüllerin
   BİREBİR aynısını yazmalı ve şablonun beklenen satırlarında beklenen içerik
   olmalı. Şablon dosyası değişirse (yeni sürüm gelirse) bu testler hangi
   noktanın uymadığını söyler. */

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TEMPLATE = path.join(__dirname, '../../../../src/templates/timesheet_template.xlsm')

let wb: XlsxPopulate.Workbook
beforeAll(async () => {
  wb = await XlsxPopulate.fromFileAsync(TEMPLATE)
})

function templateFormula(sheetName: string, address: string): string | undefined {
  return sheet(wb, sheetName).cell(address).formula()
}

function expectSameAsTemplate(sheetName: string, row: number, formulas: FormulaMap) {
  for (const [col, formula] of Object.entries(formulas)) {
    const actual = templateFormula(sheetName, `${col}${row}`)
    // Şablonda paylaşımlı formülün alt hücresi metin taşımaz; karşılaştırılacak metin yok
    if (actual === 'SHARED') continue
    expect({ cell: `${col}${row}`, formula }).toEqual({ cell: `${col}${row}`, formula: actual })
  }
}

// Az çalışanlı bir yerleşkede arama aralıkları şablondaki sabit değerlerde kalır
const SMALL_N = 50

describe('şablon formülleri ile kodun ürettiği formüller birebir aynı', () => {
  it('Puantaj B, C, AL, AM (9. ve 10. satır)', () => {
    for (const r of [9, 10]) expectSameAsTemplate(PUANTAJ_LAYOUT.sheetName, r, puantajRowFormulas(r, SMALL_N))
  })

  it('MAAŞ BORDROSU tüm formül sütunları (4. ve 5. satır)', () => {
    for (const r of [4, 5]) expectSameAsTemplate(BORDRO_LAYOUT.sheetName, r, bordroRowFormulas(r, SMALL_N))
  })

  it('banka listesi (3. ve 4. satır, TUTAR sütunu 17. sütunu çekmeye devam eder)', () => {
    for (const r of [3, 4]) expectSameAsTemplate(BANKA_LAYOUT.sheetName, r, bankaRowFormulas(r, SMALL_N))
    expect(bankaRowFormulas(3, SMALL_N).G).toContain(',17,FALSE)')
  })

  it('İşçi Bilgileri V (2. satır)', () => {
    expectSameAsTemplate(ISCI_LAYOUT.sheetName, 2, isciRowFormulas(2, SMALL_N))
  })

  it('kodun ürettiği formül sütunları şablonun örnek satırındaki formül sütunlarını kapsar', () => {
    const cases: [string, number, string[]][] = [
      [PUANTAJ_LAYOUT.sheetName, PUANTAJ_LAYOUT.styleRow, [...Object.keys(puantajRowFormulas(9, 1)), 'AI', 'AJ']],
      [BORDRO_LAYOUT.sheetName, BORDRO_LAYOUT.styleRow, Object.keys(bordroRowFormulas(4, 1))],
      [BANKA_LAYOUT.sheetName, BANKA_LAYOUT.styleRow, Object.keys(bankaRowFormulas(3, 1))],
      [ISCI_LAYOUT.sheetName, ISCI_LAYOUT.styleRow, ['A', ...Object.keys(isciRowFormulas(3, 1))]],
    ]
    for (const [name, row, covered] of cases) {
      const ws = sheet(wb, name)
      const formulaCols: string[] = []
      ws._rows[row]!._cells.forEach((c) => {
        if (c && c.formula() !== undefined) formulaCols.push(numberToColumn(c.columnNumber()))
      })
      expect(formulaCols.filter((c) => !covered.includes(c))).toEqual([])
    }
  })
})

describe('arama aralıkları çalışan sayısı şablonu aşınca büyür', () => {
  it('699 çalışana kadar şablondaki değer ($D$700) kalır', () => {
    expect(puantajRowFormulas(9, 699).B).toContain("'İşçi Bilgileri'!$A$2:$D$700,")
  })

  it('1500 çalışanda son çalışanın satırına ($D$1501) kadar uzar', () => {
    expect(puantajRowFormulas(9, 1500).B).toContain("'İşçi Bilgileri'!$A$2:$D$1501,")
    expect(bordroRowFormulas(4, 1500).B).toContain('$D$1501,')
    expect(bankaRowFormulas(3, 1500).B).toContain('$D$1501,')
    expect(isciRowFormulas(2, 1500).V).toBe('COUNTIF($B$2:$B$1501,D2)')
  })

  it("banka listesinin bordroya bakan aralığı bordronun son satırına uzar ($V$573 → $V$1503)", () => {
    expect(bankaRowFormulas(3, 570).G).toContain("'MAAŞ BORDROSU'!$A$4:$V$573,")
    expect(bankaRowFormulas(3, 1500).G).toContain("'MAAŞ BORDROSU'!$A$4:$V$1503,")
  })
})

describe('sayfalar arası satır eşlemesi (aynı çalışan her sayfada aynı sırada)', () => {
  it('bordro satırı İşçi Bilgileri ve Puantaj satırına doğru bakar', () => {
    const f = bordroRowFormulas(1503, 1500) // 1500. çalışan
    expect(f.A).toBe("IF('İşçi Bilgileri'!A1501=\"\",\"\",'İşçi Bilgileri'!A1501)")
    expect(f.E).toBe('IF($A1503="","",Puantaj!AJ1508)')
    expect(f.J).toContain("'İşçi Bilgileri'!M1501")
  })

  it('banka satırı İşçi Bilgileri satırına doğru bakar', () => {
    expect(bankaRowFormulas(1502, 1500).A).toBe("'İşçi Bilgileri'!A1501")
  })
})

describe('TOPLAM satırları', () => {
  it('bordro: her toplam son çalışana kadar, R = H + I', () => {
    const cells = footerCells(BORDRO_LAYOUT, 50, 54)
    expect(cells).toContainEqual({ rowOffset: 1, column: 'E', formula: 'ROUND(SUM(E4:E53),2)' })
    expect(cells).toContainEqual({ rowOffset: 1, column: 'S', formula: 'ROUND(SUM(S4:S53),2)' })
    expect(cells).toContainEqual({ rowOffset: 1, column: 'R', formula: 'H55+I55' })
    // Şablonda L ve O sütunlarının toplamı yok
    expect(cells.find((c) => c.column === 'L' || c.column === 'O')).toBeUndefined()
  })

  it('banka: G toplamı son çalışana kadar', () => {
    expect(footerCells(BANKA_LAYOUT, 50, 53)).toEqual([{ rowOffset: 0, column: 'G', formula: 'SUM(G3:G52)' }])
  })

  it('çalışan yoksa toplamlar formül değil 0 (boş aralık TOPLAM satırını kapsayıp döngü yapmasın)', () => {
    expect(footerCells(BANKA_LAYOUT, 0, 3)).toEqual([{ rowOffset: 0, column: 'G', value: 0 }])
    expect(footerCells(BORDRO_LAYOUT, 0, 4).every((c) => c.column === 'R' || c.value === 0)).toBe(true)
  })
})

describe('şablonun satır düzeni', () => {
  const at = (name: string, addr: string) => sheet(wb, name).cell(addr).value()

  it('başlık satırları beklenen yerde', () => {
    expect(at(PUANTAJ_LAYOUT.sheetName, `A${PUANTAJ_LAYOUT.headerRow}`)).toBe('Sıra No')
    expect(at(BORDRO_LAYOUT.sheetName, `A${BORDRO_LAYOUT.headerRow}`)).toBe('S.NO.')
    expect(at(BANKA_LAYOUT.sheetName, `A${BANKA_LAYOUT.headerRow}`)).toBe('NO')
    expect(at(ISCI_LAYOUT.sheetName, `B${ISCI_LAYOUT.headerRow}`)).toBe('ADI SOYADI')
  })

  it('imza blokları ve TOPLAM satırları beklenen yerde', () => {
    expect(at(PUANTAJ_LAYOUT.sheetName, 'C455')).toBe('HAZIRLAYAN')
    expect(at(PUANTAJ_LAYOUT.sheetName, 'C459')).toBe('UNVAN')
    expect(at(BORDRO_LAYOUT.sheetName, 'C454')).toBe('TOPLAM')
    expect(at(BORDRO_LAYOUT.sheetName, 'B457')).toBe('HAZIRLAYAN')
    expect(at(BORDRO_LAYOUT.sheetName, 'B461')).toBe('UNVAN')
    expect(at(BANKA_LAYOUT.sheetName, 'F393')).toBe('TOPLAM')
    expect(at(BANKA_LAYOUT.sheetName, 'B395')).toBe('HAZIRLAYAN')
    expect(at(BANKA_LAYOUT.sheetName, 'B399')).toBe('UNVAN')
  })

  it('imza bloğunun altında şablonda başka içerik yok', () => {
    for (const layout of LIST_LAYOUTS) {
      if (!layout.footer) continue
      const ws = sheet(wb, layout.sheetName)
      for (let r = layout.footer.toRow + 1; r < ws._rows.length; r++) {
        const row = ws._rows[r]
        const used = row?._cells.some((c) => c && (c.formula() !== undefined || (c.value() ?? '') !== ''))
        expect({ sheet: layout.sheetName, row: r, used: Boolean(used) }).toEqual({ sheet: layout.sheetName, row: r, used: false })
      }
    }
  })
})
