import { describe, it, expect } from 'vitest'
import { normalizeIban } from '../../src/utils/ibanUtils.js'

describe('normalizeIban', () => {
  it('dörtlü gruplar arasındaki boşlukları siler', () => {
    expect(normalizeIban('TR33 0006 1005 1978 6457 8413 26')).toBe('TR330006100519786457841326')
  })

  it('baştaki/sondaki boşlukları, sekme ve bölünmez boşluğu siler', () => {
    expect(normalizeIban(' TR33\t0006 1005 1978 6457 8413 26 ')).toBe('TR330006100519786457841326')
  })

  it('küçük harfle yazılan ülke kodunu büyütür', () => {
    expect(normalizeIban('tr330006100519786457841326')).toBe('TR330006100519786457841326')
  })

  it('zaten boşluksuz IBAN\'ı değiştirmez', () => {
    expect(normalizeIban('TR330006100519786457841326')).toBe('TR330006100519786457841326')
  })
})
