/**
 * Existing building extraction, height resolution, and ground-Z inference
 * for 2D vector ground shadows.
 */

import type { EngineFeature, EngineGeometry, PlanLayersMap } from '../types';
import { sanitizeGeometryPolygons2D } from './polygonOps';
import {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  type ExistingBuildingHeightSource,
  type ExistingBuildingSpec,
  type ShadowOverrides,
} from './types';

function resolveBuildingId(feat: EngineFeature, index: number): string {
  const p = feat.properties;
  const cand = p.objekt_uuid ?? p.uuid ?? p.id ?? feat.fid;
  if (cand !== null && cand !== undefined && String(cand).trim() !== '') {
    return String(cand).trim();
  }
  return `gk_bldg_${index + 1}`;
}

function resolveBuildingLabel(feat: EngineFeature, id: string, index: number): string {
  const p = feat.properties;
  const lbl = p.namn ?? p.beteckning ?? p.fastighet ?? p.typ ?? p.layer;
  if (lbl !== null && lbl !== undefined && String(lbl).trim() !== '') {
    return `${String(lbl).trim()} (#${index + 1})`;
  }
  return `Befintlig byggnad ${index + 1} (${id.slice(0, 8)})`;
}

function parsePositiveScalar(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim().replace(',', '.');
    if (!trimmed) return null;
    const match = trimmed.match(/^([+]?\d+(?:\.\d+)?)\s*(?:m|meter|vaningar|våningar|van|vån|floors?)?$/i);
    if (!match) return null;
    const num = Number(match[1]);
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  return null;
}

function collectZValuesFromCoords(
  coords: readonly (readonly number[])[],
  acc: { minZ: number; maxZ: number; count: number },
): void {
  for (const pt of coords) {
    if (pt && pt.length >= 3 && Number.isFinite(pt[2])) {
      const z = pt[2];
      if (z < acc.minZ) acc.minZ = z;
      if (z > acc.maxZ) acc.maxZ = z;
      acc.count += 1;
    }
  }
}

function traverseGeometryZ(
  geom: EngineGeometry | null | undefined,
  acc: { minZ: number; maxZ: number; count: number },
): void {
  if (!geom) return;
  if (geom.type === 'Point') {
    collectZValuesFromCoords([geom.coordinates], acc);
  } else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
    collectZValuesFromCoords(geom.coordinates, acc);
  } else if (geom.type === 'MultiLineString' || geom.type === 'Polygon') {
    for (const ring of geom.coordinates) {
      collectZValuesFromCoords(ring, acc);
    }
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        collectZValuesFromCoords(ring, acc);
      }
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) {
      traverseGeometryZ(sub, acc);
    }
  }
}

function extractGeometryZSpanM(geom: EngineGeometry | null | undefined): number | null {
  const acc = { minZ: Infinity, maxZ: -Infinity, count: 0 };
  traverseGeometryZ(geom, acc);
  if (acc.count < 2 || !Number.isFinite(acc.minZ) || !Number.isFinite(acc.maxZ)) {
    return null;
  }
  const span = acc.maxZ - acc.minZ;
  return span >= 1.5 ? span : null;
}

const EXPLICIT_HEIGHT_KEYS = [
  'hojd_m',
  'height_m',
  'height',
  'hojd',
  'höjd_m',
  'höjd',
  'byggnadshojd',
  'byggnadshöjd',
  'nockhojd',
  'nockhöjd',
  'nock',
  'takfot',
  'takfots_hojd',
  'takfotshojd',
  'takfotshöjd',
  'max_height_m',
  'extrusion_m',
] as const;

const FLOOR_COUNT_KEYS = [
  'vaningar',
  'antal_vaningar',
  'våningar',
  'antal_våningar',
  'floors',
  'floor_count',
  'num_floors',
  'stories',
] as const;

function lookupPropertyCaseInsensitive(
  props: EngineFeature['properties'],
  keys: readonly string[],
): unknown {
  for (const k of keys) {
    if (props[k] !== undefined && props[k] !== null) return props[k];
  }
  const lowerMap = new Map<string, unknown>();
  for (const [pk, pv] of Object.entries(props)) {
    if (pv !== undefined && pv !== null) {
      const lk = pk.toLowerCase();
      if (!lowerMap.has(lk)) lowerMap.set(lk, pv);
    }
  }
  for (const k of keys) {
    const val = lowerMap.get(k.toLowerCase());
    if (val !== undefined) return val;
  }
  return undefined;
}

