/**
 * 2D/3D polygon sanitization, bounding boxes, and robust union/difference operations
 * using `polygon-clipping` with `clipper2-js` fallback.
 */

import { Clipper, FillRule, Path64, Paths64, Point64 } from 'clipper2-js';
import polygonClipping, {
  type MultiPolygon as PcMultiPolygon,
  type Pair as PcPair,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import { pointInPolygon2D, polygonArea2D } from '../envelope3d';
import type { EngineGeometry } from '../types';
import {
  CLIPPER_SCALE,
  MAX_LOCAL_SPAN_FOR_CLIPPER,
  MIN_RING_AREA,
  MIN_VERT_DIST,
  type BBox2D,
  type Poly3,
  type Pt3,
} from './types';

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

function nearSame2D(a: PcPair, b: PcPair, tol = MIN_VERT_DIST): boolean {
  return Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
}

/**
 * Sanitize a raw 2D coordinate ring: drop NaN/Infinity, remove consecutive duplicates
 * and zero-width backtrack spikes, ensure proper closure and non-negligible area.
 */
export function sanitizeRing2D(
  coords: readonly (readonly number[])[],
  minVertDist = MIN_VERT_DIST,
  minRingArea = MIN_RING_AREA,
): PcRing {
  const out: PcPair[] = [];
  for (const c of coords) {
    if (!c || c.length < 2) continue;
    const x = c[0];
    const y = c[1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const pt: PcPair = [x, y];
    const prev = out[out.length - 1];
    if (prev && nearSame2D(prev, pt, minVertDist)) continue;
    // Drop immediate backtrack spike A -> B -> A
    if (out.length >= 2 && nearSame2D(out[out.length - 2], pt, minVertDist)) {
      out.pop();
      continue;
    }
    out.push(pt);
  }

  while (out.length >= 2 && nearSame2D(out[out.length - 1], out[0], minVertDist)) {
    out.pop();
  }
  // Drop wrap-around spike if first vertex causes a spike with second and last
  while (out.length >= 3 && nearSame2D(out[1], out[out.length - 1], minVertDist)) {
    out.shift();
    if (out.length >= 2 && nearSame2D(out[out.length - 1], out[0], minVertDist)) {
      out.pop();
    }
  }

  if (out.length < 3) return [];
  out.push([out[0][0], out[0][1]]);
  if (Math.abs(signedArea2D(out)) <= minRingArea) return [];
  return out;
}

/**
 * Sanitize an array of raw rings `[outer, ...holes]` into a normalized `PcPolygon`
 * (CCW outer ring, CW holes) or `null` if degenerate.
 */
export function sanitizePolygon2D(rings: readonly (readonly (readonly number[])[])[]): PcPolygon | null {
  if (rings.length === 0) return null;
  const ext = sanitizeRing2D(rings[0]);
  if (ext.length < 4) return null;
  const extArea = signedArea2D(ext);
  if (Math.abs(extArea) <= MIN_RING_AREA) return null;
  const normExt = extArea >= 0 ? ext : [...ext].reverse();

  const poly: PcPolygon = [normExt];
  for (let i = 1; i < rings.length; i++) {
    const hr = sanitizeRing2D(rings[i]);
    if (hr.length < 4) continue;
    const ha = signedArea2D(hr);
    if (Math.abs(ha) <= MIN_RING_AREA) continue;
    poly.push(ha <= 0 ? hr : [...hr].reverse());
  }
  return polygonArea2D(poly) > MIN_RING_AREA ? poly : null;
}

/**
 * Extract and sanitize all 2D polygons from an `EngineGeometry`.
 */
export function sanitizeGeometryPolygons2D(geom: EngineGeometry | null | undefined): PcPolygon[] {
  if (!geom) return [];
  const out: PcPolygon[] = [];
  if (geom.type === 'Polygon') {
    const clean = sanitizePolygon2D(geom.coordinates);
    if (clean) out.push(clean);
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      const clean = sanitizePolygon2D(poly);
      if (clean) out.push(clean);
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) {
      out.push(...sanitizeGeometryPolygons2D(sub));
    }
  }
  return out;
}

export function makeCleanPolygon(
  outerPts: readonly PcPair[],
  holes: readonly (readonly PcPair[])[] = [],
): PcPolygon | null {
  return sanitizePolygon2D([outerPts, ...holes]);
}

function sanitizeRing3D(coords: readonly (readonly number[])[]): Pt3[] {
  const out: Pt3[] = [];
  for (const c of coords) {
    if (!c || c.length < 2) continue;
    const x = c[0];
    const y = c[1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0.0;
    const prev = out[out.length - 1];
    if (
      prev &&
      Math.abs(prev[0] - x) <= MIN_VERT_DIST &&
      Math.abs(prev[1] - y) <= MIN_VERT_DIST &&
      Math.abs(prev[2] - z) <= MIN_VERT_DIST
    ) {
      continue;
    }
    out.push([x, y, z]);
  }
  while (
    out.length >= 2 &&
    Math.abs(out[out.length - 1][0] - out[0][0]) <= MIN_VERT_DIST &&
    Math.abs(out[out.length - 1][1] - out[0][1]) <= MIN_VERT_DIST &&
    Math.abs(out[out.length - 1][2] - out[0][2]) <= MIN_VERT_DIST
  ) {
    out.pop();
  }
  if (out.length < 3) return [];
  out.push([out[0][0], out[0][1], out[0][2]]);
  return out;
}

export function extractPoly3List(geom: EngineGeometry | null | undefined): Poly3[] {
  if (!geom) return [];
  if (geom.type === 'Polygon') {
    const r = geom.coordinates.map(sanitizeRing3D).filter((ring) => ring.length >= 4);
    return r.length > 0 ? [r] : [];
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    const out: Poly3[] = [];
    for (const p of geom.coordinates) {
      const r = p.map(sanitizeRing3D).filter((ring) => ring.length >= 4);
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

export function polygonBbox2D(poly: PcPolygon): BBox2D | null {
  const outer = poly[0];
  if (!outer || outer.length < 4) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of outer) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

export function polysBbox2D(polys: readonly PcPolygon[]): BBox2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const poly of polys) {
    const b = polygonBbox2D(poly);
    if (!b) continue;
    any = true;
    if (b[0] < minX) minX = b[0];
    if (b[1] < minY) minY = b[1];
    if (b[2] > maxX) maxX = b[2];
    if (b[3] > maxY) maxY = b[3];
  }
  return any ? [minX, minY, maxX, maxY] : null;
}

export function poly3Bbox2D(polys3: readonly Poly3[]): BBox2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const poly3 of polys3) {
    const outer = poly3[0];
    if (!outer) continue;
    for (const [x, y] of outer) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      any = true;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return any ? [minX, minY, maxX, maxY] : null;
}

export function bboxesOverlap(a: BBox2D, b: BBox2D, pad = 0): boolean {
  return !(
    a[2] + pad < b[0] ||
    a[0] - pad > b[2] ||
    a[3] + pad < b[1] ||
    a[1] - pad > b[3]
  );
}

function shiftPolygon(poly: PcPolygon, dx: number, dy: number): PcPolygon {
  return poly.map((ring) => ring.map(([x, y]): PcPair => [x + dx, y + dy]));
}

function normalizeMultiPolygon(raw: PcMultiPolygon, dx = 0, dy = 0): PcPolygon[] {
  const out: PcPolygon[] = [];
  for (const poly of raw) {
    const shifted =
      dx === 0 && dy === 0
        ? poly
        : poly.map((ring) => ring.map(([x, y]): PcPair => [x + dx, y + dy]));
    const clean = sanitizePolygon2D(shifted);
    if (clean) out.push(clean);
  }
  return out;
}

function polygonToClipperPaths(
  poly: PcPolygon,
  ox: number,
  oy: number,
  out: Paths64,
): boolean {
  for (let rIdx = 0; rIdx < poly.length; rIdx++) {
    const ring = poly[rIdx];
    if (ring.length < 4) continue;
    const path = new Path64();
    for (let i = 0; i < ring.length - 1; i++) {
      const lx = ring[i][0] - ox;
      const ly = ring[i][1] - oy;
      if (
        !Number.isFinite(lx) ||
        !Number.isFinite(ly) ||
        Math.abs(lx) > MAX_LOCAL_SPAN_FOR_CLIPPER ||
        Math.abs(ly) > MAX_LOCAL_SPAN_FOR_CLIPPER
      ) {
        return false;
      }
      path.push(new Point64(Math.round(lx * CLIPPER_SCALE), Math.round(ly * CLIPPER_SCALE)));
    }
    if (path.length < 3) continue;
    const area = Clipper.area(path);
    const wantPositive = rIdx === 0;
    if ((wantPositive && area < 0) || (!wantPositive && area > 0)) {
      path.reverse();
    }
    if (Math.abs(area) > 0) {
      out.push(path);
    }
  }
  return true;
}

function clipperPathsToPolygons(res: Paths64, ox: number, oy: number): PcPolygon[] {
  if (res.length === 0) return [];
  const minScaledArea = MIN_RING_AREA * CLIPPER_SCALE * CLIPPER_SCALE;
  const outers: Array<{ ring: PcRing; absArea: number }> = [];
  const holes: PcRing[] = [];

  for (const p of res) {
    if (p.length < 3) continue;
    const area = Clipper.area(p);
    if (Math.abs(area) <= minScaledArea) continue;
    const ring: PcRing = [];
    for (const pt of p) {
      ring.push([ox + pt.x / CLIPPER_SCALE, oy + pt.y / CLIPPER_SCALE]);
    }
    ring.push([ring[0][0], ring[0][1]]);
    if (area > 0) {
      const clean = sanitizeRing2D(ring);
      if (clean.length >= 4) {
        const sa = signedArea2D(clean);
        outers.push({
          ring: sa >= 0 ? clean : [...clean].reverse(),
          absArea: Math.abs(sa),
        });
      }
    } else {
      const clean = sanitizeRing2D(ring);
      if (clean.length >= 4) {
        const sa = signedArea2D(clean);
        holes.push(sa <= 0 ? clean : [...clean].reverse());
      }
    }
  }

  // Sort ascending by area so each hole attaches to its tightest enclosing outer ring
  outers.sort((a, b) => a.absArea - b.absArea);
  const outPolys: PcPolygon[] = outers.map((o) => [o.ring]);
  for (const hole of holes) {
    const hx = hole[0][0];
    const hy = hole[0][1];
    for (const outPoly of outPolys) {
      if (pointInPolygon2D(hx, hy, [outPoly[0]])) {
        outPoly.push(hole);
        break;
      }
    }
  }
  return outPolys.filter((p) => polygonArea2D(p) > MIN_RING_AREA);
}

function clipper2UnionPolygons(polys: readonly PcPolygon[], ox: number, oy: number): PcPolygon[] {
  try {
    const subj = new Paths64();
    for (const poly of polys) {
      polygonToClipperPaths(poly, ox, oy, subj);
    }
    if (subj.length === 0) return [];
    const res = Clipper.Union(subj, new Paths64(), FillRule.NonZero);
    return clipperPathsToPolygons(res, ox, oy);
  } catch {
    return [...polys];
  }
}

function clipper2DifferencePolygons(
  a: readonly PcPolygon[],
  b: readonly PcPolygon[],
  ox: number,
  oy: number,
): PcPolygon[] {
  try {
    const subj = new Paths64();
    for (const poly of a) polygonToClipperPaths(poly, ox, oy, subj);
    if (subj.length === 0) return [];
    const clip = new Paths64();
    for (const poly of b) polygonToClipperPaths(poly, ox, oy, clip);
    if (clip.length === 0) return [...a];
    const res = Clipper.Difference(subj, clip, FillRule.NonZero);
    return clipperPathsToPolygons(res, ox, oy);
  } catch {
    return [...a];
  }
}

function unionLocalBatch(localPolys: readonly PcPolygon[]): PcPolygon[] {
  if (localPolys.length === 0) return [];
  if (localPolys.length === 1) {
    const res = polygonClipping.union([localPolys[0]]);
    return normalizeMultiPolygon(res);
  }
  if (localPolys.length <= 16) {
    const [first, ...rest] = localPolys;
    const res = polygonClipping.union([first], ...rest.map((p): PcMultiPolygon => [p]));
    return normalizeMultiPolygon(res);
  }
  const mid = localPolys.length >> 1;
  const left = unionLocalBatch(localPolys.slice(0, mid));
  const right = unionLocalBatch(localPolys.slice(mid));
  if (left.length === 0) return right;
  if (right.length === 0) return left;
  const res = polygonClipping.union(left as PcMultiPolygon, right as PcMultiPolygon);
  return normalizeMultiPolygon(res);
}

function unionComponent(polys: readonly PcPolygon[]): PcPolygon[] {
  if (polys.length === 0) return [];
  const firstPt = polys[0][0]?.[0];
  if (!firstPt) return [];
  const ox = firstPt[0];
  const oy = firstPt[1];
  const localPolys = polys.map((p) => shiftPolygon(p, -ox, -oy));
  try {
    const merged = unionLocalBatch(localPolys);
    return merged.map((p) => shiftPolygon(p, ox, oy));
  } catch {
    return clipper2UnionPolygons(polys, ox, oy);
  }
}

/**
 * Union polygons safely in local coordinates, partitioned into connected bbox components,
 * with `try/catch` and `clipper2-js` fallback so degenerate CAD rings never crash.
 */
export function safeUnionPolygons(polys: readonly PcPolygon[]): PcPolygon[] {
  const valid: PcPolygon[] = [];
  const boxes: BBox2D[] = [];
  for (const raw of polys) {
    const clean = sanitizePolygon2D(raw);
    if (!clean) continue;
    const bb = polygonBbox2D(clean);
    if (!bb) continue;
    valid.push(clean);
    boxes.push(bb);
  }

  const n = valid.length;
  if (n === 0) return [];
  if (n === 1) return unionComponent(valid);

  // Connected components via sweep-line on minX + Disjoint Set
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => boxes[a][0] - boxes[b][0]);
  const PAD = 1e-3;
  for (let ii = 0; ii < n; ii++) {
    const i = order[ii];
    const bi = boxes[i];
    for (let jj = ii + 1; jj < n; jj++) {
      const j = order[jj];
      const bj = boxes[j];
      if (bj[0] > bi[2] + PAD) break;
      if (!(bi[3] + PAD < bj[1] || bi[1] - PAD > bj[3])) {
        unite(i, j);
      }
    }
  }

  const groups = new Map<number, PcPolygon[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    let grp = groups.get(root);
    if (!grp) {
      grp = [];
      groups.set(root, grp);
    }
    grp.push(valid[i]);
  }

  const out: PcPolygon[] = [];
  for (const grp of groups.values()) {
    out.push(...unionComponent(grp));
  }
  return out;
}

/**
 * Difference `a \ b` safely in local coordinates, culling non-overlapping `b` polygons
 * and falling back to `clipper2-js` on sweep-line exceptions.
 */
export function safeDifferencePolygons(
  a: readonly PcPolygon[],
  b: readonly PcPolygon[],
): PcPolygon[] {
  const cleanA: PcPolygon[] = [];
  const boxesA: BBox2D[] = [];
  for (const raw of a) {
    const c = sanitizePolygon2D(raw);
    if (!c) continue;
    const bb = polygonBbox2D(c);
    if (!bb) continue;
    cleanA.push(c);
    boxesA.push(bb);
  }
  if (cleanA.length === 0) return [];

  const cleanB: PcPolygon[] = [];
  for (const raw of b) {
    const c = sanitizePolygon2D(raw);
    if (!c) continue;
    const bb = polygonBbox2D(c);
    if (!bb) continue;
    if (boxesA.some((ba) => bboxesOverlap(ba, bb, 1e-3))) {
      cleanB.push(c);
    }
  }
  if (cleanB.length === 0) return cleanA;

  const firstPt = cleanA[0][0][0];
  const ox = firstPt[0];
  const oy = firstPt[1];
  const localA = cleanA.map((p) => shiftPolygon(p, -ox, -oy));
  const localB = cleanB.map((p) => shiftPolygon(p, -ox, -oy));
  try {
    const res = polygonClipping.difference(localA as PcMultiPolygon, localB as PcMultiPolygon);
    return normalizeMultiPolygon(res, ox, oy);
  } catch {
    return clipper2DifferencePolygons(cleanA, cleanB, ox, oy);
  }
}
