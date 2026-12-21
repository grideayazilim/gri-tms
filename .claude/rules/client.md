---
paths:
  - "apps/management/client/src/**"
---

# İstemci kuralları

## Yapı
- `api/*Service.ts` HTTP çağrıları; yanıt tipleri `@timesheet/shared`'dan (`*Response`).
  Yerel kopya tip tanımlama.
- `hooks/data/use*.ts` veri durumu; sayfalar hook'u kullanır, API'yi doğrudan çağırmaz.
- `components/<Ad>/<Ad>.tsx` + `.scss` + `.test.tsx` yan yana. Sayfalar `pages/<Ad>Page/`.
- Sabit kullanıcı mesajları `constants/` altında; test aynı metni bekler.
- Sunucuyla aynı olması gereken kural (kilit, haftalık sınır) `@timesheet/shared` rules
  fonksiyonundan gelir; istemcide yeniden yazılmaz.

## Bilinen tuzaklar
- `PageShell`'e `isLoading` verilirse yükleme sırasında tüm içerik kaldırılır. İçinde arama
  kutusu/form olan sayfada verme: odak ve yazılan harfler kaybolur. Yükleme tabloda gösterilir
  (`DynamicTable loading`).
- Tarayıcılar `disabled` butona fare olayı iletmez; kilitli hücrede neden `title` ile gösterilir.
- Hücre/satır sayısı fazla olan bileşenlerde handler'lar `useRef` + `useCallback` ile sabit
  tutulur (bkz. `TimesheetPage`); her fetch'te tüm hücreler yeniden render olmamalı.
- Admin'e özel görünüm farkları (ör. kilitli dönem: saydam kırmızı hücre + uyarı bandı)
  `isAdmin` ile; sorumlu kullanıcı admin'e özel uyarıları görmez.

## Test
- Vitest + Testing Library; API sahtesi MSW (`client/tests/mocks/handlers.ts`).
  API yanıt şekli değişirse varsayılan handler'ı ve ilgili test mock'larını da güncelle.
- Yeni testte `as any` yerine tipli yardımcı (`as unknown as ReturnType<typeof hook>`) kullan.
- Davranış değişikliğinde gerçek tarayıcı kontrolü gerekiyorsa geçici bir Playwright testi
  yazıp çalıştır, sonra sil.
