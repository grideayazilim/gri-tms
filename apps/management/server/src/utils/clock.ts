/* ========================================================================
   SAAT (CLOCK)
   Uygulamanın "bugün"ü tek yerden okunur. Dönem kilitleri, gelecek gün
   kuralı ve gece bakımı aynı günü görmelidir.

   Gün, process'in TZ ayarından bağımsız olarak uygulamanın saat dilimine
   göre hesaplanır: konteynerde TZ unutulsa bile gece yarısı İstanbul'a
   göre döner.

   `clock` bir nesne olarak dışa açılır; testler tarihi
   `vi.spyOn(clock, 'todayISO')` ile sabitleyebilir.
   ======================================================================== */

export const APP_TIMEZONE = 'Europe/Istanbul';

// en-CA biçimi doğrudan 'YYYY-MM-DD' üretir
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const clock = {
  /** Uygulama saat dilimine göre bugünün tarihi ('YYYY-MM-DD'). */
  todayISO(): string {
    return dayFormatter.format(new Date());
  },
};
