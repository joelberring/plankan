/**
 * NGP v4.1 Detaljplan GeoJSON importer (`application/vnd.lm.detaljplan.v4+json`).
 *
 * Parses `detaljplan_ngp_v4.geojson` (and compatible NGP v4.1 GeoJSON payloads),
 * reprojects coordinates via `sweref.ts` (`proj4` / Gauss–Krüger, always_xy),
 * restores catalog UUIDs from `BoverketCatalog`, syncs 1-to-1 `planbestammelser`,
 * and builds a complete `GpkgDocument` ready for Step 1 `Underlag` and `validateDetaljplan`.
 */

import { BoverketCatalog, type ProvisionEntry } from '../engine/catalog';
import {
  applySyncedPlanbestammelser,
  extractPlanMetadata,
  LAYER_SPECS,
  NAMESPACE_URL,
  resolveCrsInfo,
  uuidv5,
} from '../engine/schema';
import { isSweref99Epsg, parseEpsgCode, transformCoord } from '../engine/sweref';
import type {
  Coord2D,
  Coord3D,
  DetaljplanLayerName,
  EngineGeometry,
  FeatureProperties,
  PlanLayersMap,
  PlanMetadata,
} from '../engine/types';
import { syncEngineLayersToGpkgDoc, type GpkgDocument } from './gpkg';

export interface NgpImportOptions {
  readonly targetCrs?: string;
  readonly catalog?: BoverketCatalog;
}

export interface NgpImportResult {
  readonly doc: GpkgDocument;
  readonly layers: PlanLayersMap;
  readonly metadata: PlanMetadata | null;
  readonly sourceCrs: string;
  readonly targetCrs: string;
  readonly warnings: string[];
  readonly importedCount: number;
  readonly unknownProvisionCodes: string[];
}

type LegalSpatialLayerName =
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'administrativ_bestammelse';

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function optStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function optNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function optIntBool(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  const n = Number(val);
  if (Number.isFinite(n)) return n !== 0 ? 1 : 0;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === 'ja' || s === '1') return 1;
  if (s === 'false' || s === 'nej' || s === '0') return 0;
  return fallback;
}

function normalizeCrsIdentifier(raw: string): string {
  const s = raw.trim();
  const upper = s.toUpperCase();
  if (upper === 'CRS84' || upper === 'OGC:CRS84' || upper.endsWith(':CRS84')) {
    return 'EPSG:4326';
  }
  const epsgMatch = /EPSG[:/]+(?:\d+[:/]+)?(\d{4,6})$/i.exec(s);
  if (epsgMatch) {
    return `EPSG:${epsgMatch[1]}`;
  }
  if (upper.startsWith('EPSG:')) {
    return upper;
  }
  return upper;
}

function firstCoordinateOfGeometry(rawGeom: unknown): [number, number] | null {
  if (!isRecord(rawGeom)) return null;
  const coords = rawGeom.coordinates;
  const visit = (node: unknown): [number, number] | null => {
    if (!Array.isArray(node) || node.length === 0) return null;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      return [node[0], node[1]];
    }
    for (const child of node) {
      const hit = visit(child);
      if (hit) return hit;
    }
    return null;
  };
  if (Array.isArray(coords)) {
    return visit(coords);
  }
  if (Array.isArray(rawGeom.geometries)) {
    for (const sub of rawGeom.geometries) {
      const hit = firstCoordinateOfGeometry(sub);
      if (hit) return hit;
    }
  }
  return null;
}

function looksLikeWgs84(features: readonly unknown[]): boolean {
  for (const feat of features) {
    if (!isRecord(feat)) continue;
    const pt = firstCoordinateOfGeometry(feat.geometry);
    if (!pt) continue;
    return Math.abs(pt[0]) <= 180 && Math.abs(pt[1]) <= 90;
  }
  return false;
}

