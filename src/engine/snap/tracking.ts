import { dist2D, GEOM_TOL_M, pointToSegmentDist } from '../topology';
import type { Coord2D } from '../types';
import { angleDiffDeg, normalizeDeg360 } from './math';
import {
  type OtrackHit,
  type OtrackPoint,
  type OtrackQueryOptions,
  type PolarOrthoOptions,
  type PolarOrthoResult,
  type PolarStepDeg,
  SNAP_MODE_LABELS_SV,
  type SnapHit,
} from './types';

export function computeMidBetweenTwoPoints(p1: Coord2D, p2: Coord2D): SnapHit {
  const mid: Coord2D = [0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1])];
  return {
    mode: 'm2p',
    at: mid,
    distanceM: 0,
    labelSv: SNAP_MODE_LABELS_SV.m2p,
    target: { source: 'draft', from: p1, to: p2 },
    guideLine: [p1, p2],
  };
}

function buildOtrackDirections(tp: OtrackPoint, polarStepDeg?: PolarStepDeg): number[] {
  const dirs: number[] = [0, Math.PI / 2];
  if (polarStepDeg && polarStepDeg < 90) {
    const stepRad = (polarStepDeg * Math.PI) / 180;
    for (let a = stepRad; a < Math.PI - 1e-6; a += stepRad) {
      if (Math.abs(a - Math.PI / 2) > 1e-6) {
        dirs.push(a);
      }
    }
  }
  if (tp.tangentAngleRad !== undefined && Number.isFinite(tp.tangentAngleRad)) {
    const t0 = ((tp.tangentAngleRad % Math.PI) + Math.PI) % Math.PI;
    const t90 = (t0 + Math.PI / 2) % Math.PI;
    for (const cand of [t0, t90]) {
      if (!dirs.some((d) => Math.abs(d - cand) < 1e-4 || Math.abs(d - cand - Math.PI) < 1e-4)) {
        dirs.push(cand);
      }
    }
  }
  return dirs;
}

export function computeOtrackSnap(opts: OtrackQueryOptions): OtrackHit | null {
  const { cursor, trackPoints, pickToleranceM, polarStepDeg } = opts;
  if (trackPoints.length === 0 || !(pickToleranceM > 0)) return null;
  const [cx, cy] = cursor;

  const perPointDirs = trackPoints.map((tp) => buildOtrackDirections(tp, polarStepDeg));

  // 1. Intersection of tracking lines from 2 distinct reference points
  if (trackPoints.length >= 2) {
    let bestInter: OtrackHit | null = null;
    for (let i = 0; i < trackPoints.length; i++) {
      const pA = trackPoints[i].pt;
      const dirsA = perPointDirs[i];
      for (let j = i + 1; j < trackPoints.length; j++) {
        const pB = trackPoints[j].pt;
        const dirsB = perPointDirs[j];
        for (const aRad of dirsA) {
          const uxA = Math.cos(aRad);
          const uyA = Math.sin(aRad);
          for (const bRad of dirsB) {
            const uxB = Math.cos(bRad);
            const uyB = Math.sin(bRad);
            const det = uxA * uyB - uyA * uxB;
            if (Math.abs(det) <= 1e-6) continue;
            const dx = pB[0] - pA[0];
            const dy = pB[1] - pA[1];
            const tA = (dx * uyB - dy * uxB) / det;
            const ix = pA[0] + tA * uxA;
            const iy = pA[1] + tA * uyA;
            const d = dist2D(cx, cy, ix, iy);
            if (d <= pickToleranceM && (!bestInter || d < bestInter.distanceM)) {
              bestInter = {
                at: [ix, iy],
                distanceM: d,
                labelSv: 'Spårskärning (OTRACK)',
                trackPoints: [pA, pB],
                guideLines: [
                  [pA, [ix, iy]],
                  [pB, [ix, iy]],
                ],
                isIntersection: true,
              };
            }
          }
        }
      }
    }
    if (bestInter) return bestInter;
  }

  // 2. Single tracking line projection from any reference point
  let bestRay: OtrackHit | null = null;
  for (let i = 0; i < trackPoints.length; i++) {
    const pA = trackPoints[i].pt;
    const dirsA = perPointDirs[i];
    if (dist2D(cx, cy, pA[0], pA[1]) <= 1e-6) continue;
    for (const aRad of dirsA) {
      const ux = Math.cos(aRad);
      const uy = Math.sin(aRad);
      const projT = (cx - pA[0]) * ux + (cy - pA[1]) * uy;
      if (Math.abs(projT) <= 1e-6) continue;
      const px = pA[0] + projT * ux;
      const py = pA[1] + projT * uy;
      const d = dist2D(cx, cy, px, py);
      if (d <= pickToleranceM && (!bestRay || d < bestRay.distanceM)) {
        const angDeg = normalizeDeg360((Math.atan2(py - pA[1], px - pA[0]) * 180) / Math.PI);
        bestRay = {
          at: [px, py],
          distanceM: d,
          labelSv: `Spårlinje ${Math.round(angDeg)}°`,
          trackPoints: [pA],
          guideLines: [[pA, [px, py]]],
          isIntersection: false,
        };
      }
    }
  }

  return bestRay;
}

