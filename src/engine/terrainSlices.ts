/**
 * Pure TypeScript terrain DEM grid, 1 m foam-board contour slices (`CUT` + `SCORE_NEXT`),
 * and watertight 3D terrain mesh (`stepped` / `smooth`) engine (zero DOM imports, zero `any`).
 */

import earcut from 'earcut';
import {
  differencePolygons,
  pointInPolygon2D,
  polygonArea2D,
  representativePoint2D,
} from './envelope3d';
import {
  localMToSheetMm,
  worldToModelLocal2D,
  type ModelFrame,
  type PhysicalModelBuildingMesh,
  type PhysicalModelConfig,
  type TerrainHeightSampler,
} from './physicalModel';
import { sanitizePolygon2D } from './shadows';
import type {
  Coord2D,
  EngineFeature,
  FeatureProperties,
  PlanLayersMap,
  Polygon2D,
  Ring2D,
} from './types';

export const MIN_SLICE_PIECE_AREA_MM2 = 12.0;

export interface TerrainDemGrid extends TerrainHeightSampler {
  readonly frame: ModelFrame;
  readonly cols: number;
  readonly rows: number;
  readonly cellSizeXM: number;
  readonly cellSizeYM: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly heights: Float64Array;
  readonly minZ: number;
  readonly maxZ: number;
  readonly hasTerrainData: boolean;
  readonly sampleCount: number;
}

export interface TerrainSliceLevel {
  readonly zLevelM: number;
  readonly sliceIndex: number;
  readonly thicknessMm: number;
  readonly cutPolygonsMm: readonly Polygon2D[];
  readonly scoreNextPolygonsMm: readonly Polygon2D[];
  readonly scoreBuildingFootprintsMm: readonly Polygon2D[];
  readonly labelPosMm: Coord2D | null;
  readonly registrationMarksMm: readonly Coord2D[];
}

export interface TerrainMesh3D {
  readonly mode: 'stepped' | 'smooth';
  readonly minZ: number;
  readonly maxZ: number;
  readonly baseZ: number;
  readonly boundsLocalM: readonly [number, number, number, number];
  /** Non-indexed triangle vertices `[x0,y0,z0, ...]` in model-local meters. */
  readonly positionsM: Float32Array;
  /** Outward unit normals matching `positionsM`. */
  readonly normalsM: Float32Array;
  readonly triangleCount: number;
}

function parseNumericElev(raw: unknown): number | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw)
    .trim()
    .replace(/^\+/, '')
    .replace(/\s*m\.?$/i, '')
    .replace(',', '.');
  if (!s) return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > -200 && n < 3000 ? n : null;
}

function extractPropElevation(props: FeatureProperties, allowText = false): number | null {
  for (const key of ['hojd_m', 'elevation', 'varde_numeriskt', 'hojd', 'HOJD', 'level', 'z']) {
    const n = parseNumericElev(props[key]);
    if (n !== null) return n;
  }
  if (allowText) {
    for (const key of ['text', 'beteckning', 'label']) {
      const n = parseNumericElev(props[key]);
      if (n !== null) return n;
    }
  }
  return null;
}

function isContourLabelFeature(feat: EngineFeature): boolean {
  const ent = String(feat.properties.entity_type ?? '').toUpperCase();
  const layer = String(feat.properties.dxf_layer ?? feat.properties.layer ?? '').toLowerCase();
  return (
    ent === 'TEXT' ||
    ent === 'MTEXT' ||
    /\bth[a-z0-9]*$/i.test(layer) ||
    layer.includes('etikett') ||
    layer.includes('text')
  );
}

function pointToPolylineDist(px: number, py: number, pts: readonly Coord2D[]): number {
  let bestSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const ay = pts[i][1];
    const bx = pts[i + 1][0];
    const by = pts[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const dSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (dSq < bestSq) bestSq = dSq;
  }
  if (pts.length === 1) {
    bestSq = (px - pts[0][0]) * (px - pts[0][0]) + (py - pts[0][1]) * (py - pts[0][1]);
  }
  return Math.sqrt(bestSq);
}

interface LocalSamplePt {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function densifyPolylineToSamples(
  pts: readonly Coord2D[],
  zPerPt: readonly (number | null)[],
  fallbackZ: number,
  stepM: number,
  maxRadiusX: number,
  maxRadiusY: number,
  out: LocalSamplePt[],
): void {
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i];
    const z0 = zPerPt[i] ?? fallbackZ;
    if (Math.abs(p0[0]) <= maxRadiusX && Math.abs(p0[1]) <= maxRadiusY) {
      out.push({ x: p0[0], y: p0[1], z: z0 });
    }
    if (i + 1 < pts.length) {
      const p1 = pts[i + 1];
      const z1 = zPerPt[i + 1] ?? fallbackZ;
      const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (dist > stepM) {
        const segs = Math.min(64, Math.ceil(dist / stepM));
        for (let k = 1; k < segs; k++) {
          const t = k / segs;
          const x = p0[0] + t * (p1[0] - p0[0]);
          const y = p0[1] + t * (p1[1] - p0[1]);
          if (Math.abs(x) <= maxRadiusX && Math.abs(y) <= maxRadiusY) {
            out.push({ x, y, z: z0 + t * (z1 - z0) });
          }
        }
      }
    }
  }
}

