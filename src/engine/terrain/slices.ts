/**
 * Marching Squares closed contour extraction (`z >= threshold`) and foam-board terrain slices.
 */

import {
  pointInPolygon2D,
  polygonArea2D,
  representativePoint2D,
} from '../envelope3d';
import { localMToSheetMm } from '../pm/frame';
import type {
  ModelFrame,
  PhysicalModelBuildingMesh,
  PhysicalModelConfig,
} from '../pm/types';
import { sanitizePolygon2D } from '../shadows';
import type { Coord2D, Polygon2D, Ring2D } from '../types';
import {
  MAX_RECOMMENDED_SLICES,
  MIN_SLICE_PIECE_AREA_MM2,
  type ExtractTerrainSlicesOptions,
  type TerrainDemGrid,
  type TerrainSliceExtractionResult,
  type TerrainSliceLevel,
} from './types';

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

export function computeEstimatedSliceCount(
  minZ: number,
  maxZ: number,
  stepM: number,
): number {
  const step = Math.max(0.1, Number.isFinite(stepM) ? stepM : 1);
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || maxZ - minZ < 1e-4) {
    return 1;
  }
  const zStart = Math.floor((minZ + 1e-6) / step) * step;
  return Math.max(1, Math.floor((maxZ - 0.01 * step - zStart) / step) + 1);
}

export function computeSuggestedContourStepM(
  minZ: number,
  maxZ: number,
  maxSlices = MAX_RECOMMENDED_SLICES,
): number {
  const cap = Math.max(1, Math.trunc(maxSlices));
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || maxZ - minZ < 1e-4) {
    return 1;
  }
  const candidates = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 10, 15, 20, 25, 50, 100];
  for (const c of candidates) {
    if (computeEstimatedSliceCount(minZ, maxZ, c) <= cap) {
      return c;
    }
  }
  const span = Math.max(0.1, maxZ - minZ);
  let step = Math.ceil((span / Math.max(1, cap - 1)) * 10) / 10;
  while (computeEstimatedSliceCount(minZ, maxZ, step) > cap) {
    step = Number((step + 0.5).toFixed(2));
  }
  return step;
}

export function extractTerrainSlicesWithStatus(
  grid: TerrainDemGrid,
  cfg: PhysicalModelConfig,
  buildings: readonly PhysicalModelBuildingMesh[] = [],
  options: ExtractTerrainSlicesOptions = {},
): TerrainSliceExtractionResult {
  const step = Math.max(0.1, Number.isFinite(cfg.contourStepM) ? cfg.contourStepM : 1);
  const maxSlices =
    options.maxSlices !== undefined && Number.isFinite(options.maxSlices) && options.maxSlices > 0
      ? Math.trunc(options.maxSlices)
      : MAX_RECOMMENDED_SLICES;
  const estimatedCount = computeEstimatedSliceCount(grid.minZ, grid.maxZ, step);

  if (!options.force && estimatedCount > maxSlices) {
    const suggestedStepM = computeSuggestedContourStepM(grid.minZ, grid.maxZ, maxSlices);
    return {
      slices: [],
      estimatedCount,
      sliceLimitExceeded: {
        count: estimatedCount,
        max: maxSlices,
        suggestedStepM,
        message: `Antalet frigolitskivor (${estimatedCount} st) överskrider gränsen ${maxSlices} st. Välj större ekvidistans (t.ex. ${suggestedStepM} m) eller ett mindre utsnitt.`,
      },
    };
  }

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
    const maxLevels = options.force ? Math.max(200, estimatedCount + 4) : maxSlices + 4;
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

  const slices: TerrainSliceLevel[] = rawSlices.map((cur, idx) => {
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

  return {
    slices,
    estimatedCount,
    sliceLimitExceeded: null,
  };
}

export function extractTerrainSlices(
  grid: TerrainDemGrid,
  cfg: PhysicalModelConfig,
  buildings: readonly PhysicalModelBuildingMesh[] = [],
  options: ExtractTerrainSlicesOptions = {},
): TerrainSliceLevel[] {
  return extractTerrainSlicesWithStatus(grid, cfg, buildings, options).slices;
}
