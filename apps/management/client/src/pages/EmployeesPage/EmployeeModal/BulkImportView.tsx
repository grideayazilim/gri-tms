import { useState, useRef, useEffect } from 'react';
// xlsx (CVE-2023-30533) kaldırıldı; read-excel-file ile değiştirildi
import readXlsxFile from 'read-excel-file';
import { FiUploadCloud, FiCheckCircle, FiInfo, FiLoader } from 'react-icons/fi';
import type { BulkImportResult } from '@timesheet/shared';
import * as importService from '../../../api/importService';
import type { BulkEmployeeInput } from '../../../api/importService';
import { useToast } from '../../../components/ToastBar/useToast';

// ── Smart Column Mapping ──────────────────────────────────────────────────────

const COLUMN_MAP: Record<string, string[]> = {
  tcNo: ['tc', 'kimlik', 'tc no', 'tc kimlik', 'tc nk', 'tckn'],
  fullName: ['ad soyad', 'isim soyisim', 'ad', 'isim', 'çalışan', 'ogrenci', 'öğrenci', 'adsoy'],
  programNo: ['program no', 'program numarası', 'program numarasi', 'programno', 'proje no'],
  locationName: ['yerleşke', 'yerleske', 'şantiye', 'santiye', 'lokasyon', 'yer'],
  unitName: ['birim', 'departman', 'bölüm', 'bolum', 'kısım', 'kisim'],
  startDate: ['giriş', 'işe giriş', 'giriş tarihi', 'baslangic', 'başlangıç', 'tarih'],
  endDate: ['çıkış', 'işten çıkış', 'çıkış tarihi', 'bitis', 'bitiş'],
  ibanNo: ['iban', 'iban no', 'hesap', 'hesap no'],
  phoneNo: ['telefon', 'tel', 'tel no', 'phone', 'gsm', 'cep', 'cep tel', 'cep telefonu', 'telefon no'],
};

// En uzun eşleşen takma ad kazanır: "Birim Adı" başlığı "ad" ile değil "birim" ile eşleşir
function getFieldKey(header: string): string | null {
  const lower = header.toLowerCase().trim();
  const lowerTr = header.toLocaleLowerCase('tr-TR').trim();
  let bestKey: string | null = null;
  let bestLength = 0;
  for (const [key, aliases] of Object.entries(COLUMN_MAP)) {
    for (const alias of aliases) {
      const matches = lower.includes(alias.toLowerCase()) || lowerTr.includes(alias.toLocaleLowerCase('tr-TR'));
      if (matches && alias.length > bestLength) {
        bestKey = key;
        bestLength = alias.length;
      }
    }
  }
  return bestKey;
}

const ACCEPTED_EXTENSIONS = ['.xlsx', '.xls'];

function hasFiles(dataTransfer: DataTransfer | null): boolean {
  return Array.from(dataTransfer?.types ?? []).includes('Files');
}

function isExcelFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function formatExcelDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().split('T')[0] ?? null;
  return String(val);
}

// ── Internal Sub-components ──────────────────────────────────────────────────

