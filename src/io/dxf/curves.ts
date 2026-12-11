import type { Coord2D } from '../../engine/types';
import {
  DEFAULT_ARC_MAX_SAGITTA_M,
  type DxfPairs,
  type ParsedArcInfo,
} from './types';

// ---------------------------------------------------------------------------
// Adaptive Curve Tessellation (O-Tid dxf-curves.ts with 0.005 m default)
// ---------------------------------------------------------------------------

const MAX_ARC_STEP = Math.PI / 4;
const MAX_ARC_STEPS = 512;
const MAX_SPLINE_POINTS = 512;
export const DEG_TO_RAD = Math.PI / 180;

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

export function arcPoints(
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

export function sweepDegOf(startDeg: number, endDeg: number): number {
  const sweep = (((endDeg - startDeg) % 360) + 360) % 360;
  return sweep === 0 && endDeg !== startDeg ? 360 : sweep;
}

export function parseArcEntity(body: DxfPairs, sagitta: number): ParsedArcInfo | undefined {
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

export function parseSplineEntity(body: DxfPairs, sagitta: number): Coord2D[] {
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
