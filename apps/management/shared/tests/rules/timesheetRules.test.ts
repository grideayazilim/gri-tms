import { describe, it, expect } from 'vitest'
import {
  addDays,
  getWeekStart,
  getWeekEnd,
  getDayEditability,
  groupPaidDaysByWeek,
  findWeeklyLimitIncreases,
  formatWeekRangeLabel,
  describeWeekUsage,
  DAY_LOCK_REASON,
  type DayMark,
} from '../../src/rules/timesheetRules.js'

const x = (day: string): DayMark => ({ day, markerCode: 'X' })

describe('tarih aritmetiği', () => {
  it('addDays ay ve yıl sınırını aşar', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })

  it('getWeekStart haftanın Pazartesi gününü döner', () => {
    expect(getWeekStart('2026-12-21')).toBe('2026-12-21') // Pazartesi
    expect(getWeekStart('2026-12-27')).toBe('2026-12-21') // Pazar
    expect(getWeekStart('2026-12-23')).toBe('2026-12-21') // Çarşamba
  })

  it('yıl dönümündeki hafta iki yıla yayılır', () => {
    expect(getWeekStart('2027-01-01')).toBe('2026-12-28')
    expect(getWeekStart('2027-01-03')).toBe('2026-12-28')
    expect(getWeekEnd('2026-12-28')).toBe('2027-01-03')
    expect(getWeekStart('2027-01-04')).toBe('2027-01-04')
  })
})

describe('getDayEditability', () => {
  const today = '2026-12-21'

  it('bugün ve geçmiş açık dönemde düzenlenebilir', () => {
    expect(getDayEditability({ day: today, today, isPeriodLocked: false, role: 'RESPONSIBLE' }))
      .toEqual({ editable: true, reason: null, isAdminOverride: false })
    expect(getDayEditability({ day: '2026-12-01', today, isPeriodLocked: false, role: 'RESPONSIBLE' }).editable).toBe(true)
  })

  it('gelecek gün herkes için kapalıdır — admin dahil', () => {
    for (const role of ['RESPONSIBLE', 'ADMIN'] as const) {
      for (const isPeriodLocked of [false, true]) {
        expect(getDayEditability({ day: '2026-12-22', today, isPeriodLocked, role }))
          .toEqual({ editable: false, reason: DAY_LOCK_REASON.FUTURE_DAY, isAdminOverride: false })
      }
    }
  })

  it('kilitli dönem sorumlu için kapalıdır', () => {
    expect(getDayEditability({ day: '2026-11-10', today, isPeriodLocked: true, role: 'RESPONSIBLE' }))
      .toEqual({ editable: false, reason: DAY_LOCK_REASON.PERIOD_LOCKED, isAdminOverride: false })
  })

  it('kilitli dönemde admin düzenleyebilir ve bu işaretlenir', () => {
    expect(getDayEditability({ day: '2026-11-10', today, isPeriodLocked: true, role: 'ADMIN' }))
      .toEqual({ editable: true, reason: DAY_LOCK_REASON.PERIOD_LOCKED, isAdminOverride: true })
  })

  it('Birim Yöneticisi hiçbir günü düzenleyemez — açık dönemde bugün dahil', () => {
    const readOnly = { editable: false, reason: DAY_LOCK_REASON.READ_ONLY_ROLE, isAdminOverride: false }
    // Gelecek gün ve kilitli dönemde de neden aynı kalır: bu rol için asıl engel yetkidir
    for (const day of ['2026-12-01', today, '2026-12-22']) {
      for (const isPeriodLocked of [false, true]) {
        expect(getDayEditability({ day, today, isPeriodLocked, role: 'OFFICIAL' })).toEqual(readOnly)
      }
    }
  })
})

describe('groupPaidDaysByWeek', () => {
  it('sadece ücretli işaretleri sayar ve haftalara böler', () => {
    const grouped = groupPaidDaysByWeek([
      x('2026-12-31'),
      x('2026-12-29'),
      { day: '2026-12-30', markerCode: 'R' },
      x('2027-01-02'),
      x('2027-01-05'),
    ])
    expect(grouped.get('2026-12-28')).toEqual(['2026-12-29', '2026-12-31', '2027-01-02'])
    expect(grouped.get('2027-01-04')).toEqual(['2027-01-05'])
  })
})

