import { describe, it, expect, afterEach, vi } from 'vitest'
import { clock, APP_TIMEZONE } from '../../../src/utils/clock.js'

describe('clock.todayISO', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('YYYY-MM-DD biçiminde döner', () => {
    expect(clock.todayISO()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('uygulama saat dilimi İstanbul\'dur', () => {
    expect(APP_TIMEZONE).toBe('Europe/Istanbul')
  })

  it('günü process saat diliminden bağımsız olarak İstanbul\'a göre hesaplar', () => {
    // UTC 21:30 = İstanbul 00:30 (UTC+3) — İstanbul'da gün çoktan değişmiş
    vi.useFakeTimers({ now: new Date('2026-12-21T21:30:00Z') })
    expect(clock.todayISO()).toBe('2026-12-22')

    // UTC 20:59 = İstanbul 23:59 — hâlâ aynı gün
    vi.setSystemTime(new Date('2026-12-21T20:59:00Z'))
    expect(clock.todayISO()).toBe('2026-12-21')
  })
})
