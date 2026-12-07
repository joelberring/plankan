/**
 * NGP v4.1 Detaljplan GeoJSON exporter (`application/vnd.lm.detaljplan.v4+json`).
 *
 * Pure TypeScript port of `plankarta_core/export_ngp.py`:
 * - Zero DOM imports, zero `any`.
 * - Strictly excludes `illustration_yta`, `illustration_linje`, `illustration_punkt`,
 *   `byggratt_3d`, and any `gk_*` grundkarta features.
 */

import { BoverketCatalog, CATALOG_ATTRIBUTION } from './catalog';
import { extractPlanMetadata } from './schema';
import { parseEpsgCode, transformCoord } from './sweref';
import type {
  Coord2D,
  Coord3D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  PlanLayersMap,
  PlanMetadata,
  PropertyScalar,
} from './types';

export const NGP_MEDIA_TYPE = 'application/vnd.lm.detaljplan.v4+json';

const PROVISION_LAYER_TYPES: ReadonlyArray<readonly [keyof PlanLayersMap, string]> = [
  ['anvandningsomrade', 'Anvandningsomrade'],
  ['egenskapsomrade', 'Egenskapsomrade'],
  ['egenskapslinje', 'Egenskapslinje'],
  ['egenskapspunkt', 'Egenskapspunkt'],
  ['administrativ_bestammelse', 'AdministrativBestammelse'],
];

export interface NgpExportOptions {
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  readonly catalog?: BoverketCatalog;
}

export interface NgpCatalogReference {
  readonly katalog_uuid: string;
  readonly bestammelsekod: string;
  readonly katalog_release: string;
}

export interface NgpPlanMetadataBlock {
  readonly plan_uuid: string | null;
  readonly kommunkod: string | null;
  readonly kommunnamn: string | null;
  readonly plannamn: string | null;
  readonly diarienummer: string | null;
  readonly aktbeteckning: string | null;
  readonly lagrum: string;
  readonly status: string | null;
  readonly skede: string | null;
  readonly datum_paborjad: string | null;
  readonly datum_beslut: string | null;
  readonly datum_laga_kraft: string | null;
  readonly genomforandetid_ar: number | null;
  readonly huvudmannaskap: string | null;
  readonly crs_plan: string;
  readonly crs_hojd: string;
  readonly grundkarta_datum: string | null;
  readonly upprattad_av: string | null;
  readonly katalog_release: string;
  readonly kalla: string;
}

export type NgpPropertyValue =
  | PropertyScalar
  | NgpCatalogReference
  | Record<string, unknown>
  | readonly unknown[];

export interface NgpGeoJsonFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry: EngineGeometry | null;
  readonly properties: Record<string, NgpPropertyValue>;
}

export interface NgpFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly name: string;
  readonly mediaType: typeof NGP_MEDIA_TYPE;
  readonly crs: {
    readonly type: 'name';
    readonly properties: { readonly name: string };
  };
  readonly planmetadata: NgpPlanMetadataBlock;
  readonly features: NgpGeoJsonFeature[];
}

function asOptionalStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function asOptionalNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalJson(raw: unknown): NgpPropertyValue | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      parsed === null ||
      typeof parsed === 'string' ||
      typeof parsed === 'number' ||
      typeof parsed === 'boolean'
    ) {
      return parsed;
    }
    if (Array.isArray(parsed)) {
      return parsed as readonly unknown[];
    }
    if (typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return text;
  } catch {
    return text;
  }
}

function reprojectCoord2(pt: Coord2D, srcCrs: string, dstCrs: string): Coord2D {
  const [nx, ny] = transformCoord(pt[0], pt[1], srcCrs, dstCrs);
  return [nx, ny];
}

function reprojectCoord2Or3(
  pt: Coord2D | Coord3D,
  srcCrs: string,
  dstCrs: string,
): Coord2D | Coord3D {
  const [nx, ny] = transformCoord(pt[0], pt[1], srcCrs, dstCrs);
  return pt.length === 3 ? [nx, ny, pt[2]] : [nx, ny];
}

