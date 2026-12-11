import type { EngineGeometry, PropertyScalar } from '../../engine';
import { worldToPaperMm, type MapViewport, type WorldBBox } from '../mapView';
import type { PaperBBox, PaperPoint, PaperPolygon } from '../symbols';

export function propStr(val: PropertyScalar | undefined): string {
  return val === null || val === undefined ? '' : String(val);
}

export function bboxesOverlap(a: WorldBBox, b: WorldBBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

export function rgbaTupleToHexAndAlpha(rgbaCsv: string): readonly [string, number] {
  const parts = rgbaCsv.split(',').map((s) => Number(s.trim()));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) {
    return ['#8C8A84', 0.6];
  }
  const toHex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  const alpha =
    parts.length >= 4 && Number.isFinite(parts[3])
      ? Math.max(0, Math.min(1, parts[3] / 255))
      : 0.65;
  return [`#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`, alpha];
}

export function toPaperPolygons(geom: EngineGeometry | null, vp: MapViewport): PaperPolygon[] {
  if (!geom) return [];
  if (geom.type === 'Polygon') {
    return [geom.coordinates.map((ring) => ring.map((c) => worldToPaperMm(c[0], c[1], vp)))];
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    return geom.coordinates.map((poly) =>
      poly.map((ring) => ring.map((c) => worldToPaperMm(c[0], c[1], vp))),
    );
  }
  if (geom.type === 'GeometryCollection') {
    const out: PaperPolygon[] = [];
    for (const sub of geom.geometries) out.push(...toPaperPolygons(sub, vp));
    return out;
  }
  return [];
}

export function toPaperLines(geom: EngineGeometry | null, vp: MapViewport): PaperPoint[][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map((c) => worldToPaperMm(c[0], c[1], vp))];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((line) => line.map((c) => worldToPaperMm(c[0], c[1], vp)));
  }
  if (geom.type === 'GeometryCollection') {
    const out: PaperPoint[][] = [];
    for (const sub of geom.geometries) out.push(...toPaperLines(sub, vp));
    return out;
  }
  return [];
}

export function toPaperPoints(geom: EngineGeometry | null, vp: MapViewport): PaperPoint[] {
  if (!geom) return [];
  if (geom.type === 'Point') {
    return [worldToPaperMm(geom.coordinates[0], geom.coordinates[1], vp)];
  }
  if (geom.type === 'MultiPoint') {
    return geom.coordinates.map((c) => worldToPaperMm(c[0], c[1], vp));
  }
  if (geom.type === 'GeometryCollection') {
    const out: PaperPoint[] = [];
    for (const sub of geom.geometries) out.push(...toPaperPoints(sub, vp));
    return out;
  }
  return [];
}

export function paperPolyBBox(poly: PaperPolygon): PaperBBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of poly) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, minY, maxX, maxY };
}

export function ringBBox(ring: readonly PaperPoint[]): PaperBBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

function pointInRingMm(px: number, py: number, ring: readonly PaperPoint[]): boolean {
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

function pointInPaperPolygon(px: number, py: number, poly: PaperPolygon): boolean {
  if (poly.length === 0 || !pointInRingMm(px, py, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRingMm(px, py, poly[i])) return false;
  }
  return true;
}

function distToPolygonBoundaryMm(px: number, py: number, poly: PaperPolygon): number {
  let bestSq = Infinity;
  for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0];
      const ay = ring[i][1];
      const bx = ring[i + 1][0];
      const by = ring[i + 1][1];
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const qx = ax + t * dx;
      const qy = ay + t * dy;
      const dSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
      if (dSq < bestSq) bestSq = dSq;
    }
  }
  return Math.sqrt(bestSq);
}

export function polygonLabelPointMm(poly: PaperPolygon): PaperPoint {
  const bbox = paperPolyBBox(poly);
  const cx = 0.5 * (bbox.minX + bbox.maxX);
  const cy = 0.5 * (bbox.minY + bbox.maxY);
  const w = bbox.maxX - bbox.minX;
  const h = bbox.maxY - bbox.minY;
  if (w <= 0 || h <= 0) return [cx, cy];

  let bestX = cx;
  let bestY = cy;
  let bestDist = pointInPaperPolygon(cx, cy, poly)
    ? distToPolygonBoundaryMm(cx, cy, poly)
    : -1;

  const steps = 6;
  for (let ix = 1; ix < steps; ix++) {
    const px = bbox.minX + (w * ix) / steps;
    for (let iy = 1; iy < steps; iy++) {
      const py = bbox.minY + (h * iy) / steps;
      if (!pointInPaperPolygon(px, py, poly)) continue;
      const d = distToPolygonBoundaryMm(px, py, poly);
      if (d > bestDist) {
        bestDist = d;
        bestX = px;
        bestY = py;
      }
    }
  }
  return [bestX, bestY];
}

export function formatParcelLabel(raw: string): [string, string] {
  const cleaned = raw.trim();
  const match = /[ :]*([0-9][0-9:]*)\s*$/.exec(cleaned);
  if (match) {
    const numPart = match[1].trim();
    const blockPart = cleaned.slice(0, match.index).trim().toUpperCase();
    return [blockPart, numPart];
  }
  return [cleaned.toUpperCase(), ''];
}

export function lineMidpointAndAngle(line: readonly PaperPoint[]): {
  x: number;
  y: number;
  angleRad: number;
  lengthMm: number;
} | null {
  if (line.length < 2) return null;
  let totalLen = 0;
  for (let i = 0; i < line.length - 1; i++) {
    totalLen += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  }
  if (totalLen <= 0.1) return null;
  const target = totalLen * 0.5;
  let acc = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const ax = line[i][0];
    const ay = line[i][1];
    const bx = line[i + 1][0];
    const by = line[i + 1][1];
    const segLen = Math.hypot(bx - ax, by - ay);
    if (acc + segLen >= target) {
      const t = segLen > 0 ? (target - acc) / segLen : 0;
      let ang = Math.atan2(by - ay, bx - ax);
      if (ang > Math.PI * 0.5) ang -= Math.PI;
      else if (ang < -Math.PI * 0.5) ang += Math.PI;
      return {
        x: ax + t * (bx - ax),
        y: ay + t * (by - ay),
        angleRad: ang,
        lengthMm: totalLen,
      };
    }
    acc += segLen;
  }
  return null;
}

export function hashCell(ix: number, iy: number, seed = 17): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

export function mulberry32(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
