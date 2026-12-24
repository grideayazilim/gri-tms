/**
 * E2E Test Verileri
 * Testlerde kullanılan sabit kullanıcı bilgileri ve demo veriler.
 * Veritabanı seed script'leriyle uyumlu olmalıdır.
 */

/**
 * Admin kullanıcı bilgileri (seeder.ts ile oluşturulur).
 * Gerçek kurulumda ilk girişte şifre değişimi zorunlu; demo seed'i bu bayrağı
 * temizler, zorunlu akış firstLoginUser() kullanıcılarıyla test edilir.
 */
export const ADMIN_USER = {
  username: 'admin',
  password: '1234',
} as const;

/**
 * Zorunlu ilk şifre değişimi akışını test etmek için özel kullanıcı.
 * seeder-demo.ts her tarayıcı projesi için `ilk_giris_<proje>` kullanıcısını
 * `must_change_password = true` ile oluşturur; paralel projeler aynı kullanıcıyı tüketmez.
 * Şifre = kullanıcı adı
 */
export function firstLoginUser(projectName: string) {
  const username = `ilk_giris_${projectName}`;
  return { username, password: username, newPassword: 'Guclu-Sifre-2026' } as const;
}

/** Kayıt testlerinde kullanılan şifre — şifre politikasına uyar (en az 10 karakter, yalnız rakam değil) */
export const SIGNUP_PASSWORD = 'Kayit-Sifre-2026';

/**
 * Kullanıcı düzenleme testinde tarayıcı projesi başına düzenlenen birim sorumlusu
 * (seeder-demo.ts ile oluşturulur). Paralel projeler aynı kaydı değiştirmez.
 */
const EDITABLE_USERNAMES = {
  chromium: 'guney_kutuphane',
  firefox: 'bati_kutuphane',
  webkit: 'dogu_kutuphane',
} as const;

export function editableUser(projectName: string): string {
  const username = EDITABLE_USERNAMES[projectName as keyof typeof EDITABLE_USERNAMES];
  if (!username) throw new Error(`Düzenlenecek kullanıcı tanımlı değil: ${projectName}`);
  return username;
}

/**
 * Birim Sorumlusu bilgileri (seeder-demo.ts ile oluşturulur)
 * Şifre = kullanıcı adı
 */
export const RESPONSIBLE_USER = {
  username: 'kuzey_ik',
  password: 'kuzey_ik',
} as const;

/**
 * Birim Yöneticisi (OFFICIAL) — Birim Sorumlusuyla aynı birimi yalnızca görüntüler
 * (seeder-demo.ts ile `<sorumlu>_yonetici` adıyla oluşturulur). Şifre = kullanıcı adı
 */
export const OFFICIAL_USER = {
  username: 'kuzey_ik_yonetici',
  password: 'kuzey_ik_yonetici',
} as const;

/** Test personeli bilgileri — yeni çalışan ekleme testlerinde kullanılır */
export const TEST_EMPLOYEE = {
  tcNo: '12345678901',
  firstName: 'Test',
  lastName: 'Çalışan',
  ibanNo: 'TR000000000000000000000001',
  phoneNo: '05551234567',
  startDate: '2025-01-15',
} as const;

/** Yerleşke / birim test verileri */
export const TEST_LOCATION = {
  name: 'E2E Test Yerleşkesi',
  programNo: 'PRG-E2E',
} as const;

export const TEST_UNIT = {
  name: 'E2E Test Birimi',
} as const;

/** Uygulama URL'leri */
export const URLS = {
  auth: '/auth',
  home: '/',
  employees: '/employees',
  users: '/users',
  locations: '/locations',
  settings: '/settings',
  auditLogs: '/audit-logs',
} as const;
