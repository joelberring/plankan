import type { Coord2D } from '../../engine/types';
import {
  arcSteps,
  bulgedPoints,
  DEG_TO_RAD,
  evaluateBSpline,
  sweepDegOf,
} from './curves';
import type { DxfPairs } from './types';

class HatchReader {
  public at = 0;
  constructor(public readonly pairs: DxfPairs) {}
  peek(): number | undefined {
    return this.pairs[this.at]?.[0];
  }
  take(code: number): number | undefined {
    const pair = this.pairs[this.at];
    if (!pair || pair[0] !== code) return undefined;
    this.at += 1;
    return Number(pair[1]);
  }
  point(xCode: number, yCode: number): Coord2D | undefined {
    const x = this.take(xCode);
    const y = this.take(yCode);
    return x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y)
      ? [x, y]
      : undefined;
  }
}

function polylineHatchPath(read: HatchReader, sagitta: number): Coord2D[] {
  const hasBulge = read.take(72) === 1;
  read.take(73);
  const count = read.take(93) ?? 0;
  const vertices: { at: Coord2D; bulge: number }[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = read.point(10, 20);
    const bulge = hasBulge ? (read.take(42) ?? 0) : 0;
    if (at) vertices.push({ at, bulge });
    else break;
  }
  return bulgedPoints(vertices, true, sagitta);
}

function edgeArcPoints(
  start: number,
  end: number,
  ccw: boolean,
  radius: number,
  sagitta: number,
  at: (angle: number) => Coord2D,
): Coord2D[] {
  const sweep = sweepDegOf(start, end) * DEG_TO_RAD;
  const from = ccw ? start * DEG_TO_RAD : -start * DEG_TO_RAD;
  const steps = arcSteps(sweep, radius, sagitta);
  const points: Coord2D[] = [];
  for (let step = 0; step <= steps; step += 1) {
    points.push(at(from + ((ccw ? 1 : -1) * sweep * step) / steps));
  }
  return points;
}

function splineHatchEdge(read: HatchReader, sagitta: number): Coord2D[] {
  const degree = read.take(94) ?? 3;
  const rational = read.take(73) === 1;
  read.take(74);
  const knotCount = read.take(95) ?? 0;
  const controls = read.take(96) ?? 0;
  const knots: number[] = [];
  for (let index = 0; index < knotCount && read.peek() === 40; index += 1) {
    const k = read.take(40);
    if (k !== undefined && Number.isFinite(k)) knots.push(k);
  }
  const control: Coord2D[] = [];
  const weights: number[] = [];
  for (let index = 0; index < controls; index += 1) {
    const at = read.point(10, 20);
    const weight = rational ? (read.take(42) ?? 1) : 1;
    if (at) {
      control.push(at);
      weights.push(weight > 0 && Number.isFinite(weight) ? weight : 1);
    } else break;
  }
  const fit: Coord2D[] = [];
  const next = read.pairs[read.at + 1]?.[0];
  if (read.peek() === 97 && (next === 11 || next === 97 || next === 12)) {
    const count = read.take(97) ?? 0;
    for (let index = 0; index < count; index += 1) {
      const at = read.point(11, 21);
      if (at) fit.push(at);
      else break;
    }
    read.point(12, 22);
    read.point(13, 23);
  }
  return fit.length >= 2
    ? fit
    : evaluateBSpline(control, degree, knots, rational ? weights : undefined, sagitta);
}