function detectSourceCrs(
  collection: Record<string, unknown>,
  rawFeatures: readonly unknown[],
  planMeta: Record<string, unknown> | null,
): string {
  if (isRecord(collection.crs) && isRecord(collection.crs.properties)) {
    const crsName = optStr(collection.crs.properties.name);
    if (crsName) {
      return normalizeCrsIdentifier(crsName);
    }
  }
  if (looksLikeWgs84(rawFeatures)) {
    return 'EPSG:4326';
  }
  const metaCrs = planMeta ? optStr(planMeta.crs_plan) : null;
  if (metaCrs) {
    return normalizeCrsIdentifier(metaCrs);
  }
  return 'EPSG:4326';
}

function resolveTargetCrs(requestedTargetCrs: string | undefined, sourceCrs: string): string {
  const candidate = requestedTargetCrs ? normalizeCrsIdentifier(requestedTargetCrs) : '';
  if (candidate) {
    resolveCrsInfo(candidate);
    return candidate;
  }
  try {
    const srcEpsg = parseEpsgCode(sourceCrs);
    if (isSweref99Epsg(srcEpsg)) {
      return sourceCrs;
    }
  } catch {
    // Fall through to default SWEREF 99 18 00
  }
  return 'EPSG:3011';
}

function toCoord2D(raw: unknown): Coord2D | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

function toCoord2Or3(raw: unknown): Coord2D | Coord3D | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (raw.length >= 3) {
    const z = Number(raw[2]);
    if (Number.isFinite(z)) return [x, y, z];
  }
  return [x, y];
}

function parseRing2D(raw: unknown): Coord2D[] | null {
  if (!Array.isArray(raw)) return null;
  const pts: Coord2D[] = [];
  for (const item of raw) {
    const c = toCoord2D(item);
    if (c) pts.push(c);
  }
  if (pts.length < 3) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    pts.push([first[0], first[1]]);
  }
  return pts.length >= 4 ? pts : null;
}

function parseRawGeometry(raw: unknown): EngineGeometry | null {
  if (!isRecord(raw)) return null;
  const gType = optStr(raw.type);
  if (!gType) return null;

  switch (gType) {
    case 'Point': {
      const c = toCoord2Or3(raw.coordinates);
      return c ? { type: 'Point', coordinates: c } : null;
    }
    case 'MultiPoint': {
      if (!Array.isArray(raw.coordinates)) return null;
      const pts = raw.coordinates
        .map(toCoord2Or3)
        .filter((c): c is Coord2D | Coord3D => c !== null);
      return pts.length > 0 ? { type: 'MultiPoint', coordinates: pts } : null;
    }
    case 'LineString': {
      if (!Array.isArray(raw.coordinates)) return null;
      const pts = raw.coordinates
        .map(toCoord2Or3)
        .filter((c): c is Coord2D | Coord3D => c !== null);
      return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
    }
    case 'MultiLineString': {
      if (!Array.isArray(raw.coordinates)) return null;
      const lines: Coord2D[][] = [];
      for (const rawLine of raw.coordinates) {
        if (!Array.isArray(rawLine)) continue;
        const pts = rawLine.map(toCoord2D).filter((c): c is Coord2D => c !== null);
        if (pts.length >= 2) lines.push(pts);
      }
      return lines.length > 0 ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    case 'Polygon': {
      if (!Array.isArray(raw.coordinates)) return null;
      const rings = raw.coordinates
        .map(parseRing2D)
        .filter((r): r is Coord2D[] => r !== null);
      return rings.length > 0 ? { type: 'Polygon', coordinates: rings } : null;
    }
    case 'MultiPolygon': {
      if (!Array.isArray(raw.coordinates)) return null;
      const polys: Coord2D[][][] = [];
      for (const rawPoly of raw.coordinates) {
        if (!Array.isArray(rawPoly)) continue;
        const rings = rawPoly
          .map(parseRing2D)
          .filter((r): r is Coord2D[] => r !== null);
        if (rings.length > 0) polys.push(rings);
      }
      return polys.length > 0 ? { type: 'MultiPolygon', coordinates: polys } : null;
    }
    case 'GeometryCollection': {
      if (!Array.isArray(raw.geometries)) return null;
      const geoms = raw.geometries
        .map(parseRawGeometry)
        .filter((g): g is EngineGeometry => g !== null);
      return { type: 'GeometryCollection', geometries: geoms };
    }
    default:
      return null;
  }
}

function reprojectGeometry(
  geom: EngineGeometry | null,
  srcCrs: string,
  dstCrs: string,
): EngineGeometry | null {
  if (!geom) return null;
  if (srcCrs.toUpperCase() === dstCrs.toUpperCase()) return geom;

  const map2 = (pt: readonly [number, number]): Coord2D => {
    const [nx, ny] = transformCoord(pt[0], pt[1], srcCrs, dstCrs);
    return [nx, ny];
  };
  const map2Or3 = (pt: Coord2D | Coord3D): Coord2D | Coord3D => {
    const [nx, ny] = transformCoord(pt[0], pt[1], srcCrs, dstCrs);
    return pt.length === 3 ? [nx, ny, pt[2]] : [nx, ny];
  };

  switch (geom.type) {
    case 'Point':
      return { type: 'Point', coordinates: map2Or3(geom.coordinates) };
    case 'MultiPoint':
      return { type: 'MultiPoint', coordinates: geom.coordinates.map(map2Or3) };
    case 'LineString':
      return { type: 'LineString', coordinates: geom.coordinates.map(map2Or3) };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) => line.map(map2)),
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) => ring.map((c) => map2([c[0], c[1]]))),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) => poly.map((ring) => ring.map(map2))),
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

