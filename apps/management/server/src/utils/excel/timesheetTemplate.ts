/* ========================================================================
   MAAŞ TABLOSU ŞABLON DÜZENİ VE FORMÜLLERİ

   timesheet_template.xlsm memurlardan alınan orijinal dosyadır ve olduğu gibi
   bırakılır. Şablonda her liste sayfasında hazır çizilmiş sabit sayıda satır
   ve altında sabit bir imza bloğu vardı; bu yüzden yerleşke başına en fazla
   390 çalışan basılabiliyordu. Artık her export'ta:

     1. Şablondaki bir veri satırı "örnek satır" olarak okunur (stil, yükseklik,
        sabit değerler), imza bloğu da aynı şekilde okunur.
     2. Örnek satırdan itibaren tüm satırlar silinir.
     3. Her çalışan için örnek satırın kopyası yazılır; formüller aşağıdaki
        fonksiyonlarla, şablondaki formüllerin BİREBİR aynısı olarak üretilir.
     4. İmza bloğu son çalışanın hemen altına taşınır.

   Bu dosyadaki formül metinleri şablondan kopyalanmıştır. Tek fark, şablonda
   sabit olan arama aralığı sonlarının (ör. $D$700) çalışan sayısı aralığı
   aştığında büyütülmesidir; küçük yerleşkelerde formül metni şablonla aynıdır.
   tests/unit/utils/excel/timesheetTemplate.test.ts bunu gerçek şablon
   dosyasıyla karşılaştırarak doğrular.
   ======================================================================== */

export const SHEET = {
  VERILER: 'VERİLER',
  ISCI: 'İşçi Bilgileri',
  PUANTAJ: 'Puantaj',
  BORDRO: 'MAAŞ BORDROSU',
  BANKA: 'banka listesi son',
} as const;

export interface FooterLayout {
  /** Şablonda imza bloğunun ilk satırı (veriden sonra gelen ilk görünür satır). */
  fromRow: number;
  /** Şablonda imza bloğunun son satırı. */
  toRow: number;
  /** Şablonun bu bloğunda anlamsız olduğu için taşınmayan formül hücreleri
      (stilleri taşınır, formülleri taşınmaz). */
  droppedFormulaCells: readonly string[];
}

export interface ListSheetLayout {
  sheetName: string;
  /** Sütun başlıklarının satırı: filtre buradan başlar, her basılı sayfada tekrar eder. */
  headerRow: number;
  /** Çıktıda ilk çalışanın satırı (şablonda da veri bloğunun ilk satırı). */
  firstDataRow: number;
  /** Biçimi (stil, yükseklik, sabit değerler) her çalışan satırına kopyalanan
      şablon satırı. Şablonun veri satırlarında her sütunun en çok kullanılan
      biçimini taşıyan satır seçildi. */
  styleRow: number;
  /** Baskı alanının son sütunu. */
  lastPrintColumn: string;
  /** Otomatik filtrenin sütunları; null ise sayfada filtre yok. */
  autoFilterColumns: readonly [string, string] | null;
  footer: FooterLayout | null;
}

export const ISCI_LAYOUT: ListSheetLayout = {
  sheetName: SHEET.ISCI,
  headerRow: 1,
  firstDataRow: 2,
  // 2. satırda M sütunu beyaz, şablonun diğer satırlarının çoğunda açık gri;
  // 3. satır her sütunda çoğunluğun biçimini taşıyor.
  styleRow: 3,
  lastPrintColumn: 'V',
  autoFilterColumns: ['A', 'S'],
  footer: null,
};

export const PUANTAJ_LAYOUT: ListSheetLayout = {
  sheetName: SHEET.PUANTAJ,
  headerRow: 8,
  firstDataRow: 9,
  styleRow: 9,
  lastPrintColumn: 'AK',
  autoFilterColumns: ['A', 'AM'],
  // 454 boş ara satır, 455-459 HAZIRLAYAN / KONTROL EDEN / ONAYLAYAN
  footer: { fromRow: 454, toRow: 459, droppedFormulaCells: [] },
};

export const BORDRO_LAYOUT: ListSheetLayout = {
  sheetName: SHEET.BORDRO,
  headerRow: 3,
  firstDataRow: 4,
  styleRow: 4,
  lastPrintColumn: 'V',
  autoFilterColumns: ['C', 'V'],
  // 453 ince ara satır, 454 TOPLAM, 457-461 imza bloğu.
  // L453/O453 (=K453, =N453) kendi boş satırına bakan artık formüllerdir.
  footer: { fromRow: 453, toRow: 461, droppedFormulaCells: ['L453', 'O453'] },
};

