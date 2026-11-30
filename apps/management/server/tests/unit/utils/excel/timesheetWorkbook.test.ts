import { describe, it, expect, beforeAll, vi } from 'vitest'
import fs from 'fs'

import { generateTimesheetExcel, MAX_EXPORT_EMPLOYEES } from '../../../../src/utils/excelHandler.js'
import { AppError } from '../../../../src/utils/AppError.js'
import {
  dateOf,
  lastUsedRow,
  makeOptions,
  markerOf,
  openWorkbook,
  sheet,
  type OpenedWorkbook,
} from '../../../helpers/excelFixtures.js'

/* Maaş tablosu gerçek şablonla üretilir ve dosya geri okunarak doğrulanır.
   Eskiden şablonda 390 satırlık sabit yer vardı; artık satırlar koddan
   üretiliyor. Her boyutta: her çalışan her sayfada tam bir kez ve doğru
   satırda, formüller kendi satırına ve doğru kişiye bakıyor, TOPLAM ve imza
   bloğu son çalışanın hemen altında, baskı alanı/filtre/biçim aralıkları
   çalışan sayısına göre. */

const SIZES = [0, 1, 2, 390, 391, 1500] as const
const opened = new Map<number, OpenedWorkbook>()

beforeAll(async () => {
  for (const n of SIZES) opened.set(n, await openWorkbook(await generateTimesheetExcel(makeOptions(n))))
}, 120_000)

const get = (n: number) => opened.get(n)!
const isciRow = (i: number) => 2 + i
const puantajRow = (i: number) => 9 + i
const bordroRow = (i: number) => 4 + i
const bankaRow = (i: number) => 3 + i