/**
 * 8-octant inverse-distance interpolation (`1 / (d + eps)`), exact on contours and linear
 * across parallel contour bands without creating plateaus or bullseyes.
 */
function interpolateOctantIdw(x: number, y: number, samples: readonly LocalSamplePt[]): number {
  const bestDistSq = [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity, Infinity, Infinity];
  const bestZ = [0, 0, 0, 0, 0, 0, 0, 0];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dx = s.x - x;
    const dy = s.y - y;
    const dSq = dx * dx + dy * dy;
    if (dSq <= 1e-4) return s.z;
    const oct = ((Math.floor((Math.atan2(dy, dx) + Math.PI) / (Math.PI / 4)) % 8) + 8) % 8;
    if (dSq < bestDistSq[oct]) {
      bestDistSq[oct] = dSq;
      bestZ[oct] = s.z;
    }
  }

  let num = 0;
  let den = 0;
  for (let oct = 0; oct < 8; oct++) {
    if (!Number.isFinite(bestDistSq[oct])) continue;
    const d = Math.sqrt(bestDistSq[oct]);
    const w = 1 / (d + 0.05);
    num += w * bestZ[oct];
    den += w;
  }
  return den > 0 ? num / den : 0;
}

export function sampleTerrainZ(grid: TerrainDemGrid, localX: number, localY: number): number {
  if (grid.cols === 0 || grid.rows === 0) return 0;
  const fx = (localX - grid.minX) / grid.cellSizeXM;
  const fy = (localY - grid.minY) / grid.cellSizeYM;
  const cx = Math.max(0, Math.min(grid.cols - 1.000001, fx));
  const cy = Math.max(0, Math.min(grid.rows - 1.000001, fy));
  const i0 = Math.floor(cx);
  const j0 = Math.floor(cy);
  const i1 = Math.min(grid.cols - 1, i0 + 1);
  const j1 = Math.min(grid.rows - 1, j0 + 1);
  const tx = cx - i0;
  const ty = cy - j0;

  const z00 = grid.heights[j0 * grid.cols + i0];
  const z10 = grid.heights[j0 * grid.cols + i1];
  const z01 = grid.heights[j1 * grid.cols + i0];
  const z11 = grid.heights[j1 * grid.cols + i1];
  const zb = z00 + tx * (z10 - z00);
  const zt = z01 + tx * (z11 - z01);
  return zb + ty * (zt - zb);
}

