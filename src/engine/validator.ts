import { Clipper, EndType, JoinType, Path64, Paths64, Point64 } from 'clipper2-js';
import polygonClipping, { type MultiPolygon as PcMultiPolygon, type Pair as PcPair, type Polygon as PcPolygon } from 'polygon-clipping';
import RBush from 'rbush';
import { orient2d } from 'robust-predicates';
import { BoverketCatalog } from './catalog';
import { extractMapProvisionSignatures, type ProvisionSignature } from './provisions';
import type {
  DetaljplanLayerName,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  PlanLayersMap,
  PropertyScalar,
} from './types';

const COMMUN_CODE_RE = /^\d{4}$/;
const UNRESOLVED_BRACKET_RE = /\[[^\]]*\]/;

const LEGAL_SPATIAL_LAYERS = [
  'planomrade',
  'anvandningsomrade',
  'egenskapsomrade',
  'egenskapslinje',
  'egenskapspunkt',
  'administrativ_bestammelse',
] as const;

const PROVISION_LAYERS = [
  'anvandningsomrade',
  'egenskapsomrade',
  'egenskapslinje',
  'egenskapspunkt',
  'administrativ_bestammelse',
] as const;

export type ValidationSeverity = 'ERROR' | 'WARNING' | 'INFO';

export interface ValidationIssue {
  readonly severity: ValidationSeverity;
  readonly code: string;
  readonly message: string;
  readonly layer: string;
  readonly objekt_uuid: string | null;
  readonly x: number | null;
  readonly y: number | null;
  readonly hint: string | null;
}

export interface ValidationSummary {
  readonly planomrade_count: number;
  readonly anvandningsomrade_count: number;
  readonly egenskapsomrade_count: number;
  readonly egenskapslinje_count: number;
  readonly egenskapspunkt_count: number;
  readonly administrativ_bestammelse_count: number;
  readonly map_signatures_count: number;
  readonly table_signatures_count: number;
  readonly is_1to1_consistent: boolean;
}

export interface ValidationReport {
  readonly gpkg_path: string;
  readonly crs: string;
  readonly is_valid: boolean;
  readonly error_count: number;
  readonly warning_count: number;
  readonly info_count: number;
  readonly issues: readonly ValidationIssue[];
  readonly summary: ValidationSummary;
}

export type ValidationInputLayers = Pick<
  PlanLayersMap,
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'administrativ_bestammelse'
  | 'planbestammelser'
>;

interface BBoxItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  idx: number;
}

function normStr(val: PropertyScalar | undefined): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s || null;
}

function hasUnresolvedPlaceholder(val: PropertyScalar | undefined): boolean {
  if (val === null || val === undefined) return false;
  const s = String(val);
  return UNRESOLVED_BRACKET_RE.test(s) || s.includes('#');
}

function ringSignedArea(ring: readonly (readonly number[])[]): number {
  if (ring.length < 3) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0] - x0;
    const ay = ring[i][1] - y0;
    const bx = ring[i + 1][0] - x0;
    const by = ring[i + 1][1] - y0;
    sum += ax * by - bx * ay;
  }
  const last = ring[ring.length - 1];
  if (last[0] !== ring[0][0] || last[1] !== ring[0][1]) {
    sum += (last[0] - x0) * (ring[0][1] - y0) - (ring[0][0] - x0) * (last[1] - y0);
  }
  return 0.5 * sum;
}

function polygonArea(poly: readonly (readonly (readonly number[])[])[]): number {
  if (poly.length === 0) return 0;
  let area = Math.abs(ringSignedArea(poly[0]));
  for (let i = 1; i < poly.length; i++) {
    area -= Math.abs(ringSignedArea(poly[i]));
  }
  return Math.max(0, area);
}

function multiPolygonArea(mp: PcMultiPolygon): number {
  let total = 0;
  for (const poly of mp) {
    total += polygonArea(poly);
  }
  return total;
}

function toPcPolygons(geom: EngineGeometry | null): PcMultiPolygon {
  if (!geom) return [];
  const toPair = (c: readonly number[]): PcPair => [c[0], c[1]];
  const toRing = (r: readonly (readonly number[])[]): PcPair[] => {
    const pts = r.map(toPair);
    if (pts.length >= 2) {
      const f = pts[0];
      const l = pts[pts.length - 1];
      if (f[0] !== l[0] || f[1] !== l[1]) pts.push([f[0], f[1]]);
    }
    return pts;
  };
  if (geom.type === 'Polygon') {
    const rings = geom.coordinates.map(toRing);
    return rings.length > 0 && polygonArea(rings) > 0 ? [rings] : [];
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    const out: PcMultiPolygon = [];
    for (const poly of geom.coordinates) {
      const rings = poly.map(toRing);
      if (rings.length > 0 && polygonArea(rings) > 0) out.push(rings);
    }
    return out;
  }
  if (geom.type === 'GeometryCollection') {
    const out: PcMultiPolygon = [];
    for (const sub of geom.geometries) {
      out.push(...toPcPolygons(sub));
    }
    return out;
  }
  return [];
}

function extractLines(geom: EngineGeometry | null): PcPair[][] {
  if (!geom) return [];
  const toPair = (c: readonly number[]): PcPair => [c[0], c[1]];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map(toPair)];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((line) => line.map(toPair));
  }
  if (geom.type === 'GeometryCollection') {
    const out: PcPair[][] = [];
    for (const sub of geom.geometries) out.push(...extractLines(sub));
    return out;
  }
  return [];
}

function extractPoints(geom: EngineGeometry | null): PcPair[] {
  if (!geom) return [];
  if (geom.type === 'Point') return [[geom.coordinates[0], geom.coordinates[1]]];
  if (geom.type === 'MultiPoint') return geom.coordinates.map((c) => [c[0], c[1]]);
  if (geom.type === 'GeometryCollection') {
    const out: PcPair[] = [];
    for (const sub of geom.geometries) out.push(...extractPoints(sub));
    return out;
  }
  return [];
}

function lineLength(line: readonly PcPair[]): number {
  let len = 0;
  for (let i = 0; i < line.length - 1; i++) {
    len += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  }
  return len;
}

function finitePair(x: number, y: number): [number | null, number | null] {
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : [null, null];
}

function safeXY(geom: EngineGeometry | null): [number | null, number | null] {
  if (!geom) return [null, null];
  if (geom.type === 'Point') {
    return geom.coordinates.length >= 2
      ? finitePair(geom.coordinates[0], geom.coordinates[1])
      : [null, null];
  }
  const lines = extractLines(geom);
  if (lines.length > 0 && lines[0].length > 0) {
    const mid = lines[0][Math.floor(lines[0].length / 2)];
    return finitePair(mid[0], mid[1]);
  }
  const mp = toPcPolygons(geom);
  if (mp.length > 0) {
    const [cx, cy] = pcCentroid(mp[0]);
    return finitePair(cx, cy);
  }
  const pts = extractPoints(geom);
  if (pts.length > 0) return finitePair(pts[0][0], pts[0][1]);
  return [null, null];
}