function reprojectGeometry(
  geom: EngineGeometry | null | undefined,
  srcCrs: string,
  dstCrs: string,
): EngineGeometry | null {
  if (!geom) return null;
  if (srcCrs.toUpperCase() === dstCrs.toUpperCase()) return geom;

  switch (geom.type) {
    case 'Point':
      return { type: 'Point', coordinates: reprojectCoord2Or3(geom.coordinates, srcCrs, dstCrs) };
    case 'MultiPoint':
      return {
        type: 'MultiPoint',
        coordinates: geom.coordinates.map((c) => reprojectCoord2Or3(c, srcCrs, dstCrs)),
      };
    case 'LineString':
      return {
        type: 'LineString',
        coordinates: geom.coordinates.map((c) => reprojectCoord2Or3(c, srcCrs, dstCrs)),
      };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) =>
          line.map((c) => reprojectCoord2(c, srcCrs, dstCrs)),
        ),
      };
    case 'Polygon': {
      const hasZ = (geom.coordinates[0]?.[0]?.length ?? 2) === 3;
      if (hasZ) {
        return {
          type: 'Polygon',
          coordinates: geom.coordinates.map((ring) =>
            ring.map((c): Coord3D => {
              const [nx, ny] = transformCoord(c[0], c[1], srcCrs, dstCrs);
              return [nx, ny, c[2] ?? 0];
            }),
          ),
        };
      }
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) =>
          ring.map((c) => reprojectCoord2([c[0], c[1]], srcCrs, dstCrs)),
        ),
      };
    }
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((c) => reprojectCoord2(c, srcCrs, dstCrs))),
        ),
      };
    case 'MultiPolygonZ':
      return {
        type: 'MultiPolygonZ',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) =>
            ring.map((c): Coord3D => {
              const [nx, ny] = transformCoord(c[0], c[1], srcCrs, dstCrs);
              return [nx, ny, c[2]];
            }),
          ),
        ),
      };
    case 'GeometryCollection':
      return {
        type: 'GeometryCollection',
        geometries: geom.geometries
          .map((g) => reprojectGeometry(g, srcCrs, dstCrs))
          .filter((g): g is EngineGeometry => g !== null),
      };
  }
}