export const BANKA_LAYOUT: ListSheetLayout = {
  sheetName: SHEET.BANKA,
  headerRow: 2,
  firstDataRow: 3,
  styleRow: 3,
  lastPrintColumn: 'G',
  autoFilterColumns: null,
  // 393 TOPLAM, 395-399 imza bloğu.
  // A393-C393 TOPLAM satırında 290. satırdaki kişiye bakan artık formüllerdir.
  footer: { fromRow: 393, toRow: 399, droppedFormulaCells: ['A393', 'B393', 'C393'] },
};

export const LIST_LAYOUTS: readonly ListSheetLayout[] = [ISCI_LAYOUT, PUANTAJ_LAYOUT, BORDRO_LAYOUT, BANKA_LAYOUT];

/* Şablondaki arama aralıklarının sabit son satırları. Çalışan sayısı bu
   aralığı aşarsa aralık son çalışana kadar büyütülür, aşmazsa şablondaki
   değer aynen kalır. */
const TEMPLATE_RANGE_END = {
  puantajToIsci: 700,
  bordroToIsci: 700,
  bankaToIsci: 750,
  bankaToBordro: 573,
  isciCountIf: 501,
} as const;

const ISCI_REF = `'${SHEET.ISCI}'`;
const BORDRO_REF = `'${SHEET.BORDRO}'`;

/** n çalışanlı çıktıda bir sayfanın son veri satırı (n = 0 ise ilk veri satırından bir önceki satır). */
export function lastDataRow(layout: ListSheetLayout, n: number): number {
  return layout.firstDataRow + n - 1;
}

function rangeEnd(templateEnd: number, layout: ListSheetLayout, n: number): number {
  return Math.max(templateEnd, lastDataRow(layout, n));
}

/** Aynı çalışanın başka bir sayfadaki satırı (sayfalar aynı sırayla doldurulur). */
function sameEmployeeRow(row: number, from: ListSheetLayout, to: ListSheetLayout): number {
  return row - from.firstDataRow + to.firstDataRow;
}

export type FormulaMap = Record<string, string>;

// ─── Satır formülleri ────────────────────────────────────────────────────────

/** Puantaj satırı: ad-soyad, TC ve giriş/çıkış tarihi İşçi Bilgileri'nden çekilir.
    AI/AJ (eksik gün / çalışılan gün) burada değil, puantajDayCountFormulas'ta. */
export function puantajRowFormulas(r: number, n: number): FormulaMap {
  const e = rangeEnd(TEMPLATE_RANGE_END.puantajToIsci, ISCI_LAYOUT, n);
  return {
    B: `CONCATENATE(IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},2,FALSE))," ",IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},3,FALSE)))`,
    C: `IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},4,FALSE))`,
    AL: `IF($A${r}="","",IF(VLOOKUP($A${r},${ISCI_REF}!$A$2:$J$${e},9,FALSE)=0,"",VLOOKUP($A${r},${ISCI_REF}!$A$2:$J$${e},9,FALSE)))`,
    AM: `IF($A${r}="","",IF(VLOOKUP($A${r},${ISCI_REF}!$A$2:$J$${e},10,FALSE)=0,"",VLOOKUP($A${r},${ISCI_REF}!$A$2:$J$${e},10,FALSE)))`,
  };
}

/* Gün sayıları. Şablonun kendi AI/AJ formülleri yerine sistem ilk günden beri
   bunları yazıyor (AI = ayın gün sayısı - X sayısı, AJ = X sayısı); maaşa
   giden değer AJ olduğu için bu davranış bilerek aynen korunur. */
export function puantajDayCountFormulas(r: number, daysInMonth: number): FormulaMap {
  return {
    AI: `${daysInMonth}-COUNTIF(D${r}:AH${r},"X")`,
    AJ: `COUNTIF(D${r}:AH${r},"X")`,
  };
}

/** Puantaj başlığındaki toplamlar (8. satır). */
export function puantajHeaderFormulas(n: number): FormulaMap {
  const first = PUANTAJ_LAYOUT.firstDataRow;
  const last = lastDataRow(PUANTAJ_LAYOUT, n);
  if (n === 0) {
    return { AI: 'CONCATENATE("EKSİK GÜN ",0)', AJ: 'CONCATENATE("TOPLAM ",0)' };
  }
  return {
    AI: `CONCATENATE("EKSİK GÜN ",SUM(AI${first}:AI${last}))`,
    AJ: `CONCATENATE("TOPLAM ",SUM(AJ${first}:AJ${last}))`,
  };
}

