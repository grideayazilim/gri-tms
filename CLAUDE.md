# griTMS — Ajan Çalışma Kılavuzu

İŞKUR Gençlik Programı puantaj sistemi. **Canlıda çalışıyor**; her değişiklik
gerçek kişilerin bordrosunu etkiler. Kullanıcıyla Türkçe, sade konuş; teknik
ayrıntıyı gerektiği kadar ver.

## Kesin kurallar (istisnasız)

1. **Commit ve push yok.** `git commit`, `push`, `merge`, `rebase`, `tag`, `stash`,
   `reset --hard`, `clean`, `checkout -- .` çalıştırma. Değişiklik çalışma ağacında
   kalır; kişi inceler, emin olunca kendisi commit atar. İstenirse commit mesajı öner
   (geçmişteki gibi İngilizce, emir kipinde kısa başlık + gerekirse madde listesi).
2. **Mevcut veri asla silinmez veya bozulmaz.** Veriyi değiştiren ya da silen her iş
   kullanıcı açıkça istemeden yapılmaz; yapılacaksa `.claude/rules/scripts.md` kalıbıyla.
3. **Şema değişikliği / migration ancak gerekçe + onayla.** Önce şema değiştirmeden
   çözülebiliyor mu bak. Gerekirse yalnızca ekleme yönlü, eski kodla da çalışan değişiklik.
4. **Canlıyı bozma.** Eski veriyle uyumlu ol: yeni bir kural eski kayıtları kilitlememeli
   (ör. haftalık sınır yalnızca ihlali *artıran* değişikliği reddeder).
5. **Prod'a dokunma.** Sunucuya, `.env.prod`'a, prod konteynerlerine erişme. Sunucuda
   yapılacakları kullanıcıya sırayla, kopyalanabilir komutlar olarak ver.
6. **Kişisel veri (KVKK).** TC, IBAN, telefon loglara ve denetim kaydına yazılmaz
   (`maskTcNo`); dış servise gönderilmez. TC içeren Excel çıktıları `/tmp`'ye yazılır,
   kullanıcıya iş bitince silmesi söylenir.
7. **Yama yok.** Sorunu kökünden çöz ve dokunduğun her yeri güncelle: tipler, şemalar,
   testler, MSW mock'ları, E2E mock'ları, seed'ler, yorumlar, README. Aynı iş kuralını
   iki yerde ayrı ayrı yazma.

## Çalışma yöntemi

Sıra: **keşfet → netleştir → seçenek ve plan → onay → uygula → doğrula → teslim et.**
Onaydan önce kod yazılmaz; commit her zaman kullanıcıdadır.

1. **Keşfet (kod yazmadan).** İlgili kodu, testleri ve git geçmişini oku; mevcut kalıbı
   bul. Hata bildirildiyse önce kendin yeniden üret. Kullanıcının gözlemini varsayımla
   çürütme ("her sayfada oluyor" dediyse her sayfada gerçekçi biçimde dene).
2. **Netleştir.** İş kuralında belirsizlik varsa tahmin etme, sor. Soruyu sade ve
   seçenekli sor: her seçenekte ne olur, mevcut veriye ne olur.
3. **Seçenek ve plan.** Çözümü "günü kurtaran" değil kalıcı, yerleşik yönteme dayandır;
   emin değilsen araştır ve kaynağını ver. 2–3 seçeneği artı/eksiyle ve önerinle sun.
   Plan: ne değişecek, neden, hangi dosyalar, mevcut veriye etkisi, riskler, nasıl
   doğrulanacak, sunucuda yapılacaklar.
4. **Onay.** Kararı kullanıcı verir; "başla" demeden uygulamaya geçme. Karar sonradan
   değişirse planı güncelle, etkisini söyle, yeniden onay al.
5. **Uygula.** Mevcut üsluba uy (aşağıda ve `.claude/rules/`). Hata düzeltmede önce hatayı
   yakalayan, başarısız olan testi yaz, sonra düzelt. Yeni kurala kabul/ret/sınır/eski veri
   testleri ekle. Dokunulan her katmanı birlikte güncelle (kural 7). Yeni bağımlılık
   ekleme; gerçekten gerekiyorsa sor (package-lock ve Docker `npm ci` etkilenir).
6. **Doğrula.** "Tamamlanma kontrolü"ndeki her adımı çalıştır. Veriye dokunan işte gerçek
   biçimli veriyle (demo seed) önce/sonra karşılaştırması yap. "Çalışıyor" demek için
   komut çıktısı göster; tahmin yürütme.
7. **Teslim et.** Rapor: ne değişti; nasıl doğrulandı (sayılarla); geçmeyen ya da
   çalıştırılamayan test; önceden var olan sorunlar; kullanıcının bilmesi gerekenler
   (yayın zamanlaması, eskiyen video rehberler); sunucuda yapılacaklar (sıralı,
   kopyalanabilir komutlar). İstenirse commit mesajı öner; commit'i kullanıcı atar.

Küçük, tek dosyalık, iş kuralına dokunmayan düzeltmede 2–4 atlanır:
keşfet → uygula → doğrula → teslim et.

## Proje haritası

```
apps/management/shared   @timesheet/shared — tipler, zod şemaları, sabitler, ortak iş kuralları (rules/)
apps/management/server   Express 5 + Drizzle + PostgreSQL 17 (controllers → repositories, database/)
apps/management/client   React 19 + Vite (pages, components, hooks/data, api)
apps/bot                 İŞKUR otomasyon botu (Playwright, ayrı JS uygulaması) — istenmedikçe dokunma
e2e/                     Playwright testleri (chromium, firefox, webkit)
docker/, nginx/          Prod/test konteynerleri, yedekleme script'leri, TLS (CERT.md)
```