function pcCentroid(poly: PcPolygon): [number, number] {
  const ring = poly[0];
  if (!ring || ring.length === 0) return [0, 0];
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let cx = 0;
  let cy = 0;
  let a2 = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0] - x0;
    const ay = ring[i][1] - y0;
    const bx = ring[i + 1][0] - x0;
    const by = ring[i + 1][1] - y0;
    const cross = ax * by - bx * ay;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
    a2 += cross;
  }
  if (Math.abs(a2) > 1e-12) {
    return [x0 + cx / (3 * a2), y0 + cy / (3 * a2)];
  }
  let sx = 0;
  let sy = 0;
  for (const p of ring) {
    sx += p[0];
    sy += p[1];
  }
  return [sx / ring.length, sy / ring.length];
}

function pcBBox(mp: PcMultiPolygon): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const poly of mp) {
    for (const ring of poly) {
      for (const [x, y] of ring) {
        any = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return any ? { minX, minY, maxX, maxY } : null;
}

function onSegment(ax: number, ay: number, bx: number, by: number, px: number, py: number): boolean {
  return (
    px >= Math.min(ax, bx) - 1e-12 &&
    px <= Math.max(ax, bx) + 1e-12 &&
    py >= Math.min(ay, by) - 1e-12 &&
    py <= Math.max(ay, by) + 1e-12
  );
}

function segmentsProperlyIntersectOrCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  allowSharedEndpoint: boolean,
): boolean {
  if (
    Math.max(ax, bx) < Math.min(cx, dx) ||
    Math.max(cx, dx) < Math.min(ax, bx) ||
    Math.max(ay, by) < Math.min(cy, dy) ||
    Math.max(cy, dy) < Math.min(ay, by)
  ) {
    return false;
  }
  const o1 = orient2d(ax, ay, bx, by, cx, cy);
  const o2 = orient2d(ax, ay, bx, by, dx, dy);
  const o3 = orient2d(cx, cy, dx, dy, ax, ay);
  const o4 = orient2d(cx, cy, dx, dy, bx, by);

  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }

  if (allowSharedEndpoint) {
    const shares =
      (ax === cx && ay === cy) ||
      (ax === dx && ay === dy) ||
      (bx === cx && by === cy) ||
      (bx === dx && by === dy);
    if (shares) return false;
  }

  if (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) return true;
  if (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) return true;
  if (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

function validateGeometry(geom: EngineGeometry): string | null {
  const checkCoord = (c: readonly number[]): boolean =>
    c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]);

  if (geom.type === 'Point') {
    return checkCoord(geom.coordinates) ? null : 'Ogiltig punktkoordinat';
  }
  if (geom.type === 'MultiPoint') {
    if (geom.coordinates.length === 0) return 'Tom MultiPoint';
    return geom.coordinates.every(checkCoord) ? null : 'Ogiltig punktkoordinat';
  }
  if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
    const lines = extractLines(geom);
    if (lines.length === 0) return 'Tom linje';
    let totalLen = 0;
    for (const line of lines) {
      if (line.length < 2) return 'Linje med färre än 2 punkter';
      for (const p of line) {
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return 'Ogiltig koordinat i linje';
      }
      totalLen += lineLength(line);
    }
    return totalLen > 0 ? null : 'Linje har längd 0';
  }

  const polys =
    geom.type === 'Polygon'
      ? [geom.coordinates]
      : geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ'
        ? geom.coordinates
        : [];
  if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) {
      const err = validateGeometry(sub);
      if (err) return err;
    }
    return null;
  }
  if (polys.length === 0) return 'Tom polygon';

  let totalArea = 0;
  for (const poly of polys) {
    if (poly.length === 0) return 'Polygon saknar yttre ring';
    for (const ring of poly) {
      if (ring.length < 4) return 'Polygonring har färre än 4 punkter';
      for (const c of ring) {
        if (!checkCoord(c)) return 'Ogiltig koordinat i polygon';
      }
      const n = ring.length - 1;
      for (let i = 0; i < n; i++) {
        const ax = ring[i][0];
        const ay = ring[i][1];
        const bx = ring[i + 1][0];
        const by = ring[i + 1][1];
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          if (
            segmentsProperlyIntersectOrCross(
              ax,
              ay,
              bx,
              by,
              ring[j][0],
              ring[j][1],
              ring[j + 1][0],
              ring[j + 1][1],
              false,
            )
          ) {
            return 'Självkorsande polygonring';
          }
        }
      }
    }
    const pArea = polygonArea(poly);
    if (pArea <= 0) return 'Polygon har area <= 0';
    totalArea += pArea;
  }
  return totalArea > 0 ? null : 'Yta har area 0';
}

function pointInRing(px: number, py: number, ring: readonly PcPair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(px: number, py: number, poly: PcPolygon): boolean {
  if (poly.length === 0 || !pointInRing(px, py, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing(px, py, poly[i])) return false;
  }
  return true;
}

function pointInMultiPolygon(px: number, py: number, mp: PcMultiPolygon): boolean {
  return mp.some((poly) => pointInPolygon(px, py, poly));
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): [number, number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ddx = px - ax;
    const ddy = py - ay;
    return [ddx * ddx + ddy * ddy, ax, ay];
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const ddx = px - qx;
  const ddy = py - qy;
  return [ddx * ddx + ddy * ddy, qx, qy];
}

function pointToMultiPolygonBoundaryDistance(px: number, py: number, mp: PcMultiPolygon): number {
  let bestSq = Infinity;
  for (const poly of mp) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [dSq] = pointToSegmentDistSq(
          px,
          py,
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (dSq < bestSq) bestSq = dSq;
      }
    }
  }
  return Math.sqrt(bestSq);
}

function pointToMultiPolygonDistance(px: number, py: number, mp: PcMultiPolygon): number {
  if (pointInMultiPolygon(px, py, mp)) return 0;
  return pointToMultiPolygonBoundaryDistance(px, py, mp);
}

function segmentToSegmentDist(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): { dist: number; x1: number; y1: number; x2: number; y2: number } {
  if (segmentsProperlyIntersectOrCross(ax, ay, bx, by, cx, cy, dx, dy, false)) {
    return { dist: 0, x1: ax, y1: ay, x2: ax, y2: ay };
  }
  let bestSq = Infinity;
  let rx1 = ax;
  let ry1 = ay;
  let rx2 = cx;
  let ry2 = cy;

  const check = (px: number, py: number, sx: number, sy: number, ex: number, ey: number, fromFirst: boolean): void => {
    const [dSq, qx, qy] = pointToSegmentDistSq(px, py, sx, sy, ex, ey);
    if (dSq < bestSq) {
      bestSq = dSq;
      if (fromFirst) {
        rx1 = px;
        ry1 = py;
        rx2 = qx;
        ry2 = qy;
      } else {
        rx1 = qx;
        ry1 = qy;
        rx2 = px;
        ry2 = py;
      }
    }
  };

  check(ax, ay, cx, cy, dx, dy, true);
  check(bx, by, cx, cy, dx, dy, true);
  check(cx, cy, ax, ay, bx, by, false);
  check(dx, dy, ax, ay, bx, by, false);

  return { dist: Math.sqrt(bestSq), x1: rx1, y1: ry1, x2: rx2, y2: ry2 };
}

