/**
 * Pure TypeScript ASCII DXF parser & Stockholm Grundkarta classifier for Planverktyget (F5).
 *
 * Adapted from O-Tid (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * - `packages/map-revision/src/vector-parse.ts`
 * - `packages/map-revision/src/dxf-curves.ts`
 * - `packages/map-revision/src/vector-import.ts`
 * - `packages/map-revision/src/stockholm-layers.ts`
 *
 * Extended with BLOCK/INSERT expansion, TEXT/MTEXT extraction, Windows-1252 decoding fallback,
 * <= 0.005 m default arc sagitta with original arc metadata preserved, Stockholm Grundkarta
 * classification (`gk_*`), and optional SWEREF 99 / RT 90 CRS reprojection via `sweref.ts`.
 */

import { OCS_ENTITY_TYPES, ocsTransform } from '../engine/ocs';
import { transformCoord } from '../engine/sweref';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  Ring2D,
} from '../engine/types';

export const DEFAULT_ARC_MAX_SAGITTA_M = 0.005;
const MAX_INSERT_DEPTH = 16;

export type GrundkartaGroupTable =
  | 'gk_befintliga_byggnader'
  | 'gk_fastighetsgranser'
  | 'gk_hojdkurvor'
  | 'gk_vagmittlinjer'
  | 'gk_ovrigt';

export const GRUNDKARTA_GROUP_TABLES: readonly GrundkartaGroupTable[] = [
  'gk_befintliga_byggnader',
  'gk_fastighetsgranser',
  'gk_hojdkurvor',
  'gk_vagmittlinjer',
  'gk_ovrigt',
];

export interface DxfParseOptions {
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  readonly arcMaxSagittaM?: number;
  readonly onProgress?: (phase: string, percent: number) => void;
}

export interface GrundkartaLayerImportSummary {
  readonly tableName: GrundkartaGroupTable;
  readonly dxfLayers: readonly string[];
  readonly count: number;
}

export interface GrundkartaImportResult {
  readonly layers: Readonly<Record<GrundkartaGroupTable, readonly EngineFeature[]>>;
  readonly layerSummary: readonly GrundkartaLayerImportSummary[];
  readonly dxfLayerCount: number;
  readonly totalFeatures: number;
  readonly skipped: number;
  readonly sourceCrs: string;
  readonly targetCrs: string;
  readonly arcMaxSagittaM: number;
}

export class DxfParseError extends Error {}

// ---------------------------------------------------------------------------
// Stockholm & Swedish Grundkarta Layer Classification
// (O-Tid stockholm-layers.ts grammar extended for Swedish detaljplan grundkarta)
// ---------------------------------------------------------------------------

const STOCKHOLM_GEOMETRY_RE =
  /^[A-Z][a-z]+[A-Z][A-Za-z_]*?(glh|gy|gl|gb|s|t)B(?:[A-Z0-9]|$)/;
const STOCKHOLM_GROUP_RE = new RegExp(
  `^(?:Hojdkurva[a-z]*|Granslinje|Kvarter|Rattighet|Registerenhet|Gatunamn|Adress|Vagutbredning|Vagavgransning|Sparnat|Elnat|` +
    `Vattendrag|Sjo|Trad|[A-Z][a-z]*(?:byggnad|anlaggning))[A-Z0-9_]`,
);

function normalizeLayerName(name: string): string {
  return name.toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o');
}

export function isStockholmDxfLayer(name: string): boolean {
  return (
    /^Park[A-Z]/.test(name) ||
    STOCKHOLM_GEOMETRY_RE.test(name) ||
    STOCKHOLM_GROUP_RE.test(name)
  );
}

export function classifyDxfLayerToGrundkarta(dxfLayer: string): GrundkartaGroupTable {
  const norm = normalizeLayerName(dxfLayer.trim());
  if (!norm || norm === '0') return 'gk_ovrigt';

  if (
    /hojdkurva|indexkurva|stodkurva|hjalpkurva|contour|elevation|\bkurva\b/.test(norm) ||
    STOCKHOLM_GEOMETRY_RE.exec(dxfLayer)?.[1] === 'glh' ||
    // Stockholm base map export with spaced suffixes: "10 m - glhB", "Jämn - glhB"
    /\s-\s*glh[a-z0-9]*$/.test(norm) ||
    // and their labels: "5 m - thB", "Udda - thB" (not spot heights such as "Markhöjd - thB")
    /^(jamn|udda|\d+(?:[.,]\d+)?\s*m)\s*-\s*th[a-z0-9]*$/.test(norm)
  ) {
    return 'gk_hojdkurvor';
  }

  if (
    /fastighetsgrans|fastighet|granslinje|kvarter|registerenhet|enhetsomrade|tomtgrans|tomtmark|tomtratt|parcel/.test(
      norm,
    ) ||
    /^tomt/.test(norm)
  ) {
    return 'gk_fastighetsgranser';
  }

  if (
    (/byggnad|bostadsbyggnad|utbyggnad|hus|fasad|building/.test(norm) ||
      /skarmtak|regnskydd/.test(norm)) &&
    !/trappa/.test(norm)
  ) {
    return 'gk_befintliga_byggnader';
  }

  if (
    /vagmitt|vagutbredning|vagavgransning|gatunamn|gata|vag|infart|refug|gangvag|sparnat|jarnvag|road|street/.test(
      norm,
    ) &&
    !/vaghinder|vagtrumma/.test(norm)
  ) {
    return 'gk_vagmittlinjer';
  }

  return 'gk_ovrigt';
}

