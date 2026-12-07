import { BoverketCatalog, CATALOG_ATTRIBUTION, type ProvisionEntry } from './catalog';
import type {
  EngineFeature,
  FeatureProperties,
  PlanLayersMap,
  PlanMetadata,
  PropertyScalar,
} from './types';

export const BFS_SECTIONS: ReadonlyArray<readonly [number, string]> = [
  [1, 'Gränsbeteckningar'],
  [2, 'Användning av mark och vatten'],
  [3, 'Egenskapsbestämmelser för allmän plats'],
  [4, 'Egenskapsbestämmelser för kvartersmark'],
  [5, 'Egenskapsbestämmelser för vattenområde'],
  [6, 'Administrativa bestämmelser'],
  [7, 'Upplysningar'],
];

export const SECTION_UPPER_TITLES: Readonly<Record<number, string>> = {
  1: 'GRÄNSBETECKNINGAR',
  2: 'ANVÄNDNING AV MARK OCH VATTEN',
  3: 'EGENSKAPSBESTÄMMELSER FÖR ALLMÄN PLATS',
  4: 'EGENSKAPSBESTÄMMELSER FÖR KVARTERSMARK',
  5: 'EGENSKAPSBESTÄMMELSER FÖR VATTENOMRÅDE',
  6: 'ADMINISTRATIVA BESTÄMMELSER',
  7: 'UPPLYSNINGAR',
};

export const LEGAL_LEAD_TEXT =
  'Följande gäller inom områden med nedanstående beteckningar. ' +
  'Endast angiven användning och utformning är tillåten. ' +
  'Där beteckning saknas gäller bestämmelsen inom hela planområdet.';

export const KVARTERSMARK_CATEGORY_ORDER: readonly string[] = [
  'Begränsning av markens utnyttjande',
  'Höjd på byggnadsverk',
  'Utnyttjandegrad',
  'Placering',
  'Utformning',
  'Takvinkel',
  'Utförande',
  'Skydd mot störningar',
  'Skydd av kulturvärden',
  'Varsamhet',
  'Rivningsförbud',
  'Markens anordnande och vegetation',
  'Stängsel, utfart och annan utgång',
  'Byggnaders användning',
  'Fastighetsstorlek',
  'Lägenhetsfördelning och storlek på lägenheter',
  'Markreservat för allmännyttiga ändamål',
  'Markreservat för gemensamhetsanläggningar',
  'Villkor för lov',
  'Villkor för startbesked',
  'Utökad bygglovsplikt',
];

const KVARTERSMARK_RANK = new Map<string, number>(
  KVARTERSMARK_CATEGORY_ORDER.map((cat, idx) => [cat.toLowerCase(), idx]),
);

const USE_FORM_ORDER: Readonly<Record<string, number>> = {
  'allmän plats': 0,
  kvartersmark: 1,
  vattenområde: 2,
};

const ADMIN_CATEGORY_ORDER: readonly string[] = [
  'Genomförandetid',
  'Huvudmannaskap',
  'Fastighetsindelningsbestämmelser',
  'Fastighetsindelning',
  'Upphävande av strandskydd',
];

const ADMIN_RANK = new Map<string, number>(
  ADMIN_CATEGORY_ORDER.map((cat, idx) => [cat.toLowerCase(), idx]),
);

export const CRS_FRIENDLY_NAMES: Readonly<Record<string, string>> = {
  'EPSG:3006': 'SWEREF 99 TM',
  'EPSG:3007': 'SWEREF 99 12 00',
  'EPSG:3008': 'SWEREF 99 13 30',
  'EPSG:3009': 'SWEREF 99 15 00',
  'EPSG:3010': 'SWEREF 99 16 30',
  'EPSG:3011': 'SWEREF 99 18 00',
  'EPSG:3012': 'SWEREF 99 14 15',
  'EPSG:3013': 'SWEREF 99 15 45',
  'EPSG:3014': 'SWEREF 99 17 15',
  'EPSG:3015': 'SWEREF 99 18 45',
  'EPSG:3016': 'SWEREF 99 20 15',
  'EPSG:3017': 'SWEREF 99 21 45',
  'EPSG:3018': 'SWEREF 99 23 15',
};

