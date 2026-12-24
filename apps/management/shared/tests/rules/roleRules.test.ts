import { describe, it, expect } from 'vitest'
import { isAdminRole, isUnitScopedRole, canEditTimesheet } from '../../src/rules/roleRules.js'
import { USER_ROLE_LIST, USER_ROLE_LABELS } from '../../src/constants/userConstants.js'

describe('rol kuralları', () => {
  it('yalnızca ADMIN yönetici sayılır', () => {
    expect(isAdminRole('ADMIN')).toBe(true)
    expect(isAdminRole('RESPONSIBLE')).toBe(false)
    expect(isAdminRole('OFFICIAL')).toBe(false)
  })

  it('Birim Sorumlusu ve Birim Yöneticisi kendi birimiyle sınırlıdır, admin değildir', () => {
    expect(isUnitScopedRole('RESPONSIBLE')).toBe(true)
    expect(isUnitScopedRole('OFFICIAL')).toBe(true)
    expect(isUnitScopedRole('ADMIN')).toBe(false)
  })

  it('puantaja admin ve Birim Sorumlusu yazar; Birim Yöneticisi yazamaz', () => {
    expect(canEditTimesheet('ADMIN')).toBe(true)
    expect(canEditTimesheet('RESPONSIBLE')).toBe(true)
    expect(canEditTimesheet('OFFICIAL')).toBe(false)
  })

  it('her rolün kurumsal bir Türkçe adı vardır', () => {
    expect(USER_ROLE_LIST.map((r) => USER_ROLE_LABELS[r])).toEqual(['Admin', 'Birim Sorumlusu', 'Birim Yöneticisi'])
  })
})
