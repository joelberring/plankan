import { BoverketCatalog, CATALOG_ATTRIBUTION } from './catalog';
import { SWEREF99_ZONER, parseEpsgCode } from './sweref';
import type {
  DetaljplanLayerName,
  EngineFeature,
  FeatureProperties,
  PlanLayersMap,
  PlanMetadata,
  PlanbestammelseRow,
  PropertyScalar,
} from './types';

export const GPKG_APPLICATION_ID = 1196444487; // 0x47504B47 ('GPKG')
export const GPKG_USER_VERSION = 10300; // GeoPackage 1.3.0
export const NAMESPACE_URL = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

export const WGS84_WKT =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,' +
  'AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,' +
  'AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,' +
  'AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';

export function buildSwerefWkt(
  name: string,
  epsgCode: number,
  centralMeridian: number,
  scaleFactor = 1.0,
  falseEasting = 150000.0,
): string {
  const cm = Number.isInteger(centralMeridian) ? Math.trunc(centralMeridian) : centralMeridian;
  const sf = Number.isInteger(scaleFactor) ? Math.trunc(scaleFactor) : scaleFactor;
  const fe = Math.trunc(falseEasting);
  return (
    `PROJCS["${name}",GEOGCS["SWEREF99",DATUM["SWEREF99",` +
    'SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],' +
    'AUTHORITY["EPSG","6619"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],' +
    'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],' +
    'AUTHORITY["EPSG","4619"]],PROJECTION["Transverse_Mercator"],' +
    'PARAMETER["latitude_of_origin",0],' +
    `PARAMETER["central_meridian",${cm}],` +
    `PARAMETER["scale_factor",${sf}],` +
    `PARAMETER["false_easting",${fe}],` +
    'PARAMETER["false_northing",0],UNIT["metre",1,AUTHORITY["EPSG","9001"]],' +
    `AUTHORITY["EPSG","${epsgCode}"]]`
  );
}

const supportedCrsEntries: Record<string, string> = {};
for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
  const epsgCode = Number(epsgStr);
  supportedCrsEntries[`EPSG:${epsgCode}`] = buildSwerefWkt(
    zon.name,
    epsgCode,
    zon.lon0Grader,
    zon.k0,
    zon.falskE,
  );
}

export const SUPPORTED_CRS: Readonly<Record<string, string>> = supportedCrsEntries;

export interface FieldSpec {
  readonly name: string;
  readonly sqlType: 'TEXT' | 'INTEGER' | 'REAL';
  readonly defaultValue: PropertyScalar;
}

export interface LayerSpec {
  readonly name: DetaljplanLayerName;
  readonly geometryType: 'MULTIPOLYGON' | 'MULTILINESTRING' | 'POINT' | null;
  readonly hasZ: boolean;
  readonly geometryNullable: boolean;
  readonly fields: readonly FieldSpec[];
}

export const DETALJPLAN_LAYER_NAMES: readonly DetaljplanLayerName[] = [
  'planomrade',
  'anvandningsomrade',
  'egenskapsomrade',
  'egenskapslinje',
  'egenskapspunkt',
  'administrativ_bestammelse',
  'planbestammelser',
  'illustration_yta',
  'illustration_linje',
  'illustration_punkt',
  'byggratt_3d',
];

