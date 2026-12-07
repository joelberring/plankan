import {
  BoverketCatalog,
  inferEgenskapSymbol,
  parseDecimal,
  type FeatureProperties,
  type PlanLayersMap,
  type PropertyScalar,
  type ProvisionEntry,
} from '../../engine';
import { isAdminCatalogEntry } from '../panels/provisionPanel';

export type LegendTargetLayer =
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'administrativ_bestammelse';

export interface PlanLegendItem {
  readonly id: string;
  readonly katalogUuid: string;
  readonly bestammelsekod: string;
  readonly bestammelsetyp: string;
  readonly anvandningsform: string | null;
  readonly kategori: string;
  readonly geometrityp: string;
  readonly targetLayer: LegendTargetLayer;
  readonly beteckning: string;
  readonly formulering: string;
  readonly fargNamn: string | null;
  readonly symbolTyp: string | null;
  readonly vardeNumeriskt: number | null;
  readonly sekundarGrans: boolean;
  readonly isPlanWide: boolean;
  readonly params: Record<string, string>;
  readonly subscriptIndex: number | null;
}

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function propStr(props: FeatureProperties, key: string): string {
  const v = props[key];
  return v === null || v === undefined ? '' : String(v);
}

function propNum(props: FeatureProperties, key: string): number | null {
  const v = props[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    try {
      return parseDecimal(v);
    } catch {
      return null;
    }
  }
  return null;
}

export function classifyEntryTargetLayer(entry: ProvisionEntry): LegendTargetLayer {
  if (isAdminCatalogEntry(entry)) {
    return 'administrativ_bestammelse';
  }
  if (entry.bestammelsetyp === 'Användningsbestämmelse') {
    return 'anvandningsomrade';
  }
  const geom = (entry.geometrityp ?? '').toLowerCase();
  if (geom.includes('linje')) return 'egenskapslinje';
  if (geom.includes('punkt')) return 'egenskapspunkt';
  return 'egenskapsomrade';
}

export function nextSubscriptIndex(
  legend: readonly PlanLegendItem[],
  layers: PlanLayersMap | null,
  basePrefix: string,
): number {
  let maxUsed = 0;
  const checkBet = (b: string): void => {
    if (!b || !basePrefix || !b.startsWith(basePrefix)) return;
    const suffix = b.slice(basePrefix.length);
    const normalized = suffix.replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (c) =>
      String('₀₁₂₃₄₅₆₇₈₉'.indexOf(c)),
    );
    const n = Number.parseInt(normalized, 10);
    if (Number.isFinite(n) && n > maxUsed) {
      maxUsed = n;
    }
  };

  for (const item of legend) {
    checkBet(item.beteckning);
    if (item.subscriptIndex !== null && item.beteckning.startsWith(basePrefix)) {
      maxUsed = Math.max(maxUsed, item.subscriptIndex);
    }
  }

  if (layers) {
    for (const f of layers.anvandningsomrade) {
      checkBet(propStr(f.properties, 'kombinerad_beteckning') || propStr(f.properties, 'primar_beteckning'));
    }
    for (const f of layers.egenskapsomrade) checkBet(propStr(f.properties, 'beteckning'));
    for (const f of layers.egenskapslinje) checkBet(propStr(f.properties, 'beteckning'));
    for (const f of layers.egenskapspunkt) checkBet(propStr(f.properties, 'beteckning'));
    for (const f of layers.administrativ_bestammelse) checkBet(propStr(f.properties, 'beteckning'));
  }

  return maxUsed + 1;
}

