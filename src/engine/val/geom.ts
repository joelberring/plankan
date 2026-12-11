import type { MultiPolygon as PcMultiPolygon, Pair as PcPair, Polygon as PcPolygon } from 'polygon-clipping';
import { orient2d } from 'robust-predicates';
import type { EngineGeometry } from '../types';

export function ringSignedArea(ring: readonly (readonly number[])[]): number {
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

export function polygonArea(poly: readonly (readonly (readonly number[])[])[]): number {
  if (poly.length === 0) return 0;
  let area = Math.abs(ringSignedArea(poly[0]));
  for (let i = 1; i < poly.length; i++) {
    area -= Math.abs(ringSignedArea(poly[i]));
  }
  return Math.max(0, area);
}

export function multiPolygonArea(mp: PcMultiPolygon): number {
  let total = 0;
  for (const poly of mp) {
    total += polygonArea(poly);
  }
  return total;
}

export function toPcPolygons(geom: EngineGeometry | null): PcMultiPolygon {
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

export function extractLines(geom: EngineGeometry | null): PcPair[][] {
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

export function extractPoints(geom: EngineGeometry | null): PcPair[] {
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

export function safeXY(geom: EngineGeometry | null): [number | null, number | null] {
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

export function pcCentroid(poly: PcPolygon): [number, number] {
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

export function pcBBox(mp: PcMultiPolygon): { minX: number; minY: number; maxX: number; maxY: number } | null {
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

export function validateGeometry(geom: EngineGeometry): string | null {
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

export function pointInMultiPolygon(px: number, py: number, mp: PcMultiPolygon): boolean {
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

export function pointToMultiPolygonBoundaryDistance(px: number, py: number, mp: PcMultiPolygon): number {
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

export function pointToMultiPolygonDistance(px: number, py: number, mp: PcMultiPolygon): number {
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

export function lineToMultiPolygonMaxOutsideDist(line: readonly PcPair[], mp: PcMultiPolygon): number {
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

export function multiPolygonsDistanceAndPair(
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
