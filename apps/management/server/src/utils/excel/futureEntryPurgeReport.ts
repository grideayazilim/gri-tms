/* ========================================================================
   GELECEK TARİHLİ PUANTAJ SİLME RAPORU (exceljs)
   purgeFutureEntries komutunun ürettiği Excel'i kurar. Veritabanına
   dokunmaz; satırları alıp çalışma kitabı döndürür, böylece ayrıca test
   edilebilir.

   - Özet: çalışan + dönem başına bir satır; birim sorumlusu burada.
   - Kayıtlar: silinen her gün işaret ve notuyla birlikte. Gerekirse bir
     kaydın elle geri girilebilmesi için tam bilgi tutulur.
   - Bilgi: önizleme mi uygulama mı, hangi güne göre çalıştırıldığı.
   ======================================================================== */
import ExcelJS from 'exceljs';
import { PAID_CODES, TURKISH_MONTHS, USER_STATUS } from '@timesheet/shared';
import type { MarkerCode, UserStatus } from '@timesheet/shared';
import { APP_TIMEZONE } from '../clock.js';

export interface FutureEntryResponsible {
  username: string;
  status: UserStatus;
}

export interface FutureEntryReportRow {
  employeeId: string;
  firstName: string;
  lastName: string;
  tcNo: string | null;
  isActive: boolean;
  unitName: string;
  locationName: string;
  periodYear: number;
  periodMonth: number;
  periodIsDeleted: boolean;
  /** 'YYYY-MM-DD' */
  day: string;
  markerCode: string;
  note: string | null;
  /** Kaydın girildiği birimin sorumluları */
  responsibles: FutureEntryResponsible[];
}

export interface FutureEntryReportMeta {
  generatedAt: Date;
  /** Komutun "bugün" kabul ettiği gün; bundan sonraki günler gelecek sayılır */
  today: string;
  /** false: önizleme, hiçbir şey silinmedi */
  applied: boolean;
}

export const SUMMARY_SHEET_NAME = 'Özet';
export const ENTRIES_SHEET_NAME = 'Kayıtlar';
export const INFO_SHEET_NAME = 'Bilgi';
export const NO_ROWS_MESSAGE = 'Gelecek tarihli kayıt bulunamadı.';

export const SUMMARY_COLUMNS = [
  { header: 'Yerleşke', key: 'location', width: 26 },
  { header: 'Birim', key: 'unit', width: 26 },
  { header: 'Birim Sorumlusu', key: 'responsibles', width: 30 },
  { header: 'Ad Soyad', key: 'name', width: 26 },
  { header: 'TC No', key: 'tcNo', width: 14 },
  { header: 'Durum', key: 'status', width: 9 },
  { header: 'Dönem', key: 'period', width: 18 },
  { header: 'Gün Sayısı', key: 'dayCount', width: 11 },
  { header: 'Ücretli Gün', key: 'paidCount', width: 11 },
  { header: 'Günler', key: 'days', width: 70 },
] as const;

export const ENTRY_COLUMNS = [
  { header: 'Yerleşke', key: 'location', width: 26 },
  { header: 'Birim', key: 'unit', width: 26 },
  { header: 'Ad Soyad', key: 'name', width: 26 },
  { header: 'TC No', key: 'tcNo', width: 14 },
  { header: 'Dönem', key: 'period', width: 18 },
  { header: 'Tarih', key: 'day', width: 12 },
  { header: 'İşaret', key: 'marker', width: 8 },
  { header: 'Not', key: 'note', width: 40 },
] as const;

/** '2026-12-28' → '28.12.2026' */
export function formatDayTR(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}.${m}.${y}`;
}

export function formatPeriodName(year: number, month: number, isDeleted: boolean): string {
  const label = `${TURKISH_MONTHS[month - 1] ?? month} ${year}`;
  return isDeleted ? `${label} (silinmiş dönem)` : label;
}

export function formatResponsibles(responsibles: FutureEntryResponsible[]): string {
  if (responsibles.length === 0) return 'Sorumlu yok';
  return responsibles
    .map((r) => (r.status === USER_STATUS.EXPIRED ? `${r.username} (süresi dolmuş)` : r.username))
    .join(', ');
}

/** Satırları çalışan + dönem başına gruplar; gelen sıra korunur. */
export function groupByEmployeePeriod(rows: FutureEntryReportRow[]): FutureEntryReportRow[][] {
  const groups = new Map<string, FutureEntryReportRow[]>();
  for (const row of rows) {
    const key = `${row.employeeId}|${row.periodYear}-${row.periodMonth}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

