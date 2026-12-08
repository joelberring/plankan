/**
 * Accumulated solar hours grid ("Soltimmeskarta") over open plan area (`planomrade`).
 *
 * Evaluates Boverket's courtyard / preschool yard guideline (>= 5 h direct sunlight)
 * using exact NOAA/Meeus solar positions (`sol.ts`) and 3D building ray occlusion,
 * strictly excluding `under_mark` volumes from building footprints and shadow casting.
 *
 * Pure TypeScript, zero DOM imports, zero `any`.
 */

import type { Pair as PcPair, Polygon as PcPolygon } from 'polygon-clipping';
import { extractPolygons2D, pointInPolygon2D } from './envelope3d';
import {
  extractExistingBuildings,
  inferGroundZ,
  type ExistingBuildingSpec,
  type ShadowOverrides,
} from './shadows';
import { solpositionUtcRad, stockholmLocalToUtc } from './sol';
import type { Envelope3DResult } from './envelope3d';
import type { EngineFeature, EngineGeometry, PlanLayersMap } from './types';

export interface SunHoursOptions {
  readonly dateIso: string;
  readonly startHour?: number;
  readonly endHour?: number;
  readonly stepMinutes?: number;
  readonly gridStepM?: number;
  readonly thresholdHours?: number;
  readonly existingBuildings?: readonly ExistingBuildingSpec[];
  readonly existingBuildingFeatures?: readonly EngineFeature[];
  readonly overrides?: ShadowOverrides;
}

export interface SunHoursGridResult {
  readonly bbox: readonly [number, number, number, number];
  readonly cols: number;
  readonly rows: number;
  readonly stepM: number;
  readonly cells: Float32Array;
  readonly maxHours: number;
  readonly openAreaM2: number;
  readonly areaGe5hM2: number;
  readonly shareGe5hPct: number;
  readonly thresholdHours: number;
  readonly dateIso: string;
}

const MAX_GRID_CELLS = 4000;

interface PolyWithBbox {
  readonly poly: PcPolygon;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

interface ShadowPrism {
  readonly polys: readonly PolyWithBbox[];
  readonly baseZ: number;
  readonly topZ: number;
}

type Pt3 = readonly [number, number, number];
type Poly3 = readonly (readonly Pt3[])[];

interface ShadowFace3D {
  readonly polys3: readonly Poly3[];
}

function polyBbox(poly: PcPolygon): PolyWithBbox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const outer = poly[0] ?? [];
  for (const [x, y] of outer) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { poly, minX, minY, maxX, maxY };
}

function pointInPolyBbox(x: number, y: number, pb: PolyWithBbox): boolean {
  if (x < pb.minX || x > pb.maxX || y < pb.minY || y > pb.maxY) return false;
  return pointInPolygon2D(x, y, pb.poly);
}

function segmentsIntersect2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const abx = bx - ax;
  const aby = by - ay;
  const cdx = dx - cx;
  const cdy = dy - cy;
  const denom = abx * cdy - aby * cdx;
  if (Math.abs(denom) <= 1e-12) return false;
  const acx = cx - ax;
  const acy = cy - ay;
  const t = (acx * cdy - acy * cdx) / denom;
  if (t < -1e-9 || t > 1 + 1e-9) return false;
  const u = (acx * aby - acy * abx) / denom;
  return u >= -1e-9 && u <= 1 + 1e-9;
}

function segmentIntersectsPoly(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  pb: PolyWithBbox,
): boolean {
  const sMinX = ax < bx ? ax : bx;
  const sMaxX = ax > bx ? ax : bx;
  const sMinY = ay < by ? ay : by;
  const sMaxY = ay > by ? ay : by;
  if (sMaxX < pb.minX || sMinX > pb.maxX || sMaxY < pb.minY || sMinY > pb.maxY) {
    return false;
  }
  if (pointInPolygon2D(ax, ay, pb.poly) || pointInPolygon2D(bx, by, pb.poly)) {
    return true;
  }
  for (const ring of pb.poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const p0 = ring[i];
      const p1 = ring[i + 1];
      if (segmentsIntersect2D(ax, ay, bx, by, p0[0], p0[1], p1[0], p1[1])) {
        return true;
      }
    }
  }
  return false;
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

function projectFaceTo2DBbox(
  poly3: Poly3,
  z0: number,
  rx: number,
  ry: number,
): PolyWithBbox | null {
  const rings: PcPolygon = [];
  for (const ring3 of poly3) {
    if (ring3.length < 4) continue;
    const ring2: PcPair[] = [];
    for (const [x, y, z] of ring3) {
      const dz = z > z0 ? z - z0 : 0.0;
      ring2.push([x + rx * dz, y + ry * dz]);
    }
    if (ring2.length >= 4) rings.push(ring2);
  }
  if (rings.length === 0) return null;
  return polyBbox(rings);
}

