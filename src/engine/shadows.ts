/**
 * Exact 2D vector ground shadows cast by 3D buildings onto horizontal ground plane z0.
 *
 * Pure TypeScript using `polygon-clipping` (no raster approximations, no DOM, no `any`).
 */

import type { MultiPolygon as PcMultiPolygon, Pair as PcPair, Polygon as PcPolygon, Ring as PcRing } from 'polygon-clipping';
import {
  differencePolygons,
  extractPolygons2D,
  multiPolygonArea2D,
  polygonArea2D,
  unionPolygons,
} from './envelope3d';
import type { SolarPositionResult } from './sol';
import type { EngineFeature, EngineGeometry, PlanLayersMap } from './types';

export const DEFAULT_EXISTING_BUILDING_HEIGHT_M = 12.0;

export interface ExistingBuildingSpec {
  readonly id: string;
  readonly label: string;
  readonly polygons: readonly PcPolygon[];
  readonly heightM: number;
  readonly isDefaultHeight: boolean;
  readonly demolished: boolean;
}

export interface ShadowOverrides {
  readonly defaultExistingHeightM?: number;
  readonly buildingHeightById?: Readonly<Record<string, number>>;
  readonly demolishedBuildingIds?: readonly string[];
  readonly groundZ?: number;
}

export interface ShadowComputeInput {
  readonly byggrattFeatures: readonly EngineFeature[];
  readonly existingBuildingFeatures?: readonly EngineFeature[];
  readonly overrides?: ShadowOverrides;
}

export interface ShadowComputeResult {
  readonly aboveHorizon: boolean;
  readonly groundZ: number;
  readonly shadowFactorMPerM: number | null;
  readonly existingShadow: PcPolygon[];
  readonly proposedOwnShadow: PcPolygon[];
  readonly proposedTotalShadow: PcPolygon[];
  readonly additionalShadow: PcPolygon[];
  readonly existingBuildings: readonly ExistingBuildingSpec[];
  readonly proposedFootprints: PcPolygon[];
  readonly existingShadowAreaM2: number;
  readonly proposedTotalShadowAreaM2: number;
  readonly additionalShadowAreaM2: number;
}

type Pt3 = readonly [number, number, number];
type Poly3 = readonly (readonly Pt3[])[];

function signedArea2D(ring: readonly PcPair[]): number {
  if (ring.length < 4) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0);
  }
  return 0.5 * sum;
}

function makeCleanPolygon(outerPts: readonly PcPair[], holes: readonly (readonly PcPair[])[] = []): PcPolygon | null {
  const closeRing = (pts: readonly PcPair[]): PcRing => {
    const out: PcPair[] = [];
    for (const p of pts) {
      const prev = out[out.length - 1];
      if (!prev || Math.abs(prev[0] - p[0]) > 1e-9 || Math.abs(prev[1] - p[1]) > 1e-9) {
        out.push([p[0], p[1]]);
      }
    }
    if (out.length < 3) return [];
    out.push([out[0][0], out[0][1]]);
    return out;
  };

  const ext = closeRing(outerPts);
  if (ext.length < 4) return null;
  const extArea = signedArea2D(ext);
  if (Math.abs(extArea) <= 1e-6) return null;
  const normExt = extArea >= 0 ? ext : [...ext].reverse();

  const poly: PcPolygon = [normExt];
  for (const h of holes) {
    const hr = closeRing(h);
    if (hr.length < 4) continue;
    const ha = signedArea2D(hr);
    if (Math.abs(ha) <= 1e-6) continue;
    poly.push(ha <= 0 ? hr : [...hr].reverse());
  }
  return polygonArea2D(poly) > 1e-6 ? poly : null;
}

function extractPoly3List(geom: EngineGeometry | null | undefined): Poly3[] {
  if (!geom) return [];
  const toRing = (coords: readonly (readonly number[])[]): Pt3[] =>
    coords.map((c): Pt3 => [c[0], c[1], c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0.0]);
  if (geom.type === 'Polygon') {
    const r = geom.coordinates.map(toRing).filter((ring) => ring.length >= 4);
    return r.length > 0 ? [r] : [];
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    const out: Poly3[] = [];
    for (const p of geom.coordinates) {
      const r = p.map(toRing).filter((ring) => ring.length >= 4);
      if (r.length > 0) out.push(r);
    }
    return out;
  }
  if (geom.type === 'GeometryCollection') {
    const out: Poly3[] = [];
    for (const sub of geom.geometries) out.push(...extractPoly3List(sub));
    return out;
  }
  return [];
}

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

