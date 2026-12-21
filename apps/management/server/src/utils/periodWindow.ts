/* ========================================================================
   DÖNEM GİRİŞ PENCERESİ
   Bir dönem başlangıç gününde açılır, bitişinden sonraki PERIOD_ENTRY_GRACE_DAYS
   gün boyunca açık kalır ve ertesi gün 00:00'da kilitlenir.

   Örnek (3 gün): Aralık dönemi 1 Aralık – 3 Ocak arası açıktır,
   4 Ocak 00:00'da kilitlenir.

   Bu kural eskiden üç yerde ayrı ayrı yazılıydı ve birbirini tutmuyordu
   (gece bakımı bitiş+5. gün kilitliyor, dönem oluşturma o günü açık
   sayıyordu). Gece bakımı, dönem oluşturma ve demo seeder artık buradan okur.
   ======================================================================== */
import { sql, type SQL } from 'drizzle-orm';
import { periods } from '../../database/schema.js';

/** Dönem bittikten sonra girişin açık kaldığı gün sayısı. */
export const PERIOD_ENTRY_GRACE_DAYS = 3;

/** Dönemin bugün veri girişine açık olup olmadığı. Tarihler 'YYYY-MM-DD'. */
export function isPeriodOpenForEntry(
  period: { startDate: string; endDate: string },
  today: string,
): boolean {
  if (today < period.startDate) return false;
  return daysBetween(period.endDate, today) <= PERIOD_ENTRY_GRACE_DAYS;
}

/** b − a gün farkı. UTC üzerinden hesaplanır; yaz saati kayması etkilemez. */
function daysBetween(a: string, b: string): number {
  const toUtc = (d: string) => {
    const [y, m, day] = d.split('-').map(Number);
    return Date.UTC(y ?? NaN, (m ?? NaN) - 1, day ?? NaN);
  };
  return Math.round((toUtc(b) - toUtc(a)) / (24 * 60 * 60 * 1000));
}

/* Gece bakımının kullandığı SQL karşılıkları. PostgreSQL'de iki `date`
   çıkarıldığında gün sayısı (integer) döner. */

/** Dönem penceresi geçmiş: bugün > bitiş + ek süre. */
export function periodWindowPassedSql(today: string): SQL {
  return sql`(${today}::date - ${periods.endDate}) > ${PERIOD_ENTRY_GRACE_DAYS}`;
}

/** Dönem penceresi içinde: başlangıç ≤ bugün ≤ bitiş + ek süre. */
export function periodWindowOpenSql(today: string): SQL {
  return sql`${today}::date >= ${periods.startDate} AND (${today}::date - ${periods.endDate}) <= ${PERIOD_ENTRY_GRACE_DAYS}`;
}
