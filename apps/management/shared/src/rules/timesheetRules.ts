/* ============================================
   PUANTAJ KURALLARI (TIMESHEET RULES)
   Bir günün düzenlenip düzenlenemeyeceği ve haftalık
   çalışma sınırı burada tanımlanır. Sunucu kaydı kabul
   ederken, istemci anlık uyarı gösterirken aynı
   fonksiyonları çalıştırır; iki taraf asla farklı
   sonuca varamaz.

   Tüm tarihler 'YYYY-MM-DD' metni olarak alınır ve UTC
   üzerinden hesaplanır. Sonuç sunucunun ya da tarayıcının
   saat diliminden bağımsızdır. Girdilerin biçimi şemada
   (timesheetDaySchema) doğrulanmış kabul edilir.
   ============================================ */

import { PAID_CODES } from '../constants/markers';
import type { MarkerCode } from '../constants/markers';
import { TURKISH_MONTHS } from '../constants/dateConstants';
import type { UserRole } from '../constants/userConstants';
import { canEditTimesheet, isAdminRole } from './roleRules';

const DAY_MS = 24 * 60 * 60 * 1000;

// ─── Tarih aritmetiği ────────────────────────────────────────────────────────

function toUtcMs(day: string): number {
    const [y, m, d] = day.split('-').map(Number);
    return Date.UTC(y ?? NaN, (m ?? NaN) - 1, d ?? NaN);
}