function edgeHatchPath(read: HatchReader, sagitta: number): Coord2D[] {
  const count = read.take(93) ?? 0;
  const points: Coord2D[] = [];
  const add = (part: readonly Coord2D[]): void => {
    for (const point of part) {
      const last = points[points.length - 1];
      if (!last || Math.hypot(last[0] - point[0], last[1] - point[1]) > 1e-9) {
        points.push(point);
      }
    }
  };
  for (let index = 0; index < count; index += 1) {
    const type = read.take(72);
    if (type === 1) {
      const a = read.point(10, 20);
      const b = read.point(11, 21);
      if (a && b) add([a, b]);
    } else if (type === 2) {
      const center = read.point(10, 20);
      const radius = read.take(40) ?? 0;
      const start = read.take(50) ?? 0;
      const end = read.take(51) ?? 360;
      const ccw = (read.take(73) ?? 1) !== 0;
      if (center && radius > 0) {
        add(
          edgeArcPoints(start, end, ccw, radius, sagitta, (ang) => [
            center[0] + radius * Math.cos(ang),
            center[1] + radius * Math.sin(ang),
          ]),
        );
      }
    } else if (type === 3) {
      const center = read.point(10, 20);
      const major = read.point(11, 21);
      const ratio = read.take(40) ?? 1;
      const start = read.take(50) ?? 0;
      const end = read.take(51) ?? 360;
      const ccw = (read.take(73) ?? 1) !== 0;
      if (center && major) {
        const majorLen = Math.hypot(major[0], major[1]);
        const effectiveRadius = Math.max(majorLen, majorLen * Math.abs(ratio));
        add(
          edgeArcPoints(start, end, ccw, effectiveRadius, sagitta, (ang) => [
            center[0] + major[0] * Math.cos(ang) - major[1] * ratio * Math.sin(ang),
            center[1] + major[1] * Math.cos(ang) + major[0] * ratio * Math.sin(ang),
          ]),
        );
      }
    } else if (type === 4) {
      add(splineHatchEdge(read, sagitta));
    } else break;
  }
  return points;
}

function ringSignedArea(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function pointInRing(pt: Coord2D, ring: readonly Coord2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function nestHatchRings(rings: readonly Coord2D[][]): Coord2D[][][] {
  if (rings.length === 0) return [];
  if (rings.length === 1) return [[rings[0]]];
  const ordered = [...rings].sort(
    (a, b) => Math.abs(ringSignedArea(b)) - Math.abs(ringSignedArea(a)),
  );
  const parent = new Array<number>(ordered.length).fill(-1);
  for (let i = 1; i < ordered.length; i += 1) {
    const probe = ordered[i][0];
    for (let j = i - 1; j >= 0; j -= 1) {
      if (pointInRing(probe, ordered[j])) {
        parent[i] = j;
        break;
      }
    }
  }
  const depth = (idx: number): number => {
    let d = 0;
    let cur = parent[idx];
    while (cur >= 0) {
      d += 1;
      cur = parent[cur];
    }
    return d;
  };
  const polys: Coord2D[][][] = [];
  const polyIndexByOuter = new Map<number, number>();
  for (let i = 0; i < ordered.length; i += 1) {
    const d = depth(i);
    if (d % 2 === 0) {
      polyIndexByOuter.set(i, polys.length);
      polys.push([ordered[i]]);
    } else {
      const pIdx = polyIndexByOuter.get(parent[i]);
      if (pIdx !== undefined) {
        polys[pIdx].push(ordered[i]);
      }
    }
  }
  return polys;
}

export function parseHatchAreas(body: DxfPairs, sagitta: number): Coord2D[][][] {
  const start = body.findIndex(([code]) => code === 91);
  if (start < 0) return [];
  const read = new HatchReader(body);
  read.at = start;
  const paths = read.take(91) ?? 0;
  const rings: Coord2D[][] = [];
  for (let index = 0; index < paths; index += 1) {
    const type = read.take(92);
    if (type === undefined) break;
    const ring = (type & 2) === 2 ? polylineHatchPath(read, sagitta) : edgeHatchPath(read, sagitta);
    const sources = read.take(97) ?? 0;
    for (let s = 0; s < sources && read.peek() === 330; s += 1) read.at += 1;
    const first = ring[0];
    const last = ring[ring.length - 1];
    const open =
      first && last && ring.length > 1 && first[0] === last[0] && first[1] === last[1]
        ? ring.slice(0, -1)
        : ring;
    if (open.length >= 3) rings.push(open);
  }
  return nestHatchRings(rings);
}
