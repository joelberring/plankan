/**
 * BFS 2020:8 taxonomy loader, offline deterministic classifier, and 1-to-1 provision linker.
 *
 * Pure TypeScript — zero DOM/browser/fetch/io/any/console imports.
 * Källa: Boverket, Planbestämmelsekatalogen
 */

import rawTaxonomy from '../assets/bfs_2020_8_taxonomy.json';
import { BoverketCatalog, CATALOG_ATTRIBUTION } from './catalog';
import { NAMESPACE_URL, uuidv5 } from './schema';
import type { FeatureProperties, PlanLayersMap, PropertyScalar } from './types';

export const OBLIGATORY_BFS_THEMES: readonly string[] = [
  'detaljplanens_syfte',
  'beskrivning_av_detaljplanen',
  'motiv_till_reglering',
  'genomforandefragor',
];

export interface SubgroupEntry {
  readonly id: string;
  readonly namn: string;
  readonly kod: string;
  readonly beskrivning: string;
  readonly rubrikmonster: readonly string[];
  readonly nyckelord: readonly string[];
}

export interface GroupEntry {
  readonly id: string;
  readonly namn: string;
  readonly kod: string;
  readonly beskrivning: string;
  readonly rubrikmonster: readonly string[];
  readonly nyckelord: readonly string[];
  readonly subgroups: readonly SubgroupEntry[];
}

export interface ThemeEntry {
  readonly id: string;
  readonly namn: string;
  readonly kod: string;
  readonly ordning: number;
  readonly obligatorisk: boolean;
  readonly lagstod: string;
  readonly beskrivning: string;
  readonly rubrikmonster: readonly string[];
  readonly nyckelord: readonly string[];
  readonly groups: readonly GroupEntry[];
}

export interface ProvisionLink {
  readonly beteckning: string;
  readonly katalogUuid: string;
  readonly bestammelsekod: string;
  readonly objektUuid: string | null;
  readonly bestammelseUuid: string | null;
  readonly formulering: string;
  readonly matchReason: string;
}

export type ClassificationSource =
  | 'offline'
  | 'ai_llm'
  | 'manual'
  | 'preserved_sdt'
  | 'unclassified';

export interface PlanSection {
  readonly sectionId: string;
  readonly orderIndex: number;
  readonly heading: string;
  readonly headingLevel: number | null;
  readonly headingPath: readonly string[];
  readonly text: string;
  readonly blockIndices: readonly number[];
  readonly hasTable: boolean;
  readonly sdtId?: number | null;
  readonly temaId: string | null;
  readonly gruppId: string | null;
  readonly undergruppId: string | null;
  readonly confidence: number;
  readonly explanation: string;
  readonly classificationSource: ClassificationSource;
  readonly provisionLinks: readonly ProvisionLink[];
}

export interface ActivePlanProvision {
  readonly bestammelseUuid: string;
  readonly katalogUuid: string;
  readonly bestammelsekod: string;
  readonly beteckning: string;
  readonly formulering: string;
  readonly anvandningsform: string | null;
  readonly bestammelsetyp: string;
  readonly bfsSektion: number | null;
  readonly kategori: string;
  readonly objektUuids: readonly string[];
  readonly objektUuid: string | null;
  readonly symbolTyp: string | null;
  readonly vardeNumeriskt: number | null;
}

export interface AiSectionClassification {
  readonly sectionId: string;
  readonly temaId?: string | null;
  readonly gruppId?: string | null;
  readonly undergruppId?: string | null;
  readonly confidence?: number;
  readonly explanation?: string;
  readonly beteckningar?: readonly string[];
}

export const AI_CLASSIFIER_SYSTEM_PROMPT =
  'Du är en svensk detaljplaneexpert. Klassificera varje avsnitt i planbeskrivningen ' +
  'enligt BFS 2020:8-taxonomin och svara ENDAST med giltig JSON i formatet: ' +
  '{"sections": [{"section_id": "...", "tema_id": "...", "grupp_id": "...", ' +
  '"undergrupp_id": null, "confidence": 0.9, "explanation": "...", ' +
  '"beteckningar": ["..."]}]}.';

const SUBSCRIPT_MAP: Readonly<Record<string, string>> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};

export function normalizeSubscripts(text: string): string {
  return String(text ?? '').replace(/[₀-₉]/g, (ch) => SUBSCRIPT_MAP[ch] ?? ch);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function parseStrList(raw: unknown): readonly string[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new Error('Expected list of strings in BFS 2020:8 taxonomy');
  }
  const out: string[] = [];
  for (const item of raw) {
    if (item !== null && item !== undefined) {
      const s = String(item);
      if (s !== '') out.push(s);
    }
  }
  return out;
}

function parseSubgroup(raw: unknown): SubgroupEntry {
  if (!isPlainRecord(raw) || !raw.id || !raw.namn) {
    throw new Error('Invalid subgroup entry in BFS 2020:8 taxonomy');
  }
  return {
    id: String(raw.id),
    namn: String(raw.namn),
    kod: String(raw.kod ?? ''),
    beskrivning: String(raw.beskrivning ?? ''),
    rubrikmonster: parseStrList(raw.rubrikmonster),
    nyckelord: parseStrList(raw.nyckelord),
  };
}

function parseGroup(raw: unknown): GroupEntry {
  if (!isPlainRecord(raw) || !raw.id || !raw.namn) {
    throw new Error('Invalid group entry in BFS 2020:8 taxonomy');
  }
  const rawSubs = raw.subgroups ?? [];
  if (!Array.isArray(rawSubs)) {
    throw new Error(`Invalid subgroups list for group ${String(raw.id)}`);
  }
  return {
    id: String(raw.id),
    namn: String(raw.namn),
    kod: String(raw.kod ?? ''),
    beskrivning: String(raw.beskrivning ?? ''),
    rubrikmonster: parseStrList(raw.rubrikmonster),
    nyckelord: parseStrList(raw.nyckelord),
    subgroups: rawSubs.map(parseSubgroup),
  };
}

