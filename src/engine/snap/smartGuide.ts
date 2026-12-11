import { pointToSegmentDist } from '../topology';
import type { Coord2D } from '../types';
import { angleDiffDeg } from './math';
import type { SmartGuideOptions, SmartGuideSnap } from './types';

function fmtSvNum(val: number, dec = 2): string {
  return val.toFixed(dec).replace('.', ',');
}

function kindLabelSv(kind: string): string {
  const map: Readonly<Record<string, string>> = {
    parallel: 'Parallell',
    perpendicular: 'Vinkelrät',
    angle_rel: 'Relativ',
    angle_abs: 'Stödvinkel',
    align_vertex: 'Utlinjerad',
    vertex: 'Hörnpunkt',
  };
  return map[kind] ?? '';
}

function fmtSvAngle(angleDeg: number): string {
  const rounded = Math.round(angleDeg * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 0.05) {
    return `${((Math.round(rounded) % 360) + 360) % 360}°`;
  }
  return `${fmtSvNum(rounded, 1)}°`;
}

export function computeSmartGuideSnap(opts: SmartGuideOptions): SmartGuideSnap {
  const [ax, ay] = opts.anchorXy;
  const [cx, cy] = opts.cursorXy;
  const dx = cx - ax;
  const dy = cy - ay;
  const rawDist = Math.hypot(dx, dy);
  const cursorAngle =
    rawDist > 1e-12 ? ((Math.atan2(dy, dx) * 180) / Math.PI + 360.0) % 360.0 : 0.0;

  const angleTolDeg = opts.angleToleranceDeg ?? 5.0;
  const alignTolM = opts.alignToleranceM ?? 0.8;
  const vertexTolM = opts.vertexToleranceM ?? 0.8;
  const refSegs = opts.referenceSegments ?? [];
  const refVerts = opts.referenceVertices ?? [];
  const lockedLen = opts.lockedLengthM ?? null;

  if (lockedLen === null) {
    let bestV: Coord2D | null = null;
    let bestDist = Infinity;
    for (const [fx, fy] of refVerts) {
      if (Math.hypot(fx - ax, fy - ay) <= 1e-6) continue;
      const d = Math.hypot(cx - fx, cy - fy);
      if (d <= vertexTolM && d < bestDist) {
        bestDist = d;
        bestV = [fx, fy];
      }
    }
    if (bestV) {
      const vlen = Math.hypot(bestV[0] - ax, bestV[1] - ay);
      const vang =
        vlen > 1e-12
          ? ((Math.atan2(bestV[1] - ay, bestV[0] - ax) * 180) / Math.PI + 360.0) % 360.0
          : 0.0;
      return {
        snappedXy: bestV,
        kind: 'vertex',
        label: `Hörnpunkt · ${fmtSvNum(vlen)} m`,
        angleDeg: vang,
        lengthM: vlen,
        guideLines: [],
        refSegment: null,
        alignLines: [],
      };
    }
  }

  let dirKind: string | null = null;
  let dirAngle: number | null = null;
  let refSeg: readonly [Coord2D, Coord2D] | null = null;

  if (opts.forceOrtho45) {
    let bestAng = 0.0;
    let bestErr = Infinity;
    for (let k = 0; k < 8; k++) {
      const cand = k * 45.0;
      const err = angleDiffDeg(cursorAngle, cand);
      if (err < bestErr) {
        bestErr = err;
        bestAng = cand;
      }
    }
    dirKind = 'angle_abs';
    dirAngle = bestAng % 360.0;
  } else if (rawDist > 1e-9) {
    let bestScore = Infinity;
    const tol = Math.max(0.0, angleTolDeg);
    for (const [p0, p1] of refSegs) {
      const sdx = p1[0] - p0[0];
      const sdy = p1[1] - p0[1];
      if (Math.hypot(sdx, sdy) <= 1e-6) continue;
      const segAng = ((Math.atan2(sdy, sdx) * 180) / Math.PI + 360.0) % 360.0;
      const proj = pointToSegmentDist(cx, cy, p0[0], p0[1], p1[0], p1[1]);
      const proxPenalty = Math.min(proj.dist / 500.0, 0.25);
      for (const [delta, ck] of [
        [0.0, 'parallel'],
        [180.0, 'parallel'],
        [90.0, 'perpendicular'],
        [270.0, 'perpendicular'],
      ] as const) {
        const cand = (segAng + delta) % 360.0;
        const err = angleDiffDeg(cursorAngle, cand);
        if (err <= tol) {
          const score = err / Math.max(tol, 1e-6) + proxPenalty;
          if (score < bestScore) {
            bestScore = score;
            dirKind = ck;
            dirAngle = cand;
            refSeg = [p0, p1];
          }
        }
      }
    }

    if (dirKind === null && opts.prevXy) {
      const pdx = ax - opts.prevXy[0];
      const pdy = ay - opts.prevXy[1];
      if (Math.hypot(pdx, pdy) > 1e-6) {
        const prevAng = ((Math.atan2(pdy, pdx) * 180) / Math.PI + 360.0) % 360.0;
        let bestRelErr = Infinity;
        for (const delta of [0, 45, 90, -90, -45, 180]) {
          const cand = (((prevAng + delta) % 360.0) + 360.0) % 360.0;
          const err = angleDiffDeg(cursorAngle, cand);
          if (err <= tol && err < bestRelErr) {
            bestRelErr = err;
            dirKind = 'angle_rel';
            dirAngle = cand;
          }
        }
      }
    }

    if (dirKind === null) {
      let bestAbsErr = Infinity;
      for (let k = 0; k < 8; k++) {
        const cand = k * 45.0;
        const err = angleDiffDeg(cursorAngle, cand);
        if (err <= tol && err < bestAbsErr) {
          bestAbsErr = err;
          dirKind = 'angle_abs';
          dirAngle = cand % 360.0;
        }
      }
    }
  }

  if (lockedLen !== null && lockedLen > 0.0) {
    const effAngle = dirAngle ?? cursorAngle;
    const effKind = dirKind ?? 'free';
    const rad = (effAngle * Math.PI) / 180.0;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const sx = ax + ux * lockedLen;
    const sy = ay + uy * lockedLen;
    const lengthM = Math.hypot(sx - ax, sy - ay);
    const guideLen = Math.max(lengthM * 1.3, 50.0);
    const guides: Array<readonly [Coord2D, Coord2D]> =
      dirKind !== null ? [[[ax, ay], [ax + ux * guideLen, ay + uy * guideLen]]] : [];
    const tag = kindLabelSv(effKind);
    return {
      snappedXy: [sx, sy],
      kind: effKind,
      label: `${fmtSvAngle(effAngle)} · ${fmtSvNum(lengthM)} m${tag ? ` · ${tag}` : ' · Låst längd'}`,
      angleDeg: effAngle,
      lengthM,
      guideLines: guides,
      refSegment: refSeg,
      alignLines: [],
    };
  }

  const ux = dirAngle !== null ? Math.cos((dirAngle * Math.PI) / 180.0) : 0.0;
  const uy = dirAngle !== null ? Math.sin((dirAngle * Math.PI) / 180.0) : 0.0;

  let bestAlignDist = Infinity;
  let bestAlignPt: Coord2D | null = null;
  let bestAlignRef: Coord2D | null = null;

  if (dirAngle !== null) {
    for (const [fx, fy] of refVerts) {
      if (Math.hypot(fx - ax, fy - ay) <= 1e-6) continue;
      const cands: Coord2D[] = [];
      const tPerp = (fx - ax) * ux + (fy - ay) * uy;
      if (tPerp > 1e-6) cands.push([ax + tPerp * ux, ay + tPerp * uy]);
      if (Math.abs(uy) > 1e-6) {
        const th = (fy - ay) / uy;
        if (th > 1e-6) cands.push([ax + th * ux, fy]);
      }
      if (Math.abs(ux) > 1e-6) {
        const tv = (fx - ax) / ux;
        if (tv > 1e-6) cands.push([fx, ay + tv * uy]);
      }
      for (const [ix, iy] of cands) {
        const d = Math.hypot(cx - ix, cy - iy);
        if (d <= alignTolM && d < bestAlignDist) {
          bestAlignDist = d;
          bestAlignPt = [ix, iy];
          bestAlignRef = [fx, fy];
        }
      }
    }
  } else {
    for (const [fx, fy] of refVerts) {
      if (Math.hypot(fx - ax, fy - ay) <= 1e-6) continue;
      const dxA = Math.abs(cx - fx);
      if (dxA <= alignTolM && dxA < bestAlignDist) {
        bestAlignDist = dxA;
        bestAlignPt = [fx, cy];
        bestAlignRef = [fx, fy];
      }
      const dyA = Math.abs(cy - fy);
      if (dyA <= alignTolM && dyA < bestAlignDist) {
        bestAlignDist = dyA;
        bestAlignPt = [cx, fy];
        bestAlignRef = [fx, fy];
      }
    }
  }

  if (bestAlignPt && bestAlignRef) {
    const [sx, sy] = bestAlignPt;
    const lengthM = Math.hypot(sx - ax, sy - ay);
    const ang =
      dirAngle ??
      (lengthM > 1e-12
        ? ((Math.atan2(sy - ay, sx - ax) * 180) / Math.PI + 360.0) % 360.0
        : 0.0);
    const guides: Array<readonly [Coord2D, Coord2D]> = [];
    if (dirAngle !== null) {
      const guideLen = Math.max(lengthM * 1.4, rawDist * 1.4, 50.0);
      guides.push([[ax, ay], [ax + ux * guideLen, ay + uy * guideLen]]);
    }
    return {
      snappedXy: [sx, sy],
      kind: 'align_vertex',
      label: `${fmtSvAngle(ang)} · ${fmtSvNum(lengthM)} m · Utlinjerad`,
      angleDeg: ang,
      lengthM,
      guideLines: guides,
      refSegment: refSeg,
      alignLines: [[bestAlignRef, [sx, sy]]],
    };
  }

  if (dirKind !== null && dirAngle !== null) {
    const tProj = Math.max(0.0, dx * ux + dy * uy);
    const sx = ax + tProj * ux;
    const sy = ay + tProj * uy;
    const lengthM = Math.hypot(sx - ax, sy - ay);
    const guideLen = Math.max(lengthM * 1.5, rawDist * 1.5, 50.0);
    const tag = kindLabelSv(dirKind);
    return {
      snappedXy: [sx, sy],
      kind: dirKind,
      label: `${fmtSvAngle(dirAngle)} · ${fmtSvNum(lengthM)} m${tag ? ` · ${tag}` : ''}`,
      angleDeg: dirAngle,
      lengthM,
      guideLines: [[[ax, ay], [ax + ux * guideLen, ay + uy * guideLen]]],
      refSegment: refSeg,
      alignLines: [],
    };
  }

  return {
    snappedXy: [cx, cy],
    kind: 'free',
    label: `${fmtSvAngle(cursorAngle)} · ${fmtSvNum(rawDist)} m`,
    angleDeg: cursorAngle,
    lengthM: rawDist,
    guideLines: [],
    refSegment: null,
    alignLines: [],
  };
}