Sunucu `@timesheet/shared`'ı derlenmiş `dist`'ten okur: shared'da değişiklik
yaptıysan sunucuyu typecheck/test etmeden önce `npm run build:shared` çalıştır.

## İş kuralları (sözlük)

- **İşaretler:** `X` Geldi (tek ücretli işaret, `PAID_CODES`), `İ` İzinli, `R` Raporlu,
  `RT` Resmi Tatil, `DT` Devlet Tatili. `İ` Türkçe büyük İ'dir.
- **Roller:** `ADMIN` her şeyi görür; `RESPONSIBLE` (Birim Sorumlusu) yalnızca kendi birimini;
  `OFFICIAL` (Birim Yöneticisi) kendi birimini yalnızca görür, puantaja yazamaz. Rol yetkileri
  `shared/src/rules/roleRules.ts`'de, ekran adları `USER_ROLE_LABELS`'ta; yeni kontrolde
  `role === ...` yerine bunları kullan. Ekranda kurumsal adlar kullanılır ("izleyici" gibi değil).
- **Dönem** = bir ay. Ay bittikten sonra **3 gün** açık kalır, 4. gün 00:00'da gece
  bakımı kilitler (`server/src/utils/periodWindow.ts`, `cronJobs.ts`). Sunucu açılışında
  da kilitler yeniden hesaplanır.
- **Bugünden sonraki günler** herkese kapalı, admin dahil.
- **Admin kilitli döneme** dönemi açmadan yazabilir; ayrı denetim kaydı düşer.
- **Haftalık gün sınırı** (`settings.maxWeeklyDays`) Pazartesi–Pazar haftasıyla,
  dönemlerden bağımsız sayılır.
- **"Bugün"** her zaman `clock.todayISO()` (Europe/Istanbul). `new Date()` ile gün hesaplama.
- Aynı kural hem istemcide hem sunucuda gerekiyorsa `shared/src/rules/` altında tek
  saf fonksiyon olarak yazılır; ikisi de onu kullanır. Sunucu her zaman yeniden doğrular.

## Kod üslubu

- Yorumlar Türkçe ve **nedeni** anlatır. Her dosya `/* ==== BAŞLIK ==== */` bloğuyla başlar.
- TypeScript strict (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`).
  Yeni kodda `any` ve `!` (non-null assertion) kullanma.
- Kullanıcıya görünen her metin Türkçe. Mesajlar somut olmalı: tarih `gg.aa.yyyy`,
  hangi çalışan, hangi hafta, sınır kaç.
- Sunucu logları Winston `logger` ile; `console.log` yok.

## Komutlar (repo kökünden)

```bash
npm run build:shared          # shared değiştiyse önce bu
npm run typecheck             # shared + server + client
npm run lint
npm run test:server:unit      # shared testleri de burada koşar
npm run test:client
```

Entegrasyon testleri gerçek PostgreSQL ister (test DB `localhost:5434`):

```bash
docker compose -f docker-compose.test.yml up -d postgres
cd apps/management/server && set -a && . ./.env.test && set +a && export DB_HOST=localhost DB_PORT=5434
npx vitest run --config vitest.integration.config.ts
```

İlk kurulumda migration için aynı ortamda `MIGRATION_DATABASE_URL` içindeki
`@postgres:5432` → `@localhost:5434` yapılıp `npx tsx database/migrator.ts` çalıştırılır.
E2E için ek olarak `NODE_ENV=development FRONTEND_URL=http://localhost:5173` verilip
kökte `npm run db:seed && npm run db:seed:demo` ardından
`npx playwright test --config=e2e/playwright.config.ts` çalıştırılır.
Başlattığın test konteynerini iş bitince durdur (`docker compose -f docker-compose.test.yml stop postgres`).

## Tamamlanma kontrolü

- Dokunulan katmana göre: typecheck, lint, birim testleri; sunucu/DB değiştiyse
  entegrasyon testleri; kullanıcı akışı değiştiyse ilgili E2E.
- Repoda **önceden var olan** typecheck/lint hataları var. Yeni hata ekleme; sayıyı
  HEAD ile karşılaştır (geçici `git worktree add --detach <scratch> HEAD` ile) ve
  rapora "önceden vardı" diye yaz. İlgisiz eski hataları kendiliğinden düzeltme.
- Hata düzeltmesine onu yakalayan bir regresyon testi ekle.
- Geçici test/inceleme dosyalarını sil; `git status` ile beklenmeyen dosya kalmadığını gör.
- Sonunda commit **atılmadığını** belirt.

## Dokümantasyon

- README eklemeleri olabildiğince sade. Tek seferlik geçiş/bakım komutları README'ye girmez;
  kullanıcıya sohbette verilir.
- Davranış değiştiyse `client/public/video-guides` rehberlerinin eskidiğini kullanıcıya hatırlat.

## Canlı ortam (bağlam)

- Sunucu: `/opt/gri-tms`.
- Yayın: `git pull` → `docker compose -f docker-compose.prod.yml up -d --build server client`.
  Önce `./docker/backup/backup.sh`. Konteynerler: `gritms-prod-server`, `gritms-prod-postgres`.
- Prod imajında yalnızca `dist` var: tek seferlik komutlar
  `docker exec gritms-prod-server node dist/src/scripts/<komut>.js` ile çalışır,
  çıktı `docker cp` ile alınır.
- Kilit/zaman mantığı değişiyorsa yayın gününün ayın 1–5'ine denk gelme etkisini kullanıcıya söyle.