const PBL_CATEGORY_LAGRUM: Readonly<Record<string, string>> = {
  'begränsning av markens utnyttjande': '4 kap. 11 § 1 st 1 p.',
  'höjd på byggnadsverk': '4 kap. 11 § 1 st 1 p.',
  utnyttjandegrad: '4 kap. 11 § 1 st 1 p.',
  placering: '4 kap. 16 § 1 st 1 p.',
  utformning: '4 kap. 16 § 1 st 1 p.',
  takvinkel: '4 kap. 16 § 1 st 1 p.',
  utförande: '4 kap. 16 § 1 st 1 p.',
  varsamhet: '4 kap. 16 § 1 st 2 p.',
  'skydd av kulturvärden': '4 kap. 16 § 1 st 3 p.',
  rivningsförbud: '4 kap. 16 § 1 st 4 p.',
  'skydd mot störningar': '4 kap. 12 §',
  'markens anordnande och vegetation': '4 kap. 10 §',
  'utformning av allmän plats': '4 kap. 5 § 1 st 2 p.',
  'stängsel, utfart och annan utgång': '4 kap. 9 §',
  'byggnaders användning': '4 kap. 11 § 1 st 2 p.',
  fastighetsstorlek: '4 kap. 18 §',
  fastighetsindelningsbestämmelser: '4 kap. 18 §',
  fastighetsindelning: '4 kap. 18 §',
  'lägenhetsfördelning och storlek på lägenheter': '4 kap. 11 § 1 st 2 p.',
  'markreservat för allmännyttiga ändamål': '4 kap. 6 §',
  'markreservat för gemensamhetsanläggningar': '4 kap. 18 §',
  'villkor för lov': '4 kap. 14 §',
  'villkor för startbesked': '4 kap. 14 §',
  'utökad bygglovsplikt': '4 kap. 15 §',
  'ändrad lovplikt': '4 kap. 15 §',
  huvudmannaskap: '4 kap. 7 §',
  genomförandetid: '4 kap. 21 §',
  'upphävande av strandskydd': '4 kap. 17 §',
};

const HEIGHT_NUM_RE = /([+-]?\d+(?:[.,]\d+)?)/;

export type ProvisionSignature = readonly [string, string, string];

export interface ProvisionItem {
  beteckning: string;
  katalog_uuid?: string;
  formulering: string;
  bfs_sektion?: number;
  bestammelsekod?: string;
  anvandningsform?: string | null;
  bestammelsetyp?: string;
  kategori: string;
  farg_namn?: string | null;
  primar_beteckning?: string;
  symbol_typ?: string;
  varde_numeriskt?: number | null;
  lagrum_ref?: string;
  kalla_text?: string;
  swatch_kind?: string;
}

export interface FormattedSection {
  readonly num: number;
  readonly title: string;
  readonly items: readonly ProvisionItem[];
}

export interface FormattedProvisions {
  readonly sections: readonly FormattedSection[];
  readonly mapSignatures: readonly ProvisionSignature[];
  readonly tableSignatures: readonly ProvisionSignature[];
  readonly is1To1Consistent: boolean;
  readonly missingInTable: readonly ProvisionSignature[];
  readonly orphanInTable: readonly ProvisionSignature[];
}

export type ProvisionsInputLayers = Pick<
  PlanLayersMap,
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'administrativ_bestammelse'
  | 'planbestammelser'
  | 'illustration_yta'
  | 'illustration_linje'
  | 'illustration_punkt'
>;

function bfsEgenskapSection(anvandningsform: string | null): number {
  const form = (anvandningsform ?? '').trim().toLowerCase();
  if (form === 'allmän plats') return 3;
  if (form === 'vattenområde') return 5;
  return 4;
}

export function formatCrsLabel(crsCode: string | null | undefined, fallback = 'EPSG:3006'): string {
  const raw = String(crsCode ?? fallback).trim() || fallback;
  const upper = raw.toUpperCase();
  if (upper in CRS_FRIENDLY_NAMES) {
    return `${CRS_FRIENDLY_NAMES[upper]} (${upper})`;
  }
  return raw;
}