export function buildTerrainDemGrid(
  planLayers: Pick<PlanLayersMap, 'egenskapspunkt'> & Partial<PlanLayersMap>,
  gkContourFeatures: readonly EngineFeature[],
  gkPointFeatures: readonly EngineFeature[],
  frame: ModelFrame,
  cellSizeM?: number,
): TerrainDemGrid {
  const maxSpan = Math.max(frame.widthM, frame.heightM, 20);
  const targetCell =
    cellSizeM !== undefined && Number.isFinite(cellSizeM) && cellSizeM > 0
      ? Math.max(0.5, cellSizeM)
      : Math.max(1.0, Math.min(4.0, maxSpan / 72));

  const cols = Math.max(8, Math.min(180, Math.round(frame.widthM / targetCell) + 1));
  const rows = Math.max(8, Math.min(180, Math.round(frame.heightM / targetCell) + 1));
  const [minX, minY, maxX, maxY] = frame.localBoundsM;
  const cellSizeXM = frame.widthM / (cols - 1);
  const cellSizeYM = frame.heightM / (rows - 1);

  interface ContourCandidate {
    pts: Coord2D[];
    zs: (number | null)[];
    propZ: number | null;
  }
  interface LabelCandidate {
    pt: Coord2D;
    z: number;
    used: boolean;
    fromContourLayer: boolean;
  }

  const contours: ContourCandidate[] = [];
  const labelCandidates: LabelCandidate[] = [];
  const spotSamples: LocalSamplePt[] = [];

  const pushPointLocal = (e: number, n: number, z: number): void => {
    const [lx, ly] = worldToModelLocal2D(e, n, frame);
    if (Math.abs(lx) <= frame.widthM && Math.abs(ly) <= frame.heightM) {
      spotSamples.push({ x: lx, y: ly, z });
    }
  };

  // 1. Plan egenskapspunkt heights (hojd_rh2000 etc.)
  for (const ep of planLayers.egenskapspunkt ?? []) {
    const sym = String(ep.properties.symbol_typ ?? '').toLowerCase();
    const zProp = extractPropElevation(ep.properties, false);
    const isHeightSym =
      sym === 'hojd_rh2000' || sym === 'hojdpunkt' || sym === 'plus_hojd' || zProp !== null;
    if (!isHeightSym || !ep.geometry) continue;
    if (ep.geometry.type === 'Point') {
      const c = ep.geometry.coordinates;
      const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : zProp;
      if (z !== null && Number.isFinite(z)) pushPointLocal(c[0], c[1], z);
    } else if (ep.geometry.type === 'MultiPoint') {
      for (const c of ep.geometry.coordinates) {
        const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : zProp;
        if (z !== null && Number.isFinite(z)) pushPointLocal(c[0], c[1], z);
      }
    }
  }

  // 2. Contour features & embedded text labels
  const collectPolylineRings = (
    feat: EngineFeature,
  ): readonly (readonly (readonly number[])[])[] => {
    const g = feat.geometry;
    if (!g) return [];
    if (g.type === 'LineString') return [g.coordinates];
    if (g.type === 'MultiLineString') return g.coordinates;
    if (g.type === 'Polygon') return g.coordinates;
    if (g.type === 'MultiPolygon' || g.type === 'MultiPolygonZ') {
      const rings: (readonly (readonly number[])[])[] = [];
      for (const poly of g.coordinates) {
        for (const r of poly) rings.push(r);
      }
      return rings;
    }
    return [];
  };

  for (const cf of gkContourFeatures) {
    if (!cf.geometry) continue;
    if (cf.geometry.type === 'Point' || cf.geometry.type === 'MultiPoint') {
      const isLabel = isContourLabelFeature(cf);
      const zProp = extractPropElevation(cf.properties, true);
      const pts =
        cf.geometry.type === 'Point' ? [cf.geometry.coordinates] : cf.geometry.coordinates;
      for (const c of pts) {
        const cz = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : null;
        const z = cz ?? zProp;
        if (z === null || !Number.isFinite(z)) continue;
        const local = worldToModelLocal2D(c[0], c[1], frame);
        if (isLabel) {
          labelCandidates.push({ pt: local, z, used: false, fromContourLayer: true });
        } else {
          spotSamples.push({ x: local[0], y: local[1], z });
        }
      }
      continue;
    }

    const propZ = extractPropElevation(cf.properties, true);
    for (const rawLine of collectPolylineRings(cf)) {
      const pts: Coord2D[] = [];
      const zs: (number | null)[] = [];
      for (const c of rawLine) {
        if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
        pts.push(worldToModelLocal2D(c[0], c[1], frame));
        zs.push(c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : null);
      }
      if (pts.length >= 2) {
        contours.push({ pts, zs, propZ });
      }
    }
  }

  // 3. Explicit point elevation features (gkPointFeatures)
  for (const pf of gkPointFeatures) {
    if (!pf.geometry) continue;
    const isLabel = isContourLabelFeature(pf);
    const zProp = extractPropElevation(pf.properties, true);
    const pts =
      pf.geometry.type === 'Point'
        ? [pf.geometry.coordinates]
        : pf.geometry.type === 'MultiPoint'
          ? pf.geometry.coordinates
          : [];
    for (const c of pts) {
      const cz = c.length >= 3 && Number.isFinite(c[2]) ? c[2]! : null;
      const z = cz ?? zProp;
      if (z === null || !Number.isFinite(z)) continue;
      const local = worldToModelLocal2D(c[0], c[1], frame);
      if (isLabel) {
        labelCandidates.push({ pt: local, z, used: false, fromContourLayer: false });
      } else if (Math.abs(local[0]) <= frame.widthM && Math.abs(local[1]) <= frame.heightM) {
        spotSamples.push({ x: local[0], y: local[1], z });
      }
    }
  }

  // 4. Associate unlabeled contours with nearby contour elevation labels (<= 10 m)
  const samples: LocalSamplePt[] = [...spotSamples];
  const padX = frame.widthM * 0.9;
  const padY = frame.heightM * 0.9;
  const densifyStep = Math.max(targetCell, 2.0);

  for (const c of contours) {
    let resolvedZ = c.propZ;
    const hasVertexZ = c.zs.some((z) => z !== null);
    if (resolvedZ === null && !hasVertexZ && labelCandidates.length > 0) {
      let bestDist = 10.0;
      let bestIdx = -1;
      for (let li = 0; li < labelCandidates.length; li++) {
        const d = pointToPolylineDist(labelCandidates[li].pt[0], labelCandidates[li].pt[1], c.pts);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = li;
        }
      }
      if (bestIdx >= 0) {
        resolvedZ = labelCandidates[bestIdx].z;
        labelCandidates[bestIdx].used = true;
      }
    }
    if (resolvedZ !== null || hasVertexZ) {
      const fallback = resolvedZ ?? c.zs.find((z): z is number => z !== null) ?? 0;
      densifyPolylineToSamples(c.pts, c.zs, fallback, densifyStep, padX, padY, samples);
    }
  }

  // Include non-contour-layer text labels that weren't consumed by a contour as fallback spot heights
  for (const lbl of labelCandidates) {
    if (!lbl.used && !lbl.fromContourLayer) {
      if (Math.abs(lbl.pt[0]) <= frame.widthM && Math.abs(lbl.pt[1]) <= frame.heightM) {
        samples.push({ x: lbl.pt[0], y: lbl.pt[1], z: lbl.z });
      }
    }
  }

  // Cap sample count cleanly for interactive performance if huge CAD files are loaded
  let activeSamples = samples;
  if (activeSamples.length > 1400) {
    const stride = Math.ceil(activeSamples.length / 1200);
    activeSamples = activeSamples.filter((_, idx) => idx % stride === 0);
  }

  const heights = new Float64Array(cols * rows);
  let minZ = Infinity;
  let maxZ = -Infinity;
  const hasTerrainData = activeSamples.length > 0;

  for (let j = 0; j < rows; j++) {
    const y = minY + j * cellSizeYM;
    for (let i = 0; i < cols; i++) {
      const x = minX + i * cellSizeXM;
      const z = hasTerrainData ? interpolateOctantIdw(x, y, activeSamples) : 0;
      heights[j * cols + i] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  if (!Number.isFinite(minZ)) {
    minZ = 0;
    maxZ = 0;
  }

  const grid: TerrainDemGrid = {
    frame,
    cols,
    rows,
    cellSizeXM,
    cellSizeYM,
    minX,
    minY,
    maxX,
    maxY,
    heights,
    minZ,
    maxZ,
    hasTerrainData,
    sampleCount: activeSamples.length,
    sampleZ(localX: number, localY: number): number {
      return sampleTerrainZ(grid, localX, localY);
    },
  };
  return grid;
}

// ---------------------------------------------------------------------------
// Marching Squares closed contour extraction (`z >= threshold`)
// ---------------------------------------------------------------------------

function ringSignedArea2DLocal(ring: readonly Coord2D[]): number {
  if (ring.length < 4) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0);
  }
  return 0.5 * sum;
}