const ProgressOverlay = ({ current, total }: { current: number; total: number }) => {
  const percent = total > 0 ? Math.round((current / total) * 100) : 0;
  return (
    <div className="import-overlay">
      <div className="import-overlay__card">
        <div className="import-overlay__spinner">
          <FiLoader className="spin" />
        </div>
        <h3>Veriler Aktarılıyor</h3>
        <p>Lütfen işlem tamamlanana kadar sayfayı kapatmayın.</p>
        <div className="import-overlay__progress">
          <div className="progress-text">
            <span>İşleniyor...</span>
            <span>{current} / {total}</span>
          </div>
          <div className="progress-bar">
            <div className="progress-fill" style={{ width: `${percent}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
};

const ReportModal = ({ report, onRestart, onClose }: {
  report: BulkImportResult;
  onRestart: () => void;
  onClose: () => void;
}) => {
  const MAX_DISPLAY = 30;
  const successes = report.successes || [];
  const displaySuccesses = successes.slice(0, MAX_DISPLAY);
  const truncatedSuccessesCount = successes.length - MAX_DISPLAY;

  const skippedCount = report.skipped?.length ?? 0;

  const failures = report.failures || [];
  const displayFailures = failures.slice(0, MAX_DISPLAY);
  const truncatedFailuresCount = failures.length - MAX_DISPLAY;

  const createdLocations = report.createdLocations || [];
  const createdUnits = report.createdUnits || [];

  return (
    <div className="import-report">
      <div className="import-report__header">
        <FiCheckCircle className="success-icon" />
        <h2>İçe Aktarma Tamamlandı</h2>
      </div>
      <div className="import-report__stats">
        <div className="stat-card success">
          <span className="stat-value">{report.successCount}</span>
          <span className="stat-label">Başarıyla Eklendi</span>
        </div>
        {skippedCount > 0 && (
          <div className="stat-card skipped">
            <span className="stat-value">{skippedCount}</span>
            <span className="stat-label">Zaten Kayıtlı</span>
          </div>
        )}
        <div className="stat-card failure">
          <span className="stat-value">{report.failures.length}</span>
          <span className="stat-label">Hatalı Satır</span>
        </div>
      </div>

      <div className="import-report__details">
        {(createdLocations.length > 0 || createdUnits.length > 0) && (
          <div className="import-report__section import-report__created">
            <h3>Oluşturulan Yerleşke ve Birimler</h3>
            <div className="success-list">
              {createdLocations.map((loc, i) => (
                <div key={`location-${i}`} className="success-item">
                  <span className="success-row">Yerleşke</span>
                  <span className="success-name">{loc.name}</span>
                  <span className="created-detail">Program No: {loc.programNo}</span>
                </div>
              ))}
              {createdUnits.map((unit, i) => (
                <div key={`unit-${i}`} className="success-item">
                  <span className="success-row">Birim</span>
                  <span className="success-name">{unit.name}</span>
                  <span className="created-detail">{unit.locationName}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {successes.length > 0 && (
          <div className="import-report__section import-report__successes">
            <h3>Eklenen Çalışanlar</h3>
            <div className="success-list">
              {displaySuccesses.map((suc, i) => (
                <div key={i} className="success-item">
                  <span className="success-row">Satır {suc.row}</span>
                  <span className="success-name">{suc.name}</span>
                </div>
              ))}
              {truncatedSuccessesCount > 0 && (
                <div className="truncated-info">
                  ... ve {truncatedSuccessesCount} diğer çalışan başarıyla eklendi.
                </div>
              )}
            </div>
          </div>
        )}

        {failures.length > 0 && (
          <div className="import-report__section import-report__errors">
            <h3>Hata Detayları</h3>
            <div className="error-list">
              {displayFailures.map((err, i) => (
                <div key={i} className="error-item">
                  <span className="error-row">Satır {err.row}</span>
                  <span className="error-name">{err.name}</span>
                  <span className="error-msg">{err.error}</span>
                </div>
              ))}
              {truncatedFailuresCount > 0 && (
                <div className="truncated-info">
                  ... ve {truncatedFailuresCount} diğer satırda hata oluştu.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="import-report__actions">
        <button className="btn btn--secondary" onClick={onRestart}>Yeni Dosya Yükle</button>
        <button className="btn btn--secondary" onClick={onClose}>Vazgeç</button>
      </div>
    </div>
  );
};

// ── Ana Bileşen ──────────────────────────────────────────────────────────────

interface BulkImportViewProps {
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
  onImportSuccess?: () => void;
}

const BulkImportView = ({ onClose, onBusyChange, onImportSuccess }: BulkImportViewProps) => {
  const toast = useToast();
  const [importStatus, setImportStatus] = useState<'idle' | 'importing' | 'done'>('idle');
  const [importProgress, setImportProgress] = useState({ current: 0, total: 0 });
  const [importReport, setImportReport] = useState<BulkImportResult | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const setStatus = (status: 'idle' | 'importing' | 'done') => {
    setImportStatus(status);
    onBusyChange(status !== 'idle');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    e.target.value = '';
  };

  /* Kutu dışına bırakılan dosyayı tarayıcı açar ya da indirir; görünüm açıkken pencere
     genelinde engellenir. Kutunun kendi olayları React'ta daha önce işlenir. */
  useEffect(() => {
    const preventFileOpen = (e: DragEvent) => {
      if (hasFiles(e.dataTransfer)) e.preventDefault();
    };
    window.addEventListener('dragover', preventFileOpen);
    window.addEventListener('drop', preventFileOpen);
    return () => {
      window.removeEventListener('dragover', preventFileOpen);
      window.removeEventListener('drop', preventFileOpen);
    };
  }, []);

  // Yalnızca "kopyala"ya izin veren kaynaklarda (indirilenler, Outlook eki) bırakma engellenmesin diye
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragging) setIsDragging(true);
  };

  // Alt öğelere geçerken de dragleave tetiklenir; yalnızca kutudan gerçekten çıkınca kapatılır
  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (!file) {
      toast({ type: 'error', message: 'Bırakılan öğe bir dosya değil. Excel dosyasını klasörden sürükleyip bırakın.' });
      return;
    }
    if (!isExcelFile(file)) {
      toast({ type: 'error', message: 'Yalnızca Excel dosyası (.xlsx, .xls) yüklenebilir.' });
      return;
    }
    setSelectedFile(file);
  };

  const startImport = async () => {
    if (!selectedFile) return;
    setStatus('importing');
    setImportProgress({ current: 0, total: 0 });

    try {
      const rows = await readXlsxFile(selectedFile);

      if (rows.length < 2) throw new Error('Dosya boş veya başlık satırı eksik.');

      const firstRow = rows[0];
      if (!Array.isArray(firstRow)) throw new Error('Başlık satırı okunamadı.');
      const headers = firstRow.map((h) => String(h ?? ''));
      const mapping: Record<string, number> = {};
      headers.forEach((h, idx) => {
        const key = getFieldKey(h);
        if (key) mapping[key] = idx;
      });

      if (
        mapping.tcNo === undefined ||
        mapping.fullName === undefined ||
        mapping.locationName === undefined ||
        mapping.unitName === undefined ||
        mapping.startDate === undefined ||
        mapping.ibanNo === undefined
      ) {
        throw new Error('Gerekli sütunlar bulunamadı (TC No, Ad Soyad, Yerleşke, Birim, İşe Giriş, IBAN).');
      }

      const employeesData: BulkEmployeeInput[] = [];
      // Boş satırlar atlandığı için her kaydın Excel'deki satır numarası ayrıca tutulur
      const excelRowNumbers: number[] = [];
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || !Array.isArray(row) || !row.some((cell) => cell !== null && cell !== '')) continue;
        excelRowNumbers.push(i + 1);
        // Çalışan adı, yerleşke ve birim adları büyük harfle kaydedilir (resmi belge gereği)
        employeesData.push({
          tcNo: String(row[mapping.tcNo] ?? '').trim(),
          fullName: String(row[mapping.fullName] ?? '').trim().toLocaleUpperCase('tr-TR'),
          locationName: String(row[mapping.locationName] ?? '').trim().toLocaleUpperCase('tr-TR'),
          programNo: mapping.programNo !== undefined ? String(row[mapping.programNo] ?? '').trim() || null : null,
          unitName: String(row[mapping.unitName] ?? '').trim().toLocaleUpperCase('tr-TR') || null,
          ibanNo: mapping.ibanNo !== undefined ? String(row[mapping.ibanNo] ?? '').trim() || null : null,
          phoneNo: mapping.phoneNo !== undefined ? String(row[mapping.phoneNo] ?? '').trim() || null : null,
          startDate: mapping.startDate !== undefined ? formatExcelDate(row[mapping.startDate]) : null,
          endDate: mapping.endDate !== undefined ? formatExcelDate(row[mapping.endDate]) : null,
        });
      }

      setImportProgress({ current: 0, total: employeesData.length });

      const CHUNK_SIZE = 200;
      let finalSuccessCount = 0;
      let finalSuccesses: NonNullable<BulkImportResult['successes']> = [];
      let finalFailures: BulkImportResult['failures'] = [];
      let finalSkipped: NonNullable<BulkImportResult['skipped']> = [];
      let finalCreatedLocations: NonNullable<BulkImportResult['createdLocations']> = [];
      let finalCreatedUnits: NonNullable<BulkImportResult['createdUnits']> = [];

      for (let i = 0; i < employeesData.length; i += CHUNK_SIZE) {
        const chunk = employeesData.slice(i, i + CHUNK_SIZE);
        // Sunucu satırı parça içindeki sıradan (index + 2) hesaplar; Excel'deki gerçek satıra çevrilir
        const toExcelRows = <T extends { row: number }>(items: T[]): T[] =>
          items.map((item) => ({ ...item, row: excelRowNumbers[i + item.row - 2] ?? item.row }));
        const res = await importService.bulkImportEmployees({ employees: chunk });
        if (res.success && res.data) {
          finalSuccessCount += res.data.successCount;
          finalFailures = [...finalFailures, ...toExcelRows(res.data.failures)];
          if (res.data.successes) {
            finalSuccesses = [...finalSuccesses, ...toExcelRows(res.data.successes)];
          }
          if (res.data.skipped) {
            finalSkipped = [...finalSkipped, ...toExcelRows(res.data.skipped)];
          }
          if (res.data.createdLocations) {
            finalCreatedLocations = [...finalCreatedLocations, ...res.data.createdLocations];
          }
          if (res.data.createdUnits) {
            finalCreatedUnits = [...finalCreatedUnits, ...res.data.createdUnits];
          }
        }
        setImportProgress((prev) => ({
          ...prev,
          current: Math.min(i + CHUNK_SIZE, employeesData.length),
        }));
      }

      setImportReport({
        successCount: finalSuccessCount,
        successes: finalSuccesses,
        failures: finalFailures,
        skipped: finalSkipped,
        createdLocations: finalCreatedLocations,
        createdUnits: finalCreatedUnits,
      });
      setStatus('done');
      if (finalSuccessCount > 0 && onImportSuccess) {
        onImportSuccess();
      }
    } catch (err: unknown) {
      /* httpClient'ın ApiError'ı bir Error sınıfı olduğu için sunucu mesajı
         buradan geçer; fallback yalnızca yerel dosya okuma hataları içindir. */
      const message = err instanceof Error
        ? err.message
        : 'Dosya okunamadı. Excel dosyasının bozuk olmadığından emin olun.';
      toast({ type: 'error', message });
      setStatus('idle');
    }
  };

  const resetImport = () => {
    setImportReport(null);
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    setStatus('idle');
  };

  if (importStatus === 'importing') {
    return <ProgressOverlay {...importProgress} />;
  }

  if (importStatus === 'done' && importReport) {
    return <ReportModal report={importReport} onRestart={resetImport} onClose={onClose} />;
  }

  return (
    <div
      className={`upload-box ${isDragging ? 'upload-box--dragging' : ''}`}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="upload-box__content">
        {!selectedFile ? (
          <>
            <FiUploadCloud className="upload-icon" />
            <h3>Excel Dosyası Yükle</h3>
            <p>Toplu eklemek istediğiniz öğrenci/çalışan listesini buraya sürükleyip bırakın ya da dosya seçin.</p>
            <div className="import-info-banner">
              <FiInfo />
              <p>
                Sistem Excel sütunlarını otomatik tanır.{' '}
                <strong>TC, Ad Soyad, Yerleşke, Birim, İşe Giriş ve IBAN</strong>{' '}
                sütunları zorunludur. <strong>Program No</strong>, <strong>Telefon No</strong> ve{' '}
                <strong>İşten Çıkış</strong> sütunları ise isteğe bağlıdır. Sistemde olmayan
                yerleşke ve birimler otomatik oluşturulur.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              id="excel-upload"
              accept={ACCEPTED_EXTENSIONS.join(',')}
              className="file-input-hidden"
              onChange={handleFileUpload}
            />
            <label htmlFor="excel-upload" className="btn upload-btn">
              Dosya Seç
            </label>
          </>
        ) : (
          <div className="selected-file-area">
            <FiCheckCircle className="file-ready-icon" />
            <div className="file-info">
              <span className="file-name">{selectedFile.name}</span>
              <span className="file-size">{(selectedFile.size / 1024).toFixed(1)} KB</span>
            </div>
            <div className="file-actions">
              <button className="btn btn--secondary" onClick={() => setSelectedFile(null)}>
                Dosyayı Değiştir
              </button>
              <button className="btn btn--secondary" onClick={onClose}>
                Vazgeç
              </button>
              <button className="btn" onClick={() => void startImport()}>
                İşlemi Başlat
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default BulkImportView;