function addHeaderStyle(sheet: ExcelJS.Worksheet, columnCount: number): void {
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnCount } };
}

export function buildFutureEntryPurgeWorkbook(rows: FutureEntryReportRow[], meta: FutureEntryReportMeta): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.created = meta.generatedAt;
  const groups = groupByEmployeePeriod(rows);

  // ── Özet ─────────────────────────────────────────────────────────────────
  const summary = workbook.addWorksheet(SUMMARY_SHEET_NAME, { views: [{ state: 'frozen', ySplit: 1 }] });
  summary.columns = SUMMARY_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));

  // ── Kayıtlar ─────────────────────────────────────────────────────────────
  const entries = workbook.addWorksheet(ENTRIES_SHEET_NAME, { views: [{ state: 'frozen', ySplit: 1 }] });
  entries.columns = ENTRY_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));

  if (rows.length === 0) {
    summary.getRow(1).font = { bold: true };
    entries.getRow(1).font = { bold: true };
    summary.addRow({ location: NO_ROWS_MESSAGE });
    entries.addRow({ location: NO_ROWS_MESSAGE });
  } else {
    for (const group of groups) {
      const first = group[0];
      if (!first) continue;
      summary.addRow({
        location: first.locationName,
        unit: first.unitName,
        responsibles: formatResponsibles(first.responsibles),
        name: `${first.firstName} ${first.lastName}`,
        // TC metin olarak yazılır; sayıya çevrilirse baştaki sıfır kaybolur
        tcNo: first.tcNo ?? '',
        status: first.isActive ? 'Aktif' : 'Pasif',
        period: formatPeriodName(first.periodYear, first.periodMonth, first.periodIsDeleted),
        dayCount: group.length,
        paidCount: group.filter((r) => PAID_CODES.has(r.markerCode as MarkerCode)).length,
        days: group.map((r) => formatDayTR(r.day)).join(', '),
      });
    }
    for (const row of rows) {
      entries.addRow({
        location: row.locationName,
        unit: row.unitName,
        name: `${row.firstName} ${row.lastName}`,
        tcNo: row.tcNo ?? '',
        period: formatPeriodName(row.periodYear, row.periodMonth, row.periodIsDeleted),
        day: formatDayTR(row.day),
        marker: row.markerCode,
        note: row.note ?? '',
      });
    }
    addHeaderStyle(summary, SUMMARY_COLUMNS.length);
    addHeaderStyle(entries, ENTRY_COLUMNS.length);
  }

  // ── Bilgi ────────────────────────────────────────────────────────────────
  const info = workbook.addWorksheet(INFO_SHEET_NAME);
  info.columns = [{ width: 22 }, { width: 95 }];
  const generatedAt = new Intl.DateTimeFormat('tr-TR', {
    timeZone: APP_TIMEZONE,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(meta.generatedAt);

  info.addRows([
    ['İşlem', meta.applied
      ? 'UYGULANDI — bu dosyadaki kayıtlar veritabanından silindi.'
      : 'ÖNİZLEME — hiçbir kayıt silinmedi. Bu kayıtlar uygulama adımında silinecek.'],
    ['Oluşturulma', generatedAt],
    ['Bugün kabul edilen gün', `${formatDayTR(meta.today)} — bu tarihten SONRAKİ günler gelecek sayıldı; bu günün kaydı korundu.`],
    ['Gün sayısı', rows.length],
    ['Çalışan sayısı', new Set(rows.map((r) => r.employeeId)).size],
    ['Kapsam', 'Tüm işaretler (ücretli ve ücretsiz). Silinmiş dönemler ve pasif çalışanlar dahil.'],
    ['Birim sorumlusu', 'Kaydın girildiği birimin sorumlu kullanıcıları. Admin de giriş yapabildiği için kaydı sorumlunun girdiği kesin değildir.'],
    ['Kişisel veri', 'Dosya TC kimlik numaraları içerir. Yalnızca yetkili kişilerle paylaşın, iş bitince silin.'],
  ]);
  info.getColumn(1).font = { bold: true };

  return workbook;
}