// ---------------------------------------------------------------------------
// Adaptive Curve Tessellation (O-Tid dxf-curves.ts with 0.005 m default)
// ---------------------------------------------------------------------------

type DxfPair = readonly [number, string];
type DxfPairs = readonly DxfPair[];

const MAX_ARC_STEP = Math.PI / 4;
const MAX_ARC_STEPS = 512;
const MAX_SPLINE_POINTS = 512;
const DEG_TO_RAD = Math.PI / 180;

export function arcSteps(
  sweepRad: number,
  radius: number,
  sagitta = DEFAULT_ARC_MAX_SAGITTA_M,
): number {
  const absSweep = Math.abs(sweepRad);
  if (absSweep === 0) return 1;
  let step = MAX_ARC_STEP;
  if (radius > 0 && sagitta > 0) {
    const cosHalf = 1 - sagitta / radius;
    if (cosHalf > Math.cos(MAX_ARC_STEP / 2)) {
      step = 2 * Math.acos(Math.min(1, cosHalf));
    }
  }
  return Math.max(1, Math.min(MAX_ARC_STEPS, Math.ceil(absSweep / step)));
}

function arcPoints(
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
    points.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
  }
  return points;
}

function sweepDegOf(startDeg: number, endDeg: number): number {
  const sweep = (((endDeg - startDeg) % 360) + 360) % 360;
  return sweep === 0 && endDeg !== startDeg ? 360 : sweep;
}

export interface ParsedArcInfo {
  readonly points: Coord2D[];
  readonly center: Coord2D;
  readonly radius: number;
  readonly startDeg: number;
  readonly endDeg: number;
}

function parseArcEntity(body: DxfPairs, sagitta: number): ParsedArcInfo | undefined {
  const val = (code: number): number | undefined => {
    const f = body.find(([c]) => c === code);
    return f ? Number(f[1]) : undefined;
  };
  const cx = val(10);
  const cy = val(20);
  const radius = val(40);
  const startDeg = val(50) ?? 0;
  const endDeg = val(51) ?? 360;
  if (
    cx === undefined ||
    cy === undefined ||
    !radius ||
    radius <= 0 ||
    ![cx, cy, radius, startDeg, endDeg].every(Number.isFinite)
  ) {
    return undefined;
  }
  const sweepDeg = sweepDegOf(startDeg, endDeg);
  return {
    points: arcPoints(cx, cy, radius, startDeg * DEG_TO_RAD, sweepDeg * DEG_TO_RAD, sagitta),
    center: [cx, cy],
    radius,
    startDeg,
    endDeg,
  };
}

export function bulgedPoints(
  vertices: readonly { readonly at: Coord2D; readonly bulge: number }[],
  closed: boolean,
  sagitta = DEFAULT_ARC_MAX_SAGITTA_M,
): Coord2D[] {
  if (!vertices.some((v) => v.bulge !== 0)) return vertices.map((v) => v.at);
  const points: Coord2D[] = [];
  const count = closed ? vertices.length : vertices.length - 1;
  for (let index = 0; index < count; index += 1) {
    const cur = vertices[index];
    const next = vertices[(index + 1) % vertices.length];
    if (!cur || !next) continue;
    const { at: a, bulge } = cur;
    const b = next.at;
    points.push(a);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const chord = Math.hypot(dx, dy);
    if (bulge === 0 || chord === 0 || !Number.isFinite(bulge)) continue;
    const h = (chord * (1 - bulge * bulge)) / (4 * bulge);
    const cx = (a[0] + b[0]) / 2 - (h * dy) / chord;
    const cy = (a[1] + b[1]) / 2 + (h * dx) / chord;
    const arc = arcPoints(
      cx,
      cy,
      Math.hypot(a[0] - cx, a[1] - cy),
      Math.atan2(a[1] - cy, a[0] - cx),
      4 * Math.atan(bulge),
      sagitta,
    );
    for (let k = 1; k + 1 < arc.length; k += 1) {
      points.push(arc[k]);
    }
  }
  if (!closed && vertices.length > 0) {
    points.push(vertices[vertices.length - 1].at);
  }
  return points;
}

function clampedUniformKnots(count: number, degree: number): number[] {
  const knots: number[] = [];
  const spans = count - degree;
  for (let i = 0; i <= degree; i += 1) knots.push(0);
  for (let i = 1; i < spans; i += 1) knots.push(i / spans);
  for (let i = 0; i <= degree; i += 1) knots.push(1);
  return knots;
}

function validKnots(knots: readonly number[], count: number, degree: number): boolean {
  if (knots.length !== count + degree + 1) return false;
  for (let i = 1; i < knots.length; i += 1) {
    if (!Number.isFinite(knots[i]) || knots[i] < knots[i - 1]) return false;
  }
  return Number.isFinite(knots[0]) && knots[count] > knots[degree];
}

