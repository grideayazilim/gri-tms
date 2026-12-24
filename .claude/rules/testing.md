---
paths:
  - "apps/management/server/tests/**"
  - "apps/management/shared/tests/**"
  - "e2e/**"
---

# Test kuralları

- Testler Türkçe adlandırılır ve davranışı anlatır ("yarın ve sonrası sorumlu için reddedilir → 400").
- Her yeni kural için: kabul edilen durum, reddedilen durum, sınır değeri (eşit/bir fazla),
  admin/sorumlu farkı, eski (legacy) veri, yıl/ay geçişi. Yalnızca `status` kontrol eden boş test yazma;
  veritabanındaki sonucu da doğrula.
- Tarihe bağlı testlerde günü sabitle: `vi.spyOn(clock, 'todayISO').mockReturnValue('2026-12-21')`,
  `afterEach(() => vi.restoreAllMocks())`.
- Sunucu entegrasyon yardımcıları `server/tests/helpers/testDb.ts`: `cleanDb`, `createSettings({ maxWeeklyDays })`,
  `createPeriod(y, m, { startDate, endDate, isLocked })`, `createEmployee`, `createResponsibleUser`, `createOfficialUser`,
  `createTimesheetsBulk`. Yeni ihtiyaçta yardımcıyı genişlet, testte ham SQL çoğaltma.
- Shared testleri sunucunun birim vitest yapılandırmasıyla koşar (`npm run test:server:unit`).
- E2E mock'ları gerçek API yanıt şekline uymalı (ör. `GET /api/timesheets` → `context`,
  `outsidePeriodPaidDays`). Gelecek gün kilidi nedeniyle mock'ta `today` ayın son günü verilir.
- Tek seferlik düşen bir test görürsen tekrar çalıştır, sonucu dürüstçe raporla; kendi
  değişikliğinle ilgisini kanıtlamadan "ilgisiz" deme.
