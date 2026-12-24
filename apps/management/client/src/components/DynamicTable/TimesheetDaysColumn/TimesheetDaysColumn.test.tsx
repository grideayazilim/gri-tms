import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import TimesheetDaysColumn from './TimesheetDaysColumn';
import type { MarkerCode } from '@timesheet/shared';
import type { TimesheetUIRow } from '../../../hooks/data/useTimesheets';

const mockRow: TimesheetUIRow = {
  id: 'row-1',
  timesheetId: null,
  employeeId: 'emp-1',
  tc: '12345678901',
  name: 'Test Kullanıcı',
  unit: null,
  unitId: null,
  location: null,
  locationId: null,
  periodId: 'period-1',
  isLocked: false,
  timesheet_days: { '2024-05-01': 'X' as MarkerCode },
  workDaysCount: 1,
  outsidePeriodPaidDays: [],
};

describe('TimesheetDaysColumn Bileşeni', () => {
  const defaultProps = {
    row: mockRow,
    periodDays: ['2024-05-01', '2024-05-02'],
    timesheetDays: {
      '2024-05-01': 'X' as MarkerCode,
    },
    onDayClick: vi.fn(),
    isLocked: false,
    today: '2024-05-31',
    role: 'RESPONSIBLE' as const,
  };

  it('verilen günleri buton olarak render etmeli', () => {
    render(<TimesheetDaysColumn {...defaultProps} />);

    // 01 ve 02 günleri ekranda görünmeli
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('tıklanan günde onDayClick "X" değeriyle tetiklenmeli', async () => {
    const mockOnClick = vi.fn();
    render(<TimesheetDaysColumn {...defaultProps} onDayClick={mockOnClick} />);

    // İçinde '2' yazan elementi bul (2. gün)
    const day2 = screen.getByText('2');

    // Elementin container button'una tıklayalım
    await userEvent.click(day2);

    expect(mockOnClick).toHaveBeenCalledWith(mockRow, '2024-05-02', 'X');
  });

  it('tatil günleri disable olmalı ve tıklanmamalı', async () => {
    const mockOnClick = vi.fn();
    const isPublicHolidayMock = (dateStr: string) => dateStr === '2024-05-01';

    render(
      <TimesheetDaysColumn
        {...defaultProps}
        onDayClick={mockOnClick}
        isPublicHoliday={isPublicHolidayMock}
      />
    );

    const day1Btn = screen.getByText('1').closest('button');
    expect(day1Btn).toBeDisabled();

    if (day1Btn) await userEvent.click(day1Btn);
    expect(mockOnClick).not.toHaveBeenCalled();
  });

  it('sağ tık (context menu) açılabilmeli', () => {
    render(<TimesheetDaysColumn {...defaultProps} />);

    const day2Btn = screen.getByText('2').closest('button');
    if (day2Btn) {
      fireEvent.contextMenu(day2Btn);
      // Diğer marker'lar menüde görünmeli
      expect(screen.getByText('R')).toBeInTheDocument();
      expect(screen.getByText('İ')).toBeInTheDocument();
    }
  });

  // ─── Kilit durumları ──────────────────────────────────────────────────
  describe('kilit durumları', () => {
    const dayButton = (label: string) => screen.getByText(label).closest('button') as HTMLButtonElement;

    it('bugünden sonraki günler kilitli olmalı ve tıklanmamalı', async () => {
      const mockOnClick = vi.fn();
      render(<TimesheetDaysColumn {...defaultProps} today="2024-05-01" onDayClick={mockOnClick} />);

      expect(dayButton('1')).not.toBeDisabled();
      expect(dayButton('2')).toBeDisabled();

      await userEvent.click(dayButton('2'));
      expect(mockOnClick).not.toHaveBeenCalled();
    });

    it('gelecek gün kuralı admin için de geçerli olmalı', () => {
      render(<TimesheetDaysColumn {...defaultProps} today="2024-05-01" role="ADMIN" isLocked />);
      expect(dayButton('2')).toBeDisabled();
    });

    it('kural bağlamı henüz yüklenmediyse (today=null) tüm günler kilitli olmalı', () => {
      render(<TimesheetDaysColumn {...defaultProps} today={null} />);
      expect(dayButton('1')).toBeDisabled();
      expect(dayButton('2')).toBeDisabled();
    });

    it('kilitli dönemde sorumlu için günler kilitli olmalı', () => {
      render(<TimesheetDaysColumn {...defaultProps} isLocked />);
      expect(dayButton('2')).toBeDisabled();
      expect(dayButton('2')).not.toHaveClass('ts-day-cell--override');
    });

    it('kilitli dönemde admin düzenleyebilmeli ve hücre saydam kırmızı görünmeli', async () => {
      const mockOnClick = vi.fn();
      render(<TimesheetDaysColumn {...defaultProps} isLocked role="ADMIN" onDayClick={mockOnClick} />);

      expect(dayButton('2')).not.toBeDisabled();
      expect(dayButton('2')).toHaveClass('ts-day-cell--override');

      await userEvent.click(dayButton('2'));
      expect(mockOnClick).toHaveBeenCalledWith(mockRow, '2024-05-02', 'X');
    });

    it('açık dönemde admin hücresi override sınıfı almamalı', () => {
      render(<TimesheetDaysColumn {...defaultProps} role="ADMIN" />);
      expect(dayButton('2')).not.toHaveClass('ts-day-cell--override');
    });

    // Tarayıcılar disabled butona fare olayı iletmez; neden title ile gösterilir
    it('kilitli günün nedeni tarayıcı ipucunda (title) görünmeli', () => {
      render(<TimesheetDaysColumn {...defaultProps} today="2024-05-01" />);
      expect(dayButton('2')).toHaveAttribute('title', 'Gelecek tarihlere giriş yapılamaz.');
    });

    it('kilitli dönemde sorumlu için neden title ile görünmeli', () => {
      render(<TimesheetDaysColumn {...defaultProps} isLocked />);
      expect(dayButton('1')).toHaveAttribute('title', 'Bu dönem kilitlenmiş, değişiklik yapılamaz.');
    });

    it('açık hücrede title olmamalı (özel ipucu kullanılır)', () => {
      render(<TimesheetDaysColumn {...defaultProps} isLocked role="ADMIN" />);
      expect(dayButton('1')).not.toHaveAttribute('title');
    });

    // Özel ipucu 400 ms gecikmeyle açılır; findByText bekler
    it('admin kilitli dönemde ipucunda yönetici notunu görmeli', async () => {
      render(<TimesheetDaysColumn {...defaultProps} isLocked role="ADMIN" />);

      fireEvent.mouseEnter(dayButton('1'));
      expect(await screen.findByText('Dönem kilitli — yönetici olarak düzenleyebilirsiniz.')).toBeInTheDocument();
    });
  });

  // ─── Birim Yöneticisi (OFFICIAL) — yalnızca görüntüler ─────────────────
  describe('Birim Yöneticisi (salt okunur)', () => {
    const dayButton = (label: string) => screen.getByText(label).closest('button') as HTMLButtonElement;

    it('hücreler tıklanmaz, kırmızı kilit görünümü almaz ve işaret okunur kalır', async () => {
      const mockOnClick = vi.fn();
      render(<TimesheetDaysColumn {...defaultProps} role="OFFICIAL" onDayClick={mockOnClick} />);

      // disabled değil (tarih ipucu çalışsın) ama erişilebilirlik için devre dışı bildirilir
      expect(dayButton('2')).not.toBeDisabled();
      expect(dayButton('2')).toHaveAttribute('aria-disabled', 'true');
      expect(dayButton('2')).toHaveClass('ts-day-cell--readonly');
      expect(dayButton('2')).not.toHaveAttribute('title');
      expect(screen.getByText('X')).toBeInTheDocument();

      await userEvent.click(dayButton('2'));
      expect(mockOnClick).not.toHaveBeenCalled();
    });

    it('sağ tık işaret menüsünü açmaz', () => {
      render(<TimesheetDaysColumn {...defaultProps} role="OFFICIAL" />);

      fireEvent.contextMenu(dayButton('2'));

      expect(screen.queryByText('R')).not.toBeInTheDocument();
    });

    it('tarih ipucu açılır, ama hücre başına kilit notu gösterilmez', async () => {
      render(<TimesheetDaysColumn {...defaultProps} role="OFFICIAL" isLocked />);

      fireEvent.mouseEnter(dayButton('1'));

      expect(await screen.findByText(/1 Mayıs .* 2024/)).toBeInTheDocument();
      expect(screen.queryByText('Bu dönem kilitlenmiş, değişiklik yapılamaz.')).not.toBeInTheDocument();
    });
  });
});
