import { useState, useRef, useEffect, useCallback, memo, useMemo } from "react";
import { format, parseISO } from "date-fns";
import { tr } from "date-fns/locale";
import { MARKER_LIST, MARKERS, DAY_LOCK_REASON, getDayEditability, type MarkerCode, type UserRole } from "@timesheet/shared";
import type { TimesheetUIRow } from "../../../hooks/data/useTimesheets";
import { DAY_LOCK_MESSAGES, ADMIN_OVERRIDE_CELL_MESSAGE } from "../../../constants/timesheet";
import "./TimesheetDaysColumn.scss";

// ─── Yardımcı Fonksiyonlar ───────────────────────────────────────────────────

const getDayValue = (timesheetDays: Record<string, string>, dateStr: string) => {
  return timesheetDays?.[dateStr] || "";
};

const isWeekendDay = (dateStr: string) => {
  if (!dateStr) return false;
  try {
    const weekday = parseISO(dateStr).getDay();
    return weekday === 0 || weekday === 6;
  } catch {
    return false;
  }
};

const OTHER_MARKERS = MARKER_LIST.filter((m) => m.code !== MARKERS.X.code);

/**
 * Hücrenin kilit durumu:
 *  - open:     düzenlenebilir
 *  - blocked:  düzenlenemez (gelecek gün, sorumlu için kilitli dönem) — koyu kırmızı
 *  - override: kilitli dönem ama admin düzenleyebilir — saydam kırmızı
 *  - readonly: görüntüleme rolü (Birim Yöneticisi) — normal görünür, tıklanmaz.
 *    Kırmızı kullanılmaz: tüm tablo "kilitli" görünür ve veri okunmaz hale gelirdi.
 */
type CellLockState = "open" | "blocked" | "override" | "readonly";

interface TimesheetDaysColumnProps {
  row: TimesheetUIRow;
  timesheetDays: Record<string, MarkerCode>;
  originalDays?: Record<string, MarkerCode> | undefined;
  periodDays: string[];
  onDayClick: (row: TimesheetUIRow, dateStr: string, markerCode: MarkerCode) => void;
  isPublicHoliday?: ((dateStr: string) => boolean) | undefined;
  isLocked: boolean;
  /** Sunucunun bugünü; bilinmiyorsa (null) bütün günler kapalı sayılır. */
  today: string | null;
  role: UserRole;
}

// ─── Alt Hücre Bileşeni (Memoized) ─────────────────────────────────────────────
// Tek bir hücrenin değeri veya dirty durumu değişmedikçe o hücrenin yeniden render
// edilmesini tamamen önler.
interface TimesheetDayCellProps {
  dateStr: string;
  day: number;
  isWeekend: boolean;
  isHoliday: boolean;
  value: string;
  originalValue: string;
  lockState: CellLockState;
  lockMessage: string | null;
  onMouseEnter: (e: React.MouseEvent, dateStr: string) => void;
  onMouseLeave: () => void;
  onClick: (dateStr: string) => void;
  onContextMenu: (e: React.MouseEvent, dateStr: string, isDisabled: boolean) => void;
  onTouchStart: (e: React.TouchEvent, dateStr: string, isDisabled: boolean) => void;
  onTouchEnd: () => void;
  onTouchMove: () => void;
}

const TimesheetDayCell = memo(({
  dateStr,
  day,
  isWeekend,
  isHoliday,
  value,
  originalValue,
  lockState,
  lockMessage,
  onMouseEnter,
  onMouseLeave,
  onClick,
  onContextMenu,
  onTouchStart,
  onTouchEnd,
  onTouchMove,
}: TimesheetDayCellProps) => {
  const dirty = value !== originalValue;
  const isDisabled = lockState === "blocked" || isHoliday;
  /* Salt okunur hücre `disabled` yapılmaz: tarayıcı disabled butona fare olayı
     iletmediği için tarih ipucu açılmazdı. Etkileşim burada kesilir. */
  const isReadOnly = lockState === "readonly";
  const blocksInput = isDisabled || isReadOnly;

  return (
    <button
      type="button"
      className={[
        "ts-day-cell",
        value ? "ts-day-cell--marked" : "",
        isWeekend ? "ts-day-cell--weekend" : "",
        dirty ? "ts-day-cell--dirty" : "",
        lockState === "override" && !isDisabled ? "ts-day-cell--override" : "",
        isReadOnly && !isDisabled ? "ts-day-cell--readonly" : "",
      ].filter(Boolean).join(" ")}
      onMouseEnter={(e) => onMouseEnter(e, dateStr)}
      onMouseLeave={onMouseLeave}
      onClick={() => { if (!isReadOnly) onClick(dateStr); }}
      onContextMenu={(e) => onContextMenu(e, dateStr, blocksInput)}
      onTouchStart={(e) => onTouchStart(e, dateStr, blocksInput)}
      onTouchEnd={onTouchEnd}
      onTouchMove={onTouchMove}
      disabled={isDisabled}
      aria-disabled={isReadOnly || undefined}
      /* Tarayıcılar disabled butona fare olayı iletmez; özel ipucu burada
         açılamadığı için kilit nedeni tarayıcının kendi ipucuyla gösterilir */
      title={lockState === "blocked" && lockMessage ? lockMessage : undefined}
    >
      <span className={`ts-day-cell__num${value ? " ts-day-cell__num--top" : ""}`}>
        {day}
      </span>
      <span className={`ts-day-cell__value${value ? " ts-day-cell__value--active" : ""}`}>
        {value}
      </span>
    </button>
  );
});