function fromUtcMs(ms: number): string {
    const dt = new Date(ms);
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

/** Güne n gün ekler (n negatif olabilir). */
export function addDays(day: string, n: number): string {
    return fromUtcMs(toUtcMs(day) + n * DAY_MS);
}

/**
 * Günün içinde bulunduğu haftanın Pazartesi'si (ISO 8601).
 * Hafta ay ve yıl sınırını aşabilir: 2027-01-01 → 2026-12-28.
 */
export function getWeekStart(day: string): string {
    const ms = toUtcMs(day);
    const offsetFromMonday = (new Date(ms).getUTCDay() + 6) % 7;
    return fromUtcMs(ms - offsetFromMonday * DAY_MS);
}

/** Günün içinde bulunduğu haftanın Pazar'ı (ISO 8601). */
export function getWeekEnd(day: string): string {
    return addDays(getWeekStart(day), 6);
}

// ─── Gün düzenlenebilirliği ──────────────────────────────────────────────────

export const DAY_LOCK_REASON = Object.freeze({
    // Henüz yaşanmamış bir gün — rolden bağımsız veri geçerlilik kuralı
    FUTURE_DAY: 'FUTURE_DAY',
    // Dönem kilitli — erişim kuralı, admin aşabilir
    PERIOD_LOCKED: 'PERIOD_LOCKED',
    // Rol yalnızca görüntüleme yetkisine sahip (Birim Yöneticisi) — hiçbir gün açılmaz
    READ_ONLY_ROLE: 'READ_ONLY_ROLE',
} as const);

export type DayLockReason = typeof DAY_LOCK_REASON[keyof typeof DAY_LOCK_REASON];

export interface DayEditability {
    editable: boolean;
    reason: DayLockReason | null;
    /** Kilitli dönemde admin olarak düzenleniyor — kullanıcıya gösterilmeli ve denetim kaydına işlenmeli. */
    isAdminOverride: boolean;
}

/**
 * Bir günün düzenlenip düzenlenemeyeceğini belirler.
 *
 * Üç tür kural ayrı tutulur:
 *  - Görüntüleme rolü (Birim Yöneticisi) hiçbir günü düzenleyemez. Gün ya da
 *    kilitten önce bakılır: bu rol için başka neden göstermek yanıltıcı olur.
 *  - Gelecek gün bir veri geçerlilik kuralıdır: henüz yaşanmamış bir günde
 *    kimse çalışmış olamaz. Admin dahil herkes için kapalıdır.
 *  - Dönem kilidi bir erişim kuralıdır: kilidi açıp kapatabilen admin, dönemi
 *    herkese açmadan doğrudan yazabilir.
 */
export function getDayEditability(params: {
    day: string;
    today: string;
    isPeriodLocked: boolean;
    role: UserRole;
}): DayEditability {
    const { day, today, isPeriodLocked, role } = params;

    if (!canEditTimesheet(role)) {
        return { editable: false, reason: DAY_LOCK_REASON.READ_ONLY_ROLE, isAdminOverride: false };
    }
    // 'YYYY-MM-DD' metinleri sözlük sırasıyla kronolojik sıralanır
    if (day > today) {
        return { editable: false, reason: DAY_LOCK_REASON.FUTURE_DAY, isAdminOverride: false };
    }
    if (isPeriodLocked) {
        return isAdminRole(role)
            ? { editable: true, reason: DAY_LOCK_REASON.PERIOD_LOCKED, isAdminOverride: true }
            : { editable: false, reason: DAY_LOCK_REASON.PERIOD_LOCKED, isAdminOverride: false };
    }
    return { editable: true, reason: null, isAdminOverride: false };
}

// ─── Haftalık çalışma sınırı ─────────────────────────────────────────────────

export interface DayMark {
    day: string;
    markerCode: MarkerCode;
}

/** Ücretli günleri haftalara göre gruplar: hafta başı (Pazartesi) → o haftanın ücretli günleri (sıralı). */
export function groupPaidDaysByWeek(entries: Iterable<DayMark>): Map<string, string[]> {
    const byWeek = new Map<string, string[]>();
    for (const { day, markerCode } of entries) {
        if (!PAID_CODES.has(markerCode)) continue;
        const weekStart = getWeekStart(day);
        const days = byWeek.get(weekStart);
        if (days) days.push(day);
        else byWeek.set(weekStart, [day]);
    }
    for (const days of byWeek.values()) days.sort();
    return byWeek;
}

export interface WeeklyLimitIncrease {
    weekStart: string;
    weekEnd: string;
    beforeDays: string[];
    afterDays: string[];
}

/**
 * Bir değişikliğin hangi haftalarda sınırı aşırdığını bulur.
 *
 * Yalnızca değişiklikten sonra sınırı aşan VE ücretli gün sayısı artan haftalar
 * döner. Gün silmek ya da azaltmak her zaman serbesttir; daha önce sınırı aşmış
 * (eski veya sınır düşürülmüş) bir hafta, o çalışanın başka kayıtlarını
 * engellemez. PostgreSQL'in `ADD CONSTRAINT ... NOT VALID` yaklaşımının
 * karşılığıdır: kural yeni yazımlarda zorlanır, eski veri ayrıca temizlenir.
 */
export function findWeeklyLimitIncreases(params: {
    before: Iterable<DayMark>;
    after: Iterable<DayMark>;
    maxWeeklyDays: number;
}): WeeklyLimitIncrease[] {
    const beforeByWeek = groupPaidDaysByWeek(params.before);
    const afterByWeek = groupPaidDaysByWeek(params.after);

    const increases: WeeklyLimitIncrease[] = [];
    for (const [weekStart, afterDays] of afterByWeek) {
        const beforeDays = beforeByWeek.get(weekStart) ?? [];
        if (afterDays.length > params.maxWeeklyDays && afterDays.length > beforeDays.length) {
            increases.push({ weekStart, weekEnd: addDays(weekStart, 6), beforeDays, afterDays });
        }
    }
    return increases.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

// ─── Metin biçimleri ─────────────────────────────────────────────────────────

function dayAndMonth(day: string): { dayNum: number; monthName: string } {
    const [, m, d] = day.split('-').map(Number);
    return { dayNum: d ?? 0, monthName: TURKISH_MONTHS[(m ?? 1) - 1] ?? '' };
}

/** "28 Aralık – 3 Ocak" veya aynı ay içinde "7 – 13 Aralık". */
export function formatWeekRangeLabel(weekStart: string): string {
    const start = dayAndMonth(weekStart);
    const end = dayAndMonth(addDays(weekStart, 6));
    return start.monthName === end.monthName
        ? `${start.dayNum} – ${end.dayNum} ${end.monthName}`
        : `${start.dayNum} ${start.monthName} – ${end.dayNum} ${end.monthName}`;
}

/**
 * Haftanın değdiği her ay için gün sayısı: "Aralık: 3, Ocak: 1".
 * Haftanın değdiği ama günü olmayan ay da (0) yazılır; ay geçişinde kullanıcı
 * sayının iki döneme nasıl dağıldığını görür.
 */
export function describeWeekUsage(weekStart: string, paidDays: readonly string[]): string {
    const counts = new Map<string, number>();
    for (let i = 0; i < 7; i++) {
        const monthKey = addDays(weekStart, i).slice(0, 7);
        if (!counts.has(monthKey)) counts.set(monthKey, 0);
    }
    for (const day of paidDays) {
        const monthKey = day.slice(0, 7);
        counts.set(monthKey, (counts.get(monthKey) ?? 0) + 1);
    }
    return [...counts.entries()]
        .map(([monthKey, count]) => `${dayAndMonth(`${monthKey}-01`).monthName}: ${count}`)
        .join(', ');
}
