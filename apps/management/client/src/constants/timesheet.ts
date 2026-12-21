/* ========================================================================
   PUANTAJ EKRANI METİNLERİ
   Kural ortak paketteki getDayEditability'den gelir; burada yalnızca
   kullanıcıya gösterilen karşılıkları durur. Uyarı (toast) ve hücre
   ipucu (tooltip) aynı metni kullanır.
   ======================================================================== */
import { DAY_LOCK_REASON, type DayLockReason } from '@timesheet/shared';

/** Düzenlenemeyen günün nedeni. */
export const DAY_LOCK_MESSAGES: Record<DayLockReason, string> = {
  [DAY_LOCK_REASON.FUTURE_DAY]: 'Gelecek tarihlere giriş yapılamaz.',
  [DAY_LOCK_REASON.PERIOD_LOCKED]: 'Bu dönem kilitlenmiş, değişiklik yapılamaz.',
};

/** Admin kilitli dönemdeki hücrenin üzerine geldiğinde. */
export const ADMIN_OVERRIDE_CELL_MESSAGE = 'Dönem kilitli — yönetici olarak düzenleyebilirsiniz.';

/** Admin kilitli bir dönemi açtığında tablonun üstündeki bant. */
export const ADMIN_OVERRIDE_BANNER_MESSAGE = 'Bu dönem kilitli — yönetici olarak düzenliyorsunuz.';
