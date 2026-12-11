/**
 * Pure TypeScript 3D physical architectural model engine (zero DOM imports, zero `any`).
 *
 * Computes the model frame (`ModelFrame`) around a detaljplan (wider than `planomrade`),
 * world <-> model-local coordinate transforms, rectangle clipping, and watertight 3D meshes
 * for both proposed buildings (`build3dEnvelope`) and surrounding buildings (sloped terrain
 * plinths down to `terrainMinZ - sockelDepthM`, configurable roof form/pitch/ridge, and
 * straight-skeleton courtyard wing roofs).
 */

import polygonClipping, {
  type Pair as PcPair,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import {
  build3dEnvelope,
  extractPolygons2D,
  intersectPolygons,
  pointInPolygon2D,
  polygonArea2D,
  polygonCentroid2D,
  principalMrrFrame,
  representativePoint2D,
  unionPolygons,
  type Envelope3DFeature,
  type MrrFrame,
  type RoofType,
} from './envelope3d';
import {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  extractExistingBuildings,
  sanitizePolygon2D,
  type ExistingBuildingHeightSource,
  type ExistingBuildingSpec,
  type ShadowOverrides,
} from './shadows';
import type {
  Coord2D,
  Coord3D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  PlanLayersMap,
  Polygon2D,
  Polygon3D,
  Ring2D,
} from './types';

export type PhysicalModelScale = 200 | 400 | 500 | 1000 | 2000 | number;

export type SurroundingRoofForm = 'platt' | 'sadeltak' | 'valmat' | 'pulpettak';

export type RidgeMode = 'auto' | 'across' | 'angle';

export interface SurroundingBuildingOverride {
  readonly heightM?: number;
  readonly roofForm?: SurroundingRoofForm;
  readonly roofPitchDeg?: number;
  readonly ridgeMode?: RidgeMode;
  readonly ridgeAngleDeg?: number;
  readonly demolished?: boolean;
}

export type StlLayoutMode = 'flat_grid' | 'terrain_coords';
export type TerrainSurfaceMode = 'stepped' | 'smooth';

export interface PhysicalModelConfig {
  readonly scaleDenominator: PhysicalModelScale;
  readonly contourStepM: number;
  readonly marginM: number;
  readonly rotationDeg: number;
  readonly offsetEM: number;
  readonly offsetNM: number;
  readonly sockelDepthM: number;
  readonly stlLayoutMode: StlLayoutMode;
  readonly terrainMode: TerrainSurfaceMode;
  readonly cutBuildingsFromCardboard: boolean;
  readonly engravePlanBoundary: boolean;
  readonly engravePropertyBounds: boolean;
  readonly engraveLayers: Readonly<Record<string, boolean>>;
  readonly buildingOverrides: Readonly<Record<string, SurroundingBuildingOverride>>;
}

export interface ModelFrame {
  readonly centerE: number;
  readonly centerN: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly rotationDeg: number;
  readonly scaleDenominator: number;
  readonly contourStepM: number;
  readonly mmPerM: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly sliceThicknessMm: number;
  readonly localBoundsM: readonly [number, number, number, number];
  readonly planBoundsLocalM: readonly [number, number, number, number] | null;
  readonly worldPolygon: Polygon2D;
}

export interface TerrainHeightSampler {
  sampleZ(localX: number, localY: number): number;
}

export interface PhysicalModelBuildingMesh {
  readonly id: string;
  readonly sourceId: string;
  readonly label: string;
  readonly kind: 'proposal' | 'surrounding';
  readonly footprintLocalM: Polygon2D;
  readonly terrainMinZ: number;
  readonly terrainMeanZ: number;
  readonly terrainMaxZ: number;
  readonly baseZ: number;
  readonly eavesZ: number;
  readonly ridgeZ: number;
  readonly heightM: number;
  readonly isDefaultHeight?: boolean;
  readonly isAssumedHeight?: boolean;
  readonly heightSource?: ExistingBuildingHeightSource;
  readonly roofForm: SurroundingRoofForm;
  readonly roofPitchDeg: number;
  readonly ridgeMode: RidgeMode;
  readonly ridgeAngleDeg: number;
  readonly faces3d: readonly Polygon3D[];
  readonly walls3d: readonly Polygon3D[];
  readonly roof3d: readonly Polygon3D[];
  readonly bottom3d: readonly Polygon3D[];
}

export interface SurroundingBuildingSummary {
  readonly id: string;
  readonly label: string;
  readonly defaultHeightM: number;
  readonly heightM: number;
  readonly isDefaultHeight: boolean;
  readonly isAssumedHeight: boolean;
  readonly heightSource: ExistingBuildingHeightSource;
  readonly roofForm: SurroundingRoofForm;
  readonly roofPitchDeg: number;
  readonly ridgeMode: RidgeMode;
  readonly ridgeAngleDeg: number;
  readonly demolished: boolean;
  readonly inFrame: boolean;
}

export function createDefaultPhysicalModelConfig(
  overrides: Partial<PhysicalModelConfig> = {},
): PhysicalModelConfig {
  return {
    scaleDenominator: overrides.scaleDenominator ?? 500,
    contourStepM: overrides.contourStepM ?? 1,
    marginM: overrides.marginM ?? 60,
    rotationDeg: overrides.rotationDeg ?? 0,
    offsetEM: overrides.offsetEM ?? 0,
    offsetNM: overrides.offsetNM ?? 0,
    sockelDepthM: overrides.sockelDepthM ?? 2,
    stlLayoutMode: overrides.stlLayoutMode ?? 'flat_grid',
    terrainMode: overrides.terrainMode ?? 'stepped',
    cutBuildingsFromCardboard: overrides.cutBuildingsFromCardboard ?? true,
    engravePlanBoundary: overrides.engravePlanBoundary ?? true,
    engravePropertyBounds: overrides.engravePropertyBounds ?? false,
    engraveLayers: overrides.engraveLayers ? { ...overrides.engraveLayers } : {},
    buildingOverrides: overrides.buildingOverrides ? { ...overrides.buildingOverrides } : {},
  };
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

function collectCoordsFromGeometry(geom: EngineGeometry | null | undefined, out: Coord2D[]): void {
  if (!geom) return;
  if (geom.type === 'Point') {
    out.push([geom.coordinates[0], geom.coordinates[1]]);
  } else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
    for (const c of geom.coordinates) out.push([c[0], c[1]]);
  } else if (geom.type === 'MultiLineString' || geom.type === 'Polygon') {
    for (const ring of geom.coordinates) {
      for (const c of ring) out.push([c[0], c[1]]);
    }
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        for (const c of ring) out.push([c[0], c[1]]);
      }
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) collectCoordsFromGeometry(sub, out);
  }
}