function coerceEngineGeometry(
  geom: EngineGeometry | null,
  targetLayer: LegalSpatialLayerName,
): EngineGeometry | null {
  if (!geom) return null;
  if (
    targetLayer === 'planomrade' ||
    targetLayer === 'anvandningsomrade' ||
    targetLayer === 'egenskapsomrade' ||
    targetLayer === 'administrativ_bestammelse'
  ) {
    if (geom.type === 'MultiPolygon') return geom;
    if (geom.type === 'Polygon') {
      return {
        type: 'MultiPolygon',
        coordinates: [geom.coordinates.map((r) => r.map((c): Coord2D => [c[0], c[1]]))],
      };
    }
    if (geom.type === 'GeometryCollection') {
      const polys: Coord2D[][][] = [];
      for (const sub of geom.geometries) {
        const coerced = coerceEngineGeometry(sub, targetLayer);
        if (coerced?.type === 'MultiPolygon') {
          polys.push(...coerced.coordinates.map((p) => p.map((r) => [...r])));
        }
      }
      return polys.length > 0 ? { type: 'MultiPolygon', coordinates: polys } : null;
    }
    return null;
  }

  if (targetLayer === 'egenskapslinje') {
    if (geom.type === 'MultiLineString') return geom;
    if (geom.type === 'LineString') {
      return {
        type: 'MultiLineString',
        coordinates: [geom.coordinates.map((c): Coord2D => [c[0], c[1]])],
      };
    }
    if (geom.type === 'GeometryCollection') {
      const lines: Coord2D[][] = [];
      for (const sub of geom.geometries) {
        const coerced = coerceEngineGeometry(sub, targetLayer);
        if (coerced?.type === 'MultiLineString') {
          lines.push(...coerced.coordinates.map((l) => [...l]));
        }
      }
      return lines.length > 0 ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    return null;
  }

  if (targetLayer === 'egenskapspunkt') {
    if (geom.type === 'Point') return geom;
    if (geom.type === 'MultiPoint' && geom.coordinates.length > 0) {
      return { type: 'Point', coordinates: geom.coordinates[0] };
    }
    if (geom.type === 'GeometryCollection') {
      for (const sub of geom.geometries) {
        const coerced = coerceEngineGeometry(sub, targetLayer);
        if (coerced?.type === 'Point') return coerced;
      }
    }
    return null;
  }

  return geom;
}

function classifyFeatureLayer(
  props: Record<string, unknown>,
  geom: EngineGeometry | null,
): LegalSpatialLayerName | 'ignore' | null {
  const rawType =
    optStr(props.objekt_typ) ??
    optStr(props.featureType) ??
    optStr(props.objekttyp) ??
    optStr(props.layer) ??
    '';
  const norm = rawType.replace(/[^a-zåäö0-9]/gi, '').toLowerCase();

  if (norm.includes('illustration') || norm.includes('byggratt') || norm.startsWith('gk')) {
    return 'ignore';
  }
  if (norm === 'planomrade' || norm === 'planområde') return 'planomrade';
  if (
    norm === 'anvandningsomrade' ||
    norm === 'användningsområde' ||
    norm === 'anvandningsbestammelse' ||
    norm === 'användningsbestämmelse'
  ) {
    return 'anvandningsomrade';
  }
  if (norm === 'egenskapsomrade' || norm === 'egenskapsområde') return 'egenskapsomrade';
  if (norm === 'egenskapslinje') return 'egenskapslinje';
  if (norm === 'egenskapspunkt') return 'egenskapspunkt';
  if (norm === 'administrativbestammelse' || norm === 'administrativ') {
    return 'administrativ_bestammelse';
  }
  if (norm === 'egenskapsbestammelse') {
    if (geom?.type === 'Point' || geom?.type === 'MultiPoint') return 'egenskapspunkt';
    if (geom?.type === 'LineString' || geom?.type === 'MultiLineString') return 'egenskapslinje';
    return 'egenskapsomrade';
  }

  // Fallback by nested NGP v4 property objects
  if (isRecord(props.anvandningsbestammelse)) return 'anvandningsomrade';
  if (isRecord(props.administrativBestammelse)) return 'administrativ_bestammelse';
  if (isRecord(props.egenskapsbestammelse)) {
    if (geom?.type === 'Point' || geom?.type === 'MultiPoint') return 'egenskapspunkt';
    if (geom?.type === 'LineString' || geom?.type === 'MultiLineString') return 'egenskapslinje';
    return 'egenskapsomrade';
  }
  if (!norm && optStr(props.plan_uuid) && optStr(props.plannamn)) {
    return 'planomrade';
  }
  return null;
}

function mergeNestedProps(rawProps: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...rawProps };
  for (const nestedKey of [
    'anvandningsbestammelse',
    'egenskapsbestammelse',
    'administrativBestammelse',
    'administrativ_bestammelse',
  ]) {
    const nested = rawProps[nestedKey];
    if (isRecord(nested)) {
      for (const [k, v] of Object.entries(nested)) {
        if (merged[k] === undefined || merged[k] === null) {
          merged[k] = v;
        }
      }
    }
  }
  return merged;
}

