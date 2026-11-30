/* ========================================================================
   EXCEL HANDLER (EXCEL DIŞA AKTARIM MODÜLÜ)
   Puantaj verilerini Maaş veya Bot formatında Excel olarak üretir.
   ======================================================================== */
import XlsxPopulate, { type Sheet, type Workbook } from 'xlsx-populate';
import ExcelJS from 'exceljs';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { MARKERS, type MarkerCode } from '@timesheet/shared';
import { AppError } from './AppError.js';
import { parseLocalDate } from './dateUtils.js';
import { createSemaphore } from './semaphore.js';
import { pruneToSkeleton, rebuildListSheet, removeFilterDatabaseNames } from './excel/listSheet.js';
import {
  SHEET,
  ISCI_LAYOUT,
  PUANTAJ_LAYOUT,
  BORDRO_LAYOUT,
  BANKA_LAYOUT,
  LIST_LAYOUTS,
  puantajHeaderFormulas,
  puantajRowFormulas,
  puantajDayCountFormulas,
  bordroRowFormulas,
  bankaRowFormulas,
  isciRowFormulas,
  footerCells,
  type FormulaMap,
} from './excel/timesheetTemplate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.join(__dirname, '../templates');
const TIMESHEET_TEMPLATE_PATH = path.join(TEMPLATES_DIR, 'timesheet_template.xlsm');

// ─── Tipler ───────────────────────────────────────────────────────────────────

export interface ExcelEmployee {
  id: string;
  tcNo: string | null;
  firstName: string;
  lastName: string;
  ibanNo?: string | null;
  unitId?: string | null;
  unitName?: string | null;
  startDate?: string | null;
  endDate?: string | null;
}

export interface TimesheetExcelOptions {
  employees: ExcelEmployee[];
  daysMap: Record<string, Record<string, MarkerCode>>;
  dailyWage: number;
  year: number;
  month: number;
  locationName: string;
  programNo?: string | null;
  periodStartDate?: string | null;
  periodEndDate?: string | null;
}

export interface BotExcelOptions {
  employees: ExcelEmployee[];
  daysMap: Record<string, Record<string, MarkerCode>>;
  year: number;
  month: number;
  locationName: string;
}

// ─── Yardımcılar ──────────────────────────────────────────────────────────────