function simplifyColinearClosedRing(ring: readonly Coord2D[], eps = 1e-6): Coord2D[] {
  if (ring.length < 4) return [...ring];
  const open = ring.slice(0, ring.length - 1);
  const out: Coord2D[] = [];
  for (let i = 0; i < open.length; i++) {
    const prev = open[(i - 1 + open.length) % open.length];
    const cur = open[i];
    const next = open[(i + 1) % open.length];
    const dx1 = cur[0] - prev[0];
    const dy1 = cur[1] - prev[1];
    const dx2 = next[0] - cur[0];
    const dy2 = next[1] - cur[1];
    const l1 = Math.hypot(dx1, dy1);
    const l2 = Math.hypot(dx2, dy2);
    if (l1 <= eps || l2 <= eps) continue;
    const cross = Math.abs(dx1 * dy2 - dy1 * dx2) / (l1 * l2);
    const dot = (dx1 * dx2 + dy1 * dy2) / (l1 * l2);
    if (cross < 1e-5 && dot > 0) continue;
    out.push(cur);
  }
  if (out.length < 3) return [];
  out.push([out[0][0], out[0][1]]);
  return out;
}

function extractThresholdPolygonsLocal(
  grid: TerrainDemGrid,
  threshold: number,
  minAreaM2: number,
): Polygon2D[] {
  const { cols, rows, minX, minY, cellSizeXM, cellSizeYM, heights } = grid;
  const nextMap = new Map<string, { toKey: string; pt: Coord2D }>();

  const addSeg = (fromKey: string, fromPt: Coord2D, toKey: string): void => {
    nextMap.set(fromKey, { toKey, pt: fromPt });
  };

  const interpT = (va: number, vb: number): number => {
    const denom = vb - va;
    if (Math.abs(denom) <= 1e-12) return 0.5;
    return Math.max(1e-4, Math.min(1 - 1e-4, (threshold - va) / denom));
  };

  const hKey = (i: number, j: number): string => `H:${i}:${j}`;
  const vKey = (i: number, j: number): string => `V:${i}:${j}`;
  const cKey = (i: number, j: number): string => `C:${i}:${j}`;

  const hPt = (i: number, j: number): Coord2D => {
    const va = heights[j * cols + i];
    const vb = heights[j * cols + i + 1];
    return [minX + (i + interpT(va, vb)) * cellSizeXM, minY + j * cellSizeYM];
  };
  const vPt = (i: number, j: number): Coord2D => {
    const va = heights[j * cols + i];
    const vb = heights[(j + 1) * cols + i];
    return [minX + i * cellSizeXM, minY + (j + interpT(va, vb)) * cellSizeYM];
  };
  const cPt = (i: number, j: number): Coord2D => [
    minX + i * cellSizeXM,
    minY + j * cellSizeYM,
  ];

  // 1. Interior Marching Squares segments (inside >= threshold always on LEFT)
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const v0 = heights[j * cols + i];
      const v1 = heights[j * cols + i + 1];
      const v2 = heights[(j + 1) * cols + i + 1];
      const v3 = heights[(j + 1) * cols + i];
      const b0 = v0 >= threshold ? 1 : 0;
      const b1 = v1 >= threshold ? 2 : 0;
      const b2 = v2 >= threshold ? 4 : 0;
      const b3 = v3 >= threshold ? 8 : 0;
      const mask = b0 | b1 | b2 | b3;
      if (mask === 0 || mask === 15) continue;

      const bot = hKey(i, j);
      const rgt = vKey(i + 1, j);
      const top = hKey(i, j + 1);
      const lft = vKey(i, j);

      switch (mask) {
        case 1:
          addSeg(bot, hPt(i, j), lft);
          break;
        case 2:
          addSeg(rgt, vPt(i + 1, j), bot);
          break;
        case 3:
          addSeg(rgt, vPt(i + 1, j), lft);
          break;
        case 4:
          addSeg(top, hPt(i, j + 1), rgt);
          break;
        case 5: {
          const vc = 0.25 * (v0 + v1 + v2 + v3);
          if (vc >= threshold) {
            addSeg(bot, hPt(i, j), rgt);
            addSeg(top, hPt(i, j + 1), lft);
          } else {
            addSeg(bot, hPt(i, j), lft);
            addSeg(top, hPt(i, j + 1), rgt);
          }
          break;
        }
        case 6:
          addSeg(top, hPt(i, j + 1), bot);
          break;
        case 7:
          addSeg(top, hPt(i, j + 1), lft);
          break;
        case 8:
          addSeg(lft, vPt(i, j), top);
          break;
        case 9:
          addSeg(bot, hPt(i, j), top);
          break;
        case 10: {
          const vc = 0.25 * (v0 + v1 + v2 + v3);
          if (vc >= threshold) {
            addSeg(lft, vPt(i, j), bot);
            addSeg(rgt, vPt(i + 1, j), top);
          } else {
            addSeg(rgt, vPt(i + 1, j), bot);
            addSeg(lft, vPt(i, j), top);
          }
          break;
        }
        case 11:
          addSeg(rgt, vPt(i + 1, j), top);
          break;
        case 12:
          addSeg(lft, vPt(i, j), rgt);
          break;
        case 13:
          addSeg(bot, hPt(i, j), rgt);
          break;
        case 14:
          addSeg(lft, vPt(i, j), bot);
          break;
      }
    }
  }

  // 2. Grid frame boundary segments (CCW perimeter keeping interior on LEFT)
  // Bottom (j = 0, i = 0 -> cols-2)
  for (let i = 0; i < cols - 1; i++) {
    const inA = heights[i] >= threshold;
    const inB = heights[i + 1] >= threshold;
    if (inA && inB) addSeg(cKey(i, 0), cPt(i, 0), cKey(i + 1, 0));
    else if (inA) addSeg(cKey(i, 0), cPt(i, 0), hKey(i, 0));
    else if (inB) addSeg(hKey(i, 0), hPt(i, 0), cKey(i + 1, 0));
  }
  // Right (i = cols-1, j = 0 -> rows-2)
  for (let j = 0; j < rows - 1; j++) {
    const inA = heights[j * cols + (cols - 1)] >= threshold;
    const inB = heights[(j + 1) * cols + (cols - 1)] >= threshold;
    if (inA && inB) addSeg(cKey(cols - 1, j), cPt(cols - 1, j), cKey(cols - 1, j + 1));
    else if (inA) addSeg(cKey(cols - 1, j), cPt(cols - 1, j), vKey(cols - 1, j));
    else if (inB) addSeg(vKey(cols - 1, j), vPt(cols - 1, j), cKey(cols - 1, j + 1));
  }
  // Top (j = rows-1, i = cols-1 -> 1)
  for (let i = cols - 2; i >= 0; i--) {
    const inR = heights[(rows - 1) * cols + i + 1] >= threshold;
    const inL = heights[(rows - 1) * cols + i] >= threshold;
    if (inR && inL) addSeg(cKey(i + 1, rows - 1), cPt(i + 1, rows - 1), cKey(i, rows - 1));
    else if (inR) addSeg(cKey(i + 1, rows - 1), cPt(i + 1, rows - 1), hKey(i, rows - 1));
    else if (inL) addSeg(hKey(i, rows - 1), hPt(i, rows - 1), cKey(i, rows - 1));
  }
  // Left (i = 0, j = rows-1 -> 1)
  for (let j = rows - 2; j >= 0; j--) {
    const inT = heights[(j + 1) * cols] >= threshold;
    const inB = heights[j * cols] >= threshold;
    if (inT && inB) addSeg(cKey(0, j + 1), cPt(0, j + 1), cKey(0, j));
    else if (inT) addSeg(cKey(0, j + 1), cPt(0, j + 1), vKey(0, j));
    else if (inB) addSeg(vKey(0, j), vPt(0, j), cKey(0, j));
  }

  // 3. Trace closed cycles
  const visited = new Set<string>();
  const outers: Ring2D[] = [];
  const holes: Ring2D[] = [];

  for (const startKey of nextMap.keys()) {
    if (visited.has(startKey)) continue;
    const ring: Coord2D[] = [];
    let cur = startKey;
    let guard = 0;
    let closed = false;
    while (guard++ < cols * rows * 4 + 16) {
      if (visited.has(cur)) {
        closed = cur === startKey && ring.length >= 3;
        break;
      }
      visited.add(cur);
      const entry = nextMap.get(cur);
      if (!entry) break;
      ring.push(entry.pt);
      cur = entry.toKey;
    }
    if (!closed || ring.length < 3) continue;
    ring.push([ring[0][0], ring[0][1]]);
    const simple = simplifyColinearClosedRing(ring);
    if (simple.length < 4) continue;
    const sArea = ringSignedArea2DLocal(simple);
    if (Math.abs(sArea) < minAreaM2) continue;
    if (sArea > 0) outers.push(simple);
    else holes.push(simple);
  }

  // 4. Assign CW holes to smallest enclosing CCW outer ring
  const polys: Array<{ outer: Ring2D; holes: Ring2D[]; area: number }> = outers.map((outer) => ({
    outer,
    holes: [],
    area: Math.abs(ringSignedArea2DLocal(outer)),
  }));
  polys.sort((a, b) => a.area - b.area);

  for (const hole of holes) {
    const pt = hole[0];
    for (const p of polys) {
      if (pointInPolygon2D(pt[0], pt[1], [p.outer as [number, number][]])) {
        p.holes.push(hole);
        break;
      }
    }
  }

  const result: Polygon2D[] = [];
  for (const p of polys) {
    const clean = sanitizePolygon2D([p.outer, ...p.holes]);
    if (clean && polygonArea2D(clean) >= minAreaM2) {
      result.push(clean.map((r) => r.map(([x, y]): Coord2D => [x, y])));
    }
  }
  return result;
}