function formatLagrumRef(
  entry: ProvisionEntry | null,
  bestammelsetyp: string,
  anvandningsform: string | null,
  kategori: string,
): string {
  if (entry) {
    const kap = entry.kapitel;
    const par = entry.paragraf;
    if (kap && par) {
      const parts = [`${kap} kap. ${par} §`];
      if (entry.stycke) parts.push(`${entry.stycke} st`);
      if (entry.punkt) parts.push(`${entry.punkt} p.`);
      return parts.join(' ');
    }
    if (entry.lagstod) {
      return entry.lagstod.trim();
    }
  }

  const btyp = bestammelsetyp.trim().toLowerCase();
  const form = (anvandningsform ?? '').trim().toLowerCase();
  const cat = kategori.trim().toLowerCase();

  if (btyp.includes('användningsbestämmelse')) {
    if (form === 'allmän plats') return '4 kap. 5 § 1 st 2 p.';
    if (form === 'vattenområde') return '4 kap. 5 § 1 st 3 p.';
    return '4 kap. 5 § 1 st 3 p.';
  }
  if (cat in PBL_CATEGORY_LAGRUM) {
    return PBL_CATEGORY_LAGRUM[cat];
  }
  if (form === 'allmän plats') return '4 kap. 10 §';
  if (btyp.includes('administrativ')) return '4 kap. 7–21 §§';
  return '4 kap. 11 §';
}

function propStr(p: FeatureProperties, key: string): string {
  const v = p[key];
  return v === null || v === undefined ? '' : String(v);
}

function propOptStr(p: FeatureProperties, key: string): string | null {
  const v = p[key];
  if (v === null || v === undefined) return null;
  const s = String(v);
  return s === '' ? null : s;
}

function propOptNum(p: FeatureProperties, key: string): number | null {
  const v = p[key];
  if (v === null || v === undefined || v === '') return null;
  const num = Number(v);
  return Number.isFinite(num) ? num : null;
}

