import { Clipper, FillRule, Path64, Paths64, Point64 } from 'clipper2-js';
import polygonClipping, {
  type MultiPolygon as PcMultiPolygon,
  type Pair as PcPair,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import type { Coord2D, Coord3D, EngineGeometry, Polygon3D } from '../types';

export function ensureClosed2D(coords: readonly (readonly number[])[]): PcRing {
  const out: PcPair[] = [];
  for (const c of coords) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev[0] - c[0]) > 1e-12 || Math.abs(prev[1] - c[1]) > 1e-12) {
      out.push([c[0], c[1]]);
    }
  }
  if (out.length < 3) return [];
  const first = out[0];
  const last = out[out.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-12 || Math.abs(first[1] - last[1]) > 1e-12) {
    out.push([first[0], first[1]]);
  } else if (out.length >= 4) {
    out[out.length - 1] = [first[0], first[1]];
  }
  return out.length >= 4 ? out : [];
}

export function signedRingArea2D(ring: readonly PcPair[]): number {
  if (ring.length < 4) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0);
  }
  return 0.5 * sum;
}

export function ensureCCW(ring: readonly PcPair[]): PcRing {
  if (ring.length < 4) return [...ring];
  return signedRingArea2D(ring) >= 0 ? [...ring] : [...ring].reverse();
}

export function ensureCW(ring: readonly PcPair[]): PcRing {
  if (ring.length < 4) return [...ring];
  return signedRingArea2D(ring) <= 0 ? [...ring] : [...ring].reverse();
}

export function polygonArea2D(poly: PcPolygon): number {
  if (poly.length === 0) return 0;
  let area = Math.abs(signedRingArea2D(poly[0]));
  for (let i = 1; i < poly.length; i++) {
    area -= Math.abs(signedRingArea2D(poly[i]));
  }
  return Math.max(0, area);
}

export function multiPolygonArea2D(mp: PcMultiPolygon): number {
  let total = 0;
  for (const p of mp) total += polygonArea2D(p);
  return total;
}

function normalizePolygon(rings: readonly PcRing[]): PcPolygon | null {
  if (rings.length === 0) return null;
  const ext = ensureClosed2D(rings[0]);
  if (ext.length < 4 || Math.abs(signedRingArea2D(ext)) <= 1e-6) return null;
  const out: PcPolygon = [ensureCCW(ext)];
  for (let i = 1; i < rings.length; i++) {
    const hole = ensureClosed2D(rings[i]);
    if (hole.length >= 4 && Math.abs(signedRingArea2D(hole)) > 1e-6) {
      out.push(ensureCW(hole));
    }
  }
  return polygonArea2D(out) > 1e-6 ? out : null;
}

export function extractPolygons2D(geom: EngineGeometry | null | undefined): PcPolygon[] {
  if (!geom) return [];
  const out: PcPolygon[] = [];
  if (geom.type === 'Polygon') {
    const rings = geom.coordinates.map((r) => ensureClosed2D(r)).filter((r) => r.length >= 4);
    const norm = normalizePolygon(rings);
    if (norm) out.push(norm);
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      const rings = poly.map((r) => ensureClosed2D(r)).filter((r) => r.length >= 4);
      const norm = normalizePolygon(rings);
      if (norm) out.push(norm);
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) {
      out.push(...extractPolygons2D(sub));
    }
  }
  return out;
}

function pcToCleanMulti(raw: PcMultiPolygon): PcPolygon[] {
  const out: PcPolygon[] = [];
  for (const poly of raw) {
    const norm = normalizePolygon(poly);
    if (norm) out.push(norm);
  }
  return out;
}

export function unionPolygons(polys: readonly PcPolygon[]): PcPolygon[] {
  if (polys.length === 0) return [];
  if (polys.length === 1) return [polys[0]];
  const [first, ...rest] = polys;
  const res = polygonClipping.union([first], ...rest.map((p): PcMultiPolygon => [p]));
  return pcToCleanMulti(res);
}

export function intersectPolygons(a: readonly PcPolygon[], b: readonly PcPolygon[]): PcPolygon[] {
  if (a.length === 0 || b.length === 0) return [];
  const res = polygonClipping.intersection(a as PcMultiPolygon, b as PcMultiPolygon);
  return pcToCleanMulti(res);
}

