/*
 * Källa: github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a (GPL-3.0), webb/src/sweref.ts
 *
 * SWEREF 99 (EPSG:3006–3018) <-> WGS 84, Gauss–Krüger enligt Lantmäteriets formler
 * (transversell Mercator, GRS 80), samt RT 90 <-> SWEREF 99 via proj4.
 */

import proj4 from 'proj4';

const A = 6378137.0;
const F = 1 / 298.257222101;
const FALSK_N = 0.0;

export interface SwerefZon {
  readonly name: string;
  readonly displayName: string;
  readonly lon0Grader: number;
  readonly k0: number;
  readonly falskE: number;
}

/** Alla 13 officiella svenska SWEREF 99-zoner (EPSG:3006–3018). */
export const SWEREF99_ZONER: Readonly<Record<number, SwerefZon>> = {
  3006: { name: 'SWEREF99 TM', displayName: 'SWEREF 99 TM', lon0Grader: 15.0, k0: 0.9996, falskE: 500000.0 },
  3007: { name: 'SWEREF99 12 00', displayName: 'SWEREF 99 12 00', lon0Grader: 12.0, k0: 1.0, falskE: 150000.0 },
  3008: { name: 'SWEREF99 13 30', displayName: 'SWEREF 99 13 30', lon0Grader: 13.5, k0: 1.0, falskE: 150000.0 },
  3009: { name: 'SWEREF99 15 00', displayName: 'SWEREF 99 15 00', lon0Grader: 15.0, k0: 1.0, falskE: 150000.0 },
  3010: { name: 'SWEREF99 16 30', displayName: 'SWEREF 99 16 30', lon0Grader: 16.5, k0: 1.0, falskE: 150000.0 },
  3011: { name: 'SWEREF99 18 00', displayName: 'SWEREF 99 18 00', lon0Grader: 18.0, k0: 1.0, falskE: 150000.0 },
  3012: { name: 'SWEREF99 14 15', displayName: 'SWEREF 99 14 15', lon0Grader: 14.25, k0: 1.0, falskE: 150000.0 },
  3013: { name: 'SWEREF99 15 45', displayName: 'SWEREF 99 15 45', lon0Grader: 15.75, k0: 1.0, falskE: 150000.0 },
  3014: { name: 'SWEREF99 17 15', displayName: 'SWEREF 99 17 15', lon0Grader: 17.25, k0: 1.0, falskE: 150000.0 },
  3015: { name: 'SWEREF99 18 45', displayName: 'SWEREF 99 18 45', lon0Grader: 18.75, k0: 1.0, falskE: 150000.0 },
  3016: { name: 'SWEREF99 20 15', displayName: 'SWEREF 99 20 15', lon0Grader: 20.25, k0: 1.0, falskE: 150000.0 },
  3017: { name: 'SWEREF99 21 45', displayName: 'SWEREF 99 21 45', lon0Grader: 21.75, k0: 1.0, falskE: 150000.0 },
  3018: { name: 'SWEREF99 23 15', displayName: 'SWEREF 99 23 15', lon0Grader: 23.25, k0: 1.0, falskE: 150000.0 },
};

const RT90_PROJ4_DEFS: Readonly<Record<number, string>> = {
  3019: '+proj=tmerc +lat_0=0 +lon_0=11.30827777777778 +k=1 +x_0=1500000 +y_0=0 +ellps=bessel +towgs84=414.1,41.3,603.1,-0.855,2.141,-7.023,0 +units=m +no_defs +type=crs',
  3020: '+proj=tmerc +lat_0=0 +lon_0=13.55827777777778 +k=1 +x_0=1500000 +y_0=0 +ellps=bessel +towgs84=414.1,41.3,603.1,-0.855,2.141,-7.023,0 +units=m +no_defs +type=crs',
  3021: '+proj=tmerc +lat_0=0 +lon_0=15.80827777777778 +k=1 +x_0=1500000 +y_0=0 +ellps=bessel +towgs84=414.1,41.3,603.1,-0.855,2.141,-7.023,0 +units=m +no_defs +type=crs',
  3022: '+proj=tmerc +lat_0=0 +lon_0=18.05827777777778 +k=1 +x_0=1500000 +y_0=0 +ellps=bessel +towgs84=414.1,41.3,603.1,-0.855,2.141,-7.023,0 +units=m +no_defs +type=crs',
  3023: '+proj=tmerc +lat_0=0 +lon_0=20.30827777777778 +k=1 +x_0=1500000 +y_0=0 +ellps=bessel +towgs84=414.1,41.3,603.1,-0.855,2.141,-7.023,0 +units=m +no_defs +type=crs',
  3024: '+proj=tmerc +lat_0=0 +lon_0=22.55827777777778 +k=1 +x_0=1500000 +y_0=0 +ellps=bessel +towgs84=414.1,41.3,603.1,-0.855,2.141,-7.023,0 +units=m +no_defs +type=crs',
};

