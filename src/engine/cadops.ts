/**
 * CAD geometric operations & AutoCAD-style numeric input parser in float64 meters.
 *
 * `fillOverArea` and `buildThreeClickRectangle` adapted from O-Tid
 * (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * `packages/map-revision/src/fill-over.ts` and `apps/web/src/components/map-project/map-project-click-tools.ts`.
 * `parallelOffsetPolyline` ported from `plankarta_core/cad_magic_fill.py:create_parallel_offset_line`.
 */

import polygonClipping, {
  type MultiPolygon as PcMultiPolygon,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import { bufferPolygon2D, polygonArea2D } from './envelope3d';
import { formatera } from './tal';
import {
  dist2D,
  ensureCCWRing,
  ensureClosedRing,
  ensureCWRing,
  ensureOpenRing,
  GEOM_TOL_M,
  nodeSegments,
  PlanarGraph,
  pointInFace2D,
  pointInRing2D,
  pointToSegmentDist,
  polygonizeGraph,
  signedRingArea,
  type BoundaryRole,
  type FaceLayerName,
  type PlanarSegment,
} from './topology';
import type { Coord2D, EngineFeature, EngineGeometry, FeatureProperties } from './types';

export const DEFAULT_CAD_ARC_SAGITTA_M = 0.005;

const ROLE_FOR_FACE: Readonly<Record<FaceLayerName, BoundaryRole>> = {
  planomrade: 'planomradesgrans',
  anvandningsomrade: 'anvandningsgrans',
  egenskapsomrade: 'egenskapsgrans',
  illustration_yta: 'illustration',
};

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function intendedOffsetSide(
  vertices: readonly Coord2D[],
  sidePt: Coord2D,
): 'left' | 'right' {
  let bestD = Infinity;
  let bestCross = 0;
  let bestLen = 0;

  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[i];
    const b = vertices[i + 1];
    const len = dist2D(a[0], a[1], b[0], b[1]);
    if (len <= 1e-12) continue;
    const proj = pointToSegmentDist(sidePt[0], sidePt[1], a[0], a[1], b[0], b[1]);
    const cross = (b[0] - a[0]) * (sidePt[1] - a[1]) - (b[1] - a[1]) * (sidePt[0] - a[0]);
    if (
      proj.dist < bestD - 1e-9 ||
      (Math.abs(proj.dist - bestD) <= 1e-9 && Math.abs(cross) > Math.abs(bestCross))
    ) {
      bestD = proj.dist;
      bestCross = cross;
      bestLen = len;
    }
  }
  if (bestLen <= 1e-12) return 'left';
  return bestCross >= 0 ? 'left' : 'right';
}

function miterIntersect(
  q0: Coord2D,
  u0: Coord2D,
  q1: Coord2D,
  u1: Coord2D,
  vertex: Coord2D,
  distM: number,
  miterLimit: number,
  n0: Coord2D,
  n1: Coord2D,
  allowBevel = true,
): Coord2D[] {
  const det = u0[0] * u1[1] - u0[1] * u1[0];
  if (Math.abs(det) > 1e-10) {
    const dx = q1[0] - q0[0];
    const dy = q1[1] - q0[1];
    const t = (dx * u1[1] - dy * u1[0]) / det;
    const ix = q0[0] + t * u0[0];
    const iy = q0[1] + t * u0[1];
    const miterDist = dist2D(vertex[0], vertex[1], ix, iy);
    if (!allowBevel || miterDist <= distM * miterLimit) {
      return [[ix, iy]];
    }
    // Bevel clip when outward/reflex acute angle exceeds miterLimit
    return [
      [vertex[0] + n0[0] * distM, vertex[1] + n0[1] * distM],
      [vertex[0] + n1[0] * distM, vertex[1] + n1[1] * distM],
    ];
  }
  return [[vertex[0] + n0[0] * distM, vertex[1] + n0[1] * distM]];
}

