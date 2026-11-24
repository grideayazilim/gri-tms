/* ========================================================================
   YERLEŞKE / BİRİM EŞLEŞTİRİCİ (LOCATION MATCHER)
   Toplu içe aktarımda Excel'deki yerleşke ve birimleri sistemdeki kayıtlarla
   eşleştirir; olmayanlar için oluşturulacak kaydın bilgisini üretir.
   ======================================================================== */

interface LocationRecord {
  id: string;
  name: string;
  programNo: string;
}

interface UnitRecord {
  id: string;
  locationId: string;
  name: string;
}

export type LocationResolution =
  | { status: 'existing'; location: LocationRecord }
  | { status: 'new'; name: string; programNo: string }
  | { status: 'conflict'; message: string };

export type UnitResolution =
  | { status: 'existing'; unit: UnitRecord }
  | { status: 'new'; name: string }
  | { status: 'conflict'; message: string };

export interface LocationMatcher {
  resolveLocation(name: string, programNo: string | null): LocationResolution;
  resolveUnit(location: LocationRecord, name: string): UnitResolution;
  addLocation(location: LocationRecord): void;
  addUnit(unit: UnitRecord): void;
}

// ============================================================
// Normalizasyon yardımcıları
// ============================================================

const TR_ASCII_FOLD: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };

/** Kayıtta saklanacak ad: kırpılır, boşluklar teke iner, tr-TR büyük harfe çevrilir. */
export function toDisplayName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR');
}

/** Ad karşılaştırma anahtarı: "ETLIK" ile "ETLİK" aynı yerleşke sayılır. */
export function toNameKey(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşü]/g, (ch) => TR_ASCII_FOLD[ch] ?? ch);
}

/** Program No karşılaştırma anahtarı. Excel sayı hücresi baştaki sıfırları düşürdüğü için
    yalnızca rakamdan oluşan numaralar sıfırsız karşılaştırılır. */
export function toProgramNoKey(value: string): string {
  const compact = value.replace(/\s+/g, '').toLocaleUpperCase('tr-TR');
  return /^\d+$/.test(compact) ? compact.replace(/^0+(?=\d)/, '') : compact;
}

/** Program No'suz yeni yerleşke için numara üretir: "KUZEY KAMPÜSÜ" → "KK-0". */
export function generateProgramNo(name: string, isTaken: (programNo: string) => boolean): string {
  const words = toNameKey(name)
    .split(' ')
    .map((word) => word.replace(/[^a-z]/g, ''))
    .filter(Boolean);

  let base = words.map((word) => word[0]).join('').slice(0, 10);
  if (base.length < 2) base = words.join('').slice(0, 3);
  const prefix = (base || 'yrl').toUpperCase();

  for (let suffix = 0; ; suffix++) {
    const candidate = `${prefix}-${suffix}`;
    if (!isTaken(candidate)) return candidate;
  }
}

// ============================================================
// Eşleştirici
// ============================================================

function pushToGroup<T>(map: Map<string, T[]>, key: string, value: T): void {
  const group = map.get(key);
  if (group) group.push(value);
  else map.set(key, [value]);
}

/* Ad ve Program No birlikte tek bir yerleşkeyi göstermelidir. Program No boşsa yalnızca
   ada bakılır; ikisi çelişiyor ya da hangi kayıt olduğu belirsizse satır reddedilir. */
export function createLocationMatcher(
  locations: readonly LocationRecord[],
  units: readonly UnitRecord[],
): LocationMatcher {
  const locationsByName = new Map<string, LocationRecord[]>();
  const locationsByProgramNo = new Map<string, LocationRecord[]>();
  const unitsByName = new Map<string, UnitRecord[]>();

  const unitKey = (locationId: string, name: string) => `${locationId}:${toNameKey(name)}`;

  const addLocation = (location: LocationRecord) => {
    pushToGroup(locationsByName, toNameKey(location.name), location);
    pushToGroup(locationsByProgramNo, toProgramNoKey(location.programNo), location);
  };

  const addUnit = (unit: UnitRecord) => {
    pushToGroup(unitsByName, unitKey(unit.locationId, unit.name), unit);
  };

  locations.forEach(addLocation);
  units.forEach(addUnit);

  const resolveLocation = (rawName: string, rawProgramNo: string | null): LocationResolution => {
    const name = toDisplayName(rawName);
    const nameKey = toNameKey(name);
    const candidates = locationsByName.get(nameKey) ?? [];
    const programNo = rawProgramNo?.trim() || null;

    if (programNo) {
      // "012" ile "12" gibi yalnızca anahtarda eşleşen birden fazla kayıt varsa birebir yazılan kazanır
      const owners = locationsByProgramNo.get(toProgramNoKey(programNo)) ?? [];
      const [onlyOwner] = owners;
      const owner = owners.find((location) => location.programNo.trim() === programNo)
        ?? (owners.length === 1 ? onlyOwner : undefined);

      if (owners.length > 1 && !owner) {
        return {
          status: 'conflict',
          message: `'${programNo}' program numarası birden fazla yerleşkeyle eşleşiyor; numarayı sistemdeki gibi birebir yazın`,
        };
      }
      if (owner) {
        if (toNameKey(owner.name) === nameKey) return { status: 'existing', location: owner };
        return {
          status: 'conflict',
          message: `'${programNo}' program numarası '${owner.name}' yerleşkesine ait, Excel'de '${name}' yazıyor`,
        };
      }

      const [registered] = candidates;
      if (candidates.length === 1 && registered) {
        return {
          status: 'conflict',
          message: `'${name}' yerleşkesi sistemde '${registered.programNo}' program numarasıyla kayıtlı, Excel'de '${programNo}' yazıyor`,
        };
      }
      if (candidates.length > 1) {
        return {
          status: 'conflict',
          message: `'${name}' adındaki yerleşkelerin hiçbiri '${programNo}' program numarasıyla kayıtlı değil`,
        };
      }
      return { status: 'new', name, programNo };
    }

    const [match] = candidates;
    if (candidates.length === 1 && match) return { status: 'existing', location: match };
    if (candidates.length > 1) {
      return {
        status: 'conflict',
        message: `'${name}' adında birden fazla yerleşke var; ayırt etmek için Program No sütununu doldurun`,
      };
    }

    const generated = generateProgramNo(name, (candidate) =>
      locationsByProgramNo.has(toProgramNoKey(candidate)),
    );
    return { status: 'new', name, programNo: generated };
  };

  const resolveUnit = (location: LocationRecord, rawName: string): UnitResolution => {
    const name = toDisplayName(rawName);
    const matches = unitsByName.get(unitKey(location.id, name)) ?? [];

    const [match] = matches;
    if (matches.length === 1 && match) return { status: 'existing', unit: match };
    if (matches.length > 1) {
      return {
        status: 'conflict',
        message: `'${location.name}' yerleşkesinde '${name}' adında birden fazla birim var`,
      };
    }
    return { status: 'new', name };
  };

  return { resolveLocation, resolveUnit, addLocation, addUnit };
}