function parseFeatureHeightM(feat: EngineFeature): number | null {
  const p = feat.properties;
  for (const key of ['hojd_m', 'height_m', 'height', 'hojd', 'byggnadshojd', 'max_height_m', 'extrusion_m']) {
    const val = p[key];
    if (val !== null && val !== undefined) {
      const num = Number(val);
      if (Number.isFinite(num) && num > 0) return num;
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
    const polys = extractPolygons2D(feat.geometry);
    if (polys.length === 0) continue;
    const id = resolveBuildingId(feat, i);
    const attrH = parseFeatureHeightM(feat);
    const overrideH = heightById[id];
    const hasOverride =
      overrideH !== undefined && Number.isFinite(overrideH) && overrideH > 0;
    const heightM = hasOverride ? overrideH : (attrH ?? defaultH);
    out.push({
      id,
      label: resolveBuildingLabel(feat, id, i),
      polygons: polys,
      heightM,
      isDefaultHeight: !hasOverride && attrH === null,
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

/**
 * Project an extruded 2D footprint `[baseZ, topZ]` onto ground plane `z0` along `(rx, ry)`.
 */
function projectExtrudedShadows(
  polys: readonly PcPolygon[],
  baseZ: number,
  topZ: number,
  z0: number,
  rx: number,
  ry: number,
): PcPolygon[] {
  const dzBot = Math.max(0.0, baseZ - z0);
  const dzTop = Math.max(0.0, topZ - z0);
  if (dzTop <= 1e-6) return [];

  const pieces: PcPolygon[] = [];
  for (const poly of polys) {
    // 1. Base footprint (if resting on ground) or shifted base
    const baseShiftedOuter = (poly[0] ?? []).map(([x, y]): PcPair => [x + rx * dzBot, y + ry * dzBot]);
    const baseShiftedHoles = poly
      .slice(1)
      .map((h) => h.map(([x, y]): PcPair => [x + rx * dzBot, y + ry * dzBot]));
    const basePoly = makeCleanPolygon(baseShiftedOuter, baseShiftedHoles);
    if (basePoly) pieces.push(basePoly);

    // 2. Top cap shifted by dzTop
    const topShiftedOuter = (poly[0] ?? []).map(([x, y]): PcPair => [x + rx * dzTop, y + ry * dzTop]);
    const topShiftedHoles = poly
      .slice(1)
      .map((h) => h.map(([x, y]): PcPair => [x + rx * dzTop, y + ry * dzTop]));
    const topPoly = makeCleanPolygon(topShiftedOuter, topShiftedHoles);
    if (topPoly) pieces.push(topPoly);

    // 3. Swept wall shadow quads connecting base -> top along ray
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0] = ring[i];
        const [x1, y1] = ring[i + 1];
        const b0: PcPair = [x0 + rx * dzBot, y0 + ry * dzBot];
        const b1: PcPair = [x1 + rx * dzBot, y1 + ry * dzBot];
        const t1: PcPair = [x1 + rx * dzTop, y1 + ry * dzTop];
        const t0: PcPair = [x0 + rx * dzTop, y0 + ry * dzTop];
        const quad = makeCleanPolygon([b0, b1, t1, t0]);
        if (quad) pieces.push(quad);
      }
    }
  }
  return pieces;
}

/**
 * Project a 3D face (e.g. pitched roof plane or gable wall) onto ground plane `z0`.
 */
function projectFace3dShadows(
  polys3: readonly Poly3[],
  z0: number,
  rx: number,
  ry: number,
): PcPolygon[] {
  const pieces: PcPolygon[] = [];
  for (const poly3 of polys3) {
    const outer3 = poly3[0] ?? [];
    if (outer3.length < 4) continue;
    const projOuter: PcPair[] = outer3.map(([x, y, z]): PcPair => {
      const dz = Math.max(0.0, z - z0);
      return [x + rx * dz, y + ry * dz];
    });
    const projHoles = poly3.slice(1).map((ring) =>
      ring.map(([x, y, z]): PcPair => {
        const dz = Math.max(0.0, z - z0);
        return [x + rx * dz, y + ry * dz];
      }),
    );
    const facePoly = makeCleanPolygon(projOuter, projHoles);
    if (facePoly) pieces.push(facePoly);

    // Also include swept edge quads down to ground plane z0 for freestanding elevated roof faces
    for (const ring of poly3) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0, zA] = ring[i];
        const [x1, y1, zB] = ring[i + 1];
        const dzA = Math.max(0.0, zA - z0);
        const dzB = Math.max(0.0, zB - z0);
        if (dzA <= 1e-6 && dzB <= 1e-6) continue;
        const p0: PcPair = [x0 + rx * dzA, y0 + ry * dzA];
        const p1: PcPair = [x1 + rx * dzB, y1 + ry * dzB];
        const g1: PcPair = [x1, y1];
        const g0: PcPair = [x0, y0];
        const quad = makeCleanPolygon([g0, g1, p1, p0]);
        if (quad) pieces.push(quad);
      }
    }
  }
  return pieces;
}

