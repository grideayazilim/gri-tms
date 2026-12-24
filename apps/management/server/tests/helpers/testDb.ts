/* ========================================================================
   TEST DB YARDIMCI FONKSİYONLARI
   Integration testlerde kullanılacak DB seed ve temizleme fonksiyonları.
   ======================================================================== */
import { sql } from 'drizzle-orm'
import bcrypt from 'bcrypt'

import { generateAccessToken } from '../../src/utils/tokenUtils.js'
import { faker } from '@faker-js/faker/locale/tr'
import { db, pool } from '../../src/config/database.js'
import {
  users,
  locations,
  units,
  employees,
  periods,
  settings,
  announcements,
  timesheets,
  timesheetDays,
} from '../../database/schema.js'

/* ─── Veritabanı Temizleme ─────────────────────────────────────────── */

/**
 * Tüm tabloları temizler. Her test suite başında çağrılmalı.
 * Sıra önemli: FK constraint'leri nedeniyle bağımlı tablolar önce silinir.
 */
export async function cleanDb(): Promise<void> {
  await db.execute(sql`
    TRUNCATE TABLE
      app.timesheet_days,
      app.timesheets,
      app.periods,
      app.announcement_reads,
      app.announcements,
      app.employees,
      app.audit_logs,
      app.users,
      app.units,
      app.locations,
      app.settings
    RESTART IDENTITY CASCADE
  `)
}

/* ─── Kullanıcı Yardımcıları ───────────────────────────────────────── */

export interface TestUser {
  id: string
  username: string
  password: string
  role: 'ADMIN' | 'RESPONSIBLE' | 'OFFICIAL'
  token: string      // Hazır JWT access token
  cookie: string     // Cookie header'ı için formatlanmış string
}

/**
 * Test admin kullanıcısı oluşturur ve JWT token üretir.
 */
export async function createAdminUser(overrides: { username?: string; password?: string } = {}): Promise<TestUser> {
  const username = overrides.username ?? `admin_${faker.string.alphanumeric(6)}`
  const password = overrides.password ?? 'Test@1234567'
  const passwordHash = await bcrypt.hash(password, 10)

  const [user] = await db.insert(users).values({
    username,
    passwordHash,
    role: 'ADMIN',
    status: 'ACTIVE',
  }).returning()

  if (!user) throw new Error('Admin kullanıcı oluşturulamadı')

  /* Token'lar artık typ/iss/aud damgası taşıyor ve algoritma sabitlendi.
     Testler de gerçek üreticiyi kullansın ki sözleşme tek yerde kalsın. */
  const token = generateAccessToken({
    id: user.id,
    username: user.username,
    role: user.role,
    locationId: null,
    unitId: null,
    mustChangePassword: user.mustChangePassword,
    tokenVersion: user.tokenVersion,
  })
  const cookie = `accessToken=${token}`

  return { id: user.id, username, password, role: 'ADMIN', token, cookie }
}

/**
 * Birime bağlı test kullanıcısı (Birim Sorumlusu ya da Birim Yöneticisi) oluşturur.
 * locationId ve unitId zorunlu. İki rol yalnızca yazma yetkisinde ayrıştığı
 * için tek gövde kullanılır.
 */
async function createUnitScopedUser(
  role: 'RESPONSIBLE' | 'OFFICIAL',
  locationId: string,
  unitId: string,
  username: string,
): Promise<TestUser> {
  const password = 'Test@1234567'
  const passwordHash = await bcrypt.hash(password, 10)

  const [user] = await db.insert(users).values({
    username,
    passwordHash,
    role,
    status: 'ACTIVE',
    locationId,
    unitId,
  }).returning()

  if (!user) throw new Error(`${role} kullanıcı oluşturulamadı`)

  const token = generateAccessToken({
    id: user.id,
    username: user.username,
    role: user.role,
    locationId,
    unitId,
    mustChangePassword: user.mustChangePassword,
    tokenVersion: user.tokenVersion,
  })
  const cookie = `accessToken=${token}`

  return { id: user.id, username, password, role, token, cookie }
}

/** Test RESPONSIBLE kullanıcısı oluşturur (birim sorumlusu). */
export async function createResponsibleUser(locationId: string, unitId: string, overrides: { username?: string } = {}): Promise<TestUser> {
  return createUnitScopedUser('RESPONSIBLE', locationId, unitId, overrides.username ?? `resp_${faker.string.alphanumeric(6)}`)
}

/** Test OFFICIAL kullanıcısı oluşturur (Birim Yöneticisi — yalnızca görüntüler). */
export async function createOfficialUser(locationId: string, unitId: string, overrides: { username?: string } = {}): Promise<TestUser> {
  return createUnitScopedUser('OFFICIAL', locationId, unitId, overrides.username ?? `official_${faker.string.alphanumeric(6)}`)
}

/* ─── Lokasyon & Birim Yardımcıları ───────────────────────────────── */

export interface TestLocation {
  id: string
  name: string
  programNo: string
}

export async function createLocation(overrides: { name?: string; programNo?: string } = {}): Promise<TestLocation> {
  const [loc] = await db.insert(locations).values({
    name: overrides.name ?? faker.location.city(),
    programNo: overrides.programNo ?? faker.string.alphanumeric(6).toUpperCase(),
  }).returning()

  if (!loc) throw new Error('Lokasyon oluşturulamadı')
  return { id: loc.id, name: loc.name, programNo: loc.programNo }
}

export interface TestUnit {
  id: string
  locationId: string
  name: string
}

export async function createUnit(locationId: string, overrides: { name?: string } = {}): Promise<TestUnit> {
  const [unit] = await db.insert(units).values({
    locationId,
    name: overrides.name ?? faker.commerce.department(),
  }).returning()

  if (!unit) throw new Error('Birim oluşturulamadı')
  return { id: unit.id, locationId, name: unit.name }
}