function resolveCatalogRef(
  props: Record<string, unknown>,
  catalog: BoverketCatalog,
  preferredType?: string,
): {
  katalogUuid: string;
  bestammelsekod: string;
  entry: ProvisionEntry | null;
  unknownIdentifier: string | null;
  inactiveWarning: string | null;
} {
  const ref = isRecord(props.planbestammelsekatalogreferens)
    ? props.planbestammelsekatalogreferens
    : isRecord(props.katalogreferens)
      ? props.katalogreferens
      : null;

  let kUuid =
    optStr(props.katalog_uuid) ??
    (ref ? optStr(ref.katalog_uuid) ?? optStr(ref.uuid) : null) ??
    '';
  let bestKod =
    optStr(props.bestammelsekod) ??
    (ref ? optStr(ref.bestammelsekod) ?? optStr(ref.kod) : null) ??
    '';

  let entry = kUuid ? catalog.getByUuid(kUuid) : null;
  let inactiveWarning: string | null = null;

  if (!entry && kUuid && catalog.isInactiveUuid(kUuid)) {
    const inactive = catalog.getInactiveInfo(kUuid);
    inactiveWarning = `Bestämmelse '${kUuid}' (${inactive?.bestammelsekod ?? inactive?.beteckning ?? ''}) är inaktiv i Boverkets katalog Release 7.`;
    if (!bestKod && inactive?.bestammelsekod) {
      bestKod = inactive.bestammelsekod;
    }
  }

  if (!entry && bestKod) {
    const byCode = catalog.getByCode(bestKod);
    if (byCode) {
      entry = byCode;
      kUuid = byCode.uuid;
    }
  }

  if (!entry && !kUuid && !bestKod) {
    const bet = optStr(props.primar_beteckning) ?? optStr(props.beteckning);
    if (bet) {
      const candidates = catalog.search({
        query: bet,
        bestammelsetyp: preferredType ?? null,
      });
      const exact = candidates.find(
        (c) => c.beteckning.trim().toLowerCase() === bet.toLowerCase(),
      );
      if (exact) {
        entry = exact;
        kUuid = exact.uuid;
        bestKod = exact.bestammelsekod;
      }
    }
  }

  const resolvedKod = bestKod || (entry?.bestammelsekod ?? '');
  const unknownIdentifier =
    !entry && (kUuid || bestKod || optStr(props.beteckning))
      ? resolvedKod || kUuid || optStr(props.beteckning) || 'okänd'
      : null;

  return {
    katalogUuid: kUuid,
    bestammelsekod: resolvedKod,
    entry,
    unknownIdentifier,
    inactiveWarning,
  };
}

