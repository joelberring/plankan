import {
  type Pair as PcPair,
  type Polygon as PcPolygon,
} from 'polygon-clipping';
import type { Coord2D, EngineGeometry } from '../types';

export interface BBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function computeBBox(polys: readonly PcPolygon[]): BBox2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const p of polys) {
    for (const r of p) {
      for (const [x, y] of r) {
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

export function bboxOverlaps(a: BBox2D, b: BBox2D, pad = 0): boolean {
  return !(
    a.maxX < b.minX - pad ||
    a.minX > b.maxX + pad ||
    a.maxY < b.minY - pad ||
    a.minY > b.maxY + pad
  );
}

export function pointInRing(px: number, py: number, ring: readonly PcPair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInPolygons(px: number, py: number, polys: readonly PcPolygon[]): boolean {
  for (const poly of polys) {
    if (poly.length === 0 || !pointInRing(px, py, poly[0])) continue;
    let inHole = false;
    for (let i = 1; i < poly.length; i++) {
      if (pointInRing(px, py, poly[i])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ddx = px - ax;
    const ddy = py - ay;
    return ddx * ddx + ddy * ddy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const ddx = px - qx;
  const ddy = py - qy;
  return ddx * ddx + ddy * ddy;
}

export function pointToPolygonsDist(px: number, py: number, polys: readonly PcPolygon[]): number {
  if (pointInPolygons(px, py, polys)) return 0;
  let bestSq = Infinity;
  for (const poly of polys) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const dSq = pointToSegmentDistSq(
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

export function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  if (
    Math.max(ax, bx) < Math.min(cx, dx) ||
    Math.max(cx, dx) < Math.min(ax, bx) ||
    Math.max(ay, by) < Math.min(cy, dy) ||
    Math.max(cy, dy) < Math.min(ay, by)
  ) {
    return false;
  }
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  const onSeg = (p: number, q: number, x1: number, y1: number, x2: number, y2: number): boolean =>
    p >= Math.min(x1, x2) - 1e-9 &&
    p <= Math.max(x1, x2) + 1e-9 &&
    q >= Math.min(y1, y2) - 1e-9 &&
    q <= Math.max(y1, y2) + 1e-9;
  if (Math.abs(o1) <= 1e-12 && onSeg(cx, cy, ax, ay, bx, by)) return true;
  if (Math.abs(o2) <= 1e-12 && onSeg(dx, dy, ax, ay, bx, by)) return true;
  if (Math.abs(o3) <= 1e-12 && onSeg(ax, ay, cx, cy, dx, dy)) return true;
  if (Math.abs(o4) <= 1e-12 && onSeg(bx, by, cx, cy, dx, dy)) return true;
  return false;
}

export function segmentToSegmentDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.sqrt(
    Math.min(
      pointToSegmentDistSq(ax, ay, cx, cy, dx, dy),
      pointToSegmentDistSq(bx, by, cx, cy, dx, dy),
      pointToSegmentDistSq(cx, cy, ax, ay, bx, by),
      pointToSegmentDistSq(dx, dy, ax, ay, bx, by),
    ),
  );
}

export function polygonsMinDistance(polysA: readonly PcPolygon[], polysB: readonly PcPolygon[]): number {
  for (const pa of polysA) {
    if (pa.length > 0 && pa[0].length > 0 && pointInPolygons(pa[0][0][0], pa[0][0][1], polysB)) {
      return 0;
    }
  }
  for (const pb of polysB) {
    if (pb.length > 0 && pb[0].length > 0 && pointInPolygons(pb[0][0][0], pb[0][0][1], polysA)) {
      return 0;
    }
  }

  let best = Infinity;
  for (const polyA of polysA) {
    for (const ringA of polyA) {
      for (let i = 0; i < ringA.length - 1; i++) {
        const ax = ringA[i][0];
        const ay = ringA[i][1];
        const bx = ringA[i + 1][0];
        const by = ringA[i + 1][1];
        for (const polyB of polysB) {
          for (const ringB of polyB) {
            for (let j = 0; j < ringB.length - 1; j++) {
              const d = segmentToSegmentDistance(
                ax,
                ay,
                bx,
                by,
                ringB[j][0],
                ringB[j][1],
                ringB[j + 1][0],
                ringB[j + 1][1],
              );
              if (d < best) {
                best = d;
                if (best === 0) return 0;
              }
            }
          }
        }
      }
    }
  }
  return best;
}

export function extractLines2D(geom: EngineGeometry | null | undefined): Coord2D[][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map(([x, y]): Coord2D => [x, y])];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((l) => l.map(([x, y]): Coord2D => [x, y]));
  }
  if (geom.type === 'GeometryCollection') {
    const out: Coord2D[][] = [];
    for (const sub of geom.geometries) out.push(...extractLines2D(sub));
    return out;
  }
  return [];
}

export function extractPoints2D(geom: EngineGeometry | null | undefined): Coord2D[] {
  if (!geom) return [];
  if (geom.type === 'Point') return [[geom.coordinates[0], geom.coordinates[1]]];
  if (geom.type === 'MultiPoint') return geom.coordinates.map(([x, y]): Coord2D => [x, y]);
  if (geom.type === 'GeometryCollection') {
    const out: Coord2D[] = [];
    for (const sub of geom.geometries) out.push(...extractPoints2D(sub));
    return out;
  }
  return [];
}
