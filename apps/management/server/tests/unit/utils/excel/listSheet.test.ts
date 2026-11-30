import { describe, it, expect } from 'vitest'

import { columnToNumber, numberToColumn, remapRange, remapSqref } from '../../../../src/utils/excel/listSheet.js'

describe('sütun harf/numara dönüşümü', () => {
  it.each([['A', 1], ['Z', 26], ['AA', 27], ['AK', 37], ['AM', 39], ['XFD', 16384]])('%s ↔ %i', (col, num) => {
    expect(columnToNumber(col)).toBe(num)
    expect(numberToColumn(num)).toBe(col)
  })
})

/* Puantaj düzeni: başlık 8. satırda, veri 9'dan başlar, imza bloğu şablonda
   454-459. 50 çalışan → veri 9..58, imza bloğu 59..64 (kayma = 59 - 454). */
const plan50 = { firstDataRow: 9, lastDataRow: 58, footer: { fromRow: 454, toRow: 459, shift: 59 - 454 } }
const plan0 = { firstDataRow: 9, lastDataRow: 8, footer: { fromRow: 454, toRow: 459, shift: 9 - 454 } }

describe('remapRange', () => {
  it('tamamen başlıktaki aralık aynen kalır', () => {
    expect(remapRange('D8:AH8', plan50)).toBe('D8:AH8')
    expect(remapRange('Q3:Y6', plan50)).toBe('Q3:Y6')
  })

  it('örnek satırdan başlayan aralık son çalışana kadar uzar, başlangıcı değişmez', () => {
    expect(remapRange('AI9:AI452', plan50)).toBe('AI9:AI58')
    expect(remapRange('E9:J451', plan50)).toBe('E9:J58')
    expect(remapRange('AI9', plan50)).toBe('AI9:AI58')
  })

  it('örnek satırdan başlayan aralık çalışan yoksa silinir', () => {
    expect(remapRange('AI9:AI452', plan0)).toBeNull()
  })

  it('başlıktan veriye uzanan aralık son çalışanda biter (çalışan yoksa başlıkta)', () => {
    expect(remapRange('A8:AM277', plan50)).toBe('A8:AM58')
    expect(remapRange('A8:AM277', plan0)).toBe('A8:AM8')
  })

  it('imza bloğundaki aralık blokla birlikte kayar', () => {
    expect(remapRange('C455:I455', plan50)).toBe('C60:I60')
    expect(remapRange('AI459:AK459', plan50)).toBe('AI64:AK64')
    expect(remapRange('C455:I455', plan0)).toBe('C10:I10')
  })

  it('imza bloğu çok aşağı kayınca da doğru taşınır (3000 çalışan)', () => {
    const plan = { firstDataRow: 9, lastDataRow: 3008, footer: { fromRow: 454, toRow: 459, shift: 3009 - 454 } }
    expect(remapRange('C455:I455', plan)).toBe('C3010:I3010')
  })

  it('şablonun boş/artık satırlarına ait aralıklar silinir', () => {
    expect(remapRange('D452:E452', plan50)).toBeNull()
    expect(remapRange('D295:D574', plan50)).toBeNull()
  })

  it('$ işaretli adresleri de tanır', () => {
    expect(remapRange('$A$9:$C$20', plan50)).toBe('A9:C58')
  })
})

describe('remapSqref', () => {
  it('birden çok aralığı ayrı ayrı çevirir, düşenleri atar', () => {
    expect(remapSqref('D8:AH8 AI9:AI452', plan50)).toBe('D8:AH8 AI9:AI58')
    expect(remapSqref('E9:J451 V9:V451', plan50)).toBe('E9:J58 V9:V58')
    expect(remapSqref('G2:G250 G252:G651', { firstDataRow: 2, lastDataRow: 51, footer: null })).toBe('G2:G51')
  })

  it('hiçbir aralık kalmazsa null döner', () => {
    expect(remapSqref('D452:E452', plan50)).toBeNull()
    expect(remapSqref('AI9:AI452', plan0)).toBeNull()
  })
})