function lineToMultiPolygonMaxOutsideDist(line: readonly PcPair[], mp: PcMultiPolygon): number {
  let maxDist = 0;
  for (let i = 0; i < line.length; i++) {
    const d = pointToMultiPolygonDistance(line[i][0], line[i][1], mp);
    if (d > maxDist) maxDist = d;
    if (i < line.length - 1) {
      const mx = 0.5 * (line[i][0] + line[i + 1][0]);
      const my = 0.5 * (line[i][1] + line[i + 1][1]);
      const dm = pointToMultiPolygonDistance(mx, my, mp);
      if (dm > maxDist) maxDist = dm;
    }
  }
  return maxDist;
}

function multiPolygonsDistanceAndPair(
  mpA: PcMultiPolygon,
  mpB: PcMultiPolygon,
): { dist: number; mx: number; my: number } {
  // Check containment first
  for (const poly of mpA) {
    if (poly.length > 0 && poly[0].length > 0) {
      const [px, py] = poly[0][0];
      if (pointInMultiPolygon(px, py, mpB)) return { dist: 0, mx: px, my: py };
    }
  }
  for (const poly of mpB) {
    if (poly.length > 0 && poly[0].length > 0) {
      const [px, py] = poly[0][0];
      if (pointInMultiPolygon(px, py, mpA)) return { dist: 0, mx: px, my: py };
    }
  }

  let bestDist = Infinity;
  let bestMx = 0;
  let bestMy = 0;

  for (const polyA of mpA) {
    for (const ringA of polyA) {
      for (let i = 0; i < ringA.length - 1; i++) {
        const ax = ringA[i][0];
        const ay = ringA[i][1];
        const bx = ringA[i + 1][0];
        const by = ringA[i + 1][1];
        for (const polyB of mpB) {
          for (const ringB of polyB) {
            for (let j = 0; j < ringB.length - 1; j++) {
              const res = segmentToSegmentDist(
                ax,
                ay,
                bx,
                by,
                ringB[j][0],
                ringB[j][1],
                ringB[j + 1][0],
                ringB[j + 1][1],
              );
              if (res.dist < bestDist) {
                bestDist = res.dist;
                bestMx = 0.5 * (res.x1 + res.x2);
                bestMy = 0.5 * (res.y1 + res.y2);
                if (bestDist === 0) return { dist: 0, mx: bestMx, my: bestMy };
              }
            }
          }
        }
      }
    }
  }
  return { dist: bestDist, mx: bestMx, my: bestMy };
}

function isSliverPolygon(poly: PcPolygon): boolean {
  if (poly.length === 0 || poly[0].length < 4) return true;
  const x0 = poly[0][0][0];
  const y0 = poly[0][0][1];
  const SCALE = 1_000_000;
  const paths = new Paths64();
  for (const ring of poly) {
    const path = new Path64();
    for (let i = 0; i < ring.length - 1; i++) {
      path.push(
        new Point64(
          Math.round((ring[i][0] - x0) * SCALE),
          Math.round((ring[i][1] - y0) * SCALE),
        ),
      );
    }
    paths.push(path);
  }
  const shrunk = Clipper.InflatePaths(
    paths,
    -0.25 * SCALE,
    JoinType.Round,
    EndType.Polygon,
  );
  if (shrunk.length === 0) return true;
  return Math.abs(Clipper.areaPaths(shrunk)) <= 0;
}

function hasNonOverlappingVerticalBounds(
  propsA: FeatureProperties,
  propsB: FeatureProperties,
): boolean {
  const minA = propsA.vertikal_avgransning_min;
  const maxA = propsA.vertikal_avgransning_max;
  const minB = propsB.vertikal_avgransning_min;
  const maxB = propsB.vertikal_avgransning_max;

  const hasA =
    (minA !== null && minA !== undefined) || (maxA !== null && maxA !== undefined);
  const hasB =
    (minB !== null && minB !== undefined) || (maxB !== null && maxB !== undefined);
  if (!hasA || !hasB) return false;

  const loA = minA !== null && minA !== undefined ? Number(minA) : -Infinity;
  const hiA = maxA !== null && maxA !== undefined ? Number(maxA) : Infinity;
  const loB = minB !== null && minB !== undefined ? Number(minB) : -Infinity;
  const hiB = maxB !== null && maxB !== undefined ? Number(maxB) : Infinity;

  if (loA > hiA || loB > hiB) return false;
  return hiA <= loB || hiB <= loA;
}

function pcUnionList(mps: readonly PcMultiPolygon[]): PcMultiPolygon {
  const valid = mps.filter((m) => m.length > 0);
  if (valid.length === 0) return [];
  if (valid.length === 1) return valid[0];
  try {
    return polygonClipping.union(valid[0], ...valid.slice(1));
  } catch {
    return valid.flat();
  }
}

function safePcDifference(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0) return [];
  if (b.length === 0) return a;
  try {
    return polygonClipping.difference(a, b);
  } catch {
    return [];
  }
}

function safePcIntersection(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0 || b.length === 0) return [];
  try {
    return polygonClipping.intersection(a, b);
  } catch {
    return [];
  }
}

function sigKey(sig: ProvisionSignature): string {
  return `${sig[0]}\0${sig[1]}\0${sig[2]}`;
}