export function computeModelFrame(
  planLayers: Pick<PlanLayersMap, 'planomrade'> & Partial<PlanLayersMap>,
  cfg: PhysicalModelConfig,
  extraFeatures: readonly EngineFeature[] = [],
): ModelFrame {
  const planCoords: Coord2D[] = [];
  for (const f of planLayers.planomrade ?? []) {
    collectCoordsFromGeometry(f.geometry, planCoords);
  }
  if (planCoords.length === 0) {
    for (const f of planLayers.anvandningsomrade ?? []) {
      collectCoordsFromGeometry(f.geometry, planCoords);
    }
  }

  const allCoords: Coord2D[] = [...planCoords];
  if (allCoords.length === 0) {
    for (const f of extraFeatures) {
      collectCoordsFromGeometry(f.geometry, allCoords);
    }
  }

  let baseCenterE = 0;
  let baseCenterN = 0;
  if (allCoords.length > 0) {
    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    for (const [e, n] of allCoords) {
      if (!Number.isFinite(e) || !Number.isFinite(n)) continue;
      if (e < minE) minE = e;
      if (e > maxE) maxE = e;
      if (n < minN) minN = n;
      if (n > maxN) maxN = n;
    }
    if (Number.isFinite(minE) && Number.isFinite(maxE)) {
      baseCenterE = 0.5 * (minE + maxE);
      baseCenterN = 0.5 * (minN + maxN);
    }
  }

  const offsetE = Number.isFinite(cfg.offsetEM) ? cfg.offsetEM : 0;
  const offsetN = Number.isFinite(cfg.offsetNM) ? cfg.offsetNM : 0;
  const centerE = baseCenterE + offsetE;
  const centerN = baseCenterN + offsetN;
  const rotationDeg = Number.isFinite(cfg.rotationDeg) ? cfg.rotationDeg : 0;
  const rad = (rotationDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);

  const toLocalNoFrame = (e: number, n: number): Coord2D => {
    const de = e - centerE;
    const dn = n - centerN;
    return [de * cosR + dn * sinR, -de * sinR + dn * cosR];
  };

  let planBoundsLocalM: readonly [number, number, number, number] | null = null;
  let spanX = 80;
  let spanY = 80;

  if (planCoords.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [e, n] of planCoords) {
      if (!Number.isFinite(e) || !Number.isFinite(n)) continue;
      const [lx, ly] = toLocalNoFrame(e, n);
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX)) {
      planBoundsLocalM = [minX, minY, maxX, maxY];
      spanX = Math.max(10, maxX - minX);
      spanY = Math.max(10, maxY - minY);
    }
  } else if (allCoords.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [e, n] of allCoords) {
      if (!Number.isFinite(e) || !Number.isFinite(n)) continue;
      const [lx, ly] = toLocalNoFrame(e, n);
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX)) {
      spanX = Math.max(20, maxX - minX);
      spanY = Math.max(20, maxY - minY);
    }
  }

  const marginM = Math.max(0, Number.isFinite(cfg.marginM) ? cfg.marginM : 60);
  // Symmetric padding around the rotated plan span centered at baseCenter
  const halfExtentX =
    planBoundsLocalM !== null
      ? Math.max(Math.abs(planBoundsLocalM[0]), Math.abs(planBoundsLocalM[2]), 0.5 * spanX)
      : 0.5 * spanX;
  const halfExtentY =
    planBoundsLocalM !== null
      ? Math.max(Math.abs(planBoundsLocalM[1]), Math.abs(planBoundsLocalM[3]), 0.5 * spanY)
      : 0.5 * spanY;
  const widthM = roundTo(2 * (halfExtentX + marginM), 3);
  const heightM = roundTo(2 * (halfExtentY + marginM), 3);

  const scaleDenominator = Math.max(1, Number.isFinite(cfg.scaleDenominator) ? cfg.scaleDenominator : 500);
  const contourStepM = Math.max(0.05, Number.isFinite(cfg.contourStepM) ? cfg.contourStepM : 1);
  const mmPerM = 1000 / scaleDenominator;
  const widthMm = roundTo(widthM * mmPerM, 3);
  const heightMm = roundTo(heightM * mmPerM, 3);
  const sliceThicknessMm = roundTo((1000 * contourStepM) / scaleDenominator, 4);

  const hw = widthM * 0.5;
  const hh = heightM * 0.5;
  const toWorld = (lx: number, ly: number): Coord2D => [
    centerE + lx * cosR - ly * sinR,
    centerN + lx * sinR + ly * cosR,
  ];
  const worldRing: Ring2D = [
    toWorld(-hw, -hh),
    toWorld(hw, -hh),
    toWorld(hw, hh),
    toWorld(-hw, hh),
    toWorld(-hw, -hh),
  ];

  return {
    centerE,
    centerN,
    widthM,
    heightM,
    rotationDeg,
    scaleDenominator,
    contourStepM,
    mmPerM,
    widthMm,
    heightMm,
    sliceThicknessMm,
    localBoundsM: [-hw, -hh, hw, hh],
    planBoundsLocalM,
    worldPolygon: [worldRing],
  };
}

export function worldToModelLocal2D(e: number, n: number, frame: ModelFrame): Coord2D {
  const rad = (frame.rotationDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  const de = e - frame.centerE;
  const dn = n - frame.centerN;
  return [de * cosR + dn * sinR, -de * sinR + dn * cosR];
}

export function modelLocalToWorld2D(localX: number, localY: number, frame: ModelFrame): Coord2D {
  const rad = (frame.rotationDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  return [
    frame.centerE + localX * cosR - localY * sinR,
    frame.centerN + localX * sinR + localY * cosR,
  ];
}

export function localMToSheetMm(localX: number, localY: number, frame: ModelFrame): Coord2D {
  return [
    (localX + frame.widthM * 0.5) * frame.mmPerM,
    (localY + frame.heightM * 0.5) * frame.mmPerM,
  ];
}

function frameRectPcPolygon(frame: ModelFrame): PcPolygon {
  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  return [
    [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
      [minX, minY],
    ],
  ];
}

function toPcPolygon(
  poly: readonly (readonly (readonly number[])[])[],
  frame: ModelFrame,
  inputSpace: 'local' | 'world',
): PcPolygon | null {
  const mapped: PcPair[][] = [];
  for (const ring of poly) {
    const out: PcPair[] = [];
    for (const pt of ring) {
      if (pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      if (inputSpace === 'world') {
        const [lx, ly] = worldToModelLocal2D(pt[0], pt[1], frame);
        out.push([lx, ly]);
      } else {
        out.push([pt[0], pt[1]]);
      }
    }
    if (out.length >= 3) mapped.push(out);
  }
  return sanitizePolygon2D(mapped);
}

export function clipPolygonToModelFrame(
  poly: readonly (readonly (readonly number[])[])[],
  frame: ModelFrame,
  inputSpace: 'local' | 'world' = 'local',
): Polygon2D[] {
  const clean = toPcPolygon(poly, frame, inputSpace);
  if (!clean) return [];
  const frameBox = frameRectPcPolygon(frame);
  try {
    const res = polygonClipping.intersection([clean], [frameBox]);
    const out: Polygon2D[] = [];
    for (const p of res) {
      const norm = sanitizePolygon2D(p);
      if (norm && polygonArea2D(norm) > 1e-6) {
        out.push(norm.map((ring) => ring.map(([x, y]): Coord2D => [x, y])));
      }
    }
    return out;
  } catch {
    return [];
  }
}

function clipSegmentLiangBarsky(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): readonly [Coord2D, Coord2D] | null {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const checks: readonly (readonly [number, number])[] = [
    [-dx, ax - minX],
    [dx, maxX - ax],
    [-dy, ay - minY],
    [dy, maxY - ay],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) <= 1e-12) {
      if (q < -1e-9) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t1 < t0) return null;
  const p0: Coord2D = [ax + t0 * dx, ay + t0 * dy];
  const p1: Coord2D = [ax + t1 * dx, ay + t1 * dy];
  if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) <= 1e-7) return null;
  return [p0, p1];
}

export function clipPolylineToModelFrame(
  line: readonly (readonly number[])[],
  frame: ModelFrame,
  inputSpace: 'local' | 'world' = 'local',
): Coord2D[][] {
  if (line.length < 2) return [];
  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  const localPts: Coord2D[] = [];
  for (const pt of line) {
    if (pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    localPts.push(
      inputSpace === 'world' ? worldToModelLocal2D(pt[0], pt[1], frame) : [pt[0], pt[1]],
    );
  }
  if (localPts.length < 2) return [];

  const chains: Coord2D[][] = [];
  let current: Coord2D[] = [];

  for (let i = 0; i < localPts.length - 1; i++) {
    const a = localPts[i];
    const b = localPts[i + 1];
    const seg = clipSegmentLiangBarsky(a[0], a[1], b[0], b[1], minX, minY, maxX, maxY);
    if (!seg) {
      if (current.length >= 2) chains.push(current);
      current = [];
      continue;
    }
    const [s0, s1] = seg;
    if (current.length === 0) {
      current.push(s0, s1);
    } else {
      const last = current[current.length - 1];
      if (Math.hypot(last[0] - s0[0], last[1] - s0[1]) <= 1e-5) {
        current.push(s1);
      } else {
        if (current.length >= 2) chains.push(current);
        current = [s0, s1];
      }
    }
  }
  if (current.length >= 2) chains.push(current);
  return chains;
}

// ---------------------------------------------------------------------------
// Terrain sampling over building footprints
// ---------------------------------------------------------------------------

function sampleFootprintTerrainStats(
  footprint: PcPolygon,
  sampler: TerrainHeightSampler | null | undefined,
  fallbackZ = 0,
): { readonly minZ: number; readonly meanZ: number; readonly maxZ: number } {
  if (!sampler) {
    return { minZ: fallbackZ, meanZ: fallbackZ, maxZ: fallbackZ };
  }
  const outer = footprint[0] ?? [];
  const samples: number[] = [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const z = sampler.sampleZ(x, y);
    if (Number.isFinite(z)) samples.push(z);
  }

  for (let r = 1; r < footprint.length; r++) {
    for (const [x, y] of footprint[r]) {
      const z = sampler.sampleZ(x, y);
      if (Number.isFinite(z)) samples.push(z);
    }
  }

  const [rx, ry] = representativePoint2D(footprint);
  const rz = sampler.sampleZ(rx, ry);
  if (Number.isFinite(rz)) samples.push(rz);

  if (Number.isFinite(minX) && Number.isFinite(maxX)) {
    const steps = 4;
    for (let ix = 1; ix < steps; ix++) {
      const gx = minX + ((maxX - minX) * ix) / steps;
      for (let iy = 1; iy < steps; iy++) {
        const gy = minY + ((maxY - minY) * iy) / steps;
        if (pointInPolygon2D(gx, gy, footprint)) {
          const z = sampler.sampleZ(gx, gy);
          if (Number.isFinite(z)) samples.push(z);
        }
      }
    }
  }

  if (samples.length === 0) {
    return { minZ: fallbackZ, meanZ: fallbackZ, maxZ: fallbackZ };
  }

  let minZ = Infinity;
  let maxZ = -Infinity;
  let sumZ = 0;
  for (const z of samples) {
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    sumZ += z;
  }
  return {
    minZ,
    meanZ: sumZ / samples.length,
    maxZ,
  };
}

// ---------------------------------------------------------------------------
// 3D Roof & Watertight Wall Builders (supports ridgeMode + courtyard wings)
// ---------------------------------------------------------------------------

function ensureCCWPairRing(ring: readonly PcPair[]): PcRing {
  if (ring.length < 4) return [...ring];
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0);
  }
  return sum >= 0 ? [...ring] : [...ring].reverse();
}