let proj4Initialized = false;

function ensureProj4Defs(): void {
  if (proj4Initialized) return;
  for (const [code, zon] of Object.entries(SWEREF99_ZONER)) {
    proj4.defs(
      `EPSG:${code}`,
      `+proj=tmerc +lat_0=0 +lon_0=${zon.lon0Grader} +k=${zon.k0} +x_0=${zon.falskE} +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs`,
    );
  }
  for (const [code, def] of Object.entries(RT90_PROJ4_DEFS)) {
    proj4.defs(`EPSG:${code}`, def);
  }
  proj4Initialized = true;
}

function hamtaZon(epsg: number): SwerefZon {
  const zon = SWEREF99_ZONER[epsg];
  if (!zon) throw new Error(`Okänd SWEREF 99-zon: EPSG:${epsg}`);
  return zon;
}

const E2 = F * (2 - F);
const N = F / (2 - F);
const A_HAT = (A / (1 + N)) * (1 + (N * N) / 4 + (N * N * N * N) / 64);

const KA = E2;
const KB = (5 * E2 ** 2 - E2 ** 3) / 6;
const KC = (104 * E2 ** 3 - 45 * E2 ** 4) / 120;
const KD = (1237 * E2 ** 4) / 1260;
const BETA = [
  N / 2 - (2 * N ** 2) / 3 + (5 * N ** 3) / 16 + (41 * N ** 4) / 180,
  (13 * N ** 2) / 48 - (3 * N ** 3) / 5 + (557 * N ** 4) / 1440,
  (61 * N ** 3) / 240 - (103 * N ** 4) / 140,
  (49561 * N ** 4) / 161280,
];
const DELTA = [
  N / 2 - (2 * N ** 2) / 3 + (37 * N ** 3) / 96 - N ** 4 / 360,
  N ** 2 / 48 + N ** 3 / 15 - (437 * N ** 4) / 1440,
  (17 * N ** 3) / 480 - (37 * N ** 4) / 840,
  (4397 * N ** 4) / 161280,
];
const AS = E2 + E2 ** 2 + E2 ** 3 + E2 ** 4;
const BS = -(7 * E2 ** 2 + 17 * E2 ** 3 + 30 * E2 ** 4) / 6;
const CS = (224 * E2 ** 3 + 889 * E2 ** 4) / 120;
const DS = -(4279 * E2 ** 4) / 1260;

const GRAD = Math.PI / 180;

export function parseEpsgCode(crs: string): number {
  const cleaned = crs.trim().toUpperCase();
  if (!cleaned.startsWith('EPSG:')) {
    throw new Error(`CRS must be formatted as 'EPSG:<code>', got ${crs}`);
  }
  const code = Number(cleaned.slice(5));
  if (!Number.isInteger(code)) {
    throw new Error(`Invalid EPSG code in CRS: ${crs}`);
  }
  return code;
}

export function isSweref99Epsg(epsg: number): boolean {
  return epsg in SWEREF99_ZONER;
}

export function isRt90Epsg(epsg: number): boolean {
  return epsg in RT90_PROJ4_DEFS;
}

/**
 * Formaterar SWEREF 99-namn för visning i UI med mellanslag ("SWEREF 99 TM", "SWEREF 99 18 00").
 * `zon.name` ("SWEREF99 ...") behålls oförändrad för GeoPackage/WKT-kompatibilitet.
 */
export function formatSwerefDisplayName(epsgOrName: number | string): string {
  if (typeof epsgOrName === 'number') {
    return SWEREF99_ZONER[epsgOrName]?.displayName ?? `EPSG:${epsgOrName}`;
  }
  const trimmed = epsgOrName.trim();
  const epsgMatch = /^(?:EPSG:)?(\d+)$/i.exec(trimmed);
  if (epsgMatch) {
    const code = Number(epsgMatch[1]);
    if (code in SWEREF99_ZONER) {
      return SWEREF99_ZONER[code].displayName;
    }
    return trimmed.toUpperCase().startsWith('EPSG:') ? trimmed.toUpperCase() : `EPSG:${code}`;
  }
  return trimmed.replace(/\bSWEREF\s*99(?![0-9])/gi, 'SWEREF 99');
}