export function createLegendItemFromEntry(
  entry: ProvisionEntry,
  catalog: BoverketCatalog,
  params: Record<string, string | number | null> = {},
  subscriptIndex: number | null = null,
): PlanLegendItem {
  const targetLayer = classifyEntryTargetLayer(entry);
  const resolved = catalog.resolveProvision(entry.uuid, params, subscriptIndex);

  const specs = catalog.extractPlaceholders(entry);
  let vardeNumeriskt: number | null = null;
  const storedParams: Record<string, string> = {};
  for (const sp of specs) {
    const rawVal = params[sp.raw];
    if (rawVal !== undefined && rawVal !== null) {
      storedParams[sp.raw] = String(rawVal);
      if (
        vardeNumeriskt === null &&
        (sp.valueType === 'decimaltal' || sp.valueType === 'heltal')
      ) {
        try {
          vardeNumeriskt = parseDecimal(String(rawVal));
        } catch {
          vardeNumeriskt = null;
        }
      }
    }
  }

  const inferredSym =
    targetLayer === 'egenskapsomrade' ||
    targetLayer === 'egenskapslinje' ||
    targetLayer === 'egenskapspunkt'
      ? inferEgenskapSymbol({
          symbol_typ: entry.symbol,
          bestammelsekod: entry.bestammelsekod,
          formulering: resolved.formulering,
          kategori: entry.kategori,
          beteckning: resolved.beteckning,
        })
      : null;

  const isPlanWide =
    targetLayer === 'administrativ_bestammelse' &&
    !(entry.geometrityp ?? '').toLowerCase().includes('yta');

  return {
    id: createUuid(),
    katalogUuid: entry.uuid,
    bestammelsekod: entry.bestammelsekod,
    bestammelsetyp: entry.bestammelsetyp,
    anvandningsform: entry.anvandningsform,
    kategori: entry.kategori,
    geometrityp: entry.geometrityp,
    targetLayer,
    beteckning: resolved.beteckning,
    formulering: resolved.formulering,
    fargNamn: entry.farg,
    symbolTyp: inferredSym || entry.symbol || (targetLayer === 'egenskapspunkt' ? 'hojd_rh2000' : null),
    vardeNumeriskt,
    sekundarGrans: false,
    isPlanWide,
    params: storedParams,
    subscriptIndex,
  };
}

export function buildFeaturePropsFromLegendItem(item: PlanLegendItem): FeatureProperties {
  const uuid = createUuid();
  const paramJson =
    Object.keys(item.params).length > 0 ? JSON.stringify(item.params) : null;

  if (item.targetLayer === 'anvandningsomrade') {
    return {
      objekt_uuid: uuid,
      anvandningsform: item.anvandningsform,
      primar_beteckning: item.beteckning,
      kombinerad_beteckning: item.beteckning,
      katalog_uuid: item.katalogUuid,
      bestammelsekod: item.bestammelsekod,
      formulering: item.formulering,
      farg_namn: item.fargNamn,
      sekundar_anvandning: null,
      sekundar_katalog_uuid: null,
      vertikal_avgransning_min: null,
      vertikal_avgransning_max: null,
    };
  }

  if (item.targetLayer === 'egenskapsomrade') {
    const props: Record<string, PropertyScalar> = {
      objekt_uuid: uuid,
      anvandningsform: item.anvandningsform,
      kategori: item.kategori,
      beteckning: item.beteckning,
      katalog_uuid: item.katalogUuid,
      bestammelsekod: item.bestammelsekod,
      formulering: item.formulering,
      symbol_typ: item.symbolTyp,
      sekundar_grans: item.sekundarGrans ? 1 : 0,
      parameter_json: paramJson,
    };
    return props;
  }

  if (item.targetLayer === 'egenskapslinje') {
    return {
      objekt_uuid: uuid,
      anvandningsform: item.anvandningsform,
      kategori: item.kategori,
      beteckning: item.beteckning,
      katalog_uuid: item.katalogUuid,
      bestammelsekod: item.bestammelsekod,
      formulering: item.formulering,
      symbol_typ: item.symbolTyp,
      parameter_json: paramJson,
    };
  }

  if (item.targetLayer === 'egenskapspunkt') {
    return {
      objekt_uuid: uuid,
      anvandningsform: item.anvandningsform,
      kategori: item.kategori,
      beteckning: item.beteckning,
      katalog_uuid: item.katalogUuid,
      bestammelsekod: item.bestammelsekod,
      formulering: item.formulering,
      symbol_typ: item.symbolTyp ?? 'hojd_rh2000',
      varde_numeriskt: item.vardeNumeriskt,
      parameter_json: paramJson,
    };
  }

  return {
    objekt_uuid: uuid,
    anvandningsform: item.anvandningsform,
    kategori: item.kategori,
    beteckning: item.beteckning,
    katalog_uuid: item.katalogUuid,
    bestammelsekod: item.bestammelsekod,
    formulering: item.formulering,
    galler_hela_planomradet: item.isPlanWide ? 1 : 0,
    parameter_json: paramJson,
  };
}