function deBoor(
  control: readonly Coord2D[],
  weights: readonly number[] | undefined,
  knots: readonly number[],
  degree: number,
  span: number,
  t: number,
): Coord2D {
  const hx = new Float64Array(degree + 1);
  const hy = new Float64Array(degree + 1);
  const hw = new Float64Array(degree + 1);
  for (let j = 0; j <= degree; j += 1) {
    const idx = span - degree + j;
    const w = weights ? (weights[idx] ?? 1) : 1;
    const pt = control[idx];
    hx[j] = pt[0] * w;
    hy[j] = pt[1] * w;
    hw[j] = w;
  }
  for (let r = 1; r <= degree; r += 1) {
    for (let j = degree; j >= r; j -= 1) {
      const i = span - degree + j;
      const denom = knots[i + degree + 1 - r] - knots[i];
      const alpha = denom === 0 ? 0 : (t - knots[i]) / denom;
      const inv = 1 - alpha;
      hx[j] = inv * hx[j - 1] + alpha * hx[j];
      hy[j] = inv * hy[j - 1] + alpha * hy[j];
      hw[j] = inv * hw[j - 1] + alpha * hw[j];
    }
  }
  const w = hw[degree];
  return w !== 0 ? [hx[degree] / w, hy[degree] / w] : [hx[degree], hy[degree]];
}

function pointToSegDistSq(p: Coord2D, a: Coord2D, b: Coord2D): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const rx = p[0] - a[0];
    const ry = p[1] - a[1];
    return rx * rx + ry * ry;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const rx = p[0] - (a[0] + t * dx);
  const ry = p[1] - (a[1] + t * dy);
  return rx * rx + ry * ry;
}

export function evaluateBSpline(
  control: readonly Coord2D[],
  rawDegree: number,
  rawKnots: readonly number[],
  rawWeights?: readonly number[],
  sagitta = DEFAULT_ARC_MAX_SAGITTA_M,
): Coord2D[] {
  const n = control.length;
  if (n < 2) return control.slice();
  const degree = Math.max(1, Math.min(Math.floor(rawDegree) || 3, n - 1));
  if (degree === 1) return control.slice();
  const knots = validKnots(rawKnots, n, degree) ? rawKnots : clampedUniformKnots(n, degree);
  const weights =
    rawWeights && rawWeights.length === n && rawWeights.some((w) => w !== 1)
      ? rawWeights
      : undefined;
  const tolSq = sagitta * sagitta;
  const out: Coord2D[] = [];
  const push = (pt: Coord2D): void => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 1e-9) out.push(pt);
  };
  const subdivide = (
    span: number,
    t0: number,
    p0: Coord2D,
    t1: number,
    p1: Coord2D,
    depth: number,
  ): void => {
    const tm = (t0 + t1) / 2;
    const pm = deBoor(control, weights, knots, degree, span, tm);
    if (
      out.length < MAX_SPLINE_POINTS &&
      depth < 6 &&
      (depth < 1 || pointToSegDistSq(pm, p0, p1) > tolSq)
    ) {
      subdivide(span, t0, p0, tm, pm, depth + 1);
      subdivide(span, tm, pm, t1, p1, depth + 1);
      return;
    }
    push(pm);
    push(p1);
  };
  for (let span = degree; span < n; span += 1) {
    const t0 = knots[span];
    const t1 = knots[span + 1];
    if (!(t1 > t0)) continue;
    const p0 = deBoor(control, weights, knots, degree, span, t0);
    const p1 = deBoor(control, weights, knots, degree, span, t1);
    push(p0);
    subdivide(span, t0, p0, t1, p1, 0);
  }
  return out.length >= 2 ? out : control.slice();
}

function parseSplineEntity(body: DxfPairs, sagitta: number): Coord2D[] {
  const fit: Coord2D[] = [];
  const control: Coord2D[] = [];
  const knots: number[] = [];
  const weights: number[] = [];
  let degree = 3;
  let fx: number | undefined;
  let cx: number | undefined;
  for (let i = 0; i < body.length; i += 1) {
    const [code, raw] = body[i];
    if (code === 71) {
      const d = Number(raw);
      if (Number.isInteger(d) && d >= 1) degree = d;
    } else if (code === 40) {
      const k = Number(raw);
      if (Number.isFinite(k)) knots.push(k);
    } else if (code === 41) {
      const w = Number(raw);
      if (Number.isFinite(w) && w > 0) weights.push(w);
    } else if (code === 11) {
      fx = Number(raw);
    } else if (code === 21 && fx !== undefined) {
      const fy = Number(raw);
      if (Number.isFinite(fx) && Number.isFinite(fy)) fit.push([fx, fy]);
      fx = undefined;
    } else if (code === 10) {
      cx = Number(raw);
    } else if (code === 20 && cx !== undefined) {
      const cy = Number(raw);
      if (Number.isFinite(cx) && Number.isFinite(cy)) control.push([cx, cy]);
      cx = undefined;
    }
  }
  if (fit.length >= 2) return fit;
  return evaluateBSpline(
    control,
    degree,
    knots,
    weights.length === control.length ? weights : undefined,
    sagitta,
  );
}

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

function parseHatchAreas(body: DxfPairs, sagitta: number): Coord2D[][][] {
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

// ---------------------------------------------------------------------------
// Text Cleanup & DXF Text Decoding
// ---------------------------------------------------------------------------

function decodeDxfBytes(input: Uint8Array | string): string {
  if (typeof input === 'string') return input;
  // Detect UTF-8 BOM or try UTF-8 fatal first, fallback to Windows-1252 for Swedish åäö
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(input);
    return utf8.charCodeAt(0) === 0xfeff ? utf8.slice(1) : utf8;
  } catch {
    return new TextDecoder('windows-1252').decode(input);
  }
}