function parseTheme(raw: unknown): ThemeEntry {
  if (!isPlainRecord(raw) || !raw.id || !raw.namn) {
    throw new Error('Invalid theme entry in BFS 2020:8 taxonomy');
  }
  const rawGroups = raw.groups ?? [];
  if (!Array.isArray(rawGroups)) {
    throw new Error(`Invalid groups list for theme ${String(raw.id)}`);
  }
  return {
    id: String(raw.id),
    namn: String(raw.namn),
    kod: String(raw.kod ?? ''),
    ordning: Number(raw.ordning ?? 0),
    obligatorisk: Boolean(raw.obligatorisk ?? false),
    lagstod: String(raw.lagstod ?? ''),
    beskrivning: String(raw.beskrivning ?? ''),
    rubrikmonster: parseStrList(raw.rubrikmonster),
    nyckelord: parseStrList(raw.nyckelord),
    groups: rawGroups.map(parseGroup),
  };
}

export interface CodeLookupHit {
  readonly temaId: string;
  readonly gruppId: string | null;
  readonly undergruppId: string | null;
}

export interface ValidationCheckResult {
  readonly valid: boolean;
  readonly error: string | null;
}

export class Bfs20208Taxonomy {
  public readonly version: string;
  public readonly title: string;
  public readonly attribution: string = CATALOG_ATTRIBUTION;

  private readonly themes: readonly ThemeEntry[];
  private readonly themeById: Map<string, ThemeEntry>;
  private readonly groupsByTheme: Map<string, Map<string, GroupEntry>>;
  private readonly subgroupsByKey: Map<string, Map<string, SubgroupEntry>>;
  private readonly byCode: Map<string, CodeLookupHit>;

  public constructor(data: unknown) {
    if (!isPlainRecord(data)) {
      throw new Error('BFS 2020:8 taxonomy JSON root must be an object');
    }
    const rawThemes = data.themes;
    if (!Array.isArray(rawThemes) || rawThemes.length === 0) {
      throw new Error("BFS 2020:8 taxonomy JSON must contain a non-empty 'themes' list");
    }

    this.version = String(data.version ?? 'BFS 2020:8');
    this.title = String(
      data.title ?? 'Boverkets föreskrifter och allmänna råd om planbeskrivning',
    );

    const parsed = rawThemes.map(parseTheme);
    parsed.sort((a, b) =>
      a.ordning !== b.ordning
        ? a.ordning - b.ordning
        : a.id < b.id
          ? -1
          : a.id > b.id
            ? 1
            : 0,
    );
    this.themes = parsed;
    this.themeById = new Map<string, ThemeEntry>();
    this.groupsByTheme = new Map<string, Map<string, GroupEntry>>();
    this.subgroupsByKey = new Map<string, Map<string, SubgroupEntry>>();
    this.byCode = new Map<string, CodeLookupHit>();

    for (const theme of this.themes) {
      this.themeById.set(theme.id, theme);
      if (theme.kod) {
        const hit: CodeLookupHit = { temaId: theme.id, gruppId: null, undergruppId: null };
        this.byCode.set(theme.kod, hit);
        this.byCode.set(theme.kod.toUpperCase(), hit);
      }
      const grpMap = new Map<string, GroupEntry>();
      for (const grp of theme.groups) {
        grpMap.set(grp.id, grp);
        if (grp.kod) {
          const hit: CodeLookupHit = { temaId: theme.id, gruppId: grp.id, undergruppId: null };
          this.byCode.set(grp.kod, hit);
          this.byCode.set(grp.kod.toUpperCase(), hit);
        }
        const sgMap = new Map<string, SubgroupEntry>();
        for (const sg of grp.subgroups) {
          sgMap.set(sg.id, sg);
          if (sg.kod) {
            const hit: CodeLookupHit = {
              temaId: theme.id,
              gruppId: grp.id,
              undergruppId: sg.id,
            };
            this.byCode.set(sg.kod, hit);
            this.byCode.set(sg.kod.toUpperCase(), hit);
          }
        }
        this.subgroupsByKey.set(`${theme.id}\0${grp.id}`, sgMap);
      }
      this.groupsByTheme.set(theme.id, grpMap);
    }
  }

  public listThemes(): readonly ThemeEntry[] {
    return this.themes;
  }

  public getTheme(temaId: string): ThemeEntry | null {
    const clean = String(temaId ?? '').trim();
    if (!clean) return null;
    return this.themeById.get(clean) ?? null;
  }

  public getGroup(temaId: string, gruppId: string): GroupEntry | null {
    const tClean = String(temaId ?? '').trim();
    const gClean = String(gruppId ?? '').trim();
    if (!tClean || !gClean) return null;
    return this.groupsByTheme.get(tClean)?.get(gClean) ?? null;
  }

  public getSubgroup(
    temaId: string,
    gruppId: string,
    undergruppId: string,
  ): SubgroupEntry | null {
    const tClean = String(temaId ?? '').trim();
    const gClean = String(gruppId ?? '').trim();
    const sClean = String(undergruppId ?? '').trim();
    if (!tClean || !gClean || !sClean) return null;
    return this.subgroupsByKey.get(`${tClean}\0${gClean}`)?.get(sClean) ?? null;
  }

  public findByCode(kod: string): CodeLookupHit | null {
    const clean = String(kod ?? '').trim();
    if (!clean) return null;
    return this.byCode.get(clean) ?? this.byCode.get(clean.toUpperCase()) ?? null;
  }

  public mandatoryThemeIds(): string[] {
    return this.themes.filter((t) => t.obligatorisk).map((t) => t.id);
  }