export function exportDetaljplanNgpV4(
  layers: Partial<PlanLayersMap>,
  metadata: PlanMetadata | null | undefined,
  options: NgpExportOptions = {},
): NgpFeatureCollection {
  const cat = options.catalog ?? BoverketCatalog.load();
  const planomradeFeats = layers.planomrade ?? [];
  const extracted = metadata ?? extractPlanMetadata(planomradeFeats);

  const rawSrc =
    options.sourceCrs ??
    extracted?.crs_plan ??
    asOptionalStr(planomradeFeats[0]?.properties?.crs_plan) ??
    'EPSG:3011';
  const srcCrs = rawSrc.trim().toUpperCase();
  const outCrs = (options.targetCrs?.trim() || srcCrs).toUpperCase();
  const epsgCode = parseEpsgCode(outCrs);

  const katalogRelease = asOptionalStr(extracted?.katalog_release) ?? '7 (20251201)';
  const plannamn = asOptionalStr(extracted?.plannamn) ?? 'detaljplan';

  const planmetadata: NgpPlanMetadataBlock = {
    plan_uuid: asOptionalStr(extracted?.plan_uuid),
    kommunkod: asOptionalStr(extracted?.kommunkod),
    kommunnamn: asOptionalStr(extracted?.kommunnamn),
    plannamn: asOptionalStr(extracted?.plannamn),
    diarienummer: asOptionalStr(extracted?.diarienummer),
    aktbeteckning: asOptionalStr(extracted?.aktbeteckning),
    lagrum: asOptionalStr(extracted?.lagrum) ?? 'PBL (2010:900)',
    status: asOptionalStr(extracted?.status),
    skede: asOptionalStr(extracted?.skede),
    datum_paborjad: asOptionalStr(extracted?.datum_paborjad),
    datum_beslut: asOptionalStr(extracted?.datum_beslut),
    datum_laga_kraft: asOptionalStr(extracted?.datum_laga_kraft),
    genomforandetid_ar: asOptionalNum(extracted?.genomforandetid_ar),
    huvudmannaskap: asOptionalStr(extracted?.huvudmannaskap),
    crs_plan: outCrs,
    crs_hojd: asOptionalStr(extracted?.crs_hojd) ?? 'RH 2000',
    grundkarta_datum: asOptionalStr(extracted?.grundkarta_datum),
    upprattad_av: asOptionalStr(extracted?.upprattad_av),
    katalog_release: katalogRelease,
    kalla: CATALOG_ATTRIBUTION,
  };

  const features: NgpGeoJsonFeature[] = [];

  // 1. Planomrade features (plan-level metadata only; no katalog_uuid / anvandningsform)
  planomradeFeats.forEach((feat: EngineFeature, idx: number) => {
    const p: FeatureProperties = feat.properties ?? {};
    const planProps: Record<string, NgpPropertyValue> = {
      objekt_typ: 'Planomrade',
      plan_uuid: asOptionalStr(p.plan_uuid) ?? planmetadata.plan_uuid,
      kommunkod: asOptionalStr(p.kommunkod) ?? planmetadata.kommunkod,
      kommunnamn: asOptionalStr(p.kommunnamn) ?? planmetadata.kommunnamn,
      plannamn: asOptionalStr(p.plannamn) ?? planmetadata.plannamn,
      diarienummer: asOptionalStr(p.diarienummer) ?? planmetadata.diarienummer,
      aktbeteckning: asOptionalStr(p.aktbeteckning) ?? planmetadata.aktbeteckning,
      lagrum: asOptionalStr(p.lagrum) ?? planmetadata.lagrum,
      status: asOptionalStr(p.status) ?? planmetadata.status,
      skede: asOptionalStr(p.skede) ?? planmetadata.skede,
      datum_paborjad: asOptionalStr(p.datum_paborjad) ?? planmetadata.datum_paborjad,
      datum_beslut: asOptionalStr(p.datum_beslut) ?? planmetadata.datum_beslut,
      datum_laga_kraft: asOptionalStr(p.datum_laga_kraft) ?? planmetadata.datum_laga_kraft,
      genomforandetid_ar: asOptionalNum(p.genomforandetid_ar) ?? planmetadata.genomforandetid_ar,
      huvudmannaskap: asOptionalStr(p.huvudmannaskap) ?? planmetadata.huvudmannaskap,
      crs_plan: outCrs,
      crs_hojd: asOptionalStr(p.crs_hojd) ?? planmetadata.crs_hojd,
      grundkarta_datum: asOptionalStr(p.grundkarta_datum) ?? planmetadata.grundkarta_datum,
      upprattad_av: asOptionalStr(p.upprattad_av) ?? planmetadata.upprattad_av,
      katalog_release: asOptionalStr(p.katalog_release) ?? katalogRelease,
    };
    const fid = feat.fid !== null && feat.fid !== undefined ? String(feat.fid) : String(idx + 1);
    features.push({
      type: 'Feature',
      id: asOptionalStr(p.plan_uuid) ?? `planomrade-${fid}`,
      geometry: reprojectGeometry(feat.geometry, srcCrs, outCrs),
      properties: planProps,
    });
  });

  // 2. Legal provision layers (strictly excluding illustration_*, byggratt_3d, gk_*)
  for (const [layerName, objektTyp] of PROVISION_LAYER_TYPES) {
    const layerFeats = layers[layerName] ?? [];
    layerFeats.forEach((feat: EngineFeature, idx: number) => {
      const p: FeatureProperties = feat.properties ?? {};
      const kUuid = asOptionalStr(p.katalog_uuid) ?? '';
      const entry = kUuid ? cat.getByUuid(kUuid) : undefined;
      const bestammelsekod = (
        asOptionalStr(p.bestammelsekod) ??
        entry?.bestammelsekod ??
        ''
      ).trim();
      const anvForm = asOptionalStr(p.anvandningsform) ?? entry?.anvandningsform ?? null;

      const beteckning =
        layerName === 'anvandningsomrade'
          ? (
              asOptionalStr(p.kombinerad_beteckning) ??
              asOptionalStr(p.primar_beteckning) ??
              ''
            ).trim()
          : (asOptionalStr(p.beteckning) ?? '').trim();

      const props: Record<string, NgpPropertyValue> = {
        objekt_typ: objektTyp,
        objekt_uuid: asOptionalStr(p.objekt_uuid),
        anvandningsform: anvForm,
        beteckning,
        formulering: (asOptionalStr(p.formulering) ?? '').trim(),
        planbestammelsekatalogreferens: {
          katalog_uuid: kUuid,
          bestammelsekod,
          katalog_release: katalogRelease,
        },
      };

      if (layerName === 'anvandningsomrade') {
        props.primar_beteckning = asOptionalStr(p.primar_beteckning);
        props.kombinerad_beteckning = asOptionalStr(p.kombinerad_beteckning);
        props.farg_namn = asOptionalStr(p.farg_namn);
        const secAnv = asOptionalStr(p.sekundar_anvandning);
        if (secAnv) props.sekundar_anvandning = secAnv;
        const secUuid = asOptionalStr(p.sekundar_katalog_uuid);
        if (secUuid) {
          const secEntry = cat.getByUuid(secUuid);
          props.sekundar_katalogreferens = {
            katalog_uuid: secUuid,
            bestammelsekod: secEntry?.bestammelsekod ?? '',
            katalog_release: katalogRelease,
          };
        }
        const vMin = asOptionalNum(p.vertikal_avgransning_min);
        if (vMin !== null) props.vertikal_avgransning_min = vMin;
        const vMax = asOptionalNum(p.vertikal_avgransning_max);
        if (vMax !== null) props.vertikal_avgransning_max = vMax;
      } else if (layerName === 'egenskapsomrade') {
        props.kategori = asOptionalStr(p.kategori);
        props.symbol_typ = asOptionalStr(p.symbol_typ);
        props.sekundar_grans = Boolean(p.sekundar_grans);
        const param = parseOptionalJson(p.parameter_json);
        if (param !== null) props.parametrar = param;
      } else if (layerName === 'egenskapslinje') {
        props.kategori = asOptionalStr(p.kategori);
        props.symbol_typ = asOptionalStr(p.symbol_typ);
        const param = parseOptionalJson(p.parameter_json);
        if (param !== null) props.parametrar = param;
      } else if (layerName === 'egenskapspunkt') {
        props.kategori = asOptionalStr(p.kategori);
        props.symbol_typ = asOptionalStr(p.symbol_typ);
        const numVal = asOptionalNum(p.varde_numeriskt);
        if (numVal !== null) props.varde_numeriskt = numVal;
        const param = parseOptionalJson(p.parameter_json);
        if (param !== null) props.parametrar = param;
      } else if (layerName === 'administrativ_bestammelse') {
        props.kategori = asOptionalStr(p.kategori);
        props.galler_hela_planomradet = Boolean(p.galler_hela_planomradet);
        const param = parseOptionalJson(p.parameter_json);
        if (param !== null) props.parametrar = param;
      }

      const fid = feat.fid !== null && feat.fid !== undefined ? String(feat.fid) : String(idx + 1);
      features.push({
        type: 'Feature',
        id: asOptionalStr(p.objekt_uuid) ?? `${layerName}-${fid}`,
        geometry: reprojectGeometry(feat.geometry, srcCrs, outCrs),
        properties: props,
      });
    });
  }

  return {
    type: 'FeatureCollection',
    name: plannamn,
    mediaType: NGP_MEDIA_TYPE,
    crs: {
      type: 'name',
      properties: { name: `urn:ogc:def:crs:EPSG::${epsgCode}` },
    },
    planmetadata,
    features,
  };
}