TimesheetDayCell.displayName = "TimesheetDayCell";

// ─── Ana Sütun Bileşeni ────────────────────────────────────────────────────────
const TimesheetDaysColumn = memo(({
  row,
  timesheetDays,
  originalDays,
  periodDays,
  onDayClick,
  isPublicHoliday,
  isLocked,
  today,
  role,
}: TimesheetDaysColumnProps) => {
  const [contextMenu, setContextMenu] = useState<{ day: string, centerX: number, y: number, showDate: boolean } | null>(null);
  const [menuClosing, setMenuClosing] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuLeaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longPressTriggered = useRef(false);

  const [hoverDay, setHoverDay] = useState<string | null>(null);
  const [hoverPosition, setHoverPosition] = useState({ x: 0, y: 0 });
  const [hoverClosing, setHoverClosing] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // State'leri useRef üzerinden takip ederek event handler callbacks'lerin
  // gereksiz yere yeniden oluşturulmasını (ve böylece tüm hücrelerin re-render olmasını) önlüyoruz.
  const hoverDayRef = useRef<string | null>(null);
  useEffect(() => {
    hoverDayRef.current = hoverDay;
  }, [hoverDay]);

  const hoverClosingRef = useRef(false);
  useEffect(() => {
    hoverClosingRef.current = hoverClosing;
  }, [hoverClosing]);

  useEffect(() => {
    return () => {
      clearTimeout(longPressTimer.current);
      clearTimeout(menuLeaveTimer.current);
      clearTimeout(hoverTimer.current);
      clearTimeout(hoverCloseTimer.current);
    };
  }, []);

  const closeMenu = useCallback(() => {
    if (!contextMenu || menuClosing) return;
    setMenuClosing(true);
    setTimeout(() => {
      setContextMenu(null);
      setMenuClosing(false);
    }, 150);
  }, [contextMenu, menuClosing]);

  useEffect(() => {
    if (!contextMenu) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
        closeMenu();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [contextMenu, closeMenu]);

  const getDateTooltip = useCallback((dateStr: string) => {
    if (!dateStr) return "";
    try {
      return format(parseISO(dateStr), "d MMMM EEEE — yyyy", { locale: tr });
    } catch {
      return dateStr;
    }
  }, []);

  // Periyot bilgilerini önceden hesapla. Kilit durumu ortak paketteki kuraldan
  // gelir; sunucu kaydı aynı fonksiyonla kabul eder.
  const dayMetadata = useMemo(() => {
    return periodDays.map(dateStr => {
      const editability = getDayEditability({
        day: dateStr,
        // Bugün bilinmiyorsa her gün gelecek sayılır: bilinmeyen durumda kapalı
        today: today ?? "",
        isPeriodLocked: isLocked,
        role,
      });
      const isReadOnly = editability.reason === DAY_LOCK_REASON.READ_ONLY_ROLE;
      const lockState: CellLockState = isReadOnly
        ? "readonly"
        : !editability.editable
          ? "blocked"
          : editability.isAdminOverride ? "override" : "open";
      // Salt okunurda hücre başına not gösterilmez; neden tablonun üstündeki bantta yazar
      const lockMessage = isReadOnly
        ? null
        : editability.isAdminOverride
          ? ADMIN_OVERRIDE_CELL_MESSAGE
          : editability.reason ? DAY_LOCK_MESSAGES[editability.reason] : null;

      return {
        dateStr,
        day: parseInt(dateStr.split("-")[2] ?? '', 10),
        isWeekend: isWeekendDay(dateStr),
        isHoliday: isPublicHoliday?.(dateStr) ?? false,
        lockState,
        lockMessage,
      };
    });
  }, [periodDays, isPublicHoliday, today, isLocked, role]);

  // Açık hücrelerin ipucunda tarihin altında kilit notunu göstermek için (admin)
  const lockMessageByDay = useMemo(
    () => new Map(dayMetadata.map(({ dateStr, lockMessage }) => [dateStr, lockMessage])),
    [dayMetadata],
  );

  const handleContextMenu = useCallback((e: React.MouseEvent, dateStr: string, isDisabled: boolean) => {
    e.preventDefault();
    if (isDisabled) return;

    clearTimeout(hoverCloseTimer.current);
    clearTimeout(hoverTimer.current);
    setHoverDay(null);

    const rect = e.currentTarget.getBoundingClientRect();
    setMenuClosing(false);
    setContextMenu({
      day: dateStr,
      centerX: rect.left + rect.width / 2,
      y: rect.bottom + 8,
      showDate: false,
    });
  }, []);

  const handleTouchStart = useCallback((e: React.TouchEvent, dateStr: string, isDisabled: boolean) => {
    longPressTriggered.current = false;
    clearTimeout(hoverCloseTimer.current);
    clearTimeout(hoverTimer.current);
    setHoverDay(null);

    const rect = e.currentTarget.getBoundingClientRect();
    longPressTimer.current = setTimeout(() => {
      if (isDisabled) return;
      longPressTriggered.current = true;
      setMenuClosing(false);
      setContextMenu({
        day: dateStr,
        centerX: rect.left + rect.width / 2,
        y: rect.bottom + 8,
        showDate: true,
      });
    }, 500);
  }, []);

  const handleClick = useCallback((dateStr: string) => {
    if (longPressTriggered.current) {
      longPressTriggered.current = false;
      return;
    }
    clearTimeout(hoverCloseTimer.current);
    clearTimeout(hoverTimer.current);
    setHoverDay(null);
    onDayClick(row, dateStr, MARKERS.X.code);
  }, [onDayClick, row]);

  const handleMouseEnter = useCallback((e: React.MouseEvent, dateStr: string) => {
    if (longPressTriggered.current) return;
    clearTimeout(hoverCloseTimer.current);
    clearTimeout(hoverTimer.current);
    setHoverClosing(false);

    const rect = e.currentTarget.getBoundingClientRect();
    setHoverPosition({
      x: rect.left + rect.width / 2,
      y: rect.top,
    });

    if (hoverDayRef.current) {
      setHoverDay(dateStr);
    } else {
      hoverTimer.current = setTimeout(() => {
        setHoverDay(dateStr);
      }, 400);
    }
  }, []);

  const handleMouseLeave = useCallback(() => {
    clearTimeout(hoverTimer.current);
    if (hoverDayRef.current && !hoverClosingRef.current) {
      setHoverClosing(true);
      hoverCloseTimer.current = setTimeout(() => {
        setHoverDay(null);
        setHoverClosing(false);
      }, 150);
    }
  }, []);

  const handleTouchEndOrMove = useCallback(() => {
    clearTimeout(longPressTimer.current);
  }, []);

  return (
    <div className="day-grid">
      {dayMetadata.map(({ dateStr, day, isWeekend, isHoliday, lockState, lockMessage }) => {
        const value = getDayValue(timesheetDays, dateStr);
        const originalValue = originalDays?.[dateStr] || "";

        return (
          <TimesheetDayCell
            key={dateStr}
            dateStr={dateStr}
            day={day}
            isWeekend={isWeekend}
            isHoliday={isHoliday}
            value={value}
            originalValue={originalValue}
            lockState={lockState}
            lockMessage={lockMessage}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onClick={handleClick}
            onContextMenu={handleContextMenu}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEndOrMove}
            onTouchMove={handleTouchEndOrMove}
          />
        );
      })}

      {hoverDay && !contextMenu && (
        <div
          className={`date-tooltip${hoverClosing ? " date-tooltip--closing" : ""}`}
          style={{ top: hoverPosition.y, left: hoverPosition.x }}
        >
          <span className="date-tooltip__arrow" />
          <div className="date-tooltip__text">{getDateTooltip(hoverDay)}</div>
          {lockMessageByDay.get(hoverDay) && (
            <div className="date-tooltip__note">{lockMessageByDay.get(hoverDay)}</div>
          )}
        </div>
      )}

      {contextMenu && (
        <div
          ref={menuRef}
          className={`marker-tooltip${menuClosing ? " marker-tooltip--closing" : ""}`}
          style={{ top: contextMenu.y, left: contextMenu.centerX }}
          onMouseEnter={() => clearTimeout(menuLeaveTimer.current)}
          onMouseLeave={() => { menuLeaveTimer.current = setTimeout(closeMenu, 200); }}
        >
          <span className="marker-tooltip__arrow" />
          {contextMenu.showDate && (
            <div className="marker-tooltip__date">{getDateTooltip(contextMenu.day)}</div>
          )}
          <div className="marker-tooltip__items">
            {OTHER_MARKERS.map((m) => (
              <button
                key={m.code}
                type="button"
                className="marker-tooltip__btn"
                data-label={m.label}
                onClick={() => {
                  onDayClick(row, contextMenu.day, m.code);
                  setContextMenu(null);
                }}
              >
                {m.code}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

export default TimesheetDaysColumn;