function ringHasSelfIntersection(ring: readonly Coord2D[]): boolean {
  const n = ring.length - 1;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[i + 1];
    const rx = b[0] - a[0];
    const ry = b[1] - a[1];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j];
      const d = ring[j + 1];
      const sx = d[0] - c[0];
      const sy = d[1] - c[1];
      const cross = rx * sy - ry * sx;
      if (Math.abs(cross) <= 1e-12) continue;
      const qx = c[0] - a[0];
      const qy = c[1] - a[1];
      const t = (qx * sy - qy * sx) / cross;
      const u = (qx * ry - qy * rx) / cross;
      if (t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Exact float64 mitered parallel offset for open polylines and closed rings.
 * Distance accuracy < 1e-9 m (well below the 0.0001 m CAD requirement).
 */
export function parallelOffsetPolyline(
  rawVertices: readonly Coord2D[],
  distanceM: number,
  sidePt?: Coord2D | 'left' | 'right',
  miterLimit = 5.0,
): Coord2D[] {
  if (!Number.isFinite(distanceM) || distanceM <= 0) {
    throw new Error(`Offset distance must be > 0, got ${distanceM}`);
  }
  const clean: Coord2D[] = [];
  for (const pt of rawVertices) {
    const prev = clean[clean.length - 1];
    if (!prev || dist2D(prev[0], prev[1], pt[0], pt[1]) > 1e-12) {
      clean.push([pt[0], pt[1]]);
    }
  }
  if (clean.length < 2) {
    throw new Error('Polyline requires at least 2 distinct vertices');
  }

  const isClosed =
    clean.length >= 4 &&
    dist2D(clean[0][0], clean[0][1], clean[clean.length - 1][0], clean[clean.length - 1][1]) <=
      1e-9;

  if (isClosed) {
    const open = ensureOpenRing(clean);
    if (open.length < 3) {
      throw new Error('Closed ring requires at least 3 distinct vertices');
    }
    const ccw = ensureOpenRing(ensureCCWRing(open));
    let sign = -1.0; // default outward (right of CCW)
    if (sidePt === 'left') sign = 1.0;
    else if (sidePt === 'right') sign = -1.0;
    else if (Array.isArray(sidePt)) {
      sign = pointInRing2D(sidePt[0], sidePt[1], ccw) ? 1.0 : -1.0;
    }

    const n = ccw.length;
    const tangents: Coord2D[] = [];
    const normals: Coord2D[] = [];
    const shiftedOrigins: Coord2D[] = [];

    for (let i = 0; i < n; i++) {
      const a = ccw[i];
      const b = ccw[(i + 1) % n];
      const len = dist2D(a[0], a[1], b[0], b[1]);
      const ux = (b[0] - a[0]) / len;
      const uy = (b[1] - a[1]) / len;
      const nx = sign * -uy;
      const ny = sign * ux;
      tangents.push([ux, uy]);
      normals.push([nx, ny]);
      shiftedOrigins.push([a[0] + nx * distanceM, a[1] + ny * distanceM]);
    }

    const outOpen: Coord2D[] = [];
    for (let i = 0; i < n; i++) {
      const prevIdx = (i - 1 + n) % n;
      const crossTurn =
        tangents[prevIdx][0] * tangents[i][1] - tangents[prevIdx][1] * tangents[i][0];
      const allowBevel = sign * crossTurn < 0;
      const pts = miterIntersect(
        shiftedOrigins[prevIdx],
        tangents[prevIdx],
        shiftedOrigins[i],
        tangents[i],
        ccw[i],
        distanceM,
        miterLimit,
        normals[prevIdx],
        normals[i],
        allowBevel,
      );
      outOpen.push(...pts);
    }

    const origArea = signedRingArea(clean);
    const ccwOrigArea = signedRingArea(ccw);
    const candClosed = ensureClosedRing(outOpen);
    const candArea = signedRingArea(candClosed);
    const candValid =
      candClosed.length >= 4 &&
      candArea > 1e-6 &&
      !ringHasSelfIntersection(candClosed) &&
      (sign > 0
        ? candArea < ccwOrigArea &&
          candClosed.slice(0, -1).every(([px, py]) => pointInRing2D(px, py, ccw))
        : candArea > ccwOrigArea);

    if (candValid) {
      if (origArea * candArea < 0) {
        candClosed.reverse();
      }
      return candClosed;
    }

    // Fallback to exact non-self-intersecting boolean buffer when collapsed/reflex-pinched
    const closedCCW = ensureClosedRing(ccw).map(([x, y]): [number, number] => [x, y]);
    const buffered = bufferPolygon2D([closedCCW], -sign * distanceM, 8);
    if (buffered.length === 0) {
      return [];
    }
    let bestPoly = buffered[0];
    let bestArea = polygonArea2D(bestPoly);
    for (let i = 1; i < buffered.length; i++) {
      const a = polygonArea2D(buffered[i]);
      if (a > bestArea) {
        bestArea = a;
        bestPoly = buffered[i];
      }
    }
    const outRing = ensureClosedRing(bestPoly[0].map(([x, y]): Coord2D => [x, y]));
    if (origArea * signedRingArea(outRing) < 0) {
      outRing.reverse();
    }
    return outRing;
  }

  // Open polyline
  let side: 'left' | 'right' = 'left';
  if (sidePt === 'left' || sidePt === 'right') {
    side = sidePt;
  } else if (Array.isArray(sidePt)) {
    side = intendedOffsetSide(clean, sidePt);
  }
  const sign = side === 'left' ? 1.0 : -1.0;

  const segCount = clean.length - 1;
  const tangents: Coord2D[] = [];
  const normals: Coord2D[] = [];
  const shiftedOrigins: Coord2D[] = [];

  for (let i = 0; i < segCount; i++) {
    const a = clean[i];
    const b = clean[i + 1];
    const len = dist2D(a[0], a[1], b[0], b[1]);
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    const nx = sign * -uy;
    const ny = sign * ux;
    tangents.push([ux, uy]);
    normals.push([nx, ny]);
    shiftedOrigins.push([a[0] + nx * distanceM, a[1] + ny * distanceM]);
  }

  const out: Coord2D[] = [
    [clean[0][0] + normals[0][0] * distanceM, clean[0][1] + normals[0][1] * distanceM],
  ];
  for (let i = 1; i < segCount; i++) {
    const pts = miterIntersect(
      shiftedOrigins[i - 1],
      tangents[i - 1],
      shiftedOrigins[i],
      tangents[i],
      clean[i],
      distanceM,
      miterLimit,
      normals[i - 1],
      normals[i],
    );
    out.push(...pts);
  }
  const lastIdx = segCount - 1;
  out.push([
    clean[segCount][0] + normals[lastIdx][0] * distanceM,
    clean[segCount][1] + normals[lastIdx][1] * distanceM,
  ]);
  return out;
}

export type OffsetSideOrDirection = Coord2D | 'left' | 'right' | 'outward' | 'inward';

function sanitizeOffsetVertices(
  rawVertices: readonly Coord2D[],
  minSegLenM = 1e-9,
): Coord2D[] {
  const clean: Coord2D[] = [];
  for (const pt of rawVertices) {
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const prev = clean[clean.length - 1];
    if (!prev || dist2D(prev[0], prev[1], pt[0], pt[1]) > minSegLenM) {
      clean.push([pt[0], pt[1]]);
    }
  }
  return clean;
}

function polylineTotalLength(pts: readonly Coord2D[]): number {
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += dist2D(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
  }
  return total;
}

function polylinesMatchWithinTol(
  a: readonly Coord2D[],
  b: readonly Coord2D[],
  tol: number,
): boolean {
  if (a.length !== b.length) return false;
  let forward = true;
  for (let i = 0; i < a.length; i++) {
    if (dist2D(a[i][0], a[i][1], b[i][0], b[i][1]) > tol) {
      forward = false;
      break;
    }
  }
  if (forward) return true;
  for (let i = 0; i < a.length; i++) {
    const j = b.length - 1 - i;
    if (dist2D(a[i][0], a[i][1], b[j][0], b[j][1]) > tol) {
      return false;
    }
  }
  return true;
}

/**
 * Joins selected open segments/polylines into maximal connected open chains or closed rings,
 * reversing segments automatically and welding corners within `tolerance` (meters).
 */
export function stitchPolylinesForOffset(
  polylines: readonly (readonly Coord2D[])[],
  tolerance = 1e-4,
): Coord2D[][] {
  const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 1e-4;
  const dedupTol = Math.min(tol, 1e-7);

  const uniquePolys: Coord2D[][] = [];
  for (const raw of polylines) {
    const clean = sanitizeOffsetVertices(raw, 1e-9);
    if (clean.length < 2 || polylineTotalLength(clean) <= 1e-9) continue;
    if (uniquePolys.some((existing) => polylinesMatchWithinTol(existing, clean, dedupTol))) {
      continue;
    }
    uniquePolys.push(clean);
  }

  const closedRings: Coord2D[][] = [];
  const openPool: Coord2D[][] = [];
  for (const poly of uniquePolys) {
    const first = poly[0];
    const last = poly[poly.length - 1];
    if (poly.length >= 4 && dist2D(first[0], first[1], last[0], last[1]) <= tol) {
      const closed = poly.map(([x, y]): Coord2D => [x, y]);
      closed[closed.length - 1] = [first[0], first[1]];
      closedRings.push(closed);
    } else {
      openPool.push(poly);
    }
  }

  const chains: Coord2D[][] = [...closedRings];
  while (openPool.length > 0) {
    const chain = openPool.shift()!.map(([x, y]): Coord2D => [x, y]);

    while (openPool.length > 0) {
      const head = chain[0];
      const tail = chain[chain.length - 1];
      if (chain.length >= 4 && dist2D(head[0], head[1], tail[0], tail[1]) <= tol) {
        break;
      }

      let bestIdx = -1;
      let bestDist = tol;
      let bestEnd: 'tail' | 'head' = 'tail';
      let bestReverse = false;

      for (let i = 0; i < openPool.length; i++) {
        const cand = openPool[i];
        const cStart = cand[0];
        const cEnd = cand[cand.length - 1];

        const dTailStart = dist2D(tail[0], tail[1], cStart[0], cStart[1]);
        if (dTailStart <= bestDist) {
          bestDist = dTailStart;
          bestIdx = i;
          bestEnd = 'tail';
          bestReverse = false;
        }
        const dTailEnd = dist2D(tail[0], tail[1], cEnd[0], cEnd[1]);
        if (dTailEnd <= bestDist) {
          bestDist = dTailEnd;
          bestIdx = i;
          bestEnd = 'tail';
          bestReverse = true;
        }
        const dHeadEnd = dist2D(head[0], head[1], cEnd[0], cEnd[1]);
        if (dHeadEnd <= bestDist) {
          bestDist = dHeadEnd;
          bestIdx = i;
          bestEnd = 'head';
          bestReverse = false;
        }
        const dHeadStart = dist2D(head[0], head[1], cStart[0], cStart[1]);
        if (dHeadStart <= bestDist) {
          bestDist = dHeadStart;
          bestIdx = i;
          bestEnd = 'head';
          bestReverse = true;
        }
      }

      if (bestIdx < 0) break;
      const picked = openPool.splice(bestIdx, 1)[0].map(([x, y]): Coord2D => [x, y]);
      if (bestReverse) picked.reverse();

      if (bestEnd === 'tail') {
        chain.push(...picked.slice(1));
      } else {
        chain.unshift(...picked.slice(0, -1));
      }
    }

    const cleanedChain = sanitizeOffsetVertices(chain, 1e-9);
    if (
      cleanedChain.length >= 4 &&
      dist2D(
        cleanedChain[0][0],
        cleanedChain[0][1],
        cleanedChain[cleanedChain.length - 1][0],
        cleanedChain[cleanedChain.length - 1][1],
      ) <= tol
    ) {
      cleanedChain[cleanedChain.length - 1] = [cleanedChain[0][0], cleanedChain[0][1]];
      chains.push(cleanedChain);
    } else if (cleanedChain.length >= 2 && polylineTotalLength(cleanedChain) > 1e-9) {
      chains.push(cleanedChain);
    }
  }

  return chains;
}

function isCoord2D(v: OffsetSideOrDirection): v is Coord2D {
  return Array.isArray(v);
}

/**
 * Computes mitered parallel offsets for each stitched open chain or closed ring,
 * safely skipping degenerate segments and zero-area rings.
 */
export function offsetEdgeChains(
  chains: readonly (readonly Coord2D[])[],
  distanceM: number,
  sidePtOrDir: OffsetSideOrDirection = 'outward',
  miterLimit = 5.0,
): Coord2D[][] {
  if (!Number.isFinite(distanceM) || distanceM <= 0) {
    throw new Error(`Offset distance must be > 0, got ${distanceM}`);
  }
  const safeMiter = Number.isFinite(miterLimit) && miterLimit >= 1 ? miterLimit : 5.0;
  const results: Coord2D[][] = [];

  for (const rawChain of chains) {
    const clean = sanitizeOffsetVertices(rawChain, 1e-9);
    if (clean.length < 2 || polylineTotalLength(clean) <= 1e-9) continue;

    const isClosed =
      clean.length >= 4 &&
      dist2D(clean[0][0], clean[0][1], clean[clean.length - 1][0], clean[clean.length - 1][1]) <=
        1e-6;

    let inputPts = clean;
    if (isClosed) {
      inputPts = clean.map(([x, y]): Coord2D => [x, y]);
      inputPts[inputPts.length - 1] = [inputPts[0][0], inputPts[0][1]];
      const open = ensureOpenRing(inputPts);
      if (open.length < 3 || Math.abs(signedRingArea(open)) <= 1e-9) continue;
    } else if (
      clean.length === 3 &&
      dist2D(clean[0][0], clean[0][1], clean[2][0], clean[2][1]) <= 1e-9
    ) {
      continue;
    }

    let resolvedSide: Coord2D | 'left' | 'right';
    if (isCoord2D(sidePtOrDir)) {
      resolvedSide = sidePtOrDir;
    } else if (sidePtOrDir === 'left' || sidePtOrDir === 'right') {
      resolvedSide = sidePtOrDir;
    } else if (isClosed) {
      resolvedSide = sidePtOrDir === 'inward' ? 'left' : 'right';
    } else {
      const turnArea = signedRingArea([...inputPts, inputPts[0]]);
      if (Math.abs(turnArea) > 1e-6) {
        const inwardSide: 'left' | 'right' = turnArea > 0 ? 'left' : 'right';
        resolvedSide =
          sidePtOrDir === 'inward' ? inwardSide : inwardSide === 'left' ? 'right' : 'left';
      } else {
        resolvedSide = sidePtOrDir === 'inward' ? 'left' : 'right';
      }
    }

    try {
      const offsetPts = parallelOffsetPolyline(inputPts, distanceM, resolvedSide, safeMiter);
      const minLen = isClosed ? 4 : 2;
      if (
        offsetPts.length >= minLen &&
        offsetPts.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
      ) {
        results.push(offsetPts);
      }
    } catch {
      // Skip collapsed or degenerate geometry safely
    }
  }

  return results;
}

export function splitEdgeAtPoint(
  graph: PlanarGraph,
  edgeId: string,
  pt: Coord2D,
  tolM = GEOM_TOL_M,
): { readonly nodeId: string; readonly edgeIds: readonly string[] } | null {
  return graph.splitEdgeAt(edgeId, pt[0], pt[1], tolM);
}

export function trimOrExtendEdge(
  graph: PlanarGraph,
  edgeId: string,
  end: 'start' | 'end',
  targetEdgeIds?: readonly string[],
  maxExtendM = 500.0,
): { readonly ok: boolean; readonly newEnd?: Coord2D; readonly targetEdgeId?: string; readonly message?: string } {
  const edge = graph.edges.get(edgeId);
  if (!edge) return { ok: false, message: 'Kanten hittades inte.' };
  const poly = graph.getEdgePolyline(edgeId);
  if (poly.length < 2) return { ok: false, message: 'Kanten har för få punkter.' };

  const endPt = end === 'start' ? poly[0] : poly[poly.length - 1];
  const prevPt = end === 'start' ? poly[1] : poly[poly.length - 2];
  const segLen = dist2D(prevPt[0], prevPt[1], endPt[0], endPt[1]);
  if (segLen <= 1e-9) return { ok: false, message: 'Nollängdssegment kan inte förlängas.' };

  // Unit ray starting at prevPt pointing past endPt
  const ux = (endPt[0] - prevPt[0]) / segLen;
  const uy = (endPt[1] - prevPt[1]) / segLen;

  const targets = targetEdgeIds
    ? targetEdgeIds
        .map((id) => graph.edges.get(id))
        .filter((e): e is NonNullable<typeof e> => Boolean(e && e.id !== edgeId))
    : Array.from(graph.edges.values()).filter((e) => e.id !== edgeId);

  // First check if end segment intersects a target strictly before endPt (trim)
  let bestTrimT = Infinity;
  let bestTrimPt: Coord2D | null = null;
  let bestTrimEdgeId: string | undefined;

  // Also check ray beyond endPt up to maxExtendM (extend)
  let bestExtendT = Infinity;
  let bestExtendPt: Coord2D | null = null;
  let bestExtendEdgeId: string | undefined;

  for (const tEdge of targets) {
    const tPoly = graph.getEdgePolyline(tEdge.id);
    for (let i = 0; i < tPoly.length - 1; i++) {
      const c = tPoly[i];
      const d = tPoly[i + 1];
      const sx = d[0] - c[0];
      const sy = d[1] - c[1];
      const cross = ux * sy - uy * sx;
      if (Math.abs(cross) <= 1e-12) continue;
      const qx = c[0] - prevPt[0];
      const qy = c[1] - prevPt[1];
      const tRay = (qx * sy - qy * sx) / cross;
      const uSeg = (qx * uy - qy * ux) / cross;
      if (uSeg < -1e-9 || uSeg > 1 + 1e-9) continue;

      if (tRay > 1e-6 && tRay < segLen - 1e-6) {
        // Trim back to closest cut towards endPt (largest tRay < segLen)
        const distFromEnd = segLen - tRay;
        if (distFromEnd < bestTrimT) {
          bestTrimT = distFromEnd;
          bestTrimPt = [prevPt[0] + tRay * ux, prevPt[1] + tRay * uy];
          bestTrimEdgeId = tEdge.id;
        }
      } else if (tRay > segLen + 1e-6 && tRay <= segLen + maxExtendM) {
        const extDist = tRay - segLen;
        if (extDist < bestExtendT) {
          bestExtendT = extDist;
          bestExtendPt = [prevPt[0] + tRay * ux, prevPt[1] + tRay * uy];
          bestExtendEdgeId = tEdge.id;
        }
      }
    }
  }

  const chosenPt = bestTrimPt ?? bestExtendPt;
  const chosenTargetId = bestTrimPt ? bestTrimEdgeId : bestExtendEdgeId;
  if (!chosenPt || !chosenTargetId) {
    return { ok: false, message: 'Hittade ingen mållinje att trimma eller förlänga till.' };
  }

  // Split target edge at chosenPt so topology has zero T-junctions
  const splitRes = graph.splitEdgeAt(chosenTargetId, chosenPt[0], chosenPt[1], GEOM_TOL_M);
  const exactPt: Coord2D = splitRes
    ? (() => {
        const n = graph.nodes.get(splitRes.nodeId);
        return n ? [n.x, n.y] : chosenPt;
      })()
    : chosenPt;

  const updatedVerts = [...poly];
  if (end === 'start') updatedVerts[0] = exactPt;
  else updatedVerts[updatedVerts.length - 1] = exactPt;

  const roles = [...edge.roles];
  const props = { ...edge.properties };
  graph.deleteEdge(edge.id);
  graph.addEdge(updatedVerts, roles, props, { snapTolM: GEOM_TOL_M, autoNodeIntersections: false });

  return { ok: true, newEnd: exactPt, targetEdgeId: chosenTargetId };
}

export function splitAreaWithLine(
  graph: PlanarGraph,
  faceId: string,
  cutLine: readonly Coord2D[],
): { readonly ok: boolean; readonly newFaceIds?: readonly string[]; readonly message?: string } {
  const face = graph.faces.get(faceId);
  if (!face) return { ok: false, message: 'Ytan hittades inte.' };
  if (cutLine.length < 2) return { ok: false, message: 'Delningslinjen behöver minst 2 punkter.' };

  const roleForFace: Record<FaceLayerName, BoundaryRole> = {
    planomrade: 'planomradesgrans',
    anvandningsomrade: 'anvandningsgrans',
    egenskapsomrade: 'egenskapsgrans',
    illustration_yta: 'illustration',
  };
  const role = roleForFace[face.layer];

  // Collect face outer + hole boundary segments plus the cut line segments, node & polygonize
  const segments: PlanarSegment[] = [];
  const addRingSegs = (ring: readonly Coord2D[]): void => {
    const closed = ensureClosedRing(ring);
    for (let i = 0; i < closed.length - 1; i++) {
      if (dist2D(closed[i][0], closed[i][1], closed[i + 1][0], closed[i + 1][1]) <= 1e-9) {
        continue;
      }
      segments.push({
        ax: closed[i][0],
        ay: closed[i][1],
        bx: closed[i + 1][0],
        by: closed[i + 1][1],
        sources: [0],
        closure: false,
      });
    }
  };

  addRingSegs(face.outer);
  for (const h of face.holes) addRingSegs(h);
  for (let i = 0; i < cutLine.length - 1; i++) {
    if (dist2D(cutLine[i][0], cutLine[i][1], cutLine[i + 1][0], cutLine[i + 1][1]) <= 1e-9) {
      continue;
    }
    segments.push({
      ax: cutLine[i][0],
      ay: cutLine[i][1],
      bx: cutLine[i + 1][0],
      by: cutLine[i + 1][1],
      sources: [1],
      closure: false,
    });
  }

  const noded = nodeSegments(segments, GEOM_TOL_M);
  const rawFaces = polygonizeGraph(noded);

  const subFaces: Array<{ outer: Coord2D[]; holes: Coord2D[][] }> = [];
  for (const rf of rawFaces) {
    const outer = ensureCCWRing(
      rf.outer.nodes.map((nid): Coord2D => [noded.xs[nid], noded.ys[nid]]),
    );
    if (outer.length < 4) continue;
    // Verify centroid/interior point lies inside original face
    const cx = outer.slice(0, -1).reduce((s, p) => s + p[0], 0) / (outer.length - 1);
    const cy = outer.slice(0, -1).reduce((s, p) => s + p[1], 0) / (outer.length - 1);
    if (!pointInFace2D(cx, cy, face.outer, face.holes)) {
      // Fallback: try midpoint of first chord inside outer
      let inside = false;
      for (let i = 0; i < outer.length - 1; i++) {
        const mx = 0.5 * (outer[i][0] + outer[(i + 2) % (outer.length - 1)][0]);
        const my = 0.5 * (outer[i][1] + outer[(i + 2) % (outer.length - 1)][1]);
        if (pointInRing2D(mx, my, outer) && pointInFace2D(mx, my, face.outer, face.holes)) {
          inside = true;
          break;
        }
      }
      if (!inside) continue;
    }
    const holes = rf.holes.map((h) =>
      ensureCWRing(h.nodes.map((nid): Coord2D => [noded.xs[nid], noded.ys[nid]])),
    );
    subFaces.push({ outer, holes });
  }

  if (subFaces.length < 2) {
    return { ok: false, message: 'Delningslinjen delar inte ytan i två slutna delar.' };
  }

  // Add cutLine as real shared graph edge(s), replace old face with split faces
  graph.addEdge(cutLine, [role], {}, { snapTolM: GEOM_TOL_M, autoNodeIntersections: true });
  const baseProps = { ...face.properties };
  graph.deleteFace(faceId);

  const newIds: string[] = [];
  subFaces.forEach((sf, idx) => {
    const props: FeatureProperties =
      idx === 0
        ? baseProps
        : {
            ...baseProps,
            objekt_uuid: createUuid(),
          };
    newIds.push(graph.addFace(face.layer, sf.outer, sf.holes, props, role));
  });

  return { ok: true, newFaceIds: newIds };
}

function toPcPolygon(outer: readonly Coord2D[], holes: readonly (readonly Coord2D[])[]): PcPolygon {
  const toPcRing = (r: readonly Coord2D[]): PcRing => {
    const closed = ensureClosedRing(r);
    return closed.map(([x, y]): [number, number] => [x, y]);
  };
  return [toPcRing(outer), ...holes.map(toPcRing)];
}

function multiAreaM2(mp: PcMultiPolygon): number {
  let sum = 0;
  for (const poly of mp) {
    if (poly.length === 0) continue;
    const outerA = Math.abs(signedRingArea(poly[0].map(([x, y]): Coord2D => [x, y])));
    const holesA = poly
      .slice(1)
      .reduce((a, h) => a + Math.abs(signedRingArea(h.map(([x, y]): Coord2D => [x, y]))), 0);
    sum += Math.max(0, outerA - holesA);
  }
  return sum;
}

function parseVerticalBound(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Mirrors `validator.ts:hasNonOverlappingVerticalBounds`:
 * returns `true` if the two features' vertical ranges (`vertikal_avgransning_min`/`max`)
 * overlap (or if either lacks vertical bounds), and `false` when both define
 * disjoint vertical intervals (`hiA <= loB || hiB <= loA`).
 */
export function verticalRangesOverlap(
  propsA: FeatureProperties,
  propsB: FeatureProperties,
): boolean {
  const minA = parseVerticalBound(propsA.vertikal_avgransning_min);
  const maxA = parseVerticalBound(propsA.vertikal_avgransning_max);
  const minB = parseVerticalBound(propsB.vertikal_avgransning_min);
  const maxB = parseVerticalBound(propsB.vertikal_avgransning_max);

  const hasA = minA !== null || maxA !== null;
  const hasB = minB !== null || maxB !== null;
  if (!hasA || !hasB) return true;

  const loA = minA ?? -Infinity;
  const hiA = maxA ?? Infinity;
  const loB = minB ?? -Infinity;
  const hiB = maxB ?? Infinity;

  if (loA > hiA || loB > hiB) return true;
  return !(hiA <= loB || hiB <= loA);
}

/**
 * Adapted from O-Tid `fill-over.ts`: subtracts the new area from existing faces
 * in `targetLayer` (skipping vertically disjoint `anvandningsomrade` layers)
 * and inserts the new face cleanly.
 */
export function fillOverArea(
  graph: PlanarGraph,
  targetLayer: FaceLayerName,
  newOuter: readonly Coord2D[],
  newHoles: readonly (readonly Coord2D[])[],
  properties: FeatureProperties,
  minPieceAreaM2 = 0.01,
): {
  readonly createdFaceId: string;
  readonly modifiedFaceIds: readonly string[];
  readonly removedFaceIds: readonly string[];
} {
  const roleForFace: Record<FaceLayerName, BoundaryRole> = {
    planomrade: 'planomradesgrans',
    anvandningsomrade: 'anvandningsgrans',
    egenskapsomrade: 'egenskapsgrans',
    illustration_yta: 'illustration',
  };
  const role = roleForFace[targetLayer];
  const cellPoly = toPcPolygon(newOuter, newHoles);
  const modifiedFaceIds: string[] = [];
  const removedFaceIds: string[] = [];

  for (const face of Array.from(graph.faces.values())) {
    if (face.layer !== targetLayer) continue;
    if (targetLayer === 'anvandningsomrade' && !verticalRangesOverlap(face.properties, properties)) {
      continue;
    }
    const existingPoly = toPcPolygon(face.outer, face.holes);
    let overlap: PcMultiPolygon;
    try {
      overlap = polygonClipping.intersection(existingPoly, cellPoly);
    } catch {
      continue;
    }
    if (multiAreaM2(overlap) <= minPieceAreaM2) continue;

    let diff: PcMultiPolygon;
    try {
      diff = polygonClipping.difference(existingPoly, cellPoly);
    } catch {
      continue;
    }

    const oldProps = { ...face.properties };
    graph.deleteFace(face.id);

    const kept = diff.filter((p) => p.length > 0 && multiAreaM2([p]) >= minPieceAreaM2);
    if (kept.length === 0) {
      removedFaceIds.push(face.id);
      continue;
    }

    kept.forEach((piece, idx) => {
      const pOuter = piece[0].map(([x, y]): Coord2D => [x, y]);
      const pHoles = piece.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
      const pieceProps = idx === 0 ? oldProps : { ...oldProps, objekt_uuid: createUuid() };
      const nid = graph.addFace(targetLayer, pOuter, pHoles, pieceProps, role);
      modifiedFaceIds.push(nid);
    });
  }

  const createdFaceId = graph.addFace(targetLayer, newOuter, newHoles, properties, role);
  return { createdFaceId, modifiedFaceIds, removedFaceIds };
}

/**
 * Adapted from O-Tid `map-project-click-tools.ts:rectangleCorners`.
 * Edge a->b defines orientation and length; c sets perpendicular width.
 */
export function buildThreeClickRectangle(
  a: Coord2D,
  b: Coord2D,
  c: Coord2D,
): Coord2D[] | null {
  const length = dist2D(a[0], a[1], b[0], b[1]);
  if (length <= 1e-6) return null;
  const nx = -(b[1] - a[1]) / length;
  const ny = (b[0] - a[0]) / length;
  const width = (c[0] - a[0]) * nx + (c[1] - a[1]) * ny;
  if (Math.abs(width) < 0.01) return null;
  const p3: Coord2D = [b[0] + nx * width, b[1] + ny * width];
  const p4: Coord2D = [a[0] + nx * width, a[1] + ny * width];
  return [a, b, p3, p4, a];
}

export type CadNumericParseResult =
  | { readonly ok: true; readonly point: Coord2D; readonly description: string }
  | { readonly ok: false; readonly error: string };

function parseSvNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\u00a0/g, '').replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parses AutoCAD-style numeric CAD input with Swedish decimal comma support:
 * - Absolute coordinates: `N 6580123,45 E 152345,67` or `E 152345,67 N 6580123,45` or `6580123,45; 152345,67`
 * - Relative delta: `@dx;dy` (e.g. `@23,47;-15,03`)
 * - Length + angle: `23,47 < 90`, `23,47 100g`, `23,47 45°`, or `23,47` (along `lastAngleRad`)
 *   Angles in `'deg'` (`0°` east CCW, or `'gon'` 400 gon = 360°).
 */
export function parseCadNumericInput(
  rawInput: string,
  anchorPt: Coord2D | null,
  lastAngleRad = 0,
  angleUnit: 'deg' | 'gon' = 'deg',
): CadNumericParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Tom inmatning.' };
  }

  // 1. Named SWEREF coordinate pair: N <n> E <e> or E <e> N <n>
  const neMatch =
    /^\s*N\s*=?\s*([-+]?[\d\s,.]+)\s+E\s*=?\s*([-+]?[\d\s,.]+)\s*$/i.exec(trimmed);
  if (neMatch) {
    const nVal = parseSvNumber(neMatch[1]);
    const eVal = parseSvNumber(neMatch[2]);
    if (nVal !== null && eVal !== null) {
      return { ok: true, point: [eVal, nVal], description: `Absolut koordinat N=${nVal} E=${eVal}` };
    }
  }
  const enMatch =
    /^\s*E\s*=?\s*([-+]?[\d\s,.]+)\s+N\s*=?\s*([-+]?[\d\s,.]+)\s*$/i.exec(trimmed);
  if (enMatch) {
    const eVal = parseSvNumber(enMatch[1]);
    const nVal = parseSvNumber(enMatch[2]);
    if (nVal !== null && eVal !== null) {
      return { ok: true, point: [eVal, nVal], description: `Absolut koordinat N=${nVal} E=${eVal}` };
    }
  }

  // 2. Relative delta: @dx;dy
  if (trimmed.startsWith('@')) {
    if (!anchorPt) {
      return { ok: false, error: 'Sätt en startpunkt först för relativ inmatning (@dx;dy).' };
    }
    const body = trimmed.slice(1).trim();
    const parts = body.includes(';') ? body.split(';') : body.split(/\s+/);
    if (parts.length === 2) {
      const dx = parseSvNumber(parts[0]);
      const dy = parseSvNumber(parts[1]);
      if (dx !== null && dy !== null) {
        return {
          ok: true,
          point: [anchorPt[0] + dx, anchorPt[1] + dy],
          description: `Relativ förflyttning (${dx}, ${dy}) m`,
        };
      }
    }
    return { ok: false, error: 'Ogiltig relativ inmatning. Använd @dx;dy (t.ex. @23,47;0).' };
  }

  // 3. Semicolon coordinate pair without N/E prefix: E;N or N;E (treat > 1e6 as N)
  if (trimmed.includes(';')) {
    const parts = trimmed.split(';');
    if (parts.length === 2) {
      const v0 = parseSvNumber(parts[0]);
      const v1 = parseSvNumber(parts[1]);
      if (v0 !== null && v1 !== null) {
        const isNE = v0 > 4_000_000 && v1 < 2_000_000;
        const pt: Coord2D = isNE ? [v1, v0] : [v0, v1];
        return { ok: true, point: pt, description: `Koordinat E=${pt[0]} N=${pt[1]}` };
      }
    }
  }

  // 4. Length + angle (`L < A`, `L @ A`, `L A°`, `L Ag`) or plain Length (`L`)
  const lenAngMatch =
    /^\s*([\d\s,.]+)\s*(?:[<@]\s*|\s+)(-?[\d\s,.]+)\s*(°|deg|g|gon)?\s*$/i.exec(trimmed);
  if (lenAngMatch) {
    if (!anchorPt) {
      return { ok: false, error: 'Sätt en startpunkt först för längd och vinkel.' };
    }
    const lenM = parseSvNumber(lenAngMatch[1]);
    const angVal = parseSvNumber(lenAngMatch[2]);
    if (lenM !== null && lenM > 0 && angVal !== null) {
      const unitHint = (lenAngMatch[3] ?? '').toLowerCase();
      const useGon = unitHint === 'g' || unitHint === 'gon' || (!unitHint && angleUnit === 'gon');
      const rad = useGon ? (angVal * Math.PI) / 200.0 : (angVal * Math.PI) / 180.0;
      return {
        ok: true,
        point: [anchorPt[0] + lenM * Math.cos(rad), anchorPt[1] + lenM * Math.sin(rad)],
        description: `${lenM} m vid ${angVal}${useGon ? ' gon' : '°'}`,
      };
    }
  }

  // 5. Plain length along active direction
  const plainLen = parseSvNumber(trimmed);
  if (plainLen !== null && plainLen > 0) {
    if (!anchorPt) {
      return { ok: false, error: 'Sätt en startpunkt först för längdinmatning.' };
    }
    return {
      ok: true,
      point: [
        anchorPt[0] + plainLen * Math.cos(lastAngleRad),
        anchorPt[1] + plainLen * Math.sin(lastAngleRad),
      ],
      description: `Längd ${plainLen} m`,
    };
  }

  return {
    ok: false,
    error: 'Kunde inte tolka talet. Ange t.ex. 23,47, 23,47 < 90, @10;5 eller N 6582400 E 142400.',
  };
}

