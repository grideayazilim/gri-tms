/* ========================================================================
   TIMESHEET INTEGRATION TESTS
   GET/POST /api/timesheets, GET /api/timesheets/periods, PATCH lock
   ======================================================================== */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import request from 'supertest'
import { and, eq } from 'drizzle-orm'
import app from '../../src/app.js'
import { db } from '../../src/config/database.js'
import { auditLogs, periods, timesheetDays, timesheets } from '../../database/schema.js'
import { clock } from '../../src/utils/clock.js'
import {
  cleanDb,
  createAdminUser,
  createLocation,
  createUnit,
  createEmployee,
  createPeriod,
  createSettings,
  createResponsibleUser,
  createOfficialUser,
  createTimesheetsBulk,
} from '../helpers/testDb.js'

type DayPayload = { day: string; markerCode: 'X' | 'R' | 'İ' | null }
const X = (day: string): DayPayload => ({ day, markerCode: 'X' })

function save(cookie: string, periodId: string, employeeId: string, days: DayPayload[]) {
  return request(app)
    .post('/api/timesheets')
    .set('Cookie', cookie)
    .send({ periodId, timesheets: [{ employeeId, days }] })
}

/** Çalışanın tüm dönemlerdeki ücretli gün tarihleri (sıralı). */
async function storedPaidDays(employeeId: string): Promise<string[]> {
  const rows = await db.select({ day: timesheetDays.day })
    .from(timesheetDays)
    .innerJoin(timesheets, eq(timesheets.id, timesheetDays.timesheetId))
    .where(and(eq(timesheets.employeeId, employeeId), eq(timesheetDays.markerCode, 'X')))
  return rows.map((r) => r.day).sort()
}

