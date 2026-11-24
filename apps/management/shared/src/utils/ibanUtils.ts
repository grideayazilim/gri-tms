/* ============================================
   IBAN YARDIMCI FONKSİYONLARI
   Giriş formatından bağımsız normalize
   ============================================ */

/**
 * IBAN'ı sistemde saklanan biçime getirir: boşluksuz ve büyük harf.
 * Banka ve Excel'deki dörtlü gruplar ("TR33 0006 1005 ...") kabul edilir.
 * Çıktının geçerliliği (TR + 24 rakam) şemada ayrıca doğrulanır.
 */
export function normalizeIban(raw: string): string {
    return raw.replace(/\s+/g, '').toUpperCase();
}