// ---------------------------------------------------------------------------
// F8 CAD & Illustrator Operations:
// Measure, 3-Point Arc / Circle, Fillet (R=0 & R>0), Chamfer, Merge Areas, Transform
// ---------------------------------------------------------------------------

export interface MeasureSegment {
  readonly from: Coord2D;
  readonly to: Coord2D;
  readonly lengthM: number;
  readonly angleDeg: number;
  readonly bearingDeg: number;
}

export interface MeasureResult {
  readonly points: readonly Coord2D[];
  readonly segments: readonly MeasureSegment[];
  readonly lastSegmentLengthM: number;
  readonly lastAngleDeg: number;
  readonly lastBearingDeg: number;
  readonly totalLengthM: number;
  readonly perimeterM: number;
  readonly closedAreaM2: number;
}

function normDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * Pure non-mutating measurement tool (lengths, angles, bearings, and closed area in m²).
 */
export function measurePath(points: readonly Coord2D[]): MeasureResult {
  const segments: MeasureSegment[] = [];
  let totalLengthM = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const angleDeg = len > 1e-12 ? normDeg360((Math.atan2(dy, dx) * 180) / Math.PI) : 0;
    // Surveying bearing: 0° = North (+Y), clockwise
    const bearingDeg = len > 1e-12 ? normDeg360((Math.atan2(dx, dy) * 180) / Math.PI) : 0;
    segments.push({ from: a, to: b, lengthM: len, angleDeg, bearingDeg });
    totalLengthM += len;
  }

  let closedAreaM2 = 0;
  let perimeterM = totalLengthM;
  if (points.length >= 3) {
    const closed = ensureClosedRing(points);
    closedAreaM2 = Math.abs(signedRingArea(closed));
    const closeLen = dist2D(
      points[points.length - 1][0],
      points[points.length - 1][1],
      points[0][0],
      points[0][1],
    );
    perimeterM = totalLengthM + (closeLen > 1e-9 ? closeLen : 0);
  }

  const last = segments[segments.length - 1];
  return {
    points: [...points],
    segments,
    lastSegmentLengthM: last ? last.lengthM : 0,
    lastAngleDeg: last ? last.angleDeg : 0,
    lastBearingDeg: last ? last.bearingDeg : 0,
    totalLengthM,
    perimeterM,
    closedAreaM2,
  };
}

// ---------------------------------------------------------------------------
// 3-Point Arc & Circle (<= 0.005 m sagitta + preserved arc metadata)
// ---------------------------------------------------------------------------

export interface ArcBuildSuccess {
  readonly ok: true;
  readonly points: Coord2D[];
  readonly center: Coord2D;
  readonly radiusM: number;
  readonly startDeg: number;
  readonly endDeg: number;
  readonly sweepDeg: number;
  readonly ccw: boolean;
  readonly maxSagittaM: number;
  readonly metadata: FeatureProperties;
}