export function bordroRowFormulas(r: number, n: number): FormulaMap {
  const e = rangeEnd(TEMPLATE_RANGE_END.bordroToIsci, ISCI_LAYOUT, n);
  const i = sameEmployeeRow(r, BORDRO_LAYOUT, ISCI_LAYOUT);
  const p = sameEmployeeRow(r, BORDRO_LAYOUT, PUANTAJ_LAYOUT);
  return {
    A: `IF(${ISCI_REF}!A${i}="","",${ISCI_REF}!A${i})`,
    B: `IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},4,FALSE))`,
    C: `CONCATENATE(IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},2,FALSE))," ",IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},3,FALSE)))`,
    D: `IF($A${r}="","",VERİLER!$C$5)`,
    E: `IF($A${r}="","",Puantaj!AJ${p})`,
    F: `IFERROR(ROUND(D${r}*E${r},2),0)`,
    H: `ROUND(T${r}*0.045,3)`,
    I: `ROUND(F${r}*0.01,2)`,
    J: `IF(F${r}>VERİLER!$C$7,${ISCI_REF}!M${i}+(F${r}-VERİLER!$C$7),0)`,
    K: `IF(VERİLER!$C$11>0,ROUND(J${r}*0.15,2),0)`,
    L: `K${r}`,
    M: `K${r}-L${r}`,
    N: `F${r}*0.00759`,
    O: `N${r}`,
    P: `N${r}-O${r}`,
    R: `ROUND(H${r}+I${r},2)`,
    S: `ROUND(F${r},3)`,
    T: `F${r}`,
    U: `ROUND(VERİLER!$F$9*T${r},3)`,
    V: `T${r}+U${r}+H${r}+I${r}`,
  };
}

export function bankaRowFormulas(r: number, n: number): FormulaMap {
  const e = rangeEnd(TEMPLATE_RANGE_END.bankaToIsci, ISCI_LAYOUT, n);
  const eb = rangeEnd(TEMPLATE_RANGE_END.bankaToBordro, BORDRO_LAYOUT, n);
  const i = sameEmployeeRow(r, BANKA_LAYOUT, ISCI_LAYOUT);
  return {
    A: `${ISCI_REF}!A${i}`,
    B: `IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},4,FALSE))`,
    C: `CONCATENATE(IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},2,FALSE))," ",IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$D$${e},3,FALSE)))`,
    F: `IF($A${r}="","",VLOOKUP($A${r},${ISCI_REF}!$A$2:$F$${e},6,FALSE))`,
    G: `IF($A${r}="","",VLOOKUP($A${r},${BORDRO_REF}!$A$4:$V$${eb},17,FALSE))`,
  };
}

export function isciRowFormulas(r: number, n: number): FormulaMap {
  const e = rangeEnd(TEMPLATE_RANGE_END.isciCountIf, ISCI_LAYOUT, n);
  return {
    V: `COUNTIF($B$2:$B$${e},D${r})`,
  };
}

// ─── Alt bölüm (TOPLAM) formülleri ───────────────────────────────────────────

export interface FooterCell {
  /** İmza bloğunun ilk satırına göre satır farkı. */
  rowOffset: number;
  column: string;
  formula?: string;
  value?: number;
}

const BORDRO_TOTAL_COLUMNS = ['E', 'F', 'G', 'H', 'I', 'J', 'K', 'M', 'N', 'P', 'Q', 'S', 'T', 'U', 'V'] as const;

/* Toplamlar son çalışana kadar toplanır. Çalışan yoksa formül yerine 0 yazılır:
   boş bir aralık (ör. SUM(G3:G2)) Excel'de ters çevrilip TOPLAM satırının
   kendisini kapsayabilir ve döngüsel başvuru olur. */
export function footerCells(layout: ListSheetLayout, n: number, footerStartRow: number): FooterCell[] {
  const first = layout.firstDataRow;
  const last = lastDataRow(layout, n);

  if (layout === BORDRO_LAYOUT) {
    const totalRow = footerStartRow + 1;
    return [
      ...BORDRO_TOTAL_COLUMNS.map((c): FooterCell => (n === 0
        ? { rowOffset: 1, column: c, value: 0 }
        : { rowOffset: 1, column: c, formula: `ROUND(SUM(${c}${first}:${c}${last}),2)` })),
      { rowOffset: 1, column: 'R', formula: `H${totalRow}+I${totalRow}` },
    ];
  }

  if (layout === BANKA_LAYOUT) {
    return [n === 0
      ? { rowOffset: 0, column: 'G', value: 0 }
      : { rowOffset: 0, column: 'G', formula: `SUM(G${first}:G${last})` }];
  }

  return [];
}