export function differencePolygons(a: readonly PcPolygon[], b: readonly PcPolygon[]): PcPolygon[] {
  if (a.length === 0) return [];
  if (b.length === 0) return [...a];
  const res = polygonClipping.difference(a as PcMultiPolygon, b as PcMultiPolygon);
  return pcToCleanMulti(res);
}

function pointInRing2D(px: number, py: number, ring: readonly PcPair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > py !== yj > py) {
      const xIntersect = ((xj - xi) * (py - yi)) / (yj - yi) + xi;
      if (px < xIntersect) inside = !inside;
    }
  }
  return inside;
}

export function pointInPolygon2D(px: number, py: number, poly: PcPolygon): boolean {
  if (poly.length === 0 || !pointInRing2D(px, py, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing2D(px, py, poly[i])) return false;
  }
  return true;
}

export function polygonCentroid2D(poly: PcPolygon): Coord2D {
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

export function representativePoint2D(poly: PcPolygon): Coord2D {
  const rawYs: number[] = [];
  for (const ring of poly) {
    for (const [, y] of ring) rawYs.push(y);
  }
  rawYs.sort((a, b) => a - b);
  const ys: number[] = [];
  for (const y of rawYs) {
    if (ys.length === 0 || y - ys[ys.length - 1] > 1e-9) ys.push(y);
  }
  const candidateYs: number[] = [];
  if (ys.length >= 2) {
    const envMidY = 0.5 * (ys[0] + ys[ys.length - 1]);
    for (let i = 0; i < ys.length - 1; i++) {
      candidateYs.push(0.5 * (ys[i] + ys[i + 1]));
    }
    candidateYs.sort((a, b) => Math.abs(a - envMidY) - Math.abs(b - envMidY));
  }
  for (const y of candidateYs) {
    const xs: number[] = [];
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const y1 = ring[i][1];
        const y2 = ring[i + 1][1];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          const x1 = ring[i][0];
          const x2 = ring[i + 1][0];
          xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
    }
    xs.sort((a, b) => a - b);
    let bestSpan = -1;
    let bestX = 0;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const span = xs[i + 1] - xs[i];
      if (span > bestSpan) {
        bestSpan = span;
        bestX = 0.5 * (xs[i] + xs[i + 1]);
      }
    }
    if (bestSpan > 0 && pointInPolygon2D(bestX, y, poly)) {
      return [bestX, y];
    }
  }
  const c = polygonCentroid2D(poly);
  return pointInPolygon2D(c[0], c[1], poly) ? c : poly[0][0];
}