export interface ArcBuildFailure {
  readonly ok: false;
  readonly error: string;
}

export type ArcBuildResult = ArcBuildSuccess | ArcBuildFailure;

function computeArcStepCount(
  absSweepRad: number,
  radiusM: number,
  maxSagittaM: number,
): number {
  const safeSagitta = Math.max(1e-6, maxSagittaM);
  let maxStepRad = Math.PI / 8;
  if (radiusM > safeSagitta) {
    const cosHalf = 1 - safeSagitta / radiusM;
    if (cosHalf > -1 && cosHalf < 1) {
      maxStepRad = Math.min(maxStepRad, 2 * Math.acos(cosHalf));
    }
  }
  const rawSteps = Math.ceil(absSweepRad / Math.max(1e-6, maxStepRad));
  return Math.max(4, Math.min(4096, rawSteps));
}

function sampleCircularArc(
  cx: number,
  cy: number,
  radiusM: number,
  startRad: number,
  sweepRad: number,
  maxSagittaM: number,
  exactStart?: Coord2D,
  exactEnd?: Coord2D,
): { readonly points: Coord2D[]; readonly actualSagittaM: number } {
  const steps = computeArcStepCount(Math.abs(sweepRad), radiusM, maxSagittaM);
  const dTheta = sweepRad / steps;
  const pts: Coord2D[] = [];
  for (let i = 0; i <= steps; i++) {
    if (i === 0 && exactStart) {
      pts.push([exactStart[0], exactStart[1]]);
    } else if (i === steps && exactEnd) {
      pts.push([exactEnd[0], exactEnd[1]]);
    } else {
      const a = startRad + dTheta * i;
      pts.push([cx + radiusM * Math.cos(a), cy + radiusM * Math.sin(a)]);
    }
  }
  const actualSagittaM = radiusM * (1 - Math.cos(Math.abs(dTheta) * 0.5));
  return { points: pts, actualSagittaM };
}

/**
 * Builds a circular arc passing from `p1` through `p2` to `p3` with sagitta <= `maxSagittaM` (default 0.005 m)
 * and preserved DXF-compatible arc metadata (`arc_center_x/y`, `arc_radius_m`, `arc_start_deg`, `arc_end_deg`, `arc_json`).
 */
export function buildThreePointArc(
  p1: Coord2D,
  p2: Coord2D,
  p3: Coord2D,
  maxSagittaM = DEFAULT_CAD_ARC_SAGITTA_M,
): ArcBuildResult {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const [x3, y3] = p3;

  if (
    dist2D(x1, y1, x2, y2) <= 1e-6 ||
    dist2D(x2, y2, x3, y3) <= 1e-6 ||
    dist2D(x1, y1, x3, y3) <= 1e-6
  ) {
    return { ok: false, error: 'Bågens tre punkter måste vara åtskilda.' };
  }

  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (Math.abs(d) <= 1e-9) {
    return { ok: false, error: 'De tre punkterna ligger på en rät linje.' };
  }

  const sq1 = x1 * x1 + y1 * y1;
  const sq2 = x2 * x2 + y2 * y2;
  const sq3 = x3 * x3 + y3 * y3;
  const cx = (sq1 * (y2 - y3) + sq2 * (y3 - y1) + sq3 * (y1 - y2)) / d;
  const cy = (sq1 * (x3 - x2) + sq2 * (x1 - x3) + sq3 * (x2 - x1)) / d;
  const radiusM = Math.hypot(x1 - cx, y1 - cy);

  if (!Number.isFinite(radiusM) || radiusM <= 1e-6 || radiusM > 1e6) {
    return { ok: false, error: 'Bågradien är ogiltig eller extremt stor.' };
  }

  const a1 = Math.atan2(y1 - cy, x1 - cx);
  const a2 = Math.atan2(y2 - cy, x2 - cx);
  const a3 = Math.atan2(y3 - cy, x3 - cx);

  const ccwDelta = (from: number, to: number): number => {
    let diff = (to - from) % (Math.PI * 2);
    if (diff < 0) diff += Math.PI * 2;
    return diff;
  };

  const d12Ccw = ccwDelta(a1, a2);
  const d13Ccw = ccwDelta(a1, a3);
  const ccw = d12Ccw < d13Ccw;
  const sweepRad = ccw ? d13Ccw : -(Math.PI * 2 - d13Ccw);

  const sampled = sampleCircularArc(cx, cy, radiusM, a1, sweepRad, maxSagittaM, p1, p3);
  const startDeg = normDeg360((a1 * 180) / Math.PI);
  const endDeg = normDeg360((a3 * 180) / Math.PI);
  const sweepDeg = (sweepRad * 180) / Math.PI;

  const arcMetaJson = JSON.stringify({
    center_x: cx,
    center_y: cy,
    radius_m: radiusM,
    start_deg: startDeg,
    end_deg: endDeg,
    ccw,
    sagitta_m: sampled.actualSagittaM,
  });

  const metadata: FeatureProperties = {
    entity_type: 'ARC',
    arc_center_x: cx,
    arc_center_y: cy,
    arc_radius_m: radiusM,
    arc_start_deg: startDeg,
    arc_end_deg: endDeg,
    arc_ccw: ccw ? 1 : 0,
    arc_sagitta_m: sampled.actualSagittaM,
    arc_json: arcMetaJson,
  };

  return {
    ok: true,
    points: sampled.points,
    center: [cx, cy],
    radiusM,
    startDeg,
    endDeg,
    sweepDeg,
    ccw,
    maxSagittaM: sampled.actualSagittaM,
    metadata,
  };
}

/**
 * Builds a closed circle polyline from center and radius point with sagitta <= `maxSagittaM` (default 0.005 m).
 */
export function buildCircleFromCenterEdge(
  center: Coord2D,
  edgePt: Coord2D,
  maxSagittaM = DEFAULT_CAD_ARC_SAGITTA_M,
): ArcBuildResult {
  const radiusM = dist2D(center[0], center[1], edgePt[0], edgePt[1]);
  if (!Number.isFinite(radiusM) || radiusM <= 1e-4) {
    return { ok: false, error: 'Cirkelns radie måste vara större än 0 m.' };
  }
  const startRad = Math.atan2(edgePt[1] - center[1], edgePt[0] - center[0]);
  const sampled = sampleCircularArc(
    center[0],
    center[1],
    radiusM,
    startRad,
    Math.PI * 2,
    maxSagittaM,
    edgePt,
    edgePt,
  );
  const circleJson = JSON.stringify({
    center_x: center[0],
    center_y: center[1],
    radius_m: radiusM,
    ccw: true,
    sagitta_m: sampled.actualSagittaM,
  });
  return {
    ok: true,
    points: sampled.points,
    center: [center[0], center[1]],
    radiusM,
    startDeg: 0,
    endDeg: 360,
    sweepDeg: 360,
    ccw: true,
    maxSagittaM: sampled.actualSagittaM,
    metadata: {
      entity_type: 'CIRCLE',
      arc_center_x: center[0],
      arc_center_y: center[1],
      arc_radius_m: radiusM,
      arc_sagitta_m: sampled.actualSagittaM,
      arc_json: circleJson,
    },
  };
}

// ---------------------------------------------------------------------------
// Fillet (R=0 sharp join & R>0 tangent arc) and Chamfer (D bevel)
// ---------------------------------------------------------------------------

interface CornerJoinSetup {
  readonly corner: Coord2D;
  readonly uA: Coord2D;
  readonly uB: Coord2D;
  readonly availLenA: number;
  readonly availLenB: number;
  readonly endA: 'start' | 'end';
  readonly endB: 'start' | 'end';
  readonly polyA: Coord2D[];
  readonly polyB: Coord2D[];
}

function solveCornerJoin(
  polyA: Coord2D[],
  polyB: Coord2D[],
  pickA?: Coord2D,
  pickB?: Coord2D,
): { readonly ok: true; readonly setup: CornerJoinSetup } | { readonly ok: false; readonly message: string } {
  if (polyA.length < 2 || polyB.length < 2) {
    return { ok: false, message: 'Valda kanter måste ha minst två punkter.' };
  }

  // Pick which end segment of A and B to intersect
  const endCandA: Array<'start' | 'end'> =
    polyA.length === 2 ? ['end'] : ['start', 'end'];
  const endCandB: Array<'start' | 'end'> =
    polyB.length === 2 ? ['end'] : ['start', 'end'];

  const segForEnd = (poly: Coord2D[], end: 'start' | 'end'): [Coord2D, Coord2D] =>
    end === 'start' ? [poly[0], poly[1]] : [poly[poly.length - 2], poly[poly.length - 1]];

  let best: {
    corner: Coord2D;
    eA: 'start' | 'end';
    eB: 'start' | 'end';
    segA: [Coord2D, Coord2D];
    segB: [Coord2D, Coord2D];
    tA: number;
    tB: number;
    score: number;
  } | null = null;

  for (const eA of endCandA) {
    const segA = segForEnd(polyA, eA);
    const rx = segA[1][0] - segA[0][0];
    const ry = segA[1][1] - segA[0][1];
    if (Math.hypot(rx, ry) <= 1e-9) continue;

    for (const eB of endCandB) {
      const segB = segForEnd(polyB, eB);
      const sx = segB[1][0] - segB[0][0];
      const sy = segB[1][1] - segB[0][1];
      if (Math.hypot(sx, sy) <= 1e-9) continue;

      const cross = rx * sy - ry * sx;
      if (Math.abs(cross) <= 1e-10) continue;

      const qx = segB[0][0] - segA[0][0];
      const qy = segB[0][1] - segA[0][1];
      const tA = (qx * sy - qy * sx) / cross;
      const tB = (qx * ry - qy * rx) / cross;
      const ix = segA[0][0] + tA * rx;
      const iy = segA[0][1] + tA * ry;

      const dEndA = Math.min(dist2D(ix, iy, segA[0][0], segA[0][1]), dist2D(ix, iy, segA[1][0], segA[1][1]));
      const dEndB = Math.min(dist2D(ix, iy, segB[0][0], segB[0][1]), dist2D(ix, iy, segB[1][0], segB[1][1]));
      const pickBonus =
        (pickA ? pointToSegmentDist(pickA[0], pickA[1], segA[0][0], segA[0][1], segA[1][0], segA[1][1]).dist : 0) +
        (pickB ? pointToSegmentDist(pickB[0], pickB[1], segB[0][0], segB[0][1], segB[1][0], segB[1][1]).dist : 0);
      const score = dEndA + dEndB + pickBonus * 2;
      if (!best || score < best.score) {
        best = { corner: [ix, iy], eA, eB, segA, segB, tA, tB, score };
      }
    }
  }

  if (!best) {
    return { ok: false, message: 'Linjerna är parallella och kan inte kopplas ihop.' };
  }

  const resolveEdgeSide = (
    poly: Coord2D[],
    seg: [Coord2D, Coord2D],
    t: number,
    corner: Coord2D,
    pick?: Coord2D,
  ): { end: 'start' | 'end'; u: Coord2D; avail: number } => {
    const [s0, s1] = seg;
    const len = dist2D(s0[0], s0[1], s1[0], s1[1]);
    if (poly.length === 2) {
      if (t <= 1e-6) {
        return {
          end: 'start',
          u: [(s1[0] - s0[0]) / len, (s1[1] - s0[1]) / len],
          avail: dist2D(corner[0], corner[1], s1[0], s1[1]),
        };
      }
      if (t >= 1 - 1e-6) {
        return {
          end: 'end',
          u: [(s0[0] - s1[0]) / len, (s0[1] - s1[1]) / len],
          avail: dist2D(corner[0], corner[1], s0[0], s0[1]),
        };
      }
      // Corner strictly inside segment: keep side of pick (or longer side)
      const d0 = dist2D(s0[0], s0[1], corner[0], corner[1]);
      const d1 = dist2D(s1[0], s1[1], corner[0], corner[1]);
      let keepEndSide = d1 > d0;
      if (pick) {
        const pProj = pointToSegmentDist(pick[0], pick[1], s0[0], s0[1], s1[0], s1[1]);
        keepEndSide = pProj.t >= t;
      }
      if (keepEndSide) {
        return {
          end: 'start',
          u: [(s1[0] - s0[0]) / len, (s1[1] - s0[1]) / len],
          avail: d1,
        };
      }
      return {
        end: 'end',
        u: [(s0[0] - s1[0]) / len, (s0[1] - s1[1]) / len],
        avail: d0,
      };
    }

    // Multi-segment polyline: modify the end closest to corner
    const dFirst = dist2D(poly[0][0], poly[0][1], corner[0], corner[1]);
    const dLast = dist2D(poly[poly.length - 1][0], poly[poly.length - 1][1], corner[0], corner[1]);
    if (dFirst <= dLast) {
      const nextPt = poly[1];
      const avail = dist2D(corner[0], corner[1], nextPt[0], nextPt[1]);
      const segL = Math.max(1e-9, dist2D(poly[0][0], poly[0][1], nextPt[0], nextPt[1]));
      return {
        end: 'start',
        u: [(nextPt[0] - poly[0][0]) / segL, (nextPt[1] - poly[0][1]) / segL],
        avail,
      };
    }
    const prevPt = poly[poly.length - 2];
    const lastPt = poly[poly.length - 1];
    const avail = dist2D(corner[0], corner[1], prevPt[0], prevPt[1]);
    const segL = Math.max(1e-9, dist2D(lastPt[0], lastPt[1], prevPt[0], prevPt[1]));
    return {
      end: 'end',
      u: [(prevPt[0] - lastPt[0]) / segL, (prevPt[1] - lastPt[1]) / segL],
      avail,
    };
  };

  const sideA = resolveEdgeSide(polyA, best.segA, best.tA, best.corner, pickA);
  const sideB = resolveEdgeSide(polyB, best.segB, best.tB, best.corner, pickB);

  return {
    ok: true,
    setup: {
      corner: best.corner,
      uA: sideA.u,
      uB: sideB.u,
      availLenA: sideA.avail,
      availLenB: sideB.avail,
      endA: sideA.end,
      endB: sideB.end,
      polyA,
      polyB,
    },
  };
}