function resolveAdaptiveStep(
  spanW: number,
  spanH: number,
  requestedStep?: number,
): number {
  const area = Math.max(1.0, spanW * spanH);
  let step: number;
  if (requestedStep !== undefined && Number.isFinite(requestedStep) && requestedStep > 0) {
    step = requestedStep;
  } else {
    const raw = Math.sqrt(area / 3600);
    step = Math.max(1.5, Math.min(4.0, Math.round(raw * 4) / 4));
  }
  let cols = Math.max(1, Math.ceil(spanW / step));
  let rows = Math.max(1, Math.ceil(spanH / step));
  if (cols * rows > MAX_GRID_CELLS) {
    step = Math.max(step, Math.sqrt(area / 3800));
    cols = Math.max(1, Math.ceil(spanW / step));
    rows = Math.max(1, Math.ceil(spanH / step));
    while (cols * rows > MAX_GRID_CELLS) {
      step *= 1.05;
      cols = Math.max(1, Math.ceil(spanW / step));
      rows = Math.max(1, Math.ceil(spanH / step));
    }
  }
  return Math.round(step * 1000) / 1000;
}

export function computeSunHoursGrid(
  layers: Pick<PlanLayersMap, 'planomrade' | 'anvandningsomrade'>,
  envelope: Envelope3DResult,
  latDeg: number,
  lonDeg: number,
  opts: SunHoursOptions,
): SunHoursGridResult {
  const dateIso = opts.dateIso;
  const startHour = opts.startHour ?? 7;
  const endHour = opts.endHour ?? 19;
  const stepMinutes = Math.max(1, opts.stepMinutes ?? 30);
  const thresholdHours = opts.thresholdHours ?? 5.0;

  const planPolysRaw =
    layers.planomrade.length > 0
      ? layers.planomrade.flatMap((f) => extractPolygons2D(f.geometry))
      : layers.anvandningsomrade.flatMap((f) => extractPolygons2D(f.geometry));

  if (planPolysRaw.length === 0) {
    return {
      bbox: [0, 0, 0, 0],
      cols: 0,
      rows: 0,
      stepM: 2.0,
      cells: new Float32Array(0),
      maxHours: 0,
      openAreaM2: 0,
      areaGe5hM2: 0,
      shareGe5hPct: 0,
      thresholdHours,
      dateIso,
    };
  }

  const planPolys = planPolysRaw.map(polyBbox);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pb of planPolys) {
    if (pb.minX < minX) minX = pb.minX;
    if (pb.minY < minY) minY = pb.minY;
    if (pb.maxX > maxX) maxX = pb.maxX;
    if (pb.maxY > maxY) maxY = pb.maxY;
  }

  const spanW = Math.max(1.0, maxX - minX);
  const spanH = Math.max(1.0, maxY - minY);
  const stepM = resolveAdaptiveStep(spanW, spanH, opts.gridStepM);
  const cols = Math.max(1, Math.ceil(spanW / stepM));
  const rows = Math.max(1, Math.ceil(spanH / stepM));

  const groundZ = inferGroundZ(envelope.features, opts.overrides?.groundZ);

  const existingBuildings =
    opts.existingBuildings ??
    extractExistingBuildings(opts.existingBuildingFeatures ?? [], opts.overrides);

  // Building footprints to exclude from open area: ONLY above-ground proposed & non-demolished existing.
  // Never exclude `under_mark` parts!
  const footprintPolys: PolyWithBbox[] = [];
  const prisms: ShadowPrism[] = [];
  const faces3d: ShadowFace3D[] = [];

  for (const b of existingBuildings) {
    if (b.demolished) continue;
    const pbs = b.polygons.map(polyBbox);
    footprintPolys.push(...pbs);
    if (b.heightM > 1e-6) {
      prisms.push({
        polys: pbs,
        baseZ: groundZ,
        topZ: groundZ + b.heightM,
      });
    }
  }

  for (const feat of envelope.features) {
    const pt = String(feat.properties.part_type ?? 'facade');
    if (pt === 'under_mark') continue;

    if (pt === 'facade' || pt === 'korsmark_accessory') {
      const pbs = extractPolygons2D(feat.geometry).map(polyBbox);
      footprintPolys.push(...pbs);
    }

    const baseZ = Number(feat.properties.base_z_m ?? groundZ);
    const ext = Number(feat.properties.extrusion_m ?? 0.0);
    if (ext > 0.0) {
      const pbs = extractPolygons2D(feat.geometry).map(polyBbox);
      if (pbs.length > 0 && baseZ + ext > groundZ + 1e-6) {
        prisms.push({
          polys: pbs,
          baseZ,
          topZ: baseZ + ext,
        });
      }
    } else {
      const polys3 = extractPoly3List(feat.geometry);
      if (polys3.length > 0) {
        faces3d.push({ polys3 });
      }
    }
  }

  const totalCells = rows * cols;
  const cells = new Float32Array(totalCells);
  cells.fill(-1);

  const openCellIdx: number[] = [];
  const openXs: number[] = [];
  const openYs: number[] = [];

  for (let r = 0; r < rows; r++) {
    const py = minY + (r + 0.5) * stepM;
    for (let c = 0; c < cols; c++) {
      const px = minX + (c + 0.5) * stepM;
      let inPlan = false;
      for (let i = 0; i < planPolys.length; i++) {
        if (pointInPolyBbox(px, py, planPolys[i])) {
          inPlan = true;
          break;
        }
      }
      if (!inPlan) continue;

      let inBuilding = false;
      for (let i = 0; i < footprintPolys.length; i++) {
        if (pointInPolyBbox(px, py, footprintPolys[i])) {
          inBuilding = true;
          break;
        }
      }
      if (inBuilding) continue;

      const idx = r * cols + c;
      cells[idx] = 0;
      openCellIdx.push(idx);
      openXs.push(px);
      openYs.push(py);
    }
  }

  const openCount = openCellIdx.length;
  if (openCount === 0) {
    return {
      bbox: [minX, minY, minX + cols * stepM, minY + rows * stepM],
      cols,
      rows,
      stepM,
      cells,
      maxHours: 0,
      openAreaM2: 0,
      areaGe5hM2: 0,
      shareGe5hPct: 0,
      thresholdHours,
      dateIso,
    };
  }

  const startMin = startHour * 60;
  const endMin = Math.max(startMin, endHour * 60);

  if (endMin > startMin) {
    for (let cur = startMin; cur < endMin; cur += stepMinutes) {
      const sliceEnd = Math.min(endMin, cur + stepMinutes);
      const midMin = 0.5 * (cur + sliceEnd);
      const sliceHours = (sliceEnd - cur) / 60.0;
      const { utcDate } = stockholmLocalToUtc(dateIso, midMin / 60.0);
      const { hojdRad, azimutRad } = solpositionUtcRad(utcDate, latDeg, lonDeg, false);
      if (hojdRad <= 1e-4) continue;

      const factor = 1.0 / Math.tan(hojdRad);
      const rx = -Math.sin(azimutRad) * factor;
      const ry = -Math.cos(azimutRad) * factor;

      // Pre-project 3D roof/gable faces once for this time step
      const projFaces: PolyWithBbox[] = [];
      for (let fi = 0; fi < faces3d.length; fi++) {
        for (const poly3 of faces3d[fi].polys3) {
          const pb = projectFaceTo2DBbox(poly3, groundZ, rx, ry);
          if (pb) projFaces.push(pb);
        }
      }

      for (let k = 0; k < openCount; k++) {
        const px = openXs[k];
        const py = openYs[k];
        let shadowed = false;

        for (let pi = 0; pi < prisms.length; pi++) {
          const prism = prisms[pi];
          const dzTop = prism.topZ - groundZ;
          if (dzTop <= 1e-6) continue;
          const dzBot = prism.baseZ > groundZ ? prism.baseZ - groundZ : 0.0;
          const ax = px - rx * dzBot;
          const ay = py - ry * dzBot;
          const bx = px - rx * dzTop;
          const by = py - ry * dzTop;
          for (let pj = 0; pj < prism.polys.length; pj++) {
            if (segmentIntersectsPoly(ax, ay, bx, by, prism.polys[pj])) {
              shadowed = true;
              break;
            }
          }
          if (shadowed) break;
        }

        if (!shadowed) {
          for (let fi = 0; fi < projFaces.length; fi++) {
            if (pointInPolyBbox(px, py, projFaces[fi])) {
              shadowed = true;
              break;
            }
          }
        }

        if (!shadowed) {
          cells[openCellIdx[k]] += sliceHours;
        }
      }
    }
  }

  let maxHours = 0;
  let geCount = 0;
  for (let k = 0; k < openCount; k++) {
    const h = cells[openCellIdx[k]];
    if (h > maxHours) maxHours = h;
    if (h >= thresholdHours - 1e-4) geCount++;
  }

  const cellArea = stepM * stepM;
  const openAreaM2 = Math.round(openCount * cellArea * 100) / 100;
  const areaGe5hM2 = Math.round(geCount * cellArea * 100) / 100;
  const shareGe5hPct = Math.round((geCount / openCount) * 1000) / 10;

  return {
    bbox: [minX, minY, minX + cols * stepM, minY + rows * stepM],
    cols,
    rows,
    stepM,
    cells,
    maxHours: Math.round(maxHours * 100) / 100,
    openAreaM2,
    areaGe5hM2,
    shareGe5hPct,
    thresholdHours,
    dateIso,
  };
}