describe('findWeeklyLimitIncreases', () => {
  it('ay geçişinde dönemleri birlikte sayar', () => {
    const before = [x('2026-12-29'), x('2026-12-30'), x('2026-12-31')]
    const after = [...before, x('2027-01-02')]
    expect(findWeeklyLimitIncreases({ before, after, maxWeeklyDays: 3 })).toEqual([
      {
        weekStart: '2026-12-28',
        weekEnd: '2027-01-03',
        beforeDays: ['2026-12-29', '2026-12-30', '2026-12-31'],
        afterDays: ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-02'],
      },
    ])
  })

  it('sınıra eşit hafta kabul edilir', () => {
    const after = [x('2026-12-21'), x('2026-12-22'), x('2026-12-23')]
    expect(findWeeklyLimitIncreases({ before: [], after, maxWeeklyDays: 3 })).toEqual([])
  })

  it('zaten aşılmış haftadan gün silmek serbesttir', () => {
    const before = [x('2026-12-21'), x('2026-12-22'), x('2026-12-23'), x('2026-12-24'), x('2026-12-25')]
    const after = before.slice(0, 4)
    expect(findWeeklyLimitIncreases({ before, after, maxWeeklyDays: 3 })).toEqual([])
  })

  it('aşılmış hafta başka haftadaki girişi engellemez', () => {
    const legacy = [x('2026-12-07'), x('2026-12-08'), x('2026-12-09'), x('2026-12-10')]
    const after = [...legacy, x('2026-12-14')]
    expect(findWeeklyLimitIncreases({ before: legacy, after, maxWeeklyDays: 3 })).toEqual([])
  })

  it('aşılmış haftada sayıyı değiştirmeyen değişiklik (X → R, R → X) kabul edilir', () => {
    const before: DayMark[] = [x('2026-12-07'), x('2026-12-08'), x('2026-12-09'), x('2026-12-10'), { day: '2026-12-11', markerCode: 'R' }]
    const after: DayMark[] = [x('2026-12-07'), x('2026-12-08'), x('2026-12-09'), { day: '2026-12-10', markerCode: 'R' }, x('2026-12-11')]
    expect(findWeeklyLimitIncreases({ before, after, maxWeeklyDays: 3 })).toEqual([])
  })

  it('aşılmış haftaya gün eklemek reddedilir', () => {
    const before = [x('2026-12-07'), x('2026-12-08'), x('2026-12-09'), x('2026-12-10')]
    const after = [...before, x('2026-12-11')]
    const result = findWeeklyLimitIncreases({ before, after, maxWeeklyDays: 3 })
    expect(result).toHaveLength(1)
    expect(result[0]?.afterDays).toHaveLength(5)
  })

  it('ücretsiz işaretler sınıra sayılmaz', () => {
    const after: DayMark[] = [x('2026-12-21'), x('2026-12-22'), x('2026-12-23'), { day: '2026-12-24', markerCode: 'İ' }, { day: '2026-12-25', markerCode: 'R' }]
    expect(findWeeklyLimitIncreases({ before: [], after, maxWeeklyDays: 3 })).toEqual([])
  })

  it('birden fazla ihlali hafta sırasıyla döner', () => {
    const after = [
      x('2026-12-14'), x('2026-12-15'), x('2026-12-16'), x('2026-12-17'),
      x('2026-12-07'), x('2026-12-08'), x('2026-12-09'), x('2026-12-10'),
    ]
    expect(findWeeklyLimitIncreases({ before: [], after, maxWeeklyDays: 3 }).map((v) => v.weekStart))
      .toEqual(['2026-12-07', '2026-12-14'])
  })
})

describe('metin biçimleri', () => {
  it('formatWeekRangeLabel aynı ay ve ay geçişini ayırır', () => {
    expect(formatWeekRangeLabel('2026-12-07')).toBe('7 – 13 Aralık')
    expect(formatWeekRangeLabel('2026-12-28')).toBe('28 Aralık – 3 Ocak')
  })

  it('describeWeekUsage haftanın değdiği her ayı yazar', () => {
    expect(describeWeekUsage('2026-12-28', ['2026-12-29', '2026-12-30', '2026-12-31'])).toBe('Aralık: 3, Ocak: 0')
    expect(describeWeekUsage('2026-12-28', ['2026-12-29', '2027-01-02'])).toBe('Aralık: 1, Ocak: 1')
    expect(describeWeekUsage('2026-12-07', ['2026-12-07'])).toBe('Aralık: 1')
  })
})