function replaceCornerInRing(
  ring: readonly Coord2D[],
  corner: Coord2D,
  uA: Coord2D,
  uB: Coord2D,
  transitionAtoB: readonly Coord2D[],
): Coord2D[] {
  const open = ensureOpenRing(ring);
  const n = open.length;
  if (n < 3) return ensureClosedRing(ring);
  const idx = open.findIndex((p) => dist2D(p[0], p[1], corner[0], corner[1]) <= GEOM_TOL_M * 2);
  if (idx < 0) return ensureClosedRing(ring);

  const prev = open[(idx - 1 + n) % n];
  const next = open[(idx + 1) % n];
  const vPrev: Coord2D = [prev[0] - corner[0], prev[1] - corner[1]];
  const vNext: Coord2D = [next[0] - corner[0], next[1] - corner[1]];
  const lPrev = Math.max(1e-9, Math.hypot(vPrev[0], vPrev[1]));
  const lNext = Math.max(1e-9, Math.hypot(vNext[0], vNext[1]));
  const dotPrevA = (vPrev[0] * uA[0] + vPrev[1] * uA[1]) / lPrev;
  const dotNextB = (vNext[0] * uB[0] + vNext[1] * uB[1]) / lNext;
  const dotPrevB = (vPrev[0] * uB[0] + vPrev[1] * uB[1]) / lPrev;
  const dotNextA = (vNext[0] * uA[0] + vNext[1] * uA[1]) / lNext;

  const replacement =
    dotPrevA + dotNextB >= dotPrevB + dotNextA
      ? [...transitionAtoB]
      : [...transitionAtoB].reverse();

  const out: Coord2D[] = [];
  for (let i = 0; i < n; i++) {
    if (i === idx) {
      for (const rp of replacement) {
        const tail = out[out.length - 1];
        if (!tail || dist2D(tail[0], tail[1], rp[0], rp[1]) > 1e-9) {
          out.push(rp);
        }
      }
    } else {
      const tail = out[out.length - 1];
      if (!tail || dist2D(tail[0], tail[1], open[i][0], open[i][1]) > 1e-9) {
        out.push(open[i]);
      }
    }
  }
  return ensureClosedRing(out);
}

function applyCornerTransitionToGraph(
  graph: PlanarGraph,
  edgeIdA: string,
  edgeIdB: string,
  setup: CornerJoinSetup,
  endPtA: Coord2D,
  endPtB: Coord2D,
  connectorPts: readonly Coord2D[] | null,
  connectorProps: FeatureProperties,
): { readonly updatedEdgeIds: string[]; readonly connectorEdgeId?: string } {
  const edgeA = graph.edges.get(edgeIdA)!;
  const edgeB = graph.edges.get(edgeIdB)!;
  const rolesA = [...edgeA.roles];
  const rolesB = [...edgeB.roles];
  const propsA = { ...edgeA.properties };
  const propsB = { ...edgeB.properties };
  const unionRoles = Array.from(new Set([...rolesA, ...rolesB]));

  // Snapshot faces referencing either edge so they stay valid after corner update
  const affectedFaces = Array.from(graph.faces.values())
    .filter((f) => f.edgeIds.includes(edgeIdA) || f.edgeIds.includes(edgeIdB))
    .map((f) => ({
      layer: f.layer,
      outer: f.outer.map((p): Coord2D => [p[0], p[1]]),
      holes: f.holes.map((h) => h.map((p): Coord2D => [p[0], p[1]])),
      properties: { ...f.properties },
      role: ROLE_FOR_FACE[f.layer],
    }));

  const newPolyA = [...setup.polyA];
  if (setup.endA === 'start') newPolyA[0] = endPtA;
  else newPolyA[newPolyA.length - 1] = endPtA;

  const newPolyB = [...setup.polyB];
  if (setup.endB === 'start') newPolyB[0] = endPtB;
  else newPolyB[newPolyB.length - 1] = endPtB;

  graph.deleteEdge(edgeIdA);
  graph.deleteEdge(edgeIdB);

  const updatedEdgeIds: string[] = [];
  if (dist2D(newPolyA[0][0], newPolyA[0][1], newPolyA[newPolyA.length - 1][0], newPolyA[newPolyA.length - 1][1]) > 1e-6) {
    updatedEdgeIds.push(
      ...graph.addEdge(newPolyA, rolesA, propsA, { snapTolM: GEOM_TOL_M, autoNodeIntersections: false }),
    );
  }
  if (dist2D(newPolyB[0][0], newPolyB[0][1], newPolyB[newPolyB.length - 1][0], newPolyB[newPolyB.length - 1][1]) > 1e-6) {
    updatedEdgeIds.push(
      ...graph.addEdge(newPolyB, rolesB, propsB, { snapTolM: GEOM_TOL_M, autoNodeIntersections: false }),
    );
  }

  let connectorEdgeId: string | undefined;
  if (connectorPts && connectorPts.length >= 2) {
    const cIds = graph.addEdge(connectorPts, unionRoles, connectorProps, {
      snapTolM: GEOM_TOL_M,
      autoNodeIntersections: false,
    });
    connectorEdgeId = cIds[0];
    updatedEdgeIds.push(...cIds);
  }

  const transition = connectorPts && connectorPts.length >= 2 ? connectorPts : [setup.corner];
  for (const af of affectedFaces) {
    const newOuter = replaceCornerInRing(af.outer, setup.corner, setup.uA, setup.uB, transition);
    const newHoles = af.holes.map((h) =>
      replaceCornerInRing(h, setup.corner, setup.uA, setup.uB, transition),
    );
    if (newOuter.length >= 4 && Math.abs(signedRingArea(newOuter)) > 1e-6) {
      graph.addFace(af.layer, newOuter, newHoles, af.properties, af.role);
    }
  }

  return { updatedEdgeIds, connectorEdgeId };
}

export interface FilletResult {
  readonly ok: boolean;
  readonly cornerPoint?: Coord2D;
  readonly arcEdgeId?: string;
  readonly arcPoints?: readonly Coord2D[];
  readonly updatedEdgeIds?: readonly string[];
  readonly radiusM?: number;
  readonly maxSagittaM?: number;
  readonly message?: string;
}

/**
 * AutoCAD Fillet (`R = 0` sharp corner Trim+Extend join, or `R > 0` tangent circular arc with sagitta <= 0.005 m).
 */
export function filletEdges(
  graph: PlanarGraph,
  edgeIdA: string,
  edgeIdB: string,
  radiusM: number,
  options?: {
    readonly pickA?: Coord2D;
    readonly pickB?: Coord2D;
    readonly maxSagittaM?: number;
  },
): FilletResult {
  if (edgeIdA === edgeIdB) {
    return { ok: false, message: 'Välj två olika kanter att hörnkoppla eller avrunda.' };
  }
  if (!Number.isFinite(radiusM) || radiusM < 0) {
    return { ok: false, message: 'Avrundningsradien måste vara >= 0 m.' };
  }
  if (!graph.edges.has(edgeIdA) || !graph.edges.has(edgeIdB)) {
    return { ok: false, message: 'En av de valda kanterna hittades inte.' };
  }

  const polyA = graph.getEdgePolyline(edgeIdA);
  const polyB = graph.getEdgePolyline(edgeIdB);
  const solved = solveCornerJoin(polyA, polyB, options?.pickA, options?.pickB);
  if (!solved.ok) {
    return { ok: false, message: solved.message };
  }
  const { setup } = solved;

  // R = 0: exact sharp corner join (Trim + Extend in one click)
  if (radiusM <= 1e-9) {
    const res = applyCornerTransitionToGraph(
      graph,
      edgeIdA,
      edgeIdB,
      setup,
      setup.corner,
      setup.corner,
      null,
      {},
    );
    return {
      ok: true,
      cornerPoint: setup.corner,
      updatedEdgeIds: res.updatedEdgeIds,
      radiusM: 0,
      maxSagittaM: 0,
    };
  }

  // R > 0: circular fillet arc tangent to both edges
  const dot = Math.max(-1, Math.min(1, setup.uA[0] * setup.uB[0] + setup.uA[1] * setup.uB[1]));
  const theta = Math.acos(dot);
  if (theta <= 1e-4 || Math.PI - theta <= 1e-4) {
    return { ok: false, message: 'Vinkeln mellan linjerna tillåter inte avrundning.' };
  }

  const tanHalf = Math.tan(theta * 0.5);
  const sinHalf = Math.sin(theta * 0.5);
  const tDist = radiusM / tanHalf;
  if (tDist > setup.availLenA - 1e-6 || tDist > setup.availLenB - 1e-6) {
    return {
      ok: false,
      message: 'Avrundningsradien är för stor för de valda kanterna.',
    };
  }

  const tanA: Coord2D = [
    setup.corner[0] + setup.uA[0] * tDist,
    setup.corner[1] + setup.uA[1] * tDist,
  ];
  const tanB: Coord2D = [
    setup.corner[0] + setup.uB[0] * tDist,
    setup.corner[1] + setup.uB[1] * tDist,
  ];

  const bx = setup.uA[0] + setup.uB[0];
  const by = setup.uA[1] + setup.uB[1];
  const bLen = Math.hypot(bx, by);
  const cDist = radiusM / sinHalf;
  const cx = setup.corner[0] + (bx / bLen) * cDist;
  const cy = setup.corner[1] + (by / bLen) * cDist;

  const angA = Math.atan2(tanA[1] - cy, tanA[0] - cx);
  const angB = Math.atan2(tanB[1] - cy, tanB[0] - cx);
  let sweep = (angB - angA) % (Math.PI * 2);
  if (sweep > Math.PI) sweep -= Math.PI * 2;
  if (sweep < -Math.PI) sweep += Math.PI * 2;

  const sagitta = options?.maxSagittaM ?? DEFAULT_CAD_ARC_SAGITTA_M;
  const sampled = sampleCircularArc(cx, cy, radiusM, angA, sweep, sagitta, tanA, tanB);
  const startDeg = normDeg360((angA * 180) / Math.PI);
  const endDeg = normDeg360((angB * 180) / Math.PI);
  const ccw = sweep >= 0;

  const arcProps: FeatureProperties = {
    entity_type: 'ARC',
    arc_center_x: cx,
    arc_center_y: cy,
    arc_radius_m: radiusM,
    arc_start_deg: startDeg,
    arc_end_deg: endDeg,
    arc_ccw: ccw ? 1 : 0,
    arc_sagitta_m: sampled.actualSagittaM,
    arc_json: JSON.stringify({
      center_x: cx,
      center_y: cy,
      radius_m: radiusM,
      start_deg: startDeg,
      end_deg: endDeg,
      ccw,
      sagitta_m: sampled.actualSagittaM,
    }),
  };

  const res = applyCornerTransitionToGraph(
    graph,
    edgeIdA,
    edgeIdB,
    setup,
    tanA,
    tanB,
    sampled.points,
    arcProps,
  );

  return {
    ok: true,
    cornerPoint: setup.corner,
    arcEdgeId: res.connectorEdgeId,
    arcPoints: sampled.points,
    updatedEdgeIds: res.updatedEdgeIds,
    radiusM,
    maxSagittaM: sampled.actualSagittaM,
  };
}

export interface ChamferResult {
  readonly ok: boolean;
  readonly cornerPoint?: Coord2D;
  readonly chamferEdgeId?: string;
  readonly points?: readonly [Coord2D, Coord2D];
  readonly updatedEdgeIds?: readonly string[];
  readonly message?: string;
}

/**
 * AutoCAD Chamfer: bevels corner between two edges by exact distances `distanceA` and `distanceB` (m).
 */
export function chamferEdges(
  graph: PlanarGraph,
  edgeIdA: string,
  edgeIdB: string,
  distanceA: number,
  distanceB = distanceA,
  options?: {
    readonly pickA?: Coord2D;
    readonly pickB?: Coord2D;
  },
): ChamferResult {
  if (edgeIdA === edgeIdB) {
    return { ok: false, message: 'Välj två olika kanter att avfasa.' };
  }
  if (!Number.isFinite(distanceA) || distanceA <= 0 || !Number.isFinite(distanceB) || distanceB <= 0) {
    return { ok: false, message: 'Avfasningsavståndet måste vara större än 0 m.' };
  }
  if (!graph.edges.has(edgeIdA) || !graph.edges.has(edgeIdB)) {
    return { ok: false, message: 'En av de valda kanterna hittades inte.' };
  }

  const polyA = graph.getEdgePolyline(edgeIdA);
  const polyB = graph.getEdgePolyline(edgeIdB);
  const solved = solveCornerJoin(polyA, polyB, options?.pickA, options?.pickB);
  if (!solved.ok) {
    return { ok: false, message: solved.message };
  }
  const { setup } = solved;

  if (distanceA > setup.availLenA - 1e-6 || distanceB > setup.availLenB - 1e-6) {
    return { ok: false, message: 'Avfasningsavståndet är för stort för de valda kanterna.' };
  }

  const ptA: Coord2D = [
    setup.corner[0] + setup.uA[0] * distanceA,
    setup.corner[1] + setup.uA[1] * distanceA,
  ];
  const ptB: Coord2D = [
    setup.corner[0] + setup.uB[0] * distanceB,
    setup.corner[1] + setup.uB[1] * distanceB,
  ];

  const res = applyCornerTransitionToGraph(
    graph,
    edgeIdA,
    edgeIdB,
    setup,
    ptA,
    ptB,
    [ptA, ptB],
    {},
  );

  return {
    ok: true,
    cornerPoint: setup.corner,
    chamferEdgeId: res.connectorEdgeId,
    points: [ptA, ptB],
    updatedEdgeIds: res.updatedEdgeIds,
  };
}

// ---------------------------------------------------------------------------
// Merge Adjacent Faces (Illustrator Pathfinder / Shape Builder)
// ---------------------------------------------------------------------------

export interface MergeFacesResult {
  readonly ok: boolean;
  readonly mergedFaceId?: string;
  readonly removedEdgeIds?: readonly string[];
  readonly areaM2?: number;
  readonly message?: string;
}

