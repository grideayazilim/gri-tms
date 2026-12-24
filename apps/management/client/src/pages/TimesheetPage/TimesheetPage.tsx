/* ========================================================================
   TIMESHEET PAGE (PUANTAJ YÖNETİM SAYFASI)
   Uygulamanın ana işlem merkezi. Veri girişi, filtreleme ve kilit yönetimi.
   ======================================================================== */
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { eachDayOfInterval, format, parseISO } from "date-fns";
import { IoMdNotificationsOutline } from "react-icons/io";
import DynamicTable from "../../components/DynamicTable/DynamicTable";
import { timesheetColumns } from "./timesheetColumns";
import { useModal } from "../../components/Modal";
import { useAuth } from "../../context/AuthContext";
import { AnnouncementList } from "../../components/Announcements";
import FilterBar from "../../components/FilterBar/FilterBar";
import PageShell from "../../components/PageShell/PageShell";
import { useFilter } from "../../hooks/data/useFilter";
import { useTimesheets } from "../../hooks/data/useTimesheets";
import type { TimesheetUIRow } from "../../hooks/data/useTimesheets";
import { usePublicHolidays } from "../../hooks/data/usePublicHolidays";
import { useLocationsAndUnits } from "../../hooks/data/useLocationsAndUnits";
import { useAnnouncements } from "../../hooks/data/useAnnouncements";
import { useToast } from "../../components/ToastBar/useToast";
import { getTimesheetFilterConfig } from "./timesheetFilters";
import {
  PAID_CODES,
  MARKERS,
  USER_ROLE,
  getDayEditability,
  findWeeklyLimitIncreases,
  formatWeekRangeLabel,
  describeWeekUsage,
  type DayMark,
  type MarkerCode,
} from "@timesheet/shared";
import { DEFAULT_PAGINATION } from "../../constants/pagination";
import { DAY_LOCK_MESSAGES, ADMIN_OVERRIDE_BANNER_MESSAGE } from "../../constants/timesheet";
import "../../styles/inputs.scss";
import "./TimesheetPage.scss";


// ─────────────────────────────────────────────────────────────────────────────
// YARDIMCILAR
// ─────────────────────────────────────────────────────────────────────────────

/** Hücreye işaret uygular: aynı işaret varsa siler (toggle), yoksa yazar. */
const applyMarker = (
  days: Record<string, MarkerCode>,
  dateStr: string,
  markerCode: MarkerCode,
): Record<string, MarkerCode> => {
  const next = { ...days };
  if (next[dateStr] === markerCode) delete next[dateStr];
  else next[dateStr] = markerCode;
  return next;
};

const toDayMarks = (days: Record<string, MarkerCode>): DayMark[] =>
  Object.entries(days).map(([day, markerCode]) => ({ day, markerCode }));

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────────────────