  public checkMandatoryThemes(
    taggedTemaIds: Iterable<string | null | undefined>,
  ): string[] {
    const present = new Set<string>();
    for (const tid of taggedTemaIds) {
      if (tid !== null && tid !== undefined) {
        const s = String(tid).trim();
        if (s) present.add(s);
      }
    }
    return this.mandatoryThemeIds().filter((tid) => !present.has(tid));
  }

  public validateClassification(
    temaId: string | null | undefined,
    gruppId?: string | null,
    undergruppId?: string | null,
  ): ValidationCheckResult {
    const tClean = temaId !== null && temaId !== undefined ? String(temaId).trim() : '';
    const gClean = gruppId !== null && gruppId !== undefined ? String(gruppId).trim() : '';
    const sgClean =
      undergruppId !== null && undergruppId !== undefined ? String(undergruppId).trim() : '';

    if (!tClean) {
      if (gClean || sgClean) {
        return {
          valid: false,
          error: 'Grupp eller undergrupp kan inte anges utan giltigt tema_id.',
        };
      }
      return { valid: false, error: 'Tema saknas (tema_id är tomt).' };
    }

    const theme = this.getTheme(tClean);
    if (!theme) {
      return { valid: false, error: `Okänt BFS 2020:8-tema: '${tClean}'.` };
    }

    if (sgClean && !gClean) {
      return {
        valid: false,
        error: `Undergrupp '${sgClean}' kan inte anges utan grupp_id.`,
      };
    }

    if (gClean) {
      const group = this.getGroup(tClean, gClean);
      if (!group) {
        return {
          valid: false,
          error: `Okänd grupp '${gClean}' under tema '${tClean}'.`,
        };
      }
      if (sgClean) {
        const subgroup = this.getSubgroup(tClean, gClean, sgClean);
        if (!subgroup) {
          return {
            valid: false,
            error: `Okänd undergrupp '${sgClean}' under grupp '${gClean}' (tema '${tClean}').`,
          };
        }
      }
    }

    return { valid: true, error: null };
  }

  public formatLabels(
    temaId: string | null | undefined,
    gruppId?: string | null,
    undergruppId?: string | null,
  ): readonly [string, string, string] {
    const tClean = temaId !== null && temaId !== undefined ? String(temaId).trim() : '';
    const gClean = gruppId !== null && gruppId !== undefined ? String(gruppId).trim() : '';
    const sgClean =
      undergruppId !== null && undergruppId !== undefined ? String(undergruppId).trim() : '';

    const theme = tClean ? this.getTheme(tClean) : null;
    if (!theme) return ['', '', ''];

    const group = gClean ? this.getGroup(tClean, gClean) : null;
    if (!group) return [theme.namn, '', ''];

    const subgroup = sgClean ? this.getSubgroup(tClean, gClean, sgClean) : null;
    return [theme.namn, group.namn, subgroup ? subgroup.namn : ''];
  }

  public resolveBfsCode(
    temaId: string | null | undefined,
    gruppId?: string | null,
    undergruppId?: string | null,
  ): string {
    if (temaId && gruppId && undergruppId) {
      const sg = this.getSubgroup(temaId, gruppId, undergruppId);
      if (sg?.kod) return sg.kod;
    }
    if (temaId && gruppId) {
      const grp = this.getGroup(temaId, gruppId);
      if (grp?.kod) return grp.kod;
    }
    if (temaId) {
      const thm = this.getTheme(temaId);
      if (thm?.kod) return thm.kod;
    }
    return '';
  }
}

let cachedTaxonomy: Bfs20208Taxonomy | null = null;

export function parseBfs20208Taxonomy(data: unknown): Bfs20208Taxonomy {
  return new Bfs20208Taxonomy(data);
}

export function getBfs20208Taxonomy(): Bfs20208Taxonomy {
  if (!cachedTaxonomy) {
    cachedTaxonomy = new Bfs20208Taxonomy(rawTaxonomy);
  }
  return cachedTaxonomy;
}

// ---------------------------------------------------------------------------
// Active Plan Provision Extraction
// ---------------------------------------------------------------------------

function propStr(p: FeatureProperties, key: string): string {
  const val: PropertyScalar | undefined = p[key];
  return val === null || val === undefined ? '' : String(val);
}

function propOptStr(p: FeatureProperties, key: string): string | null {
  const val: PropertyScalar | undefined = p[key];
  if (val === null || val === undefined) return null;
  const s = String(val);
  return s === '' ? null : s;
}

