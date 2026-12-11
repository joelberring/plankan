import type {
  DwgArcEdge,
  DwgBoundaryPath,
  DwgBoundaryPathEdge,
  DwgEdgeBoundaryPath,
  DwgEllipseEdge,
  DwgHatchEntity,
  DwgLineEdge,
  DwgPolylineBoundaryPath,
  DwgSplineEdge,
} from '@mlightcad/libredwg-web';
import type { Coord2D } from '../../engine/types';
import { arcSteps, bulgedPoints, evaluateBSpline } from '../dxf';
import {
  ellipsePointsRad,
  isFinitePoint2D,
  openRing,
  sweepRadOf,
  TWO_PI,
} from './types';

// ---------------------------------------------------------------------------
// HATCH Boundary Extraction & Ring Nesting
// ---------------------------------------------------------------------------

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

function isPolylineBoundaryPath(path: DwgBoundaryPath): path is DwgPolylineBoundaryPath {
  return 'vertices' in path;
}

export function extractHatchAreas(ent: DwgHatchEntity, sagitta: number): Coord2D[][][] {
  const paths = ent.boundaryPaths ?? [];
  const rings: Coord2D[][] = [];

  for (const bPath of paths) {
    let ring: Coord2D[] = [];
    if (isPolylineBoundaryPath(bPath)) {
      const verts: { at: Coord2D; bulge: number }[] = [];
      for (const v of bPath.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        verts.push({
          at: [v.x, v.y],
          bulge: bPath.hasBulge && Number.isFinite(v.bulge) ? v.bulge : 0,
        });
      }
      if (verts.length >= 2) {
        ring = bulgedPoints(verts, true, sagitta);
      }
    } else {
      const edgePath = bPath as DwgEdgeBoundaryPath<DwgBoundaryPathEdge>;
      const pts: Coord2D[] = [];
      const addPart = (part: readonly Coord2D[]): void => {
        for (const pt of part) {
          const last = pts[pts.length - 1];
          if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 1e-9) {
            pts.push(pt);
          }
        }
      };

      for (const edge of edgePath.edges ?? []) {
        if (edge.type === 1) {
          const le = edge as DwgLineEdge;
          if (isFinitePoint2D(le.start) && isFinitePoint2D(le.end)) {
            addPart([
              [le.start.x, le.start.y],
              [le.end.x, le.end.y],
            ]);
          }
        } else if (edge.type === 2) {
          const ae = edge as DwgArcEdge;
          if (isFinitePoint2D(ae.center) && Number.isFinite(ae.radius) && ae.radius > 0) {
            const ccw = ae.isCCW === undefined ? true : Boolean(ae.isCCW);
            const start = Number.isFinite(ae.startAngle) ? ae.startAngle : 0;
            const end = Number.isFinite(ae.endAngle) ? ae.endAngle : TWO_PI;
            const sweep = sweepRadOf(start, end) || TWO_PI;
            const from = ccw ? start : -start;
            const dir = ccw ? 1 : -1;
            const steps = arcSteps(sweep, ae.radius, sagitta);
            const part: Coord2D[] = [];
            for (let s = 0; s <= steps; s += 1) {
              const ang = from + (dir * sweep * s) / steps;
              part.push([
                ae.center.x + ae.radius * Math.cos(ang),
                ae.center.y + ae.radius * Math.sin(ang),
              ]);
            }
            addPart(part);
          }
        } else if (edge.type === 3) {
          const ee = edge as DwgEllipseEdge;
          if (isFinitePoint2D(ee.center) && isFinitePoint2D(ee.end)) {
            const ccw = ee.isCCW === undefined ? true : Boolean(ee.isCCW);
            const start = Number.isFinite(ee.startAngle) ? ee.startAngle : 0;
            const end = Number.isFinite(ee.endAngle) ? ee.endAngle : TWO_PI;
            const ratio = Number.isFinite(ee.lengthOfMinorAxis) ? ee.lengthOfMinorAxis : 1;
            addPart(
              ellipsePointsRad(
                ee.center.x,
                ee.center.y,
                ee.end.x,
                ee.end.y,
                ratio,
                start,
                end,
                ccw,
                sagitta,
              ),
            );
          }
        } else if (edge.type === 4) {
          const se = edge as DwgSplineEdge;
          const fitPts = (se.fitDatum ?? [])
            .filter(isFinitePoint2D)
            .map((p): Coord2D => [p.x, p.y]);
          if (fitPts.length >= 2) {
            addPart(fitPts);
          } else {
            const ctrlPts: Coord2D[] = [];
            const weights: number[] = [];
            for (const cp of se.controlPoints ?? []) {
              if (!isFinitePoint2D(cp)) continue;
              ctrlPts.push([cp.x, cp.y]);
              weights.push(
                cp.weight !== undefined && Number.isFinite(cp.weight) && cp.weight > 0
                  ? cp.weight
                  : 1,
              );
            }
            const knots = (se.knots ?? []).filter(Number.isFinite);
            const hasWeights = weights.some((w) => w !== 1);
            addPart(
              evaluateBSpline(
                ctrlPts,
                se.degree || 3,
                knots,
                hasWeights ? weights : undefined,
                sagitta,
              ),
            );
          }
        }
      }
      ring = pts;
    }

    const open = openRing(ring);
    if (open.length >= 3) {
      rings.push(open);
    }
  }

  return nestHatchRings(rings);
}
