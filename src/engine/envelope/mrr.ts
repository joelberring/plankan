import type { Pair as PcPair, Polygon as PcPolygon } from 'polygon-clipping';
import { orient2d } from 'robust-predicates';
import type { Coord2D } from '../types';
import {
  bufferPolygon2D,
  ensureCCW,
  intersectPolygons,
  multiPolygonArea2D,
  polygonArea2D,
  polygonCentroid2D,
  representativePoint2D,
} from './geom2d';
import type { MrrFrame } from './types';

function convexHull2D(points: readonly PcPair[]): PcPair[] {
  const unique: PcPair[] = [];
  const sorted = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  for (const p of sorted) {
    const prev = unique[unique.length - 1];
    if (!prev || Math.abs(prev[0] - p[0]) > 1e-12 || Math.abs(prev[1] - p[1]) > 1e-12) {
      unique.push(p);
    }
  }
  if (unique.length <= 2) return unique;

  const lower: PcPair[] = [];
  for (const p of unique) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2];
      const b = lower[lower.length - 1];
      if (orient2d(a[0], a[1], b[0], b[1], p[0], p[1]) <= 0) lower.pop();
      else break;
    }
    lower.push(p);
  }
  const upper: PcPair[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2) {
      const a = upper[upper.length - 2];
      const b = upper[upper.length - 1];
      if (orient2d(a[0], a[1], b[0], b[1], p[0], p[1]) <= 0) upper.pop();
      else break;
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function principalMrrFrame(poly: PcPolygon): MrrFrame {
  const outer = poly[0] ?? [];
  const hull = convexHull2D(outer.slice(0, Math.max(0, outer.length - 1)));
  if (hull.length < 3) {
    const [cx, cy] = polygonCentroid2D(poly);
    return { cx, cy, uDir: [1, 0], vDir: [0, 1], halfL: 1, halfW: 1 };
  }

  let bestArea = Infinity;
  let bestE0: Coord2D = [1, 0];
  let bestE1: Coord2D = [0, 1];
  let bestLen0 = 1;
  let bestLen1 = 1;
  let bestCx = 0;
  let bestCy = 0;
  let bestAxisAlignedScore = -1;

  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const elen = Math.hypot(ex, ey);
    if (elen <= 1e-12) continue;
    const ux = ex / elen;
    const uy = ey / elen;
    const vx = -uy;
    const vy = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of hull) {
      const u = p[0] * ux + p[1] * uy;
      const v = p[0] * vx + p[1] * vy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const lenU = maxU - minU;
    const lenV = maxV - minV;
    const area = lenU * lenV;
    const axisScore = Math.max(Math.abs(ux), Math.abs(uy));

    if (
      area < bestArea - 1e-9 ||
      (Math.abs(area - bestArea) <= 1e-9 && axisScore > bestAxisAlignedScore + 1e-9)
    ) {
      bestArea = area;
      bestAxisAlignedScore = axisScore;
      bestE0 = [ux, uy];
      bestE1 = [vx, vy];
      bestLen0 = lenU;
      bestLen1 = lenV;
      const midU = 0.5 * (minU + maxU);
      const midV = 0.5 * (minV + maxV);
      bestCx = midU * ux + midV * vx;
      bestCy = midU * uy + midV * vy;
    }
  }

  let uDir: Coord2D = bestLen0 >= bestLen1 ? bestE0 : bestE1;
  const uNorm = Math.hypot(uDir[0], uDir[1]);
  if (uNorm > 1e-12) uDir = [uDir[0] / uNorm, uDir[1] / uNorm];
  else uDir = [1, 0];

  if (uDir[0] < -1e-6) {
    uDir = [-uDir[0], -uDir[1]];
  } else if (Math.abs(uDir[0]) <= 1e-6 && uDir[1] > 0) {
    uDir = [0, -1];
  }
  const vDir: Coord2D = [-uDir[1], uDir[0]];

  return {
    cx: bestCx,
    cy: bestCy,
    uDir,
    vDir,
    halfL: 0.5 * Math.max(bestLen0, bestLen1, 0.2),
    halfW: 0.5 * Math.max(Math.min(bestLen0, bestLen1), 0.2),
  };
}

export function uvToXy(u: number, v: number, frame: MrrFrame): Coord2D {
  return [
    frame.cx + u * frame.uDir[0] + v * frame.vDir[0],
    frame.cy + u * frame.uDir[1] + v * frame.vDir[1],
  ];
}

export function xyToUv(x: number, y: number, frame: MrrFrame): Coord2D {
  const dx = x - frame.cx;
  const dy = y - frame.cy;
  return [
    dx * frame.uDir[0] + dy * frame.uDir[1],
    dx * frame.vDir[0] + dy * frame.vDir[1],
  ];
}

export function shrinkToTargetArea(poly: PcPolygon, targetAreaM2: number): PcPolygon {
  const area = polygonArea2D(poly);
  if (targetAreaM2 <= 0 || area <= targetAreaM2) return poly;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly[0] ?? []) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const maxSpan = Math.max(maxX - minX, maxY - minY, 1.0);

  let lo = 0.0;
  let hi = maxSpan * 0.5;
  let bestPoly: PcPolygon | null = null;

  for (let iter = 0; iter < 28; iter++) {
    const mid = 0.5 * (lo + hi);
    const shrunk = bufferPolygon2D(poly, -mid);
    if (shrunk.length === 0) {
      hi = mid;
      continue;
    }
    const sArea = multiPolygonArea2D(shrunk);
    if (sArea > targetAreaM2) {
      lo = mid;
    } else {
      bestPoly = shrunk.reduce((a, b) => (polygonArea2D(a) >= polygonArea2D(b) ? a : b));
      hi = mid;
    }
  }

  if (
    bestPoly !== null &&
    polygonArea2D(bestPoly) >= targetAreaM2 * 0.85 &&
    polygonArea2D(bestPoly) <= targetAreaM2 * 1.0001
  ) {
    return bestPoly;
  }

  // Fallback: proportional scaling around representative point clipped to original polygon
  const [ox, oy] = representativePoint2D(poly);
  let loS = 0.01;
  let hiS = 1.0;
  let bestScaled: PcPolygon | null = null;
  for (let iter = 0; iter < 28; iter++) {
    const midS = 0.5 * (loS + hiS);
    const scaled: PcPolygon = poly.map((ring) =>
      ring.map(([x, y]): PcPair => [ox + (x - ox) * midS, oy + (y - oy) * midS]),
    );
    const clipped = intersectPolygons([scaled], [poly]);
    if (clipped.length === 0) {
      hiS = midS;
      continue;
    }
    const totalA = multiPolygonArea2D(clipped);
    if (totalA > targetAreaM2) {
      hiS = midS;
    } else {
      bestScaled = clipped.reduce((a, b) => (polygonArea2D(a) >= polygonArea2D(b) ? a : b));
      loS = midS;
    }
  }
  return bestScaled ?? bestPoly ?? poly;
}

export function rectPolyFromUv(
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
    ensureCCW([
      [p0[0], p0[1]],
      [p1[0], p1[1]],
      [p2[0], p2[1]],
      [p3[0], p3[1]],
      [p0[0], p0[1]],
    ]),
  ];
}