function cleanDxfText(raw: string): string {
  const s = raw
    .replace(/%%d/gi, '°')
    .replace(/%%p/gi, '±')
    .replace(/%%c/gi, 'Ø')
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\P/gi, ' ')
    .replace(/\\~/g, ' ')
    .replace(/\\[fFhHwWcCaAqQtT][^;]*;/g, '')
    .replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Internal Raw Entities & Block Expansion
// ---------------------------------------------------------------------------

interface RawEntity {
  readonly type: string;
  readonly body: DxfPair[];
  readonly vertices?: DxfPair[][];
}

interface RawBlock {
  readonly name: string;
  readonly basePt: Coord2D;
  readonly entities: RawEntity[];
}

interface DecodedItem {
  readonly dxfLayer: string;
  readonly geometry: EngineGeometry;
  readonly isArea: boolean;
  readonly properties: FeatureProperties;
}

function layerOfBody(body: readonly DxfPair[]): string {
  return body.find(([code]) => code === 8)?.[1] || '0';
}

function coordsFromBody(body: readonly DxfPair[], xCode: number, yCode: number): Coord2D[] {
  const out: Coord2D[] = [];
  let x: number | undefined;
  for (const [code, value] of body) {
    if (code === xCode) x = Number(value);
    else if (code === yCode && x !== undefined) {
      const y = Number(value);
      if (Number.isFinite(x) && Number.isFinite(y)) out.push([x, y]);
      x = undefined;
    }
  }
  return out;
}

function numProp(body: readonly DxfPair[], code: number): number | undefined {
  const pair = body.find(([c]) => c === code);
  if (!pair) return undefined;
  const n = Number(pair[1]);
  return Number.isFinite(n) ? n : undefined;
}

function flagsOfBody(body: readonly DxfPair[]): number {
  return numProp(body, 70) ?? 0;
}

