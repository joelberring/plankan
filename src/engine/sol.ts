/**
 * Solar position (NOAA / Meeus Ch. 25) and Swedish Europe/Stockholm time handling.
 *
 * Adapted from Floden (`github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a`, GPL-3.0):
 * `src/dagsljus/solposition.py` and `webb/src/flode/solval.ts`.
 *
 * Pure TypeScript, offline-only (uses `Intl.DateTimeFormat` with `timeZone: 'Europe/Stockholm'`),
 * zero DOM imports, zero `any`.
 */

import { isSweref99Epsg, parseEpsgCode, swerefTillWgs84, transformCoord } from './sweref';
import type { EngineGeometry, PlanLayersMap } from './types';

const JD_UNIX_EPOCH = 2440587.5;
const JD_J2000 = 2451545.0;
const DEG_TO_RAD = Math.PI / 180.0;
const RAD_TO_DEG = 180.0 / Math.PI;

export interface SolarDatePreset {
  readonly id: 'vardagjamning' | 'maj' | 'sommarsolstand' | 'hostdagjamning' | 'vintersolstand';
  readonly dateIso: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly defaultEnabled: boolean;
}

export const SOL_DATE_PRESETS: readonly SolarDatePreset[] = [
  {
    id: 'vardagjamning',
    dateIso: '2027-03-20',
    label: 'Vårdagjämning (20 mars)',
    shortLabel: '20 mars',
    defaultEnabled: true,
  },
  {
    id: 'maj',
    dateIso: '2027-05-01',
    label: '1 maj',
    shortLabel: '1 maj',
    defaultEnabled: true,
  },
  {
    id: 'sommarsolstand',
    dateIso: '2027-06-21',
    label: 'Sommarsolstånd (21 juni)',
    shortLabel: '21 juni',
    defaultEnabled: true,
  },
  {
    id: 'hostdagjamning',
    dateIso: '2027-09-23',
    label: 'Höstdagjämning (23 sept)',
    shortLabel: '23 sept',
    defaultEnabled: true,
  },
  {
    id: 'vintersolstand',
    dateIso: '2027-12-21',
    label: 'Vintersolstånd (21 dec)',
    shortLabel: '21 dec',
    defaultEnabled: false,
  },
];

export const SOL_DEFAULT_HOURS: readonly number[] = [9, 12, 15, 18];

export interface SolarPositionResult {
  readonly localDateIso: string;
  readonly localTimeLabel: string;
  readonly localIso: string;
  readonly utcIso: string;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly solhojdGrader: number;
  readonly azimutGrader: number;
  readonly solhojdRad: number;
  readonly azimutRad: number;
  readonly skuggfaktorMPerM: number | null;
  readonly solOverHorisont: boolean;
}

export function formatHourMinute(hourOrStr: number | string): {
  hour: number;
  minute: number;
  label: string;
} {
  if (typeof hourOrStr === 'string') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hourOrStr.trim());
    if (m) {
      const hh = Math.max(0, Math.min(23, Number(m[1])));
      const mm = Math.max(0, Math.min(59, Number(m[2])));
      return {
        hour: hh,
        minute: mm,
        label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
      };
    }
    const asNum = Number(hourOrStr);
    if (Number.isFinite(asNum)) return formatHourMinute(asNum);
  }
  const totalMin = Math.round(Number(hourOrStr) * 60);
  const hh = ((Math.floor(totalMin / 60) % 24) + 24) % 24;
  const mm = ((totalMin % 60) + 60) % 60;
  return {
    hour: hh,
    minute: mm,
    label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
  };
}

let stockholmPartsFmt: Intl.DateTimeFormat | null = null;
function getStockholmPartsFormatter(): Intl.DateTimeFormat {
  if (!stockholmPartsFmt) {
    stockholmPartsFmt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Stockholm',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }
  return stockholmPartsFmt;
}

function stockholmPartsMs(utcDate: Date): number {
  const parts = getStockholmPartsFormatter().formatToParts(utcDate);
  const get = (type: string): number => {
    const val = parts.find((p) => p.type === type)?.value ?? '0';
    return Number(val);
  };
  const y = get('year');
  const m = get('month');
  const d = get('day');
  let hh = get('hour');
  if (hh === 24) hh = 0;
  const min = get('minute');
  const sec = get('second');
  return Date.UTC(y, m - 1, d, hh, min, sec);
}

/**
 * Convert a Swedish local wall-clock date (`YYYY-MM-DD`) and time (`HH:MM` or decimal hour)
 * in `Europe/Stockholm` to UTC Date + ISO offset string (`+01:00` or `+02:00`).
 */
export function stockholmLocalToUtc(
  dateIso: string,
  timeOrHour: number | string,
): {
  utcDate: Date;
  utcIso: string;
  localIso: string;
  timeLabel: string;
  offsetMinutes: number;
} {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!dm) {
    throw new Error(`Ogiltigt datumformat (förväntade YYYY-MM-DD): ${dateIso}`);
  }
  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const { hour, minute, label } = formatHourMinute(timeOrHour);

  const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  // First guess: standard CET (+1h)
  let utcMs = wallAsUtcMs - 3600_000;
  for (let pass = 0; pass < 2; pass++) {
    const observedWallMs = stockholmPartsMs(new Date(utcMs));
    utcMs += wallAsUtcMs - observedWallMs;
  }

  const utcDate = new Date(utcMs);
  const offsetMinutes = Math.round((wallAsUtcMs - utcMs) / 60_000);
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMinutes);
  const offH = String(Math.floor(absMin / 60)).padStart(2, '0');
  const offM = String(absMin % 60).padStart(2, '0');

  return {
    utcDate,
    utcIso: utcDate.toISOString().replace('.000Z', 'Z'),
    localIso: `${dm[1]}-${dm[2]}-${dm[3]}T${label}:00${sign}${offH}:${offM}`,
    timeLabel: label,
    offsetMinutes,
  };
}