function propOptNum(p: FeatureProperties, key: string): number | null {
  const val: PropertyScalar | undefined = p[key];
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function extractActivePlanProvisions(
  layers: Partial<PlanLayersMap>,
  catalog?: BoverketCatalog,
): readonly ActivePlanProvision[] {
  const cat = catalog ?? BoverketCatalog.load();

  const objektMap = new Map<string, string[]>();
  const symbolMap = new Map<string, string>();
  const numMap = new Map<string, number>();
  const fallbackRows = new Map<string, ActivePlanProvision>();

  const recordSpatial = (args: {
    bet: string;
    kUuid: string;
    form: string;
    objUuid: string;
    kod?: string;
    anvForm?: string | null;
    typ?: string;
    kat?: string;
    bfsSec?: number | null;
    sym?: string | null;
    numVal?: number | null;
  }): void => {
    const b = args.bet.trim();
    const k = args.kUuid.trim();
    const f = args.form.trim();
    if (!b && !k && !f) return;
    const key = `${b}\0${k}\0${f}`;

    if (args.objUuid) {
      let arr = objektMap.get(key);
      if (!arr) {
        arr = [];
        objektMap.set(key, arr);
      }
      if (!arr.includes(args.objUuid)) {
        arr.push(args.objUuid);
      }
    }
    if (args.sym && !symbolMap.has(key)) {
      symbolMap.set(key, args.sym);
    }
    if (args.numVal !== null && args.numVal !== undefined && !numMap.has(key)) {
      numMap.set(key, Number(args.numVal));
    }
    if (!fallbackRows.has(key)) {
      const objs = objektMap.get(key) ?? [];
      fallbackRows.set(key, {
        bestammelseUuid: uuidv5(NAMESPACE_URL, `${b}|${k}|${f}`),
        katalogUuid: k,
        bestammelsekod: args.kod ?? '',
        beteckning: b,
        formulering: f,
        anvandningsform: args.anvForm ?? null,
        bestammelsetyp: args.typ ?? '',
        bfsSektion: args.bfsSec ?? null,
        kategori: args.kat ?? '',
        objektUuids: objs,
        objektUuid: objs[0] ?? null,
        symbolTyp: symbolMap.get(key) ?? null,
        vardeNumeriskt: numMap.get(key) ?? null,
      });
    }
  };

  for (const feat of layers.anvandningsomrade ?? []) {
    const p = feat.properties ?? {};
    const bet = propStr(p, 'kombinerad_beteckning') || propStr(p, 'primar_beteckning');
    const kUuid = propStr(p, 'katalog_uuid');
    const form = propStr(p, 'formulering');
    const objUuid = propStr(p, 'objekt_uuid');
    recordSpatial({
      bet,
      kUuid,
      form,
      objUuid,
      kod: propStr(p, 'bestammelsekod'),
      anvForm: propOptStr(p, 'anvandningsform'),
      typ: 'Användningsbestämmelse',
      bfsSec: 2,
    });

    const secUuid = propStr(p, 'sekundar_katalog_uuid').trim();
    if (secUuid) {
      const secEntry = cat.getByUuid(secUuid);
      const secBet =
        propStr(p, 'sekundar_anvandning') || (secEntry ? secEntry.beteckning : '');
      const secForm =
        (secEntry ? secEntry.bestammelseformulering : '') ||
        propStr(p, 'sekundar_anvandning');
      recordSpatial({
        bet: secBet,
        kUuid: secUuid,
        form: secForm,
        objUuid,
        kod: secEntry ? secEntry.bestammelsekod : '',
        anvForm: (secEntry ? secEntry.anvandningsform : null) ?? propOptStr(p, 'anvandningsform'),
        typ: 'Användningsbestämmelse',
        bfsSec: 2,
      });
    }
  }

  const egLayers = [
    ...(layers.egenskapsomrade ?? []),
    ...(layers.egenskapslinje ?? []),
    ...(layers.egenskapspunkt ?? []),
  ];
  for (const feat of egLayers) {
    const p = feat.properties ?? {};
    const anvForm = propOptStr(p, 'anvandningsform');
    const anvLow = (anvForm ?? '').toLowerCase();
    const bfsSec = anvLow === 'allmän plats' ? 3 : anvLow === 'vattenområde' ? 5 : 4;
    recordSpatial({
      bet: propStr(p, 'beteckning'),
      kUuid: propStr(p, 'katalog_uuid'),
      form: propStr(p, 'formulering'),
      objUuid: propStr(p, 'objekt_uuid'),
      kod: propStr(p, 'bestammelsekod'),
      anvForm,
      typ: 'Egenskapsbestämmelse',
      kat: propStr(p, 'kategori'),
      bfsSec,
      sym: propOptStr(p, 'symbol_typ'),
      numVal: propOptNum(p, 'varde_numeriskt'),
    });
  }

  for (const feat of layers.administrativ_bestammelse ?? []) {
    const p = feat.properties ?? {};
    recordSpatial({
      bet: propStr(p, 'beteckning'),
      kUuid: propStr(p, 'katalog_uuid'),
      form: propStr(p, 'formulering'),
      objUuid: propStr(p, 'objekt_uuid'),
      kod: propStr(p, 'bestammelsekod'),
      anvForm: propOptStr(p, 'anvandningsform'),
      typ: 'Administrativ bestämmelse',
      kat: propStr(p, 'kategori'),
      bfsSec: 6,
    });
  }

  const pbFeats = layers.planbestammelser ?? [];
  const results: ActivePlanProvision[] = [];

  if (pbFeats.length > 0) {
    for (const feat of pbFeats) {
      const props = feat.properties ?? {};
      const bet = propStr(props, 'beteckning').trim();
      const kUuid = propStr(props, 'katalog_uuid').trim();
      const form = propStr(props, 'formulering').trim();
      const key = `${bet}\0${kUuid}\0${form}`;
      const objs = [...(objektMap.get(key) ?? [])];
      const entry = kUuid ? cat.getByUuid(kUuid) : null;
      const bestUuid =
        propStr(props, 'bestammelse_uuid').trim() ||
        uuidv5(NAMESPACE_URL, `${bet}|${kUuid}|${form}`);

      results.push({
        bestammelseUuid: bestUuid,
        katalogUuid: kUuid,
        bestammelsekod:
          propStr(props, 'bestammelsekod') || (entry ? entry.bestammelsekod : ''),
        beteckning: bet,
        formulering: form,
        anvandningsform:
          propOptStr(props, 'anvandningsform') ?? (entry ? entry.anvandningsform : null),
        bestammelsetyp:
          propStr(props, 'bestammelsetyp') || (entry ? entry.bestammelsetyp : ''),
        bfsSektion: propOptNum(props, 'bfs_sektion'),
        kategori: propStr(props, 'kategori') || (entry ? entry.kategori : ''),
        objektUuids: objs,
        objektUuid: objs[0] ?? null,
        symbolTyp: symbolMap.get(key) ?? null,
        vardeNumeriskt: numMap.get(key) ?? null,
      });
    }
    return results;
  }

  for (const [key, row] of fallbackRows.entries()) {
    const objs = [...(objektMap.get(key) ?? [])];
    const entry = row.katalogUuid ? cat.getByUuid(row.katalogUuid) : null;
    results.push({
      ...row,
      bestammelsekod: row.bestammelsekod || (entry ? entry.bestammelsekod : ''),
      anvandningsform: row.anvandningsform ?? (entry ? entry.anvandningsform : null),
      bestammelsetyp: row.bestammelsetyp || (entry ? entry.bestammelsetyp : ''),
      kategori: row.kategori || (entry ? entry.kategori : ''),
      objektUuids: objs,
      objektUuid: objs[0] ?? null,
      symbolTyp: symbolMap.get(key) ?? null,
      vardeNumeriskt: numMap.get(key) ?? null,
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Provision Text Matching (with Subscript Normalization & Height Disambiguation)
// ---------------------------------------------------------------------------

function matchSingleLetterBeteckning(letter: string, text: string): boolean {
  const esc = escapeRegExp(letter);

  // 1. Contextual Swedish planning terms before single-letter beteckning
  const contextRx = new RegExp(
    `(?:område(?:n|na)?|kvartersmark|allmän\\s+plats|vattenområde|användning|användningsbestämmelse|beteckning(?:en|ar)?|kvarter(?:et)?|delområde(?:t)?|byggnadstyp|markanvändning)\\s+(?:för\\s+)?((?:[A-ZÅÄÖa-zåäö]\\s*(?:,|och|samt|respektive|eller)\\s+)*)(${esc})(?![A-Za-zÅÄÖåäö0-9_])`,
    'gi',
  );
  for (const m of text.matchAll(contextRx)) {
    const target = m[2];
    if (target !== letter) continue;
    const prefixChain = m[1] ?? '';
    if (prefixChain) {
      // Ensure any chained letters in e.g. "B och C" were uppercase single letters
      const tokens = prefixChain
        .split(/(?:,|och|samt|respektive|eller)/i)
        .map((t) => t.trim())
        .filter(Boolean);
      if (!tokens.every((t) => /^[A-ZÅÄÖ]$/.test(t))) continue;
    }
    return true;
  }

  // 2. Quoted or parenthesized single-letter beteckning
  if (new RegExp(`['"«(]${esc}['"»)]`).test(text)) return true;

  // 3. Legend-like prefix: "B – Bostäder", "B - Bostäder", "B:"
  if (
    new RegExp(
      `(?<![A-Za-zÅÄÖåäö0-9_])${esc}(?:\\s*[–—]|\\s+-\\s+|\\s*:(?=\\s|$))`,
    ).test(text)
  ) {
    return true;
  }

  // 4. "B och C" / "A och B"
  if (
    new RegExp(
      `(?<![A-Za-zÅÄÖåäö0-9_])${esc}\\s+(?:och|samt|respektive)\\s+[A-Z](?![A-Za-zÅÄÖåäö0-9_])`,
    ).test(text)
  ) {
    return true;
  }
  if (
    new RegExp(
      `(?<![A-Za-zÅÄÖåäö0-9_])[A-Z]\\s+(?:och|samt|respektive)\\s+${esc}(?![A-Za-zÅÄÖåäö0-9_])`,
    ).test(text)
  ) {
    return true;
  }

  return false;
}

function extractNumericHeight(prov: ActivePlanProvision): number | null {
  if (prov.vardeNumeriskt !== null && Number.isFinite(prov.vardeNumeriskt)) {
    return prov.vardeNumeriskt;
  }
  const m = /[+-]?\d+(?:[,.]\d+)?/.exec(prov.formulering);
  if (m) {
    const n = Number(m[0].replace(',', '.'));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function matchHeightValueInText(height: number, text: string): boolean {
  const sign = height < 0 ? '-' : '';
  const absH = Math.abs(height);
  if (Number.isInteger(absH)) {
    const whole = String(Math.trunc(absH));
    const rx =
      sign === '-'
        ? new RegExp(`(?<![0-9])[−-]${whole}(?:[,.]0+)?(?![0-9])`)
        : new RegExp(
            `(?<![0-9\\-−])(?:\\+${whole}(?:[,.]0+)?|${whole}[,.]0+|${whole}\\s*(?:m\\b|meter\\b|m\\.ö\\.h|rh\\s*2000))(?![0-9])`,
            'i',
          );
    return rx.test(text);
  }
  const formatted = absH.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  const parts = formatted.split('.');
  const whole = parts[0] ?? '0';
  const frac = parts[1] ?? '0';
  const rx =
    sign === '-'
      ? new RegExp(`(?<![0-9])[−-]${whole}[,.]${frac}0*(?![0-9])`)
      : new RegExp(`(?<![0-9\\-−])[+]?${whole}[,.]${frac}0*(?![0-9])`);
  return rx.test(text);
}

function isUpperAsciiOrSwedishAlpha(s: string): boolean {
  return /^[A-ZÅÄÖ]+$/.test(s);
}

function matchProvisionItem(
  prov: ActivePlanProvision,
  fullText: string,
  fullTextNorm: string,
  fullTextLower: string,
): string | null {
  const kUuid = prov.katalogUuid.trim();
  const kod = prov.bestammelsekod.trim();
  const bet = prov.beteckning.trim();
  const form = prov.formulering.trim();
  const sym = (prov.symbolTyp ?? '').trim().toLowerCase();
  const kat = prov.kategori.trim().toLowerCase();

  if (kUuid && fullTextLower.includes(kUuid.toLowerCase())) {
    return 'katalog_uuid';
  }

  if (
    kod &&
    new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(kod)}(?![A-Za-z0-9_])`).test(fullText)
  ) {
    return 'bestammelsekod';
  }

  if (bet) {
    if (bet.length === 1 && isUpperAsciiOrSwedishAlpha(bet)) {
      if (matchSingleLetterBeteckning(bet, fullText)) {
        return 'beteckning_kontext';
      }
    } else if (bet.length > 1 && isUpperAsciiOrSwedishAlpha(bet)) {
      if (
        new RegExp(
          `(?<![A-Za-zÅÄÖåäö0-9_])${escapeRegExp(bet)}(?![A-Za-zÅÄÖåäö0-9_])`,
        ).test(fullText)
      ) {
        return 'beteckning_anvandning';
      }
    } else {
      const betNorm = normalizeSubscripts(bet);
      if (
        new RegExp(
          `(?<![A-Za-zÅÄÖåäö0-9_])${escapeRegExp(betNorm)}(?![A-Za-zÅÄÖåäö0-9_])`,
        ).test(fullTextNorm)
      ) {
        return 'beteckning';
      }
    }
    return null;
  }

  // Symbol-only provisions (empty beteckning)
  const formLow = form.toLowerCase();

  if (
    sym === 'hojd_rh2000' ||
    formLow.includes('rh 2000') ||
    formLow.includes('nollplanet') ||
    kat.includes('höjd')
  ) {
    const height = extractNumericHeight(prov);
    if (height !== null) {
      return matchHeightValueInText(height, fullText) ? 'hojd_rh2000_numerisk' : null;
    }
  }

  if (sym === 'prickmark' || formLow.includes('inte förses med byggnad')) {
    for (const kw of [
      'prickmark',
      'prickad mark',
      'inte förses med byggnad',
      'ej förses med byggnad',
      'får inte bebyggas',
    ]) {
      if (fullTextLower.includes(kw)) return `symbol:${kw}`;
    }
    return null;
  }

  if (sym === 'korsmark' || formLow.includes('komplementbyggnad')) {
    for (const kw of [
      'korsmark',
      'korsprickad',
      'endast komplementbyggnad',
      'endast förses med komplementbyggnad',
      'komplementbyggnad',
    ]) {
      if (fullTextLower.includes(kw)) return `symbol:${kw}`;
    }
    return null;
  }

  if (sym === 'utfartsforbud' || sym === 'utfartsförbud' || formLow.includes('utfart')) {
    for (const kw of [
      'utfartsförbud',
      'utfart',
      'in- och utfart',
      'körbar förbindelse',
    ]) {
      if (fullTextLower.includes(kw)) return `symbol:${kw}`;
    }
    return null;
  }

  if (formLow && formLow.length >= 8 && fullTextLower.includes(formLow)) {
    return 'formulering';
  }

  return null;
}

export function matchProvisionsInText(
  text: string,
  heading: string,
  activeProvisions: readonly ActivePlanProvision[],
): readonly ProvisionLink[] {
  const fullText = `${heading}\n${text}`.trim();
  if (!fullText || activeProvisions.length === 0) return [];

  const fullTextNorm = normalizeSubscripts(fullText);
  const fullTextLower = fullText.toLowerCase();

  const links: ProvisionLink[] = [];
  const seenKeys = new Set<string>();

  for (const prov of activeProvisions) {
    const reason = matchProvisionItem(prov, fullText, fullTextNorm, fullTextLower);
    if (!reason) continue;

    const bet = prov.beteckning.trim();
    const kUuid = prov.katalogUuid.trim();
    const bUuid = prov.bestammelseUuid ? prov.bestammelseUuid.trim() : null;
    const dedupKey = `${bet}\0${kUuid}\0${bUuid ?? ''}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const firstObj = prov.objektUuid ?? prov.objektUuids[0] ?? null;
    links.push({
      beteckning: bet,
      katalogUuid: kUuid,
      bestammelsekod: prov.bestammelsekod,
      objektUuid: firstObj,
      bestammelseUuid: bUuid,
      formulering: prov.formulering,
      matchReason: reason,
    });
  }

  return links;
}

// ---------------------------------------------------------------------------
// Deterministic Offline Classifier & AI Classification Merger
// ---------------------------------------------------------------------------

function scorePatternsAndKeywords(
  patterns: readonly string[],
  keywords: readonly string[],
  headingLow: string,
  pathLow: string,
  textLow: string,
): { score: number; matchedHeadings: string[]; matchedKws: string[] } {
  let score = 0;
  const matchedHeadings: string[] = [];
  const matchedKws: string[] = [];

  for (const pat of patterns) {
    let rx: RegExp;
    try {
      rx = new RegExp(pat, 'i');
    } catch {
      continue;
    }
    if (headingLow && rx.test(headingLow)) {
      score += 0.55;
      matchedHeadings.push(pat);
    } else if (pathLow && rx.test(pathLow)) {
      score += 0.30;
    }
  }

  let kwHeadingHits = 0;
  let kwTextHits = 0;
  for (const kw of keywords) {
    const kwLow = kw.toLowerCase().trim();
    if (!kwLow) continue;
    let inH = false;
    let inT = false;
    if (kwLow.length <= 3) {
      const rx = new RegExp(
        `(?<![A-Za-zÅÄÖåäö0-9_])${escapeRegExp(kwLow)}(?![A-Za-zÅÄÖåäö0-9_])`,
      );
      inH = rx.test(headingLow);
      inT = rx.test(textLow);
    } else {
      inH = headingLow.includes(kwLow);
      inT = textLow.includes(kwLow);
    }
    if (inH) {
      kwHeadingHits += 1;
      if (!matchedKws.includes(kw)) matchedKws.push(kw);
    } else if (inT) {
      kwTextHits += 1;
      if (!matchedKws.includes(kw)) matchedKws.push(kw);
    }
  }

  score += Math.min(0.35, kwHeadingHits * 0.22);
  score += Math.min(0.36, kwTextHits * 0.12);
  return { score, matchedHeadings, matchedKws };
}

function mergeProvisionLinks(
  baseLinks: readonly ProvisionLink[],
  extraLinks: readonly ProvisionLink[],
): ProvisionLink[] {
  const merged: ProvisionLink[] = [];
  const seen = new Set<string>();
  for (const link of [...baseLinks, ...extraLinks]) {
    const key = `${link.beteckning}\0${link.katalogUuid}\0${link.bestammelseUuid ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(link);
  }
  return merged;
}

const EXPLICIT_LINK_REASONS = new Set<string>([
  'katalog_uuid',
  'bestammelsekod',
  'beteckning',
  'beteckning_anvandning',
  'beteckning_kontext',
  'hojd_rh2000_numerisk',
  'symbol:prickmark',
  'symbol:korsmark',
  'symbol:utfartsförbud',
]);

function attachLinksForSection(
  sec: PlanSection,
  activeProvisions: readonly ActivePlanProvision[],
): readonly ProvisionLink[] {
  if (activeProvisions.length === 0) return [...sec.provisionLinks];
  const matched = matchProvisionsInText(sec.text, sec.heading, activeProvisions);
  if (sec.temaId === 'motiv_till_reglering') {
    return mergeProvisionLinks(sec.provisionLinks, matched);
  }
  if (
    sec.temaId === 'beskrivning_av_detaljplanen' ||
    sec.temaId === 'genomforandefragor'
  ) {
    const explicit = matched.filter((m) => EXPLICIT_LINK_REASONS.has(m.matchReason));
    return mergeProvisionLinks(sec.provisionLinks, explicit);
  }
  return [...sec.provisionLinks];
}

function classifySingleOffline(
  section: PlanSection,
  taxonomy: Bfs20208Taxonomy,
  activeProvisions: readonly ActivePlanProvision[],
): PlanSection {
  const heading = section.heading ?? '';
  const headingLow = heading.toLowerCase();
  const pathLow = section.headingPath.join(' > ').toLowerCase();
  const textLow = (section.text ?? '').toLowerCase();

  let bestRankScore = 0;
  let bestConf = 0;
  let bestIds: readonly [string | null, string | null, string | null] = [null, null, null];
  let bestKws: string[] = [];
  let bestHadHeadingMatch = false;

  const provMatches =
    activeProvisions.length > 0
      ? matchProvisionsInText(section.text, heading, activeProvisions)
      : [];

  for (const theme of taxonomy.listThemes()) {
    const tRes = scorePatternsAndKeywords(
      theme.rubrikmonster,
      theme.nyckelord,
      headingLow,
      pathLow,
      textLow,
    );
    let tScore = tRes.score;

    if (theme.id === 'motiv_till_reglering' && provMatches.length > 0) {
      if (
        ['motiv', 'regleras', 'skäl', 'säkerställa', 'bestämmelse'].some(
          (w) => headingLow.includes(w) || textLow.includes(w),
        )
      ) {
        tScore += 0.22;
      }
    }

    if (tScore > 0) {
      const themeRank = tScore * 0.45;
      if (themeRank > bestRankScore) {
        bestRankScore = themeRank;
        bestConf = tScore;
        bestIds = [theme.id, null, null];
        bestKws = [...tRes.matchedKws];
        bestHadHeadingMatch = tRes.matchedHeadings.length > 0;
      }
    }

    for (const group of theme.groups) {
      const gRes = scorePatternsAndKeywords(
        group.rubrikmonster,
        group.nyckelord,
        headingLow,
        pathLow,
        textLow,
      );
      if (gRes.score > 0) {
        const combinedG = tScore * 0.45 + gRes.score;
        if (combinedG > bestRankScore) {
          bestRankScore = combinedG;
          bestConf = combinedG;
          bestIds = [theme.id, group.id, null];
          bestKws = Array.from(new Set([...gRes.matchedKws, ...tRes.matchedKws]));
          bestHadHeadingMatch =
            gRes.matchedHeadings.length > 0 || tRes.matchedHeadings.length > 0;
        }
      }

      for (const sg of group.subgroups) {
        const sRes = scorePatternsAndKeywords(
          sg.rubrikmonster,
          sg.nyckelord,
          headingLow,
          pathLow,
          textLow,
        );
        if (sRes.score <= 0) continue;
        const combinedS = tScore * 0.45 + gRes.score + sRes.score;
        if (combinedS >= bestRankScore - 0.02) {
          bestRankScore = combinedS;
          bestConf = combinedS;
          bestIds = [theme.id, group.id, sg.id];
          bestKws = Array.from(
            new Set([...sRes.matchedKws, ...gRes.matchedKws, ...tRes.matchedKws]),
          );
          bestHadHeadingMatch =
            sRes.matchedHeadings.length > 0 ||
            gRes.matchedHeadings.length > 0 ||
            tRes.matchedHeadings.length > 0;
        }
      }
    }
  }

  const clamped = Math.round(Math.min(1, Math.max(0, bestConf)) * 1000) / 1000;
  if (clamped < 0.15 || bestIds[0] === null) {
    const unclassified: PlanSection = {
      ...section,
      headingPath: [...section.headingPath],
      blockIndices: [...section.blockIndices],
      temaId: null,
      gruppId: null,
      undergruppId: null,
      confidence: 0,
      classificationSource: 'unclassified',
      explanation: 'Ingen säker BFS 2020:8-träff; klassificera avsnittet manuellt.',
      provisionLinks: [...section.provisionLinks],
    };
    return {
      ...unclassified,
      provisionLinks: attachLinksForSection(unclassified, activeProvisions),
    };
  }

  const reasonParts: string[] = [];
  if (bestHadHeadingMatch && heading) {
    reasonParts.push(`Matchade rubrik '${heading}'`);
  }
  if (bestKws.length > 0) {
    reasonParts.push(`nyckelord '${bestKws.slice(0, 4).join(', ')}'`);
  }
  if (reasonParts.length === 0) {
    const [tLbl, gLbl] = taxonomy.formatLabels(bestIds[0], bestIds[1], bestIds[2]);
    reasonParts.push(`Matchade BFS 2020:8 (${tLbl} / ${gLbl})`);
  }

  const out: PlanSection = {
    ...section,
    headingPath: [...section.headingPath],
    blockIndices: [...section.blockIndices],
    temaId: bestIds[0],
    gruppId: bestIds[1],
    undergruppId: bestIds[2],
    confidence: clamped,
    classificationSource: 'offline',
    explanation: `${reasonParts.join(' och ')}.`,
    provisionLinks: [...section.provisionLinks],
  };

  return {
    ...out,
    provisionLinks: attachLinksForSection(out, activeProvisions),
  };
}

export function classifySectionsOffline(
  sections: readonly PlanSection[],
  activeProvisions: readonly ActivePlanProvision[],
): readonly PlanSection[] {
  const taxonomy = getBfs20208Taxonomy();
  return sections.map((sec) => classifySingleOffline(sec, taxonomy, activeProvisions));
}

export function buildClassificationPromptPayload(
  sections: readonly PlanSection[],
  activeProvisions: readonly ActivePlanProvision[],
): string {
  const taxonomy = getBfs20208Taxonomy();
  const compactTax = taxonomy.listThemes().map((t) => ({
    id: t.id,
    namn: t.namn,
    groups: t.groups.map((g) => ({
      id: g.id,
      namn: g.namn,
      subgroups: g.subgroups.map((s) => ({ id: s.id, namn: s.namn })),
    })),
  }));
  const compactProvs = activeProvisions.map((p) => ({
    beteckning: p.beteckning,
    bestammelsekod: p.bestammelsekod,
    katalog_uuid: p.katalogUuid,
    formulering: p.formulering,
  }));
  const compactSections = sections.map((s) => ({
    section_id: s.sectionId,
    order_index: s.orderIndex,
    heading: s.heading,
    heading_path: [...s.headingPath],
    text: s.text,
  }));
  return JSON.stringify({
    taxonomy: compactTax,
    gpkg_provisions: compactProvs,
    sections: compactSections,
  });
}

export function scrubSecretText(text: string, secret?: string): string {
  if (!secret || !text) return text;
  const trimmed = secret.trim();
  if (!trimmed) return text;
  return text.split(trimmed).join('***');
}

function resolveAiBeteckningar(
  beteckningar: readonly string[] | undefined,
  activeProvisions: readonly ActivePlanProvision[],
): ProvisionLink[] {
  if (!beteckningar || beteckningar.length === 0 || activeProvisions.length === 0) {
    return [];
  }
  const links: ProvisionLink[] = [];
  for (const rawItem of beteckningar) {
    const token = String(rawItem ?? '').trim();
    if (!token) continue;
    const tokenNorm = normalizeSubscripts(token).toLowerCase();
    for (const prov of activeProvisions) {
      const bet = prov.beteckning.trim();
      const kod = prov.bestammelsekod.trim();
      const kUuid = prov.katalogUuid.trim();
      const sym = (prov.symbolTyp ?? '').trim().toLowerCase();
      const form = prov.formulering.trim();

      let matched = false;
      if (bet && normalizeSubscripts(bet).toLowerCase() === tokenNorm) {
        matched = true;
      } else if (kod && kod.toLowerCase() === tokenNorm) {
        matched = true;
      } else if (kUuid && kUuid.toLowerCase() === tokenNorm) {
        matched = true;
      } else if (sym && sym === tokenNorm) {
        matched = true;
      } else if (!bet && form.toLowerCase().includes(tokenNorm)) {
        matched = true;
      }

      if (matched) {
        links.push({
          beteckning: bet,
          katalogUuid: kUuid,
          bestammelsekod: kod,
          objektUuid: prov.objektUuid ?? prov.objektUuids[0] ?? null,
          bestammelseUuid: prov.bestammelseUuid,
          formulering: form,
          matchReason: 'ai_llm',
        });
      }
    }
  }
  return links;
}

export function mergeAiClassificationResults(
  sections: readonly PlanSection[],
  aiItems: readonly AiSectionClassification[],
  activeProvisions: readonly ActivePlanProvision[],
  secretToScrub?: string,
): readonly PlanSection[] {
  const taxonomy = getBfs20208Taxonomy();
  const byId = new Map<string, AiSectionClassification>();
  for (const item of aiItems) {
    if (item && item.sectionId) {
      byId.set(String(item.sectionId), item);
    }
  }

  return sections.map((sec) => {
    const aiItem = byId.get(sec.sectionId);
    if (aiItem) {
      const check = taxonomy.validateClassification(
        aiItem.temaId,
        aiItem.gruppId,
        aiItem.undergruppId,
      );
      if (check.valid && aiItem.temaId) {
        const rawConf =
          typeof aiItem.confidence === 'number' && Number.isFinite(aiItem.confidence)
            ? aiItem.confidence
            : 0.85;
        const clampedConf = Math.round(Math.min(1, Math.max(0, rawConf)) * 1000) / 1000;
        const cleanExpl = scrubSecretText(
          String(aiItem.explanation ?? '').trim(),
          secretToScrub,
        );
        const aiLinks = resolveAiBeteckningar(aiItem.beteckningar, activeProvisions);
        const base: PlanSection = {
          ...sec,
          headingPath: [...sec.headingPath],
          blockIndices: [...sec.blockIndices],
          temaId: String(aiItem.temaId).trim(),
          gruppId: aiItem.gruppId ? String(aiItem.gruppId).trim() : null,
          undergruppId: aiItem.undergruppId ? String(aiItem.undergruppId).trim() : null,
          confidence: clampedConf,
          explanation: cleanExpl || 'AI-klassificerad enligt BFS 2020:8.',
          classificationSource: 'ai_llm',
          provisionLinks: mergeProvisionLinks(sec.provisionLinks, aiLinks),
        };
        return {
          ...base,
          provisionLinks: attachLinksForSection(base, activeProvisions),
        };
      }
    }
    return classifySingleOffline(sec, taxonomy, activeProvisions);
  });
}