function sigKey(sig: ProvisionSignature): string {
  return `${sig[0]}\0${sig[1]}\0${sig[2]}`;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareSigs(a: ProvisionSignature, b: ProvisionSignature): number {
  const c0 = cmpStr(a[0], b[0]);
  if (c0 !== 0) return c0;
  const c1 = cmpStr(a[1], b[1]);
  if (c1 !== 0) return c1;
  return cmpStr(a[2], b[2]);
}

function collectMapProvisions(
  layers: ProvisionsInputLayers,
  catalog: BoverketCatalog,
): { itemsBySig: Map<string, ProvisionItem>; sigByKey: Map<string, ProvisionSignature> } {
  const itemsBySig = new Map<string, ProvisionItem>();
  const sigByKey = new Map<string, ProvisionSignature>();

  const register = (args: {
    beteckning: string;
    katalogUuid: string;
    formulering: string;
    bfsSektion: number;
    bestammelsekod?: string;
    anvandningsform?: string | null;
    bestammelsetyp?: string;
    kategori?: string;
    fargNamn?: string | null;
    primarBeteckning?: string;
    symbolTyp?: string;
    vardeNumeriskt?: number | null;
  }): void => {
    const sig: ProvisionSignature = [
      args.beteckning.trim(),
      (args.katalogUuid || '').trim(),
      args.formulering.trim(),
    ];
    if (!sig[0] && !sig[1] && !sig[2]) return;
    const key = sigKey(sig);
    const existing = itemsBySig.get(key);
    if (existing) {
      if (!existing.symbol_typ && args.symbolTyp) {
        existing.symbol_typ = args.symbolTyp.trim().toLowerCase();
      }
      if (!existing.farg_namn && args.fargNamn) {
        existing.farg_namn = args.fargNamn;
      }
      if (
        (existing.varde_numeriskt === null || existing.varde_numeriskt === undefined) &&
        args.vardeNumeriskt !== undefined &&
        args.vardeNumeriskt !== null
      ) {
        existing.varde_numeriskt = args.vardeNumeriskt;
      }
      return;
    }

    const entry = sig[1] ? catalog.getByUuid(sig[1]) : null;
    const resolvedFarg = args.fargNamn ?? (entry?.farg ?? null);
    const resolvedType = args.bestammelsetyp || (entry?.bestammelsetyp ?? '');
    const resolvedForm = args.anvandningsform ?? (entry?.anvandningsform ?? null);
    const resolvedCat = args.kategori || (entry?.kategori ?? '');
    const lagrumRef = formatLagrumRef(entry, resolvedType, resolvedForm, resolvedCat);

    sigByKey.set(key, sig);
    itemsBySig.set(key, {
      beteckning: sig[0],
      katalog_uuid: sig[1],
      formulering: sig[2],
      bfs_sektion: args.bfsSektion,
      bestammelsekod: args.bestammelsekod || (entry?.bestammelsekod ?? ''),
      anvandningsform: resolvedForm,
      bestammelsetyp: resolvedType,
      kategori: resolvedCat,
      farg_namn: resolvedFarg,
      primar_beteckning: args.primarBeteckning || sig[0],
      symbol_typ: (args.symbolTyp ?? '').trim().toLowerCase(),
      varde_numeriskt: args.vardeNumeriskt ?? null,
      lagrum_ref: lagrumRef,
      kalla_text: CATALOG_ATTRIBUTION,
    });
  };

  for (const feat of layers.anvandningsomrade) {
    const p = feat.properties;
    const primBet = propStr(p, 'primar_beteckning').trim();
    const bet = (propStr(p, 'kombinerad_beteckning') || primBet).trim();
    const kUuid = propStr(p, 'katalog_uuid').trim();
    const form = propStr(p, 'formulering').trim();
    register({
      beteckning: bet,
      katalogUuid: kUuid,
      formulering: form,
      bfsSektion: 2,
      bestammelsekod: propStr(p, 'bestammelsekod'),
      anvandningsform: propOptStr(p, 'anvandningsform'),
      bestammelsetyp: 'Användningsbestämmelse',
      fargNamn: propOptStr(p, 'farg_namn'),
      primarBeteckning: primBet || bet,
    });

    const secUuid = propStr(p, 'sekundar_katalog_uuid').trim();
    if (secUuid) {
      const secEntry = catalog.getByUuid(secUuid);
      const secBet = (
        propStr(p, 'sekundar_anvandning') ||
        (secEntry?.beteckning ?? '')
      ).trim();
      const secForm = (
        (secEntry?.bestammelseformulering ?? '') ||
        propStr(p, 'sekundar_anvandning')
      ).trim();
      register({
        beteckning: secBet,
        katalogUuid: secUuid,
        formulering: secForm,
        bfsSektion: 2,
        bestammelsekod: secEntry?.bestammelsekod ?? '',
        anvandningsform: secEntry?.anvandningsform ?? propOptStr(p, 'anvandningsform'),
        bestammelsetyp: 'Användningsbestämmelse',
        fargNamn: secEntry?.farg ?? null,
        primarBeteckning: secBet,
      });
    }
  }

  for (const list of [
    layers.egenskapsomrade,
    layers.egenskapslinje,
    layers.egenskapspunkt,
  ]) {
    for (const feat of list) {
      const p = feat.properties;
      const kUuid = propStr(p, 'katalog_uuid').trim();
      const entry = kUuid ? catalog.getByUuid(kUuid) : null;
      const anvForm = propOptStr(p, 'anvandningsform') ?? (entry?.anvandningsform ?? null);
      register({
        beteckning: propStr(p, 'beteckning'),
        katalogUuid: kUuid,
        formulering: propStr(p, 'formulering'),
        bfsSektion: bfsEgenskapSection(anvForm),
        bestammelsekod: propStr(p, 'bestammelsekod'),
        anvandningsform: anvForm,
        bestammelsetyp: 'Egenskapsbestämmelse',
        kategori: propStr(p, 'kategori'),
        symbolTyp: propStr(p, 'symbol_typ'),
        vardeNumeriskt: propOptNum(p, 'varde_numeriskt'),
      });
    }
  }

  for (const feat of layers.administrativ_bestammelse) {
    const p = feat.properties;
    register({
      beteckning: propStr(p, 'beteckning'),
      katalogUuid: propStr(p, 'katalog_uuid'),
      formulering: propStr(p, 'formulering'),
      bfsSektion: 6,
      bestammelsekod: propStr(p, 'bestammelsekod'),
      anvandningsform: propOptStr(p, 'anvandningsform'),
      bestammelsetyp: 'Administrativ bestämmelse',
      kategori: propStr(p, 'kategori'),
    });
  }

  return { itemsBySig, sigByKey };
}

function deriveSection1(layers: ProvisionsInputLayers): ProvisionItem[] {
  const items: ProvisionItem[] = [];
  if (layers.planomrade.length > 0) {
    items.push({
      beteckning: '— · —',
      formulering: 'Planområdesgräns',
      kategori: 'Gränsbeteckningar',
      swatch_kind: 'plangrans',
    });
  }
  if (layers.anvandningsomrade.length > 0) {
    items.push({
      beteckning: '———',
      formulering: 'Användningsgräns',
      kategori: 'Gränsbeteckningar',
      swatch_kind: 'anvandningsgrans',
    });
  }
  const hasPrimaryEg =
    layers.egenskapsomrade.some((f) => Number(f.properties.sekundar_grans ?? 0) === 0) ||
    layers.egenskapslinje.length > 0;
  const hasSecondaryEg = layers.egenskapsomrade.some(
    (f) => Number(f.properties.sekundar_grans ?? 0) === 1,
  );
  if (hasPrimaryEg) {
    items.push({
      beteckning: '– – –',
      formulering: 'Egenskapsgräns',
      kategori: 'Gränsbeteckningar',
      swatch_kind: 'egenskapsgrans',
    });
  }
  if (hasSecondaryEg) {
    items.push({
      beteckning: '· · · ·',
      formulering: 'Sekundär egenskapsgräns',
      kategori: 'Gränsbeteckningar',
      swatch_kind: 'sekundar_egenskapsgrans',
    });
  }
  if (layers.administrativ_bestammelse.some((f) => f.geometry !== null)) {
    items.push({
      beteckning: '— ·· —',
      formulering: 'Administrativ gräns',
      kategori: 'Gränsbeteckningar',
      swatch_kind: 'administrativ_grans',
    });
  }
  return items;
}

function deriveSection7(
  layers: ProvisionsInputLayers,
  meta: Partial<PlanMetadata> | null,
  crs: string,
): ProvisionItem[] {
  const items: ProvisionItem[] = [];
  const grundkartaDatum = String(meta?.grundkarta_datum ?? '').trim();
  if (grundkartaDatum) {
    items.push({
      beteckning: 'Grundkarta',
      formulering: `Grundkarta upprättad/aktuell ${grundkartaDatum}.`,
      kategori: 'Upplysningar',
    });
  }

  const crsPlan = String(meta?.crs_plan ?? crs ?? 'EPSG:3011').trim() || 'EPSG:3011';
  const crsHojd = String(meta?.crs_hojd ?? 'RH 2000').trim() || 'RH 2000';
  const crsLabel = formatCrsLabel(crsPlan);
  items.push({
    beteckning: 'Koordinatsystem',
    formulering: `Koordinatsystem i plan: ${crsLabel}. Höjdsystem: ${crsHojd}.`,
    kategori: 'Upplysningar',
  });

  items.push({
    beteckning: 'Katalog',
    formulering: CATALOG_ATTRIBUTION,
    kategori: 'Upplysningar',
  });

  const hasIllustrations =
    layers.illustration_yta.length > 0 ||
    layers.illustration_linje.length > 0 ||
    layers.illustration_punkt.length > 0;
  if (hasIllustrations) {
    items.push({
      beteckning: 'Illustration',
      formulering: 'Illustrationer på kartan är inte juridiskt bindande.',
      kategori: 'Upplysningar',
    });
  }

  return items;
}

function sortSectionItems(secNum: number, items: ProvisionItem[]): ProvisionItem[] {
  const copy = [...items];
  if (secNum === 2) {
    return copy.sort((a, b) => {
      const fa = USE_FORM_ORDER[(a.anvandningsform ?? '').trim().toLowerCase()] ?? 9;
      const fb = USE_FORM_ORDER[(b.anvandningsform ?? '').trim().toLowerCase()] ?? 9;
      if (fa !== fb) return fa - fb;
      const cBet = cmpStr(a.beteckning.toLowerCase(), b.beteckning.toLowerCase());
      if (cBet !== 0) return cBet;
      return cmpStr(a.formulering.toLowerCase(), b.formulering.toLowerCase());
    });
  }
  if (secNum === 4) {
    return copy.sort((a, b) => {
      const ra =
        KVARTERSMARK_RANK.get(a.kategori.trim().toLowerCase()) ??
        KVARTERSMARK_CATEGORY_ORDER.length;
      const rb =
        KVARTERSMARK_RANK.get(b.kategori.trim().toLowerCase()) ??
        KVARTERSMARK_CATEGORY_ORDER.length;
      if (ra !== rb) return ra - rb;
      const cKat = cmpStr(a.kategori.toLowerCase(), b.kategori.toLowerCase());
      if (cKat !== 0) return cKat;
      const cBet = cmpStr(a.beteckning.toLowerCase(), b.beteckning.toLowerCase());
      if (cBet !== 0) return cBet;
      return cmpStr(a.formulering.toLowerCase(), b.formulering.toLowerCase());
    });
  }
  if (secNum === 6) {
    return copy.sort((a, b) => {
      const ra =
        ADMIN_RANK.get(a.kategori.trim().toLowerCase()) ?? ADMIN_CATEGORY_ORDER.length;
      const rb =
        ADMIN_RANK.get(b.kategori.trim().toLowerCase()) ?? ADMIN_CATEGORY_ORDER.length;
      if (ra !== rb) return ra - rb;
      const cKat = cmpStr(a.kategori.toLowerCase(), b.kategori.toLowerCase());
      if (cKat !== 0) return cKat;
      const cBet = cmpStr(a.beteckning.toLowerCase(), b.beteckning.toLowerCase());
      if (cBet !== 0) return cBet;
      return cmpStr(a.formulering.toLowerCase(), b.formulering.toLowerCase());
    });
  }
  return copy.sort((a, b) => {
    const cKat = cmpStr(a.kategori.toLowerCase(), b.kategori.toLowerCase());
    if (cKat !== 0) return cKat;
    const cBet = cmpStr(a.beteckning.toLowerCase(), b.beteckning.toLowerCase());
    if (cBet !== 0) return cBet;
    return cmpStr(a.formulering.toLowerCase(), b.formulering.toLowerCase());
  });
}

export function inferEgenskapSymbol(item: {
  symbol_typ?: PropertyScalar;
  bestammelsekod?: PropertyScalar;
  formulering?: PropertyScalar;
  kategori?: PropertyScalar;
  beteckning?: PropertyScalar;
}): string {
  const sym = String(item.symbol_typ ?? '').trim().toLowerCase();
  const code = String(item.bestammelsekod ?? '').toLowerCase();
  const form = String(item.formulering ?? '').toLowerCase();
  const cat = String(item.kategori ?? '').toLowerCase();
  const bet = String(item.beteckning ?? '').trim();

  // Pass through already-canonical symbol keys directly
  if (
    sym === 'prickmark' ||
    sym === 'korsmark' ||
    sym === 'ringmark' ||
    sym === 'undermark' ||
    sym === 'under_mark' ||
    sym === 'byggnadsverk_under_mark' ||
    sym === 'utfartsforbud' ||
    sym === 'stangsel' ||
    sym === 'fasadliv' ||
    sym === 'hojd_rh2000' ||
    sym === 'hojd_diamond' ||
    sym === 'lutning' ||
    sym === 'fastighetsindelning'
  ) {
    return sym;
  }

  // Normalize Boverket Release 7 Swedish symbol descriptions & codes/formulations
  if (
    sym.includes('inte förses med byggnad') ||
    sym.includes('prickmark') ||
    code.includes('prickmark') ||
    form.includes('prickmark') ||
    form.includes('inte förses med byggnad') ||
    form.includes('får inte bebyggas')
  ) {
    return 'prickmark';
  }
  if (
    sym.includes('viss typ av byggnadsverk') ||
    sym.includes('korsmark') ||
    code.includes('korsmark') ||
    form.includes('korsmark') ||
    (form.includes('komplementbyggnad') && form.includes('endast'))
  ) {
    return 'korsmark';
  }
  if (
    sym.includes('byggnadsverk under mark') ||
    code.includes('ringmark')
  ) {
    return 'ringmark';
  }
  if (
    code.includes('undermark') ||
    form.includes('under mark') ||
    form.includes('under markytan')
  ) {
    return 'undermark';
  }
  if (
    sym.includes('utfart') ||
    code.includes('utfartsforbud') ||
    code.includes('ejutfart') ||
    code.includes('utfartforbud') ||
    form.includes('utfartsförbud') ||
    form.includes('utfart får inte')
  ) {
    return 'utfartsforbud';
  }
  if (sym.includes('stängsel') || code.includes('stangsel') || form.includes('stängsel')) {
    return 'stangsel';
  }
  if (
    sym.includes('fasadliv') ||
    code.includes('fasadliv') ||
    form.includes('fasadliv') ||
    form.includes('byggnadslinje')
  ) {
    return 'fasadliv';
  }
  if (sym.includes('lutning')) {
    return 'lutning';
  }
  if (sym.includes('fastighetsindelning')) {
    return 'fastighetsindelning';
  }
  if (
    (sym.includes('höjd över nollplanet') ||
      code.includes('hojd') ||
      form.includes('markens höjd') ||
      form.includes('höjd över nollplanet') ||
      form.includes('plushöjd')) &&
    !bet
  ) {
    return 'hojd_rh2000';
  }
  if (
    cat === 'höjd på byggnadsverk' ||
    form.includes('nockhöjd') ||
    form.includes('totalhöjd') ||
    form.includes('byggnadshöjd')
  ) {
    return 'hojd_diamond';
  }
  if (sym && sym !== 'ingen') return sym;
  return '';
}

export function extractHeightDiamondText(item: {
  formulering?: PropertyScalar;
  varde_numeriskt?: PropertyScalar;
}): string {
  const form = String(item.formulering ?? '');
  const varde = item.varde_numeriskt;
  if (varde !== null && varde !== undefined && varde !== '') {
    const fval = Number(varde);
    if (Number.isFinite(fval)) {
      const txt = fval.toFixed(1).replace('.', ',');
      return fval >= 0 ? `+${txt}` : txt;
    }
  }
  const m = HEIGHT_NUM_RE.exec(form);
  if (m) {
    const rawNum = m[1].replace('.', ',');
    if (
      form.toLowerCase().includes('nollplan') &&
      !rawNum.startsWith('+') &&
      !rawNum.startsWith('-')
    ) {
      return `+${rawNum}`;
    }
    return rawNum;
  }
  return '+0,0';
}

export function formatProvisions(
  layers: ProvisionsInputLayers,
  meta: Partial<PlanMetadata> | null = null,
  crs = 'EPSG:3011',
  catalog?: BoverketCatalog,
): FormattedProvisions {
  const cat = catalog ?? BoverketCatalog.load();
  const { itemsBySig, sigByKey } = collectMapProvisions(layers, cat);

  const tableSigByKey = new Map<string, ProvisionSignature>();
  const tableItemsBySig = new Map<string, ProvisionItem>();

  for (const row of layers.planbestammelser) {
    const p = row.properties;
    const sec = p.bfs_sektion;
    if (sec !== null && sec !== undefined) {
      const secInt = Number(sec);
      if (![2, 3, 4, 5, 6].includes(secInt)) continue;
    }
    const bet = propStr(p, 'beteckning').trim();
    const kUuid = propStr(p, 'katalog_uuid').trim();
    const form = propStr(p, 'formulering').trim();
    if (!bet && !kUuid && !form) continue;

    const sig: ProvisionSignature = [bet, kUuid, form];
    const key = sigKey(sig);
    tableSigByKey.set(key, sig);

    const entry = kUuid ? cat.getByUuid(kUuid) : null;
    const resolvedType = propStr(p, 'bestammelsetyp') || (entry?.bestammelsetyp ?? '');
    const resolvedForm = propOptStr(p, 'anvandningsform') ?? (entry?.anvandningsform ?? null);
    const resolvedCat = propStr(p, 'kategori') || (entry?.kategori ?? '');

    tableItemsBySig.set(key, {
      beteckning: bet,
      katalog_uuid: kUuid,
      formulering: form,
      bfs_sektion:
        sec !== null && sec !== undefined
          ? Number(sec)
          : bfsEgenskapSection(propOptStr(p, 'anvandningsform')),
      bestammelsekod: propStr(p, 'bestammelsekod') || (entry?.bestammelsekod ?? ''),
      anvandningsform: resolvedForm,
      bestammelsetyp: resolvedType,
      kategori: resolvedCat,
      farg_namn: entry?.farg ?? null,
      primar_beteckning: bet,
      symbol_typ: '',
      varde_numeriskt: null,
      lagrum_ref: formatLagrumRef(entry, resolvedType, resolvedForm, resolvedCat),
      kalla_text: propStr(p, 'kalla_text') || CATALOG_ATTRIBUTION,
    });
  }

  const sourceItems = itemsBySig.size > 0 ? itemsBySig : tableItemsBySig;
  const grouped = new Map<number, ProvisionItem[]>();
  for (const [num] of BFS_SECTIONS) {
    grouped.set(num, []);
  }
  grouped.set(1, deriveSection1(layers));

  for (const item of sourceItems.values()) {
    const secNum = Number(item.bfs_sektion ?? 4);
    const bucket = grouped.get(secNum);
    if (bucket) {
      bucket.push({ ...item });
    }
  }
  for (const secNum of [2, 3, 4, 5, 6]) {
    grouped.set(secNum, sortSectionItems(secNum, grouped.get(secNum) ?? []));
  }
  grouped.set(7, deriveSection7(layers, meta, crs));

  const sections: FormattedSection[] = BFS_SECTIONS.map(([num, title]) => ({
    num,
    title,
    items: grouped.get(num) ?? [],
  }));

  const missingInTable: ProvisionSignature[] = [];
  for (const [key, sig] of sigByKey.entries()) {
    if (!tableSigByKey.has(key)) missingInTable.push(sig);
  }
  missingInTable.sort(compareSigs);

  const orphanInTable: ProvisionSignature[] = [];
  for (const [key, sig] of tableSigByKey.entries()) {
    if (!sigByKey.has(key)) orphanInTable.push(sig);
  }
  orphanInTable.sort(compareSigs);

  const mapSignatures = Array.from(sigByKey.values()).sort(compareSigs);
  const tableSignatures = Array.from(tableSigByKey.values()).sort(compareSigs);

  return {
    sections,
    mapSignatures,
    tableSignatures,
    is1To1Consistent: missingInTable.length === 0 && orphanInTable.length === 0,
    missingInTable,
    orphanInTable,
  };
}

export function extractMapProvisionSignatures(
  layers: Pick<
    PlanLayersMap,
    | 'anvandningsomrade'
    | 'egenskapsomrade'
    | 'egenskapslinje'
    | 'egenskapspunkt'
    | 'administrativ_bestammelse'
  >,
  catalog?: BoverketCatalog,
): ProvisionSignature[] {
  const cat = catalog ?? BoverketCatalog.load();
  const sigMap = new Map<string, ProvisionSignature>();

  const add = (bet: string, kUuid: string, form: string): void => {
    const sig: ProvisionSignature = [bet.trim(), kUuid.trim(), form.trim()];
    if (!sig[0] && !sig[1] && !sig[2]) return;
    sigMap.set(sigKey(sig), sig);
  };

  for (const feat of layers.anvandningsomrade) {
    const p = feat.properties;
    const bet = propStr(p, 'kombinerad_beteckning') || propStr(p, 'primar_beteckning');
    add(bet, propStr(p, 'katalog_uuid'), propStr(p, 'formulering'));

    const secUuid = propStr(p, 'sekundar_katalog_uuid').trim();
    if (secUuid) {
      const secEntry = cat.getByUuid(secUuid);
      const secBet = propStr(p, 'sekundar_anvandning') || (secEntry?.beteckning ?? '');
      const secForm =
        (secEntry?.bestammelseformulering ?? '') || propStr(p, 'sekundar_anvandning');
      add(secBet, secUuid, secForm);
    }
  }

  for (const list of [
    layers.egenskapsomrade,
    layers.egenskapslinje,
    layers.egenskapspunkt,
    layers.administrativ_bestammelse,
  ] as readonly (readonly EngineFeature[])[]) {
    for (const feat of list) {
      const p = feat.properties;
      add(propStr(p, 'beteckning'), propStr(p, 'katalog_uuid'), propStr(p, 'formulering'));
    }
  }

  return Array.from(sigMap.values()).sort(compareSigs);
}
