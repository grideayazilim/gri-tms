import { describe, it, expect } from 'vitest'
import { isPeriodOpenForEntry, PERIOD_ENTRY_GRACE_DAYS } from '../../../src/utils/periodWindow.js'

const december = { startDate: '2026-12-01', endDate: '2026-12-31' }

describe('isPeriodOpenForEntry', () => {
  it('geçiş süresi 3 gündür', () => {
    expect(PERIOD_ENTRY_GRACE_DAYS).toBe(3)
  })

  it('dönem başlamadan kapalıdır', () => {
    expect(isPeriodOpenForEntry(december, '2026-11-30')).toBe(false)
  })

  it('dönem süresince açıktır', () => {
    expect(isPeriodOpenForEntry(december, '2026-12-01')).toBe(true)
    expect(isPeriodOpenForEntry(december, '2026-12-31')).toBe(true)
  })

  it('yeni ayın 1, 2 ve 3. günü açık, 4. günü kapalıdır', () => {
    expect(isPeriodOpenForEntry(december, '2027-01-01')).toBe(true)
    expect(isPeriodOpenForEntry(december, '2027-01-03')).toBe(true)
    expect(isPeriodOpenForEntry(december, '2027-01-04')).toBe(false)
  })

  it('ay ortasında biten dönemde de bitişten 3 gün sonrası açıktır', () => {
    const programEnd = { startDate: '2027-06-01', endDate: '2027-06-15' }
    expect(isPeriodOpenForEntry(programEnd, '2027-06-18')).toBe(true)
    expect(isPeriodOpenForEntry(programEnd, '2027-06-19')).toBe(false)
  })

  it('şubat sonu ve artık yılda gün farkı doğru hesaplanır', () => {
    const february = { startDate: '2028-02-01', endDate: '2028-02-29' }
    expect(isPeriodOpenForEntry(february, '2028-03-03')).toBe(true)
    expect(isPeriodOpenForEntry(february, '2028-03-04')).toBe(false)
  })
})
