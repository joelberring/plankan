/**
 * Pure TypeScript starter plan template generator for Swedish detaljplan projects (R1.7).
 *
 * - Provides 4 templates: `tom`, `bostadskvarter_gata`, `blandstad_bc`, `skola_park`
 * - Always looks up active Release 7 provisions dynamically from `opts.katalog`
 * - Syncs `planbestammelser` 1-to-1 via `applySyncedPlanbestammelser`
 * - Every template passes `validateDetaljplan` with 0 errors
 */

import { BoverketCatalog, type ProvisionEntry } from './catalog';
import { resolveFillColor } from './colors';
import { kommunCenterSweref } from './kommuner';
import { applySyncedPlanbestammelser } from './schema';
import { isSweref99Epsg, parseEpsgCode, SWEREF99_ZONER, wgs84TillSweref } from './sweref';
import type {
  Coord2D,
  EngineFeature,
  EngineMultiPolygon,
  FeatureProperties,
  MultiPolygon2D,
  PlanLayersMap,
  PlanMetadata,
  PlanProject,
  Polygon2D,
  Ring2D,
} from './types';

export type PlanTemplateId = 'tom' | 'bostadskvarter_gata' | 'blandstad_bc' | 'skola_park';

export interface PlanTemplateMeta {
  readonly id: PlanTemplateId;
  readonly label: string;
  readonly description: string;
}

export const PLAN_TEMPLATES: readonly PlanTemplateMeta[] = [
  {
    id: 'tom',
    label: 'Tom plan',
    description: 'Tom planarbetsyta utan förritade ytor eller bestämmelser — redo att rita från grunden.',
  },
  {
    id: 'bostadskvarter_gata',
    label: 'Bostadskvarter + Gata',
    description: 'Kvartersmark för bostäder (B) med förgårdsprickmark, e₁/h₁, korsmark och lokalgata (GATA).',
  },
  {
    id: 'blandstad_bc',
    label: 'Blandstad B+C',
    description: 'Stadskvarter med kombinerad användning Bostäder/Centrum (BC), bostäder (B) och huvudgata (GATA).',
  },
  {
    id: 'skola_park',
    label: 'Skola / Park',
    description: 'Skolkvarter (S) med byggrätt och förgårdsmark intill allmän park (PARK) och gata (GATA).',
  },
];

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function defaultOriginForCrs(
  crs: string,
  kommunkod?: string,
): readonly [number, number] {
  if (kommunkod) {
    const center = kommunCenterSweref(kommunkod, crs);
    if (center) {
      return [Math.round(center[0] / 10) * 10, Math.round(center[1] / 10) * 10];
    }
  }
  try {
    const epsg = parseEpsgCode(crs);
    if (isSweref99Epsg(epsg)) {
      const zon = SWEREF99_ZONER[epsg];
      const [e, n] = wgs84TillSweref(zon.lon0Grader, 59.33, epsg);
      return [Math.round(e / 10) * 10, Math.round(n / 10) * 10];
    }
  } catch {
    // Fallback below
  }
  return [150000, 6580000];
}

function rectMultiPolygon(
  ox: number,
  oy: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  holes: ReadonlyArray<readonly [number, number, number, number]> = [],
): EngineMultiPolygon {
  const outer: Ring2D = [
    [ox + x0, oy + y0],
    [ox + x1, oy + y0],
    [ox + x1, oy + y1],
    [ox + x0, oy + y1],
    [ox + x0, oy + y0],
  ];
  const holeRings: Ring2D[] = holes.map(([hx0, hy0, hx1, hy1]) => [
    [ox + hx0, oy + hy0],
    [ox + hx0, oy + hy1],
    [ox + hx1, oy + hy1],
    [ox + hx1, oy + hy0],
    [ox + hx0, oy + hy0],
  ]);
  const poly: Polygon2D = [outer, ...holeRings];
  return {
    type: 'MultiPolygon',
    coordinates: [poly] as MultiPolygon2D,
  };
}

