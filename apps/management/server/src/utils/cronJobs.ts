/* ========================================================================
   CRON JOBS (ZAMANLANMIŞ GÖREVLER)
   Sistem bakımı, süresi dolan kullanıcıların kapatılması ve dönem kilitleme
   ======================================================================== */
import cron from 'node-cron';
import { eq, ne, and, lt, sql } from 'drizzle-orm';

import { db } from '../config/database.js';
import { users, periods } from '../../database/schema.js';
import { formatPeriodLabel } from './dateUtils.js';
import { clock, APP_TIMEZONE } from './clock.js';
import { periodWindowOpenSql, periodWindowPassedSql } from './periodWindow.js';
import { createAuditLog, SYSTEM_CRON_ACTOR, truncateChanges } from './auditLogger.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, USER_STATUS, USER_ROLE } from '@timesheet/shared';
import * as userRepo from '../repositories/userRepo.js';
import { auditLogRepo } from '../repositories/auditLogRepo.js';
import logger from './logger.js';

/** Denetim kayıtlarının saklama süresi (ay). */
const AUDIT_LOG_RETENTION_MONTHS = 18;

export async function runNightlyMaintenance(): Promise<void> {
    logger.info('[CRON] Nightly maintenance başladı');

    const todayStr = clock.todayISO();

    try {
        await db.transaction(async (tx) => {
            /* ADMIN hesapları otomatik olarak EXPIRED yapılmaz. Bu, sistemin
               adminsiz kalmasına karşı son emniyet kilidi: silme ve rol düşürme
               yollarını `assertNotLastAdmin` koruyor, ama süre dolması kimseye
               sormadan gece çalışır. Tek admine ileri tarihli bir geçerlilik
               yazılsa bile o tarih geldiğinde sistem kilitlenmemeli. */
            const expiredUsers = await tx.update(users)
                .set({ status: USER_STATUS.EXPIRED })
                .where(and(
                    lt(users.expiryDate, sql`${todayStr}::date`),
                    eq(users.status, USER_STATUS.ACTIVE),
                    ne(users.role, USER_ROLE.ADMIN),
                ))
                .returning({ id: users.id, username: users.username });

            if (expiredUsers.length > 0) {
                logger.info('[CRON] Kullanıcılar EXPIRED olarak işaretlendi', { count: expiredUsers.length });

                const changes = truncateChanges(
                    expiredUsers.map((u) => u.username),
                    50,
                );

                await createAuditLog(tx, {
                    action: AUDIT_ACTION.USER_AUTO_EXPIRE,
                    actor: SYSTEM_CRON_ACTOR,
                    entityType: AUDIT_ENTITY_TYPE.USER,
                    summary: `${expiredUsers.length} kullanıcının süresi doldu ve EXPIRED olarak işaretlendi.`,
                    changes,
                    metadata: {
                        expiredCount: expiredUsers.length,
                        usernames: expiredUsers.slice(0, 50).map((u) => u.username),
                    },
                });
            }

            const lockedPeriods = await tx.update(periods)
                .set({ isLocked: true })
                .where(and(
                    eq(periods.isLocked, false),
                    periodWindowPassedSql(todayStr),
                ))
                .returning({ id: periods.id, year: periods.year, month: periods.month });

            for (const row of lockedPeriods) {
                const periodLabel = formatPeriodLabel(row.year, row.month);
                logger.info('[CRON] Dönem otomatik kilitlendi', { year: row.year, month: row.month });

                await createAuditLog(tx, {
                    action: AUDIT_ACTION.PERIOD_AUTO_LOCK,
                    actor: SYSTEM_CRON_ACTOR,
                    entityType: AUDIT_ENTITY_TYPE.PERIOD,
                    entityId: row.id,
                    summary: `${periodLabel} dönemi otomatik olarak kapatıldı.`,
                    metadata: {
                        periodLabel,
                        year: row.year,
                        month: row.month,
                    },
                });
            }

            /* Yeni aya geçildiğinde veya dönemin süresi başladığında kilidi
               otomatik aç. Admin'in "Veri Girişini Kilitle" ile koyduğu kilit de
               dahil; dönem penceresi (bkz. periodWindow) içindeki her kilit gece açılır. */
            const unlockedPeriods = await tx.update(periods)
                .set({ isLocked: false })
                .where(and(
                    eq(periods.isLocked, true),
                    eq(periods.isDeleted, false),
                    periodWindowOpenSql(todayStr),
                ))
                .returning({ id: periods.id, year: periods.year, month: periods.month });

            for (const row of unlockedPeriods) {
                const periodLabel = formatPeriodLabel(row.year, row.month);
                logger.info('[CRON] Dönem otomatik açıldı', { year: row.year, month: row.month });

                await createAuditLog(tx, {
                    action: AUDIT_ACTION.PERIOD_UNLOCK,
                    actor: SYSTEM_CRON_ACTOR,
                    entityType: AUDIT_ENTITY_TYPE.PERIOD,
                    entityId: row.id,
                    summary: `${periodLabel} dönemi otomatik olarak açıldı.`,
                    metadata: {
                        periodLabel,
                        year: row.year,
                        month: row.month,
                    },
                });
            }

            /* 7 günden eski, onaylanmamış kayıtları temizle.
               Kayıt ucu kötüye kullanılırsa users ve audit_logs şişmesin. */
            const stalePending = await userRepo.deleteStalePendingUsers(tx, 7);
            if (stalePending.length > 0) {
                logger.info('[CRON] Eski bekleyen kayıtlar silindi', { count: stalePending.length });

                await createAuditLog(tx, {
                    action: AUDIT_ACTION.USER_DELETE,
                    actor: SYSTEM_CRON_ACTOR,
                    entityType: AUDIT_ENTITY_TYPE.USER,
                    summary: `${stalePending.length} adet 7 günden eski onaylanmamış kayıt silindi.`,
                    changes: truncateChanges(stalePending.map((u) => u.username), 50),
                    metadata: { deletedCount: stalePending.length },
                });
            }

            /* Denetim kaydı saklama süresi. 18 ay, bir yıllık programı ve
               sonrasındaki denetim ihtiyacını rahat karşılar; tablonun sınırsız
               büyüyüp denetim sayfasını yavaşlatmasını engeller. */
            const purgedAuditLogs = await auditLogRepo.deleteOlderThan(tx, AUDIT_LOG_RETENTION_MONTHS);
            if (purgedAuditLogs > 0) {
                logger.info('[CRON] Eski denetim kayıtları silindi', {
                    count: purgedAuditLogs,
                    retentionMonths: AUDIT_LOG_RETENTION_MONTHS,
                });
            }
        });
    } catch (error: unknown) {
        logger.error('[CRON] Nightly maintenance başarısız', {
            error: error instanceof Error ? error.message : String(error),
        });
    }

    logger.info('[CRON] Nightly maintenance tamamlandı');
}

export function initCronJobs(): void {
    // Gece yarısı uygulamanın saat dilimine göre — clock.todayISO ile aynı gün
    cron.schedule('0 0 * * *', async () => {
        await runNightlyMaintenance();
    }, { timezone: APP_TIMEZONE });

    logger.info('Cron jobs başlatıldı');
}