/* ─── Personel Yardımcıları ────────────────────────────────────────── */

export interface TestEmployee {
  id: string
  unitId: string
  tcNo: string
  firstName: string
  lastName: string
  phoneNo: string | null
}

export async function createEmployee(unitId: string, overrides: { tcNo?: string; isActive?: boolean; phoneNo?: string } = {}): Promise<TestEmployee> {
  const tcNo = overrides.tcNo ?? faker.string.numeric(11)
  const firstName = faker.person.firstName()
  const lastName = faker.person.lastName()

  const [emp] = await db.insert(employees).values({
    unitId,
    tcNo,
    firstName,
    lastName,
    startDate: '2024-01-01',
    isActive: overrides.isActive ?? true,
    ibanNo: 'TR' + faker.string.numeric(24),
    phoneNo: overrides.phoneNo ?? null,
  }).returning()

  if (!emp) throw new Error('Personel oluşturulamadı')
  return { id: emp.id, unitId, tcNo, firstName, lastName, phoneNo: emp.phoneNo }
}

/* Büyük yerleşke testleri için (ör. 1500 çalışan) toplu kayıt. TC'ler
   sıralı ve benzersizdir; çalışan i'nin TC'si 70000000000 + offset + i. */
export async function createEmployeesBulk(
  unitId: string,
  count: number,
  opts: { offset?: number; namePrefix?: string } = {},
): Promise<{ id: string; tcNo: string; firstName: string; lastName: string }[]> {
  const offset = opts.offset ?? 0
  const prefix = opts.namePrefix ?? 'KİŞİ'
  const rows = Array.from({ length: count }, (_, i) => ({
    unitId,
    tcNo: String(70000000000 + offset + i),
    firstName: `${prefix}${String(offset + i).padStart(5, '0')}`,
    lastName: 'TEST',
    startDate: '2024-01-01',
    isActive: true,
    ibanNo: `TR${String(offset + i).padStart(24, '0')}`,
  }))
  const created: { id: string; tcNo: string; firstName: string; lastName: string }[] = []
  for (let i = 0; i < rows.length; i += 500) {
    const inserted = await db.insert(employees).values(rows.slice(i, i + 500)).returning()
    for (const e of inserted) created.push({ id: e.id, tcNo: e.tcNo ?? '', firstName: e.firstName, lastName: e.lastName })
  }
  return created
}

/** Verilen çalışanlara aynı günlük işaretleri toplu yazar. */
export async function createTimesheetsBulk(
  periodId: string,
  unitId: string,
  employeeIds: string[],
  days: { day: string; markerCode: string }[],
): Promise<void> {
  for (let i = 0; i < employeeIds.length; i += 500) {
    const inserted = await db.insert(timesheets)
      .values(employeeIds.slice(i, i + 500).map((employeeId) => ({ employeeId, periodId, unitId })))
      .returning()
    const dayRows = inserted.flatMap((ts) => days.map((d) => ({ timesheetId: ts.id, day: d.day, markerCode: d.markerCode })))
    for (let j = 0; j < dayRows.length; j += 2000) {
      await db.insert(timesheetDays).values(dayRows.slice(j, j + 2000))
    }
  }
}

/* ─── Dönem Yardımcıları ───────────────────────────────────────────── */

export interface TestPeriod {
  id: string
  year: number
  month: number
}

export async function createPeriod(
  year: number,
  month: number,
  overrides: { isLocked?: boolean; startDate?: string; endDate?: string } = {},
): Promise<TestPeriod> {
  const startDate = overrides.startDate ?? `${year}-${String(month).padStart(2, '0')}-01`
  const endDate = overrides.endDate ?? `${year}-${String(month).padStart(2, '0')}-28`

  const [period] = await db.insert(periods).values({
    year,
    month,
    startDate,
    endDate,
    isLocked: overrides.isLocked ?? false,
  }).returning()

  if (!period) throw new Error('Dönem oluşturulamadı')
  return { id: period.id, year, month }
}

/* ─── Sistem Ayarları Yardımcısı ───────────────────────────────────── */

export async function createSettings(overrides: { maxWeeklyDays?: number } = {}): Promise<void> {
  // Eğer settings kaydı yoksa oluştur; haftalık sınır verildiyse mevcut kaydı da günceller
  const maxWeeklyDays = overrides.maxWeeklyDays ?? 6
  const onConflict = overrides.maxWeeklyDays !== undefined
    ? sql`DO UPDATE SET max_weekly_days = EXCLUDED.max_weekly_days`
    : sql`DO NOTHING`
  await db.execute(sql`
    INSERT INTO app.settings (id, daily_wage, max_weekly_days, program_start_date, program_end_date)
    VALUES (1, 500.00, ${maxWeeklyDays}, '2024-01-01', '2026-12-31')
    ON CONFLICT (id) ${onConflict}
  `)
}

/* ─── Duyuru Yardımcısı ─────────────────────────────────────────────── */

export interface TestAnnouncement {
  id: string
  title: string
  content: string
}

export async function createAnnouncement(overrides: { title?: string; content?: string } = {}): Promise<TestAnnouncement> {
  const [ann] = await db.insert(announcements).values({
    title: overrides.title ?? faker.lorem.words(4),
    content: overrides.content ?? faker.lorem.sentences(2),
  }).returning()

  if (!ann) throw new Error('Duyuru oluşturulamadı')
  return { id: ann.id, title: ann.title, content: ann.content }
}

/* ─── Pool Erişimi ─────────────────────────────────────────────────── */

export { pool, db }