export function julianDayUtc(utcDate: Date): number {
  return utcDate.getTime() / 86400000.0 + JD_UNIX_EPOCH;
}

export function solarDeclinationAndEqOfTime(jd: number): {
  declinationRad: number;
  equationOfTimeMin: number;
} {
  const t = (jd - JD_J2000) / 36525.0;
  const l0Deg = (((280.46646 + t * (36000.76983 + t * 0.0003032)) % 360.0) + 360.0) % 360.0;
  const l0 = l0Deg * DEG_TO_RAD;
  const m = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * DEG_TO_RAD;
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c =
    Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2.0 * m) * (0.019993 - 0.000101 * t) +
    Math.sin(3.0 * m) * 0.000289;
  const sannLon = l0Deg + c;
  const omega = (125.04 - 1934.136 * t) * DEG_TO_RAD;
  const skenbarLon = (sannLon - 0.00569 - 0.00478 * Math.sin(omega)) * DEG_TO_RAD;
  const eps0 =
    23.0 + (26.0 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60.0) / 60.0;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * DEG_TO_RAD;

  const declinationRad = Math.asin(Math.sin(eps) * Math.sin(skenbarLon));
  const y = Math.tan(eps / 2.0) ** 2;
  const equationOfTimeMin =
    4.0 *
    RAD_TO_DEG *
    (y * Math.sin(2.0 * l0) -
      2.0 * e * Math.sin(m) +
      4.0 * e * y * Math.sin(m) * Math.cos(2.0 * l0) -
      0.5 * y * y * Math.sin(4.0 * l0) -
      1.25 * e * e * Math.sin(2.0 * m));

  return { declinationRad, equationOfTimeMin };
}

function atmosphericRefractionRad(altRad: number): number {
  const h = altRad * RAD_TO_DEG;
  if (h <= -1.0) return 0.0;
  const arcMin = 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG_TO_RAD);
  return (arcMin / 60.0) * DEG_TO_RAD;
}

/**
 * Compute solar altitude and clockwise-from-North azimuth (both in radians) for UTC timestamp & WGS84 coords.
 */
export function solpositionUtcRad(
  utcDate: Date,
  latDeg: number,
  lonDeg: number,
  refraction = false,
): { hojdRad: number; azimutRad: number } {
  if (!Number.isFinite(latDeg) || latDeg <= -90.0 || latDeg >= 90.0) {
    throw new Error(`Latitud måste ligga mellan -90 och 90 grader, fick ${latDeg}.`);
  }
  if (!Number.isFinite(lonDeg) || lonDeg < -180.0 || lonDeg > 360.0) {
    throw new Error(`Longitud ogiltig: ${lonDeg}.`);
  }

  const jd = julianDayUtc(utcDate);
  const { declinationRad: dekl, equationOfTimeMin: eqTime } = solarDeclinationAndEqOfTime(jd);
  const utcMin = (((jd + 0.5) % 1.0) + 1.0) % 1.0 * 1440.0;
  const trueSolarTimeMin = (((utcMin + eqTime + 4.0 * lonDeg) % 1440.0) + 1440.0) % 1440.0;
  const hourAngle = (trueSolarTimeMin / 4.0 - 180.0) * DEG_TO_RAD;
  const lat = latDeg * DEG_TO_RAD;

  const sinH = Math.max(
    -1.0,
    Math.min(1.0, Math.sin(lat) * Math.sin(dekl) + Math.cos(lat) * Math.cos(dekl) * Math.cos(hourAngle)),
  );
  let hojdRad = Math.asin(sinH);
  const az = Math.atan2(
    Math.sin(hourAngle),
    Math.cos(hourAngle) * Math.sin(lat) - Math.tan(dekl) * Math.cos(lat),
  );
  const azimutRad = (((az + Math.PI) % (2.0 * Math.PI)) + 2.0 * Math.PI) % (2.0 * Math.PI);

  if (refraction) {
    hojdRad += atmosphericRefractionRad(hojdRad);
  }
  return { hojdRad, azimutRad };
}