function stripZPolygon(poly: PcPolygon, zValue: number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zValue]));
}

function applyZFnToPolygon(poly: PcPolygon, zFn: (x: number, y: number) => number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zFn(x, y)]));
}

function uvToXy(u: number, v: number, frame: MrrFrame): Coord2D {
  return [
    frame.cx + u * frame.uDir[0] + v * frame.vDir[0],
    frame.cy + u * frame.uDir[1] + v * frame.vDir[1],
  ];
}

function xyToUv(x: number, y: number, frame: MrrFrame): Coord2D {
  const dx = x - frame.cx;
  const dy = y - frame.cy;
  return [dx * frame.uDir[0] + dy * frame.uDir[1], dx * frame.vDir[0] + dy * frame.vDir[1]];
}

function rectPolyFromUv(
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  frame: MrrFrame,
): PcPolygon {
  const p0 = uvToXy(u0, v0, frame);
  const p1 = uvToXy(u1, v0, frame);
  const p2 = uvToXy(u1, v1, frame);
  const p3 = uvToXy(u0, v1, frame);
  return [
    ensureCCWPairRing([
      [p0[0], p0[1]],
      [p1[0], p1[1]],
      [p2[0], p2[1]],
      [p3[0], p3[1]],
      [p0[0], p0[1]],
    ]),
  ];
}

function resolveRidgeFrame(
  poly: PcPolygon,
  ridgeMode: RidgeMode,
  ridgeAngleDeg: number,
): MrrFrame {
  if (ridgeMode === 'angle') {
    const rad = (ridgeAngleDeg * Math.PI) / 180;
    const uDir: Coord2D = [Math.cos(rad), Math.sin(rad)];
    const vDir: Coord2D = [-uDir[1], uDir[0]];
    const outer = poly[0] ?? [];
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [x, y] of outer) {
      const u = x * uDir[0] + y * uDir[1];
      const v = x * vDir[0] + y * vDir[1];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    if (Number.isFinite(minU) && Number.isFinite(minV)) {
      const midU = 0.5 * (minU + maxU);
      const midV = 0.5 * (minV + maxV);
      return {
        cx: midU * uDir[0] + midV * vDir[0],
        cy: midU * uDir[1] + midV * vDir[1],
        uDir,
        vDir,
        halfL: 0.5 * Math.max(maxU - minU, 0.2),
        halfW: 0.5 * Math.max(maxV - minV, 0.2),
      };
    }
  }
  const base = principalMrrFrame(poly);
  if (ridgeMode === 'across') {
    const uDir = base.vDir;
    const vDir: Coord2D = [-uDir[1], uDir[0]];
    return {
      cx: base.cx,
      cy: base.cy,
      uDir,
      vDir,
      halfL: base.halfW,
      halfW: base.halfL,
    };
  }
  return base;
}

// --- Straight skeleton for courtyard wing roofs ---

interface SkelVertex {
  readonly id: number;
  readonly pt: Coord2D;
  readonly tCreate: number;
  vel: Coord2D;
  isReflex: boolean;
  isPinch: boolean;
  prev: SkelVertex;
  next: SkelVertex;
  prevEdge: SkelEdge;
  nextEdge: SkelEdge;
  alive: boolean;
}

interface SkelEdge {
  readonly id: number;
  readonly faceId: number;
  readonly p0: Coord2D;
  readonly u: Coord2D;
  readonly n: Coord2D;
  vStart: SkelVertex;
  vEnd: SkelVertex;
  tLast: number;
  pStartLast: Coord2D;
  pEndLast: Coord2D;
  alive: boolean;
}

interface SkelSlab {
  readonly a0: Coord2D;
  readonly b0: Coord2D;
  readonly b1: Coord2D;
  readonly a1: Coord2D;
}

interface SkelFace {
  readonly poly: PcPolygon;
  readonly p0: Coord2D;
  readonly n: Coord2D;
}

