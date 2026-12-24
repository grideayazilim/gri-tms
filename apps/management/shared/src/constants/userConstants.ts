/* ============================================
   KULLANICI SABİTLERİ
   Roller ve durum tanımlamaları
   ============================================ */

export const USER_ROLE = Object.freeze({
    ADMIN: 'ADMIN',
    RESPONSIBLE: 'RESPONSIBLE',
    // Birim puantajını görür, kayıt girişi yapmaz. Yetkiler rules/roleRules.ts'de.
    OFFICIAL: 'OFFICIAL',
} as const);

export type UserRole = typeof USER_ROLE[keyof typeof USER_ROLE];

// satisfies ile tip güvenliği: Object.values() string[] döndürür, as cast gerekmez.
// Tuple elle tanımlandı; satisfies ile UserRole[] uyumluluğu derleme zamanında doğrulanır.
export const USER_ROLE_LIST = ['ADMIN', 'RESPONSIBLE', 'OFFICIAL'] as const satisfies readonly UserRole[];

/* Kullanıcıya görünen rol adları tek yerde: kayıt formu, kullanıcı listesi,
   filtreler, denetim kaydı ve doğrulama mesajları buradan okur. Kurumsal
   ortamda personelin duyacağı adlar olduğu için resmi tutulur. */
export const USER_ROLE_LABELS: Readonly<Record<UserRole, string>> = Object.freeze({
    ADMIN: 'Admin',
    RESPONSIBLE: 'Birim Sorumlusu',
    OFFICIAL: 'Birim Yöneticisi',
});

// Kullanıcı Durumları

export const USER_STATUS = Object.freeze({
    ACTIVE: 'ACTIVE',
    EXPIRED: 'EXPIRED',
    PENDING: 'PENDING',
} as const);

export type UserStatus = typeof USER_STATUS[keyof typeof USER_STATUS];

// Aynı pattern: satisfies ile tip güvenliği.
export const USER_STATUS_LIST = ['ACTIVE', 'EXPIRED', 'PENDING'] as const satisfies readonly UserStatus[];