function roundElevationM(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

function elevationOfBodies(...bodies: (readonly DxfPair[] | undefined)[]): number | undefined {
  for (const body of bodies) {
    if (!body) continue;
    const v38 = numProp(body, 38);
    if (v38 !== undefined) return v38;
    const v30 = numProp(body, 30);
    if (v30 !== undefined) return v30;
  }
  return undefined;
}

function closeRing(ring: readonly Coord2D[]): Ring2D {
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return [...ring];
  return [...ring, [first[0], first[1]]];
}

function openRing(ring: readonly Coord2D[]): Coord2D[] {
  if (ring.length <= 1) return [...ring];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring.slice(0, -1);
  return [...ring];
}

function transformPt(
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

function transformGeometry(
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

/**
 * Decodes one entity and maps OCS coordinates to WCS when the entity has a non-default
 * extrusion (group codes 210/220/230): mirrored (0,0,-1) or tilted planes. Geometry,
 * bulge arcs included, is built in OCS first and transformed afterwards.
 */
function decodeRawEntity(
  ent: RawEntity,
  blocks: ReadonlyMap<string, RawBlock>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const items = decodeRawEntityPlanar(
    ent,
    blocks,
    sagitta,
    inheritedLayer,
    onSkip,
    depth,
    visitedBlocks,
  );
  if (!OCS_ENTITY_TYPES.has(ent.type)) return items;
  // 3D polylines and meshes are stored in WCS.
  if (ent.type === 'POLYLINE' && (flagsOfBody(ent.body) & (8 | 16 | 64)) !== 0) return items;
  const ocs = ocsTransform({
    x: numProp(ent.body, 210) ?? 0,
    y: numProp(ent.body, 220) ?? 0,
    z: numProp(ent.body, 230) ?? 1,
  });
  if (!ocs) return items;
  const elevBody =
    ent.type === 'HATCH'
      ? (() => {
          const idx91 = ent.body.findIndex(([c]) => c === 91);
          return idx91 >= 0 ? ent.body.slice(0, idx91) : ent.body;
        })()
      : ent.body;
  const z = elevationOfBodies(elevBody) ?? 0;
  const rawWcsHeight = ocs.tilted ? null : ocs.wcsZ(0, 0, z);
  const wcsHeight = rawWcsHeight !== null ? roundElevationM(rawWcsHeight) : null;
  return items.map((item) =>
    mapOcsItem(
      item,
      (pt) => ocs.toWcs(pt[0], pt[1], z),
      wcsHeight,
      ocs.flipped,
    ),
  );
}

function mapOcsItem(
  item: DecodedItem,
  toWcs: (pt: Coord2D) => Coord2D,
  wcsHeight: number | null,
  flipped: boolean,
): DecodedItem {
  const properties = { ...item.properties };
  if ('elevation' in properties && properties.elevation !== null) properties.elevation = wcsHeight;
  if ('hojd' in properties && properties.hojd !== null) {
    properties.hojd = wcsHeight !== null ? String(wcsHeight) : null;
  }
  if (flipped && typeof properties.rotation_deg === 'number') {
    const rot = Math.round((180 - properties.rotation_deg) * 1e9) / 1e9;
    properties.rotation_deg = Object.is(rot, -0) ? 0 : rot;
  }
  return { ...item, geometry: transformGeometry(item.geometry, toWcs), properties };
}

function decodeRawEntityPlanar(
  ent: RawEntity,
  blocks: ReadonlyMap<string, RawBlock>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const rawLayer = layerOfBody(ent.body);
  const dxfLayer = rawLayer === '0' && inheritedLayer ? inheritedLayer : rawLayer;
  const { type, body } = ent;

  if (type === 'POINT') {
    const at = coordsFromBody(body, 10, 20)[0];
    if (!at) {
      onSkip();
      return [];
    }
    const deg = numProp(body, 50);
    return [
      {
        dxfLayer,
        geometry: { type: 'Point', coordinates: at },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'POINT',
          rotation_deg: deg ?? null,
        },
      },
    ];
  }

  if (type === 'TEXT' || type === 'MTEXT') {
    const p10 = coordsFromBody(body, 10, 20)[0];
    const p11 = coordsFromBody(body, 11, 21)[0];
    let at = p10;
    if (type === 'TEXT' && p11) {
      const hJust = numProp(body, 72) ?? 0;
      const vJust = numProp(body, 73) ?? 0;
      if ((hJust !== 0 || vJust !== 0) && (p11[0] !== 0 || p11[1] !== 0)) {
        at = p11;
      }
    }
    if (!at) {
      onSkip();
      return [];
    }
    const rawText =
      type === 'MTEXT'
        ? body
            .filter(([c]) => c === 3 || c === 1)
            .map(([, v]) => v)
            .join('')
        : (body.find(([c]) => c === 1)?.[1] ?? '');
    const text = cleanDxfText(rawText);
    const heightM = numProp(body, 40) ?? null;
    const rawRot50 = numProp(body, 50);
    let rotDeg = rawRot50;
    let rotFromWcsDir = false;
    if (rotDeg === undefined && type === 'MTEXT' && p11) {
      if (Math.hypot(p11[0], p11[1]) > 1e-9) {
        rotDeg = (Math.atan2(p11[1], p11[0]) * 180) / Math.PI;
        rotFromWcsDir = true;
      }
    }
    if (type === 'MTEXT' && !rotFromWcsDir) {
      const mtextOcs = ocsTransform({
        x: numProp(body, 210) ?? 0,
        y: numProp(body, 220) ?? 0,
        z: numProp(body, 230) ?? 1,
      });
      if (mtextOcs?.flipped) {
        const flippedRot = Math.round((180 - (rotDeg ?? 0)) * 1e9) / 1e9;
        rotDeg = Object.is(flippedRot, -0) ? 0 : flippedRot;
      }
    }
    return [
      {
        dxfLayer,
        geometry: { type: 'Point', coordinates: at },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: type,
          text,
          text_height_m: heightM,
          rotation_deg: rotDeg ?? 0,
        },
      },
    ];
  }

  if (type === 'INSERT') {
    const insPt = coordsFromBody(body, 10, 20)[0];
    if (!insPt) {
      onSkip();
      return [];
    }
    const blockName = body.find(([c]) => c === 2)?.[1] ?? '';
    const blockKey = blockName.toUpperCase();
    const sx = numProp(body, 41) ?? 1;
    const sy = numProp(body, 42) ?? 1;
    const rotDeg = numProp(body, 50) ?? 0;
    const rotRad = rotDeg * DEG_TO_RAD;
    const cols = Math.max(1, Math.trunc(numProp(body, 70) ?? 1));
    const rows = Math.max(1, Math.trunc(numProp(body, 71) ?? 1));
    const colSp = numProp(body, 44) ?? 0;
    const rowSp = numProp(body, 45) ?? 0;

    const block = blocks.get(blockName) ?? blocks.get(blockKey);
    if (
      !block ||
      block.entities.length === 0 ||
      depth >= MAX_INSERT_DEPTH ||
      visitedBlocks.has(blockKey)
    ) {
      return [
        {
          dxfLayer,
          geometry: { type: 'Point', coordinates: insPt },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'INSERT',
            block_name: blockName,
            rotation_deg: rotDeg,
          },
        },
      ];
    }

    const nextVisited = new Set(visitedBlocks);
    nextVisited.add(blockKey);

    const out: DecodedItem[] = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const offsetX = c * colSp;
        const offsetY = r * rowSp;
        const cellIns: Coord2D = [
          insPt[0] + offsetX * Math.cos(rotRad) - offsetY * Math.sin(rotRad),
          insPt[1] + offsetX * Math.sin(rotRad) + offsetY * Math.cos(rotRad),
        ];
        const mapFn = (pt: Coord2D): Coord2D =>
          transformPt(pt, block.basePt, cellIns, sx, sy, rotRad);

        for (const child of block.entities) {
          const decodedChildren = decodeRawEntity(
            child,
            blocks,
            sagitta,
            dxfLayer,
            onSkip,
            depth + 1,
            nextVisited,
          );
          for (const item of decodedChildren) {
            const xGeom = transformGeometry(item.geometry, mapFn);
            const props: FeatureProperties = {
              ...item.properties,
              dxf_layer: item.dxfLayer,
              block_name: blockName,
            };
            if (typeof props.text_height_m === 'number') {
              props.text_height_m = props.text_height_m * Math.abs(sy);
            }
            if (typeof props.rotation_deg === 'number') {
              let childRot = props.rotation_deg;
              if (sx < 0 && sy >= 0) {
                childRot = 180 - childRot;
              } else if (sx >= 0 && sy < 0) {
                childRot = -childRot;
              } else if (sx < 0 && sy < 0) {
                childRot = childRot + 180;
              }
              const combinedRot = Math.round((childRot + rotDeg) * 1e9) / 1e9;
              props.rotation_deg = Object.is(combinedRot, -0) ? 0 : combinedRot;
            }
            out.push({
              ...item,
              geometry: xGeom,
              properties: props,
            });
          }
        }
      }
    }
    return out;
  }

  if (type === 'LINE') {
    const a = coordsFromBody(body, 10, 20)[0];
    const b = coordsFromBody(body, 11, 21)[0];
    if (!a || !b) {
      onSkip();
      return [];
    }
    return [
      {
        dxfLayer,
        geometry: { type: 'MultiLineString', coordinates: [[a, b]] },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'LINE',
          elevation: (() => {
            const rawElev = elevationOfBodies(body);
            return rawElev !== undefined ? roundElevationM(rawElev) : null;
          })(),
        },
      },
    ];
  }

  if (type === 'ARC') {
    const arc = parseArcEntity(body, sagitta);
    if (!arc) {
      onSkip();
      return [];
    }
    const arcMeta = JSON.stringify({
      center_x: arc.center[0],
      center_y: arc.center[1],
      radius_m: arc.radius,
      start_deg: arc.startDeg,
      end_deg: arc.endDeg,
      sagitta_m: sagitta,
    });
    return [
      {
        dxfLayer,
        geometry: { type: 'MultiLineString', coordinates: [arc.points] },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'ARC',
          arc_center_x: arc.center[0],
          arc_center_y: arc.center[1],
          arc_radius_m: arc.radius,
          arc_start_deg: arc.startDeg,
          arc_end_deg: arc.endDeg,
          arc_sagitta_m: sagitta,
          arc_json: arcMeta,
        },
      },
    ];
  }

  if (type === 'CIRCLE') {
    const center = coordsFromBody(body, 10, 20)[0];
    const radius = numProp(body, 40) ?? 0;
    if (!center || radius <= 0 || !Number.isFinite(radius)) {
      onSkip();
      return [];
    }
    const ring = closeRing(arcPoints(center[0], center[1], radius, 0, Math.PI * 2, sagitta));
    const circleMeta = JSON.stringify({
      center_x: center[0],
      center_y: center[1],
      radius_m: radius,
      sagitta_m: sagitta,
    });
    return [
      {
        dxfLayer,
        geometry: { type: 'MultiPolygon', coordinates: [[ring]] },
        isArea: true,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'CIRCLE',
          arc_center_x: center[0],
          arc_center_y: center[1],
          arc_radius_m: radius,
          arc_sagitta_m: sagitta,
          arc_json: circleMeta,
        },
      },
    ];
  }

  if (type === 'HATCH') {
    const areas = parseHatchAreas(body, sagitta);
    if (areas.length === 0) {
      onSkip();
      return [];
    }
    return areas.map((rings) => ({
      dxfLayer,
      geometry: {
        type: 'MultiPolygon',
        coordinates: [rings.map((r) => closeRing(r))],
      },
      isArea: true,
      properties: {
        dxf_layer: dxfLayer,
        entity_type: 'HATCH',
      },
    }));
  }

  if (type === 'LWPOLYLINE') {
    const closedFlag = (flagsOfBody(body) & 1) === 1;
    const hasBulge = body.some(([c, v]) => c === 42 && Number(v) !== 0);
    let points: Coord2D[];
    if (hasBulge) {
      const verts: { at: Coord2D; bulge: number }[] = [];
      let x: number | undefined;
      for (const [code, value] of body) {
        if (code === 10) x = Number(value);
        else if (code === 20 && x !== undefined) {
          const y = Number(value);
          if (Number.isFinite(x) && Number.isFinite(y)) verts.push({ at: [x, y], bulge: 0 });
          x = undefined;
        } else if (code === 42 && verts.length > 0) {
          verts[verts.length - 1].bulge = Number(value) || 0;
        }
      }
      points = bulgedPoints(verts, closedFlag, sagitta);
    } else {
      points = coordsFromBody(body, 10, 20);
    }
    if (points.length < 2) {
      onSkip();
      return [];
    }
    const open = openRing(points);
    const isClosed = closedFlag || open.length < points.length;
    const rawElev = elevationOfBodies(body);
    const elev = rawElev !== undefined ? roundElevationM(rawElev) : null;
    const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
    const treatAsArea =
      isClosed &&
      open.length >= 3 &&
      (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
    return [
      {
        dxfLayer,
        geometry: treatAsArea
          ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
          : {
              type: 'MultiLineString',
              coordinates: [isClosed ? [...open, open[0]] : open],
            },
        isArea: treatAsArea,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'LWPOLYLINE',
          elevation: elev,
          hojd: elev !== null ? String(elev) : null,
        },
      },
    ];
  }

  if (type === 'SPLINE') {
    const points = parseSplineEntity(body, sagitta);
    if (points.length < 2) {
      onSkip();
      return [];
    }
    const closed = (flagsOfBody(body) & 1) === 1;
    const line = closed ? [...openRing(points), points[0]] : points;
    return [
      {
        dxfLayer,
        geometry: { type: 'MultiLineString', coordinates: [line] },
        isArea: false,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'SPLINE',
        },
      },
    ];
  }

  if (type === 'POLYLINE') {
    const closedFlag = (flagsOfBody(body) & 1) === 1;
    const vList = ent.vertices ?? [];
    const verts: { at: Coord2D; bulge: number }[] = [];
    let firstVertBody: readonly DxfPair[] | undefined;
    for (const vBody of vList) {
      firstVertBody ??= vBody;
      const at = coordsFromBody(vBody, 10, 20)[0];
      if (at) {
        verts.push({ at, bulge: numProp(vBody, 42) ?? 0 });
      }
    }
    const points = verts.some((v) => v.bulge !== 0)
      ? bulgedPoints(verts, closedFlag, sagitta)
      : verts.map((v) => v.at);
    if (points.length < 2) {
      onSkip();
      return [];
    }
    const open = openRing(points);
    const isClosed = closedFlag || open.length < points.length;
    const rawElev = elevationOfBodies(body, firstVertBody);
    const elev = rawElev !== undefined ? roundElevationM(rawElev) : null;
    const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
    const treatAsArea =
      isClosed &&
      open.length >= 3 &&
      (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
    return [
      {
        dxfLayer,
        geometry: treatAsArea
          ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
          : {
              type: 'MultiLineString',
              coordinates: [isClosed ? [...open, open[0]] : open],
            },
        isArea: treatAsArea,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'POLYLINE',
          elevation: elev,
          hojd: elev !== null ? String(elev) : null,
        },
      },
    ];
  }

  onSkip();
  return [];
}

