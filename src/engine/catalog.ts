import { gunzipSync } from 'fflate';
import catalogSlimGzBase64 from '../assets/catalog.slim.json.gz?base64';

export const CATALOG_ATTRIBUTION = 'Källa: Boverket, Planbestämmelsekatalogen';
export const DEFAULT_RELEASE_ID = 7;

const PLACEHOLDER_RE = /\[([^\]]+)\]/g;
const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];

export function toSubscript(text: string): string {
  return String(text).replace(/[0-9]/g, (d) => SUBSCRIPT_DIGITS[Number(d)]);
}

export function parseDecimal(value: string | number): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid decimal number: ${value}`);
    }
    return value;
  }
  if (typeof value !== 'string') {
    throw new Error(`Unsupported decimal type: ${typeof value}`);
  }
  const cleaned = value.trim().replace(/\u00a0/g, '').replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) {
    throw new Error('Empty string is not a valid decimal number');
  }
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid decimal string: ${value}`);
  }
  return parsed;
}

export function formatSvDecimal(value: string | number): string {
  const num = parseDecimal(value);
  if (Number.isInteger(num)) {
    return String(Math.trunc(num));
  }
  const fixed = num.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return fixed.replace('.', ',');
}

export interface PlaceholderSpec {
  readonly raw: string;
  readonly name: string;
  readonly valueType: string;
}

export interface ProvisionEntry {
  readonly uuid: string;
  readonly bestammelsekod: string;
  readonly beteckning: string;
  readonly bestammelseformulering: string;
  readonly anvandningsform: string | null;
  readonly bestammelsetyp: string;
  readonly kategori: string;
  readonly underkategori: string | null;
  readonly geometrityp: string;
  readonly farg: string | null;
  readonly symbol: string | null;
  readonly lagstod: string | null;
  readonly kapitel: string | null;
  readonly paragraf: string | null;
  readonly stycke: string | null;
  readonly punkt: string | null;
  readonly forklaring: string | null;
  readonly uttrycktvarde: string | null;
  readonly slutargalla: string | null;
  readonly tolkningsbestammelse: boolean;
  readonly isActiveForNewPlan: boolean;
  readonly placeholders: readonly PlaceholderSpec[];
}

export interface InactiveProvisionInfo {
  readonly uuid: string;
  readonly bestammelsekod: string | null;
  readonly beteckning: string | null;
  readonly slutargalla: string | null;
  readonly tolkningsbestammelse: boolean;
}

export interface CatalogSearchOptions {
  query?: string;
  anvandningsform?: string | null;
  bestammelsetyp?: string | null;
  kategori?: string | null;
  geometrityp?: string | null;
}

interface RawSlimEntry {
  id: string;
  bestammelsekod?: string;
  beteckning?: string;
  bestammelseformulering?: string;
  anvandningsform?: string | null;
  bestammelsetyp?: string;
  kategori?: string;
  underkategori?: string | null;
  geometrityp?: string;
  farg?: string | null;
  symbol?: string | null;
  lagstod?: string | null;
  kapitel?: string | null;
  paragraf?: string | null;
  stycke?: string | null;
  punkt?: string | null;
  forklaring?: string | null;
  uttrycktvarde?: string | null;
}

interface RawInactiveEntry {
  bestammelsekod: string | null;
  beteckning: string | null;
  slutargalla: string | null;
  tolkningsbestammelse: boolean;
}

interface RawSlimCatalog {
  id: number;
  namn: string;
  publicerad: string | null;
  bestammelser: RawSlimEntry[];
  inactiveIds: Record<string, RawInactiveEntry>;
}

function optStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const text = String(val);
  return text === '' ? null : text;
}

export function extractPlaceholdersFromTexts(...texts: readonly string[]): PlaceholderSpec[] {
  const seen = new Set<string>();
  const ordered: PlaceholderSpec[] = [];
  for (const text of texts) {
    if (!text) continue;
    PLACEHOLDER_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PLACEHOLDER_RE.exec(text)) !== null) {
      const raw = match[0];
      if (seen.has(raw)) continue;
      const inner = match[1];
      const colonIdx = inner.indexOf(':');
      const name = (colonIdx >= 0 ? inner.slice(0, colonIdx) : inner).trim();
      const valueType = (colonIdx >= 0 ? inner.slice(colonIdx + 1) : 'text').trim().toLowerCase();
      seen.add(raw);
      ordered.push({ raw, name, valueType });
    }
  }
  return ordered;
}

