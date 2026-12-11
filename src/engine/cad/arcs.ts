/**
 * 3-Point Arc & Circle construction (<= 0.005 m sagitta + preserved arc metadata).
 */

import { dist2D } from '../topology';
import type { Coord2D, FeatureProperties } from '../types';
import { normDeg360 } from './shared';

export const DEFAULT_CAD_ARC_SAGITTA_M = 0.005;

export interface ArcBuildSuccess {
  readonly ok: true;
  readonly points: Coord2D[];
  readonly center: Coord2D;
  readonly radiusM: number;
  readonly startDeg: number;
  readonly endDeg: number;
  readonly sweepDeg: number;
  readonly ccw: boolean;
  readonly maxSagittaM: number;
  readonly metadata: FeatureProperties;
}

export interface ArcBuildFailure {
  readonly ok: false;
  readonly error: string;
}

export type ArcBuildResult = ArcBuildSuccess | ArcBuildFailure;

function computeArcStepCount(
  absSweepRad: number,
  radiusM: number,
  maxSagittaM: number,
): number {
  const safeSagitta = Math.max(1e-6, maxSagittaM);
  let maxStepRad = Math.PI / 8;
  if (radiusM > safeSagitta) {
    const cosHalf = 1 - safeSagitta / radiusM;
    if (cosHalf > -1 && cosHalf < 1) {
      maxStepRad = Math.min(maxStepRad, 2 * Math.acos(cosHalf));
    }
  }
  const rawSteps = Math.ceil(absSweepRad / Math.max(1e-6, maxStepRad));
  return Math.max(4, Math.min(4096, rawSteps));
}

export function sampleCircularArc(
  cx: number,
  cy: number,
  radiusM: number,
  startRad: number,
  sweepRad: number,
  maxSagittaM: number,
  exactStart?: Coord2D,
  exactEnd?: Coord2D,
): { readonly points: Coord2D[]; readonly actualSagittaM: number } {
  const steps = computeArcStepCount(Math.abs(sweepRad), radiusM, maxSagittaM);
  const dTheta = sweepRad / steps;
  const pts: Coord2D[] = [];
  for (let i = 0; i <= steps; i++) {
    if (i === 0 && exactStart) {
      pts.push([exactStart[0], exactStart[1]]);
    } else if (i === steps && exactEnd) {
      pts.push([exactEnd[0], exactEnd[1]]);
    } else {
      const a = startRad + dTheta * i;
      pts.push([cx + radiusM * Math.cos(a), cy + radiusM * Math.sin(a)]);
    }
  }
  const actualSagittaM = radiusM * (1 - Math.cos(Math.abs(dTheta) * 0.5));
  return { points: pts, actualSagittaM };
}

/**
 * Builds a circular arc passing from `p1` through `p2` to `p3` with sagitta <= `maxSagittaM` (default 0.005 m)
 * and preserved CAD-compatible arc metadata (`arc_center_x/y`, `arc_radius_m`, `arc_start_deg`, `arc_end_deg`, `arc_json`).
 */
