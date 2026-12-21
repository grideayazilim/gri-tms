---
paths:
  - "apps/management/server/database/**"
---

# Veritabanı kuralları

- Şema `database/schema.ts` (Drizzle). Migration `npm run db:generate` ile üretilir,
  `database/migrations/` altına düşer. Uygulanmış bir migration dosyasını **asla düzenleme**.
- Şema değişikliği kullanıcı onayı olmadan yapılmaz (kök CLAUDE.md, kural 3). Önce şemasız çözüm ara.
- Onaylanmışsa: yalnızca ekleme yönlü (yeni nullable kolon, yeni tablo, yeni indeks).
  Kolon silme/yeniden adlandırma, tip daraltma, veri dönüştürme yok; eski kod yeni şemayla
  çalışmaya devam etmeli. Migration prod'da konteyner açılışında otomatik uygulanır
  (`docker-entrypoint.sh` → `docker-setup.js`), geri dönüşü yoktur.
- `audit_logs.action` `varchar`'dır: yeni işlem türü migration gerektirmez.
- `TRUNCATE`/`DELETE` içeren seeder'lar yalnızca yerel/test veritabanı içindir.
  `seeder-demo.ts` dönem kilidini `periodWindow` ile hesaplar; kural değişirse onu da güncelle.
- Uygulama kullanıcısı (`app_user`) ile migration kullanıcısı (`migration_user`) ayrıdır;
  yeni tabloda izinler `docker-setup.ts`, `migrator.ts` ve `docker/postgres/01-init.sh`'de birlikte güncellenir.
