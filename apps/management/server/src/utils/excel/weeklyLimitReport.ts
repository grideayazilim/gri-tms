/* ========================================================================
   HAFTALIK SINIR AŞIM RAPORU (exceljs)
   Geçiş komutunun (src/scripts/weeklyLimitReport.ts) ürettiği Excel'i kurar.
   Veritabanına dokunmaz; satırları alıp çalışma kitabı döndürür, böylece
   ayrıca test edilebilir.
   ======================================================================== */
import ExcelJS from 'exceljs';
import { addDays, describeWeekUsage } from '@timesheet/shared';
import { APP_TIMEZONE } from '../clock.js';

export interface WeeklyLimitReportRow {
  firstName: string;
  lastName: string;
  tcNo: string | null;
  isActive: boolean;
  unitName: string;
  locationName: string;
  /** Haftanın Pazartesi'si ('YYYY-MM-DD') */
  weekStart: string;
  /** Haftadaki ücretli günler ('YYYY-MM-DD', sıralı) */
  days: string[];
}

export interface WeeklyLimitReportMeta {
  generatedAt: Date;
  maxWeeklyDays: number;
}

export const VIOLATIONS_SHEET_NAME = 'Aşımlar';
export const INFO_SHEET_NAME = 'Bilgi';

export const VIOLATION_COLUMNS = [
  { header: 'Yerleşke', key: 'location', width: 28 },
  { header: 'Birim', key: 'unit', width: 28 },
  { header: 'Ad Soyad', key: 'name', width: 28 },
  { header: 'TC No', key: 'tcNo', width: 14 },
  { header: 'Durum', key: 'status', width: 9 },
  { header: 'Hafta', key: 'week', width: 25 },
  { header: 'Ücretli Gün', key: 'paidDays', width: 12 },
  { header: 'Sınır', key: 'limit', width: 8 },
  { header: 'Fazla', key: 'excess', width: 8 },
  { header: 'Dönem Dağılımı', key: 'distribution', width: 22 },
  { header: 'Günler', key: 'days', width: 70 },
] as const;

/** '2026-12-28' → '28.12.2026' */
function formatDayTR(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}.${m}.${y}`;
}

export function buildWeeklyLimitWorkbook(rows: WeeklyLimitReportRow[], meta: WeeklyLimitReportMeta): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.created = meta.generatedAt;

  // ── Aşımlar ──────────────────────────────────────────────────────────────
  const sheet = workbook.addWorksheet(VIOLATIONS_SHEET_NAME, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = VIOLATION_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  sheet.getRow(1).font = { bold: true };

  if (rows.length === 0) {
    sheet.addRow({ location: 'Aşım bulunamadı.' });
  } else {
    for (const row of rows) {
      sheet.addRow({
        location: row.locationName,
        unit: row.unitName,
        name: `${row.firstName} ${row.lastName}`,
        // TC metin olarak yazılır; sayıya çevrilirse baştaki sıfır ve hassasiyet kaybolur
        tcNo: row.tcNo ?? '',
        status: row.isActive ? 'Aktif' : 'Pasif',
        week: `${formatDayTR(row.weekStart)} – ${formatDayTR(addDays(row.weekStart, 6))}`,
        paidDays: row.days.length,
        limit: meta.maxWeeklyDays,
        excess: row.days.length - meta.maxWeeklyDays,
        distribution: describeWeekUsage(row.weekStart, row.days),
        days: row.days.map(formatDayTR).join(', '),
      });
    }
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: VIOLATION_COLUMNS.length } };
  }

  // ── Bilgi ────────────────────────────────────────────────────────────────
  const info = workbook.addWorksheet(INFO_SHEET_NAME);
  info.columns = [{ width: 22 }, { width: 90 }];
  const generatedAt = new Intl.DateTimeFormat('tr-TR', {
    timeZone: APP_TIMEZONE,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(meta.generatedAt);

  info.addRows([
    ['Oluşturulma', generatedAt],
    ['Haftalık sınır', `${meta.maxWeeklyDays} gün`],
    ['Aşım sayısı', rows.length],
    ['Hafta tanımı', 'Pazartesi – Pazar. Ay geçişindeki haftalarda iki dönemin günleri birlikte sayılır.'],
    ['Sayılan işaretler', 'Yalnızca ücretli işaretler. Silinmiş dönemler hariç, pasif çalışanlar dahil.'],
    ['Not', 'Haftalar bugünkü sınıra göre değerlendirilmiştir. Sınır geçmişte değiştirildiyse, o tarihte kurala uygun olan haftalar da listelenebilir.'],
    ['Kişisel veri', 'Dosya TC kimlik numaraları içerir. Yalnızca yetkili kişilerle paylaşın, iş bitince silin.'],
  ]);
  info.getColumn(1).font = { bold: true };

  return workbook;
}
