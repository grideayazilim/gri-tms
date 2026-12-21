/* ========================================================================
   HAFTALIK SINIR AŞIM RAPORU — GEÇİŞ KOMUTU
   Dönemler arası haftalık sınır kuralı devreye alınmadan önce girilmiş ve
   sınırı aşan haftaları Excel'e döker. Admin bu listeyle eski kayıtları
   düzeltir; liste boşaldığında geçiş tamamlanmış olur.

   Veritabanını yalnızca okur: tüm sorgular READ ONLY transaction içinde
   çalışır, PostgreSQL bu bağlantıyla yapılan her yazmayı reddeder.

   Kullanım (derlenmiş): node dist/src/scripts/weeklyLimitReport.js [--out <dosya.xlsx>]
   Kullanım (yerel):     npx tsx src/scripts/weeklyLimitReport.ts [--out <dosya.xlsx>]
   ======================================================================== */
import 'dotenv/config';
import { db, pool } from '../config/database.js';
import { timesheetRepo } from '../repositories/timesheetRepo.js';
import { settings } from '../../database/schema.js';
import { buildWeeklyLimitWorkbook } from '../utils/excel/weeklyLimitReport.js';
import logger from '../utils/logger.js';

const DEFAULT_OUTPUT = '/tmp/haftalik-sinir-asimlari.xlsx';

function parseOutputPath(argv: string[]): string {
  const idx = argv.indexOf('--out');
  if (idx === -1) return DEFAULT_OUTPUT;
  const value = argv[idx + 1];
  if (!value || value.startsWith('--')) throw new Error('--out için dosya yolu verilmedi');
  return value;
}

async function main(): Promise<void> {
  const outputPath = parseOutputPath(process.argv.slice(2));

  const { rows, maxWeeklyDays } = await db.transaction(async (tx) => {
    const [settingsRow] = await tx.select({ maxWeeklyDays: settings.maxWeeklyDays }).from(settings).limit(1);
    if (!settingsRow) throw new Error('Sistem ayarları bulunamadı');
    const violations = await timesheetRepo.findWeeklyLimitViolations(tx, settingsRow.maxWeeklyDays);
    return { rows: violations, maxWeeklyDays: settingsRow.maxWeeklyDays };
  }, { accessMode: 'read only' });

  const workbook = buildWeeklyLimitWorkbook(rows, { generatedAt: new Date(), maxWeeklyDays });
  await workbook.xlsx.writeFile(outputPath);

  logger.info('[RAPOR] Haftalık sınır aşım raporu oluşturuldu', {
    outputPath,
    violationCount: rows.length,
    maxWeeklyDays,
  });
}

main()
  .then(async () => {
    await pool.end();
  })
  .catch(async (err: unknown) => {
    logger.error('[RAPOR] Haftalık sınır aşım raporu oluşturulamadı', {
      error: err instanceof Error ? err.message : String(err),
    });
    await pool.end().catch(() => undefined);
    process.exitCode = 1;
  });