function resolveFeatureHeight(
  feat: EngineFeature,
): { readonly heightM: number; readonly source: 'geometry_3d' | 'attribute' | 'floors' } | null {
  // 1. 3D geometry vertex Z span (>= 1.5 m)
  const zSpan = extractGeometryZSpanM(feat.geometry);
  if (zSpan !== null) {
    return { heightM: zSpan, source: 'geometry_3d' };
  }

  // 2. Explicit height attributes
  const p = feat.properties;
  for (const key of EXPLICIT_HEIGHT_KEYS) {
    const raw = lookupPropertyCaseInsensitive(p, [key]);
    const num = parsePositiveScalar(raw);
    if (num !== null) {
      return { heightM: num, source: 'attribute' };
    }
  }

  // 3. Floor count attributes (* 3.0 m)
  for (const key of FLOOR_COUNT_KEYS) {
    const raw = lookupPropertyCaseInsensitive(p, [key]);
    const floors = parsePositiveScalar(raw);
    if (floors !== null && floors <= 200) {
      return { heightM: floors * 3.0, source: 'floors' };
    }
  }

  return null;
}

export function extractExistingBuildings(
  existingFeatures: readonly EngineFeature[],
  overrides: ShadowOverrides = {},
): ExistingBuildingSpec[] {
  const defaultH =
    overrides.defaultExistingHeightM !== undefined &&
    Number.isFinite(overrides.defaultExistingHeightM) &&
    overrides.defaultExistingHeightM > 0
      ? overrides.defaultExistingHeightM
      : DEFAULT_EXISTING_BUILDING_HEIGHT_M;
  const heightById = overrides.buildingHeightById ?? {};
  const demolishedSet = new Set(overrides.demolishedBuildingIds ?? []);

  const out: ExistingBuildingSpec[] = [];
  for (let i = 0; i < existingFeatures.length; i++) {
    const feat = existingFeatures[i];
    const polys = sanitizeGeometryPolygons2D(feat.geometry);
    if (polys.length === 0) continue;
    const id = resolveBuildingId(feat, i);
    const resolved = resolveFeatureHeight(feat);
    const overrideH = heightById[id];
    const hasOverride =
      overrideH !== undefined && Number.isFinite(overrideH) && overrideH > 0;
    const heightM = hasOverride ? overrideH : (resolved ? resolved.heightM : defaultH);
    const heightSource: ExistingBuildingHeightSource = hasOverride
      ? 'override'
      : (resolved ? resolved.source : 'default');
    out.push({
      id,
      label: resolveBuildingLabel(feat, id, i),
      polygons: polys,
      heightM,
      isDefaultHeight: heightSource === 'default',
      heightSource,
      demolished: demolishedSet.has(id),
    });
  }
  return out;
}

export function inferGroundZ(
  byggrattFeatures: readonly EngineFeature[],
  explicitGroundZ?: number,
): number {
  if (explicitGroundZ !== undefined && Number.isFinite(explicitGroundZ)) {
    return explicitGroundZ;
  }
  const vals: number[] = [];
  for (const f of byggrattFeatures) {
    const gz = f.properties.ground_z_rh2000;
    if (gz !== null && gz !== undefined) {
      const num = Number(gz);
      if (Number.isFinite(num)) vals.push(num);
    }
  }
  if (vals.length === 0) return 0.0;
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length / 2)];
}

export function extractGkBuildingFeatures(
  gkLayers: ReadonlyArray<{ tableName: string; visible: boolean; features: readonly EngineFeature[] }>,
  planLayers?: Partial<PlanLayersMap>,
): EngineFeature[] {
  const out: EngineFeature[] = [];
  for (const l of gkLayers) {
    if (l.tableName === 'gk_befintliga_byggnader') {
      out.push(...l.features);
    }
  }
  if (out.length === 0 && planLayers?.illustration_yta) {
    return [];
  }
  return out;
}