export function validateDetaljplan(
  layers: ValidationInputLayers,
  crs = 'EPSG:3011',
  gpkgPathLabel = 'detaljplan.gpkg',
  catalog?: BoverketCatalog,
): ValidationReport {
  const cat = catalog ?? BoverketCatalog.load();
  const issues: ValidationIssue[] = [];

  const add = (
    severity: ValidationSeverity,
    code: string,
    message: string,
    layer: string,
    opts?: {
      objekt_uuid?: string | null;
      x?: number | null;
      y?: number | null;
      hint?: string | null;
    },
  ): void => {
    issues.push({
      severity,
      code,
      message,
      layer,
      objekt_uuid: opts?.objekt_uuid ?? null,
      x: opts?.x ?? null,
      y: opts?.y ?? null,
      hint: opts?.hint ?? null,
    });
  };

  const planFeats = layers.planomrade;
  const anvFeats = layers.anvandningsomrade;
  const egAreaFeats = layers.egenskapsomrade;
  const egLineFeats = layers.egenskapslinje;
  const egPtFeats = layers.egenskapspunkt;
  const admFeats = layers.administrativ_bestammelse;

  // 1. META_MISSING_PLANOMRADE
  if (planFeats.length === 0) {
    add(
      'ERROR',
      'META_MISSING_PLANOMRADE',
      "Lagret 'planomrade' saknar plangeometri (måste innehålla exakt 1 planområde).",
      'planomrade',
      { hint: "Lägg till exakt en polygon i 'planomrade' med giltigt plan_uuid." },
    );
  } else if (planFeats.length > 1) {
    const [x0, y0] = safeXY(planFeats[0].geometry);
    add(
      'ERROR',
      'META_MISSING_PLANOMRADE',
      `Lagret 'planomrade' innehåller ${planFeats.length} objekt; exakt 1 krävs.`,
      'planomrade',
      {
        objekt_uuid: normStr(planFeats[0].properties.plan_uuid),
        x: x0,
        y: y0,
        hint: 'Behåll endast ett planområde per detaljplane-GeoPackage.',
      },
    );
  }

  for (const pf of planFeats) {
    const props = pf.properties;
    const [px, py] = safeXY(pf.geometry);
    const planUuid = normStr(props.plan_uuid);
    if (!planUuid) {
      add(
        'ERROR',
        'META_MISSING_PLANOMRADE',
        "Planområde saknar obligatoriskt 'plan_uuid'.",
        'planomrade',
        {
          x: px,
          y: py,
          hint: 'Ge planområdet ett giltigt plan_uuid under Underlag eller Teckenförklaring.',
        },
      );
    }

    // 2. META_REQUIRED_FIELD
    const kommunkod = normStr(props.kommunkod);
    if (!kommunkod || !COMMUN_CODE_RE.test(kommunkod)) {
      add(
        'ERROR',
        'META_REQUIRED_FIELD',
        `Obligatoriskt fält 'kommunkod' saknas eller har ogiltigt format (${String(kommunkod)}); 4 siffror krävs.`,
        'planomrade',
        {
          objekt_uuid: planUuid,
          x: px,
          y: py,
          hint: "Ange 4-siffrig kommunkod enligt SCB (t.ex. '0180') direkt nedan eller i Teckenförklaring.",
        },
      );
    }
    const reqHints: Record<'kommunnamn' | 'plannamn' | 'diarienummer' | 'huvudmannaskap', string> = {
      kommunnamn: 'Ange kommunens namn direkt nedan eller under Teckenförklaring → Planuppgifter.',
      plannamn: 'Ange planens namn direkt nedan eller under Teckenförklaring → Planuppgifter.',
      diarienummer: 'Ange kommunens diarienummer direkt nedan eller under Teckenförklaring → Planuppgifter.',
      huvudmannaskap: 'Välj Kommunalt eller Enskilt huvudmannaskap direkt nedan eller under Teckenförklaring.',
    };
    for (const reqField of ['kommunnamn', 'plannamn', 'diarienummer', 'huvudmannaskap'] as const) {
      if (normStr(props[reqField]) === null) {
        add(
          'ERROR',
          'META_REQUIRED_FIELD',
          `Obligatoriskt metadatafält '${reqField}' saknas i planområde.`,
          'planomrade',
          { objekt_uuid: planUuid, x: px, y: py, hint: reqHints[reqField] },
        );
      }
    }

    // 3. META_GENOMFORANDETID (5–15 år)
    const gTid = props.genomforandetid_ar;
    let validGtid = false;
    if (gTid !== null && gTid !== undefined && typeof gTid !== 'boolean' && gTid !== '') {
      const gFloat = Number(gTid);
      if (Number.isFinite(gFloat) && Number.isInteger(gFloat) && gFloat >= 5 && gFloat <= 15) {
        validGtid = true;
      }
    }
    if (!validGtid) {
      add(
        'ERROR',
        'META_GENOMFORANDETID',
        `Genomförandetid (${String(gTid)}) måste vara mellan 5 och 15 år (PBL 4 kap. 21 §).`,
        'planomrade',
        {
          objekt_uuid: planUuid,
          x: px,
          y: py,
          hint: 'Ange genomförandetid som ett heltal mellan 5 och 15 år direkt nedan eller i Teckenförklaring.',
        },
      );
    }
  }

  // 4. GEOM_INVALID across all legal spatial layers
  for (const layerName of LEGAL_SPATIAL_LAYERS) {
    for (const feat of layers[layerName]) {
      const props = feat.properties;
      const uuidVal = normStr(
        layerName === 'planomrade' ? props.plan_uuid : props.objekt_uuid,
      );
      const geom = feat.geometry;
      if (!geom) {
        if (layerName !== 'administrativ_bestammelse') {
          add(
            'ERROR',
            'GEOM_INVALID',
            `Objekt i '${layerName}' saknar geometri.`,
            layerName,
            {
              objekt_uuid: uuidVal,
              hint: 'Ta bort det tomma objektet i Rita plan eller rita om geometrin.',
            },
          );
        }
        continue;
      }
      const [gx, gy] = safeXY(geom);
      const errReason = validateGeometry(geom);
      if (errReason) {
        add(
          'ERROR',
          'GEOM_INVALID',
          `Ogiltig geometri i '${layerName}': ${errReason}.`,
          layerName,
          {
            objekt_uuid: uuidVal,
            x: gx,
            y: gy,
            hint: 'Justera hörnpunkter i Rita plan eller kör «Auto-laga topologi» för att rensa självkorsande ringar och dubblettpunkter.',
          },
        );
      }
    }
  }

  // Build planUnion
  const planUnion = pcUnionList(planFeats.map((f) => toPcPolygons(f.geometry)));
  const planArea = multiPolygonArea(planUnion);

  // 5. HIERARCHY_OUTSIDE_PLANOMRADE (tolerance 1e-4 m)
  if (planUnion.length > 0 && planArea > 0) {
    for (const layerName of PROVISION_LAYERS) {
      for (const feat of layers[layerName]) {
        const geom = feat.geometry;
        if (!geom) continue;
        const objUuid = normStr(feat.properties.objekt_uuid);
        let outsideDist = 0;
        let ox: number | null = null;
        let oy: number | null = null;

        const polys = toPcPolygons(geom);
        if (polys.length > 0) {
          const diff = safePcDifference(polys, planUnion);
          const diffArea = multiPolygonArea(diff);
          if (diffArea > 1e-6) {
            for (const dp of diff) {
              for (const ring of dp) {
                const d = lineToMultiPolygonMaxOutsideDist(ring, planUnion);
                if (d > outsideDist) outsideDist = d;
              }
            }
            if (outsideDist > 1e-4 && diff.length > 0) {
              [ox, oy] = pcCentroid(diff[0]);
            }
          }
        } else {
          const lines = extractLines(geom);
          if (lines.length > 0) {
            for (const line of lines) {
              const d = lineToMultiPolygonMaxOutsideDist(line, planUnion);
              if (d > outsideDist) outsideDist = d;
            }
            [ox, oy] = safeXY(geom);
          } else {
            const pts = extractPoints(geom);
            for (const [px, py] of pts) {
              const d = pointToMultiPolygonDistance(px, py, planUnion);
              if (d > outsideDist) {
                outsideDist = d;
                ox = px;
                oy = py;
              }
            }
          }
        }

        if (outsideDist > 1e-4) {
          add(
            'ERROR',
            'HIERARCHY_OUTSIDE_PLANOMRADE',
            `Objekt i '${layerName}' sträcker sig utanför planområdesgränsen (> 1e-4 m).`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: ox,
              y: oy,
              hint: 'Kör «Auto-laga topologi» för att klippa mot plangränsen, eller flytta geometrin i Rita plan.',
            },
          );
        }
      }
    }
  }

  // Prepare anvandningsomrade records & RBush index
  interface AnvRecord {
    props: FeatureProperties;
    mp: PcMultiPolygon;
    bbox: { minX: number; minY: number; maxX: number; maxY: number } | null;
  }
  const anvRecords: AnvRecord[] = [];
  const anvTree = new RBush<BBoxItem>();
  const anvPolysList: PcMultiPolygon[] = [];

  for (let i = 0; i < anvFeats.length; i++) {
    const feat = anvFeats[i];
    const mp = toPcPolygons(feat.geometry);
    const bbox = pcBBox(mp);
    anvRecords.push({ props: feat.properties, mp, bbox });
    if (mp.length > 0) anvPolysList.push(mp);
    if (bbox) {
      anvTree.insert({ ...bbox, idx: i });
    }
  }

  // 6. TOPOLOGY_GAP (area > 1e-6 m²)
  if (planUnion.length > 0 && planArea > 0) {
    if (anvPolysList.length === 0) {
      if (planArea > 1e-6) {
        const [gx, gy] = pcCentroid(planUnion[0]);
        add(
          'ERROR',
          'TOPOLOGY_GAP',
          `Hela planområdet (${planArea.toFixed(4)} m²) saknar användningsområden (lucka).`,
          'anvandningsomrade',
          {
            x: gx,
            y: gy,
            hint: 'Öppna Rita plan och rita eller fyll yta med användningsbestämmelse (t.ex. B eller GATA) inom plangränsen.',
          },
        );
      }
    } else {
      const anvUnion = pcUnionList(anvPolysList);
      const diff = safePcDifference(planUnion, anvUnion);
      const gapPolys = diff.filter((p) => polygonArea(p) > 1e-6);
      if (gapPolys.length > 0) {
        for (const gp of gapPolys) {
          const area = polygonArea(gp);
          const [gx, gy] = pcCentroid(gp);
          add(
            'ERROR',
            'TOPOLOGY_GAP',
            `Glapp/lucka mellan användningsområden inom planområdet (area ${area.toFixed(6)} m²).`,
            'anvandningsomrade',
            {
              x: gx,
              y: gy,
              hint: 'Kör «Auto-laga topologi» eller justera användningsgränserna i Rita plan så att ytorna möts exakt utan glapp.',
            },
          );
        }
      } else {
        const totalDiffArea = multiPolygonArea(diff);
        if (totalDiffArea > 1e-6) {
          const [gx, gy] = diff.length > 0 ? pcCentroid(diff[0]) : [null, null];
          add(
            'ERROR',
            'TOPOLOGY_GAP',
            `Summa glapp mellan användningsområden överstiger 1e-6 m² (${totalDiffArea.toFixed(6)} m²).`,
            'anvandningsomrade',
            {
              x: gx,
              y: gy,
              hint: 'Kör «Auto-laga topologi» eller justera användningsgränserna i Rita plan så att glappet försvinner.',
            },
          );
        }
      }
    }
  }

  // 7. TOPOLOGY_OVERLAP (area > 1e-6 m² without distinct non-overlapping vertical delimitations)
  for (let i = 0; i < anvRecords.length; i++) {
    const recI = anvRecords[i];
    if (!recI.bbox || recI.mp.length === 0) continue;
    const candidates = anvTree.search(recI.bbox);
    for (const item of candidates) {
      const j = item.idx;
      if (j <= i) continue;
      const recJ = anvRecords[j];
      if (recJ.mp.length === 0) continue;
      const inter = safePcIntersection(recI.mp, recJ.mp);
      const overlapArea = multiPolygonArea(inter);
      if (overlapArea > 1e-6 && !hasNonOverlappingVerticalBounds(recI.props, recJ.props)) {
        let largest = inter[0];
        let maxA = -1;
        for (const p of inter) {
          const a = polygonArea(p);
          if (a > maxA) {
            maxA = a;
            largest = p;
          }
        }
        const [ox, oy] = pcCentroid(largest);
        const uuidI = normStr(recI.props.objekt_uuid) ?? '?';
        const uuidJ = normStr(recJ.props.objekt_uuid) ?? '?';
        add(
          'ERROR',
          'TOPOLOGY_OVERLAP',
          `Överlapp (${overlapArea.toFixed(6)} m²) mellan användningsområden '${uuidI}' och '${uuidJ}' utan åtskild vertikal avgränsning.`,
          'anvandningsomrade',
          {
            objekt_uuid: uuidI,
            x: ox,
            y: oy,
            hint: 'Kör «Auto-laga topologi» för att klippa överlapp i 2D, eller ange åtskilda höjdskikt (Min Z / Max Z) i Rita plan.',
          },
        );
      }
    }
  }

  // 8. TOPOLOGY_SLIVER_WARNING
  for (const rec of anvRecords) {
    const uuidVal = normStr(rec.props.objekt_uuid);
    for (const poly of rec.mp) {
      if (isSliverPolygon(poly)) {
        const [sx, sy] = pcCentroid(poly);
        add(
          'WARNING',
          'TOPOLOGY_SLIVER_WARNING',
          `Smal remsa (< 0,5 m bred) i 'anvandningsomrade' (area ${polygonArea(poly).toFixed(3)} m²).`,
          'anvandningsomrade',
          {
            objekt_uuid: uuidVal,
            x: sx,
            y: sy,
            hint: 'Kontrollera om geometrirest/sliver uppstått vid digitalisering.',
          },
        );
      }
    }
  }

  interface EgAreaRecord {
    props: FeatureProperties;
    mp: PcMultiPolygon;
    bbox: { minX: number; minY: number; maxX: number; maxY: number } | null;
    coveredAnv: Set<number>;
  }
  const egAreaRecords: EgAreaRecord[] = [];
  const egAreaTree = new RBush<BBoxItem>();

  for (let i = 0; i < egAreaFeats.length; i++) {
    const feat = egAreaFeats[i];
    const props = feat.properties;
    const uuidVal = normStr(props.objekt_uuid);
    const mp = toPcPolygons(feat.geometry);
    const bbox = pcBBox(mp);
    for (const poly of mp) {
      if (isSliverPolygon(poly)) {
        const [sx, sy] = pcCentroid(poly);
        add(
          'WARNING',
          'TOPOLOGY_SLIVER_WARNING',
          `Smal remsa (< 0,5 m bred) i 'egenskapsomrade' (area ${polygonArea(poly).toFixed(3)} m²).`,
          'egenskapsomrade',
          {
            objekt_uuid: uuidVal,
            x: sx,
            y: sy,
            hint: 'Kontrollera om geometrirest/sliver uppstått vid digitalisering.',
          },
        );
      }
    }

    const coveredAnv = new Set<number>();
      if (bbox && mp.length > 0) {
      for (const cand of anvTree.search(bbox)) {
        const anvRec = anvRecords[cand.idx];
        const inter = safePcIntersection(mp, anvRec.mp);
        if (multiPolygonArea(inter) > 1e-4) {
          coveredAnv.add(cand.idx);
        }
      }
      egAreaTree.insert({ ...bbox, idx: i });
    }
    egAreaRecords.push({ props, mp, bbox, coveredAnv });
  }

  // Micro-gap < 0.5 m between disjoint egenskapsomrade polygons in same kategori & anvandningsomrade
  for (let i = 0; i < egAreaRecords.length; i++) {
    const recI = egAreaRecords[i];
    const katI = (normStr(recI.props.kategori) ?? '').toLowerCase();
    if (!recI.bbox || recI.mp.length === 0 || !katI || recI.coveredAnv.size === 0) continue;

    const searchBox = {
      minX: recI.bbox.minX - 0.5,
      minY: recI.bbox.minY - 0.5,
      maxX: recI.bbox.maxX + 0.5,
      maxY: recI.bbox.maxY + 0.5,
    };
    for (const cand of egAreaTree.search(searchBox)) {
      const j = cand.idx;
      if (j <= i) continue;
      const recJ = egAreaRecords[j];
      const katJ = (normStr(recJ.props.kategori) ?? '').toLowerCase();
      if (recJ.mp.length === 0 || katI !== katJ) continue;

      let sharesAnv = false;
      for (const idx of recI.coveredAnv) {
        if (recJ.coveredAnv.has(idx)) {
          sharesAnv = true;
          break;
        }
      }
      if (!sharesAnv) continue;

      const { dist, mx, my } = multiPolygonsDistanceAndPair(recI.mp, recJ.mp);
      if (dist > 1e-6 && dist < 0.5) {
        const uuidI = normStr(recI.props.objekt_uuid) ?? '?';
        const uuidJ = normStr(recJ.props.objekt_uuid) ?? '?';
        add(
          'WARNING',
          'TOPOLOGY_SLIVER_WARNING',
          `Mikroglapp (${dist.toFixed(3)} m < 0,5 m) mellan egenskapsområden '${uuidI}' och '${uuidJ}' i kategori '${String(recI.props.kategori ?? '')}'.`,
          'egenskapsomrade',
          {
            objekt_uuid: uuidI,
            x: mx,
            y: my,
            hint: 'Snappa närliggande egenskapsgränser om ingen avsiktlig spalt avses.',
          },
        );
      }
    }
  }

  // 9. CATALOG_UNKNOWN_UUID & 10. CATALOG_INACTIVE_UUID & 11. PBL_FORM_MISMATCH & 12. PROVISION_UNRESOLVED_PLACEHOLDER
  const checkCatalogUuid = (
    kUuid: string | null,
    layerName: string,
    objUuid: string | null,
    gx: number | null,
    gy: number | null,
    label = 'katalog_uuid',
  ): { anvandningsform: string | null } | null => {
    if (!kUuid) {
      add(
        'ERROR',
        'CATALOG_UNKNOWN_UUID',
        `Objekt i '${layerName}' saknar '${label}'.`,
        layerName,
        {
          objekt_uuid: objUuid,
          x: gx,
          y: gy,
          hint: 'Koppla en aktiv bestämmelse från Boverkets Planbestämmelsekatalog.',
        },
      );
      return null;
    }

    const entry = cat.getByUuid(kUuid);
    if (entry) {
      return entry;
    }

    const inactive = cat.getInactiveInfo(kUuid);
    if (inactive) {
      const reason =
        inactive.slutargalla !== null
          ? `utgången (slutar gälla ${inactive.slutargalla})`
          : 'tolkningsbestämmelse (endast för äldre planer)';
      add(
        'ERROR',
        'CATALOG_INACTIVE_UUID',
        `Bestämmelse '${kUuid}' (${inactive.bestammelsekod ?? inactive.beteckning ?? ''}) i '${layerName}' är ${reason}.`,
        layerName,
        {
          objekt_uuid: objUuid,
          x: gx,
          y: gy,
          hint: 'Välj en aktiv bestämmelse för nya digitala detaljplaner.',
        },
      );
      return null;
    }

    add(
      'ERROR',
      'CATALOG_UNKNOWN_UUID',
      `Okänt ${label} '${kUuid}' i '${layerName}' (finns ej i Boverkets katalog).`,
      layerName,
      {
        objekt_uuid: objUuid,
        x: gx,
        y: gy,
        hint: 'Använd giltigt UUID från Boverket Planbestämmelsekatalogen Release 7.',
      },
    );
    return null;
  };

  for (const layerName of PROVISION_LAYERS) {
    for (const feat of layers[layerName]) {
      const props = feat.properties;
      const objUuid = normStr(props.objekt_uuid);
      const geom = feat.geometry;
      const [gx, gy] = safeXY(geom);

      const kUuid = normStr(props.katalog_uuid);
      const entry = checkCatalogUuid(kUuid, layerName, objUuid, gx, gy);

      if (layerName === 'anvandningsomrade') {
        const secUuid = normStr(props.sekundar_katalog_uuid);
        if (secUuid) {
          checkCatalogUuid(
            secUuid,
            layerName,
            objUuid,
            gx,
            gy,
            'sekundar_katalog_uuid',
          );
        }
      }

      // 12. PROVISION_UNRESOLVED_PLACEHOLDER
      const textFields: Array<[string, PropertyScalar | undefined]> =
        layerName === 'anvandningsomrade'
          ? [
              ['primar_beteckning', props.primar_beteckning],
              ['kombinerad_beteckning', props.kombinerad_beteckning],
              ['formulering', props.formulering],
              ['sekundar_anvandning', props.sekundar_anvandning],
            ]
          : [
              ['beteckning', props.beteckning],
              ['formulering', props.formulering],
            ];
      for (const [fname, fval] of textFields) {
        if (hasUnresolvedPlaceholder(fval)) {
          add(
            'ERROR',
            'PROVISION_UNRESOLVED_PLACEHOLDER',
            `Oupplöst platshållare ('[...]' eller '#') i fält '${fname}' (${String(fval)}) i '${layerName}'.`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: gx,
              y: gy,
              hint: 'Öppna bestämmelsen i Teckenförklaring eller Rita plan och ersätt alla [...] och # med verkliga värden eller indexsiffror.',
            },
          );
        }
      }

      // 11. PBL_FORM_MISMATCH
      const propForm = normStr(props.anvandningsform);
      const catForm = entry ? normStr(entry.anvandningsform) : null;
      if (propForm && catForm && propForm.toLowerCase() !== catForm.toLowerCase()) {
        add(
          'ERROR',
          'PBL_FORM_MISMATCH',
          `Bestämmelsens användningsform '${propForm}' i '${layerName}' strider mot katalogens '${catForm}'.`,
          layerName,
          {
            objekt_uuid: objUuid,
            x: gx,
            y: gy,
            hint: 'Välj motsvarande bestämmelse på nytt från Boverkets katalog i Teckenförklaring så användningsformen stämmer.',
          },
        );
      }

      const targetForm = catForm ?? propForm;
      if (!targetForm || !geom) continue;

      if (layerName === 'egenskapsomrade') {
        const egMp = toPcPolygons(geom);
        const egBox = pcBBox(egMp);
        if (!egBox || egMp.length === 0) continue;
        for (const cand of anvTree.search(egBox)) {
          const anvRec = anvRecords[cand.idx];
          const anvForm = normStr(anvRec.props.anvandningsform);
          if (!anvForm) continue;
          const inter = safePcIntersection(egMp, anvRec.mp);
          const interArea = multiPolygonArea(inter);
          if (interArea > 1e-4 && anvForm.toLowerCase() !== targetForm.toLowerCase()) {
            let largest = inter[0];
            let maxA = -1;
            for (const p of inter) {
              const a = polygonArea(p);
              if (a > maxA) {
                maxA = a;
                largest = p;
              }
            }
            const [ix, iy] = pcCentroid(largest);
            add(
              'ERROR',
              'PBL_FORM_MISMATCH',
              `Egenskapsområde för '${targetForm}' överlappar (${interArea.toFixed(2)} m²) användningsområde '${anvForm}' (${String(anvRec.props.primar_beteckning ?? '')}).`,
              layerName,
              {
                objekt_uuid: objUuid,
                x: ix,
                y: iy,
                hint: 'Egenskapsbestämmelser måste hålla sig inom matchande användningsform enligt PBL.',
              },
            );
          }
        }
      } else if (layerName === 'egenskapslinje' || layerName === 'egenskapspunkt') {
        const ptsToCheck: PcPair[] = [];
        if (layerName === 'egenskapspunkt') {
          ptsToCheck.push(...extractPoints(geom));
        } else {
          for (const line of extractLines(geom)) {
            for (let i = 0; i < line.length; i++) {
              ptsToCheck.push(line[i]);
              if (i >= line.length - 1) continue;
              const ax = line[i][0];
              const ay = line[i][1];
              const bx = line[i + 1][0];
              const by = line[i + 1][1];
              const rx = bx - ax;
              const ry = by - ay;
              const segLen = Math.hypot(rx, ry);
              if (segLen <= 1e-9) continue;

              const tValues: number[] = [0, 1];
              for (const anvRec of anvRecords) {
                for (const poly of anvRec.mp) {
                  for (const ring of poly) {
                    for (let k = 0; k < ring.length - 1; k++) {
                      const cx = ring[k][0];
                      const cy = ring[k][1];
                      const dx = ring[k + 1][0];
                      const dy = ring[k + 1][1];
                      const sx = dx - cx;
                      const sy = dy - cy;
                      const denom = rx * sy - ry * sx;
                      const qx = cx - ax;
                      const qy = cy - ay;
                      if (Math.abs(denom) > 1e-12) {
                        const t = (qx * sy - qy * sx) / denom;
                        const u = (qx * ry - qy * rx) / denom;
                        if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
                          tValues.push(t);
                        }
                      } else {
                        // Near-collinear: project ring endpoints onto segment AB
                        const lenSq = rx * rx + ry * ry;
                        for (const [px, py] of [[cx, cy], [dx, dy]] as const) {
                          const tProj = ((px - ax) * rx + (py - ay) * ry) / lenSq;
                          if (tProj > 1e-9 && tProj < 1 - 1e-9) {
                            const perp = Math.abs((px - ax) * ry - (py - ay) * rx) / segLen;
                            if (perp <= 1e-7) tValues.push(tProj);
                          }
                        }
                      }
                    }
                  }
                }
              }

              tValues.sort((u, v) => u - v);
              const uniqT: number[] = [tValues[0]];
              for (let ti = 1; ti < tValues.length; ti++) {
                if (tValues[ti] - uniqT[uniqT.length - 1] > 1e-9) {
                  uniqT.push(tValues[ti]);
                }
              }
              for (let ti = 0; ti < uniqT.length - 1; ti++) {
                const t0 = uniqT[ti];
                const t1 = uniqT[ti + 1];
                if (segLen * (t1 - t0) > 0.001) {
                  const tMid = 0.5 * (t0 + t1);
                  ptsToCheck.push([ax + tMid * rx, ay + tMid * ry]);
                }
              }
            }
          }
        }

        let interiorMismatch = false;
        const touchingForms: string[] = [];

        for (const anvRec of anvRecords) {
          if (anvRec.mp.length === 0) continue;
          const anvForm = normStr(anvRec.props.anvandningsform);
          if (!anvForm) continue;

          let touches = false;
          let insideInner = false;
          for (const [px, py] of ptsToCheck) {
            const dist = pointToMultiPolygonDistance(px, py, anvRec.mp);
            if (dist <= 1e-4) touches = true;
            if (
              pointInMultiPolygon(px, py, anvRec.mp) &&
              pointToMultiPolygonBoundaryDistance(px, py, anvRec.mp) > 1e-3
            ) {
              insideInner = true;
            }
          }
          if (touches) touchingForms.push(anvForm);
          if (anvForm.toLowerCase() !== targetForm.toLowerCase() && insideInner) {
            interiorMismatch = true;
          }
        }

        if (interiorMismatch) {
          add(
            'ERROR',
            'PBL_FORM_MISMATCH',
            `Objekt för '${targetForm}' i '${layerName}' ligger inne i användningsområde med annan användningsform.`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: gx,
              y: gy,
              hint: 'Placera objektet inom eller på gräns mot matchande användningsform.',
            },
          );
        } else if (
          touchingForms.length > 0 &&
          !touchingForms.some((tf) => tf.toLowerCase() === targetForm.toLowerCase())
        ) {
          const uniq = Array.from(new Set(touchingForms)).sort();
          add(
            'ERROR',
            'PBL_FORM_MISMATCH',
            `Objekt för '${targetForm}' i '${layerName}' gränsar enbart till ${JSON.stringify(uniq)}.`,
            layerName,
            {
              objekt_uuid: objUuid,
              x: gx,
              y: gy,
              hint: 'Minst ett angränsande användningsområde måste ha samma användningsform.',
            },
          );
        }
      }
    }
  }

  // 13. PROVISIONS_1TO1_MISMATCH (BFS sections 2-6 only)
  const mapSigs = extractMapProvisionSignatures(layers, cat);
  const mapSigByKey = new Map<string, ProvisionSignature>();
  for (const sig of mapSigs) mapSigByKey.set(sigKey(sig), sig);

  const tableSigByKey = new Map<string, ProvisionSignature>();
  for (const row of layers.planbestammelser) {
    const p = row.properties;
    const sec = p.bfs_sektion;
    if (sec !== null && sec !== undefined) {
      const secInt = Number(sec);
      if (![2, 3, 4, 5, 6].includes(secInt)) continue;
    }
    const bet = String(p.beteckning ?? '').trim();
    const kUuid = String(p.katalog_uuid ?? '').trim();
    const form = String(p.formulering ?? '').trim();
    if (bet || kUuid || form) {
      const sig: ProvisionSignature = [bet, kUuid, form];
      tableSigByKey.set(sigKey(sig), sig);
    }
  }

  const missingInTable: ProvisionSignature[] = [];
  for (const [k, sig] of mapSigByKey.entries()) {
    if (!tableSigByKey.has(k)) missingInTable.push(sig);
  }
  const orphanInTable: ProvisionSignature[] = [];
  for (const [k, sig] of tableSigByKey.entries()) {
    if (!mapSigByKey.has(k)) orphanInTable.push(sig);
  }

  for (const [bet, kUuid] of missingInTable) {
    add(
      'ERROR',
      'PROVISIONS_1TO1_MISMATCH',
      `Bestämmelse på karta (${bet || '-'}, ${kUuid}) saknas i tabellen 'planbestammelser'.`,
      'planbestammelser',
      {
        objekt_uuid: kUuid || null,
        hint: 'Kör «Auto-laga topologi» eller uppdatera i Rita plan för att synkronisera bestämmelselistan (1-till-1).',
      },
    );
  }
  for (const [bet, kUuid] of orphanInTable) {
    add(
      'ERROR',
      'PROVISIONS_1TO1_MISMATCH',
      `Bestämmelse i tabellen 'planbestammelser' (${bet || '-'}, ${kUuid}) saknas på kartan.`,
      'planbestammelser',
      {
        objekt_uuid: kUuid || null,
        hint: 'Kör «Auto-laga topologi» eller ta bort oanvänd bestämmelse i Teckenförklaring för att synkronisera bestämmelselistan (1-till-1).',
      },
    );
  }

  const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
  const warningCount = issues.filter((i) => i.severity === 'WARNING').length;
  const infoCount = issues.filter((i) => i.severity === 'INFO').length;

  return {
    gpkg_path: gpkgPathLabel,
    crs,
    is_valid: errorCount === 0,
    error_count: errorCount,
    warning_count: warningCount,
    info_count: infoCount,
    issues,
    summary: {
      planomrade_count: planFeats.length,
      anvandningsomrade_count: anvFeats.length,
      egenskapsomrade_count: egAreaFeats.length,
      egenskapslinje_count: egLineFeats.length,
      egenskapspunkt_count: egPtFeats.length,
      administrativ_bestammelse_count: admFeats.length,
      map_signatures_count: mapSigs.length,
      table_signatures_count: tableSigByKey.size,
      is_1to1_consistent: missingInTable.length === 0 && orphanInTable.length === 0,
    },
  };
}