const TimesheetPage = () => {
  const { user, isAdmin } = useAuth();
  const isAdminUser = isAdmin;
  // Oturum henüz yoksa en dar yetki varsayılır; sayfa zaten korumalı rotada
  const role = user?.role ?? USER_ROLE.OFFICIAL;
  const responsibleLocationId = user?.locationId ? String(user.locationId) : "";
  const responsibleUnitId = user?.unitId ? String(user.unitId) : "";
  const { showModal } = useModal();
  const toast = useToast();
  const { unreadCount, fetchUnreadCount } = useAnnouncements();

  // ── Okunmamış duyuru sayacı ve giriş tooltip'i ─────────────────────────
  const [showUnreadTip, setShowUnreadTip] = useState(false);
  const [unreadTipClosing, setUnreadTipClosing] = useState(false);

  useEffect(() => {
    fetchUnreadCount();
  }, [fetchUnreadCount]);

  // Sayfa ilk açıldığında okunmamış duyuru varsa birkaç saniye tooltip göster
  useEffect(() => {
    if (unreadCount > 0) {
      const showTimer = setTimeout(() => setShowUnreadTip(true), 0);
      const hideTimer = setTimeout(() => {
        setUnreadTipClosing(true);
        setTimeout(() => {
          setShowUnreadTip(false);
          setUnreadTipClosing(false);
        }, 250);
      }, 4000);
      return () => {
        clearTimeout(showTimer);
        clearTimeout(hideTimer);
      };
    }
  }, [unreadCount]);

  const PAGE_LIMIT = DEFAULT_PAGINATION.limit;
  const [page, setPage] = useState(1);

  // ── Puantaj verisi ve işlemleri ──────────────────────────────────────────
  const {
    timesheets,
    setTimesheets,
    pagination,
    ruleContext,
    isLoading,
    isSaving,
    isLocking,
    error,
    fetchTimesheets,
    saveTimesheets,
    toggleLockPeriod,
    periods,
    fetchPeriods,
  } = useTimesheets();

  // ── Yerleşke / Birim listeleri (filtre dropdown'ları için) ───────────────
  const {
    locations: apiLocations,
    units: apiUnits,
    fetchLocations,
    fetchUnitsByLocation,
  } = useLocationsAndUnits();

  // ── Dirty state takibi ──────────────────────────────────────────
  // Veritabanından gelen ilk hali burada tutulur; tabloda değişiklik
  // yapıldığında bu snapshot ile kıyaslanarak "Kaydet" butonu gösterilir.
  const [originalSnapshot, setOriginalSnapshot] = useState<TimesheetUIRow[]>([]);

  // periods ref'te tutulur: fetchTimesheets effect'inin deps'ine girmeden
  // isLocked fallback için okunabilmesi sağlanır.
  const periodsRef = useRef(periods);
  useEffect(() => { periodsRef.current = periods; }, [periods]);


  // ── Dönem kilit durumu (ADMIN tarafından toggle edilir) ─────────────────
  const [periodIsLocked, setPeriodIsLocked] = useState(false);

  // ── Dönem listesi ──────────────────────────────────────
  useEffect(() => {
    fetchPeriods();
  }, [fetchPeriods]);

  // ── Filtre dropdown seçenekleri ──────────────────────────────────────────
  const locationOptions = useMemo(() => {
    const mapped = apiLocations.map((l) => ({ value: l.id, label: l.name }));
    if (isAdminUser || !responsibleLocationId) return mapped;
    return mapped.filter((l) => String(l.value) === responsibleLocationId);
  }, [apiLocations, isAdminUser, responsibleLocationId]);

  const unitOptions = useMemo(() => {
    const mapped = apiUnits.map((u) => ({ value: u.id, label: u.name }));
    if (isAdminUser || !responsibleUnitId) return mapped;
    return mapped.filter((u) => String(u.value) === responsibleUnitId);
  }, [apiUnits, isAdminUser, responsibleUnitId]);

  const filterConfig = useMemo(
    () => getTimesheetFilterConfig(periods, locationOptions, unitOptions, isAdminUser),
    [periods, locationOptions, unitOptions, isAdminUser],
  );

  // ── Filtreler ─────────────────────────────────────────────────────────────
  // useFilter hook'u, filtre değerlerini ve backend'e gidecek apiParams'ı yönetir.
  const { filters, apiParams, handleFilterChange, setFilters } = useFilter(
    filterConfig,
    {
      period: "",
      location: "",
      unit: "",
      search: "",
    },
  );

  // Filtre değişince sayfayı 1'e sıfırla. React 18 batching sayesinde
  // handleFilterChange + setPage(1) tek render'da birleşir → tek fetch.
  const handleFilterChangeAndReset = useCallback((key: string, value: string) => {
    handleFilterChange(key, value);
    setPage(1);
  }, [handleFilterChange]);


  // ── Resmi tatiller ──────────────────────────────────────────────────────
  const { isPublicHoliday, getHolidayName } = usePublicHolidays(filters.period || "");
  // Ref'lere alınmasının sebebi: tatil verisi yüklenince isPublicHoliday referansı
  // değişir, bu da handleDayClick → columns zincirini bozup tüm satırları yeniden
  // render ettirir. Ref ile fonksiyon aynı kalır, sadece içi güncellenir.
  const isPublicHolidayRef = useRef(isPublicHoliday);
  const getHolidayNameRef = useRef(getHolidayName);
  useEffect(() => { isPublicHolidayRef.current = isPublicHoliday; }, [isPublicHoliday]);
  useEffect(() => { getHolidayNameRef.current = getHolidayName; }, [getHolidayName]);

  // Aynı sebeple kural bağlamı da ref'te: her fetch'te yeni nesne gelir ama
  // tıklama handler'ı ve ona bağlı tüm hücreler yeniden oluşturulmamalı.
  const ruleContextRef = useRef(ruleContext);
  useEffect(() => { ruleContextRef.current = ruleContext; }, [ruleContext]);

  // Birim sorumlusu için yerleşke/birim filtreleri login olduğu bilgilere sabitlenir.
  // Bu sayede sorumlu kişi başka birimin verisine erişemez.
  useEffect(() => {
    if (isAdminUser) return;

    setFilters((prev) => {
      const nextLocation = responsibleLocationId || prev.location;
      const nextUnit = responsibleUnitId || prev.unit;

      if (prev.location === nextLocation && prev.unit === nextUnit) {
        return prev;
      }

      return {
        ...prev,
        location: nextLocation,
        unit: nextUnit,
      };
    });
  }, [isAdminUser, responsibleLocationId, responsibleUnitId, setFilters]);


  // Dönemler yüklenince mevcut ayı seç, yoksa listedeki ilk dönemi seç
  useEffect(() => {
    if (periods.length > 0 && !filters.period) {
      const currentPeriod = format(new Date(), "yyyy-MM");
      const match = periods.find((p) => p.value === currentPeriod);
      setFilters((prev) => ({
        ...prev,
        period: match ? match.value : (periods[0]?.value || ""),
      }));
    }
  }, [periods, setFilters, filters.period]);

  // ── Sayfa açılışında yerleşkeleri yükle ──────────────────────────────────
  useEffect(() => {
    fetchLocations();
  }, [fetchLocations]);

  // ── Seçili yerleşke değişince birimleri yükle ────────────────────────────
  useEffect(() => {
    handleFilterChange("unit", "");
    if (filters.location) {
      fetchUnitsByLocation(filters.location);
    }
  }, [filters.location, fetchUnitsByLocation, handleFilterChange]);

  // Filtre (apiParams) veya sayfa değişince veriyi çek.
  // handleFilterChangeAndReset ile filtre+page aynı render'da güncellenir →
  // React 18 batching → tek effect çalışması → tek fetch, çift istek yok.
  useEffect(() => {
    if (!apiParams.month) return;
    // Yanıt gelene (veya istek düşene) kadar önceki dönemin kilidi görünmesin
    const periodLocked = periodsRef.current.find((p) => p.value === apiParams.month)?.isLocked ?? false;
    setPeriodIsLocked(periodLocked);
    fetchTimesheets({ ...apiParams, page, limit: PAGE_LIMIT }).then((result) => {
      if (result.success && result.data?.rows) {
        setOriginalSnapshot(structuredClone(result.data.rows));
        setPeriodIsLocked(result.data.rows[0]?.isLocked ?? periodLocked);
      }
    }).catch(() => {});
  }, [fetchTimesheets, apiParams, page]);

  // ─────────────────────────────────────────────────────────────────────────
  // HÜCRE TIKLAMA
  // ─────────────────────────────────────────────────────────────────────────
  const handleDayClick = useCallback(
    (row: TimesheetUIRow, dateStr: string, markerCode: MarkerCode) => {
      if (isPublicHolidayRef.current(dateStr)) {
        const holidayName = getHolidayNameRef.current(dateStr) || "Resmi tatil";
        toast({
          type: "warning",
          message: `${holidayName} — bu gün resmi tatildir, işaretçi girilemez.`,
        });
        return;
      }

      // Kurallar sunucuyla aynı fonksiyonlardan gelir; sunucu kaydı yine de ayrıca doğrular
      const rules = ruleContextRef.current;
      if (!rules) return;

      const editability = getDayEditability({
        day: dateStr,
        today: rules.today,
        isPeriodLocked: row.isLocked,
        role,
      });
      if (!editability.editable && editability.reason) {
        toast({ type: "warning", message: DAY_LOCK_MESSAGES[editability.reason] });
        return;
      }

      /* Haftalık sınır anlık kontrolü. Hafta ay sınırını aşabildiği için komşu
         dönemin ücretli günleri de sayılır (sunucu bunları zaten ücretli
         olarak seçip gönderir). Kaydedilmemiş değişiklikler de sayıma dahil. */
      const outsideMarks: DayMark[] = row.outsidePeriodPaidDays.map((day) => ({ day, markerCode: MARKERS.X.code }));
      const [increase] = findWeeklyLimitIncreases({
        before: [...outsideMarks, ...toDayMarks(row.timesheet_days)],
        after: [...outsideMarks, ...toDayMarks(applyMarker(row.timesheet_days, dateStr, markerCode))],
        maxWeeklyDays: rules.maxWeeklyDays,
      });
      if (increase) {
        toast({
          type: "warning",
          message: `${row.name} ${formatWeekRangeLabel(increase.weekStart)} haftasında zaten ${increase.beforeDays.length} gün çalışmış (${describeWeekUsage(increase.weekStart, increase.beforeDays)}). Sınır: ${rules.maxWeeklyDays}.`,
        });
        return;
      }

      setTimesheets((prev) =>
        prev.map((r) => {
          if (r.id !== row.id) return r;

          const newDays = applyMarker(r.timesheet_days, dateStr, markerCode);

          // Güncel fiili çalışma gün sayısını anlık hesapla (PAID_CODES üzerinden)
          const workDaysCount = Object.values(newDays).filter((v) =>
            PAID_CODES.has(v as MarkerCode),
          ).length;

          return { ...r, timesheet_days: newDays, workDaysCount };
        }),
      );
    },

    [setTimesheets, toast, role],
  );

  // ─────────────────────────────────────────────────────────────────────────
  // DİRTY STATE
  // ─────────────────────────────────────────────────────────────────────────
  const originalSnapshotMap = useMemo(
    () => new Map(originalSnapshot.map((r) => [r.id, r])),
    [originalSnapshot],
  );

  const hasGlobalChanges = useMemo(
    () =>
      timesheets.some((r) => {
        const original = originalSnapshotMap.get(r.id);
        if (!original) return false;
        const curr = r.timesheet_days ?? {};
        const orig = original.timesheet_days ?? {};
        const currKeys = Object.keys(curr);
        if (currKeys.length !== Object.keys(orig).length) return true;
        for (const k of currKeys) {
          if (curr[k] !== orig[k]) return true;
        }
        return false;
      }),
    [timesheets, originalSnapshotMap],
  );

  const handlePageChange = useCallback((newPage: number) => {
    if (hasGlobalChanges) {
      toast({
        type: "warning",
        message: "Kaydedilmemiş değişiklikleriniz var. Lütfen önce kaydedin veya değişiklikleri geri alın.",
      });
      return;
    }
    setPage(newPage);
  }, [hasGlobalChanges, toast]);


  // ─────────────────────────────────────────────────────────────────────────
  // KAYDET
  // ─────────────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    const periodId = activePeriod?.id;

    if (!periodId) {
      toast({ type: "error", message: "Dönem bilgisi bulunamadı." });
      return;
    }

    const dirtyRows = timesheets.filter((r) => {
      const original = originalSnapshotMap.get(r.id);
      if (!original) return true;
      const curr = r.timesheet_days ?? {};
      const orig = original.timesheet_days ?? {};
      const currKeys = Object.keys(curr);
      if (currKeys.length !== Object.keys(orig).length) return true;
      for (const k of currKeys) {
        if (curr[k] !== orig[k]) return true;
      }
      return false;
    });

    const result = await saveTimesheets(periodId, dirtyRows, originalSnapshot);

    if (result.success) {
      toast({ type: "success", message: "Puantaj başarıyla kaydedildi." });
      setOriginalSnapshot(structuredClone(timesheets));
    } else {
      toast({
        type: "error",
        message: result.error || "Puantaj kaydedilemedi.",
      });
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  // DÖNEM KİLİTLEME / AÇMA (sadece ADMIN)
  // ─────────────────────────────────────────────────────────────────────────
  const handleToggleLock = async () => {
    const periodId = activePeriod?.id;
    if (!periodId) return;

    const result = await toggleLockPeriod(periodId);
    if (result.success) {
      const newState = result.data.period.isLocked;
      setPeriodIsLocked(newState);
      setTimesheets((prev) => prev.map((r) => ({ ...r, isLocked: newState })));
      toast({
        type: "success",
        message: newState
          ? "Dönem kilitlendi — veri girişi engellendi."
          : "Dönem kilidi açıldı — veri girişi serbest.",
      });
    } else {
      toast({
        type: "error",
        message: result.error || "Kilit durumu değiştirilemedi.",
      });
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  // DUYURULAR MODALİ
  // ─────────────────────────────────────────────────────────────────────────
  const handleOpenAnnouncements = async () => {
    await showModal({
      title: "Duyurular",
      size: "large",
      content: (onClose) => <AnnouncementList onClose={() => onClose(undefined)} />,
    });
    fetchUnreadCount();
  };

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER YARDIMCILARI
  // ─────────────────────────────────────────────────────────────────────────
  const activePeriod = useMemo(() => {
    return periods.find((p) => p.value === filters.period) || null;
  }, [periods, filters.period]);

  const periodDays = useMemo(() => {
    if (!activePeriod || !activePeriod.startDate || !activePeriod.endDate) {
      if (!filters.period) return [];
      const [year, month] = filters.period.split("-");
      const d = new Date(Number(year), Number(month), 0).getDate();
      return Array.from({ length: d }, (_, i) => `${year}-${month}-${String(i + 1).padStart(2, "0")}`);
    }
    try {
      const start = parseISO(activePeriod.startDate);
      const end = parseISO(activePeriod.endDate);
      return eachDayOfInterval({ start, end }).map((d) => format(d, "yyyy-MM-dd"));
    } catch {
      return [];
    }
  }, [activePeriod, filters.period]);

  const today = ruleContext?.today ?? null;
  const columns = useMemo(
    () => timesheetColumns(periodDays, handleDayClick, originalSnapshotMap, isPublicHoliday, today, role),
    [periodDays, handleDayClick, originalSnapshotMap, isPublicHoliday, today, role],
  );

  const userName = user?.username || "Kullanıcı";

  const headerActions = useMemo(() => (
    <AnimatePresence>
      {(hasGlobalChanges || isSaving) && (
        <motion.div
          key="save"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        >
          <button className="btn" onClick={handleSave} disabled={isSaving}>
            {isSaving ? "Kaydediliyor…" : "Değişiklikleri Kaydet"}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  ), [hasGlobalChanges, isSaving, handleSave]);

  return (
    <PageShell
      title={"Puantaj İşaretleme"}
      headerActions={headerActions}
      /* isLoading verilmez: PageShell yüklenirken içeriği kaldırır, arama kutusu
         da kalkıp geri gelince odak ve o arada yazılan harfler kaybolur.
         Yükleme durumu tablonun içinde gösterilir (diğer liste sayfaları gibi). */
      infoVideos={{
        modalTitle: 'Puantaj Nasıl Kullanılır?',
        byRole: {
          ADMIN: [
            { src: '/video-guides/puantaj_genel_isaretleme.mp4', title: 'Puantaj Genel İşaretleme' },
            { src: '/video-guides/puantaj_admin_veri_kitleme.mp4', title: 'Veri Kilitleme (Admin)' },
            { src: '/video-guides/puantaj_admin_duyuru_paylasma.mp4', title: 'Duyuru Paylaşma (Admin)' },
          ],
          RESPONSIBLE: [
            { src: '/video-guides/puantaj_genel_isaretleme.mp4', title: 'Puantaj Genel İşaretleme' },
            { src: '/video-guides/puantaj_genel_duyurular.mp4', title: 'Duyuruları Görüntüleme' },
          ],
          // İşaretleme rehberi bu role uymaz: hücreler kayıt almaz
          OFFICIAL: [
            { src: '/video-guides/puantaj_genel_duyurular.mp4', title: 'Duyuruları Görüntüleme' },
          ],
        },
      }}
    >
      <div className="ts-user-badge">
        <button
          className={`announcement-icon-btn${unreadCount > 0 ? " announcement-icon-btn--has-unread" : ""}`}
          onClick={handleOpenAnnouncements}
          title="Duyurular"
        >
          {unreadCount > 0 && <span className="announcement-pulse" />}
          <IoMdNotificationsOutline />
          {unreadCount > 0 && (
            <span className="announcement-badge">{unreadCount}</span>
          )}
          {showUnreadTip && (
            <span className={`unread-tooltip${unreadTipClosing ? " unread-tooltip--closing" : ""}`}>
              {unreadCount} okunmamış duyurunuz var
            </span>
          )}
        </button>
        <span className="user-info">Kullanıcı: {userName}</span>
      </div>

      {error && (
        <div className="ts-error">
          {error}
        </div>
      )}

      {/* Filters */}
      <FilterBar
        config={filterConfig}
        filters={filters}
        onFilterChange={handleFilterChangeAndReset}
      />

      {/* Dönem kilitleme — sadece ADMIN görür */}
      {isAdminUser && (
        <div className="ts-lock-row">
          <label className="ts-lock-row__label">
            <input
              type="checkbox"
              checked={periodIsLocked}
              onChange={handleToggleLock}
              disabled={isLocking}
            />
            <span>{isLocking ? "İşleniyor..." : "Veri Girişini Kilitle"}</span>
          </label>
          {periodIsLocked && (
            <span className="ts-lock-row__override-note" role="status">
              {ADMIN_OVERRIDE_BANNER_MESSAGE}
            </span>
          )}
        </div>
      )}

      <DynamicTable
        columns={columns}
        data={timesheets}
        loading={isLoading}
        {...(pagination != null ? { pagination } : {})}
        onPageChange={handlePageChange}
        renderDelayMs={50}
      />
    </PageShell>
  );
};

export default TimesheetPage;
