/* xlsx-populate 1.21.0 için kullandığımız kadarının tipleri.

   Alt çizgiyle başlayan üyeler kütüphanenin iç alanlarıdır (public API'de
   satır silme, stil kopyalama, koşullu biçim aralığı değiştirme yok). Yalnızca
   src/utils/excel/listSheet.ts içinden kullanılırlar; kütüphane sürümü
   değişirse tests/unit/utils/excel/xlsxPopulateVersion.test.ts kırılır ve bu
   alanların yeniden doğrulanması gerekir. */
declare module 'xlsx-populate' {
  namespace XlsxPopulate {
    /** Kütüphanenin XML ağacındaki bir düğüm. */
    interface XmlNode {
      name: string;
      attributes: Record<string, string | number | undefined>;
      children: (XmlNode | string | undefined)[];
    }

    interface Cell {
      value(): unknown;
      value(v: unknown): this;
      formula(): string | undefined;
      formula(f: string): this;
      style(name: string, value: unknown): this;
      columnNumber(): number;
      /** İç alan: hücrenin stil (xf) numarası. */
      _styleId?: number | string | undefined;
    }

    interface Row {
      cell(index: number | string): Cell;
      hidden(value?: boolean): boolean | this;
      rowNumber(): number;
      address(opts?: { includeSheetName?: boolean; anchored?: boolean }): string;
      /** İç alan: <row> düğümü. */
      _node: XmlNode;
      /** İç alan: sütun numarasına göre seyrek hücre dizisi. */
      _cells: (Cell | undefined)[];
    }

    interface Column {
      width(w: number): this;
      hidden(h: boolean): this;
    }

    interface Range {
      address(opts?: { includeSheetName?: boolean; anchored?: boolean }): string;
    }

    interface PageBreaks {
      readonly count: number;
      remove(index: number): this;
    }

    interface Sheet {
      name(): string;
      cell(address: string): Cell;
      row(index: number): Row;
      column(col: string): Column;
      range(address: string): Range;
      autoFilter(range: Range): this;
      merged(address: string, merged: boolean): this;
      horizontalPageBreaks(): PageBreaks;
      /** İç alan: satır numarasına göre seyrek satır dizisi. */
      _rows: (Row | undefined)[];
      /** İç alan: <worksheet> düğümü (koşullu biçim, görünüm vb. ham düğümler). */
      _node: XmlNode;
      /** İç alan: birleştirilmiş hücreler, adrese göre. */
      _mergeCells: Record<string, XmlNode>;
      /** İç alan: veri doğrulamaları, sqref'e göre. */
      _dataValidations: Record<string, XmlNode>;
    }

    interface Workbook {
      sheet(name: string): Sheet | undefined;
      sheets(): Sheet[];
      deleteSheet(name: string): void;
      outputAsync(): Promise<Buffer>;
      /** Sayfa kapsamlı tanımlı ad. Range ya da adres metni verilirse ayarlar. */
      scopedDefinedName(sheet: Sheet, name: string, refersTo?: Range | string): Range | undefined;
      /** İç alan: <workbook> düğümü (tanımlı adlar). */
      _node: XmlNode;
    }

    function fromFileAsync(path: string): Promise<Workbook>;
    function fromDataAsync(data: Buffer | ArrayBuffer | Uint8Array): Promise<Workbook>;
  }

  export = XlsxPopulate;
}
