---
paths:
  - "apps/management/server/src/scripts/**"
  - "apps/management/server/src/utils/futureEntryPurge.ts"
---

# Tek seferlik bakım/geçiş komutları

Örnekler: `src/scripts/weeklyLimitReport.ts` (salt okunur rapor),
`src/scripts/purgeFutureEntries.ts` + `src/utils/futureEntryPurge.ts` (veri silen komut).

## Kalıp
- Komut dosyası incedir: argüman ayrıştırır, asıl işi `src/utils/` altındaki test edilebilir
  fonksiyona verir, sonucu `logger` ile yazar, `pool.end()` çağırır, hatada `process.exitCode = 1`.
- Bilinmeyen argümanı reddet. Çıktı `--out` ile değişebilir; varsayılan `/tmp/<türkçe-ad>.xlsx`
  (prod konteyneri `appuser` ile çalışır, yalnızca `/tmp` yazılabilir).
- Excel'i saf bir fonksiyon kurar (`src/utils/excel/*.ts`, exceljs): başlık satırı dondurulmuş,
  otomatik filtre, TC metin olarak, tarih `gg.aa.yyyy`, ayrıca "Bilgi" sayfası (ne zaman, hangi
  kurala göre, kaç kayıt, kişisel veri uyarısı). Kayıt yoksa bunu açıkça yazar.
- `package.json`'a yerel kullanım için `tsx` script'i eklenir. Prod'da
  `docker exec gritms-prod-server node dist/src/scripts/<ad>.js` kullanılır. README'ye yazılmaz.

## Veri okuyan komut
- Tüm sorgular `db.transaction(..., { accessMode: 'read only' })` içinde.

## Veri değiştiren/silen komut
- Varsayılan **önizlemedir**: hiçbir şey değiştirmez, etkilenecek kayıtların Excel'ini çıkarır.
  Değişiklik yalnızca `--apply` ile yapılır. Kullanıcıya önce önizlemeyi, sonra yedeği, sonra
  `--apply`'ı söyle.
- Tek transaction, `isolationLevel: 'repeatable read'`. Etkilenecek satırları önce kilitle.
- Korunması gereken veri için önce/sonra **parmak izi** al (sayı + satır başına md5 toplamı,
  NULL ile boş metni ayırarak). Fark varsa hata fırlat → her şey geri alınır.
- Kilitlenen, raporlanan ve değiştirilen satır kümeleri birebir aynı olmalı; değilse geri al.
- Excel'i transaction içinde geçici dosyaya yaz, commit başarılı olunca asıl adına taşı;
  hata olursa geçici dosyayı sil. Böylece "uygulandı" yazan dosya yalnızca kalıcı işlemden çıkar.
- Tek bir denetim kaydı (`SYSTEM_SCRIPT_ACTOR`, TC'siz özet + sayılar).

## Test
- Entegrasyon testi: gerçekçi karışık veri kur; önizlemede tüm tabloların aynı kaldığını,
  uygulamada yalnızca hedef satırların değiştiğini ve geri kalan her satırın alan alan aynı
  olduğunu karşılaştır. Her koruma kontrolünü `vi.spyOn` ile bozup geri alındığını doğrula.
- Bitirmeden önce derlenmiş komutu demo verili test DB'de gerçekten çalıştır ve önce/sonra
  tablo dökümlerini (`psql \copy`) karşılaştır. Dökümleri ve Excel'leri sonra sil.
