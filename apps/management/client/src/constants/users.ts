import { USER_ROLE, USER_ROLE_LABELS, USER_STATUS } from '@timesheet/shared';
import type { UserRole, UserStatus } from '@timesheet/shared';

/** Rol görsel konfigürasyonu — pill renkleri ve etiketleri.
 *  Etiketler ortak paketten gelir; burada yalnızca görünüm durur.
 *  description: admin rol seçerken rolün ne yaptığını görsün diye (yalnızca yönetim ekranı). */
export const USER_ROLES = {
    [USER_ROLE.ADMIN]: { 
        code: USER_ROLE.ADMIN, 
        label: USER_ROLE_LABELS.ADMIN, 
        bg: 'rgba(139,92,246,0.12)', 
        color: '#7c3aed',
        description: null,
    },
    [USER_ROLE.RESPONSIBLE]: { 
        code: USER_ROLE.RESPONSIBLE, 
        label: USER_ROLE_LABELS.RESPONSIBLE, 
        bg: 'rgba(59,130,246,0.12)', 
        color: '#2563eb',
        description: null,
    },
    [USER_ROLE.OFFICIAL]: {
        code: USER_ROLE.OFFICIAL,
        label: USER_ROLE_LABELS.OFFICIAL,
        bg: 'rgba(20,184,166,0.12)',
        color: '#0d9488',
        description: 'Birim puantajını görüntüler, kayıt girişi yapmaz.',
    },
} as const;

/** Durum görsel konfigürasyonu — pill renkleri ve etiketleri */
export const USER_STATUS_CONFIG = {
    [USER_STATUS.ACTIVE]: { 
        code: USER_STATUS.ACTIVE, 
        label: 'Aktif', 
        bg: 'rgba(34,197,94,0.12)', 
        color: '#16a34a' 
    },
    [USER_STATUS.EXPIRED]: { 
        code: USER_STATUS.EXPIRED, 
        label: 'Süresi Dolmuş', 
        bg: 'rgba(239,68,68,0.12)', 
        color: '#dc2626' 
    },
    [USER_STATUS.PENDING]: { 
        code: USER_STATUS.PENDING, 
        label: 'Onay Bekliyor', 
        bg: 'rgba(245,158,11,0.12)', 
        color: '#d97706' 
    },
} as const;

/** Yardımcı listeler */
export const USER_ROLE_LIST = Object.values(USER_ROLES);
export const USER_STATUS_LIST = Object.values(USER_STATUS_CONFIG);

/** Rol kodundan doğru konfigürasyonu döndürür */
export const getRoleConfig = (role: UserRole | string | null | undefined) =>
    (role && role in USER_ROLES) ? USER_ROLES[role as UserRole] : { 
        code: role ?? 'unknown', 
        label: role ?? '-', 
        bg: 'rgba(107,114,128,0.12)', 
        color: '#4b5563',
        description: null,
    };

/** Durum koduna göre görsel konfigürasyonu döndürür */
export const getUserStatusConfig = (status: UserStatus | string | null | undefined, expiryDate?: string | null) => {
    // Statü EXPIRED değilse ama tarih geçmişse, dinamik olarak EXPIRED konfigürasyonu döndür
    if (status !== USER_STATUS.EXPIRED && expiryDate && new Date(expiryDate) < new Date()) {
        return USER_STATUS_CONFIG[USER_STATUS.EXPIRED];
    }
    
    return (status && status in USER_STATUS_CONFIG) ? USER_STATUS_CONFIG[status as UserStatus] : { 
        code: status ?? 'unknown', 
        label: status ?? '-', 
        bg: 'rgba(107,114,128,0.12)', 
        color: '#4b5563' 
    };
};