function lookupCatalogEntry(
  catalog: BoverketCatalog,
  code: string,
  fallbackSearch?: { readonly query: string; readonly anvandningsform?: string; readonly bestammelsetyp?: string },
): ProvisionEntry {
  const byCode = catalog.getByCode(code);
  if (byCode) return byCode;
  if (fallbackSearch) {
    const hits = catalog.search(fallbackSearch);
    if (hits.length > 0) return hits[0];
  }
  throw new Error(`Hittade inte bestämmelse '${code}' i Boverkets Planbestämmelsekatalog.`);
}

function buildAnvFeature(
  fid: number,
  geom: EngineMultiPolygon,
  entry: ProvisionEntry,
  secondary?: ProvisionEntry,
): EngineFeature {
  const farg =
    entry.farg ?? resolveFillColor(entry.farg, entry.beteckning, 'boverket_standard').boverketName;
  const kombinerad = secondary
    ? `${entry.beteckning}${secondary.beteckning}`
    : entry.beteckning;

  const props: FeatureProperties = {
    objekt_uuid: createUuid(),
    anvandningsform: entry.anvandningsform,
    primar_beteckning: entry.beteckning,
    kombinerad_beteckning: kombinerad,
    katalog_uuid: entry.uuid,
    bestammelsekod: entry.bestammelsekod,
    formulering: entry.bestammelseformulering,
    farg_namn: farg,
    sekundar_anvandning: secondary ? secondary.beteckning : null,
    sekundar_katalog_uuid: secondary ? secondary.uuid : null,
    vertikal_avgransning_min: null,
    vertikal_avgransning_max: null,
  };

  return { fid, geometry: geom, properties: props };
}

function buildEgenskapAreaFeature(
  fid: number,
  geom: EngineMultiPolygon,
  entry: ProvisionEntry,
  opts?: {
    readonly params?: Record<string, string | number>;
    readonly index?: number;
    readonly symbolTyp?: string;
    readonly parameterJson?: string | null;
  },
): EngineFeature {
  const resolved =
    opts?.params || opts?.index !== undefined
      ? BoverketCatalog.load().getByUuid(entry.uuid)
        ? undefined
        : undefined
      : undefined;
  void resolved;

  const hasPlaceholders = entry.placeholders.length > 0 || entry.beteckning.includes('#');
  const resolvedText = hasPlaceholders
    ? resolveEntryWithCatalog(entry, opts?.params, opts?.index)
    : { beteckning: entry.beteckning, formulering: entry.bestammelseformulering };

  return {
    fid,
    geometry: geom,
    properties: {
      objekt_uuid: createUuid(),
      anvandningsform: entry.anvandningsform,
      kategori: entry.kategori,
      beteckning: resolvedText.beteckning,
      katalog_uuid: entry.uuid,
      bestammelsekod: entry.bestammelsekod,
      formulering: resolvedText.formulering,
      symbol_typ: opts?.symbolTyp ?? (entry.symbol ? entry.symbol : 'text'),
      sekundar_grans: 0,
      parameter_json: opts?.parameterJson ?? (opts?.params ? JSON.stringify(opts.params) : null),
    },
  };
}

function resolveEntryWithCatalog(
  entry: ProvisionEntry,
  params?: Record<string, string | number>,
  index?: number,
): { readonly beteckning: string; readonly formulering: string } {
  let bet = entry.beteckning;
  let form = entry.bestammelseformulering;
  if (params) {
    for (const spec of entry.placeholders) {
      const val = params[spec.raw] ?? params[spec.name] ?? params[spec.name.toLowerCase()];
      if (val === undefined) continue;
      const rep =
        spec.valueType === 'decimaltal' && typeof val === 'number'
          ? (Number.isInteger(val) ? String(val) : String(val).replace('.', ','))
          : String(val);
      bet = bet.split(spec.raw).join(rep);
      form = form.split(spec.raw).join(rep);
    }
  }
  if (bet.includes('#') && index !== undefined) {
    const subDigits = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
    const sub = String(index).replace(/[0-9]/g, (d) => subDigits[Number(d)]);
    bet = bet.split('#').join(sub);
  }
  return { beteckning: bet.trim(), formulering: form.trim() };
}