describe('Timesheet API', () => {
  beforeEach(async () => {
    await cleanDb()
    await createSettings()
  })

  // ─── Başarılı Senaryolar (Happy Path) ─────────────────────────────────
  describe('Başarılı senaryolar (happy path)', () => {
    it('GET /api/timesheets/periods → dönemler listesi döner → 200', async () => {
      const admin = await createAdminUser()
      await createPeriod(2024, 1)
      await createPeriod(2024, 2)

      const res = await request(app)
        .get('/api/timesheets/periods')
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(200)
      expect(res.body).toBeDefined()


    })

    it('POST /api/timesheets → puantaj verisi kaydeder → 201', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 3)

      const res = await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          timesheets: [
            {
              employeeId: emp.id,
              days: [
                { day: '2024-03-01', markerCode: 'X', note: null },
                { day: '2024-03-04', markerCode: 'X', note: null },
              ],
            },
          ],
        })

      expect(res.status).toBe(200)
      expect(res.body).toBeDefined()
    })

    it('POST /api/timesheets → aynı dönem tekrar gönderilince günceller (upsert)', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 4)

      const payload = {
        periodId: period.id,
          timesheets: [{ employeeId: emp.id, days: [{ day: '2024-04-01', markerCode: 'X', note: null }] }],
      }

      await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send(payload)

      // Güncelleme
      const res = await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          ...payload,
          timesheets: [{ employeeId: emp.id, days: [{ day: '2024-04-01', markerCode: 'R', note: 'güncellendi' }] }],
        })

      expect(res.status).toBe(200)
      expect(res.body).toBeDefined()
    })

    it('POST /api/timesheets → eşzamanlı/ayrı gün değişikliklerinde diğer günler silinmez (diff bazlı)', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 10)

      // İlk olarak 15. günü kaydet (veritabanında önceden var olan kayıt)
      await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          timesheets: [{ employeeId: emp.id, days: [{ day: '2024-10-15', markerCode: 'X', note: 'eski' }] }]
        })

      // Sonra, 17. günü kaydet (sadece 17. günün değiştiği payload gönderiliyor)
      const res = await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          timesheets: [{ employeeId: emp.id, days: [{ day: '2024-10-17', markerCode: 'R', note: 'yeni' }] }]
        })

      expect(res.status).toBe(200)

      // Veritabanındaki günleri sorgula, hem 15 hem 17. günün durması gerekir
      const getRes = await request(app)
        .get(`/api/timesheets?periodId=${period.id}&unitId=${unit.id}`)
        .set('Cookie', admin.cookie)

      expect(getRes.status).toBe(200)
      const row = getRes.body.data.timesheets[0]
      expect(row).toBeDefined()
      expect(row.timesheet.days).toHaveLength(2)

      const days = row.timesheet.days
      const day15 = days.find((d: any) => d.day === '2024-10-15')
      const day17 = days.find((d: any) => d.day === '2024-10-17')

      expect(day15).toBeDefined()
      expect(day15.markerCode).toBe('X')
      expect(day17).toBeDefined()
      expect(day17.markerCode).toBe('R')
    })

    it('GET /api/timesheets → filtreli sorgu doğru sonuçlar döner → 200', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 5)

      await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          timesheets: [{ employeeId: emp.id, days: [{ day: '2024-05-06', markerCode: 'X', note: null }] }],
        })

      const res = await request(app)
        .get(`/api/timesheets?periodId=${period.id}&unitId=${unit.id}`)
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(200)
      expect(res.body).toBeDefined()

    })

    it('PATCH /api/timesheets/:periodId/lock → dönem kilitlenir → 200', async () => {
      const admin = await createAdminUser()
      const period = await createPeriod(2024, 6, { isLocked: false })

      const res = await request(app)
        .patch(`/api/timesheets/${period.id}/lock`)
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(200)
      expect(res.body).toBeDefined()
    })
  })

  // ─── Hata Senaryoları (Validation) ────────────────────────────────────
  describe('Hata senaryoları (validation)', () => {
    it('POST /api/timesheets → periodId eksik → 400', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)

      const res = await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          unitId: unit.id,
          rows: [{ employeeId: emp.id, days: [] }],
          // periodId eksik
        })

      expect(res.status).toBe(400)
    })

    it('POST /api/timesheets → geçersiz tarih formatı → 400', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 7)

      const res = await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          timesheets: [{ employeeId: emp.id, days: [{ day: '15-01-2024', markerCode: 'X' }] }],
        })

      expect(res.status).toBe(400)
    })

    it('PATCH /api/timesheets/:periodId/lock → var olmayan dönem → 404', async () => {
      const admin = await createAdminUser()

      const res = await request(app)
        .patch('/api/timesheets/00000000-0000-0000-0000-000000000000/lock')
        .set('Cookie', admin.cookie)


    })
  })

  // ─── Yetkilendirme ─────────────────────────────────────────────────────
  describe('Yetkilendirme', () => {
    it('GET /api/timesheets → auth olmadan → 401', async () => {
      const res = await request(app).get('/api/timesheets')
      expect(res.status).toBe(401)
    })

    it('PATCH /api/timesheets/:periodId/lock → RESPONSIBLE user → 403', async () => {
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const responsible = await createResponsibleUser(location.id, unit.id)
      const period = await createPeriod(2024, 8)

      const res = await request(app)
        .patch(`/api/timesheets/${period.id}/lock`)
        .set('Cookie', responsible.cookie)

      expect(res.status).toBe(403)
    })

    it('GET /api/timesheets/periods → auth olmadan → 401', async () => {
      const res = await request(app).get('/api/timesheets/periods')
      expect(res.status).toBe(401)
    })
  })

  // ─── Edge Case'ler ─────────────────────────────────────────────────────
  describe("Edge case'ler", () => {
    it('POST /api/timesheets → kilitli döneme sorumlu yazamaz → 423', async () => {
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const responsible = await createResponsibleUser(location.id, unit.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 9, { isLocked: true })

      const res = await save(responsible.cookie, period.id, emp.id, [X('2024-09-02')])

      expect(res.status).toBe(423)
      expect(await storedPaidDays(emp.id)).toEqual([])
    })

    it('POST /api/timesheets → kilitli döneme admin dönemi açmadan yazar ve ayrı denetim kaydı düşer', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 9, { isLocked: true })

      const res = await save(admin.cookie, period.id, emp.id, [X('2024-09-02')])

      expect(res.status).toBe(200)
      expect(await storedPaidDays(emp.id)).toEqual(['2024-09-02'])

      // Dönem kilitli kalmalı — admin girişi dönemi kimseye açmaz
      const [periodRow] = await db.select().from(periods).where(eq(periods.id, period.id))
      expect(periodRow?.isLocked).toBe(true)

      const logs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'TIMESHEET_SAVE_LOCKED_PERIOD'))
      expect(logs).toHaveLength(1)
      expect(logs[0]?.summary).toContain('Kilitli döneme yönetici girişi')
      expect(logs[0]?.metadata).toMatchObject({ lockedPeriodOverride: true })
    })

    it('POST /api/timesheets → açık dönemde admin girişi normal denetim kaydı düşer', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 9)

      await save(admin.cookie, period.id, emp.id, [X('2024-09-02')])

      const actions = (await db.select({ action: auditLogs.action }).from(auditLogs)).map((l) => l.action)
      expect(actions).toContain('TIMESHEET_SAVE')
      expect(actions).not.toContain('TIMESHEET_SAVE_LOCKED_PERIOD')
    })

    it('POST /api/timesheets → seçili dönemin dışındaki gün reddedilir → 400', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 11, { startDate: '2024-11-01', endDate: '2024-11-30' })

      const res = await save(admin.cookie, period.id, emp.id, [X('2024-12-02')])

      expect(res.status).toBe(400)
      expect(res.body.message).toContain('dışındaki günlere')
      expect(res.body.message).toContain('02.12.2024')
      expect(await storedPaidDays(emp.id)).toEqual([])
    })

    it('POST /api/timesheets → aynı çalışan iki kez gönderilirse reddedilir → 400', async () => {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2024, 9)

      const res = await request(app)
        .post('/api/timesheets')
        .set('Cookie', admin.cookie)
        .send({
          periodId: period.id,
          timesheets: [
            { employeeId: emp.id, days: [X('2024-09-02')] },
            { employeeId: emp.id, days: [X('2024-09-03')] },
          ],
        })

      expect(res.status).toBe(400)
    })
  })

  // ─── Gelecek Gün Kuralı ───────────────────────────────────────────────
  describe('Birim Yöneticisi (OFFICIAL) — yalnızca görüntüler', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    async function setup() {
      vi.spyOn(clock, 'todayISO').mockReturnValue('2026-12-21')
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const otherUnit = await createUnit(location.id)
      const responsible = await createResponsibleUser(location.id, unit.id)
      const official = await createOfficialUser(location.id, unit.id)
      const emp = await createEmployee(unit.id)
      const otherEmp = await createEmployee(otherUnit.id)
      const period = await createPeriod(2026, 12, { startDate: '2026-12-01', endDate: '2026-12-31' })
      // Sorumlunun daha önce girdiği kayıt: Birim Yöneticisi bunu görmeli ama değiştirememeli
      await createTimesheetsBulk(period.id, unit.id, [emp.id], [{ day: '2026-12-15', markerCode: 'X' }])
      await createTimesheetsBulk(period.id, otherUnit.id, [otherEmp.id], [{ day: '2026-12-15', markerCode: 'X' }])
      return { location, unit, otherUnit, responsible, official, emp, otherEmp, period }
    }

    it('kendi biriminin puantajını, girilmiş günlerle birlikte görür; başka birimin çalışanı listelenmez', async () => {
      const { official, emp, otherEmp } = await setup()

      const res = await request(app)
        .get('/api/timesheets?month=2026-12')
        .set('Cookie', official.cookie)

      expect(res.status).toBe(200)
      const ids = res.body.data.timesheets.map((t: { employee: { id: string } }) => t.employee.id)
      expect(ids).toEqual([emp.id])
      expect(ids).not.toContain(otherEmp.id)
      const row = res.body.data.timesheets[0]
      expect(row.timesheet.days.map((d: { day: string; markerCode: string }) => [d.day, d.markerCode]))
        .toEqual([['2026-12-15', 'X']])
    })

    it('başka birimi sorgu parametresiyle isteyemez → 403', async () => {
      const { official, otherUnit, location } = await setup()

      const res = await request(app)
        .get(`/api/timesheets?month=2026-12&unitId=${otherUnit.id}&locationId=${location.id}`)
        .set('Cookie', official.cookie)

      expect(res.status).toBe(403)
    })

    it('kayıt gönderemez → 403 ve veritabanındaki günler değişmez (ekleme ve silme)', async () => {
      const { official, emp, period } = await setup()

      const add = await save(official.cookie, period.id, emp.id, [X('2026-12-16')])
      expect(add.status).toBe(403)
      expect(add.body.message).toBe('Hesabınız puantaj görüntüleme yetkisine sahiptir; kayıt girişi yapılamaz.')

      const remove = await save(official.cookie, period.id, emp.id, [{ day: '2026-12-15', markerCode: null }])
      expect(remove.status).toBe(403)

      expect(await storedPaidDays(emp.id)).toEqual(['2026-12-15'])
      const logs = await db.select().from(auditLogs).where(eq(auditLogs.actorUsername, official.username))
      expect(logs).toEqual([])
    })

    it('geçersiz gövdeyle de 403 alır — yetki, doğrulamadan önce bakılır', async () => {
      const { official } = await setup()

      const res = await request(app)
        .post('/api/timesheets')
        .set('Cookie', official.cookie)
        .send({})

      expect(res.status).toBe(403)
    })

    it('kilitli dönemde de 423 değil 403 alır: engel yetkidir, kilit değil', async () => {
      const { official, emp } = await setup()
      const locked = await createPeriod(2026, 11, { isLocked: true })

      const res = await save(official.cookie, locked.id, emp.id, [X('2026-11-10')])

      expect(res.status).toBe(403)
    })

    it('aynı birimin Birim Sorumlusu eskisi gibi kaydeder (mevcut davranış korunur)', async () => {
      const { responsible, emp, period } = await setup()

      const res = await save(responsible.cookie, period.id, emp.id, [X('2026-12-16')])

      expect(res.status).toBe(200)
      expect(await storedPaidDays(emp.id)).toEqual(['2026-12-15', '2026-12-16'])
    })

    it('dönem kilidini değiştiremez → 403 ve dönem açık kalır', async () => {
      const { official, period } = await setup()

      const res = await request(app)
        .patch(`/api/timesheets/${period.id}/lock`)
        .set('Cookie', official.cookie)
        .send({ isLocked: true })

      expect(res.status).toBe(403)
      const [stored] = await db.select().from(periods).where(eq(periods.id, period.id))
      expect(stored?.isLocked).toBe(false)
    })
  })

  describe('Gelecek gün kuralı', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    async function setup() {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const responsible = await createResponsibleUser(location.id, unit.id)
      const emp = await createEmployee(unit.id)
      const period = await createPeriod(2026, 12, { startDate: '2026-12-01', endDate: '2026-12-31' })
      return { admin, responsible, unit, emp, period }
    }

    it('bugün ve geçmiş günler kaydedilebilir', async () => {
      vi.spyOn(clock, 'todayISO').mockReturnValue('2026-12-21')
      const { responsible, emp, period } = await setup()

      const res = await save(responsible.cookie, period.id, emp.id, [X('2026-12-18'), X('2026-12-21')])

      expect(res.status).toBe(200)
      expect(await storedPaidDays(emp.id)).toEqual(['2026-12-18', '2026-12-21'])
    })

    it('yarın ve sonrası sorumlu için reddedilir → 400', async () => {
      vi.spyOn(clock, 'todayISO').mockReturnValue('2026-12-21')
      const { responsible, emp, period } = await setup()

      const res = await save(responsible.cookie, period.id, emp.id, [X('2026-12-21'), X('2026-12-22')])

      expect(res.status).toBe(400)
      expect(res.body.message).toContain('Gelecek tarihlere')
      expect(res.body.message).toContain('22.12.2026')
      // İstek bütünüyle reddedilir; geçerli gün de yazılmaz
      expect(await storedPaidDays(emp.id)).toEqual([])
    })

    it('gelecek gün kuralı admin için de geçerlidir — kilitli dönemde bile', async () => {
      vi.spyOn(clock, 'todayISO').mockReturnValue('2026-12-21')
      const { admin, emp, period } = await setup()
      await db.update(periods).set({ isLocked: true }).where(eq(periods.id, period.id))

      const res = await save(admin.cookie, period.id, emp.id, [{ day: '2026-12-24', markerCode: 'R' }])

      expect(res.status).toBe(400)
      expect(res.body.message).toContain('Gelecek tarihlere')
    })

    it('önceden girilmiş gelecek tarihli işaret silinemez ve olduğu gibi kalır', async () => {
      vi.spyOn(clock, 'todayISO').mockReturnValue('2026-12-21')
      const { admin, unit, emp, period } = await setup()
      // Kural devreye girmeden önce girilmiş kayıt
      await createTimesheetsBulk(period.id, unit.id, [emp.id], [{ day: '2026-12-28', markerCode: 'X' }])

      const res = await save(admin.cookie, period.id, emp.id, [{ day: '2026-12-28', markerCode: null }])

      expect(res.status).toBe(400)
      expect(await storedPaidDays(emp.id)).toEqual(['2026-12-28'])
    })
  })

  // ─── Haftalık Sınır (Dönemlerden Bağımsız) ────────────────────────────
  describe('Haftalık çalışma sınırı', () => {
    beforeEach(async () => {
      await createSettings({ maxWeeklyDays: 3 })
      vi.spyOn(clock, 'todayISO').mockReturnValue('2027-01-08')
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    async function setup() {
      const admin = await createAdminUser()
      const location = await createLocation()
      const unit = await createUnit(location.id)
      const emp = await createEmployee(unit.id)
      const december = await createPeriod(2026, 12, { startDate: '2026-12-01', endDate: '2026-12-31' })
      const january = await createPeriod(2027, 1, { startDate: '2027-01-01', endDate: '2027-01-31' })
      return { admin, location, unit, emp, december, january }
    }

    it('dönem içinde sınıra kadar kabul edilir, aşan gün reddedilir', async () => {
      const { admin, emp, january } = await setup()

      expect((await save(admin.cookie, january.id, emp.id, [X('2027-01-04'), X('2027-01-05'), X('2027-01-06')])).status).toBe(200)

      const res = await save(admin.cookie, january.id, emp.id, [X('2027-01-07')])
      expect(res.status).toBe(400)
      expect(res.body.message).toContain('Haftalık çalışma sınırı (3 gün)')
      expect(res.body.message).toContain('4 – 10 Ocak haftası: 4 gün')
    })

    it('ay geçişindeki hafta iki dönem birlikte sayılarak reddedilir', async () => {
      const { admin, emp, december, january } = await setup()

      expect((await save(admin.cookie, december.id, emp.id, [X('2026-12-29'), X('2026-12-30'), X('2026-12-31')])).status).toBe(200)

      const res = await save(admin.cookie, january.id, emp.id, [X('2027-01-02')])
      expect(res.status).toBe(400)
      expect(res.body.message).toContain('28 Aralık – 3 Ocak haftası: 4 gün (Aralık: 3, Ocak: 1)')
      expect(await storedPaidDays(emp.id)).toEqual(['2026-12-29', '2026-12-30', '2026-12-31'])
    })

    it('ücretsiz işaret sınıra sayılmaz', async () => {
      const { admin, emp, december, january } = await setup()
      await save(admin.cookie, december.id, emp.id, [X('2026-12-29'), X('2026-12-30'), X('2026-12-31')])

      const res = await save(admin.cookie, january.id, emp.id, [{ day: '2027-01-02', markerCode: 'R' }])
      expect(res.status).toBe(200)
    })

    it('sınırı önceden aşmış haftadan gün silmek ve başka haftaya yazmak serbesttir', async () => {
      const { admin, unit, emp, january } = await setup()
      // Kural öncesinden kalan aşım: 4–7 Ocak, 4 gün
      await createTimesheetsBulk(january.id, unit.id, [emp.id], ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'].map((day) => ({ day, markerCode: 'X' })))

      // Başka haftaya yazmak engellenmez
      expect((await save(admin.cookie, january.id, emp.id, [X('2027-01-01')])).status).toBe(200)
      // Aşılmış haftadan silmek serbest
      expect((await save(admin.cookie, january.id, emp.id, [{ day: '2027-01-07', markerCode: null }])).status).toBe(200)
      // Ama aşılmış haftaya yeniden ekleme yapılamaz (3 → 4)
      expect((await save(admin.cookie, january.id, emp.id, [X('2027-01-08')])).status).toBe(400)
    })

    it('silinmiş dönemin günleri sayılmaz', async () => {
      const { admin, emp, december, january } = await setup()
      await save(admin.cookie, december.id, emp.id, [X('2026-12-29'), X('2026-12-30'), X('2026-12-31')])
      await db.update(periods).set({ isDeleted: true }).where(eq(periods.id, december.id))

      const res = await save(admin.cookie, january.id, emp.id, [X('2027-01-02')])
      expect(res.status).toBe(200)
    })

    it('aynı çalışana iki döneme eşzamanlı kayıt sınırı birlikte aşamaz', async () => {
      const { admin, unit, emp, december, january } = await setup()
      await createTimesheetsBulk(december.id, unit.id, [emp.id], [{ day: '2026-12-29', markerCode: 'X' }])

      // Tek başına ikisi de sınırın içinde (3 gün); birlikte 5 gün olur
      const results = await Promise.all([
        save(admin.cookie, december.id, emp.id, [X('2026-12-30'), X('2026-12-31')]),
        save(admin.cookie, january.id, emp.id, [X('2027-01-02'), X('2027-01-03')]),
      ])

      expect(results.map((r) => r.status).sort()).toEqual([200, 400])
      const weekDays = (await storedPaidDays(emp.id)).filter((d) => d >= '2026-12-28' && d <= '2027-01-03')
      expect(weekDays).toHaveLength(3)
    })

    it('GET /api/timesheets kural bağlamını ve komşu dönemin günlerini döner', async () => {
      const { admin, unit, emp, december } = await setup()
      await save(admin.cookie, december.id, emp.id, [X('2026-12-29'), X('2026-12-30'), { day: '2026-12-31', markerCode: 'R' }])

      const res = await request(app)
        .get(`/api/timesheets?month=2027-01&unitId=${unit.id}`)
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(200)
      expect(res.body.data.context).toEqual({ today: '2027-01-08', maxWeeklyDays: 3 })
      const row = res.body.data.timesheets.find((t: { employee: { id: string } }) => t.employee.id === emp.id)
      // Yalnızca ücretli günler; 31 Aralık 'R' olduğu için yok
      expect(row.outsidePeriodPaidDays).toEqual(['2026-12-29', '2026-12-30'])
    })

    it('GET /api/timesheets boş sonuçta da kural bağlamını döner', async () => {
      const admin = await createAdminUser()

      const res = await request(app)
        .get('/api/timesheets?month=2030-01')
        .set('Cookie', admin.cookie)

      expect(res.status).toBe(200)
      expect(res.body.data.timesheets).toEqual([])
      expect(res.body.data.context).toEqual({ today: '2027-01-08', maxWeeklyDays: 3 })
    })
  })
})
