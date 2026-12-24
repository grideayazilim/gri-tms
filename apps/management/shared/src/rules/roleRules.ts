/* ========================================================================
   ROL KURALLARI
   Hangi rolün neyi yapabildiği tek yerde durur. Sunucu yetki kontrolü ve
   istemci görünümü aynı fonksiyonları kullanır; yeni bir rol eklendiğinde
   dağınık `role === ...` karşılaştırmaları yerine yalnızca buradaki kümeler
   güncellenir.
   ======================================================================== */
import { USER_ROLE, type UserRole } from '../constants/userConstants';

/* Birim ve yerleşkeye bağlı roller. Yalnızca kendi birimlerinin verisini
   görürler; hesaplarında birim, yerleşke ve geçerlilik tarihi zorunludur. */
const UNIT_SCOPED_ROLES: ReadonlySet<UserRole> = new Set([
    USER_ROLE.RESPONSIBLE,
    USER_ROLE.OFFICIAL,
]);

/* Puantaja işaret girebilen roller. Birim Yöneticisi bilerek dışarıda:
   veriyi görür ama değiştiremez. */
const TIMESHEET_EDITOR_ROLES: ReadonlySet<UserRole> = new Set([
    USER_ROLE.ADMIN,
    USER_ROLE.RESPONSIBLE,
]);

export function isAdminRole(role: UserRole): boolean {
    return role === USER_ROLE.ADMIN;
}

export function isUnitScopedRole(role: UserRole): boolean {
    return UNIT_SCOPED_ROLES.has(role);
}

export function canEditTimesheet(role: UserRole): boolean {
    return TIMESHEET_EDITOR_ROLES.has(role);
}
