/**
 * Sveriges 290 kommuner med SCB:s kommunkod (Län och kommuner i kodnummerordning, SCB 2026).
 */
import rawKommuner from '../assets/kommuner.json';

export interface Kommun {
  /** Fyrsiffrig kommunkod enligt SCB, t.ex. "0380". */
  readonly kod: string;
  /** Kommunens namn enligt SCB, t.ex. "Uppsala". */
  readonly namn: string;
  /** Länets namn, t.ex. "Uppsala län". */
  readonly lan: string;
  /** Rekommenderad/använd lokal SWEREF 99-projektionszon, t.ex. "EPSG:3011". */
  readonly crs: string;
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
