/* ========================================================================
   LİSTE SAYFASI YENİDEN KURMA (xlsx-populate)

   Şablondaki bir liste sayfasını (başlık + çalışan satırları + imza bloğu)
   çalışan sayısına göre yeniden kurar. xlsx-populate'in public API'sinde
   satır silme, stil kopyalama ve koşullu biçim aralığı değiştirme olmadığı
   için kütüphanenin iç alanlarına (alt çizgili) yalnızca bu dosyada dokunulur.
   Kullanılan iç alanlar src/types/xlsx-populate.d.ts'te listelidir.
   ======================================================================== */
import type { Cell, Sheet, Workbook, XmlNode } from 'xlsx-populate';
import { AppError } from '../AppError.js';
import type { FooterCell, ListSheetLayout } from './timesheetTemplate.js';

// ─── Adres yardımcıları ──────────────────────────────────────────────────────

export function columnToNumber(column: string): number {
  let n = 0;
  for (const ch of column) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numberToColumn(num: number): string {
  let s = '';
  let n = num;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

interface CellRef { column: string; row: number }
interface RangeRef { start: CellRef; end: CellRef }

function parseCell(ref: string): CellRef {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  if (!m || !m[1] || !m[2]) throw new Error(`Geçersiz hücre adresi: ${ref}`);
  return { column: m[1], row: Number(m[2]) };
}

function parseRange(ref: string): RangeRef {
  const [a = '', b] = ref.split(':');
  const start = parseCell(a);
  return { start, end: b ? parseCell(b) : start };
}

function formatRange({ start, end }: RangeRef): string {
  const a = `${start.column}${start.row}`;
  const b = `${end.column}${end.row}`;
  return a === b ? a : `${a}:${b}`;
}

function templateError(sheetName: string, detail: string): AppError {
  return new AppError(
    `Maaş tablosu şablonu beklenen yapıda değil ("${sheetName}" sayfası: ${detail}). `
    + 'Şablon dosyası değiştiyse yazılımın da güncellenmesi gerekir.',
    500,
  );
}

// ─── Satır kopyası ───────────────────────────────────────────────────────────

interface CellSnapshot {
  column: number;
  styleId: number | string | undefined;
  /** Formül hücresiyse formül metni (paylaşımlı formülün alt hücresinde 'SHARED'). */
  formula: string | undefined;
  /** Formül değilse hücrenin sabit değeri. */
  value: unknown;
}

export interface RowSnapshot {
  rowNumber: number;
  /** <row> düğümünün öznitelikleri (yükseklik, satır stili...), r ve hidden hariç. */
  attributes: Record<string, string | number | undefined>;
  cells: CellSnapshot[];
}

/** Satırın stil, yükseklik ve hücrelerinin kopyasını alır; satır şablonda yoksa boş kopya döner. */
export function snapshotRow(ws: Sheet, rowNumber: number): RowSnapshot {
  const row = ws._rows[rowNumber];
  if (!row) return { rowNumber, attributes: {}, cells: [] };

  const { r: _r, hidden: _hidden, ...attributes } = row._node.attributes;
  const cells: CellSnapshot[] = [];
  row._cells.forEach((cell: Cell | undefined) => {
    if (!cell) return;
    const formula = cell.formula();
    cells.push({
      column: cell.columnNumber(),
      styleId: cell._styleId,
      formula,
      value: formula === undefined ? cell.value() : undefined,
    });
  });
  return { rowNumber, attributes, cells };
}

/** Verilen satırdan itibaren sayfanın tüm satırlarını siler. */
export function deleteRowsFrom(ws: Sheet, fromRow: number): void {
  ws._rows.length = Math.min(ws._rows.length, fromRow);
}

/** Kopyayı hedef satıra yazar: satır öznitelikleri, hücre stilleri ve sabit değerler.
    Formüller kopyalanmaz; onları çağıran taraf açıkça yazar. */
export function writeRowFromSnapshot(ws: Sheet, rowNumber: number, snap: RowSnapshot): void {
  const row = ws.row(rowNumber);
  Object.assign(row._node.attributes, snap.attributes);
  for (const c of snap.cells) {
    const cell = row.cell(c.column);
    cell._styleId = c.styleId;
    if (c.formula === undefined && c.value !== undefined) cell.value(c.value);
  }
}

/** Örnek satırdaki formüllerin hepsinin kod tarafından üretildiğini doğrular:
    şablona yeni bir formül sütunu eklenmişse sessizce kaybolmasın. */
export function assertFormulaColumnsCovered(sheetName: string, snap: RowSnapshot, covered: readonly string[]): void {
  for (const c of snap.cells) {
    if (c.formula === undefined) continue;
    const col = numberToColumn(c.column);
    if (!covered.includes(col)) {
      throw templateError(sheetName, `${col}${snap.rowNumber} hücresindeki formül tanınmıyor`);
    }
  }
}

// ─── Birleştirme, koşullu biçim, veri doğrulama ──────────────────────────────

interface RowPlan {
  firstDataRow: number;
  /** Son çalışan satırı; çalışan yoksa firstDataRow - 1. */
  lastDataRow: number;
  footer: { fromRow: number; toRow: number; shift: number } | null;
}

/* Bir aralığı yeni satır düzenine çevirir:
   - tamamen başlıkta    → aynen kalır
   - başlıktan veriye    → son çalışana kadar uzar
   - örnek satırdan      → son çalışana kadar uzar (çalışan yoksa silinir)
   - imza bloğunun içi   → imza bloğuyla birlikte kayar
   - şablonun geri kalanı (boş satırlar, artık hücreler) → silinir
   Başlangıç satırı hiç değişmez; koşullu biçim formüllerindeki göreli
   başvurular aralığın sol üst hücresine göre çözüldüğü için bu önemlidir. */
export function remapRange(ref: string, plan: RowPlan): string | null {
  const range = parseRange(ref);
  const { start, end } = range;
  const { firstDataRow, lastDataRow } = plan;

  if (end.row < firstDataRow) return ref;

  if (start.row < firstDataRow) {
    return formatRange({ start, end: { column: end.column, row: lastDataRow } });
  }

  if (start.row === firstDataRow) {
    if (lastDataRow < firstDataRow) return null;
    return formatRange({ start, end: { column: end.column, row: lastDataRow } });
  }

  const f = plan.footer;
  if (f && start.row >= f.fromRow && end.row <= f.toRow) {
    return formatRange({
      start: { column: start.column, row: start.row + f.shift },
      end: { column: end.column, row: end.row + f.shift },
    });
  }

  return null;
}

/** Boşlukla ayrılmış aralık listesini (sqref) çevirir; hiçbiri kalmazsa null. */
export function remapSqref(sqref: string, plan: RowPlan): string | null {
  const parts = sqref.split(/\s+/).filter(Boolean)
    .map((ref) => remapRange(ref, plan))
    .filter((ref): ref is string => ref !== null);
  return parts.length ? parts.join(' ') : null;
}

function isNode(child: XmlNode | string | undefined): child is XmlNode {
  return typeof child === 'object' && child !== null;
}

/* Önce hepsi kaldırılıp sonra eklenir: kaydırılan bir birleştirmenin yeni
   adresi henüz taşınmamış başka bir birleştirmenin eski adresiyle aynı
   olabilir (ör. 1 satır aşağı kayınca C455 → C456). */
function relocateMerges(ws: Sheet, plan: RowPlan): void {
  const moves: [string, string][] = [];
  for (const ref of Object.keys(ws._mergeCells)) {
    const { start } = parseRange(ref);
    if (start.row < plan.firstDataRow) continue;
    const next = remapRange(ref, plan);
    // Veri satırlarında birleştirme yok; olsaydı yeni satırlarla çakışırdı.
    if (!next || start.row === plan.firstDataRow) {
      throw templateError(ws.name(), `${ref} birleştirmesi taşınamıyor`);
    }
    moves.push([ref, next]);
  }
  for (const [ref] of moves) ws.merged(ref, false);
  for (const [, next] of moves) ws.merged(next, true);
}

function remapConditionalFormats(ws: Sheet, plan: RowPlan): void {
  ws._node.children = ws._node.children.filter((child) => {
    if (!isNode(child) || child.name !== 'conditionalFormatting') return true;
    const next = remapSqref(String(child.attributes.sqref ?? ''), plan);
    if (!next) return false;
    child.attributes.sqref = next;
    return true;
  });
}

function remapDataValidations(ws: Sheet, plan: RowPlan): void {
  const entries = Object.entries(ws._dataValidations);
  for (const [key] of entries) delete ws._dataValidations[key];
  for (const [key, node] of entries) {
    const next = remapSqref(key, plan);
    if (!next) continue;
    node.attributes.sqref = next;
    ws._dataValidations[next] = node;
  }
}

// ─── Filtre, sayfa sonları, görünüm ──────────────────────────────────────────

/* Şablondaki filtre ve sıralama tanımları eski satır aralıklarını gösteriyor.
   Ham düğümler kaldırılır, filtre xlsx-populate API'siyle yeniden kurulur
   (kütüphane _FilterDatabase adını da kendisi ekler). */
function removeRawNodes(ws: Sheet, names: readonly string[]): void {
  ws._node.children = ws._node.children.filter((child) => !(isNode(child) && names.includes(child.name)));
}

/* Şablondaki elle konmuş sayfa sonları (ör. 229. ve 448. satır) eski satır
   düzenine göreydi; yeni düzende yanlış yere düşerler. Excel otomatik böler,
   başlık satırı da her sayfada tekrar eder. */
function clearManualRowBreaks(ws: Sheet): void {
  const breaks = ws.horizontalPageBreaks();
  while (breaks.count > 0) breaks.remove(0);
}

/* Şablon kaydedildiğinde ekran 450. satıra kaydırılmış halde kalmış; küçük bir
   yerleşkede dosya boş bir ekranla açılmasın diye görünüm ilk satırlara alınır. */
function resetView(ws: Sheet, firstDataRow: number): void {
  const views = ws._node.children.find((c): c is XmlNode => isNode(c) && c.name === 'sheetViews');
  if (!views) return;
  for (const view of views.children) {
    if (!isNode(view) || view.name !== 'sheetView') continue;
    delete view.attributes.topLeftCell;
    for (const child of view.children) {
      if (!isNode(child)) continue;
      if (child.name === 'pane' && child.attributes.topLeftCell !== undefined) {
        child.attributes.topLeftCell = `A${Number(child.attributes.ySplit ?? 0) + 1}`;
      }
      if (child.name === 'selection') {
        const cell = child.attributes.pane ? `A${firstDataRow}` : 'A1';
        child.attributes.activeCell = cell;
        child.attributes.sqref = cell;
      }
    }
  }
}

/** Eski filtre aralıklarını gösteren _FilterDatabase adlarını siler. */
export function removeFilterDatabaseNames(wb: Workbook): void {
  const definedNames = wb._node.children.find((c): c is XmlNode => isNode(c) && c.name === 'definedNames');
  if (!definedNames) return;
  definedNames.children = definedNames.children.filter(
    (c) => !(isNode(c) && c.attributes.name === '_xlnm._FilterDatabase'),
  );
}

// ─── İskelet ─────────────────────────────────────────────────────────────────

/* Şablonun liste sayfalarında ~2000 hazır satır var ve her export'ta hepsi
   okunup hemen silinir. İskelet, bu satırların atılmış hali: yalnızca başlık,
   örnek satır ve imza bloğu kalır, satır numaraları değişmez. Böylece her
   export'ta okunan veri ve tutulan bellek küçülür; şablon dosyası olduğu gibi
   kalır. İskeletin kendisi tek başına geçerli bir Excel değildir (örnek
   satırdaki paylaşımlı formül alt hücreleri ana hücresiz kalabilir); yalnızca
   rebuildListSheet'in girdisidir ve o, örnek satırdan itibaren her şeyi
   yeniden yazar. */
export function pruneToSkeleton(wb: Workbook, layouts: readonly ListSheetLayout[]): void {
  for (const layout of layouts) {
    const ws = wb.sheet(layout.sheetName);
    if (!ws) throw templateError(layout.sheetName, 'sayfa bulunamadı');
    const { firstDataRow, styleRow, footer } = layout;
    for (let r = firstDataRow; r < ws._rows.length; r++) {
      const keep = r === styleRow || (footer !== null && r >= footer.fromRow && r <= footer.toRow);
      if (!keep) ws._rows[r] = undefined;
    }
  }
}

// ─── Sayfayı yeniden kur ─────────────────────────────────────────────────────

export interface ListSheetContent {
  /** Örnek satırda kodun ürettiği formül sütunları (şablonda başka formül varsa hata). */
  formulaColumns: readonly string[];
  /** Her çalışan satırı örnek satırdan kopyalandıktan sonra değer/formül yazar. */
  fillRow(ws: Sheet, row: number, index: number): void;
  /** İmza bloğundaki formüller (TOPLAM satırı). */
  footerCells?(footerStartRow: number): FooterCell[];
}

export interface RebuildResult {
  /** İmza bloğunun çıktıdaki ilk satırı (imza bloğu yoksa null). */
  footerStartRow: number | null;
  /** Baskı alanının son satırı. */
  lastRow: number;
}

/** Liste sayfasını n çalışana göre yeniden kurar. */
export function rebuildListSheet(
  wb: Workbook,
  layout: ListSheetLayout,
  n: number,
  content: ListSheetContent,
): RebuildResult {
  const ws = wb.sheet(layout.sheetName);
  if (!ws) throw templateError(layout.sheetName, 'sayfa bulunamadı');

  const { firstDataRow, styleRow, footer } = layout;
  if (!ws._rows[styleRow]) throw templateError(layout.sheetName, `${styleRow}. satır (örnek satır) yok`);

  const lastData = firstDataRow + n - 1;
  const footerStartRow = footer ? firstDataRow + n : null;
  const footerCellList = footerStartRow !== null && content.footerCells ? content.footerCells(footerStartRow) : [];

  // 1. Örnek satırın ve imza bloğunun kopyasını al, şablonun beklenen yapıda olduğunu doğrula
  const proto = snapshotRow(ws, styleRow);
  assertFormulaColumnsCovered(layout.sheetName, proto, content.formulaColumns);
  const footerRows: RowSnapshot[] = [];
  if (footer) {
    for (let r = footer.fromRow; r <= footer.toRow; r++) footerRows.push(snapshotRow(ws, r));
    const covered = new Set<string>(footer.droppedFormulaCells);
    for (const fc of footerCellList) covered.add(`${fc.column}${footer.fromRow + fc.rowOffset}`);
    assertFooterFormulasCovered(layout.sheetName, footerRows, covered);
  }

  // 2. Örnek satırdan itibaren her şeyi sil
  deleteRowsFrom(ws, firstDataRow);

  // 3. Çalışan satırları
  for (let i = 0; i < n; i++) {
    const r = firstDataRow + i;
    writeRowFromSnapshot(ws, r, proto);
    content.fillRow(ws, r, i);
  }

  // 4. İmza bloğu son çalışanın hemen altına
  if (footerStartRow !== null) {
    footerRows.forEach((snap, k) => writeRowFromSnapshot(ws, footerStartRow + k, snap));
    for (const fc of footerCellList) {
      const cell = ws.cell(`${fc.column}${footerStartRow + fc.rowOffset}`);
      if (fc.formula !== undefined) cell.formula(fc.formula);
      else cell.value(fc.value);
    }
  }

  const plan: RowPlan = {
    firstDataRow,
    lastDataRow: lastData,
    footer: footer && footerStartRow !== null
      ? { fromRow: footer.fromRow, toRow: footer.toRow, shift: footerStartRow - footer.fromRow }
      : null,
  };

  relocateMerges(ws, plan);
  remapConditionalFormats(ws, plan);
  remapDataValidations(ws, plan);
  removeRawNodes(ws, ['autoFilter', 'sortState']);
  clearManualRowBreaks(ws);
  resetView(ws, firstDataRow);

  const lastRow = footer && footerStartRow !== null
    ? footerStartRow + (footer.toRow - footer.fromRow)
    : Math.max(lastData, layout.headerRow);

  if (layout.autoFilterColumns) {
    const [from, to] = layout.autoFilterColumns;
    ws.autoFilter(ws.range(`${from}${layout.headerRow}:${to}${Math.max(lastData, layout.headerRow)}`));
  }

  wb.scopedDefinedName(ws, '_xlnm.Print_Area', ws.range(`A1:${layout.lastPrintColumn}${lastRow}`));
  wb.scopedDefinedName(ws, '_xlnm.Print_Titles', ws.row(layout.headerRow).address({ includeSheetName: true, anchored: true }));

  return { footerStartRow, lastRow };
}

/** İmza bloğundaki formül hücrelerinin hepsinin ya üretildiğini ya da bilerek
    bırakıldığını doğrular. */
export function assertFooterFormulasCovered(
  sheetName: string,
  footerRows: readonly RowSnapshot[],
  covered: ReadonlySet<string>,
): void {
  for (const snap of footerRows) {
    for (const c of snap.cells) {
      if (c.formula === undefined) continue;
      const addr = `${numberToColumn(c.column)}${snap.rowNumber}`;
      if (!covered.has(addr)) throw templateError(sheetName, `${addr} hücresindeki formül tanınmıyor`);
    }
  }
}
