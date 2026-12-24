---
paths:
  - "apps/management/server/src/**/*.ts"
---

# Sunucu kuralları

## Katmanlar
- `routes/` → `authMiddleware`, `scopeMiddleware`/`adminMiddleware`, `validate(<shared zod şeması>)`, sonra controller.
  Girdi doğrulaması her zaman `@timesheet/shared` şemasıyla; istemci de aynı şemayı kullanır.
- `controllers/` → iş mantığı + yanıt biçimi. Handler'lar `asyncHandler` ile sarılır.
  Hatalar `utils/AppError.ts` yardımcılarıyla fırlatılır: `badRequest` 400, `unauthorized` 401,
  `forbidden` 403, `notFound` 404, `conflict` 409, `locked` 423. Yanıtlar `utils/responses.ts`.
- `repositories/` → SQL yalnızca burada. Repo nesneleri/fonksiyonları ilk parametre olarak
  `executor: DbExecutor` alır; böylece hem `db` hem transaction ile çalışır.

## Transaction ve eşzamanlılık
- Birden fazla yazma tek `withDrizzleTransaction` içinde yapılır.
- Kilit sırası her yerde **çalışan → puantaj**. Çalışan satırları `id` sırasıyla
  `FOR NO KEY UPDATE` ile kilitlenir (bkz. `timesheetRepo.lockEmployeesForSave`).
  Dönemler arası kurallarda (haftalık sınır) bu kilit write skew'i önler.
- Drizzle'ın join'li sorguda `.for('...', { of: tablo })` çıktısını PostgreSQL kabul etmez
  (şema adıyla yazar). Kilidi tek tablolu ayrı bir sorguyla al.
- `date` kolonları string ('YYYY-MM-DD') döner. Ham `sql` içinde `date` seçiyorsan
  `to_char(..., 'YYYY-MM-DD')` kullan; aksi halde pg sürücüsü JS `Date`'e çevirir.

## Denetim kaydı (audit_logs)
- İş olayları (CRUD, kilit, ayar, toplu işlem) aynı transaction içinde `createAuditLog`
  ile yazılır. Aktör: istekte `buildActor(req)`, cron'da `SYSTEM_CRON_ACTOR`, bakım
  komutunda `SYSTEM_SCRIPT_ACTOR`. Uzun listeler `truncateChanges` ile kısaltılır.
- Yeni işlem türü → `shared/src/constants/auditEventTypes.ts` içinde hem `AUDIT_ACTION`
  hem `AUDIT_ACTION_META` (kategori + Türkçe etiket). Filtre ve arayüz oradan beslenir.
- `createAuditLog` hatayı yutar ama başarısız INSERT transaction'ı bozar; kritik akışta
  sonrasında en az bir sorgu daha çalıştır ki hata ortaya çıksın.
- Login/logout ve sistem hataları denetim kaydına değil, Winston loguna gider.

## Zaman
- Gün: `clock.todayISO()` (`utils/clock.ts`). Testlerde `vi.spyOn(clock, 'todayISO')`.
- Dönem açık/kapalı penceresi: `utils/periodWindow.ts` (`PERIOD_ENTRY_GRACE_DAYS`).
  Cron, `settingsRepo.upsertPeriod` ve seeder aynı fonksiyonu kullanır; yeni yerde de onu kullan.

## Puantaj kaydetme sırası (`timesheetController`)
Yazma yetkisi (route'ta `timesheetEditorMiddleware`, Birim Yöneticisi 403) → dönem var mı → kilit (sorumlu 423, admin geçer) → günler dönem içinde ve gelecekte değil mi
→ çalışan kilidi + kapsam → haftalık sınır (yalnız artan ihlal) → diff ile upsert/sil → denetim kaydı.
Yeni bir kural eklerken bu sıraya yerleştir ve hata mesajını somut yaz.