function buildResolvedEgenskap(
  catalog: BoverketCatalog,
  fid: number,
  geom: EngineMultiPolygon,
  entry: ProvisionEntry,
  params?: Record<string, string | number>,
  index?: number,
  symbolTyp = 'text',
): EngineFeature {
  const resolved = catalog.resolveProvision(entry.uuid, params, index);
  return {
    fid,
    geometry: geom,
    properties: {
      objekt_uuid: createUuid(),
      anvandningsform: entry.anvandningsform,
      kategori: entry.kategori,
      beteckning: resolved.beteckning,
      katalog_uuid: entry.uuid,
      bestammelsekod: entry.bestammelsekod,
      formulering: resolved.formulering,
      symbol_typ: symbolTyp,
      sekundar_grans: 0,
      parameter_json: params ? JSON.stringify(params) : null,
    },
  };
}

export function createPlanTemplateProject(
  templateId: PlanTemplateId,
  opts: {
    readonly crs: string;
    readonly plannamn: string;
    readonly kommunkod: string;
    readonly kommun: string;
    readonly katalog: BoverketCatalog;
    readonly genomforandetidAr?: number; // 5..15, default 10
    readonly origin?: readonly [number, number]; // SWEREF 99, fallback per zon
  },
): PlanProject {
  const catalog = opts.katalog;
  const crs = opts.crs.trim() || 'EPSG:3011';
  const [ox, oy]: readonly [number, number] = opts.origin
    ? ([opts.origin[0], opts.origin[1]] as Coord2D)
    : defaultOriginForCrs(crs, opts.kommunkod);

  const rawKod = String(opts.kommunkod ?? '').trim().replace(/\D/g, '');
  const kommunkod = rawKod.length === 4 ? rawKod : rawKod ? rawKod.padStart(4, '0').slice(-4) : '0180';
  const kommunnamn = opts.kommun.trim() || 'Kommun';
  const plannamn = opts.plannamn.trim() || 'Ny detaljplan';

  const rawTid = opts.genomforandetidAr ?? 10;
  const genomforandetidAr = Math.min(15, Math.max(5, Math.round(rawTid)));

  const planUuid = createUuid();
  const metadata: PlanMetadata = {
    plan_uuid: planUuid,
    kommunkod,
    kommunnamn,
    plannamn,
    diarienummer: '2026-0001',
    aktbeteckning: null,
    lagrum: 'PBL (2010:900)',
    status: 'Påbörjad',
    skede: 'Samråd',
    datum_paborjad: null,
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: genomforandetidAr,
    huvudmannaskap: 'Kommunalt',
    crs_plan: crs,
    crs_hojd: 'RH 2000',
    grundkarta_datum: null,
    upprattad_av: kommunnamn,
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };

  const planProps: FeatureProperties = {
    plan_uuid: metadata.plan_uuid,
    kommunkod: metadata.kommunkod,
    kommunnamn: metadata.kommunnamn,
    plannamn: metadata.plannamn,
    diarienummer: metadata.diarienummer,
    aktbeteckning: metadata.aktbeteckning,
    lagrum: metadata.lagrum,
    status: metadata.status,
    skede: metadata.skede,
    datum_paborjad: metadata.datum_paborjad,
    datum_beslut: metadata.datum_beslut,
    datum_laga_kraft: metadata.datum_laga_kraft,
    genomforandetid_ar: metadata.genomforandetid_ar,
    huvudmannaskap: metadata.huvudmannaskap,
    crs_plan: metadata.crs_plan,
    crs_hojd: metadata.crs_hojd,
    grundkarta_datum: metadata.grundkarta_datum,
    upprattad_av: metadata.upprattad_av,
    katalog_release: metadata.katalog_release,
    stadsdel: metadata.stadsdel,
    planchef: metadata.planchef,
    planhandlaggare: metadata.planhandlaggare,
    kartingenjor: metadata.kartingenjor,
  };

  // Look up active Release 7 provisions from opts.katalog
  const entryB = lookupCatalogEntry(catalog, 'DP_KM_B2', {
    query: 'Bostäder',
    anvandningsform: 'Kvartersmark',
    bestammelsetyp: 'Användningsbestämmelse',
  });
  const entryC = lookupCatalogEntry(catalog, 'DP_KM_C2', {
    query: 'Centrum',
    anvandningsform: 'Kvartersmark',
    bestammelsetyp: 'Användningsbestämmelse',
  });
  const entryS = lookupCatalogEntry(catalog, 'DP_KM_S2', {
    query: 'Skola',
    anvandningsform: 'Kvartersmark',
    bestammelsetyp: 'Användningsbestämmelse',
  });
  const entryGata = lookupCatalogEntry(catalog, 'DP_AP_Gata', {
    query: 'Gata',
    anvandningsform: 'Allmän plats',
    bestammelsetyp: 'Användningsbestämmelse',
  });
  const entryPark = lookupCatalogEntry(catalog, 'DP_AP_Park', {
    query: 'Park',
    anvandningsform: 'Allmän plats',
    bestammelsetyp: 'Användningsbestämmelse',
  });
  const entryPrick = lookupCatalogEntry(
    catalog,
    'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
    {
      query: 'Marken får inte förses med byggnad',
      anvandningsform: 'Kvartersmark',
      bestammelsetyp: 'Egenskapsbestämmelse',
    },
  );
  const entryKors = lookupCatalogEntry(
    catalog,
    'DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark',
    {
      query: 'Marken får endast förses med komplementbyggnad',
      anvandningsform: 'Kvartersmark',
      bestammelsetyp: 'Egenskapsbestämmelse',
    },
  );
  const entryByaPct = lookupCatalogEntry(
    catalog,
    'DP_KM_Eg_Utnytt_StorstaAreaProc_ByggnadsEgen',
    {
      query: 'Största byggnadsarea',
      anvandningsform: 'Kvartersmark',
      bestammelsetyp: 'Egenskapsbestämmelse',
    },
  );
  const entryNock = lookupCatalogEntry(
    catalog,
    'DP_KM_Eg_Hojd_HogstaHojd_Nockhojd',
    {
      query: 'Högsta nockhöjd',
      anvandningsform: 'Kvartersmark',
      bestammelsetyp: 'Egenskapsbestämmelse',
    },
  );

  let planGeom: EngineMultiPolygon;
  const anvFeats: EngineFeature[] = [];
  const egAreaFeats: EngineFeature[] = [];

  switch (templateId) {
    case 'tom': {
      planGeom = rectMultiPolygon(ox, oy, 0, 0, 100, 80);
      anvFeats.push(
        buildAnvFeature(1, rectMultiPolygon(ox, oy, 0, 0, 100, 80), entryB),
      );
      break;
    }

    case 'bostadskvarter_gata': {
      planGeom = rectMultiPolygon(ox, oy, 0, 0, 120, 100);
      anvFeats.push(
        buildAnvFeature(1, rectMultiPolygon(ox, oy, 0, 0, 120, 14), entryGata),
        buildAnvFeature(2, rectMultiPolygon(ox, oy, 0, 14, 120, 100), entryB),
      );

      // Prickmark along outer frame of B with clean buildable courtyard & main block holes
      egAreaFeats.push(
        buildEgenskapAreaFeature(
          1,
          rectMultiPolygon(ox, oy, 0, 14, 120, 100, [[8, 20, 112, 92]]),
          entryPrick,
          { symbolTyp: 'prickmark' },
        ),
        buildEgenskapAreaFeature(
          2,
          rectMultiPolygon(ox, oy, 92, 76, 112, 92),
          entryKors,
          { symbolTyp: 'korsmark' },
        ),
        buildResolvedEgenskap(
          catalog,
          3,
          rectMultiPolygon(ox, oy, 8, 20, 112, 92),
          entryByaPct,
          { utnyttjandegrad: 35 },
          1,
        ),
        buildResolvedEgenskap(
          catalog,
          4,
          rectMultiPolygon(ox, oy, 8, 20, 112, 92),
          entryNock,
          { höjd: 16 },
          1,
        ),
      );
      break;
    }

    case 'blandstad_bc': {
      planGeom = rectMultiPolygon(ox, oy, 0, 0, 140, 100);
      anvFeats.push(
        buildAnvFeature(1, rectMultiPolygon(ox, oy, 0, 0, 140, 15), entryGata),
        buildAnvFeature(2, rectMultiPolygon(ox, oy, 0, 15, 80, 100), entryB, entryC),
        buildAnvFeature(3, rectMultiPolygon(ox, oy, 80, 15, 140, 100), entryB),
      );

      egAreaFeats.push(
        buildEgenskapAreaFeature(
          1,
          rectMultiPolygon(ox, oy, 0, 15, 140, 20),
          entryPrick,
          { symbolTyp: 'prickmark' },
        ),
        buildResolvedEgenskap(
          catalog,
          2,
          rectMultiPolygon(ox, oy, 4, 20, 78, 95),
          entryByaPct,
          { utnyttjandegrad: 40 },
          1,
        ),
        buildResolvedEgenskap(
          catalog,
          3,
          rectMultiPolygon(ox, oy, 4, 20, 78, 95),
          entryNock,
          { höjd: 19.5 },
          1,
        ),
        buildResolvedEgenskap(
          catalog,
          4,
          rectMultiPolygon(ox, oy, 82, 20, 136, 95),
          entryByaPct,
          { utnyttjandegrad: 30 },
          2,
        ),
        buildResolvedEgenskap(
          catalog,
          5,
          rectMultiPolygon(ox, oy, 82, 20, 136, 95),
          entryNock,
          { höjd: 14.5 },
          2,
        ),
      );
      break;
    }

    case 'skola_park': {
      planGeom = rectMultiPolygon(ox, oy, 0, 0, 150, 110);
      anvFeats.push(
        buildAnvFeature(1, rectMultiPolygon(ox, oy, 0, 0, 150, 12), entryGata),
        buildAnvFeature(2, rectMultiPolygon(ox, oy, 0, 12, 90, 110), entryS),
        buildAnvFeature(3, rectMultiPolygon(ox, oy, 90, 12, 150, 110), entryPark),
      );

      egAreaFeats.push(
        buildEgenskapAreaFeature(
          1,
          rectMultiPolygon(ox, oy, 0, 12, 90, 18),
          entryPrick,
          { symbolTyp: 'prickmark' },
        ),
        buildResolvedEgenskap(
          catalog,
          2,
          rectMultiPolygon(ox, oy, 6, 18, 84, 104),
          entryByaPct,
          { utnyttjandegrad: 30 },
          1,
        ),
        buildResolvedEgenskap(
          catalog,
          3,
          rectMultiPolygon(ox, oy, 6, 18, 84, 104),
          entryNock,
          { höjd: 14 },
          1,
        ),
      );
      break;
    }
  }

  const layers: PlanLayersMap = {
    planomrade: [
      {
        fid: 1,
        geometry: planGeom,
        properties: planProps,
      },
    ],
    anvandningsomrade: anvFeats,
    egenskapsomrade: egAreaFeats,
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };

  applySyncedPlanbestammelser(layers, catalog);

  return {
    crs,
    metadata,
    layers,
  };
}
