import { describe, it, expect } from 'vitest'
import {
  createLocationMatcher,
  generateProgramNo,
  toDisplayName,
  toNameKey,
  toProgramNoKey,
} from '../../../src/utils/locationMatcher.js'

const KUZEY = { id: 'loc-kuzey', name: 'KUZEY KAMPÜSÜ', programNo: 'PRG-KZY' }
const ETLIK = { id: 'loc-etlik', name: 'ETLİK', programNo: '012345' }

describe('toDisplayName', () => {
  it('kırpar, boşlukları teke indirir ve tr-TR büyük harfe çevirir', () => {
    expect(toDisplayName('  kuzey   kampüsü ')).toBe('KUZEY KAMPÜSÜ')
    expect(toDisplayName('etlik')).toBe('ETLİK')
  })
})

describe('toNameKey', () => {
  it('Türkçe karakter ve büyük/küçük harf farkını yok sayar', () => {
    expect(toNameKey('ETLIK')).toBe(toNameKey('ETLİK'))
    expect(toNameKey('KANTIN')).toBe(toNameKey('kantin'))
    expect(toNameKey('Kuzey  Kampüsü ')).toBe(toNameKey('KUZEY KAMPUSU'))
  })

  it('farklı adları ayırır', () => {
    expect(toNameKey('ETLİK')).not.toBe(toNameKey('ESENBOĞA'))
  })
})

describe('toProgramNoKey', () => {
  it('yalnızca rakamdan oluşan numarada baştaki sıfırları yok sayar', () => {
    expect(toProgramNoKey('012345')).toBe(toProgramNoKey('12345'))
    expect(toProgramNoKey('0')).toBe('0')
  })

  it('boşluk ve büyük/küçük harf farkını yok sayar', () => {
    expect(toProgramNoKey(' prg-kzy ')).toBe('PRG-KZY')
  })

  it('harf içeren numarada sıfırlar korunur', () => {
    expect(toProgramNoKey('PRG-01')).not.toBe(toProgramNoKey('PRG-1'))
  })
})

describe('generateProgramNo', () => {
  const free = () => false

  it('kelimelerin baş harflerini ASCII olarak kullanır', () => {
    expect(generateProgramNo('KUZEY KAMPÜSÜ', free)).toBe('KK-0')
    expect(generateProgramNo('ÜNİVERSİTE ŞEHİR', free)).toBe('US-0')
  })

  it('tek kelimelik adda ilk 3 harfi kullanır', () => {
    expect(generateProgramNo('ESENBOĞA', free)).toBe('ESE-0')
    expect(generateProgramNo('2. KAMPÜS', free)).toBe('KAM-0')
  })

  it('harf içermeyen adda YRL kullanır', () => {
    expect(generateProgramNo('123', free)).toBe('YRL-0')
  })

  it('baş harfleri en fazla 10 karakterle sınırlar', () => {
    expect(generateProgramNo('A B C D E F G H I J K L', free)).toBe('ABCDEFGHIJ-0')
  })

  it('dolu numaralarda soneki artırır', () => {
    const taken = new Set(['KK-0', 'KK-1'])
    expect(generateProgramNo('KUZEY KAMPÜSÜ', (c) => taken.has(c))).toBe('KK-2')
  })
})