export function mergeAdjacentFaces(
  graph: PlanarGraph,
  faceIdA: string,
  faceIdB: string,
): MergeFacesResult {
  if (faceIdA === faceIdB) {
    return { ok: false, message: 'Välj två olika ytor att slå ihop.' };
  }
  const faceA = graph.faces.get(faceIdA);
  const faceB = graph.faces.get(faceIdB);
  if (!faceA || !faceB) {
    return { ok: false, message: 'En av de valda ytorna hittades inte.' };
  }
  if (faceA.layer !== faceB.layer) {
    return {
      ok: false,
      message: 'Ytorna måste tillhöra samma lager (t.ex. två användnings- eller två egenskapsytor).',
    };
  }

  const polyA = toPcPolygon(faceA.outer, faceA.holes);
  const polyB = toPcPolygon(faceB.outer, faceB.holes);
  let united: PcMultiPolygon;
  try {
    united = polygonClipping.union(polyA, polyB);
  } catch {
    return { ok: false, message: 'Kunde inte slå ihop ytorna geometriskt.' };
  }

  if (united.length !== 1 || united[0].length === 0) {
    return {
      ok: false,
      message: 'Ytorna måste gränsa till varandra längs en delad kant för att slås ihop.',
    };
  }

  const mergedPoly = united[0];
  const mergedOuter = mergedPoly[0].map(([x, y]): Coord2D => [x, y]);
  const mergedHoles = mergedPoly.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
  const areaM2 = multiAreaM2(united);
  const role = ROLE_FOR_FACE[faceA.layer];
  const keptProps = { ...faceA.properties };

  // Identify edges shared solely between faceA and faceB (not referenced by any other face)
  const sharedCandidateIds = faceA.edgeIds.filter((eid) => faceB.edgeIds.includes(eid));
  const otherFaceEdgeIds = new Set<string>();
  for (const f of graph.faces.values()) {
    if (f.id === faceIdA || f.id === faceIdB) continue;
    for (const eid of f.edgeIds) otherFaceEdgeIds.add(eid);
  }

  graph.deleteFace(faceIdA);
  graph.deleteFace(faceIdB);

  const removedEdgeIds: string[] = [];
  for (const eid of sharedCandidateIds) {
    if (otherFaceEdgeIds.has(eid)) continue;
    const edge = graph.edges.get(eid);
    if (!edge) continue;
    // Keep egenskapslinje or planomradesgrans if this merge is on an inner layer
    if (
      faceA.layer !== 'planomrade' &&
      (edge.roles.includes('planomradesgrans') || edge.roles.includes('egenskapslinje'))
    ) {
      continue;
    }
    if (graph.deleteEdge(eid)) {
      removedEdgeIds.push(eid);
    }
  }

  const mergedFaceId = graph.addFace(faceA.layer, mergedOuter, mergedHoles, keptProps, role);
  return {
    ok: true,
    mergedFaceId,
    removedEdgeIds,
    areaM2,
  };
}

// ---------------------------------------------------------------------------
// Transform: Move / Copy / Rotate / Mirror with full PlanarGraph precision
// ---------------------------------------------------------------------------

export type TransformSpec =
  | { readonly kind: 'translate'; readonly dx: number; readonly dy: number; readonly copy?: boolean }
  | { readonly kind: 'rotate'; readonly origin: Coord2D; readonly angleDeg: number; readonly copy?: boolean }
  | { readonly kind: 'mirror'; readonly lineA: Coord2D; readonly lineB: Coord2D; readonly copy?: boolean };

export interface TransformTarget {
  readonly kind: 'face' | 'edge' | 'point';
  readonly id: string;
}

export interface TransformResult {
  readonly ok: boolean;
  readonly newTarget?: TransformTarget;
  readonly message?: string;
}