function formatDateTR(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function sortAlphabetically(employees: ExcelEmployee[]): ExcelEmployee[] {
  return [...employees].sort((a, b) => {
    const nameA = `${a.firstName} ${a.lastName}`.toLocaleLowerCase('tr-TR');
    const nameB = `${b.firstName} ${b.lastName}`.toLocaleLowerCase('tr-TR');
    return nameA.localeCompare(nameB, 'tr');
  });
}

// ─── Maaş Tablosu (Şablon Tabanlı) ───────────────────────────────────────────

/* Bir yerleşkede tek dosyada basılabilecek en fazla çalışan. Şablon artık
   satır sınırı koymuyor (satırlar koddan üretiliyor); bu tavan yalnızca
   sunucu belleğini korur. Ölçüm: üretimdeki gibi 512 MB'lık konteynerde
   Node 22 (kendiliğinden ~256 MB heap seçer):
     1500 kişi → ~120 MB heap, ~195 MB RSS, ~1,3 sn
     3000 kişi → ~200 MB heap, ~300 MB RSS, ~2,4 sn   ← tavan (%20 pay)
     ~3800 kişide heap sınırına dayanır.
   Tavanı yükseltmek için önce sunucu konteynerinin belleği artırılmalı
   (docker-compose.prod.yml, server → memory); Node heap'i kendisi büyütür. */
export const MAX_EXPORT_EMPLOYEES = 3000;

/* Excel üretimi senkron CPU harcar, süresince event loop'u bloke eder ve büyük
   bir yerleşkede heap'in büyük kısmını kullanır. İki büyük üretim aynı anda
   çalışırsa 512 MB'lık konteynerde heap taşar ve sunucu çöker; bu yüzden
   üretimler tek sıradadır (1500 kişilik bir dosya ~1 sn sürer). Export uçları
   ve sistem yedeği bu kuyruğu paylaşır. */
const excelSemaphore = createSemaphore(1);

/* Şablonun liste sayfalarındaki ~2000 hazır satır her export'ta okunup
   atılıyordu. İlk export'ta bu satırları atılmış iskelet bir kez üretilip
   bellekte tutulur (bkz. pruneToSkeleton); şablon dosyası değişmez. */
let skeletonPromise: Promise<Buffer> | null = null;

function getTemplateSkeleton(): Promise<Buffer> {
  skeletonPromise ??= (async () => {
    const wb = await XlsxPopulate.fromFileAsync(TIMESHEET_TEMPLATE_PATH);
    pruneToSkeleton(wb, LIST_LAYOUTS);
    return wb.outputAsync();
  })().catch((err: unknown) => {
    skeletonPromise = null; // bir sonraki istekte yeniden denensin
    throw err;
  });
  return skeletonPromise;
}

function datesOf(year: number, month: number): string[] {
  const days = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  return Array.from({ length: days }, (_, i) => `${year}-${mm}-${String(i + 1).padStart(2, '0')}`);
}

function setFormulas(ws: Sheet, row: number, formulas: FormulaMap): void {
  for (const [col, f] of Object.entries(formulas)) ws.cell(`${col}${row}`).formula(f);
}

function buildTimesheetWorkbook(wb: Workbook, options: TimesheetExcelOptions): void {
  const { employees, daysMap, dailyWage, year, month, locationName, programNo, periodStartDate, periodEndDate } = options;
  const n = employees.length;
  const monthDates = datesOf(year, month);
  const daysInMonth = monthDates.length;

  // ── Başlık hücreleri ─────────────────────────────────────────────────────
  const wsVeriler = wb.sheet(SHEET.VERILER);
  if (!wsVeriler) throw new AppError(`Maaş tablosu şablonunda "${SHEET.VERILER}" sayfası yok.`, 500);
  wsVeriler.cell('C5').value(dailyWage);

  const wsp = wb.sheet(SHEET.PUANTAJ);
  if (!wsp) throw new AppError(`Maaş tablosu şablonunda "${SHEET.PUANTAJ}" sayfası yok.`, 500);
  wsp.cell('C3').value(year);
  wsp.cell('K3').value(new Date(year, month - 1, 1)).style('numberFormat', '[$-041F]MMMM');
  wsp.cell('Q3').value(`${locationName.toLocaleUpperCase('tr-TR')} YERLEŞKESİ`);
  wsp.cell('C4').value(programNo || '');
  const startDate = parseLocalDate(periodStartDate);
  if (startDate) wsp.cell('C5').value(startDate);
  const endDate = parseLocalDate(periodEndDate);
  if (endDate) wsp.cell('K5').value(endDate);
  setFormulas(wsp, PUANTAJ_LAYOUT.headerRow, puantajHeaderFormulas(n));

  // ── İşçi Bilgileri: çalışanın kimlik/banka bilgisi (diğer sayfalar buradan okur)
  rebuildListSheet(wb, ISCI_LAYOUT, n, {
    // A: şablonda sıra no formülü; sistem her zaman sıra numarasını değer olarak yazar
    formulaColumns: ['A', 'V'],
    fillRow(ws, r, i) {
      const emp = employees[i];
      if (!emp) return;
      ws.cell(`A${r}`).value(i + 1);
      // Ad, soyad ve birim adı Excel'de her zaman büyük harfli yazılır (resmi belge gereği)
      ws.cell(`B${r}`).value(`${emp.firstName.toLocaleUpperCase('tr-TR')} ${emp.lastName.toLocaleUpperCase('tr-TR')}`);
      ws.cell(`D${r}`).value(emp.tcNo || '');
      ws.cell(`E${r}`).value((emp.unitName || '').toLocaleUpperCase('tr-TR'));
      ws.cell(`F${r}`).value(emp.ibanNo || '');
      if (emp.startDate) ws.cell(`I${r}`).value(formatDateTR(emp.startDate));
      if (emp.endDate) ws.cell(`J${r}`).value(formatDateTR(emp.endDate));
      setFormulas(ws, r, isciRowFormulas(r, n));
    },
  });

  // ── Puantaj: günlük işaretler ───────────────────────────────────────────
  rebuildListSheet(wb, PUANTAJ_LAYOUT, n, {
    formulaColumns: ['B', 'C', 'AI', 'AJ', 'AL', 'AM'],
    fillRow(ws, r, i) {
      const emp = employees[i];
      if (!emp) return;
      ws.cell(`A${r}`).value(i + 1);
      const days = daysMap[emp.id] || {};
      monthDates.forEach((date, d) => {
        const marker = days[date];
        if (marker) ws.row(r).cell(d + 4).value(marker);
      });
      setFormulas(ws, r, puantajRowFormulas(r, n));
      setFormulas(ws, r, puantajDayCountFormulas(r, daysInMonth));
    },
  });

  // ── Maaş bordrosu ve banka listesi: tamamen formül ──────────────────────
  const bordroColumns = Object.keys(bordroRowFormulas(BORDRO_LAYOUT.firstDataRow, n));
  rebuildListSheet(wb, BORDRO_LAYOUT, n, {
    formulaColumns: bordroColumns,
    fillRow(ws, r) { setFormulas(ws, r, bordroRowFormulas(r, n)); },
    footerCells: (start) => footerCells(BORDRO_LAYOUT, n, start),
  });

  const bankaColumns = Object.keys(bankaRowFormulas(BANKA_LAYOUT.firstDataRow, n));
  rebuildListSheet(wb, BANKA_LAYOUT, n, {
    formulaColumns: bankaColumns,
    fillRow(ws, r) { setFormulas(ws, r, bankaRowFormulas(r, n)); },
    footerCells: (start) => footerCells(BANKA_LAYOUT, n, start),
  });

  removeFilterDatabaseNames(wb);
}

export async function generateTimesheetExcel(options: TimesheetExcelOptions): Promise<Buffer> {
  if (options.employees.length > MAX_EXPORT_EMPLOYEES) {
    throw new AppError(
      `Bu yerleşkede ${options.employees.length} çalışan var; tek bir Excel dosyasında en fazla `
      + `${MAX_EXPORT_EMPLOYEES} çalışan üretilebiliyor.`,
      400,
    );
  }

  if (!fs.existsSync(TIMESHEET_TEMPLATE_PATH)) {
    throw new AppError(
      "Maaş tablosu şablonu bulunamadı. Lütfen sunucuya 'timesheet_template.xlsm' dosyasını ekleyin.",
      501,
    );
  }

  return excelSemaphore(async () => {
    const workbook = await XlsxPopulate.fromDataAsync(await getTemplateSkeleton());
    buildTimesheetWorkbook(workbook, options);
    return workbook.outputAsync();
  });
}

// ─── Bot Girdisi (Şablonsuz) ──────────────────────────────────────────────────

// Bot için "devamda sayılan" işaretçiler: geldi (X) + izinli (İ) + raporlu (R)
const BOT_PRESENT_CODES: Set<MarkerCode> = new Set([
  MARKERS.X.code,
  MARKERS.I.code,
  MARKERS.R.code,
]);

export function generateBotExcel(options: BotExcelOptions): Promise<Buffer> {
  return excelSemaphore(() => buildBotExcel(options));
}

async function buildBotExcel({ employees, daysMap, year, month }: BotExcelOptions): Promise<Buffer> {
  const daysInMonth = new Date(year, month, 0).getDate();
  const sorted = sortAlphabetically(employees);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Puantaj');

  // ── Başlık satırı ─────────────────────────────────────────────────────────
  const headerRow = ws.addRow(['IBAN', 'TC KİMLİK NO', 'ADI SOYADI', ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]);
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });

  // ── Sütun genişlikleri ────────────────────────────────────────────────────
  ws.getColumn(1).width = 26;  // IBAN
  ws.getColumn(2).width = 16;  // TC
  ws.getColumn(3).width = 28;  // Ad Soyad
  for (let i = 4; i <= 3 + daysInMonth; i++) {
    ws.getColumn(i).width = 4;
  }

  // ── Veri satırları ────────────────────────────────────────────────────────
  sorted.forEach((emp) => {
    const days = daysMap[emp.id] || {};
    const dayValues: number[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const marker = days[dateStr];
      dayValues.push(marker && BOT_PRESENT_CODES.has(marker) ? 1 : 0);
    }

    const dataRow = ws.addRow([
      emp.ibanNo || '',
      emp.tcNo || '',
      `${emp.firstName.toLocaleUpperCase('tr-TR')} ${emp.lastName.toLocaleUpperCase('tr-TR')}`,
      ...dayValues,
    ]);

    dataRow.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    // Ad Soyad sütununu sola hizala
    dataRow.getCell(3).alignment = { horizontal: 'left', vertical: 'middle' };
    // IBAN ve TC sütunlarını da sola hizala
    dataRow.getCell(1).alignment = { horizontal: 'left', vertical: 'middle' };
    dataRow.getCell(2).alignment = { horizontal: 'left', vertical: 'middle' };
  });

  // Başlık satırını dondur
  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 1 }];

  return wb.xlsx.writeBuffer() as unknown as Promise<Buffer>;
}
