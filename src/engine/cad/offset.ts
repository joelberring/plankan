/**
 * Parallel polyline offset, multi-line chain stitching, and batch chain offset.
 * `parallelOffsetPolyline` ported from `plankarta_core/cad_magic_fill:create_parallel_offset_line`.
 */

import { bufferPolygon2D, polygonArea2D } from '../envelope3d';
import {
  dist2D,
  ensureCCWRing,
  ensureClosedRing,
  ensureOpenRing,
  pointInRing2D,
  pointToSegmentDist,
  signedRingArea,
} from '../topology';
import type { Coord2D } from '../types';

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