export function computeVectorShadows(
  input: ShadowComputeInput,
  solarPos: Pick<SolarPositionResult, 'solhojdGrader' | 'azimutGrader' | 'solOverHorisont'>,
): ShadowComputeResult {
  const groundZ = inferGroundZ(input.byggrattFeatures, input.overrides?.groundZ);
  const existingBuildings = extractExistingBuildings(
    input.existingBuildingFeatures ?? [],
    input.overrides,
  );

  const proposedFootprintsRaw: PcPolygon[] = [];
  for (const f of input.byggrattFeatures) {
    const pt = String(f.properties.part_type ?? 'facade');
    if (pt === 'facade' || pt === 'korsmark_accessory') {
      proposedFootprintsRaw.push(...extractPolygons2D(f.geometry));
    }
  }
  const proposedFootprints = unionPolygons(proposedFootprintsRaw);

  if (!solarPos.solOverHorisont || solarPos.solhojdGrader <= 0.0) {
    return {
      aboveHorizon: false,
      groundZ,
      shadowFactorMPerM: null,
      existingShadow: [],
      proposedOwnShadow: [],
      proposedTotalShadow: [],
      additionalShadow: [],
      existingBuildings,
      proposedFootprints,
      existingShadowAreaM2: 0,
      proposedTotalShadowAreaM2: 0,
      additionalShadowAreaM2: 0,
    };
  }

  const altRad = (solarPos.solhojdGrader * Math.PI) / 180.0;
  const azRad = (solarPos.azimutGrader * Math.PI) / 180.0;
  const factor = 1.0 / Math.tan(altRad);
  const rx = -Math.sin(azRad) * factor;
  const ry = -Math.cos(azRad) * factor;

  const existingPieces: PcPolygon[] = [];
  for (const b of existingBuildings) {
    if (b.demolished) continue;
    existingPieces.push(
      ...projectExtrudedShadows(b.polygons, groundZ, groundZ + b.heightM, groundZ, rx, ry),
    );
  }

  const proposedPieces: PcPolygon[] = [];
  for (const f of input.byggrattFeatures) {
    const pt = String(f.properties.part_type ?? 'facade');
    if (pt === 'under_mark') continue;
    const baseZ = Number(f.properties.base_z_m ?? groundZ);
    const ext = Number(f.properties.extrusion_m ?? 0.0);
    if (ext > 0.0) {
      const polys2 = extractPolygons2D(f.geometry);
      proposedPieces.push(...projectExtrudedShadows(polys2, baseZ, baseZ + ext, groundZ, rx, ry));
    } else {
      const polys3 = extractPoly3List(f.geometry);
      proposedPieces.push(...projectFace3dShadows(polys3, groundZ, rx, ry));
    }
  }

  const existingShadow = unionPolygons(existingPieces);
  const proposedOwnShadow = unionPolygons(proposedPieces);
  const proposedTotalShadow = unionPolygons([...existingShadow, ...proposedOwnShadow]);
  const additionalShadow = differencePolygons(proposedTotalShadow, existingShadow);

  return {
    aboveHorizon: true,
    groundZ,
    shadowFactorMPerM: factor,
    existingShadow,
    proposedOwnShadow,
    proposedTotalShadow,
    additionalShadow,
    existingBuildings,
    proposedFootprints,
    existingShadowAreaM2: multiPolygonArea2D(existingShadow as unknown as PcMultiPolygon),
    proposedTotalShadowAreaM2: multiPolygonArea2D(proposedTotalShadow as unknown as PcMultiPolygon),
    additionalShadowAreaM2: multiPolygonArea2D(additionalShadow as unknown as PcMultiPolygon),
  };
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
