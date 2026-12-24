import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import TimesheetPage from './TimesheetPage';
import { ToastProvider } from '../../components/ToastBar/ToastContext';
import { ModalProvider } from '../../components/Modal/ModalContext';
import * as useTimesheetsModule from '../../hooks/data/useTimesheets';
import { useAuth } from '../../context/AuthContext';
import { usePublicHolidays } from '../../hooks/data/usePublicHolidays';
import { READ_ONLY_ROLE_MESSAGE } from '../../constants/timesheet';

/*
  TimesheetPage Entegrasyon Testleri - Stable Edition
*/

// --- MOCKLAR ---
vi.mock('../../components/DynamicTable/TimesheetDaysColumn/TimesheetDaysColumn', () => ({
  default: ({ onDayClick, periodDays, row }: { onDayClick: (r: any, d: string, m: string) => void, periodDays: string[], row: any }) => (
    <div className="day-grid">
      {periodDays.map((date: string) => (
        <button 
          key={date} 
          className="ts-day-cell" 
          onClick={() => onDayClick(row, date, 'X')}
        >
          {date.split('-')[2]}
        </button>
      ))}
    </div>
  )
}));

vi.mock('../../components/DynamicTable/DynamicTable', () => ({
  default: ({ data, columns, loading }: { data: any[], columns: any[], loading: boolean }) => (
    <div data-testid="mock-table">
      {loading && <div data-testid="table-loader">Yükleniyor...</div>}
      {data.map((row: any) => (
        <div key={row.id} className="mock-row">
          <span>{row.firstName} {row.lastName}</span>
          <div className="ts-cell">
             {columns[2]?.render ? columns[2].render(row) : null}
          </div>
        </div>
      ))}
    </div>
  )
}));

vi.mock('../../components/FilterBar/FilterBar', () => ({
  default: () => <div data-testid="mock-filter-bar" />
}));

vi.mock('../../components/PageShell/PageShell', () => ({
  default: ({ children, title, headerActions, isLoading }: { children: React.ReactNode, title: string, headerActions?: React.ReactNode, isLoading?: boolean }) => (
    <div data-testid={isLoading ? "shell-loading" : "shell-ready"}>
      <h1>{title}</h1>
      <div data-testid="header-actions">{headerActions}</div>
      {children}
    </div>
  )
}));

vi.mock('framer-motion', () => ({
  motion: { 
    div: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, 
    main: ({ children }: { children: React.ReactNode }) => <main>{children}</main> 
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../../hooks/data/useFilter', () => ({
  useFilter: () => ({
    filters: { period: '2024-05', location: '', unit: '', search: '' },
    apiParams: { month: 5, year: 2024 },
    handleFilterChange: vi.fn(),
    setFilters: vi.fn(),
  }),
}));

const mockSetTimesheets = vi.fn();
const mockFetchTimesheets = vi.fn().mockResolvedValue({ 
  success: true, 
  data: { rows: [{ id: '1', firstName: 'Ahmet', lastName: 'Yılmaz', timesheet_days: {} }] } 
});

vi.mock('../../hooks/data/useTimesheets', () => ({
  useTimesheets: vi.fn()
}));

vi.mock('../../hooks/data/usePublicHolidays', () => ({
  usePublicHolidays: vi.fn(() => ({ isPublicHoliday: () => false, getHolidayName: () => null })),
}));

vi.mock('../../hooks/data/useLocationsAndUnits', () => ({
  useLocationsAndUnits: () => ({ locations: [], units: [], fetchLocations: vi.fn(), fetchUnitsByLocation: vi.fn() }),
}));

vi.mock('../../hooks/data/useAnnouncements', () => ({
  useAnnouncements: () => ({ unreadCount: 0, fetchUnreadCount: vi.fn() }),
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: vi.fn(() => ({ user: { username: 'admin', role: 'ADMIN' }, isAdmin: true })),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}));

// Satır, sayfanın kullandığı alanlarla birlikte; testler yalnızca farkı ezer
const makeRow = (overrides: Record<string, unknown> = {}) => ({
  id: '1', tcNo: '123', firstName: 'Ahmet', lastName: 'Yılmaz', name: 'Ahmet Yılmaz',
  timesheet_days: {}, workDaysCount: 0, isLocked: false, outsidePeriodPaidDays: [],
  ...overrides,
});

const adminAuth = { user: { username: 'admin', role: 'ADMIN' }, isAdmin: true };
const responsibleAuth = { user: { username: 'sorumlu', role: 'RESPONSIBLE', locationId: '1', unitId: '1' }, isAdmin: false };
const officialAuth = { user: { username: 'yonetici', role: 'OFFICIAL', locationId: '1', unitId: '1' }, isAdmin: false };

const defaultTimesheetMock = {
  timesheets: [makeRow()],
  ruleContext: { today: '2024-05-31', maxWeeklyDays: 6 },
  setTimesheets: mockSetTimesheets,
  pagination: { total: 1, page: 1, limit: 10 },
  isLoading: false,
  isSaving: false,
  isLocking: false,
  fetchTimesheets: mockFetchTimesheets,
  saveTimesheets: vi.fn(),
  toggleLockPeriod: vi.fn(),
  periods: [{ value: '2024-05', label: 'Mayıs 2024', id: 'p1', isLocked: false, startDate: '2024-05-01', endDate: '2024-05-31' }],
  fetchPeriods: vi.fn(),
};

// Hook mock'ları için tipli yardımcılar; yalnızca verilen alanlar varsayılanı ezer
type TimesheetsHook = ReturnType<typeof useTimesheetsModule.useTimesheets>;
const mockTimesheetsHook = (overrides: Record<string, unknown> = {}) =>
  vi.mocked(useTimesheetsModule.useTimesheets).mockReturnValue({ ...defaultTimesheetMock, ...overrides } as unknown as TimesheetsHook);
const mockAuth = (auth: typeof adminAuth | typeof responsibleAuth | typeof officialAuth) =>
  vi.mocked(useAuth).mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);

