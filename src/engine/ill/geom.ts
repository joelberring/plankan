/**
 * Shared types, constants, color helpers, and 2D geometry helpers for Illustrationsplan synthesis.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  bufferPolygon2D,
  pointInPolygon2D,
  pointToPolygonDistance2D,
  polygonArea2D,
  unionPolygons,
  type MrrFrame,
} from '../envelope3d';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  EngineMultiLineString,
  EngineMultiPolygon,
  FeatureProperties,
  MultiLineString2D,
  MultiPolygon2D,
  PlanLayersMap,
} from '../types';

export const SUN_DIR_NW: Coord2D = [-0.70710678, 0.70710678];
export const PARK_TREE_RADII: readonly number[] = [3.4, 2.8, 3.9, 3.1, 4.1, 2.7, 3.6];
export const STREET_TREE_RADII: readonly number[] = [2.4, 2.7, 2.3, 2.8, 2.5];
export const COURTYARD_TREE_RADII: readonly number[] = [2.2, 2.6, 2.4, 2.8];
export const BUILDABLE_CODES_SET: ReadonlySet<string> = new Set([
  'B',
  'C',
  'H',
  'K',
  'D',
  'S',
  'U',
  'E',
  'J',
  'F',
  'G',
  'P',
  'T',
  'V',
  'L',
  'N',
  'O',
  'R',
  'Z',
]);

export interface IllustrationYtaProperties extends FeatureProperties {
  objekt_uuid: string;
  typ: string;
  label: string;
  beskrivning: string;
  farg_hex: string;
}

export interface IllustrationLinjeProperties extends FeatureProperties {
  objekt_uuid: string;
  typ: string;
  label: string;
  beskrivning: string;
}

export interface IllustrationPunktProperties extends FeatureProperties {
  objekt_uuid: string;
  typ: string;
  label: string;
  radius_m: number;
}

export type IllustrationInputLayers = Pick<
  PlanLayersMap,
  'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'planomrade'
> & {
  readonly egenskapspunkt?: readonly EngineFeature[];
  readonly byggratt_3d?: readonly EngineFeature[];
  readonly illustration_yta?: readonly EngineFeature[];
  readonly grundkarta_linje?: readonly EngineFeature[];
  readonly grundkarta_punkt?: readonly EngineFeature[];
  readonly grundkarta_hojd?: readonly EngineFeature[];
};

export interface GenerateIllustrationsplanOptions {
  readonly force?: boolean;
  readonly idFactory?: () => string;
}

export interface IllustrationsplanResult {
  readonly illustration_yta: EngineFeature<IllustrationYtaProperties>[];
  readonly illustration_linje: EngineFeature<IllustrationLinjeProperties>[];
  readonly illustration_punkt: EngineFeature<IllustrationPunktProperties>[];
  readonly rotationByUuid: Record<string, number>;
  readonly ytaCount: number;
  readonly linjeCount: number;
  readonly punktCount: number;
  readonly synthesized: boolean;
}

export function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function adjustHexLuminance(hexColor: string, factor: number): string {
  let cleaned = String(hexColor || '#C96E55').trim().replace(/^#/, '');
  if (cleaned.length !== 6) cleaned = 'C96E55';
  let r = Number.parseInt(cleaned.slice(0, 2), 16);
  let g = Number.parseInt(cleaned.slice(2, 4), 16);
  let b = Number.parseInt(cleaned.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    r = 201;
    g = 110;
    b = 85;
  }

  if (factor >= 0.0) {
    const f = Math.min(1.0, factor);
    r = Math.round(r + (255 - r) * f);
    g = Math.round(g + (255 - g) * f);
    b = Math.round(b + (255 - b) * f);
  } else {
    const f = Math.max(0.0, 1.0 + factor);
    r = Math.round(r * f);
    g = Math.round(g * f);
    b = Math.round(b * f);
  }

  r = Math.max(0, Math.min(255, r));
  g = Math.max(0, Math.min(255, g));
  b = Math.max(0, Math.min(255, b));
  return `#${r.toString(16).padStart(2, '0').toUpperCase()}${g.toString(16).padStart(2, '0').toUpperCase()}${b.toString(16).padStart(2, '0').toUpperCase()}`;
}

export function bufferPolygonRound(poly: PcPolygon, deltaM: number): PcPolygon[] {
  return bufferPolygon2D(poly, deltaM, 16);
}

export function bufferMultiPolygonRound(polys: readonly PcPolygon[], deltaM: number): PcPolygon[] {
  if (polys.length === 0) return [];
  const pieces = polys.flatMap((p) => bufferPolygonRound(p, deltaM));
  return unionPolygons(pieces);
}

export function uvXy(u: number, v: number, frame: MrrFrame): Coord2D {
  return [
    frame.cx + u * frame.uDir[0] + v * frame.vDir[0],
    frame.cy + u * frame.uDir[1] + v * frame.vDir[1],
  ];
}

export function toMultiPolygonGeom(polys: readonly PcPolygon[]): EngineMultiPolygon | null {
  const clean = polys.filter((p) => polygonArea2D(p) > 1e-6);
  if (clean.length === 0) return null;
  return {
    type: 'MultiPolygon',
    coordinates: clean as unknown as MultiPolygon2D,
  };
}

export function toMultiLineGeom(lines: readonly (readonly Coord2D[])[]): EngineMultiLineString | null {
  const clean: Coord2D[][] = [];
  for (const ln of lines) {
    if (lineLength2D(ln) > 1e-3 && ln.length >= 2) {
      clean.push([...ln]);
    }
  }
  if (clean.length === 0) return null;
  return {
    type: 'MultiLineString',
    coordinates: clean as unknown as MultiLineString2D,
  };
}

function lineLength2D(line: readonly Coord2D[]): number {
  let total = 0;
  for (let i = 0; i < line.length - 1; i++) {
    total += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  }
  return total;
}

function interpolateLineAt(line: readonly Coord2D[], dist: number): Coord2D {
  if (line.length === 0) return [0, 0];
  if (line.length === 1 || dist <= 0) return line[0];
  let acc = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (segLen <= 1e-12) continue;
    if (acc + segLen >= dist) {
      const t = (dist - acc) / segLen;
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    acc += segLen;
  }
  return line[line.length - 1];
}

export function samplePointsAlongLine(line: readonly Coord2D[], spacing: number, margin = 6.0): Coord2D[] {
  const len = lineLength2D(line);
  if (len < 2.0 * margin) {
    return len > 2.0 ? [interpolateLineAt(line, len * 0.5)] : [];
  }
  const pts: Coord2D[] = [];
  let d = margin;
  while (d <= len - margin) {
    pts.push(interpolateLineAt(line, d));
    d += spacing;
  }
  return pts;
}

function segmentIntersectionT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number | null {
  const rdx = bx - ax;
  const rdy = by - ay;
  const sdx = dx - cx;
  const sdy = dy - cy;
  const denom = rdx * sdy - rdy * sdx;
  if (Math.abs(denom) <= 1e-12) return null;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sdy - qpy * sdx) / denom;
  const u = (qpx * rdy - qpy * rdx) / denom;
  if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
    return t;
  }
  return null;
}

export function clipPolylineToPolygon(polyline: readonly Coord2D[], poly: PcPolygon): Coord2D[][] {
  const outLines: Coord2D[][] = [];
  let current: Coord2D[] = [];

  for (let s = 0; s < polyline.length - 1; s++) {
    const a = polyline[s];
    const b = polyline[s + 1];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-9) continue;
    const ts: number[] = [0.0, 1.0];

    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const t = segmentIntersectionT(
          a[0],
          a[1],
          b[0],
          b[1],
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (t !== null) ts.push(t);
      }
    }
    ts.sort((x, y) => x - y);
    const dedupTs: number[] = [];
    for (const t of ts) {
      if (dedupTs.length === 0 || t - dedupTs[dedupTs.length - 1] > 1e-7) {
        dedupTs.push(t);
      }
    }

    for (let k = 0; k < dedupTs.length - 1; k++) {
      const t0 = dedupTs[k];
      const t1 = dedupTs[k + 1];
      const tm = 0.5 * (t0 + t1);
      const mx = a[0] + tm * (b[0] - a[0]);
      const my = a[1] + tm * (b[1] - a[1]);
      if (pointInPolygon2D(mx, my, poly) || pointToPolygonDistance2D(mx, my, poly) <= 1e-5) {
        const p0: Coord2D = [a[0] + t0 * (b[0] - a[0]), a[1] + t0 * (b[1] - a[1])];
        const p1: Coord2D = [a[0] + t1 * (b[0] - a[0]), a[1] + t1 * (b[1] - a[1])];
        if (current.length === 0) {
          current.push(p0, p1);
        } else {
          const last = current[current.length - 1];
          if (Math.hypot(last[0] - p0[0], last[1] - p0[1]) <= 1e-5) {
            current.push(p1);
          } else {
            if (current.length >= 2) outLines.push(current);
            current = [p0, p1];
          }
        }
      } else if (current.length >= 2) {
        outLines.push(current);
        current = [];
      } else {
        current = [];
      }
    }
  }
  if (current.length >= 2) outLines.push(current);
  return outLines;
}

export function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): readonly [number, number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ex = px - ax;
    const ey = py - ay;
    return [ex * ex + ey * ey, ax, ay];
  }
  const t = Math.max(0.0, Math.min(1.0, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const ex = px - qx;
  const ey = py - qy;
  return [ex * ex + ey * ey, qx, qy];
}

export function nearestPointInMultiPolygon(
  px: number,
  py: number,
  polys: readonly PcPolygon[],
): Coord2D | null {
  if (polys.length === 0) return null;
  for (const p of polys) {
    if (pointInPolygon2D(px, py, p)) return [px, py];
  }
  let bestSq = Infinity;
  let bestPt: Coord2D | null = null;
  for (const p of polys) {
    for (const ring of p) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [dSq, qx, qy] = pointToSegmentDistSq(
          px,
          py,
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (dSq < bestSq) {
          bestSq = dSq;
          bestPt = [qx, qy];
        }
      }
    }
  }
  return bestPt;
}

export function distancePointToMultiPolygon(
  px: number,
  py: number,
  polys: readonly PcPolygon[],
): number {
  let best = Infinity;
  for (const p of polys) {
    const d = pointToPolygonDistance2D(px, py, p);
    if (d < best) best = d;
  }
  return best;
}

export function extractLines2D(geom: EngineGeometry | null | undefined): Coord2D[][] {
  if (!geom) return [];
  const toLine = (coords: readonly (readonly number[])[]): Coord2D[] =>
    coords.map((c): Coord2D => [c[0], c[1]]);
  if (geom.type === 'LineString') return [toLine(geom.coordinates)];
  if (geom.type === 'MultiLineString') return geom.coordinates.map(toLine);
  if (geom.type === 'GeometryCollection') {
    const out: Coord2D[][] = [];
    for (const sub of geom.geometries) out.push(...extractLines2D(sub));
    return out;
  }
  return [];
}

export function distancePointToLines(
  px: number,
  py: number,
  lines: readonly (readonly Coord2D[])[],
): number {
  let bestSq = Infinity;
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const [dSq] = pointToSegmentDistSq(
        px,
        py,
        line[i][0],
        line[i][1],
        line[i + 1][0],
        line[i + 1][1],
      );
      if (dSq < bestSq) bestSq = dSq;
    }
  }
  return Math.sqrt(bestSq);
}

export function distanceSegmentToLines(
  a: Coord2D,
  b: Coord2D,
  lines: readonly (readonly Coord2D[])[],
): number {
  const mid: Coord2D = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
  return Math.min(
    distancePointToLines(a[0], a[1], lines),
    distancePointToLines(mid[0], mid[1], lines),
    distancePointToLines(b[0], b[1], lines),
  );
}