function polygonLocalToMm(poly: Polygon2D, frame: ModelFrame): Polygon2D {
  return poly.map((ring) => ring.map(([x, y]): Coord2D => localMToSheetMm(x, y, frame)));
}

function polygonMmArea(poly: Polygon2D): number {
  if (poly.length === 0) return 0;
  let a = Math.abs(ringSignedArea2DLocal(poly[0]));
  for (let i = 1; i < poly.length; i++) {
    a -= Math.abs(ringSignedArea2DLocal(poly[i]));
  }
  return Math.max(0, a);
}

function computeRegistrationMarksMm(
  cutPolysMm: readonly Polygon2D[],
  frame: ModelFrame,
): Coord2D[] {
  const margin = Math.min(8, frame.widthMm * 0.1, frame.heightMm * 0.1);
  const candidates: Coord2D[] = [
    [margin, margin],
    [frame.widthMm - margin, margin],
    [frame.widthMm - margin, frame.heightMm - margin],
    [margin, frame.heightMm - margin],
  ];
  const marks: Coord2D[] = [];
  const pcPolys = cutPolysMm.map((p) => sanitizePolygon2D(p)).filter((p) => p !== null);
  for (const pt of candidates) {
    if (pcPolys.some((p) => pointInPolygon2D(pt[0], pt[1], p))) {
      marks.push(pt);
    }
  }
  if (marks.length === 0 && pcPolys.length > 0) {
    const rep = representativePoint2D(pcPolys[0]);
    marks.push([rep[0], rep[1]]);
  }
  return marks;
}