export function transformCoord2D(pt: Coord2D, spec: TransformSpec): Coord2D {
  const [x, y] = pt;
  if (spec.kind === 'translate') {
    return [x + spec.dx, y + spec.dy];
  }
  if (spec.kind === 'rotate') {
    const rad = (spec.angleDeg * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const rx = x - spec.origin[0];
    const ry = y - spec.origin[1];
    return [
      spec.origin[0] + rx * cosR - ry * sinR,
      spec.origin[1] + rx * sinR + ry * cosR,
    ];
  }
  // Mirror across line (lineA, lineB)
  const dx = spec.lineB[0] - spec.lineA[0];
  const dy = spec.lineB[1] - spec.lineA[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) return [x, y];
  const vx = x - spec.lineA[0];
  const vy = y - spec.lineA[1];
  const t = (vx * dx + vy * dy) / lenSq;
  const projX = spec.lineA[0] + t * dx;
  const projY = spec.lineA[1] + t * dy;
  return [2 * projX - x, 2 * projY - y];
}

export function previewTransformedCoords(
  graph: PlanarGraph,
  target: TransformTarget,
  spec: TransformSpec,
): { readonly rings: Coord2D[][]; readonly lines: Coord2D[][]; readonly points: Coord2D[] } {
  if (target.kind === 'point') {
    const p = graph.points.get(target.id);
    return {
      rings: [],
      lines: [],
      points: p ? [transformCoord2D([p.x, p.y], spec)] : [],
    };
  }
  if (target.kind === 'edge') {
    const poly = graph.getEdgePolyline(target.id);
    return {
      rings: [],
      lines: poly.length >= 2 ? [poly.map((pt) => transformCoord2D(pt, spec))] : [],
      points: [],
    };
  }
  const face = graph.faces.get(target.id);
  if (!face) return { rings: [], lines: [], points: [] };
  return {
    rings: [
      face.outer.map((pt) => transformCoord2D(pt, spec)),
      ...face.holes.map((h) => h.map((pt) => transformCoord2D(pt, spec))),
    ],
    lines: [],
    points: [],
  };
}

export function transformGraphTarget(
  graph: PlanarGraph,
  target: TransformTarget,
  spec: TransformSpec,
): TransformResult {
  if (spec.kind === 'mirror') {
    if (dist2D(spec.lineA[0], spec.lineA[1], spec.lineB[0], spec.lineB[1]) <= 1e-6) {
      return { ok: false, message: 'Speglingslinjen måste ha två skilda punkter.' };
    }
  }

  const isCopy = Boolean(spec.copy);

  if (target.kind === 'point') {
    const pt = graph.points.get(target.id);
    if (!pt) return { ok: false, message: 'Punkten hittades inte.' };
    const [nx, ny] = transformCoord2D([pt.x, pt.y], spec);
    if (isCopy) {
      const nextProps = { ...pt.properties, objekt_uuid: createUuid() };
      const nid = graph.addPointFeature(pt.layer, nx, ny, nextProps);
      return { ok: true, newTarget: { kind: 'point', id: nid } };
    }
    graph.movePointFeature(pt.id, nx, ny);
    return { ok: true, newTarget: { kind: 'point', id: pt.id } };
  }

  if (target.kind === 'edge') {
    const edge = graph.edges.get(target.id);
    if (!edge) return { ok: false, message: 'Linjen hittades inte.' };
    const poly = graph.getEdgePolyline(edge.id);
    if (poly.length < 2) return { ok: false, message: 'Linjen har för få punkter.' };
    const nextPoly = poly.map((p) => transformCoord2D(p, spec));
    const nextProps: FeatureProperties = isCopy
      ? { ...edge.properties, objekt_uuid: createUuid() }
      : { ...edge.properties };
    // Transform arc center metadata if present
    if (
      typeof nextProps['arc_center_x'] === 'number' &&
      typeof nextProps['arc_center_y'] === 'number'
    ) {
      const [ncx, ncy] = transformCoord2D(
        [nextProps['arc_center_x'], nextProps['arc_center_y']],
        spec,
      );
      nextProps['arc_center_x'] = ncx;
      nextProps['arc_center_y'] = ncy;
    }

    const roles = [...edge.roles];
    if (!isCopy) {
      const usedByFace = Array.from(graph.faces.values()).some((f) => f.edgeIds.includes(edge.id));
      if (usedByFace) {
        return {
          ok: false,
          message: 'Kanten tillhör en yta — välj ytan eller använd Kopiera.',
        };
      }
      graph.deleteEdge(edge.id);
    }
    const ids = graph.addEdge(nextPoly, roles, nextProps, {
      snapTolM: GEOM_TOL_M,
      autoNodeIntersections: true,
    });
    if (ids.length === 0) return { ok: false, message: 'Kunde inte skapa transformerad linje.' };
    return { ok: true, newTarget: { kind: 'edge', id: ids[0] } };
  }

  // Face transform
  const face = graph.faces.get(target.id);
  if (!face) return { ok: false, message: 'Ytan hittades inte.' };
  const role = ROLE_FOR_FACE[face.layer];
  const nextOuter = face.outer.map((p) => transformCoord2D(p, spec));
  const nextHoles = face.holes.map((h) => h.map((p) => transformCoord2D(p, spec)));
  const nextProps: FeatureProperties = isCopy
    ? { ...face.properties, objekt_uuid: createUuid() }
    : { ...face.properties };

  if (!isCopy) {
    const oldEdgeIds = [...face.edgeIds];
    graph.deleteFace(face.id);
    const stillUsed = new Set<string>();
    for (const f of graph.faces.values()) {
      for (const eid of f.edgeIds) stillUsed.add(eid);
    }
    for (const eid of oldEdgeIds) {
      if (stillUsed.has(eid)) continue;
      const e = graph.edges.get(eid);
      if (e && !e.roles.includes('egenskapslinje')) {
        graph.deleteEdge(eid);
      }
    }
  }

  const newFaceId = graph.addFace(face.layer, nextOuter, nextHoles, nextProps, role);
  return { ok: true, newTarget: { kind: 'face', id: newFaceId } };
}

// ---------------------------------------------------------------------------
// Provision stamping ("Välj bestämmelse -> Klicka på ytor") & CAD Geometry Pick
// ---------------------------------------------------------------------------

function propStrClean(props: FeatureProperties, key: string): string {
  const v = props[key];
  return v === null || v === undefined ? '' : String(v).trim();
}

export function provisionPropertiesSignature(
  layer: FaceLayerName,
  props: FeatureProperties,
): string {
  const kat = propStrClean(props, 'katalog_uuid');
  const bet =
    layer === 'anvandningsomrade'
      ? propStrClean(props, 'primar_beteckning') || propStrClean(props, 'kombinerad_beteckning')
      : propStrClean(props, 'beteckning');
  const form = propStrClean(props, 'formulering');
  return `${layer}|${kat}|${bet}|${form}`;
}

export type CellStampAction = 'add' | 'replace' | 'combine' | 'uncombine' | 'remove' | 'punch_out';

export interface CellInspectionResult {
  readonly cellAreaM2: number;
  readonly underlyingUse: {
    readonly faceId: string;
    readonly beteckning: string;
    readonly anvandningsform: string | null;
  } | null;
  readonly existingEgenskaper: ReadonlyArray<{
    readonly faceId: string;
    readonly beteckning: string;
    readonly formulering: string;
    readonly symbolTyp: string;
    readonly signature: string;
    readonly isExactMatch: boolean;
    readonly coversCell: boolean;
  }>;
  readonly predictedAction: CellStampAction;
  readonly matchingFaceId: string | null;
  readonly formMismatchWarning: string | null;
}

function faceAreaM2(outer: readonly Coord2D[], holes: readonly (readonly Coord2D[])[]): number {
  const outerA = Math.abs(signedRingArea(ensureClosedRing(outer)));
  const holesA = holes.reduce((acc, h) => acc + Math.abs(signedRingArea(ensureClosedRing(h))), 0);
  return Math.max(0, outerA - holesA);
}

function overlapAreaM2(
  outerA: readonly Coord2D[],
  holesA: readonly (readonly Coord2D[])[],
  outerB: readonly Coord2D[],
  holesB: readonly (readonly Coord2D[])[],
): number {
  try {
    const inter = polygonClipping.intersection(
      toPcPolygon(outerA, holesA),
      toPcPolygon(outerB, holesB),
    );
    return multiAreaM2(inter);
  } catch {
    return 0;
  }
}

export function inspectCellProvisions(
  graph: PlanarGraph,
  cellOuter: readonly Coord2D[],
  cellHoles: readonly (readonly Coord2D[])[],
  targetLayer: FaceLayerName,
  activeProps?: FeatureProperties,
  opts?: { readonly combineUse?: boolean },
): CellInspectionResult {
  const cellArea = faceAreaM2(cellOuter, cellHoles);
  let underlyingUse: CellInspectionResult['underlyingUse'] = null;
  let bestUseOverlap = 0;
  let coveringUseFaceId: string | null = null;
  const existingEgenskaper: Array<{
    readonly faceId: string;
    readonly beteckning: string;
    readonly formulering: string;
    readonly symbolTyp: string;
    readonly signature: string;
    readonly isExactMatch: boolean;
    readonly coversCell: boolean;
  }> = [];

  let exactUseFaceId: string | null = null;
  const activeSig = activeProps ? provisionPropertiesSignature(targetLayer, activeProps) : '';
  const reqFormLower = activeProps ? propStrClean(activeProps, 'anvandningsform').toLowerCase() : '';

  for (const face of graph.faces.values()) {
    if (face.layer !== 'anvandningsomrade' && face.layer !== 'egenskapsomrade') continue;
    if (activeProps && !verticalRangesOverlap(face.properties, activeProps)) continue;
    const interArea = overlapAreaM2(cellOuter, cellHoles, face.outer, face.holes);
    if (interArea <= 0.01) continue;
    const fArea = faceAreaM2(face.outer, face.holes);
    const ratioCell = cellArea > 1e-6 ? interArea / cellArea : 0;
    const ratioFace = fArea > 1e-6 ? interArea / fArea : 0;
    const isExact = ratioCell >= 0.985 && ratioFace >= 0.985;
    const coversCell = ratioCell >= 0.985;

    if (face.layer === 'anvandningsomrade') {
      const faceForm = propStrClean(face.properties, 'anvandningsform') || null;
      const curBestMatchesForm = Boolean(
        reqFormLower && underlyingUse?.anvandningsform?.toLowerCase() === reqFormLower,
      );
      const candMatchesForm = Boolean(
        reqFormLower && faceForm?.toLowerCase() === reqFormLower,
      );
      if (
        interArea > bestUseOverlap + 1e-3 ||
        (Math.abs(interArea - bestUseOverlap) <= 1e-3 && candMatchesForm && !curBestMatchesForm)
      ) {
        bestUseOverlap = interArea;
        underlyingUse = {
          faceId: face.id,
          beteckning:
            propStrClean(face.properties, 'kombinerad_beteckning') ||
            propStrClean(face.properties, 'primar_beteckning'),
          anvandningsform: faceForm,
        };
      }
      if (coversCell && coveringUseFaceId === null) {
        coveringUseFaceId = face.id;
      }
      if (isExact && exactUseFaceId === null) {
        exactUseFaceId = face.id;
      }
    } else if (face.layer === 'egenskapsomrade' && coversCell) {
      existingEgenskaper.push({
        faceId: face.id,
        beteckning: propStrClean(face.properties, 'beteckning'),
        formulering: propStrClean(face.properties, 'formulering'),
        symbolTyp: propStrClean(face.properties, 'symbol_typ'),
        signature: provisionPropertiesSignature('egenskapsomrade', face.properties),
        isExactMatch: isExact,
        coversCell,
      });
    }
  }

  let predictedAction: CellStampAction = 'add';
  let matchingFaceId: string | null = null;
  let formMismatchWarning: string | null = null;

  if (targetLayer === 'anvandningsomrade') {
    const baseUseId = exactUseFaceId ?? coveringUseFaceId;
    if (opts?.combineUse && baseUseId && activeProps) {
      const baseFace = graph.faces.get(baseUseId);
      if (baseFace) {
        const newForm = propStrClean(activeProps, 'anvandningsform');
        const existForm = propStrClean(baseFace.properties, 'anvandningsform');
        if (newForm && existForm && newForm.toLowerCase() !== existForm.toLowerCase()) {
          formMismatchWarning = `Kan inte kombinera ${newForm} med ${existForm} på samma yta.`;
        }
        const primBet = propStrClean(baseFace.properties, 'primar_beteckning');
        const primUuid = propStrClean(baseFace.properties, 'katalog_uuid');
        const secBet = propStrClean(baseFace.properties, 'sekundar_anvandning');
        const secUuid = propStrClean(baseFace.properties, 'sekundar_katalog_uuid');
        const newBet =
          propStrClean(activeProps, 'primar_beteckning') ||
          propStrClean(activeProps, 'kombinerad_beteckning');
        const newUuid = propStrClean(activeProps, 'katalog_uuid');

        if (secBet && newBet === secBet && (!newUuid || !secUuid || newUuid === secUuid)) {
          predictedAction = 'uncombine';
          matchingFaceId = baseFace.id;
        } else if (newBet === primBet && (!newUuid || !primUuid || newUuid === primUuid)) {
          predictedAction = 'replace';
          matchingFaceId = baseFace.id;
        } else {
          predictedAction = 'combine';
          matchingFaceId = baseFace.id;
        }
      }
    } else if (exactUseFaceId) {
      predictedAction = 'replace';
      matchingFaceId = exactUseFaceId;
    } else {
      predictedAction = 'add';
    }
  } else if (targetLayer === 'egenskapsomrade' && activeSig) {
    const exactMatch = existingEgenskaper.find((e) => e.signature === activeSig && e.isExactMatch);
    if (exactMatch) {
      predictedAction = 'remove';
      matchingFaceId = exactMatch.faceId;
    } else {
      const supersetMatch = existingEgenskaper.find(
        (e) => e.signature === activeSig && e.coversCell && !e.isExactMatch,
      );
      if (supersetMatch) {
        predictedAction = 'punch_out';
        matchingFaceId = supersetMatch.faceId;
      }
    }

    const reqForm = activeProps ? propStrClean(activeProps, 'anvandningsform') : '';
    if (
      reqForm &&
      underlyingUse?.anvandningsform &&
      reqForm.toLowerCase() !== underlyingUse.anvandningsform.toLowerCase()
    ) {
      formMismatchWarning = `Obs: gäller ${reqForm}, men ytan är ${underlyingUse.anvandningsform} (${underlyingUse.beteckning || 'användning'}).`;
    }
  }

  return {
    cellAreaM2: cellArea,
    underlyingUse,
    existingEgenskaper,
    predictedAction,
    matchingFaceId,
    formMismatchWarning,
  };
}

export interface ApplyProvisionCellResult {
  readonly ok: boolean;
  readonly action: CellStampAction;
  readonly faceId: string | null;
  readonly warning: string | null;
}

/**
 * Stamps or toggles a plan provision onto an enclosed cell:
 * - `anvandningsomrade`: updates an identical face in-place or splits/clips overlaps cleanly (zero overlap!).
 * - `egenskapsomrade`: stacks alongside other provisions; toggles off if identical provision already covers
 *   the exact cell; punches out a hole if identical provision covers a larger superset face.
 */
export function applyProvisionToCell(
  graph: PlanarGraph,
  targetLayer: FaceLayerName,
  cellOuter: readonly Coord2D[],
  cellHoles: readonly (readonly Coord2D[])[],
  properties: FeatureProperties,
  opts?: { readonly toggleIfSame?: boolean; readonly minPieceAreaM2?: number; readonly combineUse?: boolean },
): ApplyProvisionCellResult {
  const toggleIfSame = opts?.toggleIfSame ?? true;
  const minPiece = opts?.minPieceAreaM2 ?? 0.01;
  const combineUse = Boolean(opts?.combineUse);
  const inspection = inspectCellProvisions(graph, cellOuter, cellHoles, targetLayer, properties, {
    combineUse,
  });

  if (targetLayer === 'planomrade') {
    const existingPlans = Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade');
    const preserved = existingPlans.length > 0 ? { ...existingPlans[0].properties, ...properties } : { ...properties };
    for (const old of existingPlans) {
      graph.deleteFace(old.id);
    }
    const fid = graph.addFace('planomrade', cellOuter, cellHoles, preserved, 'planomradesgrans');
    return { ok: true, action: existingPlans.length > 0 ? 'replace' : 'add', faceId: fid, warning: null };
  }

  if (targetLayer === 'anvandningsomrade') {
    if (combineUse && inspection.formMismatchWarning) {
      return {
        ok: false,
        action: 'combine',
        faceId: null,
        warning: inspection.formMismatchWarning,
      };
    }

    if (
      combineUse &&
      (inspection.predictedAction === 'combine' || inspection.predictedAction === 'uncombine') &&
      inspection.matchingFaceId
    ) {
      const baseFace = graph.faces.get(inspection.matchingFaceId);
      if (baseFace) {
        const primBet = propStrClean(baseFace.properties, 'primar_beteckning');
        const newBet =
          propStrClean(properties, 'primar_beteckning') ||
          propStrClean(properties, 'kombinerad_beteckning');
        const newUuid = propStrClean(properties, 'katalog_uuid');

        const patchProps: FeatureProperties =
          inspection.predictedAction === 'combine'
            ? {
                sekundar_anvandning: newBet || null,
                sekundar_katalog_uuid: newUuid || null,
                kombinerad_beteckning: primBet ? `${primBet}${newBet}` : newBet,
              }
            : {
                sekundar_anvandning: null,
                sekundar_katalog_uuid: null,
                kombinerad_beteckning: primBet || null,
              };

        const baseArea = faceAreaM2(baseFace.outer, baseFace.holes);
        const interArea = overlapAreaM2(cellOuter, cellHoles, baseFace.outer, baseFace.holes);
        const isExact = baseArea > 1e-6 && interArea / baseArea >= 0.985;

        if (isExact) {
          graph.updateFaceProperties(baseFace.id, patchProps);
          return {
            ok: true,
            action: inspection.predictedAction,
            faceId: baseFace.id,
            warning: null,
          };
        }

        const subProps: FeatureProperties = {
          ...baseFace.properties,
          ...patchProps,
          objekt_uuid: createUuid(),
        };
        const fo = fillOverArea(graph, 'anvandningsomrade', cellOuter, cellHoles, subProps, minPiece);
        return {
          ok: true,
          action: inspection.predictedAction,
          faceId: fo.createdFaceId,
          warning: null,
        };
      }
    }

    if (inspection.predictedAction === 'replace' && inspection.matchingFaceId) {
      const existingFace = graph.faces.get(inspection.matchingFaceId);
      if (existingFace) {
        const nextProps: FeatureProperties = {
          ...properties,
          sekundar_anvandning: properties['sekundar_anvandning'] ?? null,
          sekundar_katalog_uuid: properties['sekundar_katalog_uuid'] ?? null,
          objekt_uuid:
            propStrClean(existingFace.properties, 'objekt_uuid') ||
            propStrClean(properties, 'objekt_uuid') ||
            createUuid(),
        };
        graph.updateFaceProperties(existingFace.id, nextProps);
        return { ok: true, action: 'replace', faceId: existingFace.id, warning: null };
      }
    }
    const fo = fillOverArea(graph, 'anvandningsomrade', cellOuter, cellHoles, properties, minPiece);
    return { ok: true, action: 'add', faceId: fo.createdFaceId, warning: null };
  }

  if (targetLayer === 'egenskapsomrade') {
    if (toggleIfSame && inspection.predictedAction === 'remove' && inspection.matchingFaceId) {
      graph.deleteFace(inspection.matchingFaceId);
      return { ok: true, action: 'remove', faceId: null, warning: null };
    }

    if (toggleIfSame && inspection.predictedAction === 'punch_out' && inspection.matchingFaceId) {
      const sup = graph.faces.get(inspection.matchingFaceId);
      if (sup) {
        let diff: PcMultiPolygon;
        try {
          diff = polygonClipping.difference(
            toPcPolygon(sup.outer, sup.holes),
            toPcPolygon(cellOuter, cellHoles),
          );
        } catch {
          return {
            ok: false,
            action: 'punch_out',
            faceId: sup.id,
            warning: 'Kunde inte stansa ut delområdet ur befintlig egenskapsyta.',
          };
        }
        const oldProps = { ...sup.properties };
        graph.deleteFace(sup.id);
        let firstNewId: string | null = null;
        const kept = diff.filter((p) => p.length > 0 && multiAreaM2([p]) >= minPiece);
        kept.forEach((piece, idx) => {
          const pOuter = piece[0].map(([x, y]): Coord2D => [x, y]);
          const pHoles = piece.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
          const pieceProps = idx === 0 ? oldProps : { ...oldProps, objekt_uuid: createUuid() };
          const nid = graph.addFace('egenskapsomrade', pOuter, pHoles, pieceProps, 'egenskapsgrans');
          if (idx === 0) firstNewId = nid;
        });
        return { ok: true, action: 'punch_out', faceId: firstNewId, warning: null };
      }
    }

    // Prevent double-stacking of the EXACT SAME egenskapsbestämmelse on partially overlapping faces
    const activeSig = provisionPropertiesSignature('egenskapsomrade', properties);
    if (activeSig) {
      const cellPoly = toPcPolygon(cellOuter, cellHoles);
      for (const face of Array.from(graph.faces.values())) {
        if (face.layer !== 'egenskapsomrade') continue;
        if (!verticalRangesOverlap(face.properties, properties)) continue;
        if (provisionPropertiesSignature('egenskapsomrade', face.properties) !== activeSig) continue;
        const existingPoly = toPcPolygon(face.outer, face.holes);
        let overlap: PcMultiPolygon;
        try {
          overlap = polygonClipping.intersection(existingPoly, cellPoly);
        } catch {
          continue;
        }
        if (multiAreaM2(overlap) <= minPiece) continue;
        let diff: PcMultiPolygon;
        try {
          diff = polygonClipping.difference(existingPoly, cellPoly);
        } catch {
          continue;
        }
        const oldProps = { ...face.properties };
        graph.deleteFace(face.id);
        const kept = diff.filter((p) => p.length > 0 && multiAreaM2([p]) >= minPiece);
        kept.forEach((piece, idx) => {
          const pOuter = piece[0].map(([x, y]): Coord2D => [x, y]);
          const pHoles = piece.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
          const pieceProps = idx === 0 ? oldProps : { ...oldProps, objekt_uuid: createUuid() };
          graph.addFace('egenskapsomrade', pOuter, pHoles, pieceProps, 'egenskapsgrans');
        });
      }
    }

    const fid = graph.addFace(
      'egenskapsomrade',
      cellOuter,
      cellHoles,
      properties,
      'egenskapsgrans',
    );
    return {
      ok: true,
      action: 'add',
      faceId: fid,
      warning: inspection.formMismatchWarning,
    };
  }

  const fid = graph.addFace(
    targetLayer,
    cellOuter,
    cellHoles,
    properties,
    ROLE_FOR_FACE[targetLayer],
  );
  return { ok: true, action: 'add', faceId: fid, warning: null };
}

export interface OverlappingFaceSummary {
  readonly id: string;
  readonly layer: FaceLayerName;
  readonly beteckning: string;
  readonly formulering: string;
  readonly symbolTyp: string;
}

function summarizeFaceForStack(face: {
  readonly id: string;
  readonly layer: FaceLayerName;
  readonly properties: FeatureProperties;
}): OverlappingFaceSummary {
  const bet =
    face.layer === 'anvandningsomrade'
      ? propStrClean(face.properties, 'kombinerad_beteckning') ||
        propStrClean(face.properties, 'primar_beteckning')
      : propStrClean(face.properties, 'beteckning');
  return {
    id: face.id,
    layer: face.layer,
    beteckning: bet,
    formulering: propStrClean(face.properties, 'formulering'),
    symbolTyp: propStrClean(face.properties, 'symbol_typ'),
  };
}

/**
 * Finds a guaranteed interior point of a face (safe for concave polygons and rings with holes).
 */
export function findInteriorPointInFace(
  outer: readonly Coord2D[],
  holes: readonly (readonly Coord2D[])[],
): Coord2D | null {
  const ring = ensureClosedRing(outer);
  if (ring.length < 4) return null;

  // 1. Fast check: vertex centroid
  const n = ring.length - 1;
  let sx = 0;
  let sy = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    sx += ring[i][0];
    sy += ring[i][1];
    if (ring[i][1] < minY) minY = ring[i][1];
    if (ring[i][1] > maxY) maxY = ring[i][1];
  }
  const c: Coord2D = [sx / n, sy / n];
  if (pointInFace2D(c[0], c[1], ring, holes)) return c;

  // 2. Horizontal scanlines across outer + hole rings -> pick widest interior span midpoint
  const allRings: ReadonlyArray<readonly Coord2D[]> = [ring, ...holes.map(ensureClosedRing)];
  const ySamples: number[] = [];
  for (const frac of [0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875, 0.05, 0.95]) {
    ySamples.push(minY + (maxY - minY) * frac);
  }
  let bestPt: Coord2D | null = null;
  let bestSpan = -1;

  for (const y of ySamples) {
    const xs: number[] = [];
    for (const r of allRings) {
      for (let i = 0; i < r.length - 1; i++) {
        const [x1, y1] = r[i];
        const [x2, y2] = r[i + 1];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          const t = (y - y1) / (y2 - y1);
          xs.push(x1 + t * (x2 - x1));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const span = xs[i + 1] - xs[i];
      if (span <= bestSpan || span <= 1e-6) continue;
      const mx = 0.5 * (xs[i] + xs[i + 1]);
      if (pointInFace2D(mx, y, ring, holes)) {
        bestSpan = span;
        bestPt = [mx, y];
      }
    }
  }
  return bestPt;
}

export function getOverlappingFacesAtPoint(
  graph: PlanarGraph,
  pt: Coord2D,
): readonly OverlappingFaceSummary[] {
  const rank: Readonly<Record<FaceLayerName, number>> = {
    egenskapsomrade: 0,
    anvandningsomrade: 1,
    planomrade: 2,
    illustration_yta: 3,
  };
  const out: OverlappingFaceSummary[] = [];
  for (const face of graph.faces.values()) {
    if (!pointInFace2D(pt[0], pt[1], face.outer, face.holes)) continue;
    out.push(summarizeFaceForStack(face));
  }
  return out.sort((a, b) => rank[a.layer] - rank[b.layer]);
}

/**
 * Returns all `anvandningsomrade` and `egenskapsomrade` faces genuinely overlapping `faceId`
 * (safe for rings with holes and concave polygons — never leaks adjacent neighbors via corner vertices).
 */
export function getOverlappingFacesForFace(
  graph: PlanarGraph,
  faceId: string,
  minOverlapAreaM2 = 0.01,
): readonly OverlappingFaceSummary[] {
  const target = graph.faces.get(faceId);
  if (!target) return [];
  const rank: Readonly<Record<FaceLayerName, number>> = {
    egenskapsomrade: 0,
    anvandningsomrade: 1,
    planomrade: 2,
    illustration_yta: 3,
  };
  const out: OverlappingFaceSummary[] = [];
  for (const face of graph.faces.values()) {
    if (face.layer !== 'anvandningsomrade' && face.layer !== 'egenskapsomrade') continue;
    if (face.id === target.id) {
      out.push(summarizeFaceForStack(face));
      continue;
    }
    const interArea = overlapAreaM2(target.outer, target.holes, face.outer, face.holes);
    if (interArea > minOverlapAreaM2) {
      out.push(summarizeFaceForStack(face));
    }
  }
  return out.sort((a, b) => rank[a.layer] - rank[b.layer]);
}

export interface CadPickHit {
  readonly kind: 'polygon' | 'polyline';
  readonly coords: Coord2D[];
  readonly holes: readonly Coord2D[][];
  readonly dxfLayer: string;
  readonly distanceM: number;
  readonly lengthM: number;
  readonly areaM2: number | null;
}

function polylineLengthM(pts: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += dist2D(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
  }
  return sum;
}

function extractCadFeatureRingsAndLines(
  geom: EngineGeometry,
): Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> {
  const out: Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> = [];
  const walk = (g: EngineGeometry): void => {
    switch (g.type) {
      case 'LineString':
        if (g.coordinates.length >= 2) {
          const pts = g.coordinates.map(([x, y]): Coord2D => [x, y]);
          const closed =
            pts.length >= 4 &&
            dist2D(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]) <=
              GEOM_TOL_M * 5;
          out.push({ coords: pts, holes: [], isPolygon: closed });
        }
        break;
      case 'MultiLineString':
        for (const line of g.coordinates) {
          if (line.length < 2) continue;
          const pts = line.map(([x, y]): Coord2D => [x, y]);
          const closed =
            pts.length >= 4 &&
            dist2D(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]) <=
              GEOM_TOL_M * 5;
          out.push({ coords: pts, holes: [], isPolygon: closed });
        }
        break;
      case 'Polygon':
        if (g.coordinates[0] && g.coordinates[0].length >= 4) {
          const holes = g.coordinates
            .slice(1)
            .filter((r) => r.length >= 4)
            .map((r) => ensureClosedRing(r.map(([x, y]): Coord2D => [x, y])));
          out.push({
            coords: g.coordinates[0].map(([x, y]): Coord2D => [x, y]),
            holes,
            isPolygon: true,
          });
        }
        break;
      case 'MultiPolygon':
      case 'MultiPolygonZ':
        for (const poly of g.coordinates) {
          if (poly[0] && poly[0].length >= 4) {
            const holes = poly
              .slice(1)
              .filter((r) => r.length >= 4)
              .map((r) => ensureClosedRing(r.map(([x, y]): Coord2D => [x, y])));
            out.push({
              coords: poly[0].map(([x, y]): Coord2D => [x, y]),
              holes,
              isPolygon: true,
            });
          }
        }
        break;
      case 'GeometryCollection':
        for (const sub of g.geometries) walk(sub);
        break;
      default:
        break;
    }
  };
  walk(geom);
  return out;
}