export interface GenericGeometryLike {
  readonly type: string;
  readonly coordinates?: unknown;
  readonly geometries?: readonly GenericGeometryLike[];
}

function toCoord2DOr3D(raw: readonly number[]): readonly [number, number] | readonly [number, number, number] {
  if (raw.length >= 3 && Number.isFinite(raw[2])) {
    return [raw[0], raw[1], raw[2]];
  }
  return [raw[0] ?? 0, raw[1] ?? 0];
}

function toCoord2D(raw: readonly number[]): readonly [number, number] {
  return [raw[0] ?? 0, raw[1] ?? 0];
}

function normalizeGenericGeometry(geom: GenericGeometryLike | null): EngineGeometry | null {
  if (!geom) return null;
  switch (geom.type) {
    case 'Point': {
      const c = geom.coordinates as readonly number[];
      return { type: 'Point', coordinates: toCoord2DOr3D(c) };
    }
    case 'LineString': {
      const cs = geom.coordinates as readonly (readonly number[])[];
      return { type: 'LineString', coordinates: cs.map(toCoord2DOr3D) };
    }
    case 'Polygon': {
      const rings = geom.coordinates as readonly (readonly (readonly number[])[])[];
      return { type: 'Polygon', coordinates: rings.map((r) => r.map(toCoord2D)) };
    }
    case 'MultiPoint': {
      const cs = geom.coordinates as readonly (readonly number[])[];
      return { type: 'MultiPoint', coordinates: cs.map(toCoord2DOr3D) };
    }
    case 'MultiLineString': {
      const lines = geom.coordinates as readonly (readonly (readonly number[])[])[];
      return { type: 'MultiLineString', coordinates: lines.map((l) => l.map(toCoord2D)) };
    }
    case 'MultiPolygon': {
      const polys = geom.coordinates as readonly (readonly (readonly (readonly number[])[])[])[];
      const hasZ = polys.some((p) => p.some((r) => r.some((c) => c.length >= 3 && Number.isFinite(c[2]))));
      if (hasZ) {
        return {
          type: 'MultiPolygonZ',
          coordinates: polys.map((p) =>
            p.map((r) =>
              r.map((c): readonly [number, number, number] => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]),
            ),
          ),
        };
      }
      return {
        type: 'MultiPolygon',
        coordinates: polys.map((p) => p.map((r) => r.map(toCoord2D))),
      };
    }
    case 'MultiPolygonZ': {
      const polys = geom.coordinates as readonly (readonly (readonly (readonly number[])[])[])[];
      return {
        type: 'MultiPolygonZ',
        coordinates: polys.map((p) =>
          p.map((r) =>
            r.map((c): readonly [number, number, number] => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]),
          ),
        ),
      };
    }
    case 'GeometryCollection': {
      const geoms = (geom.geometries ?? [])
        .map(normalizeGenericGeometry)
        .filter((g): g is EngineGeometry => g !== null);
      return { type: 'GeometryCollection', geometries: geoms };
    }
    default:
      return null;
  }
}

export function gpkgLayersToEngineLayers(
  layers: Record<
    string,
    {
      features: ReadonlyArray<{
        fid: number | null;
        geometry: GenericGeometryLike | null;
        properties: Record<string, string | number | null>;
      }>;
    }
  >,
): PlanLayersMap {
  const get = (name: DetaljplanLayerName): EngineFeature[] => {
    const lyr = layers[name];
    if (!lyr) return [];
    return lyr.features.map((f) => ({
      fid: f.fid,
      geometry: normalizeGenericGeometry(f.geometry),
      properties: { ...f.properties },
    }));
  };

  return {
    planomrade: get('planomrade'),
    anvandningsomrade: get('anvandningsomrade'),
    egenskapsomrade: get('egenskapsomrade'),
    egenskapslinje: get('egenskapslinje'),
    egenskapspunkt: get('egenskapspunkt'),
    administrativ_bestammelse: get('administrativ_bestammelse'),
    planbestammelser: get('planbestammelser'),
    illustration_yta: get('illustration_yta'),
    illustration_linje: get('illustration_linje'),
    illustration_punkt: get('illustration_punkt'),
    byggratt_3d: get('byggratt_3d'),
  };
}