export function extractTerrainSlices(
  grid: TerrainDemGrid,
  cfg: PhysicalModelConfig,
  buildings: readonly PhysicalModelBuildingMesh[] = [],
): TerrainSliceLevel[] {
  const step = Math.max(0.1, Number.isFinite(cfg.contourStepM) ? cfg.contourStepM : 1);
  const minAreaM2 = MIN_SLICE_PIECE_AREA_MM2 / (grid.frame.mmPerM * grid.frame.mmPerM);
  const thicknessMm = grid.frame.sliceThicknessMm;

  const isFlat = grid.maxZ - grid.minZ < 1e-4;
  const zStart = Math.floor((grid.minZ + 1e-6) / step) * step;

  interface RawSlice {
    zLevelM: number;
    cutLocal: Polygon2D[];
    cutMm: Polygon2D[];
  }
  const rawSlices: RawSlice[] = [];

  if (isFlat) {
    const [minX, minY, maxX, maxY] = grid.frame.localBoundsM;
    const fullPoly: Polygon2D = [
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
    ];
    rawSlices.push({
      zLevelM: zStart,
      cutLocal: [fullPoly],
      cutMm: [polygonLocalToMm(fullPoly, grid.frame)],
    });
  } else {
    const maxLevels = 200;
    for (let k = 0; k < maxLevels; k++) {
      const zLevel = zStart + k * step;
      if (k > 0 && zLevel > grid.maxZ - 0.01 * step) break;

      let cutLocal: Polygon2D[];
      if (k === 0 && zLevel <= grid.minZ + 1e-5) {
        const [minX, minY, maxX, maxY] = grid.frame.localBoundsM;
        cutLocal = [
          [
            [
              [minX, minY],
              [maxX, minY],
              [maxX, maxY],
              [minX, maxY],
              [minX, minY],
            ],
          ],
        ];
      } else {
        cutLocal = extractThresholdPolygonsLocal(grid, zLevel, minAreaM2);
      }

      const cutMm = cutLocal
        .map((p) => polygonLocalToMm(p, grid.frame))
        .filter((p) => polygonMmArea(p) >= MIN_SLICE_PIECE_AREA_MM2);

      if (cutMm.length === 0) {
        if (k === 0) continue;
        break;
      }

      rawSlices.push({ zLevelM: zLevel, cutLocal, cutMm });
    }
  }

  if (rawSlices.length === 0) {
    const [minX, minY, maxX, maxY] = grid.frame.localBoundsM;
    const fullPoly: Polygon2D = [
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
    ];
    rawSlices.push({
      zLevelM: zStart,
      cutLocal: [fullPoly],
      cutMm: [polygonLocalToMm(fullPoly, grid.frame)],
    });
  }

  return rawSlices.map((cur, idx) => {
    const next = idx + 1 < rawSlices.length ? rawSlices[idx + 1] : null;
    const scoreNextPolygonsMm = next ? next.cutMm : [];

    // Building footprint score marks on slices whose top/surface overlaps the building terrain elevation
    const scoreBuildingFootprintsMm: Polygon2D[] = [];
    for (const b of buildings) {
      if (b.terrainMaxZ >= cur.zLevelM - 0.25 * step && b.terrainMinZ <= cur.zLevelM + 1.25 * step) {
        scoreBuildingFootprintsMm.push(polygonLocalToMm(b.footprintLocalM, grid.frame));
      }
    }

    let labelPosMm: Coord2D | null = null;
    if (cur.cutMm.length > 0) {
      const largest = cur.cutMm.reduce((a, b) => (polygonMmArea(a) >= polygonMmArea(b) ? a : b));
      const clean = sanitizePolygon2D(largest);
      if (clean) {
        const rep = representativePoint2D(clean);
        labelPosMm = [rep[0], rep[1]];
      }
    }

    return {
      zLevelM: Number(cur.zLevelM.toFixed(4)),
      sliceIndex: idx,
      thicknessMm,
      cutPolygonsMm: cur.cutMm,
      scoreNextPolygonsMm,
      scoreBuildingFootprintsMm,
      labelPosMm,
      registrationMarksMm: computeRegistrationMarksMm(cur.cutMm, grid.frame),
    };
  });
}

