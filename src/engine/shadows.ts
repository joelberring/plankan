/**
 * Exact 2D vector ground shadows cast by 3D buildings onto horizontal ground plane z0.
 *
 * Pure TypeScript using `polygon-clipping` with `clipper2-js` fallback (no raster approximations, no DOM, no `any`).
 */

import { Clipper, FillRule, Path64, Paths64, Point64 } from 'clipper2-js';
import polygonClipping, {
  type MultiPolygon as PcMultiPolygon,
  type Pair as PcPair,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import { multiPolygonArea2D, pointInPolygon2D, polygonArea2D } from './envelope3d';
import type { SolarPositionResult } from './sol';
import type { EngineFeature, EngineGeometry, PlanLayersMap } from './types';

export const DEFAULT_EXISTING_BUILDING_HEIGHT_M = 12.0;

const MIN_VERT_DIST = 1e-5;
const MIN_RING_AREA = 1e-6;
const CLIPPER_SCALE = 1_000_000;
const MAX_LOCAL_SPAN_FOR_CLIPPER = 5_000_000; // keeps scaled coords well below Number.MAX_SAFE_INTEGER

export type BBox2D = readonly [number, number, number, number];

export type ExistingBuildingHeightSource =
  | 'override'
  | 'geometry_3d'
  | 'attribute'
  | 'floors'
  | 'default';

export interface ExistingBuildingSpec {
  readonly id: string;
  readonly label: string;
  readonly polygons: readonly PcPolygon[];
  readonly heightM: number;
  readonly isDefaultHeight: boolean;
  readonly heightSource: ExistingBuildingHeightSource;
  readonly demolished: boolean;
}

export interface ShadowOverrides {
  readonly defaultExistingHeightM?: number;
  readonly buildingHeightById?: Readonly<Record<string, number>>;
  readonly demolishedBuildingIds?: readonly string[];
  readonly groundZ?: number;
}

interface PreparedExtrusion {
  readonly polys: readonly PcPolygon[];
  readonly baseZ: number;
  readonly topZ: number;
  readonly bbox: BBox2D;
}

interface PreparedFaces3d {
  readonly polys3: readonly Poly3[];
  readonly bbox: BBox2D;
}

export interface PreparedShadowScene {
  readonly groundZ: number;
  readonly existingBuildings: readonly ExistingBuildingSpec[];
  readonly existingBboxes: readonly (BBox2D | null)[];
  readonly proposedFootprints: PcPolygon[];
  readonly proposedExtrusions: readonly PreparedExtrusion[];
  readonly proposedFaces3d: readonly PreparedFaces3d[];
  readonly proposedBbox: BBox2D | null;
}

export interface ShadowComputeInput {
  readonly byggrattFeatures: readonly EngineFeature[];
  readonly existingBuildingFeatures?: readonly EngineFeature[];
  readonly overrides?: ShadowOverrides;
  readonly cullBounds?: readonly [number, number, number, number];
  readonly prepared?: PreparedShadowScene;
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

function makeCleanPolygon(outerPts: readonly PcPair[], holes: readonly (readonly PcPair[])[] = []): PcPolygon | null {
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

function extractPoly3List(geom: EngineGeometry | null | undefined): Poly3[] {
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

function polygonBbox2D(poly: PcPolygon): BBox2D | null {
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

function polysBbox2D(polys: readonly PcPolygon[]): BBox2D | null {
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

function poly3Bbox2D(polys3: readonly Poly3[]): BBox2D | null {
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

function bboxesOverlap(a: BBox2D, b: BBox2D, pad = 0): boolean {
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
 * with `try/catch` and `clipper2-js` fallback so degenerate DWG rings never crash.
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

function parsePositiveScalar(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim().replace(',', '.');
    if (!trimmed) return null;
    const match = trimmed.match(/^([+]?\d+(?:\.\d+)?)\s*(?:m|meter|vaningar|våningar|van|vån|floors?)?$/i);
    if (!match) return null;
    const num = Number(match[1]);
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  return null;
}

function collectZValuesFromCoords(
  coords: readonly (readonly number[])[],
  acc: { minZ: number; maxZ: number; count: number },
): void {
  for (const pt of coords) {
    if (pt && pt.length >= 3 && Number.isFinite(pt[2])) {
      const z = pt[2];
      if (z < acc.minZ) acc.minZ = z;
      if (z > acc.maxZ) acc.maxZ = z;
      acc.count += 1;
    }
  }
}

function traverseGeometryZ(
  geom: EngineGeometry | null | undefined,
  acc: { minZ: number; maxZ: number; count: number },
): void {
  if (!geom) return;
  if (geom.type === 'Point') {
    collectZValuesFromCoords([geom.coordinates], acc);
  } else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
    collectZValuesFromCoords(geom.coordinates, acc);
  } else if (geom.type === 'MultiLineString' || geom.type === 'Polygon') {
    for (const ring of geom.coordinates) {
      collectZValuesFromCoords(ring, acc);
    }
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        collectZValuesFromCoords(ring, acc);
      }
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) {
      traverseGeometryZ(sub, acc);
    }
  }
}

function extractGeometryZSpanM(geom: EngineGeometry | null | undefined): number | null {
  const acc = { minZ: Infinity, maxZ: -Infinity, count: 0 };
  traverseGeometryZ(geom, acc);
  if (acc.count < 2 || !Number.isFinite(acc.minZ) || !Number.isFinite(acc.maxZ)) {
    return null;
  }
  const span = acc.maxZ - acc.minZ;
  return span >= 1.5 ? span : null;
}

const EXPLICIT_HEIGHT_KEYS = [
  'hojd_m',
  'height_m',
  'height',
  'hojd',
  'höjd_m',
  'höjd',
  'byggnadshojd',
  'byggnadshöjd',
  'nockhojd',
  'nockhöjd',
  'nock',
  'takfot',
  'takfots_hojd',
  'takfotshojd',
  'takfotshöjd',
  'max_height_m',
  'extrusion_m',
] as const;

const FLOOR_COUNT_KEYS = [
  'vaningar',
  'antal_vaningar',
  'våningar',
  'antal_våningar',
  'floors',
  'floor_count',
  'num_floors',
  'stories',
] as const;

function lookupPropertyCaseInsensitive(
  props: EngineFeature['properties'],
  keys: readonly string[],
): unknown {
  for (const k of keys) {
    if (props[k] !== undefined && props[k] !== null) return props[k];
  }
  const lowerMap = new Map<string, unknown>();
  for (const [pk, pv] of Object.entries(props)) {
    if (pv !== undefined && pv !== null) {
      const lk = pk.toLowerCase();
      if (!lowerMap.has(lk)) lowerMap.set(lk, pv);
    }
  }
  for (const k of keys) {
    const val = lowerMap.get(k.toLowerCase());
    if (val !== undefined) return val;
  }
  return undefined;
}

function resolveFeatureHeight(
  feat: EngineFeature,
): { readonly heightM: number; readonly source: 'geometry_3d' | 'attribute' | 'floors' } | null {
  // 1. 3D geometry vertex Z span (>= 1.5 m)
  const zSpan = extractGeometryZSpanM(feat.geometry);
  if (zSpan !== null) {
    return { heightM: zSpan, source: 'geometry_3d' };
  }

  // 2. Explicit height attributes
  const p = feat.properties;
  for (const key of EXPLICIT_HEIGHT_KEYS) {
    const raw = lookupPropertyCaseInsensitive(p, [key]);
    const num = parsePositiveScalar(raw);
    if (num !== null) {
      return { heightM: num, source: 'attribute' };
    }
  }

  // 3. Floor count attributes (* 3.0 m)
  for (const key of FLOOR_COUNT_KEYS) {
    const raw = lookupPropertyCaseInsensitive(p, [key]);
    const floors = parsePositiveScalar(raw);
    if (floors !== null && floors <= 200) {
      return { heightM: floors * 3.0, source: 'floors' };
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
    const polys = sanitizeGeometryPolygons2D(feat.geometry);
    if (polys.length === 0) continue;
    const id = resolveBuildingId(feat, i);
    const resolved = resolveFeatureHeight(feat);
    const overrideH = heightById[id];
    const hasOverride =
      overrideH !== undefined && Number.isFinite(overrideH) && overrideH > 0;
    const heightM = hasOverride ? overrideH : (resolved ? resolved.heightM : defaultH);
    const heightSource: ExistingBuildingHeightSource = hasOverride
      ? 'override'
      : (resolved ? resolved.source : 'default');
    out.push({
      id,
      label: resolveBuildingLabel(feat, id, i),
      polygons: polys,
      heightM,
      isDefaultHeight: heightSource === 'default',
      heightSource,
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
    const baseShiftedOuter = (poly[0] ?? []).map(([x, y]): PcPair => [x + rx * dzBot, y + ry * dzBot]);
    const baseShiftedHoles = poly
      .slice(1)
      .map((h) => h.map(([x, y]): PcPair => [x + rx * dzBot, y + ry * dzBot]));
    const basePoly = makeCleanPolygon(baseShiftedOuter, baseShiftedHoles);
    if (basePoly) pieces.push(basePoly);

    const topShiftedOuter = (poly[0] ?? []).map(([x, y]): PcPair => [x + rx * dzTop, y + ry * dzTop]);
    const topShiftedHoles = poly
      .slice(1)
      .map((h) => h.map(([x, y]): PcPair => [x + rx * dzTop, y + ry * dzTop]));
    const topPoly = makeCleanPolygon(topShiftedOuter, topShiftedHoles);
    if (topPoly) pieces.push(topPoly);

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

/**
 * Pre-sanitize and cache building footprints & 3D volumes once for reuse across a Solstudie matrix.
 */
export function prepareShadowScene(input: ShadowComputeInput): PreparedShadowScene {
  const groundZ = inferGroundZ(input.byggrattFeatures, input.overrides?.groundZ);
  const existingBuildings = extractExistingBuildings(
    input.existingBuildingFeatures ?? [],
    input.overrides,
  );
  const existingBboxes = existingBuildings.map((b) => polysBbox2D(b.polygons));

  const proposedFootprintsRaw: PcPolygon[] = [];
  const proposedExtrusions: PreparedExtrusion[] = [];
  const proposedFaces3d: PreparedFaces3d[] = [];

  let pMinX = Infinity;
  let pMinY = Infinity;
  let pMaxX = -Infinity;
  let pMaxY = -Infinity;
  const expandProposedBbox = (bb: BBox2D | null): void => {
    if (!bb) return;
    if (bb[0] < pMinX) pMinX = bb[0];
    if (bb[1] < pMinY) pMinY = bb[1];
    if (bb[2] > pMaxX) pMaxX = bb[2];
    if (bb[3] > pMaxY) pMaxY = bb[3];
  };

  for (const f of input.byggrattFeatures) {
    const pt = String(f.properties.part_type ?? 'facade');
    if (pt === 'facade' || pt === 'korsmark_accessory') {
      const fpPolys = sanitizeGeometryPolygons2D(f.geometry);
      proposedFootprintsRaw.push(...fpPolys);
      expandProposedBbox(polysBbox2D(fpPolys));
    }
    if (pt === 'under_mark') continue;

    const rawBaseZ = Number(f.properties.base_z_m ?? groundZ);
    const baseZ = Number.isFinite(rawBaseZ) ? rawBaseZ : groundZ;
    const rawExt = Number(f.properties.extrusion_m ?? 0.0);
    const ext = Number.isFinite(rawExt) ? rawExt : 0.0;

    if (ext > 0.0) {
      const polys2 = sanitizeGeometryPolygons2D(f.geometry);
      const bb = polysBbox2D(polys2);
      if (polys2.length > 0 && bb) {
        proposedExtrusions.push({ polys: polys2, baseZ, topZ: baseZ + ext, bbox: bb });
        expandProposedBbox(bb);
      }
    } else {
      const polys3 = extractPoly3List(f.geometry);
      const bb = poly3Bbox2D(polys3);
      if (polys3.length > 0 && bb) {
        proposedFaces3d.push({ polys3, bbox: bb });
        expandProposedBbox(bb);
      }
    }
  }

  const proposedFootprints = safeUnionPolygons(proposedFootprintsRaw);
  const proposedBbox: BBox2D | null = Number.isFinite(pMinX) ? [pMinX, pMinY, pMaxX, pMaxY] : null;

  return {
    groundZ,
    existingBuildings,
    existingBboxes,
    proposedFootprints,
    proposedExtrusions,
    proposedFaces3d,
    proposedBbox,
  };
}

function resolveCullRect(
  input: ShadowComputeInput,
  scene: PreparedShadowScene,
): BBox2D | null {
  const cb = input.cullBounds;
  if (
    cb &&
    Number.isFinite(cb[0]) &&
    Number.isFinite(cb[1]) &&
    Number.isFinite(cb[2]) &&
    Number.isFinite(cb[3])
  ) {
    const minX = Math.min(cb[0], cb[2]) - 5.0;
    const minY = Math.min(cb[1], cb[3]) - 5.0;
    const maxX = Math.max(cb[0], cb[2]) + 5.0;
    const maxY = Math.max(cb[1], cb[3]) + 5.0;
    return [minX, minY, maxX, maxY];
  }
  if (scene.existingBuildings.length > 16 && scene.proposedBbox) {
    const pb = scene.proposedBbox;
    const span = Math.max(pb[2] - pb[0], pb[3] - pb[1]);
    const pad = Math.max(200.0, span * 1.5);
    return [pb[0] - pad, pb[1] - pad, pb[2] + pad, pb[3] + pad];
  }
  return null;
}

export function computeVectorShadows(
  input: ShadowComputeInput,
  solarPos: Pick<SolarPositionResult, 'solhojdGrader' | 'azimutGrader' | 'solOverHorisont'>,
): ShadowComputeResult {
  const scene = input.prepared ?? prepareShadowScene(input);

  if (!solarPos.solOverHorisont || solarPos.solhojdGrader <= 0.0) {
    return {
      aboveHorizon: false,
      groundZ: scene.groundZ,
      shadowFactorMPerM: null,
      existingShadow: [],
      proposedOwnShadow: [],
      proposedTotalShadow: [],
      additionalShadow: [],
      existingBuildings: scene.existingBuildings,
      proposedFootprints: scene.proposedFootprints,
      existingShadowAreaM2: 0,
      proposedTotalShadowAreaM2: 0,
      additionalShadowAreaM2: 0,
    };
  }

  const altRad = (solarPos.solhojdGrader * Math.PI) / 180.0;
  const azRad = (solarPos.azimutGrader * Math.PI) / 180.0;
  const tanAlt = Math.tan(altRad);
  const factor = tanAlt > 1e-6 ? 1.0 / tanAlt : 1e6;
  const rx = -Math.sin(azRad) * factor;
  const ry = -Math.cos(azRad) * factor;

  const cullRect = resolveCullRect(input, scene);
  const existingBuildingShadows: PcPolygon[] = [];

  for (let i = 0; i < scene.existingBuildings.length; i++) {
    const b = scene.existingBuildings[i];
    if (b.demolished) continue;
    const bb = scene.existingBboxes[i];
    if (!bb) continue;

    if (cullRect) {
      const dx = rx * b.heightM;
      const dy = ry * b.heightM;
      const sBox: BBox2D = [
        bb[0] + Math.min(0, dx),
        bb[1] + Math.min(0, dy),
        bb[2] + Math.max(0, dx),
        bb[3] + Math.max(0, dy),
      ];
      if (!bboxesOverlap(sBox, cullRect)) continue;
    }

    try {
      const pieces = projectExtrudedShadows(
        b.polygons,
        scene.groundZ,
        scene.groundZ + b.heightM,
        scene.groundZ,
        rx,
        ry,
      );
      if (pieces.length > 0) {
        existingBuildingShadows.push(...safeUnionPolygons(pieces));
      }
    } catch {
      // Skip malformed individual building geometry without aborting the sheet
    }
  }

  const existingShadow = safeUnionPolygons(existingBuildingShadows);

  const proposedPieces: PcPolygon[] = [];
  for (const ext of scene.proposedExtrusions) {
    try {
      const pieces = projectExtrudedShadows(ext.polys, ext.baseZ, ext.topZ, scene.groundZ, rx, ry);
      if (pieces.length > 0) proposedPieces.push(...safeUnionPolygons(pieces));
    } catch {
      // Isolate malformed feature
    }
  }
  for (const face3d of scene.proposedFaces3d) {
    try {
      const pieces = projectFace3dShadows(face3d.polys3, scene.groundZ, rx, ry);
      if (pieces.length > 0) proposedPieces.push(...pieces);
    } catch {
      // Isolate malformed feature
    }
  }

  const proposedOwnShadow = safeUnionPolygons(proposedPieces);

  // Only existing shadows whose bbox overlaps proposedOwnShadow need union/difference against proposed
  const proposedBoxes = proposedOwnShadow
    .map(polygonBbox2D)
    .filter((b): b is BBox2D => b !== null);
  const nearExisting: PcPolygon[] = [];
  const farExisting: PcPolygon[] = [];
  for (const ep of existingShadow) {
    const eb = polygonBbox2D(ep);
    if (eb && proposedBoxes.some((pb) => bboxesOverlap(eb, pb, 1e-2))) {
      nearExisting.push(ep);
    } else {
      farExisting.push(ep);
    }
  }

  const combinedNear =
    nearExisting.length === 0
      ? proposedOwnShadow
      : safeUnionPolygons([...nearExisting, ...proposedOwnShadow]);
  const proposedTotalShadow = [...farExisting, ...combinedNear];
  const additionalShadow =
    nearExisting.length === 0
      ? [...proposedOwnShadow]
      : safeDifferencePolygons(proposedOwnShadow, nearExisting);

  return {
    aboveHorizon: true,
    groundZ: scene.groundZ,
    shadowFactorMPerM: factor,
    existingShadow,
    proposedOwnShadow,
    proposedTotalShadow,
    additionalShadow,
    existingBuildings: scene.existingBuildings,
    proposedFootprints: scene.proposedFootprints,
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