function ringSignedAreaLocal(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

function cleanSkelRing(coords: readonly Coord2D[], wantCCW: boolean): Coord2D[] {
  const pts = coords.slice();
  if (
    pts.length > 1 &&
    Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9
  ) {
    pts.pop();
  }
  const dedup: Coord2D[] = [];
  for (const p of pts) {
    if (
      dedup.length === 0 ||
      Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 1e-7
    ) {
      dedup.push([p[0], p[1]]);
    }
  }
  if (
    dedup.length > 1 &&
    Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) <
      1e-7
  ) {
    dedup.pop();
  }
  if (dedup.length < 3) return [];
  const sa = ringSignedAreaLocal(dedup);
  if ((wantCCW && sa < 0) || (!wantCCW && sa > 0)) dedup.reverse();

  let changed = true;
  while (changed && dedup.length >= 3) {
    changed = false;
    for (let i = 0; i < dedup.length; i++) {
      const p0 = dedup[(i - 1 + dedup.length) % dedup.length];
      const p1 = dedup[i];
      const p2 = dedup[(i + 1) % dedup.length];
      const dx1 = p1[0] - p0[0];
      const dy1 = p1[1] - p0[1];
      const dx2 = p2[0] - p1[0];
      const dy2 = p2[1] - p1[1];
      const l1 = Math.hypot(dx1, dy1);
      const l2 = Math.hypot(dx2, dy2);
      if (l1 < 1e-7 || l2 < 1e-7) {
        dedup.splice(i, 1);
        changed = true;
        break;
      }
      const cross = (dx1 * dy2 - dy1 * dx2) / (l1 * l2);
      const dot = (dx1 * dx2 + dy1 * dy2) / (l1 * l2);
      if (Math.abs(cross) < 1e-7 && dot > 0) {
        dedup.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return dedup.length >= 3 ? dedup : [];
}

function computeStraightSkeleton(
  ringsInput: readonly PcRing[],
): { readonly maxT: number; readonly faces: readonly SkelFace[] } | null {
  if (ringsInput.length === 0 || ringsInput[0].length < 4) return null;
  const ox = ringsInput[0][0][0];
  const oy = ringsInput[0][0][1];

  const rings = ringsInput
    .map((r, idx) =>
      cleanSkelRing(
        r.map(([x, y]): Coord2D => [x - ox, y - oy]),
        idx === 0,
      ),
    )
    .filter((r) => r.length >= 3);
  if (rings.length === 0) return null;

  const vertices: SkelVertex[] = [];
  const edges: SkelEdge[] = [];
  const faceSlabs: Array<{ p0: Coord2D; n: Coord2D; slabs: SkelSlab[] }> = [];

  const updateVertexMotion = (v: SkelVertex): void => {
    const e1 = v.prevEdge;
    const e2 = v.nextEdge;
    const cross = e1.u[0] * e2.u[1] - e1.u[1] * e2.u[0];
    const dot = e1.u[0] * e2.u[0] + e1.u[1] * e2.u[1];
    v.isReflex = cross < -1e-8;
    const det = e1.n[0] * e2.n[1] - e1.n[1] * e2.n[0];
    if (Math.abs(det) > 1e-7) {
      v.vel = [(e2.n[1] - e1.n[1]) / det, (e1.n[0] - e2.n[0]) / det];
      v.isPinch = false;
    } else if (dot > 0) {
      v.vel = [e1.n[0], e1.n[1]];
      v.isPinch = false;
    } else {
      v.vel = [0, 0];
      v.isPinch = true;
    }
  };

  for (const r of rings) {
    const m = r.length;
    const ringVerts: SkelVertex[] = [];
    for (const p of r) {
      const v = {
        id: vertices.length,
        pt: [p[0], p[1]] as Coord2D,
        tCreate: 0,
        vel: [0, 0] as Coord2D,
        isReflex: false,
        isPinch: false,
        alive: true,
      } as SkelVertex;
      vertices.push(v);
      ringVerts.push(v);
    }
    for (let i = 0; i < m; i++) {
      const a = ringVerts[i];
      const b = ringVerts[(i + 1) % m];
      const dx = b.pt[0] - a.pt[0];
      const dy = b.pt[1] - a.pt[1];
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) return null;
      const u: Coord2D = [dx / len, dy / len];
      const n: Coord2D = [-u[1], u[0]];
      const faceId = faceSlabs.length;
      faceSlabs.push({ p0: [a.pt[0], a.pt[1]], n, slabs: [] });
      const e: SkelEdge = {
        id: edges.length,
        faceId,
        p0: [a.pt[0], a.pt[1]],
        u,
        n,
        vStart: a,
        vEnd: b,
        tLast: 0,
        pStartLast: [a.pt[0], a.pt[1]],
        pEndLast: [b.pt[0], b.pt[1]],
        alive: true,
      };
      edges.push(e);
      a.next = b;
      b.prev = a;
      a.nextEdge = e;
      b.prevEdge = e;
    }
    for (const v of ringVerts) updateVertexMotion(v);
  }

  const posAt = (v: SkelVertex, t: number): Coord2D => [
    v.pt[0] + (t - v.tCreate) * v.vel[0],
    v.pt[1] + (t - v.tCreate) * v.vel[1],
  ];

  const flushEdge = (e: SkelEdge, tNew: number): void => {
    const aNew = posAt(e.vStart, tNew);
    const bNew = posAt(e.vEnd, tNew);
    if (tNew > e.tLast + 1e-8) {
      faceSlabs[e.faceId].slabs.push({
        a0: e.pStartLast,
        b0: e.pEndLast,
        b1: bNew,
        a1: aNew,
      });
    }
    e.tLast = tNew;
    e.pStartLast = aNew;
    e.pEndLast = bNew;
  };

  let tNow = 0;
  let maxT = 0;
  let guard = 0;

  while (guard++ < 3500) {
    let cleaned = false;
    for (const v of vertices) {
      if (!v.alive) continue;
      if (v.next === v || v.prev === v) {
        v.alive = false;
        v.nextEdge.alive = false;
        v.prevEdge.alive = false;
        cleaned = true;
        break;
      }
      if (v.next.next === v) {
        const w = v.next;
        flushEdge(v.nextEdge, tNow);
        flushEdge(w.nextEdge, tNow);
        v.alive = false;
        w.alive = false;
        v.nextEdge.alive = false;
        w.nextEdge.alive = false;
        cleaned = true;
        break;
      }
      if (v.isPinch) {
        const e1 = v.prevEdge;
        const e2 = v.nextEdge;
        const a = v.prev;
        const b = v.next;
        flushEdge(e1, tNow);
        flushEdge(e2, tNow);
        if (a === b.next) {
          flushEdge(b.nextEdge, tNow);
          a.alive = false;
          b.alive = false;
          v.alive = false;
          e1.alive = false;
          e2.alive = false;
          b.nextEdge.alive = false;
          cleaned = true;
          break;
        }
        const pv = posAt(v, tNow);
        const pa = posAt(a, tNow);
        const pb = posAt(b, tNow);
        const l1 = Math.hypot(pv[0] - pa[0], pv[1] - pa[1]);
        const l2 = Math.hypot(pb[0] - pv[0], pb[1] - pv[1]);
        if (Math.abs(l1 - l2) <= 1e-4) {
          const mid: Coord2D = [0.5 * (pa[0] + pb[0]), 0.5 * (pa[1] + pb[1])];
          const w = {
            id: vertices.length,
            pt: mid,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a.prev,
            next: b.next,
            prevEdge: a.prevEdge,
            nextEdge: b.nextEdge,
            alive: true,
          } as SkelVertex;
          vertices.push(w);
          flushEdge(a.prevEdge, tNow);
          flushEdge(b.nextEdge, tNow);
          a.prev.next = w;
          b.next.prev = w;
          a.prevEdge.vEnd = w;
          b.nextEdge.vStart = w;
          a.alive = false;
          b.alive = false;
          v.alive = false;
          e1.alive = false;
          e2.alive = false;
          updateVertexMotion(w);
        } else if (l1 < l2) {
          flushEdge(a.prevEdge, tNow);
          const w = {
            id: vertices.length,
            pt: pa,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a.prev,
            next: b,
            prevEdge: a.prevEdge,
            nextEdge: e2,
            alive: true,
          } as SkelVertex;
          vertices.push(w);
          a.prev.next = w;
          b.prev = w;
          a.prevEdge.vEnd = w;
          e2.vStart = w;
          e2.pStartLast = pa;
          a.alive = false;
          v.alive = false;
          e1.alive = false;
          updateVertexMotion(w);
        } else {
          flushEdge(b.nextEdge, tNow);
          const w = {
            id: vertices.length,
            pt: pb,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a,
            next: b.next,
            prevEdge: e1,
            nextEdge: b.nextEdge,
            alive: true,
          } as SkelVertex;
          vertices.push(w);
          a.next = w;
          b.next.prev = w;
          e1.vEnd = w;
          e1.pEndLast = pb;
          b.nextEdge.vStart = w;
          b.alive = false;
          v.alive = false;
          e2.alive = false;
          updateVertexMotion(w);
        }
        cleaned = true;
        break;
      }
    }
    if (cleaned) continue;

    let bestKind: 'edge' | 'split' | null = null;
    let bestT = Infinity;
    let bestEdge: SkelEdge | null = null;
    let bestReflex: SkelVertex | null = null;
    let bestTarget: SkelEdge | null = null;
    let bestX: Coord2D = [0, 0];

    for (const e of edges) {
      if (!e.alive || !e.vStart.alive || !e.vEnd.alive) continue;
      const a = e.vStart;
      const b = e.vEnd;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const dvx = b.vel[0] - a.vel[0];
      const dvy = b.vel[1] - a.vel[1];
      const dpU = (pb[0] - pa[0]) * e.u[0] + (pb[1] - pa[1]) * e.u[1];
      const dvU = dvx * e.u[0] + dvy * e.u[1];
      if (dvU < -1e-9) {
        const dt = -dpU / dvU;
        if (dt >= -1e-7) {
          const tCand = tNow + Math.max(0, dt);
          if (tCand < bestT - 1e-8) {
            bestT = tCand;
            bestKind = 'edge';
            bestEdge = e;
          }
        }
      }
    }

    for (const v of vertices) {
      if (!v.alive || !v.isReflex) continue;
      const pv = posAt(v, tNow);
      const rvDotN = (e: SkelEdge): number => v.vel[0] * e.n[0] + v.vel[1] * e.n[1];
      for (const e of edges) {
        if (!e.alive || e === v.prevEdge || e === v.nextEdge) continue;
        if (e.vStart === v || e.vEnd === v) continue;
        const denom = rvDotN(e) - 1.0;
        if (denom >= -1e-8) continue;
        const distNow = (pv[0] - e.p0[0]) * e.n[0] + (pv[1] - e.p0[1]) * e.n[1] - tNow;
        if (distNow < -1e-4) continue;
        const dt = -distNow / denom;
        if (dt < -1e-7) continue;
        const tCand = tNow + Math.max(0, dt);
        if (tCand >= bestT - 1e-8) continue;
        const X: Coord2D = [pv[0] + Math.max(0, dt) * v.vel[0], pv[1] + Math.max(0, dt) * v.vel[1]];
        const pa = posAt(e.vStart, tCand);
        const pb = posAt(e.vEnd, tCand);
        const uA = pa[0] * e.u[0] + pa[1] * e.u[1];
        const uB = pb[0] * e.u[0] + pb[1] * e.u[1];
        const uX = X[0] * e.u[0] + X[1] * e.u[1];
        const uMin = Math.min(uA, uB) - 1e-5;
        const uMax = Math.max(uA, uB) + 1e-5;
        if (uX >= uMin && uX <= uMax) {
          bestT = tCand;
          bestKind = 'split';
          bestReflex = v;
          bestTarget = e;
          bestX = X;
        }
      }
    }

    if (bestKind === null || !Number.isFinite(bestT)) break;
    tNow = bestT;
    if (tNow > maxT) maxT = tNow;

    for (const e of edges) {
      if (e.alive) flushEdge(e, tNow);
    }

    if (bestKind === 'edge' && bestEdge) {
      const a = bestEdge.vStart;
      const b = bestEdge.vEnd;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const mid: Coord2D = [0.5 * (pa[0] + pb[0]), 0.5 * (pa[1] + pb[1])];
      if (a.prev === b.next) {
        flushEdge(a.prevEdge, tNow);
        flushEdge(b.nextEdge, tNow);
        a.alive = false;
        b.alive = false;
        a.prev.alive = false;
        bestEdge.alive = false;
        a.prevEdge.alive = false;
        b.nextEdge.alive = false;
      } else {
        const w = {
          id: vertices.length,
          pt: mid,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a.prev,
          next: b.next,
          prevEdge: a.prevEdge,
          nextEdge: b.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(w);
        a.prev.next = w;
        b.next.prev = w;
        a.prevEdge.vEnd = w;
        b.nextEdge.vStart = w;
        a.alive = false;
        b.alive = false;
        bestEdge.alive = false;
        updateVertexMotion(w);
      }
    } else if (bestKind === 'split' && bestReflex && bestTarget) {
      const v = bestReflex;
      const e = bestTarget;
      const a = e.vStart;
      const b = e.vEnd;
      const X = bestX;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      if (Math.hypot(X[0] - pa[0], X[1] - pa[1]) <= 1e-5) {
        const w1 = {
          id: vertices.length,
          pt: pa,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a.prev,
          next: v.next,
          prevEdge: a.prevEdge,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(w1);
        const w2 = {
          id: vertices.length,
          pt: pa,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: a.next,
          prevEdge: v.prevEdge,
          nextEdge: e,
          alive: true,
        } as SkelVertex;
        vertices.push(w2);
        a.prev.next = w1;
        v.next.prev = w1;
        a.prevEdge.vEnd = w1;
        v.nextEdge.vStart = w1;
        v.prev.next = w2;
        a.next.prev = w2;
        v.prevEdge.vEnd = w2;
        e.vStart = w2;
        updateVertexMotion(w1);
        updateVertexMotion(w2);
        a.alive = false;
        v.alive = false;
      } else if (Math.hypot(X[0] - pb[0], X[1] - pb[1]) <= 1e-5) {
        const w1 = {
          id: vertices.length,
          pt: pb,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b.next,
          prevEdge: v.prevEdge,
          nextEdge: b.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(w1);
        const w2 = {
          id: vertices.length,
          pt: pb,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: e.vStart,
          next: v.next,
          prevEdge: e,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(w2);
        v.prev.next = w1;
        b.next.prev = w1;
        v.prevEdge.vEnd = w1;
        b.nextEdge.vStart = w1;
        e.vStart.next = w2;
        v.next.prev = w2;
        e.vEnd = w2;
        v.nextEdge.vStart = w2;
        updateVertexMotion(w1);
        updateVertexMotion(w2);
        b.alive = false;
        v.alive = false;
      } else {
        const eRight = {
          id: edges.length,
          faceId: e.faceId,
          p0: e.p0,
          u: e.u,
          n: e.n,
          vStart: null as unknown as SkelVertex,
          vEnd: b,
          tLast: tNow,
          pStartLast: X,
          pEndLast: pb,
          alive: true,
        } as SkelEdge;
        edges.push(eRight);
        const v1 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a,
          next: v.next,
          prevEdge: e,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkelVertex;
        vertices.push(v1);
        const v2 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b,
          prevEdge: v.prevEdge,
          nextEdge: eRight,
          alive: true,
        } as SkelVertex;
        vertices.push(v2);
        a.next = v1;
        e.vEnd = v1;
        e.pEndLast = X;
        v.next.prev = v1;
        v.nextEdge.vStart = v1;
        v.prev.next = v2;
        v.prevEdge.vEnd = v2;
        eRight.vStart = v2;
        b.prev = v2;
        b.prevEdge = eRight;
        updateVertexMotion(v1);
        updateVertexMotion(v2);
        v.alive = false;
      }
    }
  }

  const faces: SkelFace[] = [];
  for (const fs of faceSlabs) {
    const slabPolys: PcPolygon[] = [];
    for (const s of fs.slabs) {
      const raw: Coord2D[] = [s.a0, s.b0, s.b1, s.a1];
      const dedup: Coord2D[] = [];
      for (const p of raw) {
        if (
          dedup.length === 0 ||
          Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 1e-7
        ) {
          dedup.push(p);
        }
      }
      if (
        dedup.length > 1 &&
        Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) <
          1e-7
      ) {
        dedup.pop();
      }
      if (dedup.length < 3 || Math.abs(ringSignedAreaLocal(dedup)) < 1e-6) continue;
      if (ringSignedAreaLocal(dedup) < 0) dedup.reverse();
      const closed: PcRing = [...dedup.map(([x, y]): PcPair => [x, y]), [dedup[0][0], dedup[0][1]]];
      slabPolys.push([closed]);
    }
    if (slabPolys.length === 0) continue;

    let merged: PcPolygon[] = slabPolys;
    if (slabPolys.length > 1) {
      try {
        merged = unionPolygons(slabPolys);
      } catch {
        merged = slabPolys;
      }
    }

    const p0World: Coord2D = [fs.p0[0] + ox, fs.p0[1] + oy];
    for (const poly of merged) {
      if (poly.length === 0 || poly[0].length < 4) continue;
      const worldRing: PcRing = ensureCCWPairRing(
        poly[0].map(([x, y]): PcPair => [x + ox, y + oy]),
      );
      if (polygonArea2D([worldRing]) <= 1e-6) continue;
      faces.push({
        poly: [worldRing],
        p0: p0World,
        n: fs.n,
      });
    }
  }

  if (faces.length === 0 || maxT <= 1e-6) return null;
  return { maxT, faces };
}

function splitHolePolygons(poly: PcPolygon): PcPolygon[] {
  if (poly.length <= 1) return [poly];
  const hole = poly[1];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly[0]) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  let hx0 = Infinity;
  let hx1 = -Infinity;
  for (const [x] of hole) {
    if (x < hx0) hx0 = x;
    if (x > hx1) hx1 = x;
  }
  const midX = 0.5 * (hx0 + hx1);
  const pad = Math.max(maxX - minX, maxY - minY, 10) + 10;
  const leftBox: PcPolygon = [
    ensureCCWPairRing([
      [minX - pad, minY - pad],
      [midX, minY - pad],
      [midX, maxY + pad],
      [minX - pad, maxY + pad],
      [minX - pad, minY - pad],
    ]),
  ];
  const rightBox: PcPolygon = [
    ensureCCWPairRing([
      [midX, minY - pad],
      [maxX + pad, minY - pad],
      [maxX + pad, maxY + pad],
      [midX, maxY + pad],
      [midX, minY - pad],
    ]),
  ];
  const out: PcPolygon[] = [];
  for (const sub of [...intersectPolygons([poly], [leftBox]), ...intersectPolygons([poly], [rightBox])]) {
    if (sub.length > 1) out.push(...splitHolePolygons(sub));
    else if (polygonArea2D(sub) > 1e-6) out.push(sub);
  }
  return out;
}

function computeCourtyardPulpettak(
  footprint: PcPolygon,
): { readonly pieces: readonly SkelFace[]; readonly maxOuterD: number } | null {
  if (footprint.length === 0) return null;
  const outerSkel = computeStraightSkeleton([footprint[0]]);
  if (!outerSkel) return null;

  const pieces: SkelFace[] = [];
  let maxOuterD = 0;
  for (const f of outerSkel.faces) {
    for (const inter of intersectPolygons([f.poly], [footprint])) {
      for (const simple of splitHolePolygons(inter)) {
        if (polygonArea2D(simple) <= 1e-6) continue;
        pieces.push({ poly: simple, p0: f.p0, n: f.n });
        for (const [x, y] of simple[0]) {
          const d = (x - f.p0[0]) * f.n[0] + (y - f.p0[1]) * f.n[1];
          if (d > maxOuterD) maxOuterD = d;
        }
      }
    }
  }
  if (pieces.length === 0 || maxOuterD <= 1e-6) return null;
  return { pieces, maxOuterD };
}

function resolveCourtyardSpan(footprint: PcPolygon, roofForm: SurroundingRoofForm): number {
  if (roofForm === 'pulpettak') {
    const pData = computeCourtyardPulpettak(footprint);
    if (pData && pData.maxOuterD > 0.25) return pData.maxOuterD;
  }
  const skel = computeStraightSkeleton(footprint);
  if (skel && skel.maxT > 0.25) return skel.maxT;
  return principalMrrFrame(footprint).halfW;
}

function buildRoofFacesForBuilding(
  footprint: PcPolygon,
  roofForm: SurroundingRoofForm,
  eavesZ: number,
  ridgeZ: number,
  frame: MrrFrame,
): Polygon3D[] {
  if (roofForm === 'platt' || ridgeZ <= eavesZ + 1e-4) {
    return [stripZPolygon(footprint, ridgeZ)];
  }
  const rise = ridgeZ - eavesZ;

  if (footprint.length > 1) {
    if (roofForm === 'pulpettak') {
      const pData = computeCourtyardPulpettak(footprint);
      if (pData) {
        const slope = rise / Math.max(pData.maxOuterD, 1e-6);
        return pData.pieces.map((piece) =>
          applyZFnToPolygon(piece.poly, (x, y) => {
            const d = Math.max(0, (x - piece.p0[0]) * piece.n[0] + (y - piece.p0[1]) * piece.n[1]);
            return Math.min(ridgeZ, eavesZ + slope * d);
          }),
        );
      }
    }
    const skel = computeStraightSkeleton(footprint);
    if (skel) {
      const slope = rise / Math.max(skel.maxT, 1e-6);
      return skel.faces.map((face) =>
        applyZFnToPolygon(face.poly, (x, y) => {
          const d = Math.max(0, (x - face.p0[0]) * face.n[0] + (y - face.p0[1]) * face.n[1]);
          return Math.min(ridgeZ, eavesZ + slope * d);
        }),
      );
    }
    return [stripZPolygon(footprint, ridgeZ)];
  }

  const extent = 2 * (frame.halfL + frame.halfW) + 20;

  if (roofForm === 'pulpettak') {
    const shedZ = (x: number, y: number): number => {
      const [, v] = xyToUv(x, y, frame);
      const frac = Math.max(0, Math.min(1, (v + frame.halfW) / Math.max(2 * frame.halfW, 1e-6)));
      return eavesZ + rise * frac;
    };
    return [applyZFnToPolygon(footprint, shedZ)];
  }

  if (roofForm === 'valmat') {
    const r = Math.max(0, frame.halfL - frame.halfW);
    const slope = rise / Math.max(frame.halfW, 1e-6);
    const makePoly = (pts: readonly Coord2D[]): PcPolygon => [
      ensureCCWPairRing([...pts, pts[0]].map(([x, y]): PcPair => [x, y])),
    ];
    const sectors: PcPolygon[] = [
      makePoly([
        uvToXy(-r, 0, frame),
        uvToXy(r, 0, frame),
        uvToXy(r + extent, extent, frame),
        uvToXy(-r - extent, extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0, frame),
        uvToXy(-r, 0, frame),
        uvToXy(-r - extent, -extent, frame),
        uvToXy(r + extent, -extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0, frame),
        uvToXy(r + extent, -extent, frame),
        uvToXy(r + extent, extent, frame),
      ]),
      makePoly([
        uvToXy(-r, 0, frame),
        uvToXy(-r - extent, extent, frame),
        uvToXy(-r - extent, -extent, frame),
      ]),
    ];
    const valmatZ = (x: number, y: number, idx: number): number => {
      const [u, v] = xyToUv(x, y, frame);
      let d = 0;
      if (idx === 0) d = Math.max(0, v);
      else if (idx === 1) d = Math.max(0, -v);
      else if (idx === 2) d = Math.max(0, u - r);
      else d = Math.max(0, -r - u);
      return Math.max(eavesZ, ridgeZ - slope * d);
    };
    const faces: Polygon3D[] = [];
    for (let idx = 0; idx < sectors.length; idx++) {
      const pieces = intersectPolygons([footprint], [sectors[idx]]);
      for (const sub of pieces) {
        faces.push(applyZFnToPolygon(sub, (x, y) => valmatZ(x, y, idx)));
      }
    }
    if (faces.length > 0) return faces;
  }

  // Default: sadeltak
  const slope = rise / Math.max(frame.halfW, 1e-6);
  const gableZ = (x: number, y: number): number => {
    const [, v] = xyToUv(x, y, frame);
    return Math.max(eavesZ, ridgeZ - slope * Math.abs(v));
  };
  const posHalf = rectPolyFromUv(-extent, extent, 0, extent, frame);
  const negHalf = rectPolyFromUv(-extent, extent, -extent, 0, frame);
  const facesGable: Polygon3D[] = [];
  for (const half of [posHalf, negHalf]) {
    for (const sub of intersectPolygons([footprint], [half])) {
      facesGable.push(applyZFnToPolygon(sub, gableZ));
    }
  }
  if (facesGable.length === 0) {
    facesGable.push(applyZFnToPolygon(footprint, gableZ));
  }
  return facesGable;
}

/**
 * Build watertight vertical walls from `baseZ` up to the exact roof perimeter edges
 * so walls, gable triangles, and roof faces meet 1-to-1 with zero gaps or floating corners.
 */
function buildWallsToRoof3d(
  footprint: PcPolygon,
  roofFaces: readonly Polygon3D[],
  baseZ: number,
  fallbackTopZ: number,
): Polygon3D[] {
  interface RoofEdgePt {
    readonly a: Coord3D;
    readonly b: Coord3D;
  }
  const roofBoundaryPts: Coord3D[] = [];
  const roofEdges: RoofEdgePt[] = [];
  for (const face of roofFaces) {
    for (const ring of face) {
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i];
        const b = ring[i + 1];
        roofBoundaryPts.push(a);
        roofEdges.push({ a, b });
      }
    }
  }

  const evalPointTopZ = (x: number, y: number): number => {
    let bestD = Infinity;
    let bestZ = fallbackTopZ;
    for (const edge of roofEdges) {
      const dx = edge.b[0] - edge.a[0];
      const dy = edge.b[1] - edge.a[1];
      const lenSq = dx * dx + dy * dy;
      const t =
        lenSq > 1e-12
          ? Math.max(0, Math.min(1, ((x - edge.a[0]) * dx + (y - edge.a[1]) * dy) / lenSq))
          : 0;
      const qx = edge.a[0] + t * dx;
      const qy = edge.a[1] + t * dy;
      const d = Math.hypot(x - qx, y - qy);
      if (d < bestD) {
        bestD = d;
        bestZ = edge.a[2] + t * (edge.b[2] - edge.a[2]);
        if (d <= 1e-5) break;
      }
    }
    return Math.max(baseZ + 0.05, bestZ);
  };

  const walls: Polygon3D[] = [];
  for (const ring of footprint) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a2 = ring[i];
      const b2 = ring[i + 1];
      const ex = b2[0] - a2[0];
      const ey = b2[1] - a2[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-5) continue;

      const za = evalPointTopZ(a2[0], a2[1]);
      const zb = evalPointTopZ(b2[0], b2[1]);

      // Collect any intermediate roof vertices lying on segment a2 -> b2
      const mids: Array<{ t: number; pt: Coord3D }> = [];
      for (const rp of roofBoundaryPts) {
        const px = rp[0] - a2[0];
        const py = rp[1] - a2[1];
        const t = (px * ex + py * ey) / (len * len);
        if (t <= 1e-4 || t >= 1 - 1e-4) continue;
        const projX = a2[0] + t * ex;
        const projY = a2[1] + t * ey;
        if (Math.hypot(rp[0] - projX, rp[1] - projY) <= 1e-3) {
          if (!mids.some((m) => Math.abs(m.t - t) <= 1e-4)) {
            mids.push({ t, pt: [projX, projY, Math.max(baseZ + 0.05, rp[2])] });
          }
        }
      }
      mids.sort((m1, m2) => m1.t - m2.t);

      const wallRing: Coord3D[] = [
        [a2[0], a2[1], baseZ],
        [b2[0], b2[1], baseZ],
        [b2[0], b2[1], zb],
      ];
      for (let m = mids.length - 1; m >= 0; m--) {
        wallRing.push(mids[m].pt);
      }
      wallRing.push([a2[0], a2[1], za], [a2[0], a2[1], baseZ]);
      walls.push([wallRing]);
    }
  }
  return walls;
}