export function crsCoordToWgs84(
  easting: number,
  northing: number,
  crs = 'EPSG:3011',
): { latDeg: number; lonDeg: number } {
  const FALLBACK_WGS84 = { latDeg: 59.3293, lonDeg: 18.0686 };
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
    return FALLBACK_WGS84;
  }
  try {
    const epsg = parseEpsgCode(crs);
    const [lon, lat] = isSweref99Epsg(epsg)
      ? swerefTillWgs84(easting, northing, epsg)
      : transformCoord(easting, northing, crs, 'EPSG:4326');
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat <= -89.9 ||
      lat >= 89.9 ||
      lon < -180.0 ||
      lon > 360.0
    ) {
      return FALLBACK_WGS84;
    }
    return { latDeg: lat, lonDeg: lon };
  } catch {
    return FALLBACK_WGS84;
  }
}

export function computeSolarPositionFromLatLonStockholm(
  dateIso: string,
  timeOrHour: number | string,
  latDeg: number,
  lonDeg: number,
  refraction = false,
): SolarPositionResult {
  const { utcDate, utcIso, localIso, timeLabel } = stockholmLocalToUtc(dateIso, timeOrHour);
  const { hojdRad, azimutRad } = solpositionUtcRad(utcDate, latDeg, lonDeg, refraction);

  const solhojdGrader = hojdRad * RAD_TO_DEG;
  const azimutGrader = azimutRad * RAD_TO_DEG;
  const solOverHorisont = solhojdGrader > 0.0;
  const skuggfaktorMPerM = solOverHorisont ? 1.0 / Math.tan(hojdRad) : null;

  return {
    localDateIso: dateIso.trim(),
    localTimeLabel: timeLabel,
    localIso,
    utcIso,
    latDeg,
    lonDeg,
    solhojdGrader,
    azimutGrader,
    solhojdRad: hojdRad,
    azimutRad,
    skuggfaktorMPerM,
    solOverHorisont,
  };
}

export function computeSolarPositionStockholm(
  dateIso: string,
  timeOrHour: number | string,
  easting: number,
  northing: number,
  crs = 'EPSG:3011',
  refraction = false,
): SolarPositionResult {
  const { latDeg, lonDeg } = crsCoordToWgs84(easting, northing, crs);
  return computeSolarPositionFromLatLonStockholm(dateIso, timeOrHour, latDeg, lonDeg, refraction);
}

function walkGeomCoords(geom: EngineGeometry | null | undefined, cb: (x: number, y: number) => void): void {
  if (!geom) return;
  if (geom.type === 'Point') {
    if (geom.coordinates.length >= 2) cb(geom.coordinates[0], geom.coordinates[1]);
  } else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
    for (const c of geom.coordinates) {
      if (c.length >= 2) cb(c[0], c[1]);
    }
  } else if (geom.type === 'MultiLineString' || geom.type === 'Polygon') {
    for (const ring of geom.coordinates) {
      for (const c of ring) {
        if (c.length >= 2) cb(c[0], c[1]);
      }
    }
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        for (const c of ring) {
          if (c.length >= 2) cb(c[0], c[1]);
        }
      }
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) walkGeomCoords(sub, cb);
  }
}

export function computePlanCentroid(
  layers: Pick<PlanLayersMap, 'planomrade' | 'anvandningsomrade' | 'byggratt_3d'>,
  crs = 'EPSG:3011',
): { easting: number; northing: number; latDeg: number; lonDeg: number } {
  let minE = Infinity;
  let minN = Infinity;
  let maxE = -Infinity;
  let maxN = -Infinity;

  const scanFeatures = (feats: readonly { geometry: EngineGeometry | null }[]): void => {
    for (const f of feats) {
      walkGeomCoords(f.geometry, (x, y) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (x < minE) minE = x;
        if (x > maxE) maxE = x;
        if (y < minN) minN = y;
        if (y > maxN) maxN = y;
      });
    }
  };

  scanFeatures(layers.planomrade);
  if (!Number.isFinite(minE)) scanFeatures(layers.anvandningsomrade);
  if (!Number.isFinite(minE)) scanFeatures(layers.byggratt_3d);

  let defaultE = 142400.0;
  let defaultN = 6582400.0;
  try {
    if (parseEpsgCode(crs) === 3006) {
      defaultE = 674000.0;
      defaultN = 6580000.0;
    }
  } catch {
    // Keep default SWEREF fallback coordinates
  }

  const easting = Number.isFinite(minE) ? 0.5 * (minE + maxE) : defaultE;
  const northing = Number.isFinite(minN) ? 0.5 * (minN + maxN) : defaultN;
  const { latDeg, lonDeg } = crsCoordToWgs84(easting, northing, crs);
  return { easting, northing, latDeg, lonDeg };
}