function serializeParameterJson(props: Record<string, unknown>): string | null {
  const rawStr = optStr(props.parameter_json);
  if (rawStr !== null) return rawStr;
  const param = props.parametrar;
  if (param === undefined || param === null) return null;
  if (typeof param === 'string') return param.trim() || null;
  return JSON.stringify(param);
}

function buildPlanomradeProperties(
  props: Record<string, unknown>,
  planMeta: Record<string, unknown> | null,
  targetCrs: string,
  index: number,
  warnings: string[],
): FeatureProperties {
  const pickStr = (key: string, fallback: string | null = null): string | null =>
    optStr(props[key]) ?? (planMeta ? optStr(planMeta[key]) : null) ?? fallback;

  const plannamn = pickStr('plannamn', 'Importerad detaljplan') ?? 'Importerad detaljplan';
  let planUuid = pickStr('plan_uuid');
  if (!planUuid) {
    planUuid = uuidv5(NAMESPACE_URL, `planomrade|${plannamn}|${index}`);
    warnings.push(`Planområde saknade 'plan_uuid'; genererade deterministiskt UUID (${planUuid}).`);
  }

  const gTid =
    optNum(props.genomforandetid_ar) ??
    (planMeta ? optNum(planMeta.genomforandetid_ar) : null);

  const out: FeatureProperties = {
    plan_uuid: planUuid,
    kommunkod: pickStr('kommunkod'),
    kommunnamn: pickStr('kommunnamn'),
    plannamn,
    diarienummer: pickStr('diarienummer'),
    aktbeteckning: pickStr('aktbeteckning'),
    lagrum: pickStr('lagrum', 'PBL (2010:900)') ?? 'PBL (2010:900)',
    status: pickStr('status'),
    skede: pickStr('skede'),
    datum_paborjad: pickStr('datum_paborjad'),
    datum_beslut: pickStr('datum_beslut'),
    datum_laga_kraft: pickStr('datum_laga_kraft'),
    genomforandetid_ar: gTid !== null ? Math.trunc(gTid) : null,
    huvudmannaskap: pickStr('huvudmannaskap'),
    crs_plan: targetCrs,
    crs_hojd: pickStr('crs_hojd', 'RH 2000') ?? 'RH 2000',
    grundkarta_datum: pickStr('grundkarta_datum'),
    upprattad_av: pickStr('upprattad_av'),
    katalog_release: pickStr('katalog_release', '7 (20251201)') ?? '7 (20251201)',
    stadsdel: pickStr('stadsdel'),
    planchef: pickStr('planchef'),
    planhandlaggare: pickStr('planhandlaggare'),
    kartingenjor: pickStr('kartingenjor'),
  };

  for (const field of LAYER_SPECS.planomrade.fields) {
    if (!(field.name in out)) {
      out[field.name] = field.defaultValue;
    }
  }
  return out;
}

function emptyLayersMap(): PlanLayersMap {
  return {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
}

function resolveObjektUuid(
  props: Record<string, unknown>,
  rawId: unknown,
  layerName: DetaljplanLayerName,
  idx: number,
): string {
  const existing = optStr(props.objekt_uuid);
  if (existing) return existing;
  const idStr = optStr(rawId);
  if (idStr && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idStr)) {
    return idStr;
  }
  return uuidv5(NAMESPACE_URL, `${layerName}|${idStr ?? idx}|${optStr(props.beteckning) ?? ''}`);
}