function buildBottomCap3d(footprint: PcPolygon, baseZ: number): Polygon3D[] {
  // Reverse rings relative to top so normal faces downward (0, 0, -1)
  return [
    footprint.map((ring) => [...ring].reverse().map(([x, y]): Coord3D => [x, y, baseZ])),
  ];
}

function buildBuildingSolidFromFootprint(
  footprint: PcPolygon,
  baseZ: number,
  eavesZ: number,
  ridgeZ: number,
  roofForm: SurroundingRoofForm,
  ridgeFrame: MrrFrame,
): {
  readonly roof3d: Polygon3D[];
  readonly walls3d: Polygon3D[];
  readonly bottom3d: Polygon3D[];
  readonly faces3d: Polygon3D[];
} {
  const roof3d = buildRoofFacesForBuilding(footprint, roofForm, eavesZ, ridgeZ, ridgeFrame);
  const walls3d = buildWallsToRoof3d(footprint, roof3d, baseZ, eavesZ);
  const bottom3d = buildBottomCap3d(footprint, baseZ);
  return {
    roof3d,
    walls3d,
    bottom3d,
    faces3d: [...walls3d, ...roof3d, ...bottom3d],
  };
}

function mapRoofTypeToSurroundingForm(roofType: RoofType): SurroundingRoofForm {
  if (roofType === 'platt' || roofType === 'sadeltak' || roofType === 'valmat' || roofType === 'pulpettak') {
    return roofType;
  }
  return 'platt';
}