// ---------------------------------------------------------------------------
// Watertight 3D terrain mesh ('stepped' | 'smooth')
// ---------------------------------------------------------------------------

function pushTri(
  positions: number[],
  normals: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): void {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const vx = cx - ax;
  const vy = cy - ay;
  const vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len <= 1e-12) return;
  nx /= len;
  ny /= len;
  nz /= len;
  positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
}

function triangulateFlatPolygon2D(
  poly: Polygon2D,
  z: number,
  upward: boolean,
  positions: number[],
  normals: number[],
): void {
  const outer = poly[0] ?? [];
  if (outer.length < 4) return;
  const strip = (r: readonly Coord2D[]): Coord2D[] => r.slice(0, r.length - 1);
  const pts: Coord2D[] = [...strip(outer)];
  const holeIdx: number[] = [];
  for (let h = 1; h < poly.length; h++) {
    const hr = strip(poly[h]);
    if (hr.length >= 3) {
      holeIdx.push(pts.length);
      pts.push(...hr);
    }
  }
  const flat: number[] = [];
  for (const [x, y] of pts) flat.push(x, y);
  const idx = earcut(flat, holeIdx.length > 0 ? holeIdx : undefined, 2);
  for (let k = 0; k + 2 < idx.length; k += 3) {
    const a = pts[idx[k]];
    const b = pts[idx[k + 1]];
    const c = pts[idx[k + 2]];
    if (upward) {
      pushTri(positions, normals, a[0], a[1], z, b[0], b[1], z, c[0], c[1], z);
    } else {
      pushTri(positions, normals, a[0], a[1], z, c[0], c[1], z, b[0], b[1], z);
    }
  }
}