function renderTimesheetPage() {
  return render(
    <ToastProvider>
      <ModalProvider>
        <TimesheetPage />
      </ModalProvider>
    </ToastProvider>
  );
}

describe('TimesheetPage (Puantaj Yönetimi)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTimesheetsHook();
    mockAuth(adminAuth);
    vi.mocked(usePublicHolidays).mockReturnValue({
      holidayDays: new Set(), holidayNames: new Map(), isPublicHoliday: () => false, getHolidayName: () => null,
    });
  });

  it('1. Case: Sayfa başlığı ve çalışan listesi doğru render edilmeli', async () => {
    renderTimesheetPage();

    expect(await screen.findByText('Puantaj İşaretleme')).toBeInTheDocument();
    expect(await screen.findByText('Ahmet Yılmaz')).toBeInTheDocument();
  });

  it('2. Case: Hücreye tıklandığında veri giriş süreci tetiklenmeli', async () => {
    renderTimesheetPage();

    const dayBtn = await screen.findByText('01');
    fireEvent.click(dayBtn);

    await waitFor(() => {
      expect(mockSetTimesheets).toHaveBeenCalled();
    });
  });

  it('3. Case: Admin kullanıcısı kilit checkbox-ını görebilmeli', async () => {
    renderTimesheetPage();

    expect(await screen.findByText('Veri Girişini Kilitle')).toBeInTheDocument();
  });

  it('4. Case: Loading state aktifken yalnızca tablo loader göstermeli, filtreler yerinde kalmalı', async () => {
    mockTimesheetsHook({ isLoading: true });

    renderTimesheetPage();

    expect(await screen.findByTestId('table-loader')).toBeInTheDocument();
    // Sayfa içeriği kaldırılmamalı: arama kutusu kalkarsa yazarken odak kaybolur
    expect(screen.getByTestId('shell-ready')).toBeInTheDocument();
    expect(screen.getByTestId('mock-filter-bar')).toBeInTheDocument();
  });

  it('5. Case: isSaving aktifken kaydet butonu "Kaydediliyor..." metnini göstermeli', async () => {
    vi.mocked(useTimesheetsModule.useTimesheets).mockReturnValue({
      ...defaultTimesheetMock,
      isSaving: true
    } as any);

    renderTimesheetPage();

    expect(await screen.findByText('Kaydediliyor…')).toBeInTheDocument();
  });

  it('6. Case: Kullanıcı adı sayfada gösterilmeli', async () => {
    renderTimesheetPage();
    expect(await screen.findByText('Kullanıcı: admin')).toBeInTheDocument();
  });

  it('7. Case: Hata mesajı varsa ekranda gösterilmeli', async () => {
    vi.mocked(useTimesheetsModule.useTimesheets).mockReturnValue({
      ...defaultTimesheetMock,
      error: 'Veri yüklenemedi',
    } as any);

    renderTimesheetPage();

    expect(await screen.findByText('Veri yüklenemedi')).toBeInTheDocument();
  });

  it('8. Case: Okunmamış duyuru yokken badge görünmemeli', async () => {
    renderTimesheetPage();
    await waitFor(() => {
      expect(screen.queryByText('0')).not.toBeInTheDocument();
    });
  });

  it('9. Case: Kilitlenmiş dönemde sorumlu hücreye tıklayınca uyarı toast göstermeli', async () => {
    mockAuth(responsibleAuth);
    mockTimesheetsHook({
      timesheets: [makeRow({ isLocked: true })],
    });

    renderTimesheetPage();

    const dayBtn = await screen.findByText('01');
    fireEvent.click(dayBtn);

    await waitFor(() => {
      expect(screen.getByText('Bu dönem kilitlenmiş, değişiklik yapılamaz.')).toBeInTheDocument();
    });
  });

  it('10. Case: Resmi tatile tıklanınca uyarı toast göstermeli', async () => {
    vi.mocked(usePublicHolidays).mockReturnValue({
      isPublicHoliday: () => true,
      getHolidayName: () => 'Cumhuriyet Bayramı',
    } as any);

    renderTimesheetPage();

    const dayBtn = await screen.findByText('01');
    fireEvent.click(dayBtn);

    await waitFor(() => {
      expect(screen.getByText(/Cumhuriyet Bayramı/)).toBeInTheDocument();
    });
  });

  it('11. Case: Kaydet butonu değişiklik varken görünmeli', async () => {
    // fetchTimesheets returns empty timesheet_days → sets originalSnapshot to {}
    // but timesheets mock already has a day marked → hasGlobalChanges = true
    vi.mocked(useTimesheetsModule.useTimesheets).mockReturnValue({
      ...defaultTimesheetMock,
      timesheets: [makeRow({ timesheet_days: { '2024-05-01': 'X' }, workDaysCount: 1 })],
      isSaving: false,
    } as any);

    renderTimesheetPage();

    await waitFor(() => {
      expect(screen.getByText('Değişiklikleri Kaydet')).toBeInTheDocument();
    });
  });

  it('12. Case: Dönem kilitleme toggle başarılı olunca toast göstermeli', async () => {
    const mockToggleLockPeriod = vi.fn().mockResolvedValue({
      success: true,
      data: { period: { isLocked: true } },
    });

    vi.mocked(useTimesheetsModule.useTimesheets).mockReturnValue({
      ...defaultTimesheetMock,
      toggleLockPeriod: mockToggleLockPeriod,
    } as any);

    renderTimesheetPage();

    const lockCheckbox = await screen.findByRole('checkbox');
    fireEvent.click(lockCheckbox);

    await waitFor(() => {
      expect(mockToggleLockPeriod).toHaveBeenCalled();
    });
  });

  it('13. Case: Non-admin kullanıcı kilit checkbox görmemeli', async () => {
    mockAuth(responsibleAuth);

    renderTimesheetPage();
    expect(await screen.findByText('Puantaj İşaretleme')).toBeInTheDocument();
    expect(screen.queryByText('Veri Girişini Kilitle')).not.toBeInTheDocument();
  });

  it('14. Case: Gelecek güne tıklanınca uyarı gösterilmeli ve işaret konmamalı', async () => {
    mockTimesheetsHook({
      ruleContext: { today: '2024-05-01', maxWeeklyDays: 6 },
    });

    renderTimesheetPage();

    fireEvent.click(await screen.findByText('02'));

    expect(await screen.findByText('Gelecek tarihlere giriş yapılamaz.')).toBeInTheDocument();
    expect(mockSetTimesheets).not.toHaveBeenCalled();
  });

  it('15. Case: Admin kilitli dönemde işaret koyabilmeli ve uyarı bandını görmeli', async () => {
    mockTimesheetsHook({
      timesheets: [makeRow({ isLocked: true })],
      // Sayfa dönemin kilit durumunu çekilen satırlardan okur
      fetchTimesheets: vi.fn().mockResolvedValue({ success: true, data: { rows: [makeRow({ isLocked: true })] } }),
    });

    renderTimesheetPage();

    expect(await screen.findByText('Bu dönem kilitli — yönetici olarak düzenliyorsunuz.')).toBeInTheDocument();

    fireEvent.click(await screen.findByText('01'));
    await waitFor(() => {
      expect(mockSetTimesheets).toHaveBeenCalled();
    });
    expect(screen.queryByText('Bu dönem kilitlenmiş, değişiklik yapılamaz.')).not.toBeInTheDocument();
  });

  it('16. Case: Açık dönemde admin uyarı bandını görmemeli', async () => {
    renderTimesheetPage();

    expect(await screen.findByText('Veri Girişini Kilitle')).toBeInTheDocument();
    expect(screen.queryByText('Bu dönem kilitli — yönetici olarak düzenliyorsunuz.')).not.toBeInTheDocument();
  });

  it('17. Case: Haftalık sınır komşu ayın günleriyle birlikte aşılırsa uyarı gösterilmeli', async () => {
    // 29 Nisan – 5 Mayıs haftası: Nisan'da 2 gün (önceki dönem) + 1 Mayıs = 3 gün
    mockTimesheetsHook({
      ruleContext: { today: '2024-05-31', maxWeeklyDays: 3 },
      timesheets: [makeRow({
        timesheet_days: { '2024-05-01': 'X' },
        workDaysCount: 1,
        outsidePeriodPaidDays: ['2024-04-29', '2024-04-30'],
      })],
    });

    renderTimesheetPage();

    fireEvent.click(await screen.findByText('02'));

    expect(await screen.findByText(
      'Ahmet Yılmaz 29 Nisan – 5 Mayıs haftasında zaten 3 gün çalışmış (Nisan: 2, Mayıs: 1). Sınır: 3.',
    )).toBeInTheDocument();
    expect(mockSetTimesheets).not.toHaveBeenCalled();
  });

  it('18. Case: Sınırın altındaki haftada işaret konabilmeli', async () => {
    mockTimesheetsHook({
      ruleContext: { today: '2024-05-31', maxWeeklyDays: 3 },
      timesheets: [makeRow({ outsidePeriodPaidDays: ['2024-04-29', '2024-04-30'] })],
    });

    renderTimesheetPage();

    fireEvent.click(await screen.findByText('01'));

    await waitFor(() => {
      expect(mockSetTimesheets).toHaveBeenCalled();
    });
  });

  it('20. Case: Birim Yöneticisi kayıtları görmeli; kalıcı uyarı bandı ve kilit kutusu olmamalı', async () => {
    mockAuth(officialAuth);

    renderTimesheetPage();

    expect(await screen.findByText('Ahmet Yılmaz')).toBeInTheDocument();
    expect(screen.queryByText('Veri Girişini Kilitle')).not.toBeInTheDocument();
    // Rolün amacı görüntülemek: sayfada ayrıca "kayıt giremezsiniz" yazısı çıkmaz
    expect(screen.queryByText(READ_ONLY_ROLE_MESSAGE)).not.toBeInTheDocument();
  });

  it('21. Case: Birim Yöneticisi hücreye ulaşsa bile işaret konmamalı, nedeni uyarıda yazmalı', async () => {
    mockAuth(officialAuth);

    renderTimesheetPage();

    fireEvent.click(await screen.findByText('01'));

    await waitFor(() => expect(screen.getByText(READ_ONLY_ROLE_MESSAGE)).toBeInTheDocument());
    expect(mockSetTimesheets).not.toHaveBeenCalled();
  });

  it('19. Case: Kural bağlamı yüklenmeden tıklama hiçbir şey yapmamalı', async () => {
    mockTimesheetsHook({
      ruleContext: null,
    });

    renderTimesheetPage();

    fireEvent.click(await screen.findByText('01'));

    expect(mockSetTimesheets).not.toHaveBeenCalled();
  });
});