describe.each(SIZES)('%i çalışan', (n) => {
  const options = makeOptions(n)

  describe('İşçi Bilgileri', () => {
    it('her çalışan sırasıyla, kimlik ve banka bilgileriyle yazılır', () => {
      const ws = sheet(get(n).wb, 'İşçi Bilgileri')
      options.employees.forEach((e, i) => {
        const r = isciRow(i)
        expect(ws.cell(`A${r}`).value()).toBe(i + 1)
        expect(ws.cell(`B${r}`).value()).toBe(`${e.firstName.toLocaleUpperCase('tr-TR')} ${e.lastName.toLocaleUpperCase('tr-TR')}`)
        // Dosyada metin olarak saklanır (t="s"); xlsx-populate rakamlı metni sayı olarak geri okur
        expect(String(ws.cell(`D${r}`).value() ?? '')).toBe(e.tcNo ?? '')
        expect(ws.cell(`E${r}`).value()).toBe((e.unitName ?? '').toLocaleUpperCase('tr-TR'))
        expect(ws.cell(`F${r}`).value() ?? '').toBe(e.ibanNo ?? '')
        expect(ws.cell(`I${r}`).value()).toBe('01.02.2026')
        expect(ws.cell(`J${r}`).value()).toBe(e.endDate ? '20.03.2026' : undefined)
        expect(ws.cell(`V${r}`).formula()).toBe(`COUNTIF($B$2:$B$${Math.max(501, n + 1)},D${r})`)
      })
    })

    it('son çalışandan sonra satır yok', () => {
      expect(lastUsedRow(sheet(get(n).wb, 'İşçi Bilgileri'))).toBe(Math.max(1, n + 1))
    })
  })

  describe('Puantaj', () => {
    it('her çalışanın sıra numarası, günlük işaretleri ve formülleri kendi satırında', () => {
      const ws = sheet(get(n).wb, 'Puantaj')
      const end = Math.max(700, n + 1)
      options.employees.forEach((_, i) => {
        const r = puantajRow(i)
        expect(ws.cell(`A${r}`).value()).toBe(i + 1)
        for (let d = 1; d <= 31; d++) {
          expect(ws.row(r).cell(d + 3).value()).toBe(markerOf(i, d) ?? undefined)
        }
        expect(ws.cell(`B${r}`).formula()).toBe(
          `CONCATENATE(IF($A${r}="","",VLOOKUP($A${r},'İşçi Bilgileri'!$A$2:$D$${end},2,FALSE))," ",IF($A${r}="","",VLOOKUP($A${r},'İşçi Bilgileri'!$A$2:$D$${end},3,FALSE)))`,
        )
        expect(ws.cell(`AI${r}`).formula()).toBe(`31-COUNTIF(D${r}:AH${r},"X")`)
        expect(ws.cell(`AJ${r}`).formula()).toBe(`COUNTIF(D${r}:AH${r},"X")`)
        expect(ws.cell(`AL${r}`).formula()).toContain(`$J$${end},9,FALSE`)
      })
      // daysMap tarihleri ile sütunlar eşleşiyor mu (1. gün = D sütunu)
      if (n > 0) expect(options.daysMap['emp-0']![dateOf(1)] ?? undefined).toBe(ws.cell('D9').value())
    })

    it('başlıktaki EKSİK GÜN / TOPLAM son çalışana kadar toplar', () => {
      const ws = sheet(get(n).wb, 'Puantaj')
      if (n === 0) {
        expect(ws.cell('AI8').formula()).toBe('CONCATENATE("EKSİK GÜN ",0)')
      } else {
        expect(ws.cell('AI8').formula()).toBe(`CONCATENATE("EKSİK GÜN ",SUM(AI9:AI${8 + n}))`)
        expect(ws.cell('AJ8').formula()).toBe(`CONCATENATE("TOPLAM ",SUM(AJ9:AJ${8 + n}))`)
      }
    })

    it('imza bloğu son çalışanın hemen altında, sonrasında bir şey yok', () => {
      const ws = sheet(get(n).wb, 'Puantaj')
      const f = 9 + n // şablonda 454: boş ara satır
      expect(ws.cell(`C${f}`).value()).toBeUndefined()
      expect(ws.cell(`C${f + 1}`).value()).toBe('HAZIRLAYAN')
      expect(ws.cell(`S${f + 1}`).value()).toBe('KONTROL EDEN')
      expect(ws.cell(`AI${f + 1}`).value()).toBe('ONAYLAYAN')
      expect(ws.cell(`C${f + 4}`).value()).toBe('AD SOYAD')
      expect(ws.cell(`C${f + 5}`).value()).toBe('UNVAN')
      expect(lastUsedRow(ws)).toBe(f + 5)
      expect(Object.keys(ws._mergeCells)).toEqual(expect.arrayContaining([`C${f + 1}:I${f + 1}`, `AI${f + 5}:AK${f + 5}`]))
    })
  })

  describe('MAAŞ BORDROSU', () => {
    it('her satır aynı çalışanın İşçi Bilgileri ve Puantaj satırına bakar', () => {
      const ws = sheet(get(n).wb, 'MAAŞ BORDROSU')
      options.employees.forEach((_, i) => {
        const r = bordroRow(i)
        expect(ws.cell(`A${r}`).formula()).toBe(`IF('İşçi Bilgileri'!A${isciRow(i)}="","",'İşçi Bilgileri'!A${isciRow(i)})`)
        expect(ws.cell(`D${r}`).formula()).toBe(`IF($A${r}="","",VERİLER!$C$5)`)
        expect(ws.cell(`E${r}`).formula()).toBe(`IF($A${r}="","",Puantaj!AJ${puantajRow(i)})`)
        expect(ws.cell(`F${r}`).formula()).toBe(`IFERROR(ROUND(D${r}*E${r},2),0)`)
        expect(ws.cell(`S${r}`).formula()).toBe(`ROUND(F${r},3)`)
        expect(ws.cell(`Q${r}`).value()).toBe(0)
      })
    })

    it('TOPLAM son çalışana kadar toplar, imza bloğu hemen altında', () => {
      const ws = sheet(get(n).wb, 'MAAŞ BORDROSU')
      const f = 4 + n // şablonda 453: ince ara satır
      const total = f + 1
      expect(ws.row(f)._node.attributes.ht).toBe(1.5)
      expect(ws.cell(`L${f}`).formula()).toBeUndefined()
      expect(ws.cell(`C${total}`).value()).toBe('TOPLAM')
      for (const c of ['E', 'F', 'G', 'H', 'I', 'J', 'K', 'M', 'N', 'P', 'Q', 'S', 'T', 'U', 'V']) {
        if (n === 0) expect(ws.cell(`${c}${total}`).value()).toBe(0)
        else expect(ws.cell(`${c}${total}`).formula()).toBe(`ROUND(SUM(${c}4:${c}${3 + n}),2)`)
      }
      expect(ws.cell(`R${total}`).formula()).toBe(`H${total}+I${total}`)
      expect(ws.cell(`B${f + 4}`).value()).toBe('HAZIRLAYAN')
      expect(ws.cell(`R${f + 4}`).value()).toBe('ONAYLAYAN')
      expect(ws.cell(`B${f + 8}`).value()).toBe('UNVAN')
      expect(lastUsedRow(ws)).toBe(f + 8)
    })
  })

  describe('banka listesi son', () => {
    it('her satır kendi çalışanına bakar (eski şablondaki 341-392 kayması yok)', () => {
      const ws = sheet(get(n).wb, 'banka listesi son')
      options.employees.forEach((_, i) => {
        const r = bankaRow(i)
        expect(ws.cell(`A${r}`).formula()).toBe(`'İşçi Bilgileri'!A${isciRow(i)}`)
        expect(ws.cell(`G${r}`).formula()).toBe(
          `IF($A${r}="","",VLOOKUP($A${r},'MAAŞ BORDROSU'!$A$4:$V$${Math.max(573, n + 3)},17,FALSE))`,
        )
        expect(ws.cell(`D${r}`).value()).toBe(35527490)
        expect(ws.cell(`E${r}`).value()).toBe('TR650001200919400004000187')
      })
    })

    it('TOPLAM son çalışana kadar, TOPLAM satırında kişi bilgisi yok', () => {
      const ws = sheet(get(n).wb, 'banka listesi son')
      const t = 3 + n
      expect(ws.cell(`F${t}`).value()).toBe('TOPLAM')
      if (n === 0) expect(ws.cell(`G${t}`).value()).toBe(0)
      else expect(ws.cell(`G${t}`).formula()).toBe(`SUM(G3:G${2 + n})`)
      for (const c of ['A', 'B', 'C']) expect(ws.cell(`${c}${t}`).formula()).toBeUndefined()
      expect(ws.cell(`B${t + 2}`).value()).toBe('HAZIRLAYAN')
      expect(ws.cell(`B${t + 6}`).value()).toBe('UNVAN')
      expect(lastUsedRow(ws)).toBe(t + 6)
    })
  })

  it('her çalışan bordroda ve banka listesinde tam bir kez yer alır', () => {
    const { wb } = get(n)
    const refs = (name: string, first: number, re: RegExp) => {
      const ws = sheet(wb, name)
      return Array.from({ length: n }, (_, i) => Number(re.exec(ws.cell(`A${first + i}`).formula() ?? '')?.[1]))
    }
    const expected = Array.from({ length: n }, (_, i) => isciRow(i))
    expect(refs('MAAŞ BORDROSU', 4, /'İşçi Bilgileri'!A(\d+)=/)).toEqual(expected)
    expect(refs('banka listesi son', 3, /'İşçi Bilgileri'!A(\d+)$/)).toEqual(expected)
  })

  it('hiçbir satır gizli değil ve elle konmuş sayfa sonu yok', () => {
    for (const name of ['İşçi Bilgileri', 'Puantaj', 'MAAŞ BORDROSU', 'banka listesi son'] as const) {
      const xml = get(n).sheetXml(name)
      expect(xml).not.toMatch(/<row [^>]*hidden="1"/)
      expect(xml).not.toContain('<rowBreaks')
    }
  })

  it('baskı alanı ve her sayfada tekrar eden başlık satırı çalışan sayısına göre', () => {
    const xml = get(n).workbookXml
    const name = (sheetName: string, defined: string) =>
      new RegExp(`<definedName name="${defined}" localSheetId="\\d">'${sheetName}'!([^<]+)</definedName>`).exec(xml)?.[1]
    expect(name('İşçi Bilgileri', '_xlnm.Print_Area')).toBe(`$A$1:$V$${Math.max(1, n + 1)}`)
    expect(name('Puantaj', '_xlnm.Print_Area')).toBe(`$A$1:$AK$${14 + n}`)
    expect(name('MAAŞ BORDROSU', '_xlnm.Print_Area')).toBe(`$A$1:$V$${12 + n}`)
    expect(name('banka listesi son', '_xlnm.Print_Area')).toBe(`$A$1:$G$${9 + n}`)
    expect(name('Puantaj', '_xlnm.Print_Titles')).toBe('$8:$8')
    expect(name('MAAŞ BORDROSU', '_xlnm.Print_Titles')).toBe('$3:$3')
    expect(name('banka listesi son', '_xlnm.Print_Titles')).toBe('$2:$2')
    expect(name('İşçi Bilgileri', '_xlnm.Print_Titles')).toBe('$1:$1')
    // Her sayfada en fazla bir Print_Area ve _FilterDatabase (eski tanımlar kalmamış)
    expect(xml.match(/_xlnm\.Print_Area/g)).toHaveLength(4)
    expect(xml.match(/_xlnm\._FilterDatabase/g)).toHaveLength(3)
  })

  it('filtre, koşullu biçim ve veri doğrulama aralıkları son çalışanda biter', () => {
    const { sheetXml, workbookXml } = get(n)
    const last = (first: number) => Math.max(first + n - 1, first - 1)
    // Tek satırlık aralık Excel'de tek hücre olarak yazılır (AI9:AI9 → AI9)
    const rng = (c1: string, c2: string, first: number) =>
      c1 === c2 && last(first) === first ? `${c1}${first}` : `${c1}${first}:${c2}${last(first)}`
    expect(sheetXml('Puantaj')).toContain(`<autoFilter ref="A8:AM${Math.max(8, 8 + n)}"/>`)
    expect(sheetXml('MAAŞ BORDROSU')).toContain(`<autoFilter ref="C3:V${Math.max(3, 3 + n)}"/>`)
    expect(sheetXml('İşçi Bilgileri')).toContain(`<autoFilter ref="A1:S${Math.max(1, 1 + n)}"/>`)
    expect(workbookXml).toContain(`'Puantaj'!$A$8:$AM$${Math.max(8, 8 + n)}<`)

    const cf = [...sheetXml('Puantaj').matchAll(/<conditionalFormatting sqref="([^"]+)"/g)].map((m) => m[1])
    if (n === 0) {
      // Veri satırı yokken yalnızca başlık satırındaki biçimler kalır
      expect([...cf].sort()).toEqual(['AI8', 'D8:AH8'])
    } else {
      expect(cf).toContain(rng('AI', 'AI', 9))
      expect(cf).toContain(`${rng('E', 'J', 9)} ${rng('V', 'V', 9)}`)
      expect(cf).toContain(`${rng('L', 'L', 9)} ${rng('AG', 'AH', 9)}`)
      expect(cf).toContain(`D8:AH8 ${rng('AI', 'AI', 9)}`)
      expect(sheetXml('banka listesi son')).toMatch(new RegExp(`<dataValidation [^>]*sqref="${rng('D', 'D', 3)}"`))
      expect(sheetXml('İşçi Bilgileri')).toMatch(new RegExp(`<conditionalFormatting sqref="${rng('S', 'S', 2)}"`))
    }
  })

  it('dosya Puantaj ilk satırlarında açılır (şablondaki 450. satıra kaydırılmış görünüm değil)', () => {
    expect(get(n).sheetXml('Puantaj')).toMatch(/<pane [^>]*topLeftCell="A9"/)
    expect(get(n).sheetXml('banka listesi son')).not.toContain('topLeftCell="A387"')
  })
})