function parseFeatureRoofForm(props: FeatureProperties): SurroundingRoofForm | null {
  const raw = String(props.takform ?? props.roof_type ?? props.roofForm ?? '')
    .trim()
    .toLowerCase();
  if (!raw) return null;
  if (raw.includes('platt')) return 'platt';
  if (raw.includes('pulpet')) return 'pulpettak';
  if (raw.includes('valm')) return 'valmat';
  if (raw.includes('sadel')) return 'sadeltak';
  return null;
}

function parseFeatureRoofPitch(props: FeatureProperties): number | null {
  for (const key of ['takvinkel', 'roof_pitch_deg', 'roofPitchDeg', 'pitch']) {
    const val = props[key];
    if (val !== null && val !== undefined && val !== '') {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0 && n <= 60) return Math.min(45, n);
    }
  }
  return null;
}

function transformPolygon3DToLocal(
  poly3: Polygon3D,
  frame: ModelFrame,
  zShift = 0,
): Polygon3D {
  return poly3.map((ring) =>
    ring.map(([e, n, z]): Coord3D => {
      const [lx, ly] = worldToModelLocal2D(e, n, frame);
      return [lx, ly, z + zShift];
    }),
  );
}

function toPolygon2D(poly: PcPolygon): Polygon2D {
  return poly.map((ring) => ring.map(([x, y]): Coord2D => [x, y]));
}

