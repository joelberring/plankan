/**
 * Physical model frame computation, world <-> model-local <-> sheet-mm transforms,
 * and rectangle clipping against `ModelFrame`.
 */

import polygonClipping, {
  type Pair as PcPair,
  type Polygon as PcPolygon,
} from 'polygon-clipping';
import { polygonArea2D } from '../envelope3d';
import { sanitizePolygon2D } from '../shadows';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  PlanLayersMap,
  Polygon2D,
  Ring2D,
} from '../types';
import { roundTo, type ModelFrame, type PhysicalModelConfig } from './types';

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
