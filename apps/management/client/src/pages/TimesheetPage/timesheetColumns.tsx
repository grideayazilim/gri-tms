/* ========================================================================
   TIMESHEET COLUMNS (PUANTAJ TABLO SÜTUNLARI)
   DataTable bileşenine verilecek olan sütun tanımlamaları.
   ======================================================================== */
import TimesheetDaysColumn from "../../components/DynamicTable/TimesheetDaysColumn/TimesheetDaysColumn";
import type { Column } from "../../components/DynamicTable/DynamicTable";
import type { MarkerCode, TimesheetUIRow } from "../../hooks/data/useTimesheets";
import type { UserRole } from "@timesheet/shared";

export type { TimesheetUIRow };

export const timesheetColumns = (
  periodDays: string[],
  onDayClick: (row: TimesheetUIRow, dateStr: string, markerCode: MarkerCode) => void,
  originalSnapshot: Map<string, TimesheetUIRow>,
  isPublicHoliday: ((dateStr: string) => boolean) | undefined,
  today: string | null,
  role: UserRole,
): Column<TimesheetUIRow>[] => [
    { header: "TC No", accessor: "tc", width: "120px" },
    { header: "Ad Soyad", accessor: "name", width: "150px" },
    {
      header: <div className="ts-col-center">Çalışma Günleri</div>,
      render: (row: TimesheetUIRow) => {
        const originalRow = originalSnapshot.get(row.id);
        return (
          <TimesheetDaysColumn
            row={row}
            timesheetDays={row.timesheet_days}
            originalDays={originalRow?.timesheet_days}
            periodDays={periodDays}
            onDayClick={onDayClick}
            isPublicHoliday={isPublicHoliday}
            isLocked={row.isLocked}
            today={today}
            role={role}
          />
        );
      },
    },
    {
      header: "Toplam",
      width: "60px",
      render: (row: TimesheetUIRow) => (
        <div className="ts-col-center">{row.workDaysCount}</div>
      ),
    },
  ];