function pointToRingBoundaryDist(px: number, py: number, ring: readonly PcPair[]): number {
  let bestSq = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0];
    const ay = ring[i][1];
    const bx = ring[i + 1][0];
    const by = ring[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const ddx = px - qx;
    const ddy = py - qy;
    const dSq = ddx * ddx + ddy * ddy;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

export function pointToPolygonDistance2D(px: number, py: number, poly: PcPolygon): number {
  if (pointInPolygon2D(px, py, poly)) return 0;
  let best = Infinity;
  for (const ring of poly) {
    const d = pointToRingBoundaryDist(px, py, ring);
    if (d < best) best = d;
  }
  return best;
}

export function bufferPolygon2D(
  poly: PcPolygon,
  deltaM: number,
  quadSegs = 16,
): PcPolygon[] {
  if (poly.length === 0 || poly[0].length < 4) return [];
  if (Math.abs(deltaM) <= 1e-9) return [poly];
  const dist = Math.abs(deltaM);
  const circleSteps = Math.max(12, quadSegs * 4);

  // 1. Primary polygon-clipping path (matches Shapely quad_segs=16 vertex count for golden fixtures)
  const clipShapes: PcMultiPolygon[] = [];
  for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0];
      const ay = ring[i][1];
      const bx = ring[i + 1][0];
      const by = ring[i + 1][1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) continue;
      const nx = (-dy / len) * dist;
      const ny = (dx / len) * dist;
      const strip: PcRing = ensureCCW([
        [ax - nx, ay - ny],
        [bx - nx, by - ny],
        [bx + nx, by + ny],
        [ax + nx, ay + ny],
        [ax - nx, ay - ny],
      ]);
      clipShapes.push([[strip]]);

      const disk: PcRing = [];
      for (let s = 0; s < circleSteps; s++) {
        const ang = (2.0 * Math.PI * s) / circleSteps;
        disk.push([ax + dist * Math.cos(ang), ay + dist * Math.sin(ang)]);
      }
      disk.push([disk[0][0], disk[0][1]]);
      clipShapes.push([[ensureCCW(disk)]]);
    }
  }

  if (clipShapes.length === 0) return deltaM < 0 ? [poly] : [];
  try {
    if (deltaM < 0) {
      return pcToCleanMulti(polygonClipping.difference([poly], ...clipShapes));
    }
    return pcToCleanMulti(polygonClipping.union([poly], ...clipShapes));
  } catch {
    // 2. Fallback to exact integer Vatti clipping (Clipper2) when polygon-clipping hits SweepLine degeneracies
  }

  const x0 = poly[0][0][0];
  const y0 = poly[0][0][1];
  const SCALE = 1_000_000;
  const steps = Math.max(8, quadSegs * 4);

  const ringToPath = (ring: readonly PcPair[], wantPositive: boolean): Path64 | null => {
    if (ring.length < 4) return null;
    const path = new Path64();
    for (let i = 0; i < ring.length - 1; i++) {
      path.push(
        new Point64(
          Math.round((ring[i][0] - x0) * SCALE),
          Math.round((ring[i][1] - y0) * SCALE),
        ),
      );
    }
    if (path.length < 3) return null;
    const area = Clipper.area(path);
    if ((wantPositive && area < 0) || (!wantPositive && area > 0)) {
      path.reverse();
    }
    return path;
  };

  const subj = new Paths64();
  for (let rIdx = 0; rIdx < poly.length; rIdx++) {
    const p = ringToPath(poly[rIdx], rIdx === 0);
    if (p) subj.push(p);
  }
  if (subj.length === 0) return [];

  const shapes = new Paths64();
  for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0];
      const ay = ring[i][1];
      const bx = ring[i + 1][0];
      const by = ring[i + 1][1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) continue;
      const nx = (-dy / len) * dist;
      const ny = (dx / len) * dist;
      const strip = ringToPath(
        [
          [ax - nx, ay - ny],
          [bx - nx, by - ny],
          [bx + nx, by + ny],
          [ax + nx, ay + ny],
          [ax - nx, ay - ny],
        ],
        true,
      );
      if (strip) shapes.push(strip);

      const diskCoords: PcPair[] = [];
      for (let s = 0; s < steps; s++) {
        const ang = (2.0 * Math.PI * s) / steps;
        diskCoords.push([ax + dist * Math.cos(ang), ay + dist * Math.sin(ang)]);
      }
      diskCoords.push([diskCoords[0][0], diskCoords[0][1]]);
      const disk = ringToPath(diskCoords, true);
      if (disk) shapes.push(disk);
    }
  }

  if (shapes.length === 0) return deltaM < 0 ? [poly] : [];
  const res =
    deltaM < 0
      ? Clipper.Difference(subj, shapes, FillRule.NonZero)
      : Clipper.Union(subj, shapes, FillRule.NonZero);
  if (res.length === 0) return [];

  const minScaledArea = 1e-8 * SCALE * SCALE;
  const outers: PcRing[] = [];
  const holes: PcRing[] = [];

  for (const p of res) {
    if (p.length < 3) continue;
    const area = Clipper.area(p);
    if (Math.abs(area) <= minScaledArea) continue;
    const ring: PcRing = [];
    for (const pt of p) {
      ring.push([x0 + pt.x / SCALE, y0 + pt.y / SCALE]);
    }
    ring.push([ring[0][0], ring[0][1]]);
    if (area > 0) {
      outers.push(ensureCCW(ring));
    } else {
      holes.push(ensureCW(ring));
    }
  }

  const outPolys: PcPolygon[] = outers.map((outer) => [outer]);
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
  return outPolys;
}

export function stripZPolygon(poly: PcPolygon, zValue: number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zValue]));
}

export function applyZFnToPolygon(poly: PcPolygon, zFn: (x: number, y: number) => number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zFn(x, y)]));
}
