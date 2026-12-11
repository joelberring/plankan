/**
 * Sveriges 290 kommuner med SCB:s kommunkod (Län och kommuner i kodnummerordning, SCB 2026)
 * samt WGS 84-koordinater (longitud, latitud) för respektive kommuns centralort.
 */
import rawKommuner from '../assets/kommuner.json';
import { isSweref99Epsg, parseEpsgCode, wgs84TillSweref } from './sweref';

export { parseEpsgCode };

export interface Kommun {
  /** Fyrsiffrig kommunkod enligt SCB, t.ex. "0380". */
  readonly kod: string;
  /** Kommunens namn enligt SCB, t.ex. "Uppsala". */
  readonly namn: string;
  /** Länets namn, t.ex. "Uppsala län". */
  readonly lan: string;
  /** Rekommenderad/använd lokal SWEREF 99-projektionszon, t.ex. "EPSG:3011". */
  readonly crs: string;
  /** Centralortens longitud i WGS 84 (decimalgrader). */
  readonly lon: number;
  /** Centralortens latitud i WGS 84 (decimalgrader). */
  readonly lat: number;
}

export const KOMMUNER: readonly Kommun[] = rawKommuner as Kommun[];

const BY_KOD = new Map(KOMMUNER.map((k) => [k.kod, k]));

/** Nationellt referenssystem som fallback när kommunkod saknas eller är okänd. */
export const DEFAULT_KOMMUN_CRS = 'EPSG:3006';

/** Kartstil som används när ingen kommunspecifik stil finns. */
export const NEUTRAL_PROFILE_ID = 'boverket_standard';

/** Kommuner som har en egen kartstil i profiles.json. */
const KOMMUN_PROFILE: Readonly<Record<string, string>> = {
  '0180': 'stockholm_stil',
  '1280': 'malmo_stil',
  '1480': 'goteborg_stil',
  '1880': 'orebro_stil',
};

export function findKommun(kod: string | null | undefined): Kommun | null {
  if (!kod) return null;
  return BY_KOD.get(String(kod).trim().padStart(4, '0')) ?? null;
}

/** Kartstil att föreslå för en kommun: kommunens egen om den finns, annars den neutrala. */
export function defaultProfileForKommun(kod: string | null | undefined): string {
  const k = findKommun(kod);
  return (k && KOMMUN_PROFILE[k.kod]) ?? NEUTRAL_PROFILE_ID;
}

/** Lokal SWEREF 99-projektionszon för en kommun, eller EPSG:3006 (SWEREF 99 TM) som fallback. */
export function defaultCrsForKommun(kod: string | null | undefined): string {
  return findKommun(kod)?.crs ?? DEFAULT_KOMMUN_CRS;
}

function resolveSweref99Epsg(targetCrs: string | undefined, fallbackCrs: string): number {
  for (const candidate of [targetCrs, fallbackCrs]) {
    if (!candidate) continue;
    try {
      const code = parseEpsgCode(candidate);
      if (isSweref99Epsg(code)) return code;
    } catch {
      // Ignorera ogiltig CRS och fall tillbaka
    }
  }
  return 3006;
}

/**
 * Projicerar kommunens centralort från WGS 84 till angiven SWEREF 99-zon
 * (eller kommunens förvalda zon om targetCrs utelämnas).
 * Returnerar [Easting, Northing] i meter, eller null om kommunkoden saknas.
 */
export function kommunCenterSweref(
  kommunkod: string,
  targetCrs?: string,
): readonly [number, number] | null {
  const k = findKommun(kommunkod);
  if (!k) return null;
  const epsg = resolveSweref99Epsg(targetCrs, k.crs);
  const [e, n] = wgs84TillSweref(k.lon, k.lat, epsg);
  return [e, n];
}

/**
 * Ortnamnet som skrivs i titelrutan ("i Uppsala"): SCB-namnet om kommunkoden är känd,
 * annars kommunnamnet utan "kommun"/"stad" (och utan genitiv-s före "stad").
 */
export function kommunOrt(
  meta: { readonly kommunkod?: string | null; readonly kommunnamn?: string | null } | null,
): string | null {
  const k = findKommun(meta?.kommunkod ?? null);
  if (k) return k.namn;
  const raw = String(meta?.kommunnamn ?? '').trim();
  if (!raw) return null;
  const m = /^(.*?)\s+(kommun|stad)$/i.exec(raw);
  if (!m) return raw;
  const base = m[1];
  if (m[2].toLowerCase() === 'stad' && /s$/.test(base)) {
    const withoutS = base.slice(0, -1);
    const known = KOMMUNER.find((x) => x.namn === withoutS);
    if (known) return known.namn;
  }
  return base;
}