// ---------------------------------------------------------------------------
// Streaming ASCII DXF Section Scanner & Grundkarta Builder
// ---------------------------------------------------------------------------

export function parseDxfToGrundkarta(
  input: Uint8Array | string,
  options: DxfParseOptions = {},
): GrundkartaImportResult {
  const sagitta = options.arcMaxSagittaM ?? DEFAULT_ARC_MAX_SAGITTA_M;
  const sourceCrs = (options.sourceCrs ?? 'EPSG:3011').toUpperCase();
  const targetCrs = (options.targetCrs ?? sourceCrs).toUpperCase();
  const onProgress = options.onProgress;

  onProgress?.('Avkodar DXF-text...', 5);
  const text = decodeDxfBytes(input);
  if (text.startsWith('AutoCAD Binary DXF')) {
    throw new DxfParseError('Binär DXF stöds inte; spara som DXF i textform (ASCII).');
  }

  const len = text.length;
  let pos = 0;
  let eof = false;

  const nextLine = (): string | undefined => {
    if (eof) return undefined;
    const nl = text.indexOf('\n', pos);
    if (nl < 0) {
      eof = true;
      const end = len > pos && text.charCodeAt(len - 1) === 13 ? len - 1 : len;
      return text.slice(pos, end);
    }
    const end = nl > pos && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    const line = text.slice(pos, end);
    pos = nl + 1;
    return line;
  };

  const nextPair = (): DxfPair | undefined => {
    const codeLine = nextLine();
    if (codeLine === undefined) return undefined;
    const valueLine = nextLine();
    if (valueLine === undefined) return undefined;
    const code = Number(codeLine.trim());
    if (!Number.isInteger(code)) {
      throw new DxfParseError('Ogiltig DXF-fil: ogiltig gruppkod.');
    }
    return [code, valueLine.trim()];
  };

  let lookahead = nextPair();
  const readEntity = (): RawEntity => {
    const type = lookahead![1];
    const body: DxfPair[] = [];
    lookahead = nextPair();
    while (lookahead && lookahead[0] !== 0) {
      body.push(lookahead);
      lookahead = nextPair();
    }
    if (type === 'POLYLINE') {
      const vertices: DxfPair[][] = [];
      while (lookahead && lookahead[0] === 0 && lookahead[1] === 'VERTEX') {
        const vBody: DxfPair[] = [];
        lookahead = nextPair();
        while (lookahead && lookahead[0] !== 0) {
          vBody.push(lookahead);
          lookahead = nextPair();
        }
        vertices.push(vBody);
      }
      if (lookahead && lookahead[0] === 0 && lookahead[1] === 'SEQEND') {
        lookahead = nextPair();
        while (lookahead && lookahead[0] !== 0) {
          lookahead = nextPair();
        }
      }
      return { type, body, vertices };
    }
    return { type, body };
  };

  const blocks = new Map<string, RawBlock>();
  const rawEntities: RawEntity[] = [];
  let foundEntitiesSection = false;
  let lastProgressPct = 5;

  const reportScanProgress = (): void => {
    if (!onProgress || len === 0) return;
    const pct = Math.min(70, 10 + Math.floor((pos / len) * 60));
    if (pct >= lastProgressPct + 5) {
      lastProgressPct = pct;
      onProgress('Läser DXF-sektioner...', pct);
    }
  };

  while (lookahead) {
    if (lookahead[0] === 0 && lookahead[1] === 'SECTION') {
      lookahead = nextPair();
      const secName = lookahead && lookahead[0] === 2 ? lookahead[1] : '';
      lookahead = nextPair();

      if (secName === 'BLOCKS') {
        while (lookahead) {
          if (lookahead[0] === 0 && lookahead[1] === 'ENDSEC') {
            lookahead = nextPair();
            break;
          }
          if (lookahead[0] === 0 && lookahead[1] === 'BLOCK') {
            const blkBody: DxfPair[] = [];
            lookahead = nextPair();
            while (lookahead && lookahead[0] !== 0) {
              blkBody.push(lookahead);
              lookahead = nextPair();
            }
            const blkName = blkBody.find(([c]) => c === 2)?.[1] ?? '';
            const basePt = coordsFromBody(blkBody, 10, 20)[0] ?? [0, 0];
            const blkEntities: RawEntity[] = [];
            while (lookahead) {
              if (lookahead[0] === 0 && lookahead[1] === 'ENDBLK') {
                lookahead = nextPair();
                while (lookahead && lookahead[0] !== 0) {
                  lookahead = nextPair();
                }
                break;
              }
              if (lookahead[0] === 0) {
                blkEntities.push(readEntity());
              } else {
                lookahead = nextPair();
              }
            }
            if (blkName) {
              const blk = { name: blkName, basePt, entities: blkEntities };
              blocks.set(blkName, blk);
              const upper = blkName.toUpperCase();
              if (!blocks.has(upper)) {
                blocks.set(upper, blk);
              }
            }
            reportScanProgress();
          } else {
            lookahead = nextPair();
          }
        }
        continue;
      }

      if (secName === 'ENTITIES') {
        foundEntitiesSection = true;
        while (lookahead) {
          if (lookahead[0] === 0 && lookahead[1] === 'ENDSEC') {
            lookahead = nextPair();
            break;
          }
          if (lookahead[0] === 0) {
            rawEntities.push(readEntity());
            if (rawEntities.length % 500 === 0) reportScanProgress();
          } else {
            lookahead = nextPair();
          }
        }
        continue;
      }

      // Skip other sections (HEADER, TABLES, CLASSES, OBJECTS)
      while (lookahead) {
        if (lookahead[0] === 0 && lookahead[1] === 'ENDSEC') {
          lookahead = nextPair();
          break;
        }
        lookahead = nextPair();
      }
      continue;
    }
    lookahead = nextPair();
  }

  if (!foundEntitiesSection) {
    throw new DxfParseError('DXF-filen saknar ENTITIES-sektion.');
  }

  onProgress?.('Tolkar och klassificerar objekt...', 75);

  const grouped: Record<GrundkartaGroupTable, EngineFeature[]> = {
    gk_befintliga_byggnader: [],
    gk_fastighetsgranser: [],
    gk_hojdkurvor: [],
    gk_vagmittlinjer: [],
    gk_ovrigt: [],
  };
  const dxfLayersByGroup: Record<GrundkartaGroupTable, Set<string>> = {
    gk_befintliga_byggnader: new Set<string>(),
    gk_fastighetsgranser: new Set<string>(),
    gk_hojdkurvor: new Set<string>(),
    gk_vagmittlinjer: new Set<string>(),
    gk_ovrigt: new Set<string>(),
  };
  const allDxfLayers = new Set<string>();
  let skipped = 0;

  const needReproj = sourceCrs !== targetCrs;
  const mapCoord = (pt: Coord2D): Coord2D => {
    if (!needReproj) return pt;
    const [nx, ny] = transformCoord(pt[0], pt[1], sourceCrs, targetCrs);
    return [nx, ny];
  };

  const totalEnts = rawEntities.length;
  for (let i = 0; i < totalEnts; i += 1) {
    if (onProgress && totalEnts >= 2000 && i % Math.max(1, Math.floor(totalEnts / 5)) === 0) {
      const pct = 75 + Math.floor((i / totalEnts) * 20);
      onProgress('Tolkar och klassificerar objekt...', pct);
    }
    const decoded = decodeRawEntity(rawEntities[i], blocks, sagitta, undefined, () => {
      skipped += 1;
    });
    for (const item of decoded) {
      allDxfLayers.add(item.dxfLayer);
      const group = classifyDxfLayerToGrundkarta(item.dxfLayer);
      dxfLayersByGroup[group].add(item.dxfLayer);

      const geom = needReproj ? transformGeometry(item.geometry, mapCoord) : item.geometry;
      const list = grouped[group];
      const props: FeatureProperties = { ...item.properties };
      if (group === 'gk_befintliga_byggnader' && props.byggnad_id === undefined) {
        props.byggnad_id = String(props.text ?? props.block_name ?? `B${list.length + 1}`);
      } else if (group === 'gk_fastighetsgranser' && props.fastighet === undefined) {
        props.fastighet = props.text !== undefined ? String(props.text) : '';
      } else if (group === 'gk_vagmittlinjer' && props.gatunamn === undefined) {
        props.gatunamn = props.text !== undefined ? String(props.text) : '';
      } else if (group === 'gk_hojdkurvor' && props.hojd === undefined) {
        props.hojd =
          props.elevation !== null && props.elevation !== undefined
            ? String(roundElevationM(Number(props.elevation)))
            : props.text !== undefined
              ? String(props.text)
              : '';
      }

      list.push({
        fid: list.length + 1,
        geometry: geom,
        properties: props,
      });
    }
  }

  onProgress?.('Klar', 100);

  const layerSummary: GrundkartaLayerImportSummary[] = GRUNDKARTA_GROUP_TABLES.map(
    (tableName) => ({
      tableName,
      dxfLayers: Array.from(dxfLayersByGroup[tableName]).sort(),
      count: grouped[tableName].length,
    }),
  );

  const totalFeatures = GRUNDKARTA_GROUP_TABLES.reduce(
    (sum, t) => sum + grouped[t].length,
    0,
  );

  return {
    layers: grouped,
    layerSummary,
    dxfLayerCount: allDxfLayers.size,
    totalFeatures,
    skipped,
    sourceCrs,
    targetCrs,
    arcMaxSagittaM: sagitta,
  };
}
