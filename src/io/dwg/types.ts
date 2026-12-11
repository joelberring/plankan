import type { DwgPoint2D } from '@mlightcad/libredwg-web';
import type { ExtrusionLike } from '../../engine/ocs';
import type {
  Coord2D,
  EngineGeometry,
  FeatureProperties,
  Ring2D,
} from '../../engine/types';
import { arcSteps } from '../dxf';

export class DwgParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DwgParseError';
  }
}

export const TWO_PI = Math.PI * 2;
export const RAD_TO_DEG = 180 / Math.PI;
export const MAX_INSERT_DEPTH = 16;

// LibreDWG LWPOLYLINE flag bitmasks (binary DWG format)
export const LWPOLYLINE_FLAG_HAS_ELEVATION = 0x008;
export const LWPOLYLINE_FLAG_CLOSED = 0x200;

// Classic POLYLINE2D / POLYLINE3D flag bitmasks
export const POLYLINE_FLAG_CLOSED = 0x01;
export const POLYLINE_FLAG_POLYGON_MESH = 0x10;
export const POLYLINE_FLAG_POLYFACE_MESH = 0x40;

/**
 * Detects whether a byte buffer starts with an AutoCAD binary DWG version header
 * (`AC10xx`, e.g. `AC1009`..`AC1032`).
 */
export function isDwgBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 6) return false;
  return (
    bytes[0] === 0x41 && // 'A'
    bytes[1] === 0x43 && // 'C'
    bytes[2] === 0x31 && // '1'
    bytes[3] === 0x30 && // '0'
    bytes[4] >= 0x30 &&
    bytes[4] <= 0x39 &&
    bytes[5] >= 0x30 &&
    bytes[5] <= 0x39
  );
}

export interface DecodedItem {
  readonly dxfLayer: string;
  readonly geometry: EngineGeometry;
  readonly isArea: boolean;
  readonly properties: FeatureProperties;
}

export interface OcsCarrier {
  readonly extrusionDirection?: ExtrusionLike;
  readonly elevation?: number | { readonly x?: number; readonly y?: number; readonly z?: number };
  readonly center?: { readonly z?: number };
  readonly insertionPoint?: { readonly z?: number };
  readonly startPoint?: { readonly z?: number };
  readonly corner1?: { readonly z?: number };
  readonly vertices?: readonly { readonly z?: number }[];
}

export function isFinitePoint2D<P extends DwgPoint2D>(pt: P | undefined | null): pt is P {
  return pt !== null && pt !== undefined && Number.isFinite(pt.x) && Number.isFinite(pt.y);
}

export function closeRing(ring: readonly Coord2D[]): Ring2D {
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return [...ring];
  return [...ring, [first[0], first[1]]];
}

export function openRing(ring: readonly Coord2D[]): Coord2D[] {
  if (ring.length <= 1) return [...ring];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring.slice(0, -1);
  return [...ring];
}

export function dedupeSequential(points: readonly Coord2D[]): Coord2D[] {
  const out: Coord2D[] = [];
  for (const pt of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 1e-9) {
      out.push(pt);
    }
  }
  return out;
}

export function sweepRadOf(startRad: number, endRad: number): number {
  const sweep = (((endRad - startRad) % TWO_PI) + TWO_PI) % TWO_PI;
  return sweep === 0 && Math.abs(endRad - startRad) > 1e-12 ? TWO_PI : sweep;
}

export function normalizeDeg(deg: number): number {
  const rounded = Math.round(deg * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundElevationM(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

export function arcPointsRad(
  cx: number,
  cy: number,
  radius: number,
  startRad: number,
  sweepRad: number,
  sagitta: number,
): Coord2D[] {
  const steps = arcSteps(sweepRad, radius, sagitta);
  const points: Coord2D[] = [];
  for (let at = 0; at <= steps; at += 1) {
    const angle = startRad + (sweepRad * at) / steps;
    const x = cx + radius * Math.cos(angle);
    const y = cy + radius * Math.sin(angle);
    points.push([x, y]);
  }
  return points;
}

export function ellipsePointsRad(
  cx: number,
  cy: number,
  majorX: number,
  majorY: number,
  ratio: number,
  startRad: number,
  endRad: number,
  ccw: boolean,
  sagitta: number,
): Coord2D[] {
  const majorLen = Math.hypot(majorX, majorY);
  if (!(majorLen > 0) || !Number.isFinite(ratio)) return [];
  const rawSweep = sweepRadOf(startRad, endRad);
  const sweep = rawSweep > 0 ? rawSweep : TWO_PI;
  const effectiveRadius = Math.max(majorLen, majorLen * Math.abs(ratio));
  const steps = arcSteps(sweep, effectiveRadius, sagitta);
  const from = ccw ? startRad : -startRad;
  const dir = ccw ? 1 : -1;
  const points: Coord2D[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const ang = from + (dir * sweep * step) / steps;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    points.push([
      cx + majorX * c - majorY * ratio * s,
      cy + majorY * c + majorX * ratio * s,
    ]);
  }
  return points;
}

export function cleanCadText(raw: string): string {
  const s = raw
    .replace(/%%d/gi, '°')
    .replace(/%%p/gi, '±')
    .replace(/%%c/gi, 'Ø')
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\P/gi, ' ')
    .replace(/\\~/g, ' ')
    .replace(/\\S([^;^#]*)[\^/#]([^;]*);/g, '$1/$2')
    .replace(/\\[fFhHwWcCaAqQtTpP][^;]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\\\/g, '\\')
    .replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

export function transformPt(
  pt: Coord2D,
  basePt: Coord2D,
  insPt: Coord2D,
  sx: number,
  sy: number,
  rotRad: number,
): Coord2D {
  const dx = (pt[0] - basePt[0]) * sx;
  const dy = (pt[1] - basePt[1]) * sy;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  return [insPt[0] + dx * cosR - dy * sinR, insPt[1] + dx * sinR + dy * cosR];
}

export function transformGeometry(
  geom: EngineGeometry,
  mapFn: (pt: Coord2D) => Coord2D,
): EngineGeometry {
  switch (geom.type) {
    case 'Point':
      return { type: 'Point', coordinates: mapFn([geom.coordinates[0], geom.coordinates[1]]) };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) => line.map((c) => mapFn([c[0], c[1]]))),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((c) => mapFn([c[0], c[1]]))),
        ),
      };
    default:
      return geom;
  }
}