export function listSurroundingBuildingSummaries(
  gkBuildingFeatures: readonly EngineFeature[],
  frame: ModelFrame,
  cfg: PhysicalModelConfig,
  solOverrides?: ShadowOverrides,
): SurroundingBuildingSummary[] {
  const specs: ExistingBuildingSpec[] = extractExistingBuildings(gkBuildingFeatures, solOverrides ?? {});
  const out: SurroundingBuildingSummary[] = [];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const feat = gkBuildingFeatures[i];
    const ov = cfg.buildingOverrides[spec.id];
    const demolished = ov?.demolished !== undefined ? ov.demolished : spec.demolished;
    const roofForm: SurroundingRoofForm =
      ov?.roofForm ?? (feat ? parseFeatureRoofForm(feat.properties) : null) ?? 'sadeltak';
    const rawPitch =
      ov?.roofPitchDeg ??
      (feat ? parseFeatureRoofPitch(feat.properties) : null) ??
      (roofForm === 'platt' ? 0 : roofForm === 'pulpettak' ? 15 : 22);
    const roofPitchDeg = roofForm === 'platt' ? 0 : Math.max(0, Math.min(45, rawPitch));
    const ridgeMode: RidgeMode = ov?.ridgeMode ?? 'auto';
    const ridgeAngleDeg = ov?.ridgeAngleDeg ?? 0;
    const hasModelOverride =
      ov?.heightM !== undefined && Number.isFinite(ov.heightM) && ov.heightM > 0;
    const heightM = Math.max(
      0.5,
      hasModelOverride ? (ov?.heightM ?? spec.heightM) : (spec.heightM ?? DEFAULT_EXISTING_BUILDING_HEIGHT_M),
    );
    const isDefaultHeight = hasModelOverride ? false : spec.isDefaultHeight;
    const heightSource: ExistingBuildingHeightSource = hasModelOverride ? 'override' : spec.heightSource;

    let inFrame = false;
    for (const poly of spec.polygons) {
      if (clipPolygonToModelFrame(poly, frame, 'world').length > 0) {
        inFrame = true;
        break;
      }
    }

    out.push({
      id: spec.id,
      label: `B${i + 1}`,
      defaultHeightM: spec.heightM,
      heightM,
      isDefaultHeight,
      isAssumedHeight: isDefaultHeight,
      heightSource,
      roofForm,
      roofPitchDeg,
      ridgeMode,
      ridgeAngleDeg,
      demolished,
      inFrame,
    });
  }
  return out;
}