describe('başlık hücreleri', () => {
  it('günlük ücret, dönem, yerleşke ve program bilgileri yazılır', () => {
    const { wb } = get(2)
    expect(sheet(wb, 'VERİLER').cell('C5').value()).toBe(1375.5)
    const p = sheet(wb, 'Puantaj')
    expect(p.cell('C3').value()).toBe(2026)
    expect(p.cell('Q3').value()).toBe('MERKEZ YERLEŞKESİ')
    expect(p.cell('C4').value()).toBe('PRG-1')
  })
})

describe('kapasite', () => {
  it(`tavan ${MAX_EXPORT_EMPLOYEES} çalışan; tam tavanda üretilir`, async () => {
    const buf = await generateTimesheetExcel(makeOptions(MAX_EXPORT_EMPLOYEES))
    const { wb } = await openWorkbook(buf)
    const last = 8 + MAX_EXPORT_EMPLOYEES
    expect(sheet(wb, 'Puantaj').cell(`A${last}`).value()).toBe(MAX_EXPORT_EMPLOYEES)
    expect(sheet(wb, 'banka listesi son').cell(`A${2 + MAX_EXPORT_EMPLOYEES}`).formula())
      .toBe(`'İşçi Bilgileri'!A${1 + MAX_EXPORT_EMPLOYEES}`)
    expect(sheet(wb, 'Puantaj').cell(`C${last + 2}`).value()).toBe('HAZIRLAYAN')
  }, 120_000)

  it('tavanın üzerinde sayı ve tavanı söyleyen 400 hatası verir (dosya üretmez)', async () => {
    const err = await generateTimesheetExcel(makeOptions(MAX_EXPORT_EMPLOYEES + 1)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AppError)
    expect((err as AppError).status).toBe(400)
    expect((err as AppError).message).toContain(String(MAX_EXPORT_EMPLOYEES + 1))
    expect((err as AppError).message).toContain(String(MAX_EXPORT_EMPLOYEES))
  })

  it('1500 çalışan eski 390 sınırının çok üzerinde sorunsuz üretilir', () => {
    expect(sheet(get(1500).wb, 'İşçi Bilgileri').cell('A1501').value()).toBe(1500)
  })
})

