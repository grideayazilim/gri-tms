import { render, screen, waitFor, fireEvent, act, createEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import BulkImportView from './BulkImportView';
import { ApiError } from '../../../api/httpClient';

/*
  BulkImportView Testleri
  - Başlangıç ekranı render
  - Dosya seçme ve gösterim
  - Dosya iptal etme
  - Import başlat butonu
  - Zorunlu sütun eksik hatası
  - Başarılı import → rapor ekranı
  - Hatalı import → rapor hataları
  - Progress overlay
*/

const mockToast = vi.fn();

vi.mock('../../../components/ToastBar/useToast', () => ({
  useToast: () => mockToast,
}));

const mockBulkImport = vi.fn();

vi.mock('../../../api/importService', () => ({
  bulkImportEmployees: (...args: unknown[]) => mockBulkImport(...args),
}));

const mockReadXlsxFile = vi.fn();

vi.mock('read-excel-file', () => ({
  default: (...args: unknown[]) => mockReadXlsxFile(...args),
}));

const xlsxFile = new File(['dummy'], 'test-data.xlsx', {
  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
});

// Simulates File.arrayBuffer()
Object.defineProperty(xlsxFile, 'arrayBuffer', {
  value: () => Promise.resolve(new ArrayBuffer(8)),
});

function validWorkbook() {
  mockReadXlsxFile.mockResolvedValue([
    ['tc', 'ad soyad', 'yerleşke', 'birim', 'işe giriş', 'iban', 'telefon'],
    ['11111111111', 'Ali Veli', 'Merkez', 'Kantin', '2024-01-01', 'TR12 0001 0017 0000 0123 4567 89', '05551234567'],
  ]);
}

describe('BulkImportView Bileşeni', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBulkImport.mockResolvedValue({ success: true, data: { successCount: 1, failures: [] } });
  });

  it('dosya yükleme ekranı başarıyla render edilmeli', () => {
    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    expect(screen.getByText('Excel Dosyası Yükle')).toBeInTheDocument();
    expect(screen.getByText('Dosya Seç')).toBeInTheDocument();
  });

  it('zorunlu sütun bilgileri gösterilmeli', () => {
    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    expect(screen.getByText(/TC, Ad Soyad, Yerleşke, Birim, İşe Giriş ve IBAN/)).toBeInTheDocument();
  });

  it('dosya seçildiğinde arayüz seçilen dosyayı göstermeli', async () => {
    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);

    await waitFor(() => {
      expect(screen.getByText('test-data.xlsx')).toBeInTheDocument();
    });

    expect(screen.getByText('İşlemi Başlat')).toBeInTheDocument();
  });

  it('"Vazgeç" butonuna basınca modal kapanmalı', async () => {
    const onClose = vi.fn();
    render(<BulkImportView onClose={onClose} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);

    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));

    expect(onClose).toHaveBeenCalled();
  });

  // Dosya değiştirme görünür bir düğmedir, küçük punto bir bağlantı değil
  it('"Dosyayı Değiştir" tıklanınca dosya seçimi sıfırlanmalı', async () => {
    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);

    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Dosyayı Değiştir' }));

    expect(screen.getByText('Excel Dosyası Yükle')).toBeInTheDocument();
  });

  it('dosya seçimi sonrası boyut bilgisi gösterilmeli', async () => {
    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);

    await waitFor(() => {
      expect(screen.getByText(/KB/)).toBeInTheDocument();
    });
  });

  it('telefon sütunu olmadan da başarılı import yapılabilmeli', async () => {
    mockReadXlsxFile.mockResolvedValue([
      ['tc', 'ad soyad', 'yerleşke', 'birim', 'işe giriş', 'iban'],
      ['11111111111', 'Ali Veli', 'Merkez', 'Kantin', '2024-01-01', 'TR120001001700000123456789'],
    ]);
    mockBulkImport.mockResolvedValue({ success: true, data: { successCount: 1, failures: [] } });

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => {
      expect(screen.getByText('İçe Aktarma Tamamlandı')).toBeInTheDocument();
    });
  });

  it('başarılı import sonrası rapor ekranı gösterilmeli', async () => {
    validWorkbook();
    mockBulkImport.mockResolvedValue({ success: true, data: { successCount: 1, failures: [] } });

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => {
      expect(screen.getByText('İçe Aktarma Tamamlandı')).toBeInTheDocument();
    });

    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('başarılı import sonrası "Yeni Dosya Yükle" butonu gösterilmeli', async () => {
    validWorkbook();

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => {
      expect(screen.getByText('Yeni Dosya Yükle')).toBeInTheDocument();
    });
  });

  it('"Yeni Dosya Yükle" butonuna basınca upload box gösterilmeli', async () => {
    validWorkbook();

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => expect(screen.getByText('Yeni Dosya Yükle')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Yeni Dosya Yükle'));

    /* resetImport selectedFile'ı da temizlemeli; aksi halde önceki dosya seçili
       kalır ve kullanıcı aynı dosyayı ikinci kez aktarabilir. */
    expect(screen.getByText('Excel Dosyası Yükle')).toBeInTheDocument();
    expect(screen.queryByText('test-data.xlsx')).not.toBeInTheDocument();
    expect(screen.queryByText('İşlemi Başlat')).not.toBeInTheDocument();
  });

  it('rapor ekranında "Vazgeç" butonu onClose çağırmalı', async () => {
    validWorkbook();
    const onClose = vi.fn();

    render(<BulkImportView onClose={onClose} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => expect(screen.getByText('İçe Aktarma Tamamlandı')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));

    expect(onClose).toHaveBeenCalled();
  });

  it('import hatası varsa rapor hata listesi gösterilmeli', async () => {
    validWorkbook();
    mockBulkImport.mockResolvedValue({
      success: true,
      data: {
        successCount: 0,
        failures: [{ row: 2, name: 'Ali Veli', error: 'TC No geçersiz' }],
      },
    });

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => {
      expect(screen.getByText('Hata Detayları')).toBeInTheDocument();
    });

    expect(screen.getByText('TC No geçersiz')).toBeInTheDocument();
  });

  it('zorunlu sütunlar eksikse hata toast\'ı gösterilmeli', async () => {
    mockReadXlsxFile.mockResolvedValue([
      ['bilinmeyen_kolon'],
      ['veri'],
    ]);

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' }),
      );
    });

    // After error, selectedFile is still set → shows "İşlemi Başlat" button
    expect(screen.getByText('İşlemi Başlat')).toBeInTheDocument();
  });

  it('Excel sayfası yoksa hata toast\'ı gösterilmeli', async () => {
    mockReadXlsxFile.mockResolvedValue([]);

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' }),
      );
    });
  });

  it('onBusyChange true çağrılmalı import başladığında', async () => {
    validWorkbook();
    const onBusyChange = vi.fn();

    // importService'i hiç resolve etmeyen Promise ile dondur
    mockBulkImport.mockImplementation(() => new Promise(() => {}));

    render(<BulkImportView onClose={vi.fn()} onBusyChange={onBusyChange} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    fireEvent.click(screen.getByText('İşlemi Başlat'));

    await waitFor(() => {
      expect(onBusyChange).toHaveBeenCalledWith(true);
    });
  });

  it('başarılı import durumunda onImportSuccess çağrılmalı', async () => {
    validWorkbook();
    mockBulkImport.mockResolvedValue({ success: true, data: { successCount: 1, failures: [] } });
    const onImportSuccess = vi.fn();

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} onImportSuccess={onImportSuccess} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => {
      expect(onImportSuccess).toHaveBeenCalled();
    });
  });

  /* httpClient `ApiError` (bir Error sınıfı) reddeder; bu sayede buradaki
     `err instanceof Error` kontrolü çalışır ve sunucunun net mesajı genel
     "Dosya işlenirken hata oluştu" ile değiştirilmez. */
  describe('sunucu hata mesajı kullanıcıya birebir ulaşır', () => {
    it('ApiError mesajı bildirimde birebir görünür', async () => {
      validWorkbook();
      mockBulkImport.mockRejectedValue(new ApiError('TC No 11 haneli rakam olmalıdır', 400));

      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      const input = document.querySelector('#excel-upload') as HTMLInputElement;
      await userEvent.upload(input, xlsxFile);
      await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByText('İşlemi Başlat'));
      });

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith({
          type: 'error',
          message: 'TC No 11 haneli rakam olmalıdır',
        });
      });
    });

    it('Error olmayan bir hatada yerel okuma mesajı gösterilir', async () => {
      validWorkbook();
      mockBulkImport.mockRejectedValue('beklenmeyen');

      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      const input = document.querySelector('#excel-upload') as HTMLInputElement;
      await userEvent.upload(input, xlsxFile);
      await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByText('İşlemi Başlat'));
      });

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith({
          type: 'error',
          message: 'Dosya okunamadı. Excel dosyasının bozuk olmadığından emin olun.',
        });
      });
    });
  });

  /* Sunucu artık kısmi başarı döndürüyor — 1 hatalı satır 10 geçerli
     satırı engellemiyor; hatalı satır rapor modalında görünmeli. */
  it('kısmi başarıda rapor hem eklenenleri hem hatalı satırı gösterir', async () => {
    validWorkbook();
    mockBulkImport.mockResolvedValue({
      success: true,
      data: {
        successCount: 10,
        successes: [{ row: 2, name: 'ALİ VELİ' }],
        failures: [{ row: 7, name: 'AHMET YILMAZ', error: 'TC No 11 haneli rakam olmalıdır' }],
      },
    });

    render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

    const input = document.querySelector('#excel-upload') as HTMLInputElement;
    await userEvent.upload(input, xlsxFile);
    await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('İşlemi Başlat'));
    });

    await waitFor(() => expect(screen.getByText('İçe Aktarma Tamamlandı')).toBeInTheDocument());

    expect(screen.getByText('10')).toBeInTheDocument();          // eklenen sayısı
    expect(screen.getByText('Satır 7')).toBeInTheDocument();
    expect(screen.getByText('AHMET YILMAZ')).toBeInTheDocument();
    expect(screen.getByText('TC No 11 haneli rakam olmalıdır')).toBeInTheDocument();
  });

  describe('yerleşke ve birim sütunları', () => {
    const startImport = async () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);
      const input = document.querySelector('#excel-upload') as HTMLInputElement;
      await userEvent.upload(input, xlsxFile);
      await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByText('İşlemi Başlat'));
      });
    };

    it('Birim sütunu yoksa hata toast\'ı gösterilmeli', async () => {
      mockReadXlsxFile.mockResolvedValue([
        ['tc', 'ad soyad', 'yerleşke', 'işe giriş', 'iban'],
        ['11111111111', 'Ali Veli', 'Merkez', '2024-01-01', 'TR120001001700000123456789'],
      ]);

      await startImport();

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith({
          type: 'error',
          message: 'Gerekli sütunlar bulunamadı (TC No, Ad Soyad, Yerleşke, Birim, İşe Giriş, IBAN).',
        });
      });
      expect(mockBulkImport).not.toHaveBeenCalled();
    });

    it('başlıklar en uzun eşleşmeyle tanınır ve Program No gönderilir', async () => {
      mockReadXlsxFile.mockResolvedValue([
        ['TC Kimlik No', 'Ad Soyad', 'Yerleşke Adı', 'Yerleşke Program No', 'Birim Adı', 'İşe Giriş Tarihi', 'Çıkış Tarihi', 'IBAN'],
        ['11111111111', 'Ali Veli', 'Merkez', ' 012345 ', 'Kantin', '2024-01-01', '2024-06-30', 'TR120001001700000123456789'],
      ]);

      await startImport();

      await waitFor(() => expect(mockBulkImport).toHaveBeenCalled());
      expect(mockBulkImport.mock.calls[0]?.[0]).toEqual({
        employees: [expect.objectContaining({
          tcNo: '11111111111',
          fullName: 'ALİ VELİ',
          locationName: 'MERKEZ',
          programNo: '012345',
          unitName: 'KANTİN',
          startDate: '2024-01-01',
          endDate: '2024-06-30',
        })],
      });
    });

    it('Program No sütunu yoksa programNo null gönderilir', async () => {
      validWorkbook();

      await startImport();

      await waitFor(() => expect(mockBulkImport).toHaveBeenCalled());
      expect(mockBulkImport.mock.calls[0]?.[0].employees[0].programNo).toBeNull();
    });

    it('parçalardan gelen oluşturulan yerleşke ve birimler raporda birlikte gösterilir', async () => {
      const header = ['tc', 'ad soyad', 'yerleşke', 'birim', 'işe giriş', 'iban'];
      const rows = Array.from({ length: 201 }, (_, i) =>
        [String(10000000000 + i), 'Ali Veli', 'Merkez', 'Kantin', '2024-01-01', 'TR120001001700000123456789']);
      mockReadXlsxFile.mockResolvedValue([header, ...rows]);
      mockBulkImport
        .mockResolvedValueOnce({
          success: true,
          data: {
            successCount: 200,
            failures: [],
            createdLocations: [{ name: 'KUZEY KAMPÜSÜ', programNo: 'KK-0' }],
            createdUnits: [{ locationName: 'KUZEY KAMPÜSÜ', name: 'KANTİN' }],
          },
        })
        .mockResolvedValueOnce({
          success: true,
          data: {
            successCount: 1,
            failures: [],
            createdLocations: [{ name: 'GÜNEY KAMPÜSÜ', programNo: '54321' }],
            createdUnits: [],
          },
        });

      await startImport();

      await waitFor(() => expect(screen.getByText('Oluşturulan Yerleşke ve Birimler')).toBeInTheDocument());
      expect(mockBulkImport).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Program No: KK-0')).toBeInTheDocument();
      expect(screen.getByText('Program No: 54321')).toBeInTheDocument();
      expect(screen.getByText('KANTİN')).toBeInTheDocument();
    });

    it('yeni yerleşke veya birim yoksa oluşturulanlar bölümü gösterilmez', async () => {
      validWorkbook();

      await startImport();

      await waitFor(() => expect(screen.getByText('İçe Aktarma Tamamlandı')).toBeInTheDocument());
      expect(screen.queryByText('Oluşturulan Yerleşke ve Birimler')).not.toBeInTheDocument();
    });
  });

  describe('sürükle-bırak', () => {
    const uploadBox = () => document.querySelector('.upload-box') as HTMLElement;
    const dropFiles = (files: File[]) => fireEvent.drop(uploadBox(), { dataTransfer: { files, types: ['Files'] } });
    const fileTransfer = () => ({ dropEffect: 'none', types: ['Files'] });

    // jsdom'da DragEvent olmadığı için dataTransfer olay oluşturulduktan sonra atanır
    const windowDragEvent = (type: 'dragover' | 'drop', types: string[]) => {
      const event = new Event(type, { cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { types } });
      window.dispatchEvent(event);
      return event;
    };

    // jsdom'da DragEvent olmadığı için relatedTarget olay oluşturulduktan sonra atanır
    const dragLeaveTo = (target: Element) => {
      const event = createEvent.dragLeave(uploadBox());
      Object.defineProperty(event, 'relatedTarget', { value: target });
      fireEvent(uploadBox(), event);
    };

    it('Excel dosyası bırakılınca seçili dosya olarak gösterilir', async () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      dropFiles([xlsxFile]);

      await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());
      expect(screen.getByText('İşlemi Başlat')).toBeInTheDocument();
    });

    it('bırakılan dosyayla import başlatılabilir', async () => {
      validWorkbook();
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      dropFiles([xlsxFile]);
      await waitFor(() => expect(screen.getByText('İşlemi Başlat')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByText('İşlemi Başlat'));
      });

      await waitFor(() => expect(screen.getByText('İçe Aktarma Tamamlandı')).toBeInTheDocument());
      expect(mockReadXlsxFile).toHaveBeenCalledWith(xlsxFile);
    });

    it('Excel olmayan dosya reddedilir ve hata gösterilir', () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      dropFiles([new File(['x'], 'liste.pdf', { type: 'application/pdf' })]);

      expect(mockToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'Yalnızca Excel dosyası (.xlsx, .xls) yüklenebilir.',
      });
      expect(screen.getByText('Dosya Seç')).toBeInTheDocument();
    });

    it('dosya seçiliyken bırakılan yeni dosya seçimi değiştirir', async () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);
      dropFiles([xlsxFile]);
      await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());

      dropFiles([new File(['y'], 'yeni-liste.XLSX')]);

      await waitFor(() => expect(screen.getByText('yeni-liste.XLSX')).toBeInTheDocument());
    });

    it('sürükleme sırasında kutu vurgulanır, kutudan çıkınca vurgu kalkar', () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      fireEvent.dragOver(uploadBox(), { dataTransfer: fileTransfer() });
      expect(uploadBox()).toHaveClass('upload-box--dragging');

      // Alt öğeye geçiş vurguyu kaldırmamalı
      dragLeaveTo(screen.getByText('Dosya Seç'));
      expect(uploadBox()).toHaveClass('upload-box--dragging');

      dragLeaveTo(document.body);
      expect(uploadBox()).not.toHaveClass('upload-box--dragging');
    });

    it('sürüklenen öğe kutuya girince de vurgulanır', () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      fireEvent.dragEnter(uploadBox(), { dataTransfer: fileTransfer() });

      expect(uploadBox()).toHaveClass('upload-box--dragging');
    });

    it('yalnızca kopyalamaya izin veren kaynaklar için bırakma işlemi "copy" olarak işaretlenir', () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);
      const dataTransfer = fileTransfer();

      fireEvent.dragOver(uploadBox(), { dataTransfer });

      expect(dataTransfer.dropEffect).toBe('copy');
    });

    it('dosya içermeyen öğe bırakılınca kullanıcı uyarılır', () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      fireEvent.drop(uploadBox(), { dataTransfer: { files: [], types: ['text/plain'] } });

      expect(mockToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'Bırakılan öğe bir dosya değil. Excel dosyasını klasörden sürükleyip bırakın.',
      });
      expect(screen.getByText('Dosya Seç')).toBeInTheDocument();
    });

    it('kutu dışına bırakılan dosyanın tarayıcıda açılması engellenir', () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);

      expect(windowDragEvent('dragover', ['Files']).defaultPrevented).toBe(true);
      expect(windowDragEvent('drop', ['Files']).defaultPrevented).toBe(true);
    });

    it('dosya olmayan sürüklemelere ve görünüm kapandıktan sonra pencereye karışılmaz', () => {
      const { unmount } = render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);
      expect(windowDragEvent('drop', ['text/plain']).defaultPrevented).toBe(false);

      unmount();

      expect(windowDragEvent('drop', ['Files']).defaultPrevented).toBe(false);
    });
  });

  describe('zaten kayıtlı kişiler ve satır numaraları', () => {
    const header = ['tc', 'ad soyad', 'yerleşke', 'birim', 'işe giriş', 'iban'];
    const dataRow = (i: number) =>
      [String(10000000000 + i), 'Ali Veli', 'Merkez', 'Kantin', '2024-01-01', 'TR120001001700000123456789'];

    const startImport = async () => {
      render(<BulkImportView onClose={vi.fn()} onBusyChange={vi.fn()} />);
      const input = document.querySelector('#excel-upload') as HTMLInputElement;
      await userEvent.upload(input, xlsxFile);
      await waitFor(() => expect(screen.getByText('test-data.xlsx')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByText('İşlemi Başlat'));
      });
      await waitFor(() => expect(screen.getByText('İçe Aktarma Tamamlandı')).toBeInTheDocument());
    };

    it('zaten kayıtlı satırlar hatalı satır sayısına girmez, ayrı gösterilir', async () => {
      validWorkbook();
      mockBulkImport.mockResolvedValue({
        success: true,
        data: {
          successCount: 0,
          failures: [],
          skipped: [{ row: 2, name: 'ALİ VELİ' }],
        },
      });

      await startImport();

      const skippedCard = document.querySelector('.stat-card.skipped');
      expect(skippedCard).toHaveTextContent('1');
      expect(skippedCard).toHaveTextContent('Zaten Kayıtlı');
      expect(document.querySelector('.stat-card.failure')).toHaveTextContent('0');
      expect(screen.queryByText('Hata Detayları')).not.toBeInTheDocument();
    });

    it('atlanan satır yoksa "Zaten Kayıtlı" kartı gösterilmez', async () => {
      validWorkbook();

      await startImport();

      expect(document.querySelector('.stat-card.skipped')).not.toBeInTheDocument();
    });

    it('parçalardan gelen atlanan satırlar toplanır', async () => {
      mockReadXlsxFile.mockResolvedValue([header, ...Array.from({ length: 201 }, (_, i) => dataRow(i))]);
      mockBulkImport
        .mockResolvedValueOnce({ success: true, data: { successCount: 199, failures: [], skipped: [{ row: 5, name: 'A' }] } })
        .mockResolvedValueOnce({ success: true, data: { successCount: 0, failures: [], skipped: [{ row: 2, name: 'B' }] } });

      await startImport();

      expect(document.querySelector('.stat-card.skipped')).toHaveTextContent('2');
    });

    it('ikinci parçadaki hatalı satır Excel\'deki gerçek satır numarasıyla gösterilir', async () => {
      mockReadXlsxFile.mockResolvedValue([header, ...Array.from({ length: 201 }, (_, i) => dataRow(i))]);
      mockBulkImport
        .mockResolvedValueOnce({ success: true, data: { successCount: 200, failures: [] } })
        .mockResolvedValueOnce({
          success: true,
          data: { successCount: 0, failures: [{ row: 2, name: 'SON SATIR', error: 'IBAN eksik' }] },
        });

      await startImport();

      // 201. kayıt: başlık + 201 satır → Excel'in 202. satırı
      expect(screen.getByText('Satır 202')).toBeInTheDocument();
    });

    it('boş satırlar atlansa da hatalı satır Excel\'deki satır numarasıyla gösterilir', async () => {
      mockReadXlsxFile.mockResolvedValue([header, dataRow(0), [null, null, null, null, null, null], dataRow(1)]);
      mockBulkImport.mockResolvedValue({
        success: true,
        data: { successCount: 1, failures: [{ row: 3, name: 'İKİNCİ KAYIT', error: 'IBAN eksik' }] },
      });

      await startImport();

      // Sunucunun 3. satırı (ikinci kayıt) boş satır nedeniyle Excel'in 4. satırıdır
      expect(screen.getByText('Satır 4')).toBeInTheDocument();
    });
  });
});