/**
 * Imports a NGP v4.1 Detaljplan GeoJSON (`detaljplan_ngp_v4.geojson`) into a complete `GpkgDocument`,
 * reprojecting geometries to `targetCrs` (SWEREF 99), resolving catalog references, and syncing
 * the 1-to-1 `planbestammelser` table.
 */
export function importDetaljplanNgpV4(
  jsonTextOrObj: string | Record<string, unknown>,
  opts: NgpImportOptions = {},
): NgpImportResult {
  const parsed: unknown =
    typeof jsonTextOrObj === 'string' ? JSON.parse(jsonTextOrObj) : jsonTextOrObj;

  if (!isRecord(parsed) || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
    throw new Error('Ogiltig NGP v4.1 GeoJSON: rotvärdet måste vara en GeoJSON FeatureCollection.');
  }

  const catalog = opts.catalog ?? BoverketCatalog.load();
  const planMeta = isRecord(parsed.planmetadata) ? parsed.planmetadata : null;
  const rawFeatures = parsed.features as readonly unknown[];
  const sourceCrs = detectSourceCrs(parsed, rawFeatures, planMeta);
  const targetCrs = resolveTargetCrs(opts.targetCrs, sourceCrs);

  const warnings: string[] = [];
  const unknownCodesSet = new Set<string>();
  const layers = emptyLayersMap();
  let importedCount = 0;

  for (let i = 0; i < rawFeatures.length; i += 1) {
    const rawFeat = rawFeatures[i];
    if (!isRecord(rawFeat)) continue;

    const rawProps = isRecord(rawFeat.properties) ? mergeNestedProps(rawFeat.properties) : {};
    const parsedGeom = parseRawGeometry(rawFeat.geometry);
    const layerName = classifyFeatureLayer(rawProps, parsedGeom);

    if (layerName === 'ignore') {
      warnings.push(
        `Hoppade över icke-juridiskt objekt (${optStr(rawProps.objekt_typ) ?? optStr(rawFeat.id) ?? i}).`,
      );
      continue;
    }
    if (!layerName) {
      warnings.push(
        `Okänd objekttyp vid feature ${i} (${optStr(rawProps.objekt_typ) ?? optStr(rawFeat.id) ?? 'saknas'}); hoppades över.`,
      );
      continue;
    }

    const reprojected = reprojectGeometry(parsedGeom, sourceCrs, targetCrs);
    const geom = coerceEngineGeometry(reprojected, layerName);

    if (layerName !== 'administrativ_bestammelse' && !geom) {
      warnings.push(`Objekt i '${layerName}' saknar giltig geometri och hoppades över.`);
      continue;
    }

    if (layerName === 'planomrade') {
      const props = buildPlanomradeProperties(
        rawProps,
        planMeta,
        targetCrs,
        layers.planomrade.length,
        warnings,
      );
      layers.planomrade.push({
        fid: layers.planomrade.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
      continue;
    }

    const objUuid = resolveObjektUuid(rawProps, rawFeat.id, layerName, i);
    const preferredType =
      layerName === 'anvandningsomrade'
        ? 'Användningsbestämmelse'
        : layerName === 'administrativ_bestammelse'
          ? 'Administrativ bestämmelse'
          : 'Egenskapsbestämmelse';

    const catRef = resolveCatalogRef(rawProps, catalog, preferredType);
    if (catRef.inactiveWarning) warnings.push(catRef.inactiveWarning);
    if (catRef.unknownIdentifier) {
      unknownCodesSet.add(catRef.unknownIdentifier);
      warnings.push(
        `Okänd bestämmelse '${catRef.unknownIdentifier}' i '${layerName}' (${objUuid}).`,
      );
    }

    const entry = catRef.entry;
    const anvandningsform =
      optStr(rawProps.anvandningsform) ?? entry?.anvandningsform ?? null;
    const formulering =
      optStr(rawProps.formulering) ?? entry?.bestammelseformulering ?? '';

    if (layerName === 'anvandningsomrade') {
      const kombBet = optStr(rawProps.kombinerad_beteckning) ?? optStr(rawProps.beteckning);
      const primBet =
        optStr(rawProps.primar_beteckning) ??
        kombBet ??
        entry?.beteckning ??
        '';
      const resolvedKomb = kombBet ?? primBet;

      const secRefObj = isRecord(rawProps.sekundar_katalogreferens)
        ? rawProps.sekundar_katalogreferens
        : null;
      let secUuid =
        optStr(rawProps.sekundar_katalog_uuid) ??
        (secRefObj ? optStr(secRefObj.katalog_uuid) : null);
      if (!secUuid && secRefObj) {
        const secKod = optStr(secRefObj.bestammelsekod);
        if (secKod) {
          const secEntry = catalog.getByCode(secKod);
          if (secEntry) secUuid = secEntry.uuid;
          else unknownCodesSet.add(secKod);
        }
      }

      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        primar_beteckning: primBet,
        kombinerad_beteckning: resolvedKomb,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        farg_namn: optStr(rawProps.farg_namn) ?? entry?.farg ?? null,
        sekundar_anvandning: optStr(rawProps.sekundar_anvandning),
        sekundar_katalog_uuid: secUuid,
        vertikal_avgransning_min: optNum(rawProps.vertikal_avgransning_min),
        vertikal_avgransning_max: optNum(rawProps.vertikal_avgransning_max),
      };

      layers.anvandningsomrade.push({
        fid: layers.anvandningsomrade.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
      continue;
    }

    const beteckning = optStr(rawProps.beteckning) ?? entry?.beteckning ?? '';
    const kategori = optStr(rawProps.kategori) ?? entry?.kategori ?? '';
    const paramJson = serializeParameterJson(rawProps);

    if (layerName === 'egenskapsomrade') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        symbol_typ: optStr(rawProps.symbol_typ) ?? entry?.symbol ?? null,
        sekundar_grans: optIntBool(rawProps.sekundar_grans, 0),
        parameter_json: paramJson,
      };
      layers.egenskapsomrade.push({
        fid: layers.egenskapsomrade.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    } else if (layerName === 'egenskapslinje') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        symbol_typ: optStr(rawProps.symbol_typ) ?? entry?.symbol ?? null,
        parameter_json: paramJson,
      };
      layers.egenskapslinje.push({
        fid: layers.egenskapslinje.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    } else if (layerName === 'egenskapspunkt') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        symbol_typ: optStr(rawProps.symbol_typ) ?? entry?.symbol ?? null,
        varde_numeriskt: optNum(rawProps.varde_numeriskt),
        parameter_json: paramJson,
      };
      layers.egenskapspunkt.push({
        fid: layers.egenskapspunkt.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    } else if (layerName === 'administrativ_bestammelse') {
      const props: FeatureProperties = {
        objekt_uuid: objUuid,
        anvandningsform,
        kategori,
        beteckning,
        katalog_uuid: catRef.katalogUuid,
        bestammelsekod: catRef.bestammelsekod,
        formulering,
        galler_hela_planomradet: optIntBool(rawProps.galler_hela_planomradet, geom ? 0 : 1),
        parameter_json: paramJson,
      };
      layers.administrativ_bestammelse.push({
        fid: layers.administrativ_bestammelse.length + 1,
        geometry: geom,
        properties: props,
      });
      importedCount += 1;
    }
  }

  // If planmetadata existed without a Planomrade feature, warn clearly
  if (layers.planomrade.length === 0) {
    warnings.push("NGP-filen saknade objekt i 'planomrade'.");
  }

  applySyncedPlanbestammelser(layers, catalog);
  const metadata = extractPlanMetadata(layers.planomrade);
  const doc = syncEngineLayersToGpkgDoc(null, layers, targetCrs);

  return {
    doc,
    layers,
    metadata,
    sourceCrs,
    targetCrs,
    warnings,
    importedCount,
    unknownProvisionCodes: Array.from(unknownCodesSet),
  };
}