export interface DeliveryManifestFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface DeliveryManifest {
  readonly format: 'planverktyget.leveransmanifest.v1';
  readonly mediaType: typeof NGP_MEDIA_TYPE;
  readonly createdAt: string;
  readonly kalla: string;
  readonly plan: {
    readonly plan_uuid: string | null;
    readonly plannamn: string | null;
    readonly kommunkod: string | null;
    readonly kommunnamn: string | null;
    readonly diarienummer: string | null;
    readonly crs_plan: string;
  };
  readonly validation: {
    readonly isValid: boolean;
    readonly errorCount: number;
    readonly warningCount: number;
  };
  readonly files: DeliveryManifestFile[];
}

export function buildDeliveryManifest(
  metadata: PlanMetadata | null | undefined,
  crsPlan: string,
  validation: { isValid: boolean; errorCount: number; warningCount: number },
  files: readonly DeliveryManifestFile[],
): DeliveryManifest {
  return {
    format: 'planverktyget.leveransmanifest.v1',
    mediaType: NGP_MEDIA_TYPE,
    createdAt: new Date().toISOString(),
    kalla: CATALOG_ATTRIBUTION,
    plan: {
      plan_uuid: metadata?.plan_uuid ?? null,
      plannamn: metadata?.plannamn ?? null,
      kommunkod: metadata?.kommunkod ?? null,
      kommunnamn: metadata?.kommunnamn ?? null,
      diarienummer: metadata?.diarienummer ?? null,
      crs_plan: crsPlan,
    },
    validation,
    files: [...files],
  };
}