/** WGS 84 (lon, lat i grader) till valfri SWEREF 99-zon (standard EPSG:3011, E, N i meter). */
export function wgs84TillSweref(lonGrader: number, latGrader: number, epsg = 3011): [number, number] {
  const zon = hamtaZon(epsg);
  const lat = latGrader * GRAD;
  const dlon = (lonGrader - zon.lon0Grader) * GRAD;
  const s = Math.sin(lat);
  const latStjarna = lat - s * Math.cos(lat) * (KA + KB * s ** 2 + KC * s ** 4 + KD * s ** 6);
  const xi = Math.atan(Math.tan(latStjarna) / Math.cos(dlon));
  const eta = Math.atanh(Math.cos(latStjarna) * Math.sin(dlon));
  let x = xi;
  let y = eta;
  for (let j = 1; j <= 4; j++) {
    const b = BETA[j - 1];
    x += b * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    y += b * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  return [zon.k0 * A_HAT * y + zon.falskE, zon.k0 * A_HAT * x + FALSK_N];
}

/** Valfri SWEREF 99-zon (standard EPSG:3011, E, N i meter) till WGS 84 (lon, lat i grader). */
export function swerefTillWgs84(e: number, n: number, epsg = 3011): [number, number] {
  const zon = hamtaZon(epsg);
  const xi = (n - FALSK_N) / (zon.k0 * A_HAT);
  const eta = (e - zon.falskE) / (zon.k0 * A_HAT);
  let xiP = xi;
  let etaP = eta;
  for (let j = 1; j <= 4; j++) {
    const d = DELTA[j - 1];
    xiP -= d * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= d * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const latStjarna = Math.asin(Math.sin(xiP) / Math.cosh(etaP));
  const dlon = Math.atan(Math.sinh(etaP) / Math.cos(xiP));
  const s = Math.sin(latStjarna);
  const lat =
    latStjarna + s * Math.cos(latStjarna) * (AS + BS * s ** 2 + CS * s ** 4 + DS * s ** 6);
  return [zon.lon0Grader + dlon / GRAD, lat / GRAD];
}

/** RT 90 (E, N i meter) till SWEREF 99 (E, N i meter) via proj4. */
export function rt90TillSweref(
  easting: number,
  northing: number,
  fromRt90Epsg = 3021,
  toSwerefEpsg = 3011,
): [number, number] {
  if (!isRt90Epsg(fromRt90Epsg)) {
    throw new Error(`Okänd RT 90-zon: EPSG:${fromRt90Epsg}`);
  }
  if (!isSweref99Epsg(toSwerefEpsg)) {
    throw new Error(`Okänd SWEREF 99-zon: EPSG:${toSwerefEpsg}`);
  }
  ensureProj4Defs();
  const [x, y] = proj4(`EPSG:${fromRt90Epsg}`, `EPSG:${toSwerefEpsg}`, [easting, northing]);
  return [x, y];
}

/** SWEREF 99 (E, N i meter) till RT 90 (E, N i meter) via proj4. */
export function swerefTillRt90(
  easting: number,
  northing: number,
  fromSwerefEpsg = 3011,
  toRt90Epsg = 3021,
): [number, number] {
  if (!isSweref99Epsg(fromSwerefEpsg)) {
    throw new Error(`Okänd SWEREF 99-zon: EPSG:${fromSwerefEpsg}`);
  }
  if (!isRt90Epsg(toRt90Epsg)) {
    throw new Error(`Okänd RT 90-zon: EPSG:${toRt90Epsg}`);
  }
  ensureProj4Defs();
  const [x, y] = proj4(`EPSG:${fromSwerefEpsg}`, `EPSG:${toRt90Epsg}`, [easting, northing]);
  return [x, y];
}

/** Allmän koordinattransformation mellan EPSG:4326, EPSG:3006–3018 och RT 90 (EPSG:3019–3024). */
export function transformCoord(
  x: number,
  y: number,
  fromCrs: string,
  toCrs: string,
): [number, number] {
  const fromCode = parseEpsgCode(fromCrs);
  const toCode = parseEpsgCode(toCrs);
  if (fromCode === toCode) return [x, y];

  if (fromCode === 4326 && isSweref99Epsg(toCode)) {
    return wgs84TillSweref(x, y, toCode);
  }
  if (isSweref99Epsg(fromCode) && toCode === 4326) {
    return swerefTillWgs84(x, y, fromCode);
  }
  if (isSweref99Epsg(fromCode) && isSweref99Epsg(toCode)) {
    const [lon, lat] = swerefTillWgs84(x, y, fromCode);
    return wgs84TillSweref(lon, lat, toCode);
  }
  if (isRt90Epsg(fromCode) && isSweref99Epsg(toCode)) {
    return rt90TillSweref(x, y, fromCode, toCode);
  }
  if (isSweref99Epsg(fromCode) && isRt90Epsg(toCode)) {
    return swerefTillRt90(x, y, fromCode, toCode);
  }

  ensureProj4Defs();
  const [tx, ty] = proj4(`EPSG:${fromCode}`, `EPSG:${toCode}`, [x, y]);
  return [tx, ty];
}
