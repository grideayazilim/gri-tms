/* ========================================================================
   GELECEK TARİHLİ PUANTAJLARI SİLME — GEÇİŞ KOMUTU
   Gelecek gün kuralı öncesinde ileri tarihlere girilmiş puantaj günlerini
   siler; silinenleri ve birim sorumlularını Excel'e döker. Ayrıntılar ve
   güvenlik kontrolleri: src/utils/futureEntryPurge.ts

   Varsayılan çalışma ÖNİZLEMEDİR: hiçbir şey silinmez, yalnızca silinecek
   kayıtların Excel'i çıkar. Silmek için --apply verilir.

   Kullanım (derlenmiş): node dist/src/scripts/purgeFutureEntries.js [--apply] [--out <dosya.xlsx>]
   Kullanım (yerel):     npx tsx src/scripts/purgeFutureEntries.ts [--apply] [--out <dosya.xlsx>]
   ======================================================================== */
import 'dotenv/config';
import { pool } from '../config/database.js';
import { clock } from '../utils/clock.js';
import { runFutureEntryPurge } from '../utils/futureEntryPurge.js';
import logger from '../utils/logger.js';

const DEFAULT_OUTPUT = {
  preview: '/tmp/gelecek-tarihli-onizleme.xlsx',
  apply: '/tmp/gelecek-tarihli-silinenler.xlsx',
} as const;

function parseArgs(argv: string[]): { apply: boolean; outputPath: string } {
  const known = new Set(['--apply', '--out']);
  for (const arg of argv) {
    if (arg.startsWith('--') && !known.has(arg)) throw new Error(`Bilinmeyen seçenek: ${arg}`);
  }
  const apply = argv.includes('--apply');
  const idx = argv.indexOf('--out');
  if (idx === -1) return { apply, outputPath: apply ? DEFAULT_OUTPUT.apply : DEFAULT_OUTPUT.preview };
  const value = argv[idx + 1];
  if (!value || value.startsWith('--')) throw new Error('--out için dosya yolu verilmedi');
  return { apply, outputPath: value };
}

async function main(): Promise<void> {
  const { apply, outputPath } = parseArgs(process.argv.slice(2));
  const today = clock.todayISO();

  const result = await runFutureEntryPurge({ today, apply, outputPath });

  logger.info(
    result.applied
      ? '[TEMİZLİK] Gelecek tarihli puantaj günleri silindi'
      : '[TEMİZLİK] Önizleme hazır — hiçbir kayıt silinmedi',
    {
      today,
      outputPath: result.outputPath,
      dayCount: result.dayCount,
      employeeCount: result.employeeCount,
      keptDayCount: result.keptDayCount,
    },
  );
}

main()
  .then(async () => {
    await pool.end();
  })
  .catch(async (err: unknown) => {
    logger.error('[TEMİZLİK] İşlem başarısız — hiçbir kayıt silinmedi', {
      error: err instanceof Error ? err.message : String(err),
    });
    await pool.end().catch(() => undefined);
    process.exitCode = 1;
  });
