/* ========================================================================
   IMPORT INTEGRATION TESTS
   POST /api/import/bulk-employees
   ======================================================================== */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import request from 'supertest'
import { faker } from '@faker-js/faker/locale/tr'
import app from '../../src/app.js'
import {
  cleanDb,
  createAdminUser,
  createLocation,
  createUnit,
  createSettings,
} from '../helpers/testDb.js'
import { desc, eq } from 'drizzle-orm'
import { db } from '../../src/config/database.js'
import { importRepo } from '../../src/repositories/importRepo.js'
import { auditLogs, employees, locations, units } from '../../database/schema.js'

describe('Import API', () => {
  beforeEach(async () => {
    await cleanDb()
    await createSettings()
  })

  // ─── Başarılı Senaryolar (Happy Path) ─────────────────────────────────
  describe('Başarılı senaryolar (happy path)', () => {
    it('POST /api/import/bulk-employees → geçerli personel listesi → 200', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)

      const res = await request(app)
        .post('/api/import/bulk-employees')
        .set('Cookie', admin.cookie)
        .send({
          employees: [
            {
              tcNo: faker.string.numeric(11),
              fullName: 'İmport Testi',
              ibanNo: 'TR' + faker.string.numeric(24),
              unitName: unit.name,
              locationName: location.name,
              startDate: '2024-01-01',
            },
          ],
        })

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.successCount).toBe(1)
    })
  })

  /* ─── Hata Senaryoları (Validation) ────────────────────────────────────
     Doğrulama satır bazlıdır: istek 200 döner, hatalı satır rapora yazılır ve
     geçerli satırlar eklenir. */
  describe('Hata senaryoları (satır bazlı doğrulama)', () => {
    it('eksik zorunlu alan (fullName) → 200 + satır rapora yazılır', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)

      const res = await request(app)
        .post('/api/import/bulk-employees')
        .set('Cookie', admin.cookie)
        .send({
          employees: [
            {
              tcNo: faker.string.numeric(11),
              // fullName eksik
              unitName: unit.name,
              locationName: location.name,
              startDate: '2024-01-01',
            },
          ],
        })

      expect(res.status).toBe(200)
      expect(res.body.data.successCount).toBe(0)
      expect(res.body.data.failures).toHaveLength(1)
      expect(res.body.data.failures[0].row).toBe(2)
      expect(res.body.data.failures[0].error).toBeTruthy()
    })

    it('geçersiz TC (10 hane) → 200 + gerçek hata mesajı rapora yazılır', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)

      const res = await request(app)
        .post('/api/import/bulk-employees')
        .set('Cookie', admin.cookie)
        .send({
          employees: [
            {
              tcNo: '1234567890', // 10 hane (geçersiz)
              fullName: 'Test User',
              unitName: unit.name,
              locationName: location.name,
              startDate: '2024-01-01',
              ibanNo: 'TR' + faker.string.numeric(24),
            },
          ],
        })

      expect(res.status).toBe(200)
      expect(res.body.data.failures).toHaveLength(1)
      // Kullanıcı hangi satırın neden hatalı olduğunu görmeli
      expect(res.body.data.failures[0].error).toBe('TC No 11 haneli rakam olmalıdır')
      expect(res.body.data.failures[0].name).toBe('Test User')
    })

    // Dizi sınırı ihlali hâlâ 400 — bu bir istemci hatasıdır, veri hatası değil
    it('boş employees dizisi → 400', async () => {
      const admin = await createAdminUser()

      const res = await request(app)
        .post('/api/import/bulk-employees')
        .set('Cookie', admin.cookie)
        .send({ employees: [] })

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
    })

    it('500 satırdan fazlası → 400', async () => {
      const admin = await createAdminUser()
      const employeesPayload = Array.from({ length: 501 }, () => ({}))

      const res = await request(app)
        .post('/api/import/bulk-employees')
        .set('Cookie', admin.cookie)
        .send({ employees: employeesPayload })

      expect(res.status).toBe(400)
    })
  })

  /* 11 satırlık dosyanın yalnızca 1 satırında geçersiz TC varsa, geçerli 10
     satır eklenmeli ve hatalı satır rapora yazılmalı. */
  describe('Kısmi başarı — 1 hatalı + 10 geçerli satır', () => {
    it('10 kayıt eklenir, hatalı satır numarası ve gerçek mesajla rapora yazılır', async () => {
      const admin = await createAdminUser()
      const location = await createLocation({ name: 'MERKEZ' })
      await createUnit(location.id, { name: 'BIRIM A' })

      const row = (tcNo: string, fullName: string) => ({
        tcNo,
        fullName,
        locationName: 'MERKEZ',
        unitName: 'BIRIM A',
        ibanNo: 'TR' + '1'.repeat(24),
        startDate: '2026-02-01',
      })

      const payload = [
        ...Array.from({ length: 5 }, (_, i) => row(`1000000000${i}`, `GECERLI ${i + 1}`)),
        row('GECERSIZ', 'AHMET YILMAZ'),           // 7. satır (index 5 → row 7)
        ...Array.from({ length: 5 }, (_, i) => row(`2000000000${i}`, `GECERLI ${i + 6}`)),
      ]
      expect(payload).toHaveLength(11)

      const res = await request(app)
        .post('/api/import/bulk-employees')
        .set('Cookie', admin.cookie)
        .send({ employees: payload })

      expect(res.status).toBe(200)
      expect(res.body.data.successCount).toBe(10)
      expect(res.body.data.failures).toHaveLength(1)
      expect(res.body.data.failures[0].row).toBe(7)
      expect(res.body.data.failures[0].name).toBe('AHMET YILMAZ')
      expect(res.body.data.failures[0].error).toBe('TC No 11 haneli rakam olmalıdır')

      // Geçerli satırlar gerçekten yazılmış olmalı
      expect(await db.select().from(employees)).toHaveLength(10)
    })
  })

  // ─── Yetkilendirme ─────────────────────────────────────────────────────
  describe('Yetkilendirme', () => {
    it('POST /api/import/bulk-employees → auth olmadan → 401', async () => {
      const res = await request(app)
        .post('/api/import/bulk-employees')
        .send({ employees: [] })

      expect(res.status).toBe(401)
    })
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   Toplu import: tek bozuk satır tüm partiyi çöpe atmamalı.
   PostgreSQL'de bir statement hata verirse tüm transaction ABORTED olur;
   SAVEPOINT her satırı izole eder.
   ───────────────────────────────────────────────────────────────────────── */
describe('Toplu import satır izolasyonu', () => {
  beforeEach(async () => {
    await cleanDb()
  })

  it('kayıtlı TC olan satır hata sayılmadan atlanır, diğerleri yazılır', async () => {
    const admin = await createAdminUser()
    const location = await createLocation({ name: 'MERKEZ' })
    const unit = await createUnit(location.id, { name: 'BIRIM A' })
    void unit

    const duplicateTc = '11111111111'
    const payload = (tc: string, name: string) => ({
      tcNo: tc,
      fullName: name,
      locationName: 'MERKEZ',
      unitName: 'BIRIM A',
      ibanNo: 'TR' + '1'.repeat(24),
      startDate: '2026-02-01',
    })

    // İlk parti — hepsi başarılı
    const first = await request(app)
      .post('/api/import/bulk-employees')
      .set('Cookie', admin.cookie)
      .send({ employees: [payload(duplicateTc, 'AHMET YILMAZ')] })
    expect(first.status).toBe(200)
    expect(first.body.data.successCount).toBe(1)

    // İkinci parti — 2. satır kayıtlı kişi; atlanır, 1. ve 3. satır yazılır
    const second = await request(app)
      .post('/api/import/bulk-employees')
      .set('Cookie', admin.cookie)
      .send({
        employees: [
          payload('22222222222', 'MEHMET DEMIR'),
          payload(duplicateTc, 'AHMET YILMAZ'),
          payload('33333333333', 'AYSE KAYA'),
        ],
      })

    expect(second.status).toBe(200)
    expect(second.body.data.successCount).toBe(2)
    expect(second.body.data.failures).toEqual([])
    expect(second.body.data.skipped).toEqual([{ row: 3, name: 'AHMET YILMAZ' }])

    // DB'de gerçekten 3 kayıt olmalı (1 + 2)
    const rows = await db.select().from(employees)
    expect(rows).toHaveLength(3)
  })

  // Biçimi geçerli ama takvimde olmayan tarih Zod'dan geçer, Postgres'te 22008 hatası verir
  it('hata mesajı ham Postgres detayı sızdırmaz', async () => {
    const admin = await createAdminUser()
    const location = await createLocation({ name: 'MERKEZ' })
    await createUnit(location.id, { name: 'BIRIM A' })

    const res = await request(app)
      .post('/api/import/bulk-employees')
      .set('Cookie', admin.cookie)
      .send({
        employees: [{
          tcNo: '44444444444',
          fullName: 'AHMET YILMAZ',
          locationName: 'MERKEZ',
          unitName: 'BIRIM A',
          ibanNo: 'TR' + '1'.repeat(24),
          startDate: '2026-02-30',
        }],
      })

    expect(res.status).toBe(200)
    expect(res.body.data.failures[0].error).toBe('Kayıt eklenemedi (veri formatı hatalı olabilir)')
    const raw = JSON.stringify(res.body)
    expect(raw).not.toContain('out of range')
    expect(raw).not.toContain('constraint')
    expect(raw).not.toContain('violates')
    expect(raw).not.toContain('app.employees')
  })

  /* Bozuk tarih hâlâ Zod tarafından yakalanıyor (Postgres'e ulaşıp
     22007 ile transaction'ı ABORT etmiyor), ama artık TÜM isteği 400 yapmıyor —
     yalnızca o satır rapora yazılıyor. */
  it('bozuk tarih formatı Zod tarafından yakalanır → satır hatası', async () => {
    const admin = await createAdminUser()

    const res = await request(app)
      .post('/api/import/bulk-employees')
      .set('Cookie', admin.cookie)
      .send({
        employees: [{
          tcNo: '55555555555',
          fullName: 'AHMET YILMAZ',
          locationName: 'MERKEZ',
          startDate: '01.02.2026',
        }],
      })

    expect(res.status).toBe(200)
    expect(res.body.data.successCount).toBe(0)
    expect(res.body.data.failures).toHaveLength(1)
    expect(res.body.data.failures[0].error).toContain('YYYY-MM-DD')
  })

  it('500 kayıt üst sınırı aşılırsa reddedilir → 400', async () => {
    const admin = await createAdminUser()

    const employeesPayload = Array.from({ length: 501 }, (_, i) => ({
      tcNo: String(10000000000 + i),
      fullName: 'AHMET YILMAZ',
      locationName: 'MERKEZ',
    }))

    const res = await request(app)
      .post('/api/import/bulk-employees')
      .set('Cookie', admin.cookie)
      .send({ employees: employeesPayload })

    expect(res.status).toBe(400)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   Yerleşke / birim otomatik oluşturma
   Ad ve Program No birlikte tek bir yerleşkeyi göstermeli; yoksa oluşturulur.
   ───────────────────────────────────────────────────────────────────────── */
describe('Toplu import yerleşke ve birim oluşturma', () => {
  beforeEach(async () => {
    await cleanDb()
  })

  let tcCounter = 0
  const row = (overrides: Record<string, unknown> = {}) => ({
    tcNo: String(60000000000 + tcCounter++),
    fullName: 'AHMET YILMAZ',
    locationName: 'MERKEZ',
    unitName: 'BIRIM A',
    ibanNo: 'TR' + '1'.repeat(24),
    startDate: '2026-02-01',
    ...overrides,
  })

  const importRows = async (cookie: string, rows: Record<string, unknown>[]) =>
    request(app).post('/api/import/bulk-employees').set('Cookie', cookie).send({ employees: rows })

  const locationsNamed = (name: string) => db.select().from(locations).where(eq(locations.name, name))

  it('olmayan yerleşke ve birim oluşturulur, Program No üretilir', async () => {
    const admin = await createAdminUser()

    const res = await importRows(admin.cookie, [row({ locationName: 'KUZEY KAMPÜSÜ', unitName: 'KANTİN' })])

    expect(res.status).toBe(200)
    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.createdLocations).toEqual([{ name: 'KUZEY KAMPÜSÜ', programNo: 'KK-0' }])
    expect(res.body.data.createdUnits).toEqual([{ locationName: 'KUZEY KAMPÜSÜ', name: 'KANTİN' }])

    const [location] = await locationsNamed('KUZEY KAMPÜSÜ')
    expect(location?.programNo).toBe('KK-0')
    const [unit] = await db.select().from(units)
    expect(unit).toMatchObject({ locationId: location?.id, name: 'KANTİN' })
    const [employee] = await db.select().from(employees)
    expect(employee?.unitId).toBe(unit?.id)
  })

  it("Excel'deki Program No ile yerleşke oluşturulur", async () => {
    const admin = await createAdminUser()

    const res = await importRows(admin.cookie, [row({ locationName: 'GÜNEY KAMPÜSÜ', programNo: '54321' })])

    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.createdLocations).toEqual([{ name: 'GÜNEY KAMPÜSÜ', programNo: '54321' }])
  })

  it('üretilen Program No doluysa sonek artar', async () => {
    const admin = await createAdminUser()
    await createLocation({ name: 'BAŞKA YERLEŞKE', programNo: 'KK-0' })

    const res = await importRows(admin.cookie, [row({ locationName: 'KUZEY KAMPÜSÜ' })])

    expect(res.body.data.createdLocations).toEqual([{ name: 'KUZEY KAMPÜSÜ', programNo: 'KK-1' }])
  })

  it('aynı yeni yerleşke birden fazla satırda tek kez oluşturulur', async () => {
    const admin = await createAdminUser()

    const res = await importRows(admin.cookie, [
      row({ locationName: 'KUZEY KAMPÜSÜ', unitName: 'KANTİN' }),
      row({ locationName: 'kuzey kampüsü', unitName: 'KANTIN' }),
      row({ locationName: 'KUZEY KAMPÜSÜ', unitName: 'SKS' }),
    ])

    expect(res.body.data.successCount).toBe(3)
    expect(res.body.data.createdLocations).toHaveLength(1)
    expect(res.body.data.createdUnits).toHaveLength(2)
    expect(await locationsNamed('KUZEY KAMPÜSÜ')).toHaveLength(1)
  })

  it('yerleşke varsa yalnızca eksik birim oluşturulur', async () => {
    const admin = await createAdminUser()
    const location = await createLocation({ name: 'MERKEZ' })

    const res = await importRows(admin.cookie, [row({ unitName: 'YENİ BİRİM' })])

    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.createdLocations).toEqual([])
    expect(res.body.data.createdUnits).toEqual([{ locationName: 'MERKEZ', name: 'YENİ BİRİM' }])
    expect(await db.select().from(units).where(eq(units.locationId, location.id))).toHaveLength(1)
  })

  it('Türkçe karakter farkı olan ad mevcut yerleşke ve birimle eşleşir', async () => {
    const admin = await createAdminUser()
    const location = await createLocation({ name: 'ETLİK' })
    await createUnit(location.id, { name: 'KANTİN' })

    const res = await importRows(admin.cookie, [row({ locationName: 'ETLIK', unitName: 'KANTIN' })])

    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.createdLocations).toEqual([])
    expect(res.body.data.createdUnits).toEqual([])
    expect(await db.select().from(locations)).toHaveLength(1)
  })

  it('geri alınan satırın oluşturduğu yerleşke sonraki satırda yeniden oluşturulur', async () => {
    const admin = await createAdminUser()

    // İlk satır yerleşkeyi oluşturduktan sonra Postgres'te geçersiz tarih hatası alır
    const res = await importRows(admin.cookie, [
      row({ locationName: 'YENİ YERLEŞKE', startDate: '2026-02-30' }),
      row({ locationName: 'YENİ YERLEŞKE' }),
    ])

    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.failures).toHaveLength(1)
    expect(res.body.data.failures[0].row).toBe(2)
    expect(res.body.data.createdLocations).toEqual([{ name: 'YENİ YERLEŞKE', programNo: 'YY-0' }])
    expect(await locationsNamed('YENİ YERLEŞKE')).toHaveLength(1)

    const creationLogs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'LOCATION_CREATE'))
    expect(creationLogs).toHaveLength(1)
  })

  it('Program No başka adlı yerleşkeye aitse satır reddedilir', async () => {
    const admin = await createAdminUser()
    await createLocation({ name: 'ETLİK', programNo: '12345' })

    const res = await importRows(admin.cookie, [row({ locationName: 'ETLİK YERLEŞKESİ', programNo: '12345' })])

    expect(res.body.data.successCount).toBe(0)
    expect(res.body.data.failures[0].error).toBe(
      "'12345' program numarası 'ETLİK' yerleşkesine ait, Excel'de 'ETLİK YERLEŞKESİ' yazıyor",
    )
    expect(await db.select().from(locations)).toHaveLength(1)
  })

  it('ad kayıtlı ama Program No farklıysa satır reddedilir', async () => {
    const admin = await createAdminUser()
    await createLocation({ name: 'ETLİK', programNo: '111' })

    const res = await importRows(admin.cookie, [row({ locationName: 'ETLİK', programNo: '222' })])

    expect(res.body.data.successCount).toBe(0)
    expect(res.body.data.failures[0].error).toBe(
      "'ETLİK' yerleşkesi sistemde '111' program numarasıyla kayıtlı, Excel'de '222' yazıyor",
    )
  })

  it('aynı adlı yerleşkeler Program No ile ayırt edilir, Program No yoksa satır reddedilir', async () => {
    const admin = await createAdminUser()
    await createLocation({ name: 'MERKEZ', programNo: 'A-1' })
    const target = await createLocation({ name: 'MERKEZ', programNo: 'A-2' })

    const res = await importRows(admin.cookie, [
      row(),
      row({ programNo: 'A-2' }),
    ])

    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.failures[0]).toMatchObject({
      row: 2,
      error: "'MERKEZ' adında birden fazla yerleşke var; ayırt etmek için Program No sütununu doldurun",
    })
    expect(res.body.data.createdUnits).toEqual([{ locationName: 'MERKEZ', name: 'BIRIM A' }])
    const [unit] = await db.select().from(units)
    expect(unit?.locationId).toBe(target.id)
  })

  it('birim adı boşsa satır reddedilir', async () => {
    const admin = await createAdminUser()

    const res = await importRows(admin.cookie, [row({ unitName: null })])

    expect(res.body.data.successCount).toBe(0)
    expect(res.body.data.failures[0].error).toBe('Birim adı zorunludur')
    expect(await db.select().from(locations)).toHaveLength(0)
  })

  it("boşluklu IBAN boşluksuz kaydedilir", async () => {
    const admin = await createAdminUser()

    const res = await importRows(admin.cookie, [row({ ibanNo: 'TR33 0006 1005 1978 6457 8413 26' })])

    expect(res.body.data.successCount).toBe(1)
    const [employee] = await db.select().from(employees)
    expect(employee?.ibanNo).toBe('TR330006100519786457841326')
  })

  it('oluşturulan yerleşke ve birim için audit kaydı yazılır', async () => {
    const admin = await createAdminUser()

    await importRows(admin.cookie, [row({ locationName: 'KUZEY KAMPÜSÜ', unitName: 'KANTİN' })])

    const logs = await db.select().from(auditLogs)
    const actions = logs.map((log) => log.action)
    expect(actions).toEqual(expect.arrayContaining(['LOCATION_CREATE', 'UNIT_CREATE', 'BULK_EMPLOYEE_IMPORT']))

    const bulkLog = logs.find((log) => log.action === 'BULK_EMPLOYEE_IMPORT')
    expect(bulkLog?.metadata).toMatchObject({
      createdLocations: [{ name: 'KUZEY KAMPÜSÜ', programNo: 'KK-0' }],
      createdUnits: [{ locationName: 'KUZEY KAMPÜSÜ', name: 'KANTİN' }],
    })
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   Zaten kayıtlı kişiler
   TC'si sistemde olan satır hata değildir; "zaten kayıtlı" olarak atlanır.
   ───────────────────────────────────────────────────────────────────────── */
describe('Toplu import zaten kayıtlı kişiler', () => {
  beforeEach(async () => {
    await cleanDb()
  })

  let tcCounter = 0
  const row = (overrides: Record<string, unknown> = {}) => ({
    tcNo: String(70000000000 + tcCounter++),
    fullName: 'AYSE KAYA',
    locationName: 'MERKEZ',
    unitName: 'BIRIM A',
    ibanNo: 'TR' + '2'.repeat(24),
    startDate: '2026-02-01',
    ...overrides,
  })

  const importRows = async (cookie: string, rows: Record<string, unknown>[]) =>
    request(app).post('/api/import/bulk-employees').set('Cookie', cookie).send({ employees: rows })

  const registerEmployee = async (cookie: string) => {
    const existing = row()
    const res = await importRows(cookie, [existing])
    expect(res.body.data.successCount).toBe(1)
    return existing
  }

  it('kayıtlı kişinin satırı diğer alanları hatalı olsa da hata yerine atlanır', async () => {
    const admin = await createAdminUser()
    const existing = await registerEmployee(admin.cookie)

    const res = await importRows(admin.cookie, [
      { ...existing, ibanNo: 'TR123', startDate: '01.02.2026', unitName: null },
    ])

    expect(res.body.data.failures).toEqual([])
    expect(res.body.data.skipped).toEqual([{ row: 2, name: 'AYSE KAYA' }])
    expect(await db.select().from(employees)).toHaveLength(1)
  })

  it('kayıtlı kişinin satırı için yeni yerleşke veya birim oluşturulmaz', async () => {
    const admin = await createAdminUser()
    const existing = await registerEmployee(admin.cookie)

    const res = await importRows(admin.cookie, [
      { ...existing, locationName: 'YENİ YERLEŞKE', unitName: 'YENİ BİRİM' },
    ])

    expect(res.body.data.skipped).toHaveLength(1)
    expect(res.body.data.createdLocations).toEqual([])
    expect(res.body.data.createdUnits).toEqual([])
    expect(await db.select().from(locations).where(eq(locations.name, 'YENİ YERLEŞKE'))).toHaveLength(0)
  })

  it('aynı dosyada tekrar eden TC ilk satırda eklenir, sonraki satır atlanır', async () => {
    const admin = await createAdminUser()
    const first = row()

    const res = await importRows(admin.cookie, [first, { ...first, fullName: 'AYSE KAYA TEKRAR' }])

    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.failures).toEqual([])
    expect(res.body.data.skipped).toEqual([{ row: 3, name: 'AYSE KAYA TEKRAR' }])
    expect(await db.select().from(employees)).toHaveLength(1)
  })

  it('kontrolden sonra eklemede çakışan TC de atlanır ve satırın oluşturduğu yerleşke geri alınır', async () => {
    const admin = await createAdminUser()
    const existing = await registerEmployee(admin.cookie)

    // Ön kontrol kaydı görmezse ekleme çakışması aynı sonucu vermeli
    const spy = vi.spyOn(importRepo, 'findExistingTcNos').mockResolvedValueOnce(new Set())
    const res = await importRows(admin.cookie, [{ ...existing, locationName: 'YENİ YERLEŞKE' }])
    spy.mockRestore()

    expect(res.body.data.failures).toEqual([])
    expect(res.body.data.skipped).toEqual([{ row: 2, name: 'AYSE KAYA' }])
    expect(res.body.data.createdLocations).toEqual([])
    expect(await db.select().from(locations).where(eq(locations.name, 'YENİ YERLEŞKE'))).toHaveLength(0)
  })

  it('gerçek hatalar atlananlardan ayrı raporlanır ve audit kaydına üçü de yazılır', async () => {
    const admin = await createAdminUser()
    const existing = await registerEmployee(admin.cookie)

    const res = await importRows(admin.cookie, [
      row(),
      existing,
      row({ tcNo: '123' }),
    ])

    expect(res.body.data.successCount).toBe(1)
    expect(res.body.data.skipped).toEqual([{ row: 3, name: 'AYSE KAYA' }])
    expect(res.body.data.failures).toHaveLength(1)
    expect(res.body.data.failures[0]).toMatchObject({ row: 4, error: 'TC No 11 haneli rakam olmalıdır' })

    const [bulkLog] = await db.select().from(auditLogs)
      .where(eq(auditLogs.action, 'BULK_EMPLOYEE_IMPORT'))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1)
    expect(bulkLog?.summary).toBe('Toplu çalışan içe aktarımı: 1 başarılı, 1 zaten kayıtlı, 1 hatalı (toplam 3).')
    expect(bulkLog?.metadata).toMatchObject({
      skippedCount: 1,
      skippedItems: [{ row: 3, name: 'AYSE KAYA' }],
      failureCount: 1,
    })
    expect(bulkLog?.changes).toContain('Satır 3 (AYSE KAYA): Zaten kayıtlı, atlandı')
  })

  it('tüm satırlar zaten kayıtlıysa da audit kaydı yazılır', async () => {
    const admin = await createAdminUser()
    const existing = await registerEmployee(admin.cookie)
    await db.delete(auditLogs)

    const res = await importRows(admin.cookie, [existing])

    expect(res.body.data.successCount).toBe(0)
    expect(res.body.data.skipped).toHaveLength(1)
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'BULK_EMPLOYEE_IMPORT'))
    expect(logs).toHaveLength(1)
  })
})