describe('createLocationMatcher — resolveLocation', () => {
  it('Program No ve ad aynı yerleşkeyi gösteriyorsa mevcut kaydı döner', () => {
    const matcher = createLocationMatcher([KUZEY], [])
    expect(matcher.resolveLocation('kuzey kampusu', 'prg-kzy')).toEqual({ status: 'existing', location: KUZEY })
  })

  it('baştaki sıfırı düşmüş sayısal Program No eşleşir', () => {
    const matcher = createLocationMatcher([ETLIK], [])
    expect(matcher.resolveLocation('ETLIK', '12345')).toEqual({ status: 'existing', location: ETLIK })
  })

  it('anahtarı çakışan Program No\'larda birebir yazılan kayıt seçilir', () => {
    const padded = { id: 'loc-a', name: 'A YERLEŞKESİ', programNo: '012' }
    const plain = { id: 'loc-b', name: 'B YERLEŞKESİ', programNo: '12' }
    const matcher = createLocationMatcher([padded, plain], [])
    expect(matcher.resolveLocation('B YERLEŞKESİ', '12')).toEqual({ status: 'existing', location: plain })
    expect(matcher.resolveLocation('A YERLEŞKESİ', '012')).toEqual({ status: 'existing', location: padded })
  })

  it('anahtarı çakışan Program No birebir eşleşmiyorsa çelişki döner', () => {
    const padded = { id: 'loc-a', name: 'A YERLEŞKESİ', programNo: '012' }
    const plain = { id: 'loc-b', name: 'B YERLEŞKESİ', programNo: '12' }
    const matcher = createLocationMatcher([padded, plain], [])
    expect(matcher.resolveLocation('A YERLEŞKESİ', '0012')).toEqual({
      status: 'conflict',
      message: "'0012' program numarası birden fazla yerleşkeyle eşleşiyor; numarayı sistemdeki gibi birebir yazın",
    })
  })

  it('Program No başka adlı yerleşkeye aitse çelişki döner', () => {
    const matcher = createLocationMatcher([KUZEY], [])
    const result = matcher.resolveLocation('GÜNEY KAMPÜSÜ', 'PRG-KZY')
    expect(result).toEqual({
      status: 'conflict',
      message: "'PRG-KZY' program numarası 'KUZEY KAMPÜSÜ' yerleşkesine ait, Excel'de 'GÜNEY KAMPÜSÜ' yazıyor",
    })
  })

  it('ad kayıtlı ama Program No farklıysa çelişki döner', () => {
    const matcher = createLocationMatcher([KUZEY], [])
    const result = matcher.resolveLocation('KUZEY KAMPÜSÜ', '999')
    expect(result).toEqual({
      status: 'conflict',
      message: "'KUZEY KAMPÜSÜ' yerleşkesi sistemde 'PRG-KZY' program numarasıyla kayıtlı, Excel'de '999' yazıyor",
    })
  })

  it('aynı adlı birden fazla yerleşke varsa Program No ayırt eder', () => {
    const second = { id: 'loc-kuzey-2', name: 'KUZEY KAMPÜSÜ', programNo: 'PRG-KZY-2' }
    const matcher = createLocationMatcher([KUZEY, second], [])
    expect(matcher.resolveLocation('KUZEY KAMPÜSÜ', 'PRG-KZY-2')).toEqual({ status: 'existing', location: second })
  })

  it('aynı adlı yerleşkelerin hiçbiri Program No ile eşleşmiyorsa çelişki döner', () => {
    const second = { id: 'loc-kuzey-2', name: 'KUZEY KAMPÜSÜ', programNo: 'PRG-KZY-2' }
    const matcher = createLocationMatcher([KUZEY, second], [])
    expect(matcher.resolveLocation('KUZEY KAMPÜSÜ', '999').status).toBe('conflict')
  })

  it('Program No yeni ve ad kayıtlı değilse Excel numarasıyla yeni kayıt döner', () => {
    const matcher = createLocationMatcher([KUZEY], [])
    expect(matcher.resolveLocation('  yeni yerleşke ', ' 777 ')).toEqual({
      status: 'new',
      name: 'YENİ YERLEŞKE',
      programNo: '777',
    })
  })

  it('Program No boşsa ad ile eşleşir', () => {
    const matcher = createLocationMatcher([ETLIK], [])
    expect(matcher.resolveLocation('ETLIK', null)).toEqual({ status: 'existing', location: ETLIK })
    expect(matcher.resolveLocation('ETLİK', '   ')).toEqual({ status: 'existing', location: ETLIK })
  })

  it('Program No boşken aynı adlı birden fazla yerleşke varsa çelişki döner', () => {
    const matcher = createLocationMatcher([KUZEY, { ...KUZEY, id: 'loc-2', programNo: 'X' }], [])
    expect(matcher.resolveLocation('KUZEY KAMPÜSÜ', null)).toEqual({
      status: 'conflict',
      message: "'KUZEY KAMPÜSÜ' adında birden fazla yerleşke var; ayırt etmek için Program No sütununu doldurun",
    })
  })

  it('Program No boş ve ad kayıtlı değilse numara üretir, dolu numarayı atlar', () => {
    const matcher = createLocationMatcher([{ id: 'loc-x', name: 'BAŞKA', programNo: 'kk-0' }], [])
    expect(matcher.resolveLocation('KUZEY KAMPÜSÜ', null)).toEqual({
      status: 'new',
      name: 'KUZEY KAMPÜSÜ',
      programNo: 'KK-1',
    })
  })

  it('addLocation sonrası aynı ad mevcut kayıt olarak eşleşir ve numarası dolu sayılır', () => {
    const matcher = createLocationMatcher([], [])
    const created = { id: 'loc-new', name: 'KUZEY KAMPÜSÜ', programNo: 'KK-0' }
    matcher.addLocation(created)

    expect(matcher.resolveLocation('KUZEY KAMPÜSÜ', null)).toEqual({ status: 'existing', location: created })
    expect(matcher.resolveLocation('KARA KUM', null)).toEqual({ status: 'new', name: 'KARA KUM', programNo: 'KK-1' })
  })
})

describe('createLocationMatcher — resolveUnit', () => {
  const kantin = { id: 'unit-kantin', locationId: ETLIK.id, name: 'KANTİN' }

  it('aynı yerleşkedeki birimi Türkçe karakter farkını yok sayarak bulur', () => {
    const matcher = createLocationMatcher([ETLIK], [kantin])
    expect(matcher.resolveUnit(ETLIK, 'kantin')).toEqual({ status: 'existing', unit: kantin })
  })

  it('başka yerleşkedeki aynı adlı birimi eşleştirmez', () => {
    const matcher = createLocationMatcher([ETLIK, KUZEY], [kantin])
    expect(matcher.resolveUnit(KUZEY, 'KANTİN')).toEqual({ status: 'new', name: 'KANTİN' })
  })

  it('aynı yerleşkede eşleşen birden fazla birim varsa çelişki döner', () => {
    const matcher = createLocationMatcher([ETLIK], [kantin, { ...kantin, id: 'unit-2', name: 'KANTIN' }])
    expect(matcher.resolveUnit(ETLIK, 'KANTİN')).toEqual({
      status: 'conflict',
      message: "'ETLİK' yerleşkesinde 'KANTİN' adında birden fazla birim var",
    })
  })

  it('addUnit sonrası birim mevcut kayıt olarak eşleşir', () => {
    const matcher = createLocationMatcher([ETLIK], [])
    matcher.addUnit(kantin)
    expect(matcher.resolveUnit(ETLIK, 'KANTİN')).toEqual({ status: 'existing', unit: kantin })
  })
})