export const LAYER_SPECS: Readonly<Record<DetaljplanLayerName, LayerSpec>> = {
  planomrade: {
    name: 'planomrade',
    geometryType: 'MULTIPOLYGON',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'plan_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'kommunkod', sqlType: 'TEXT', defaultValue: null },
      { name: 'kommunnamn', sqlType: 'TEXT', defaultValue: null },
      { name: 'plannamn', sqlType: 'TEXT', defaultValue: null },
      { name: 'diarienummer', sqlType: 'TEXT', defaultValue: null },
      { name: 'aktbeteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'lagrum', sqlType: 'TEXT', defaultValue: 'PBL (2010:900)' },
      { name: 'status', sqlType: 'TEXT', defaultValue: null },
      { name: 'skede', sqlType: 'TEXT', defaultValue: null },
      { name: 'datum_paborjad', sqlType: 'TEXT', defaultValue: null },
      { name: 'datum_beslut', sqlType: 'TEXT', defaultValue: null },
      { name: 'datum_laga_kraft', sqlType: 'TEXT', defaultValue: null },
      { name: 'genomforandetid_ar', sqlType: 'INTEGER', defaultValue: null },
      { name: 'huvudmannaskap', sqlType: 'TEXT', defaultValue: null },
      { name: 'crs_plan', sqlType: 'TEXT', defaultValue: null },
      { name: 'crs_hojd', sqlType: 'TEXT', defaultValue: 'RH 2000' },
      { name: 'grundkarta_datum', sqlType: 'TEXT', defaultValue: null },
      { name: 'upprattad_av', sqlType: 'TEXT', defaultValue: null },
      { name: 'katalog_release', sqlType: 'TEXT', defaultValue: '7 (20251201)' },
      { name: 'stadsdel', sqlType: 'TEXT', defaultValue: null },
      { name: 'planchef', sqlType: 'TEXT', defaultValue: null },
      { name: 'planhandlaggare', sqlType: 'TEXT', defaultValue: null },
      { name: 'kartingenjor', sqlType: 'TEXT', defaultValue: null },
    ],
  },
  anvandningsomrade: {
    name: 'anvandningsomrade',
    geometryType: 'MULTIPOLYGON',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'anvandningsform', sqlType: 'TEXT', defaultValue: null },
      { name: 'primar_beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'kombinerad_beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'katalog_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'bestammelsekod', sqlType: 'TEXT', defaultValue: null },
      { name: 'formulering', sqlType: 'TEXT', defaultValue: null },
      { name: 'farg_namn', sqlType: 'TEXT', defaultValue: null },
      { name: 'sekundar_anvandning', sqlType: 'TEXT', defaultValue: null },
      { name: 'sekundar_katalog_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'vertikal_avgransning_min', sqlType: 'REAL', defaultValue: null },
      { name: 'vertikal_avgransning_max', sqlType: 'REAL', defaultValue: null },
    ],
  },
  egenskapsomrade: {
    name: 'egenskapsomrade',
    geometryType: 'MULTIPOLYGON',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'anvandningsform', sqlType: 'TEXT', defaultValue: null },
      { name: 'kategori', sqlType: 'TEXT', defaultValue: null },
      { name: 'beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'katalog_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'bestammelsekod', sqlType: 'TEXT', defaultValue: null },
      { name: 'formulering', sqlType: 'TEXT', defaultValue: null },
      { name: 'symbol_typ', sqlType: 'TEXT', defaultValue: null },
      { name: 'sekundar_grans', sqlType: 'INTEGER', defaultValue: 0 },
      { name: 'parameter_json', sqlType: 'TEXT', defaultValue: null },
    ],
  },
  egenskapslinje: {
    name: 'egenskapslinje',
    geometryType: 'MULTILINESTRING',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'anvandningsform', sqlType: 'TEXT', defaultValue: null },
      { name: 'kategori', sqlType: 'TEXT', defaultValue: null },
      { name: 'beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'katalog_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'bestammelsekod', sqlType: 'TEXT', defaultValue: null },
      { name: 'formulering', sqlType: 'TEXT', defaultValue: null },
      { name: 'symbol_typ', sqlType: 'TEXT', defaultValue: null },
      { name: 'parameter_json', sqlType: 'TEXT', defaultValue: null },
    ],
  },
  egenskapspunkt: {
    name: 'egenskapspunkt',
    geometryType: 'POINT',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'anvandningsform', sqlType: 'TEXT', defaultValue: null },
      { name: 'kategori', sqlType: 'TEXT', defaultValue: null },
      { name: 'beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'katalog_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'bestammelsekod', sqlType: 'TEXT', defaultValue: null },
      { name: 'formulering', sqlType: 'TEXT', defaultValue: null },
      { name: 'symbol_typ', sqlType: 'TEXT', defaultValue: null },
      { name: 'varde_numeriskt', sqlType: 'REAL', defaultValue: null },
      { name: 'parameter_json', sqlType: 'TEXT', defaultValue: null },
    ],
  },
  administrativ_bestammelse: {
    name: 'administrativ_bestammelse',
    geometryType: 'MULTIPOLYGON',
    hasZ: false,
    geometryNullable: true,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'anvandningsform', sqlType: 'TEXT', defaultValue: null },
      { name: 'kategori', sqlType: 'TEXT', defaultValue: null },
      { name: 'beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'katalog_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'bestammelsekod', sqlType: 'TEXT', defaultValue: null },
      { name: 'formulering', sqlType: 'TEXT', defaultValue: null },
      { name: 'galler_hela_planomradet', sqlType: 'INTEGER', defaultValue: 1 },
      { name: 'parameter_json', sqlType: 'TEXT', defaultValue: null },
    ],
  },
  planbestammelser: {
    name: 'planbestammelser',
    geometryType: null,
    hasZ: false,
    geometryNullable: true,
    fields: [
      { name: 'bestammelse_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'katalog_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'bestammelsekod', sqlType: 'TEXT', defaultValue: null },
      { name: 'beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'formulering', sqlType: 'TEXT', defaultValue: null },
      { name: 'anvandningsform', sqlType: 'TEXT', defaultValue: null },
      { name: 'bestammelsetyp', sqlType: 'TEXT', defaultValue: null },
      { name: 'bfs_sektion', sqlType: 'INTEGER', defaultValue: null },
      { name: 'kategori', sqlType: 'TEXT', defaultValue: null },
      { name: 'sorteringsordning', sqlType: 'INTEGER', defaultValue: null },
      { name: 'kalla_text', sqlType: 'TEXT', defaultValue: CATALOG_ATTRIBUTION },
    ],
  },
  illustration_yta: {
    name: 'illustration_yta',
    geometryType: 'MULTIPOLYGON',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'typ', sqlType: 'TEXT', defaultValue: null },
      { name: 'label', sqlType: 'TEXT', defaultValue: null },
      { name: 'beskrivning', sqlType: 'TEXT', defaultValue: null },
      { name: 'farg_hex', sqlType: 'TEXT', defaultValue: null },
    ],
  },
  illustration_linje: {
    name: 'illustration_linje',
    geometryType: 'MULTILINESTRING',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'typ', sqlType: 'TEXT', defaultValue: null },
      { name: 'label', sqlType: 'TEXT', defaultValue: null },
      { name: 'beskrivning', sqlType: 'TEXT', defaultValue: null },
    ],
  },
  illustration_punkt: {
    name: 'illustration_punkt',
    geometryType: 'POINT',
    hasZ: false,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'typ', sqlType: 'TEXT', defaultValue: null },
      { name: 'label', sqlType: 'TEXT', defaultValue: null },
      { name: 'radius_m', sqlType: 'REAL', defaultValue: null },
    ],
  },
  byggratt_3d: {
    name: 'byggratt_3d',
    geometryType: 'MULTIPOLYGON',
    hasZ: true,
    geometryNullable: false,
    fields: [
      { name: 'objekt_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'source_anvandning_uuid', sqlType: 'TEXT', defaultValue: null },
      { name: 'primar_beteckning', sqlType: 'TEXT', defaultValue: null },
      { name: 'part_type', sqlType: 'TEXT', defaultValue: null },
      { name: 'base_z_m', sqlType: 'REAL', defaultValue: null },
      { name: 'top_z_m', sqlType: 'REAL', defaultValue: null },
      { name: 'extrusion_m', sqlType: 'REAL', defaultValue: null },
      { name: 'ground_z_rh2000', sqlType: 'REAL', defaultValue: null },
      { name: 'max_height_m', sqlType: 'REAL', defaultValue: null },
      { name: 'height_basis', sqlType: 'TEXT', defaultValue: null },
      { name: 'max_bya_m2', sqlType: 'REAL', defaultValue: null },
      { name: 'footprint_area_m2', sqlType: 'REAL', defaultValue: null },
      { name: 'roof_type', sqlType: 'TEXT', defaultValue: null },
      { name: 'roof_pitch_deg', sqlType: 'REAL', defaultValue: null },
      { name: 'facade_color_hex', sqlType: 'TEXT', defaultValue: null },
      { name: 'facade_material', sqlType: 'TEXT', defaultValue: null },
      { name: 'roof_color_hex', sqlType: 'TEXT', defaultValue: null },
      { name: 'roof_material', sqlType: 'TEXT', defaultValue: null },
      { name: 'render_color_hex', sqlType: 'TEXT', defaultValue: null },
      { name: 'opacity', sqlType: 'REAL', defaultValue: null },
      { name: 'f_provisions_summary', sqlType: 'TEXT', defaultValue: null },
    ],
  },
};