export function buildTerrainMesh3d(
  grid: TerrainDemGrid,
  cfg: PhysicalModelConfig,
  mode: 'stepped' | 'smooth' = cfg.terrainMode,
): TerrainMesh3D {
  const sockelDepthM = Math.max(0.5, Number.isFinite(cfg.sockelDepthM) ? cfg.sockelDepthM : 2);
  const baseZ = grid.minZ - sockelDepthM;
  const positions: number[] = [];
  const normals: number[] = [];

  if (mode === 'smooth') {
    const { cols, rows, minX, minY, cellSizeXM, cellSizeYM, heights } = grid;
    const gx = (i: number): number => minX + i * cellSizeXM;
    const gy = (j: number): number => minY + j * cellSizeYM;

    // Top surface quads
    for (let j = 0; j < rows - 1; j++) {
      const y0 = gy(j);
      const y1 = gy(j + 1);
      for (let i = 0; i < cols - 1; i++) {
        const x0 = gx(i);
        const x1 = gx(i + 1);
        const z00 = heights[j * cols + i];
        const z10 = heights[j * cols + i + 1];
        const z11 = heights[(j + 1) * cols + i + 1];
        const z01 = heights[(j + 1) * cols + i];
        pushTri(positions, normals, x0, y0, z00, x1, y0, z10, x1, y1, z11);
        pushTri(positions, normals, x0, y0, z00, x1, y1, z11, x0, y1, z01);
      }
    }

    // Perimeter edges in CCW order for skirt walls + fan-triangulated watertight bottom plate
    const perimeter: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i < cols - 1; i++) perimeter.push({ x: gx(i), y: gy(0), z: heights[i] });
    for (let j = 0; j < rows - 1; j++) {
      perimeter.push({ x: gx(cols - 1), y: gy(j), z: heights[j * cols + (cols - 1)] });
    }
    for (let i = cols - 1; i > 0; i--) {
      perimeter.push({ x: gx(i), y: gy(rows - 1), z: heights[(rows - 1) * cols + i] });
    }
    for (let j = rows - 1; j > 0; j--) {
      perimeter.push({ x: gx(0), y: gy(j), z: heights[j * cols] });
    }

    const cx = 0.5 * (grid.minX + grid.maxX);
    const cy = 0.5 * (grid.minY + grid.maxY);

    for (let k = 0; k < perimeter.length; k++) {
      const a = perimeter[k];
      const b = perimeter[(k + 1) % perimeter.length];
      // Skirt wall facing outward
      pushTri(positions, normals, a.x, a.y, baseZ, b.x, b.y, baseZ, b.x, b.y, b.z);
      pushTri(positions, normals, a.x, a.y, baseZ, b.x, b.y, b.z, a.x, a.y, a.z);
      // Bottom fan triangle facing downward (0, 0, -1), sharing exact bottom edge
      pushTri(positions, normals, cx, cy, baseZ, b.x, b.y, baseZ, a.x, a.y, baseZ);
    }

    return {
      mode: 'smooth',
      minZ: grid.minZ,
      maxZ: grid.maxZ,
      baseZ,
      boundsLocalM: grid.frame.localBoundsM,
      positionsM: new Float32Array(positions),
      normalsM: new Float32Array(normals),
      triangleCount: Math.floor(positions.length / 9),
    };
  }

  // 'stepped' watertight 3D mesh matching 1 m contour slices
  const step = Math.max(0.1, Number.isFinite(cfg.contourStepM) ? cfg.contourStepM : 1);
  const slices = extractTerrainSlices(grid, cfg);
  const mmToM = 1 / grid.frame.mmPerM;
  const halfW = grid.frame.widthM * 0.5;
  const halfH = grid.frame.heightM * 0.5;
  const polyMmToLocal = (polyMm: Polygon2D): Polygon2D =>
    polyMm.map((r) => r.map(([x, y]): Coord2D => [x * mmToM - halfW, y * mmToM - halfH]));

  const sliceLevelsLocal = slices.map((s) => ({
    zLevelM: s.zLevelM,
    polys: s.cutPolygonsMm.map(polyMmToLocal),
  }));

  if (sliceLevelsLocal.length > 0) {
    // Bottom cap at baseZ
    for (const bp of sliceLevelsLocal[0].polys) {
      triangulateFlatPolygon2D(bp, baseZ, false, positions, normals);
    }
  }

  for (let k = 0; k < sliceLevelsLocal.length; k++) {
    const cur = sliceLevelsLocal[k];
    const next = k + 1 < sliceLevelsLocal.length ? sliceLevelsLocal[k + 1] : null;
    const zBot = k === 0 ? baseZ : cur.zLevelM;
    const zTop = cur.zLevelM + step;

    // Vertical riser walls for slice k
    for (const poly of cur.polys) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i++) {
          const a = ring[i];
          const b = ring[i + 1];
          if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-6) continue;
          pushTri(positions, normals, a[0], a[1], zBot, b[0], b[1], zBot, b[0], b[1], zTop);
          pushTri(positions, normals, a[0], a[1], zBot, b[0], b[1], zTop, a[0], a[1], zTop);
        }
      }
    }

    // Exposed horizontal tread at zTop: cur \ next
    if (!next || next.polys.length === 0) {
      for (const poly of cur.polys) {
        triangulateFlatPolygon2D(poly, zTop, true, positions, normals);
      }
    } else {
      const curPc = cur.polys.map((p) => sanitizePolygon2D(p)).filter((p) => p !== null);
      const nextPc = next.polys.map((p) => sanitizePolygon2D(p)).filter((p) => p !== null);
      const tread = differencePolygons(curPc, nextPc);
      for (const tp of tread) {
        triangulateFlatPolygon2D(
          tp.map((r) => r.map(([x, y]): Coord2D => [x, y])),
          zTop,
          true,
          positions,
          normals,
        );
      }
    }
  }

  return {
    mode: 'stepped',
    minZ: grid.minZ,
    maxZ: grid.maxZ,
    baseZ,
    boundsLocalM: grid.frame.localBoundsM,
    positionsM: new Float32Array(positions),
    normalsM: new Float32Array(normals),
    triangleCount: Math.floor(positions.length / 9),
  };
}