export function buildPhysicalModelBuildings(
  planLayers: Pick<
    PlanLayersMap,
    'anvandningsomrade' | 'egenskapsomrade' | 'planomrade' | 'egenskapspunkt'
  >,
  gkBuildingFeatures: readonly EngineFeature[],
  terrainGrid: TerrainHeightSampler | null | undefined,
  cfg: PhysicalModelConfig,
  solOverrides?: ShadowOverrides,
): PhysicalModelBuildingMesh[] {
  const frame = computeModelFrame(planLayers, cfg, gkBuildingFeatures);
  const sockelDepthM = Math.max(0.2, Number.isFinite(cfg.sockelDepthM) ? cfg.sockelDepthM : 2);
  const centerGroundZ = terrainGrid ? terrainGrid.sampleZ(0, 0) : 0;
  const fallbackZ = Number.isFinite(centerGroundZ) ? centerGroundZ : 0;

  // Build synthetic grundkarta_hojd points from terrainGrid if available so build3dEnvelope
  // resolves realistic ground elevations even when egenskapspunkt lacks hojd_rh2000.
  const synthHeightPts: EngineFeature[] = [];
  if (terrainGrid) {
    const steps = 6;
    const [minX, minY, maxX, maxY] = frame.localBoundsM;
    for (let ix = 0; ix <= steps; ix++) {
      const lx = minX + ((maxX - minX) * ix) / steps;
      for (let iy = 0; iy <= steps; iy++) {
        const ly = minY + ((maxY - minY) * iy) / steps;
        const z = terrainGrid.sampleZ(lx, ly);
        if (!Number.isFinite(z)) continue;
        const [e, n] = modelLocalToWorld2D(lx, ly, frame);
        synthHeightPts.push({
          fid: null,
          geometry: { type: 'Point', coordinates: [e, n, z] },
          properties: { hojd_m: z },
        });
      }
    }
  }

  const env = build3dEnvelope(
    {
      planomrade: planLayers.planomrade,
      anvandningsomrade: planLayers.anvandningsomrade,
      egenskapsomrade: planLayers.egenskapsomrade,
      egenskapspunkt: planLayers.egenskapspunkt,
      grundkarta_hojd: synthHeightPts,
    },
    {
      defaultGroundZ: fallbackZ,
      includeGables: true,
      includeUnderMark: false,
    },
  );

  // Group envelope3d features into proposal buildings (facade + matching roof)
  interface PropGroup {
    sourceId: string;
    footprintWorld: PcPolygon;
    facadeProps: FeatureProperties;
    roofFeats: Envelope3DFeature[];
  }
  const propGroups: PropGroup[] = [];
  const roofPool: Envelope3DFeature[] = [];

  for (const feat of env.features) {
    if (feat.properties.part_type === 'roof') {
      roofPool.push(feat);
    }
  }

  for (const feat of env.features) {
    const pType = feat.properties.part_type;
    if (pType !== 'facade' && pType !== 'korsmark_accessory') continue;
    const polys = extractPolygons2D(feat.geometry);
    if (polys.length === 0) continue;
    for (const poly of polys) {
      const [rx, ry] = representativePoint2D(poly);
      const matchedRoofs =
        pType === 'facade'
          ? roofPool.filter((rf) => {
              if (rf.properties.source_anvandning_uuid !== feat.properties.source_anvandning_uuid) {
                return false;
              }
              const rPolys = extractPolygons2D(rf.geometry);
              return rPolys.some((rp) => {
                const [crx, cry] = polygonCentroid2D(rp);
                return pointInPolygon2D(crx, cry, poly) || pointInPolygon2D(rx, ry, rp);
              });
            })
          : [];
      propGroups.push({
        sourceId: feat.properties.objekt_uuid || feat.properties.source_anvandning_uuid,
        footprintWorld: poly,
        facadeProps: feat.properties,
        roofFeats: matchedRoofs,
      });
    }
  }

  const meshes: PhysicalModelBuildingMesh[] = [];
  let proposalCounter = 0;

  for (const grp of propGroups) {
    const clippedPolys = clipPolygonToModelFrame(grp.footprintWorld, frame, 'world');
    if (clippedPolys.length === 0) continue;

    for (const localPoly2d of clippedPolys) {
      const pcLocal = sanitizePolygon2D(localPoly2d);
      if (!pcLocal || polygonArea2D(pcLocal) <= 0.05) continue;

      proposalCounter += 1;
      const label = `P${proposalCounter}`;
      const id = `proposal_${proposalCounter}`;
      const stats = sampleFootprintTerrainStats(pcLocal, terrainGrid, fallbackZ);

      const envGroundZ = Number(grp.facadeProps.ground_z_rh2000 ?? fallbackZ);
      const zShift = terrainGrid ? stats.meanZ - envGroundZ : 0;

      const roofForm = mapRoofTypeToSurroundingForm(grp.facadeProps.roof_type as RoofType);
      const roofPitchDeg = Number(grp.facadeProps.roof_pitch_deg ?? 0);
      const envBaseZ = Number(grp.facadeProps.base_z_m ?? envGroundZ) + zShift;
      const envTopZ = Number(grp.facadeProps.top_z_m ?? envGroundZ + 9) + zShift;
      const ridgeZRaw =
        grp.roofFeats.length > 0
          ? Math.max(...grp.roofFeats.map((r) => Number(r.properties.top_z_m ?? envTopZ) + zShift))
          : envTopZ;

      const baseZ = Math.min(envBaseZ, stats.minZ - sockelDepthM);
      const ridgeZ = Math.max(baseZ + 0.5, ridgeZRaw);
      const eavesZ =
        roofForm === 'platt' || roofPitchDeg <= 0
          ? ridgeZ
          : Math.max(baseZ + 0.5, Math.min(ridgeZ, envTopZ));

      const heightM = Math.max(0.5, ridgeZ - stats.meanZ);
      const wasClipped = clippedPolys.length > 1 || Math.abs(polygonArea2D(pcLocal) - polygonArea2D(grp.footprintWorld)) > 0.5;

      let roof3d: Polygon3D[];
      let walls3d: Polygon3D[];
      let bottom3d: Polygon3D[];
      let faces3d: Polygon3D[];

      if (!wasClipped && grp.roofFeats.length > 0 && roofForm !== 'platt') {
        const transformedRoofs: Polygon3D[] = [];
        for (const rf of grp.roofFeats) {
          if (rf.geometry?.type === 'MultiPolygonZ') {
            for (const p3 of rf.geometry.coordinates) {
              transformedRoofs.push(transformPolygon3DToLocal(p3, frame, zShift));
            }
          }
        }
        if (transformedRoofs.length > 0) {
          roof3d = transformedRoofs;
          walls3d = buildWallsToRoof3d(pcLocal, roof3d, baseZ, eavesZ);
          bottom3d = buildBottomCap3d(pcLocal, baseZ);
          faces3d = [...walls3d, ...roof3d, ...bottom3d];
        } else {
          const solid = buildBuildingSolidFromFootprint(
            pcLocal,
            baseZ,
            eavesZ,
            ridgeZ,
            roofForm,
            principalMrrFrame(pcLocal),
          );
          ({ roof3d, walls3d, bottom3d, faces3d } = solid);
        }
      } else {
        const solid = buildBuildingSolidFromFootprint(
          pcLocal,
          baseZ,
          eavesZ,
          ridgeZ,
          roofForm,
          principalMrrFrame(pcLocal),
        );
        ({ roof3d, walls3d, bottom3d, faces3d } = solid);
      }

      meshes.push({
        id,
        sourceId: grp.sourceId || id,
        label,
        kind: 'proposal',
        footprintLocalM: toPolygon2D(pcLocal),
        terrainMinZ: roundTo(stats.minZ, 3),
        terrainMeanZ: roundTo(stats.meanZ, 3),
        terrainMaxZ: roundTo(stats.maxZ, 3),
        baseZ: roundTo(baseZ, 3),
        eavesZ: roundTo(eavesZ, 3),
        ridgeZ: roundTo(ridgeZ, 3),
        heightM: roundTo(heightM, 3),
        isDefaultHeight: false,
        isAssumedHeight: false,
        heightSource: 'attribute',
        roofForm,
        roofPitchDeg: roundTo(roofPitchDeg, 2),
        ridgeMode: 'auto',
        ridgeAngleDeg: 0,
        faces3d,
        walls3d,
        roof3d,
        bottom3d,
      });
    }
  }

  // Build surrounding buildings from grundkarta features
  const existingSpecs = extractExistingBuildings(gkBuildingFeatures, solOverrides ?? {});
  let surroundingCounter = 0;

  for (let i = 0; i < existingSpecs.length; i++) {
    const spec = existingSpecs[i];
    const feat = gkBuildingFeatures[i];
    const ov = cfg.buildingOverrides[spec.id];
    const demolished = ov?.demolished !== undefined ? ov.demolished : spec.demolished;
    if (demolished) continue;

    const roofForm: SurroundingRoofForm =
      ov?.roofForm ?? (feat ? parseFeatureRoofForm(feat.properties) : null) ?? 'sadeltak';
    const rawPitch =
      ov?.roofPitchDeg ??
      (feat ? parseFeatureRoofPitch(feat.properties) : null) ??
      (roofForm === 'platt' ? 0 : roofForm === 'pulpettak' ? 15 : 22);
    const roofPitchDeg = roofForm === 'platt' ? 0 : Math.max(0, Math.min(45, rawPitch));
    const ridgeMode: RidgeMode = ov?.ridgeMode ?? 'auto';
    const ridgeAngleDeg = Number.isFinite(ov?.ridgeAngleDeg) ? (ov?.ridgeAngleDeg ?? 0) : 0;
    const hasModelOverride =
      ov?.heightM !== undefined && Number.isFinite(ov.heightM) && ov.heightM > 0;
    const heightM = Math.max(
      0.5,
      hasModelOverride ? (ov?.heightM ?? spec.heightM) : spec.heightM,
    );
    const isDefaultHeight = hasModelOverride ? false : spec.isDefaultHeight;
    const heightSource: ExistingBuildingHeightSource = hasModelOverride ? 'override' : spec.heightSource;

    const clippedPieces: PcPolygon[] = [];
    for (const polyWorld of spec.polygons) {
      for (const clipped of clipPolygonToModelFrame(polyWorld, frame, 'world')) {
        const clean = sanitizePolygon2D(clipped);
        if (clean && polygonArea2D(clean) > 0.05) {
          clippedPieces.push(clean);
        }
      }
    }
    if (clippedPieces.length === 0) continue;

    for (let pIdx = 0; pIdx < clippedPieces.length; pIdx++) {
      const pcLocal = clippedPieces[pIdx];
      surroundingCounter += 1;
      const label = `B${surroundingCounter}`;
      const meshId = clippedPieces.length === 1 ? spec.id : `${spec.id}#${pIdx + 1}`;
      const stats = sampleFootprintTerrainStats(pcLocal, terrainGrid, fallbackZ);

      // Anchor flat bottom firmly below lowest terrain point under the footprint,
      // and measure building height cleanly from mean ground level without slope inflation.
      const baseZ = stats.minZ - sockelDepthM;
      const eavesZ = stats.meanZ + heightM;
      const ridgeFrame = resolveRidgeFrame(pcLocal, ridgeMode, ridgeAngleDeg);

      let rise = 0;
      if (roofForm !== 'platt' && roofPitchDeg > 0) {
        const spanHalfW =
          pcLocal.length > 1
            ? resolveCourtyardSpan(pcLocal, roofForm)
            : roofForm === 'pulpettak'
              ? 2 * ridgeFrame.halfW
              : ridgeFrame.halfW;
        const rawRise = Math.tan((roofPitchDeg * Math.PI) / 180) * Math.max(spanHalfW, 0.5);
        const capRise = Math.max(12, spanHalfW * 1.1);
        rise = Math.min(rawRise, capRise);
      }
      const ridgeZ = eavesZ + rise;

      const solid = buildBuildingSolidFromFootprint(
        pcLocal,
        baseZ,
        eavesZ,
        ridgeZ,
        roofForm,
        ridgeFrame,
      );

      meshes.push({
        id: meshId,
        sourceId: spec.id,
        label,
        kind: 'surrounding',
        footprintLocalM: toPolygon2D(pcLocal),
        terrainMinZ: roundTo(stats.minZ, 3),
        terrainMeanZ: roundTo(stats.meanZ, 3),
        terrainMaxZ: roundTo(stats.maxZ, 3),
        baseZ: roundTo(baseZ, 3),
        eavesZ: roundTo(eavesZ, 3),
        ridgeZ: roundTo(ridgeZ, 3),
        heightM: roundTo(heightM, 3),
        isDefaultHeight,
        isAssumedHeight: isDefaultHeight,
        heightSource,
        roofForm,
        roofPitchDeg: roundTo(roofPitchDeg, 2),
        ridgeMode,
        ridgeAngleDeg: roundTo(ridgeAngleDeg, 2),
        faces3d: solid.faces3d,
        walls3d: solid.walls3d,
        roof3d: solid.roof3d,
        bottom3d: solid.bottom3d,
      });
    }
  }

  return meshes;
}