export function resolveCrsInfo(crs: string): {
  epsgCode: number;
  name: string;
  wkt: string;
} {
  const cleaned = crs.trim().toUpperCase();
  const epsgCode = parseEpsgCode(cleaned);
  if (cleaned in SUPPORTED_CRS) {
    return {
      epsgCode,
      name: SWEREF99_ZONER[epsgCode].name,
      wkt: SUPPORTED_CRS[cleaned],
    };
  }
  if (epsgCode === 4326) {
    return { epsgCode: 4326, name: 'WGS 84', wkt: WGS84_WKT };
  }
  throw new Error(`Unsupported CRS ${crs}`);
}

export function getLayerSpec(layerName: DetaljplanLayerName): LayerSpec {
  return LAYER_SPECS[layerName];
}

function asOptString(val: PropertyScalar | undefined): string | null {
  if (val === null || val === undefined) return null;
  return String(val);
}

function asOptNumber(val: PropertyScalar | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

export function extractPlanMetadata(
  planomradeFeatures: readonly EngineFeature[],
): PlanMetadata | null {
  if (planomradeFeatures.length === 0) return null;
  const p = planomradeFeatures[0].properties;
  return {
    plan_uuid: String(p.plan_uuid ?? ''),
    kommunkod: asOptString(p.kommunkod),
    kommunnamn: asOptString(p.kommunnamn),
    plannamn: String(p.plannamn ?? ''),
    diarienummer: asOptString(p.diarienummer),
    aktbeteckning: asOptString(p.aktbeteckning),
    lagrum: asOptString(p.lagrum) ?? 'PBL (2010:900)',
    status: asOptString(p.status),
    skede: asOptString(p.skede),
    datum_paborjad: asOptString(p.datum_paborjad),
    datum_beslut: asOptString(p.datum_beslut),
    datum_laga_kraft: asOptString(p.datum_laga_kraft),
    genomforandetid_ar: asOptNumber(p.genomforandetid_ar),
    huvudmannaskap: asOptString(p.huvudmannaskap),
    crs_plan: asOptString(p.crs_plan) ?? 'EPSG:3011',
    crs_hojd: asOptString(p.crs_hojd) ?? 'RH 2000',
    grundkarta_datum: asOptString(p.grundkarta_datum),
    upprattad_av: asOptString(p.upprattad_av),
    katalog_release: asOptString(p.katalog_release) ?? '7 (20251201)',
    stadsdel: asOptString(p.stadsdel),
    planchef: asOptString(p.planchef),
    planhandlaggare: asOptString(p.planhandlaggare),
    kartingenjor: asOptString(p.kartingenjor),
  };
}

function parseUuidBytes(uuidStr: string): Uint8Array {
  const hex = uuidStr.replace(/-/g, '').toLowerCase();
  if (hex.length !== 32 || !/^[0-9a-f]{32}$/.test(hex)) {
    throw new Error(`Invalid UUID: ${uuidStr}`);
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function formatUuidBytes(bytes: Uint8Array): string {
  const hex: string[] = [];
  for (let i = 0; i < 16; i++) {
    hex.push(bytes[i].toString(16).padStart(2, '0'));
  }
  return (
    hex.slice(0, 4).join('') +
    '-' +
    hex.slice(4, 6).join('') +
    '-' +
    hex.slice(6, 8).join('') +
    '-' +
    hex.slice(8, 10).join('') +
    '-' +
    hex.slice(10, 16).join('')
  );
}

function sha1Bytes(input: Uint8Array): Uint8Array {
  const msgLen = input.length;
  const totalLen = Math.ceil((msgLen + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(input);
  padded[msgLen] = 0x80;

  const bitLenHi = Math.floor((msgLen * 8) / 0x100000000);
  const bitLenLo = (msgLen * 8) >>> 0;
  const lenView = new DataView(padded.buffer);
  lenView.setUint32(totalLen - 8, bitLenHi, false);
  lenView.setUint32(totalLen - 4, bitLenLo, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);
  const rotl = (n: number, b: number): number => ((n << b) | (n >>> (32 - b))) >>> 0;

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = lenView.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const digest = new Uint8Array(20);
  const dView = new DataView(digest.buffer);
  dView.setUint32(0, h0, false);
  dView.setUint32(4, h1, false);
  dView.setUint32(8, h2, false);
  dView.setUint32(12, h3, false);
  dView.setUint32(16, h4, false);
  return digest;
}

/** Deterministic RFC 4122 UUIDv5 (SHA-1) matching Python `uuid.uuid5`. */
export function uuidv5(namespaceUuid: string, name: string): string {
  const nsBytes = parseUuidBytes(namespaceUuid);
  const nameBytes = new TextEncoder().encode(name);
  const combined = new Uint8Array(nsBytes.length + nameBytes.length);
  combined.set(nsBytes, 0);
  combined.set(nameBytes, nsBytes.length);

  const hash = sha1Bytes(combined).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return formatUuidBytes(hash);
}

function bfsEgenskapSection(anvandningsform: string | null): number {
  const form = (anvandningsform ?? '').trim().toLowerCase();
  if (form === 'allmän plats') return 3;
  if (form === 'vattenområde') return 5;
  return 4;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const FORM_ORDER: Readonly<Record<string, number>> = {
  'Allmän plats': 0,
  Kvartersmark: 1,
  Vattenområde: 2,
};

export interface SyncPlanbestammelserInput {
  anvandningsomrade: readonly EngineFeature[];
  egenskapsomrade: readonly EngineFeature[];
  egenskapslinje: readonly EngineFeature[];
  egenskapspunkt: readonly EngineFeature[];
  administrativ_bestammelse: readonly EngineFeature[];
}

interface PendingRow {
  bestammelse_uuid: string;
  katalog_uuid: string;
  bestammelsekod: string;
  beteckning: string;
  formulering: string;
  anvandningsform: string | null;
  bestammelsetyp: string;
  bfs_sektion: number;
  kategori: string;
  kalla_text: string;
}

function propStr(p: FeatureProperties, key: string): string {
  const val = p[key];
  return val === null || val === undefined ? '' : String(val);
}

function propOptStr(p: FeatureProperties, key: string): string | null {
  const val = p[key];
  if (val === null || val === undefined) return null;
  const s = String(val);
  return s === '' ? null : s;
}

export function syncPlanbestammelserTable(
  layers: SyncPlanbestammelserInput,
  catalog: BoverketCatalog,
): PlanbestammelseRow[] {
  const seen = new Map<string, PendingRow>();

  const register = (args: {
    beteckning: string;
    katalogUuid: string;
    formulering: string;
    bfsSektion: number;
    bestammelsekod?: string;
    anvandningsform?: string | null;
    bestammelsetyp?: string;
    kategori?: string;
  }): void => {
    const sig0 = args.beteckning.trim();
    const sig1 = (args.katalogUuid || '').trim();
    const sig2 = args.formulering.trim();
    if (!sig0 && !sig1 && !sig2) return;
    const key = `${sig0}\0${sig1}\0${sig2}`;
    if (seen.has(key)) return;

    const entry = sig1 ? catalog.getByUuid(sig1) : null;
    const resolvedKod = args.bestammelsekod || (entry?.bestammelsekod ?? '');
    const resolvedForm = args.anvandningsform ?? (entry?.anvandningsform ?? null);
    const resolvedTyp = args.bestammelsetyp || (entry?.bestammelsetyp ?? '');
    const resolvedKat = args.kategori || (entry?.kategori ?? '');

    seen.set(key, {
      bestammelse_uuid: uuidv5(NAMESPACE_URL, `${sig0}|${sig1}|${sig2}`),
      katalog_uuid: sig1,
      bestammelsekod: resolvedKod,
      beteckning: sig0,
      formulering: sig2,
      anvandningsform: resolvedForm,
      bestammelsetyp: resolvedTyp,
      bfs_sektion: args.bfsSektion,
      kategori: resolvedKat,
      kalla_text: CATALOG_ATTRIBUTION,
    });
  };

  // Section 2: anvandningsomrade
  for (const feat of layers.anvandningsomrade) {
    const p = feat.properties;
    const bet = (
      propStr(p, 'kombinerad_beteckning') || propStr(p, 'primar_beteckning')
    ).trim();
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
        anvandningsform:
          secEntry?.anvandningsform ?? propOptStr(p, 'anvandningsform'),
        bestammelsetyp: 'Användningsbestämmelse',
      });
    }
  }

  // Sections 3, 4, 5: egenskapsomrade, egenskapslinje, egenskapspunkt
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
      });
    }
  }

  // Section 6: administrativ_bestammelse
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

  const ordered = Array.from(seen.values()).sort((a, b) => {
    if (a.bfs_sektion !== b.bfs_sektion) return a.bfs_sektion - b.bfs_sektion;
    const fa = FORM_ORDER[a.anvandningsform ?? ''] ?? 9;
    const fb = FORM_ORDER[b.anvandningsform ?? ''] ?? 9;
    if (fa !== fb) return fa - fb;
    const cKat = cmpStr(a.kategori, b.kategori);
    if (cKat !== 0) return cKat;
    const cBet = cmpStr(a.beteckning, b.beteckning);
    if (cBet !== 0) return cBet;
    return cmpStr(a.formulering, b.formulering);
  });

  return ordered.map((row, idx) => ({
    ...row,
    sorteringsordning: idx + 1,
  }));
}

export function applySyncedPlanbestammelser(
  layers: PlanLayersMap,
  catalog: BoverketCatalog,
): PlanbestammelseRow[] {
  const rows = syncPlanbestammelserTable(layers, catalog);
  layers.planbestammelser = rows.map((row, idx) => ({
    fid: idx + 1,
    geometry: null,
    properties: { ...row },
  }));
  return rows;
}