function entryFromRaw(item: RawSlimEntry): ProvisionEntry {
  const beteckning = String(item.beteckning ?? '');
  const formulering = String(item.bestammelseformulering ?? '');
  return {
    uuid: String(item.id),
    bestammelsekod: String(item.bestammelsekod ?? ''),
    beteckning,
    bestammelseformulering: formulering,
    anvandningsform: optStr(item.anvandningsform),
    bestammelsetyp: String(item.bestammelsetyp ?? ''),
    kategori: String(item.kategori ?? ''),
    underkategori: optStr(item.underkategori),
    geometrityp: String(item.geometrityp ?? ''),
    farg: optStr(item.farg),
    symbol: optStr(item.symbol),
    lagstod: optStr(item.lagstod),
    kapitel: optStr(item.kapitel),
    paragraf: optStr(item.paragraf),
    stycke: optStr(item.stycke),
    punkt: optStr(item.punkt),
    forklaring: optStr(item.forklaring),
    uttrycktvarde: optStr(item.uttrycktvarde),
    slutargalla: null,
    tolkningsbestammelse: false,
    isActiveForNewPlan: true,
    placeholders: extractPlaceholdersFromTexts(beteckning, formulering),
  };
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

let cachedCatalog: BoverketCatalog | null = null;

export class BoverketCatalog {
  public readonly releaseId: number;
  public readonly releaseName: string;
  public readonly attribution: string = CATALOG_ATTRIBUTION;

  private readonly entries: readonly ProvisionEntry[];
  private readonly byUuid: Map<string, ProvisionEntry>;
  private readonly byCode: Map<string, ProvisionEntry>;
  private readonly inactiveByUuid: Map<string, InactiveProvisionInfo>;

  private constructor(raw: RawSlimCatalog) {
    this.releaseId = Number(raw.id ?? DEFAULT_RELEASE_ID);
    this.releaseName = String(raw.namn ?? '');
    this.entries = raw.bestammelser.map(entryFromRaw);
    this.byUuid = new Map<string, ProvisionEntry>();
    this.byCode = new Map<string, ProvisionEntry>();
    this.inactiveByUuid = new Map<string, InactiveProvisionInfo>();

    for (const entry of this.entries) {
      this.byUuid.set(entry.uuid, entry);
      if (entry.bestammelsekod && !this.byCode.has(entry.bestammelsekod)) {
        this.byCode.set(entry.bestammelsekod, entry);
      }
    }

    for (const [uuid, info] of Object.entries(raw.inactiveIds ?? {})) {
      this.inactiveByUuid.set(uuid, {
        uuid,
        bestammelsekod: info.bestammelsekod ?? null,
        beteckning: info.beteckning ?? null,
        slutargalla: info.slutargalla ?? null,
        tolkningsbestammelse: Boolean(info.tolkningsbestammelse),
      });
    }
  }

  /** Synchronously decompress and return the cached Release 7 catalog singleton. */
  public static load(): BoverketCatalog {
    if (!cachedCatalog) {
      const gzBytes = decodeBase64ToBytes(catalogSlimGzBase64);
      const jsonBytes = gunzipSync(gzBytes);
      const jsonText = new TextDecoder('utf-8').decode(jsonBytes);
      const raw = JSON.parse(jsonText) as RawSlimCatalog;
      cachedCatalog = new BoverketCatalog(raw);
    }
    return cachedCatalog;
  }

  public allEntries(): readonly ProvisionEntry[] {
    return this.entries;
  }

  public getByUuid(uuid: string): ProvisionEntry | null {
    return this.byUuid.get(String(uuid).trim()) ?? null;
  }

  public getByCode(bestammelsekod: string): ProvisionEntry | null {
    return this.byCode.get(String(bestammelsekod).trim()) ?? null;
  }

  public isInactiveUuid(uuid: string): boolean {
    return this.inactiveByUuid.has(String(uuid).trim());
  }

  public getInactiveInfo(uuid: string): InactiveProvisionInfo | null {
    return this.inactiveByUuid.get(String(uuid).trim()) ?? null;
  }

  public listCategories(anvandningsform?: string | null): string[] {
    const anvFilter = anvandningsform ? anvandningsform.trim().toLowerCase() : null;
    const cats = new Set<string>();
    for (const entry of this.entries) {
      if (anvFilter !== null && (entry.anvandningsform ?? '').toLowerCase() !== anvFilter) {
        continue;
      }
      if (entry.kategori) cats.add(entry.kategori);
    }
    return Array.from(cats).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  public search(options: CatalogSearchOptions = {}): ProvisionEntry[] {
    const q = (options.query ?? '').trim().toLowerCase();
    const anvF = options.anvandningsform ? options.anvandningsform.trim().toLowerCase() : null;
    const typF = options.bestammelsetyp ? options.bestammelsetyp.trim().toLowerCase() : null;
    const katF = options.kategori ? options.kategori.trim().toLowerCase() : null;
    const geoF = options.geometrityp ? options.geometrityp.trim().toLowerCase() : null;

    const matches: ProvisionEntry[] = [];
    for (const entry of this.entries) {
      if (anvF !== null && (entry.anvandningsform ?? '').toLowerCase() !== anvF) continue;
      if (typF !== null && entry.bestammelsetyp.toLowerCase() !== typF) continue;
      if (katF !== null && entry.kategori.toLowerCase() !== katF) continue;
      if (geoF !== null && entry.geometrityp.toLowerCase() !== geoF) continue;
      if (q) {
        const haystack = [
          entry.uuid,
          entry.bestammelsekod,
          entry.beteckning,
          entry.bestammelseformulering,
          entry.kategori,
          entry.underkategori ?? '',
          entry.forklaring ?? '',
          entry.symbol ?? '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      matches.push(entry);
    }
    return matches;
  }

  public extractPlaceholders(entryOrText: ProvisionEntry | string): PlaceholderSpec[] {
    if (typeof entryOrText === 'string') {
      return extractPlaceholdersFromTexts(entryOrText);
    }
    return [...entryOrText.placeholders];
  }

  public resolveProvision(
    uuid: string,
    params?: Record<string, string | number | null | undefined>,
    index?: number | null,
    customBeteckning?: string | null,
  ): { beteckning: string; formulering: string } {
    const entry = this.getByUuid(uuid);
    if (!entry) {
      throw new Error(`Unknown Boverket provision UUID: ${uuid}`);
    }

    let bet = customBeteckning !== undefined && customBeteckning !== null
      ? customBeteckning
      : entry.beteckning;
    let form = entry.bestammelseformulering;

    const rawLookup = new Map<string, string | number>();
    const nameLookup = new Map<string, string | number>();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v === null || v === undefined) continue;
        rawLookup.set(String(k), v);
        nameLookup.set(String(k).trim().toLowerCase(), v);
      }
    }

    const specs = extractPlaceholdersFromTexts(bet, form);
    for (const spec of specs) {
      let val: string | number | undefined;
      if (rawLookup.has(spec.raw)) {
        val = rawLookup.get(spec.raw);
      } else if (nameLookup.has(spec.name.toLowerCase())) {
        val = nameLookup.get(spec.name.toLowerCase());
      }
      if (val === undefined) continue;

      let replacement: string;
      if (spec.valueType === 'decimaltal') {
        replacement = formatSvDecimal(val);
      } else if (spec.valueType === 'heltal') {
        const fval = parseDecimal(val);
        if (!Number.isInteger(fval)) {
          throw new Error(`Expected integer value for ${spec.raw}, got ${String(val)}`);
        }
        replacement = String(Math.trunc(fval));
      } else {
        replacement = String(val);
      }

      bet = bet.split(spec.raw).join(replacement);
      form = form.split(spec.raw).join(replacement);
    }

    if (bet.includes('#') && index !== undefined && index !== null) {
      if (index < 0) {
        throw new Error(`Subscript index must be non-negative, got ${index}`);
      }
      bet = bet.split('#').join(toSubscript(String(index)));
    }

    if (
      extractPlaceholdersFromTexts(bet).length > 0 ||
      extractPlaceholdersFromTexts(form).length > 0 ||
      bet.includes('#') ||
      form.includes('#')
    ) {
      throw new Error(
        `Unresolved placeholders in provision ${entry.bestammelsekod} (${uuid}): beteckning=${bet}, formulering=${form}`,
      );
    }

    return { beteckning: bet.trim(), formulering: form.trim() };
  }
}