/**
 * Picks the closest visible CAD/grundkarta polyline or polygon to `cursorPt`.
 * Prioritizes edges within `pickTolM` (breaking near-ties in favor of smaller/more specific objects),
 * falling back to the smallest enclosing closed polygon.
 */
export function findNearestCadFeature(
  features: readonly EngineFeature[],
  cursorPt: Coord2D,
  pickTolM: number,
): CadPickHit | null {
  let bestEdge: CadPickHit | null = null;
  let bestContaining: CadPickHit | null = null;
  const TIE_EPS_M = 0.02;

  for (let fi = 0; fi < features.length; fi++) {
    const feat = features[fi];
    if (!feat.geometry) continue;
    const dxfLayer =
      propStrClean(feat.properties, 'dxf_layer') ||
      propStrClean(feat.properties, 'fastighet') ||
      propStrClean(feat.properties, 'gatunamn') ||
      'Grundkarta';
    const pieces = extractCadFeatureRingsAndLines(feat.geometry);
    for (const piece of pieces) {
      const pts = piece.coords;
      if (pts.length < 2) continue;
      // Quick bbox rejection
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = pts[i];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (
        cursorPt[0] < minX - pickTolM ||
        cursorPt[0] > maxX + pickTolM ||
        cursorPt[1] < minY - pickTolM ||
        cursorPt[1] > maxY + pickTolM
      ) {
        continue;
      }

      let minD = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const d = pointToSegmentDist(
          cursorPt[0],
          cursorPt[1],
          pts[i][0],
          pts[i][1],
          pts[i + 1][0],
          pts[i + 1][1],
        ).dist;
        if (d < minD) minD = d;
      }

      if (minD <= pickTolM) {
        const closed = piece.isPolygon ? ensureClosedRing(pts) : pts;
        const areaM2 = piece.isPolygon ? faceAreaM2(closed, piece.holes) : null;
        const lenM = polylineLengthM(closed);
        const isCloser = !bestEdge || minD < bestEdge.distanceM - TIE_EPS_M;
        const isTieSmaller =
          bestEdge !== null &&
          Math.abs(minD - bestEdge.distanceM) <= TIE_EPS_M &&
          ((areaM2 !== null && bestEdge.areaM2 !== null && areaM2 < bestEdge.areaM2) ||
            (areaM2 === null && bestEdge.areaM2 !== null) ||
            (areaM2 === null && bestEdge.areaM2 === null && lenM < bestEdge.lengthM));
        if (isCloser || isTieSmaller) {
          bestEdge = {
            kind: piece.isPolygon && areaM2 !== null && areaM2 > 0.01 ? 'polygon' : 'polyline',
            coords: closed,
            holes: piece.holes,
            dxfLayer,
            distanceM: minD,
            lengthM: lenM,
            areaM2: areaM2 !== null && areaM2 > 0.01 ? areaM2 : null,
          };
        }
      } else if (
        piece.isPolygon &&
        cursorPt[0] >= minX &&
        cursorPt[0] <= maxX &&
        cursorPt[1] >= minY &&
        cursorPt[1] <= maxY
      ) {
        const closed = ensureClosedRing(pts);
        if (pointInFace2D(cursorPt[0], cursorPt[1], closed, piece.holes)) {
          const areaM2 = faceAreaM2(closed, piece.holes);
          if (areaM2 > 0.01 && (!bestContaining || areaM2 < (bestContaining.areaM2 ?? Infinity))) {
            bestContaining = {
              kind: 'polygon',
              coords: closed,
              holes: piece.holes,
              dxfLayer,
              distanceM: minD,
              lengthM: polylineLengthM(closed),
              areaM2,
            };
          }
        }
      }
    }
  }

  return bestEdge ?? bestContaining;
}

export interface CadLayerExtractionResult {
  readonly pieces: ReadonlyArray<{
    readonly coords: Coord2D[];
    readonly holes: Coord2D[][];
    readonly isPolygon: boolean;
  }>;
  readonly totalFound: number;
  readonly truncated: boolean;
}

export function extractPolylinesFromCadFeatures(
  features: readonly EngineFeature[],
  maxItems = 400,
): CadLayerExtractionResult {
  const out: Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> = [];
  let totalFound = 0;
  for (const feat of features) {
    if (!feat.geometry) continue;
    const pieces = extractCadFeatureRingsAndLines(feat.geometry);
    for (const p of pieces) {
      if (p.coords.length < 2) continue;
      totalFound += 1;
      if (out.length < maxItems) {
        out.push(p);
      }
    }
  }
  return { pieces: out, totalFound, truncated: totalFound > out.length };
}

export function extractPolylinesFromCadLayer(
  features: readonly EngineFeature[],
  dxfLayer: string,
  maxItems = 400,
): Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> {
  const target = dxfLayer.trim().toLowerCase();
  const matching = features.filter(
    (feat) => propStrClean(feat.properties, 'dxf_layer').toLowerCase() === target,
  );
  return [...extractPolylinesFromCadFeatures(matching, maxItems).pieces];
}

export interface PlanBoundaryFromUsesResult {
  readonly ok: boolean;
  readonly faceIds: readonly string[];
  readonly totalAreaM2: number;
  readonly message: string;
}

/**
 * Computes the union of all `anvandningsomrade` faces in `graph` and creates/replaces
 * `planomrade` around their outer boundary ring(s).
 */
export function buildPlanBoundaryFromUseAreas(
  graph: PlanarGraph,
  minAreaM2 = 0.01,
): PlanBoundaryFromUsesResult {
  const useFaces = Array.from(graph.faces.values()).filter(
    (f) => f.layer === 'anvandningsomrade',
  );
  if (useFaces.length === 0) {
    return {
      ok: false,
      faceIds: [],
      totalAreaM2: 0,
      message: 'Det finns inga användningsområden att skapa plangräns runt.',
    };
  }

  const polys = useFaces.map((f) => toPcPolygon(f.outer, f.holes));
  let merged: PcMultiPolygon;
  try {
    merged = polygonClipping.union(polys[0], ...polys.slice(1));
  } catch {
    return {
      ok: false,
      faceIds: [],
      totalAreaM2: 0,
      message: 'Kunde inte beräkna sammanslagen yttre plangräns.',
    };
  }

  const validPolys = merged.filter((p) => p.length > 0 && multiAreaM2([p]) >= minAreaM2);
  if (validPolys.length === 0) {
    return {
      ok: false,
      faceIds: [],
      totalAreaM2: 0,
      message: 'Användningsområdena har för liten sammanlagd area.',
    };
  }

  const existingPlans = Array.from(graph.faces.values()).filter(
    (f) => f.layer === 'planomrade',
  );
  const preservedProps: FeatureProperties =
    existingPlans.length > 0 ? { ...existingPlans[0].properties } : {};
  for (const old of existingPlans) {
    graph.deleteFace(old.id);
  }

  const createdIds: string[] = [];
  let totalAreaM2 = 0;
  validPolys.forEach((poly, idx) => {
    const outer = ensureClosedRing(poly[0].map(([x, y]): Coord2D => [x, y]));
    const holes = poly
      .slice(1)
      .map((h) => ensureClosedRing(h.map(([x, y]): Coord2D => [x, y])))
      .filter((h) => Math.abs(signedRingArea(h)) >= minAreaM2);
    const props: FeatureProperties =
      idx === 0
        ? {
            ...preservedProps,
            objekt_uuid: propStrClean(preservedProps, 'objekt_uuid') || createUuid(),
          }
        : { ...preservedProps, objekt_uuid: createUuid() };
    const fid = graph.addFace('planomrade', outer, holes, props, 'planomradesgrans');
    createdIds.push(fid);
    totalAreaM2 += multiAreaM2([poly]);
  });

  return {
    ok: true,
    faceIds: createdIds,
    totalAreaM2,
    message:
      createdIds.length === 1
        ? `Plangräns skapad runt ritade ytor (${formatera(totalAreaM2, 1)} m²).`
        : `Plangräns skapad runt ${createdIds.length} delområden (${formatera(totalAreaM2, 1)} m²).`,
  };
}