describe('tutarlılık', () => {
  it('aynı veriyle art arda üretilen dosyaların sayfaları birebir aynı (şablon önbelleği yan etkisiz)', async () => {
    const a = await openWorkbook(await generateTimesheetExcel(makeOptions(25)))
    const b = await openWorkbook(await generateTimesheetExcel(makeOptions(25)))
    for (const name of ['VERİLER', 'İşçi Bilgileri', 'Puantaj', 'MAAŞ BORDROSU', 'banka listesi son'] as const) {
      expect(a.sheetXml(name)).toBe(b.sheetXml(name))
    }
    expect(a.workbookXml).toBe(b.workbookXml)
  })

  it('aynı anda gelen istekler sırayla üretilir ve ikisi de doğru sonuç verir', async () => {
    const [a, b] = await Promise.all([
      generateTimesheetExcel(makeOptions(10)),
      generateTimesheetExcel(makeOptions(20)),
    ])
    expect(lastUsedRow(sheet((await openWorkbook(a)).wb, 'İşçi Bilgileri'))).toBe(11)
    expect(lastUsedRow(sheet((await openWorkbook(b)).wb, 'İşçi Bilgileri'))).toBe(21)
  })

  it('şablon dosyası yoksa 501 verir', async () => {
    const spy = vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    try {
      const err = await generateTimesheetExcel(makeOptions(1)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(AppError)
      expect((err as AppError).status).toBe(501)
    } finally {
      spy.mockRestore()
    }
  })
})
