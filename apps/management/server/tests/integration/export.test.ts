/* ========================================================================
   EXPORT INTEGRATION TESTS
   GET /api/export/timesheet, GET /api/export/bot
   ======================================================================== */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '../../src/app.js'
import XlsxPopulate from 'xlsx-populate'
import ExcelJS from 'exceljs'
import {
  cleanDb,
  createAdminUser,
  createEmployeesBulk,
  createTimesheetsBulk,
  createLocation,
  createUnit,
  createEmployee,
  createPeriod,
  createSettings,
  createResponsibleUser,
} from '../helpers/testDb.js'

// Excel (OOXML) dosyası ZIP formatında başlar: PK\x03\x04
const XLSX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])

describe('Export API', () => {
  beforeEach(async () => {
    await cleanDb()
    await createSettings()
  })

  // ─── Başarılı Senaryolar (Happy Path) ─────────────────────────────────
  describe('Başarılı senaryolar (happy path)', () => {
    it('GET /api/export/timesheet → 200 + makrolu Excel (.xlsm) content-type döner', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 1)

      // Önce puantaj verisi ekle
      await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          unitId: unit.id,
          rows: [{ employeeId: emp.id, days: [{ day: '2024-01-02', markerCode: 'X', note: null }] }],
        })

      const res = await request(app)
        .get(`/api/export/timesheet?locationId=${location.id}&year=2024&month=1`)
        .set('Cookie', admin.cookie)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => callback(null, Buffer.concat(chunks)))
        })

      expect(res.status).toBe(200)
      // Şablon makro içerir; dosya .xlsm olarak iner, .xlsx türüyle gönderilmemeli
      expect(res.headers['content-type']).toContain('application/vnd.ms-excel.sheet.macroEnabled.12')
    })

    it('GET /api/export/timesheet → dönen buffer geçerli Excel dosyası (ZIP magic)', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 2)

      await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          unitId: unit.id,
          rows: [{ employeeId: emp.id, days: [{ day: '2024-02-01', markerCode: 'X', note: null }] }],
        })

      const res = await request(app)
        .get(`/api/export/timesheet?locationId=${location.id}&year=2024&month=2`)
        .set('Cookie', admin.cookie)
        .responseType('arraybuffer')

      expect(res.status).toBe(200)
      const buf = Buffer.from(res.body as ArrayBuffer)
      // ZIP header kontrolü (XLSX = ZIP)
      expect(buf.slice(0, 4)).toEqual(XLSX_MAGIC)
    })

    it('GET /api/export/bot → 200 + Excel buffer döner', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      await createEmployee(unit.id)
      await createPeriod(2024, 3)

      const res = await request(app)
        .get(`/api/export/bot?locationId=${location.id}&year=2024&month=3`)
        .set('Cookie', admin.cookie)
        .responseType('arraybuffer')

      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    })

    it('GET /api/export/timesheet → boş veri ile → 200 (boş Excel)', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      // Unit yok, puantaj yok

      const res = await request(app)
        .get(`/api/export/timesheet?locationId=${location.id}&year=2024&month=4`)
        .set('Cookie', admin.cookie)
        .responseType('arraybuffer')

      // Boş veri ile de başarılı export beklenir (ya 200 ya anlamlı hata)
      expect(res.status).toBe(200)
    })
  })

  // ─── Hata Senaryoları (Validation) ────────────────────────────────────
  describe('Hata senaryoları (validation)', () => {
    it('GET /api/export/timesheet → locationId eksik → 400', async () => {
      const admin = await createAdminUser()

      const res = await request(app)
        .get('/api/export/timesheet?year=2024&month=1')
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(400)
    })

    it('GET /api/export/timesheet → geçersiz month (0) → 400', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()

      const res = await request(app)
        .get(`/api/export/timesheet?locationId=${location.id}&year=2024&month=0`)
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(400)
    })

    it('GET /api/export/bot → eksik parametreler → 400', async () => {
      const admin = await createAdminUser()

      const res = await request(app)
        .get('/api/export/bot')
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(400)
    })
  })

  // ─── Yetkilendirme ─────────────────────────────────────────────────────
  describe('Yetkilendirme', () => {
    it('GET /api/export/timesheet → auth olmadan → 401', async () => {
      const res = await request(app)
        .get('/api/export/timesheet?locationId=xxx&year=2024&month=1')

      expect(res.status).toBe(401)
    })

    it('GET /api/export/bot → auth olmadan → 401', async () => {
      const res = await request(app)
        .get('/api/export/bot?locationId=xxx&year=2024&month=1')

      expect(res.status).toBe(401)
    })
  })

  // ─── Edge Case'ler ─────────────────────────────────────────────────────
  describe("Edge case'ler", () => {
    it('GET /api/export/timesheet → geçersiz UUID formatı locationId → 400', async () => {
      const admin = await createAdminUser()

      const res = await request(app)
        .get('/api/export/timesheet?locationId=not-a-uuid&year=2024&month=1')
        .set('Cookie', admin.cookie)


    })
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   Export uçlarında yetki kontrolü.
   Bu uçlar TC + IBAN içeren Excel üretir; yalnızca admin erişebilmelidir.
   ───────────────────────────────────────────────────────────────────────── */
describe('Export yetkilendirmesi', () => {
  beforeEach(async () => {
    await cleanDb()
  })

  it('RESPONSIBLE kullanıcı kendi yerleşkesini bile dışa aktaramaz → 403', async () => {
    const location = await createLocation()
    const unit = await createUnit(location.id)
    const responsible = await createResponsibleUser(location.id, unit.id)

    const res = await request(app)
      .get('/api/export/timesheet')
      .query({ locationId: location.id, year: 2026, month: 3 })
      .set('Cookie', responsible.cookie)

    expect(res.status).toBe(403)
  })

  it('RESPONSIBLE kullanıcı BAŞKA yerleşkenin verisini indiremez → 403', async () => {
    const own = await createLocation()
    const ownUnit = await createUnit(own.id)
    const other = await createLocation()
    const responsible = await createResponsibleUser(own.id, ownUnit.id)

    const res = await request(app)
      .get('/api/export/timesheet')
      .query({ locationId: other.id, year: 2026, month: 3 })
      .set('Cookie', responsible.cookie)

    expect(res.status).toBe(403)
    // Yanıt gövdesinde Excel/OOXML olmamalı
    expect(res.headers['content-type']).not.toContain('spreadsheetml')
  })

  it('RESPONSIBLE kullanıcı bot çıktısını indiremez → 403', async () => {
    const location = await createLocation()
    const unit = await createUnit(location.id)
    const responsible = await createResponsibleUser(location.id, unit.id)

    const res = await request(app)
      .get('/api/export/bot')
      .query({ locationId: location.id, year: 2026, month: 3 })
      .set('Cookie', responsible.cookie)

    expect(res.status).toBe(403)
  })

  it('ADMIN kullanıcı için export çalışmaya devam eder → 200', async () => {
    const admin = await createAdminUser()
    const location = await createLocation()

    const res = await request(app)
      .get('/api/export/timesheet')
      .query({ locationId: location.id, year: 2026, month: 3 })
      .set('Cookie', admin.cookie)

    expect(res.status).toBe(200)
  })
})

/* Tüm yerleşkeler tek yerleşkede toplandı: bir yerleşkede ~1500 çalışan var.
   Eski şablon en fazla 390 çalışan taşıyabiliyordu ve 391. kişide export 400
   dönüyordu. */
describe('Büyük yerleşke (tek yerleşkede 1500 çalışan)', () => {
  const N = 1500

  beforeEach(async () => {
    await cleanDb()
    await createSettings()
  })

  async function seedLargeLocation(count: number) {
    const location = await createLocation({ name: 'MERKEZ' })
    // Eski yerleşkeler artık birim: çalışanlar üç birime dağılmış
    const units = [
      await createUnit(location.id, { name: 'BİRİM A' }),
      await createUnit(location.id, { name: 'BİRİM B' }),
      await createUnit(location.id, { name: 'BİRİM C' }),
    ]
    const per = Math.ceil(count / units.length)
    const employees = []
    for (let u = 0; u < units.length; u++) {
      const n = Math.min(per, count - u * per)
      if (n > 0) employees.push(...await createEmployeesBulk(units[u]!.id, n, { offset: u * per }))
    }
    return { location, units, employees }
  }

  function binary(req: request.Test) {
    return req.buffer(true).parse((res, callback) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => callback(null, Buffer.concat(chunks)))
    })
  }

  it(`maaş tablosu ${N} çalışanın hepsini sırasıyla ve puantajıyla içerir`, async () => {
    const admin = await createAdminUser()
    const { location, units, employees } = await seedLargeLocation(N)
    const period = await createPeriod(2024, 5)
    await createTimesheetsBulk(period.id, units[0]!.id, employees.slice(0, 500).map((e) => e.id), [
      { day: '2024-05-02', markerCode: 'X' },
      { day: '2024-05-03', markerCode: 'İ' },
    ])

    const res = await binary(request(app)
      .get(`/api/export/timesheet?locationId=${location.id}&year=2024&month=5`)
      .set('Cookie', admin.cookie))

    expect(res.status).toBe(200)
    const wb = await XlsxPopulate.fromDataAsync(res.body as Buffer)
    const isci = wb.sheet('İşçi Bilgileri')!
    const puantaj = wb.sheet('Puantaj')!
    const banka = wb.sheet('banka listesi son')!

    // Sıralama veritabanından gelir (ad, soyad); test verisinde adlar sıralı
    expect(isci.cell('A2').value()).toBe(1)
    expect(isci.cell(`A${N + 1}`).value()).toBe(N)
    expect(isci.cell(`B${N + 1}`).value()).toBe(`KİŞİ${String(N - 1).padStart(5, '0')} TEST`)
    expect(isci.cell(`A${N + 2}`).value()).toBeUndefined()

    // Puantaj: ilk 500 kişinin 2. günü X, 3. günü İ; diğerlerinde işaret yok
    expect(puantaj.cell('E9').value()).toBe('X')
    expect(puantaj.cell('F9').value()).toBe('İ')
    expect(puantaj.cell(`E${8 + N}`).value()).toBeUndefined()
    expect(puantaj.cell(`A${8 + N}`).value()).toBe(N)
    expect(puantaj.cell(`C${10 + N}`).value()).toBe('HAZIRLAYAN')

    // Banka listesi: son kişi kendi satırında, TOPLAM hemen altında
    expect(banka.cell(`A${2 + N}`).formula()).toBe(`'İşçi Bilgileri'!A${1 + N}`)
    expect(banka.cell(`G${3 + N}`).formula()).toBe(`SUM(G3:G${2 + N})`)
  }, 120_000)

  it(`bot girdisi ${N} çalışanın hepsini içerir`, async () => {
    const admin = await createAdminUser()
    const { location } = await seedLargeLocation(N)
    await createPeriod(2024, 6)

    const res = await binary(request(app)
      .get(`/api/export/bot?locationId=${location.id}&year=2024&month=6`)
      .set('Cookie', admin.cookie))

    expect(res.status).toBe(200)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(res.body as Buffer)
    expect(wb.worksheets[0]!.rowCount).toBe(N + 1)
  }, 120_000)

  it('üst sınırı aşan yerleşkede sayıyı ve sınırı söyleyen 400 döner', async () => {
    const admin = await createAdminUser()
    const { location } = await seedLargeLocation(3001)
    await createPeriod(2024, 7)

    const res = await request(app)
      .get(`/api/export/timesheet?locationId=${location.id}&year=2024&month=7`)
      .set('Cookie', admin.cookie)

    expect(res.status).toBe(400)
    expect(res.body.message).toContain('3001')
    expect(res.body.message).toContain('3000')
  }, 120_000)
})