export function legendSignature(item: Pick<PlanLegendItem, 'targetLayer' | 'katalogUuid' | 'beteckning' | 'formulering'>): string {
  return `${item.targetLayer}|${item.katalogUuid}|${item.beteckning}|${item.formulering}`;
}

export function derivePlanLegendFromLayers(
  layers: PlanLayersMap,
  catalog: BoverketCatalog,
): PlanLegendItem[] {
  const seen = new Set<string>();
  const out: PlanLegendItem[] = [];

  const pushUnique = (item: PlanLegendItem): void => {
    const sig = legendSignature(item);
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push(item);
  };

  for (const feat of layers.anvandningsomrade) {
    const p = feat.properties;
    const katUuid = propStr(p, 'katalog_uuid');
    const bet = propStr(p, 'primar_beteckning') || propStr(p, 'kombinerad_beteckning');
    const form = propStr(p, 'formulering');
    if (!katUuid && !bet) continue;
    const entry = katUuid ? catalog.getByUuid(katUuid) : catalog.getByCode(propStr(p, 'bestammelsekod'));
    pushUnique({
      id: createUuid(),
      katalogUuid: katUuid || entry?.uuid || '',
      bestammelsekod: propStr(p, 'bestammelsekod') || entry?.bestammelsekod || '',
      bestammelsetyp: entry?.bestammelsetyp ?? 'Användningsbestämmelse',
      anvandningsform: propStr(p, 'anvandningsform') || entry?.anvandningsform || null,
      kategori: entry?.kategori ?? 'Användning',
      geometrityp: entry?.geometrityp ?? 'Yta',
      targetLayer: 'anvandningsomrade',
      beteckning: bet,
      formulering: form || entry?.bestammelseformulering || '',
      fargNamn: propStr(p, 'farg_namn') || entry?.farg || null,
      symbolTyp: null,
      vardeNumeriskt: null,
      sekundarGrans: false,
      isPlanWide: false,
      params: {},
      subscriptIndex: null,
    });
  }

  for (const feat of layers.egenskapsomrade) {
    const p = feat.properties;
    const katUuid = propStr(p, 'katalog_uuid');
    const bet = propStr(p, 'beteckning');
    const form = propStr(p, 'formulering');
    if (!katUuid && !bet && !form) continue;
    const entry = katUuid ? catalog.getByUuid(katUuid) : catalog.getByCode(propStr(p, 'bestammelsekod'));
    const sym =
      propStr(p, 'symbol_typ') ||
      inferEgenskapSymbol({
        symbol_typ: entry?.symbol,
        bestammelsekod: propStr(p, 'bestammelsekod') || entry?.bestammelsekod,
        formulering: form || entry?.bestammelseformulering,
        kategori: propStr(p, 'kategori') || entry?.kategori,
        beteckning: bet,
      });
    pushUnique({
      id: createUuid(),
      katalogUuid: katUuid || entry?.uuid || '',
      bestammelsekod: propStr(p, 'bestammelsekod') || entry?.bestammelsekod || '',
      bestammelsetyp: entry?.bestammelsetyp ?? 'Egenskapsbestämmelse',
      anvandningsform: propStr(p, 'anvandningsform') || entry?.anvandningsform || null,
      kategori: propStr(p, 'kategori') || entry?.kategori || 'Egenskapsbestämmelser',
      geometrityp: entry?.geometrityp ?? 'Yta/Volym',
      targetLayer: 'egenskapsomrade',
      beteckning: bet,
      formulering: form || entry?.bestammelseformulering || '',
      fargNamn: null,
      symbolTyp: sym || null,
      vardeNumeriskt: null,
      sekundarGrans: Number(p['sekundar_grans'] ?? 0) === 1,
      isPlanWide: false,
      params: {},
      subscriptIndex: null,
    });
  }

  for (const feat of layers.egenskapslinje) {
    const p = feat.properties;
    const katUuid = propStr(p, 'katalog_uuid');
    const bet = propStr(p, 'beteckning');
    const form = propStr(p, 'formulering');
    if (!katUuid && !bet && !form) continue;
    const entry = katUuid ? catalog.getByUuid(katUuid) : catalog.getByCode(propStr(p, 'bestammelsekod'));
    const sym =
      propStr(p, 'symbol_typ') ||
      inferEgenskapSymbol({
        symbol_typ: entry?.symbol,
        bestammelsekod: propStr(p, 'bestammelsekod') || entry?.bestammelsekod,
        formulering: form || entry?.bestammelseformulering,
        kategori: propStr(p, 'kategori') || entry?.kategori,
        beteckning: bet,
      });
    pushUnique({
      id: createUuid(),
      katalogUuid: katUuid || entry?.uuid || '',
      bestammelsekod: propStr(p, 'bestammelsekod') || entry?.bestammelsekod || '',
      bestammelsetyp: entry?.bestammelsetyp ?? 'Egenskapsbestämmelse',
      anvandningsform: propStr(p, 'anvandningsform') || entry?.anvandningsform || null,
      kategori: propStr(p, 'kategori') || entry?.kategori || 'Egenskapsbestämmelser',
      geometrityp: entry?.geometrityp ?? 'Linje',
      targetLayer: 'egenskapslinje',
      beteckning: bet,
      formulering: form || entry?.bestammelseformulering || '',
      fargNamn: null,
      symbolTyp: sym || null,
      vardeNumeriskt: null,
      sekundarGrans: false,
      isPlanWide: false,
      params: {},
      subscriptIndex: null,
    });
  }

  for (const feat of layers.egenskapspunkt) {
    const p = feat.properties;
    const katUuid = propStr(p, 'katalog_uuid');
    const bet = propStr(p, 'beteckning');
    const form = propStr(p, 'formulering');
    if (!katUuid && !bet && !form) continue;
    const entry = katUuid ? catalog.getByUuid(katUuid) : catalog.getByCode(propStr(p, 'bestammelsekod'));
    pushUnique({
      id: createUuid(),
      katalogUuid: katUuid || entry?.uuid || '',
      bestammelsekod: propStr(p, 'bestammelsekod') || entry?.bestammelsekod || '',
      bestammelsetyp: entry?.bestammelsetyp ?? 'Egenskapsbestämmelse',
      anvandningsform: propStr(p, 'anvandningsform') || entry?.anvandningsform || null,
      kategori: propStr(p, 'kategori') || entry?.kategori || 'Höjd på byggnadsverk',
      geometrityp: entry?.geometrityp ?? 'Punkt',
      targetLayer: 'egenskapspunkt',
      beteckning: bet,
      formulering: form || entry?.bestammelseformulering || '',
      fargNamn: null,
      symbolTyp: propStr(p, 'symbol_typ') || entry?.symbol || 'hojd_rh2000',
      vardeNumeriskt: propNum(p, 'varde_numeriskt'),
      sekundarGrans: false,
      isPlanWide: false,
      params: {},
      subscriptIndex: null,
    });
  }

  for (const feat of layers.administrativ_bestammelse) {
    const p = feat.properties;
    const katUuid = propStr(p, 'katalog_uuid');
    const bet = propStr(p, 'beteckning');
    const form = propStr(p, 'formulering');
    if (!katUuid && !bet && !form) continue;
    const entry = katUuid ? catalog.getByUuid(katUuid) : catalog.getByCode(propStr(p, 'bestammelsekod'));
    pushUnique({
      id: createUuid(),
      katalogUuid: katUuid || entry?.uuid || '',
      bestammelsekod: propStr(p, 'bestammelsekod') || entry?.bestammelsekod || '',
      bestammelsetyp: entry?.bestammelsetyp ?? 'Administrativ bestämmelse',
      anvandningsform: propStr(p, 'anvandningsform') || entry?.anvandningsform || null,
      kategori: propStr(p, 'kategori') || entry?.kategori || 'Administrativa bestämmelser',
      geometrityp: entry?.geometrityp ?? 'Hela planområdet',
      targetLayer: 'administrativ_bestammelse',
      beteckning: bet,
      formulering: form || entry?.bestammelseformulering || '',
      fargNamn: null,
      symbolTyp: null,
      vardeNumeriskt: null,
      sekundarGrans: false,
      isPlanWide: Number(p['galler_hela_planomradet'] ?? 1) === 1 || feat.geometry === null,
      params: {},
      subscriptIndex: null,
    });
  }

  return out;
}