export function buildThreePointArc(
  p1: Coord2D,
  p2: Coord2D,
  p3: Coord2D,
  maxSagittaM = DEFAULT_CAD_ARC_SAGITTA_M,
): ArcBuildResult {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const [x3, y3] = p3;

  if (
    dist2D(x1, y1, x2, y2) <= 1e-6 ||
    dist2D(x2, y2, x3, y3) <= 1e-6 ||
    dist2D(x1, y1, x3, y3) <= 1e-6
  ) {
    return { ok: false, error: 'Bågens tre punkter måste vara åtskilda.' };
  }

  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (Math.abs(d) <= 1e-9) {
    return { ok: false, error: 'De tre punkterna ligger på en rät linje.' };
  }

  const sq1 = x1 * x1 + y1 * y1;
  const sq2 = x2 * x2 + y2 * y2;
  const sq3 = x3 * x3 + y3 * y3;
  const cx = (sq1 * (y2 - y3) + sq2 * (y3 - y1) + sq3 * (y1 - y2)) / d;
  const cy = (sq1 * (x3 - x2) + sq2 * (x1 - x3) + sq3 * (x2 - x1)) / d;
  const radiusM = Math.hypot(x1 - cx, y1 - cy);

  if (!Number.isFinite(radiusM) || radiusM <= 1e-6 || radiusM > 1e6) {
    return { ok: false, error: 'Bågradien är ogiltig eller extremt stor.' };
  }

  const a1 = Math.atan2(y1 - cy, x1 - cx);
  const a2 = Math.atan2(y2 - cy, x2 - cx);
  const a3 = Math.atan2(y3 - cy, x3 - cx);

  const ccwDelta = (from: number, to: number): number => {
    let diff = (to - from) % (Math.PI * 2);
    if (diff < 0) diff += Math.PI * 2;
    return diff;
  };

  const d12Ccw = ccwDelta(a1, a2);
  const d13Ccw = ccwDelta(a1, a3);
  const ccw = d12Ccw < d13Ccw;
  const sweepRad = ccw ? d13Ccw : -(Math.PI * 2 - d13Ccw);

  const sampled = sampleCircularArc(cx, cy, radiusM, a1, sweepRad, maxSagittaM, p1, p3);
  const startDeg = normDeg360((a1 * 180) / Math.PI);
  const endDeg = normDeg360((a3 * 180) / Math.PI);
  const sweepDeg = (sweepRad * 180) / Math.PI;

  const arcMetaJson = JSON.stringify({
    center_x: cx,
    center_y: cy,
    radius_m: radiusM,
    start_deg: startDeg,
    end_deg: endDeg,
    ccw,
    sagitta_m: sampled.actualSagittaM,
  });

  const metadata: FeatureProperties = {
    entity_type: 'ARC',
    arc_center_x: cx,
    arc_center_y: cy,
    arc_radius_m: radiusM,
    arc_start_deg: startDeg,
    arc_end_deg: endDeg,
    arc_ccw: ccw ? 1 : 0,
    arc_sagitta_m: sampled.actualSagittaM,
    arc_json: arcMetaJson,
  };

  return {
    ok: true,
    points: sampled.points,
    center: [cx, cy],
    radiusM,
    startDeg,
    endDeg,
    sweepDeg,
    ccw,
    maxSagittaM: sampled.actualSagittaM,
    metadata,
  };
}

/**
 * Builds a closed circle polyline from center and radius point with sagitta <= `maxSagittaM` (default 0.005 m).
 */
export function buildCircleFromCenterEdge(
  center: Coord2D,
  edgePt: Coord2D,
  maxSagittaM = DEFAULT_CAD_ARC_SAGITTA_M,
): ArcBuildResult {
  const radiusM = dist2D(center[0], center[1], edgePt[0], edgePt[1]);
  if (!Number.isFinite(radiusM) || radiusM <= 1e-4) {
    return { ok: false, error: 'Cirkelns radie måste vara större än 0 m.' };
  }
  const startRad = Math.atan2(edgePt[1] - center[1], edgePt[0] - center[0]);
  const sampled = sampleCircularArc(
    center[0],
    center[1],
    radiusM,
    startRad,
    Math.PI * 2,
    maxSagittaM,
    edgePt,
    edgePt,
  );
  const circleJson = JSON.stringify({
    center_x: center[0],
    center_y: center[1],
    radius_m: radiusM,
    ccw: true,
    sagitta_m: sampled.actualSagittaM,
  });
  return {
    ok: true,
    points: sampled.points,
    center: [center[0], center[1]],
    radiusM,
    startDeg: 0,
    endDeg: 360,
    sweepDeg: 360,
    ccw: true,
    maxSagittaM: sampled.actualSagittaM,
    metadata: {
      entity_type: 'CIRCLE',
      arc_center_x: center[0],
      arc_center_y: center[1],
      arc_radius_m: radiusM,
      arc_sagitta_m: sampled.actualSagittaM,
      arc_json: circleJson,
    },
  };
}
