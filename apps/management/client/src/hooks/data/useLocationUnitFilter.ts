/* ========================================================================
   USE LOCATION UNIT FILTER
   Yerleşke/birim filtresi için tekrar kullanılabilir hook.
   Yerleşke değiştiğinde birimleri otomatik yükler,
   yerleşke temizlendiğinde birim filtresini sıfırlar.
   ======================================================================== */
import { useCallback, useEffect, useMemo } from 'react';

import { useLocationsAndUnits } from './useLocationsAndUnits';

// ─── Tipler ───────────────────────────────────────────────────────────────────

interface FilterOption {
  label: string;
  value: string;
}

interface UseLocationUnitFilterReturn {
  locationOptions: FilterOption[];
  unitOptions: FilterOption[];
  refreshOptions: () => Promise<void>;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useLocationUnitFilter(
  locationIdFilter: string,
  handleFilterChange: (key: string, value: string) => void,
): UseLocationUnitFilterReturn {
  const {
    locations: apiLocations,
    units: apiUnits,
    fetchLocations,
    fetchUnitsByLocation,
  } = useLocationsAndUnits();

  useEffect(() => {
    void fetchLocations();
  }, [fetchLocations]);

  useEffect(() => {
    handleFilterChange('unitId', '');
    if (locationIdFilter) {
      void fetchUnitsByLocation(locationIdFilter);
    }
  }, [locationIdFilter, fetchUnitsByLocation, handleFilterChange]);

  const locationOptions = useMemo<FilterOption[]>(
    () => apiLocations.map((l) => ({ label: l.name, value: String(l.id) })),
    [apiLocations],
  );

  const unitOptions = useMemo<FilterOption[]>(
    () => apiUnits.map((u) => ({ label: u.name, value: String(u.id) })),
    [apiUnits],
  );

  // Seçili birim filtresini sıfırlamadan listeleri yeniler (ör. içe aktarım yeni yerleşke açtığında)
  const refreshOptions = useCallback(async () => {
    await fetchLocations();
    if (locationIdFilter) await fetchUnitsByLocation(locationIdFilter);
  }, [fetchLocations, fetchUnitsByLocation, locationIdFilter]);

  return { locationOptions, unitOptions, refreshOptions };
}