export function countLegendItemUsage(item: PlanLegendItem, layers: PlanLayersMap): number {
  const sig = legendSignature(item);
  if (item.targetLayer === 'anvandningsomrade') {
    return layers.anvandningsomrade.filter((f) => {
      const kat = propStr(f.properties, 'katalog_uuid');
      const bet = propStr(f.properties, 'primar_beteckning') || propStr(f.properties, 'kombinerad_beteckning');
      const form = propStr(f.properties, 'formulering');
      return `${'anvandningsomrade'}|${kat}|${bet}|${form}` === sig || (kat === item.katalogUuid && bet === item.beteckning);
    }).length;
  }
  const bucket = layers[item.targetLayer];
  return bucket.filter((f) => {
    const kat = propStr(f.properties, 'katalog_uuid');
    const bet = propStr(f.properties, 'beteckning');
    const form = propStr(f.properties, 'formulering');
    return `${item.targetLayer}|${kat}|${bet}|${form}` === sig || (kat === item.katalogUuid && form === item.formulering);
  }).length;
}

export function legendItemDisplayTitle(
  item: Pick<PlanLegendItem, 'beteckning' | 'symbolTyp' | 'kategori' | 'targetLayer'>,
): string {
  const bet = item.beteckning.replace(/#/g, '').trim();
  if (bet) return bet;
  const sym = inferEgenskapSymbol({ symbol_typ: item.symbolTyp, kategori: item.kategori });
  if (sym === 'prickmark') return 'Prickmark';
  if (sym === 'korsmark') return 'Korsmark';
  if (sym === 'ringmark') return 'Ringmark (under mark)';
  if (sym === 'undermark' || sym === 'under_mark' || sym === 'byggnadsverk_under_mark') {
    return 'Under mark';
  }
  if (sym === 'utfartsforbud') return 'Utfartsförbud';
  if (sym === 'stangsel') return 'Stängsel';
  if (sym === 'fasadliv') return 'Fasadliv';
  if (sym === 'hojd_rh2000') return 'Markhöjd (+0,0)';
  if (sym === 'lutning') return 'Lutning';
  return item.kategori || 'Bestämmelse';
}

const STARTER_PROVISIONS: ReadonlyArray<{ readonly uuid?: string; readonly kod: string }> = [
  { uuid: 'f9e056a6-cda8-4b92-a15d-dc70d61dfa36', kod: 'DP_KM_B2' },
  { uuid: '5df5c910-50b0-4b57-80a4-d139115c3b73', kod: 'DP_KM_C2' },
  { uuid: '7f46c19a-343d-433e-9ff8-59679eed36d8', kod: 'DP_AP_Gata' },
  { uuid: '72d5f850-eae5-4cdc-afff-6bf8e1042d52', kod: 'DP_AP_Park' },
  { uuid: '494ba693-e059-4557-8004-2a5363ea0804', kod: 'DP_AP_Natur' },
  { kod: 'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark' },
  { kod: 'DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark' },
];

export function createDefaultStarterLegend(catalog: BoverketCatalog): PlanLegendItem[] {
  const items: PlanLegendItem[] = [];
  for (const spec of STARTER_PROVISIONS) {
    const entry =
      (spec.uuid ? catalog.getByUuid(spec.uuid) : undefined) ??
      catalog.getByCode(spec.kod);
    if (!entry) continue;
    if (catalog.extractPlaceholders(entry).length > 0) continue;
    items.push(createLegendItemFromEntry(entry, catalog));
  }
  return items;
}
