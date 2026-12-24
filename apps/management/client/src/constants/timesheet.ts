/* ========================================================================
   PUANTAJ EKRANI METİNLERİ
   Kural ortak paketteki getDayEditability'den gelir; burada yalnızca
   kullanıcıya gösterilen karşılıkları durur. Uyarı (toast) ve hücre
   ipucu (tooltip) aynı metni kullanır.
   ======================================================================== */
import { DAY_LOCK_REASON, type DayLockReason } from '@timesheet/shared';

/** Görüntüleme rolü (Birim Yöneticisi) bir şekilde kayıt denerse gösterilen uyarı. Sunucunun 403 mesajıyla aynı metin.
 *  Ekranda kalıcı bir bant yoktur: rolün amacı zaten görüntülemek, hücreler sessizce tıklanmaz. */
export const READ_ONLY_ROLE_MESSAGE = 'Hesabınız puantaj görüntüleme yetkisine sahiptir; kayıt girişi yapılamaz.';

/** Düzenlenemeyen günün nedeni. */
export const DAY_LOCK_MESSAGES: Record<DayLockReason, string> = {
  [DAY_LOCK_REASON.FUTURE_DAY]: 'Gelecek tarihlere giriş yapılamaz.',
  [DAY_LOCK_REASON.PERIOD_LOCKED]: 'Bu dönem kilitlenmiş, değişiklik yapılamaz.',
  [DAY_LOCK_REASON.READ_ONLY_ROLE]: READ_ONLY_ROLE_MESSAGE,
};

/** Admin kilitli dönemdeki hücrenin üzerine geldiğinde. */
export const ADMIN_OVERRIDE_CELL_MESSAGE = 'Dönem kilitli — yönetici olarak düzenleyebilirsiniz.';

/** Admin kilitli bir dönemi açtığında tablonun üstündeki bant. */
export const ADMIN_OVERRIDE_BANNER_MESSAGE = 'Bu dönem kilitli — yönetici olarak düzenliyorsunuz.';