export function computePolarOrOrthoSnap(opts: PolarOrthoOptions): PolarOrthoResult {
  const [ax, ay] = opts.anchor;
  const [cx, cy] = opts.cursor;
  const dx = cx - ax;
  const dy = cy - ay;
  const rawDist = Math.hypot(dx, dy);
  const rawAngle = rawDist > 1e-12 ? normalizeDeg360((Math.atan2(dy, dx) * 180) / Math.PI) : 0;

  // 1. Hard Ortho (F8): 0° / 90° / 180° / 270°
  if (opts.orthoEnabled) {
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const sx = horizontal ? cx : ax;
    const sy = horizontal ? ay : cy;
    const len = Math.hypot(sx - ax, sy - ay);
    const ang = horizontal ? (dx >= 0 ? 0 : 180) : dy >= 0 ? 90 : 270;
    const rad = (ang * Math.PI) / 180;
    const guideLen = Math.max(len * 1.4, rawDist * 1.4, 50);
    return {
      snappedXy: [sx, sy],
      kind: 'ortho',
      angleDeg: ang,
      lengthM: len,
      labelSv: `Orto ${ang}°`,
      guideLine: [[ax, ay], [ax + Math.cos(rad) * guideLen, ay + Math.sin(rad) * guideLen]],
    };
  }

  // 2. Illustrator Shift temporary 45° / 90° hard lock
  if (opts.shiftPressed) {
    const step = 45;
    const snappedAng = normalizeDeg360(Math.round(rawAngle / step) * step);
    const rad = (snappedAng * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const proj = Math.max(0, dx * ux + dy * uy);
    const sx = ax + proj * ux;
    const sy = ay + proj * uy;
    const guideLen = Math.max(proj * 1.4, rawDist * 1.4, 50);
    return {
      snappedXy: [sx, sy],
      kind: 'shift_lock',
      angleDeg: snappedAng,
      lengthM: proj,
      labelSv: `Shift-lås ${snappedAng}°`,
      guideLine: [[ax, ay], [ax + ux * guideLen, ay + uy * guideLen]],
    };
  }

  // 3. Polar Tracking (F10): soft angle snap to multiples of polarStepDeg
  if (opts.polarEnabled && rawDist > 1e-9) {
    const step = opts.polarStepDeg;
    const tol = opts.angleToleranceDeg ?? Math.min(5.0, step * 0.35);
    const nearest = normalizeDeg360(Math.round(rawAngle / step) * step);
    const err = angleDiffDeg(rawAngle, nearest);
    if (err <= tol) {
      const rad = (nearest * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const proj = Math.max(0, dx * ux + dy * uy);
      const sx = ax + proj * ux;
      const sy = ay + proj * uy;
      const guideLen = Math.max(proj * 1.5, rawDist * 1.5, 50);
      return {
        snappedXy: [sx, sy],
        kind: 'polar',
        angleDeg: nearest,
        lengthM: proj,
        labelSv: `Polär ${nearest}°`,
        guideLine: [[ax, ay], [ax + ux * guideLen, ay + uy * guideLen]],
      };
    }
  }

  return {
    snappedXy: [cx, cy],
    kind: 'free',
    angleDeg: rawAngle,
    lengthM: rawDist,
    labelSv: '',
    guideLine: null,
  };
}

// ---------------------------------------------------------------------------
// Follow Edge (adapted from Floden webb/src/karta/foljkant.ts)
// ---------------------------------------------------------------------------

export function followEdgePath(
  polyline: readonly Coord2D[],
  closed: boolean,
  startPt: Coord2D,
  endPt: Coord2D,
  toleranceM = GEOM_TOL_M,
): Coord2D[] | null {
  const chain = closed && polyline.length >= 2 ? [...polyline, polyline[0]] : [...polyline];
  if (chain.length < 2) return null;

  const locate = (pt: Coord2D) => {
    let best = { idx: 0, t: 0, at: chain[0], dist: Infinity };
    for (let i = 0; i < chain.length - 1; i++) {
      const p = pointToSegmentDist(
        pt[0],
        pt[1],
        chain[i][0],
        chain[i][1],
        chain[i + 1][0],
        chain[i + 1][1],
      );
      if (p.dist < best.dist) {
        best = { idx: i, t: p.t, at: [p.x, p.y], dist: p.dist };
      }
    }
    return best;
  };

  const from = locate(startPt);
  if (from.dist > toleranceM) return null;
  const to = locate(endPt);
  const n = chain.length - 1;
  const s0 = from.idx + from.t;
  const s1 = to.idx + to.t;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    cum.push(cum[i] + dist2D(chain[i][0], chain[i][1], chain[i + 1][0], chain[i + 1][1]));
  }
  const arcLen = (loc: { idx: number; t: number }): number =>
    cum[loc.idx] + loc.t * (cum[loc.idx + 1] - cum[loc.idx]);

  const eps = 1e-9;
  let middle: Array<{ v: number; d: number }> = [];
  if (!closed) {
    const forward = s1 >= s0;
    for (let v = 1; v < n; v++) {
      if (forward ? v > s0 + eps && v < s1 - eps : v < s0 - eps && v > s1 + eps) {
        middle.push({ v, d: Math.abs(v - s0) });
      }
    }
  } else {
    const total = cum[n];
    const fwdDist = (((arcLen(to) - arcLen(from)) % total) + total) % total;
    const forward = fwdDist <= total - fwdDist;
    const d1 = forward ? (((s1 - s0) % n) + n) % n : (((s0 - s1) % n) + n) % n;
    for (let v = 0; v < n; v++) {
      const d = forward ? (((v - s0) % n) + n) % n : (((s0 - v) % n) + n) % n;
      if (d > eps && d < d1 - eps) middle.push({ v, d });
    }
  }
  middle = middle.sort((a, b) => a.d - b.d);
  return [...middle.map((m) => chain[m.v]), to.at];
}
