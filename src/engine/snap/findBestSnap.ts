import { formatera } from '../tal';
import { dist2D, pointToSegmentDist } from '../topology';
import type { Coord2D } from '../types';
import {
  ALL_SNAP_MODES,
  type IndexedSegment,
  SNAP_MODE_LABELS_SV,
  type SnapHit,
  type SnapIndex,
  type SnapMode,
  type SnapQueryOptions,
} from './types';

function intersectSegments2D(
  a0: Coord2D,
  a1: Coord2D,
  b0: Coord2D,
  b1: Coord2D,
): { readonly at: Coord2D; readonly ta: number; readonly tb: number } | null {
  const rx = a1[0] - a0[0];
  const ry = a1[1] - a0[1];
  const sx = b1[0] - b0[0];
  const sy = b1[1] - b0[1];
  const cross = rx * sy - ry * sx;
  if (Math.abs(cross) <= 1e-12) return null;
  const qx = b0[0] - a0[0];
  const qy = b0[1] - a0[1];
  const ta = (qx * sy - qy * sx) / cross;
  const tb = (qx * ry - qy * rx) / cross;
  if (ta < -1e-9 || ta > 1 + 1e-9 || tb < -1e-9 || tb > 1 + 1e-9) return null;
  return {
    at: [a0[0] + ta * rx, a0[1] + ta * ry],
    ta: Math.max(0, Math.min(1, ta)),
    tb: Math.max(0, Math.min(1, tb)),
  };
}

function intersectLinesInfinite2D(
  a0: Coord2D,
  a1: Coord2D,
  b0: Coord2D,
  b1: Coord2D,
): { readonly at: Coord2D; readonly ta: number; readonly tb: number } | null {
  const rx = a1[0] - a0[0];
  const ry = a1[1] - a0[1];
  const sx = b1[0] - b0[0];
  const sy = b1[1] - b0[1];
  const cross = rx * sy - ry * sx;
  if (Math.abs(cross) <= 1e-10) return null;
  const qx = b0[0] - a0[0];
  const qy = b0[1] - a0[1];
  const ta = (qx * sy - qy * sx) / cross;
  const tb = (qx * ry - qy * rx) / cross;
  return {
    at: [a0[0] + ta * rx, a0[1] + ta * ry],
    ta,
    tb,
  };
}

function closerSegmentEnd(s: IndexedSegment, pt: Coord2D): Coord2D {
  const da = dist2D(pt[0], pt[1], s.ax, s.ay);
  const db = dist2D(pt[0], pt[1], s.bx, s.by);
  return da <= db ? [s.ax, s.ay] : [s.bx, s.by];
}

export function findBestSnap(index: SnapIndex, opts: SnapQueryOptions): SnapHit | null {
  const { cursor, pickToleranceM } = opts;
  if (!(pickToleranceM > 0)) return null;

  const modes = opts.enabledModes
    ? opts.enabledModes instanceof Set
      ? opts.enabledModes
      : new Set(opts.enabledModes)
    : new Set<SnapMode>(ALL_SNAP_MODES);

  const [cx, cy] = cursor;
  const searchBox = {
    minX: cx - pickToleranceM,
    minY: cy - pickToleranceM,
    maxX: cx + pickToleranceM,
    maxY: cy + pickToleranceM,
  };

  const candVerts = index.vertexTree.search(searchBox);
  const candSegs = index.segmentTree.search(searchBox).filter(
    (s) => !s.edgeId || !opts.excludeEdgeIds?.has(s.edgeId),
  );

  // Also include draft vertices/segments (excluding the anchor itself when drawing)
  const draftPts = opts.draftPoints ?? [];

  // 1. Endpoint & Vertex (exact float64 coordinates)
  let bestEndpoint: SnapHit | null = null;
  let bestVertex: SnapHit | null = null;

  for (const v of candVerts) {
    if (v.nodeId && opts.excludeNodeIds?.has(v.nodeId)) continue;
    if (v.edgeId && opts.excludeEdgeIds?.has(v.edgeId)) continue;
    const d = dist2D(cx, cy, v.x, v.y);
    if (d > pickToleranceM) continue;
    if (modes.has('endpoint') && v.isEndpoint) {
      if (!bestEndpoint || d < bestEndpoint.distanceM) {
        bestEndpoint = {
          mode: 'endpoint',
          at: [v.x, v.y],
          distanceM: d,
          labelSv: SNAP_MODE_LABELS_SV.endpoint,
          target: {
            source: v.source,
            nodeId: v.nodeId,
            edgeId: v.edgeId,
            sourcePolyline: v.sourcePolyline,
            sourceClosed: v.sourceClosed,
          },
        };
      }
    }
    if (modes.has('vertex')) {
      if (!bestVertex || d < bestVertex.distanceM) {
        bestVertex = {
          mode: 'vertex',
          at: [v.x, v.y],
          distanceM: d,
          labelSv: SNAP_MODE_LABELS_SV.vertex,
          target: {
            source: v.source,
            nodeId: v.nodeId,
            edgeId: v.edgeId,
            sourcePolyline: v.sourcePolyline,
            sourceClosed: v.sourceClosed,
          },
        };
      }
    }
  }

  for (let i = 0; i < draftPts.length - 1; i++) {
    const dp = draftPts[i];
    const d = dist2D(cx, cy, dp[0], dp[1]);
    if (d <= pickToleranceM && modes.has('vertex')) {
      if (!bestVertex || d < bestVertex.distanceM) {
        bestVertex = {
          mode: 'vertex',
          at: [dp[0], dp[1]],
          distanceM: d,
          labelSv: SNAP_MODE_LABELS_SV.vertex,
          target: { source: 'draft' },
        };
      }
    }
  }

  if (bestEndpoint && bestVertex) {
    return bestEndpoint.distanceM <= bestVertex.distanceM + 1e-4 ? bestEndpoint : bestVertex;
  }
  if (bestEndpoint) return bestEndpoint;
  if (bestVertex) return bestVertex;

  // 2. Intersection
  if (modes.has('intersection') && candSegs.length >= 2) {
    let bestInter: SnapHit | null = null;
    const interSegs =
      candSegs.length > 48
        ? [...candSegs]
            .sort(
              (a, b) =>
                pointToSegmentDist(cx, cy, a.ax, a.ay, a.bx, a.by).dist -
                pointToSegmentDist(cx, cy, b.ax, b.ay, b.bx, b.by).dist,
            )
            .slice(0, 48)
        : candSegs;
    for (let i = 0; i < interSegs.length; i++) {
      for (let j = i + 1; j < interSegs.length; j++) {
        const s1 = interSegs[i];
        const s2 = interSegs[j];
        if (s1.edgeId && s1.edgeId === s2.edgeId && Math.abs(s1.segmentIndex - s2.segmentIndex) <= 1) {
          continue;
        }
        const inter = intersectSegments2D(
          [s1.ax, s1.ay],
          [s1.bx, s1.by],
          [s2.ax, s2.ay],
          [s2.bx, s2.by],
        );
        if (!inter) continue;
        const d = dist2D(cx, cy, inter.at[0], inter.at[1]);
        if (d <= pickToleranceM && (!bestInter || d < bestInter.distanceM)) {
          bestInter = {
            mode: 'intersection',
            at: inter.at,
            distanceM: d,
            labelSv: SNAP_MODE_LABELS_SV.intersection,
            target: {
              source: s1.source,
              edgeId: s1.edgeId,
              segmentIndex: s1.segmentIndex,
              t: inter.ta,
              from: [s1.ax, s1.ay],
              to: [s1.bx, s1.by],
            },
            secondaryTarget: {
              source: s2.source,
              edgeId: s2.edgeId,
              segmentIndex: s2.segmentIndex,
              t: inter.tb,
              from: [s2.ax, s2.ay],
              to: [s2.bx, s2.by],
            },
          };
        }
      }
    }
    if (bestInter) return bestInter;
  }

  // 3. Midpoint
  if (modes.has('midpoint')) {
    let bestMid: SnapHit | null = null;
    for (const s of candSegs) {
      const mx = 0.5 * (s.ax + s.bx);
      const my = 0.5 * (s.ay + s.by);
      const d = dist2D(cx, cy, mx, my);
      if (d <= pickToleranceM && (!bestMid || d < bestMid.distanceM)) {
        bestMid = {
          mode: 'midpoint',
          at: [mx, my],
          distanceM: d,
          labelSv: SNAP_MODE_LABELS_SV.midpoint,
          target: {
            source: s.source,
            edgeId: s.edgeId,
            segmentIndex: s.segmentIndex,
            t: 0.5,
            from: [s.ax, s.ay],
            to: [s.bx, s.by],
            sourcePolyline: s.sourcePolyline,
            sourceClosed: s.sourceClosed,
          },
        };
      }
    }
    if (bestMid) return bestMid;
  }

  // 3b. Quadrant (0°/90°/180°/270° on circles and arcs)
  if (modes.has('quadrant')) {
    const candQuads = index.quadrantTree.search(searchBox);
    let bestQuad: SnapHit | null = null;
    for (const q of candQuads) {
      if (q.edgeId && opts.excludeEdgeIds?.has(q.edgeId)) continue;
      const d = dist2D(cx, cy, q.x, q.y);
      if (d <= pickToleranceM && (!bestQuad || d < bestQuad.distanceM)) {
        bestQuad = {
          mode: 'quadrant',
          at: [q.x, q.y],
          distanceM: d,
          labelSv: `${SNAP_MODE_LABELS_SV.quadrant} (${q.angleDeg}°)`,
          target: {
            source: q.source,
            edgeId: q.edgeId,
            faceId: q.faceId,
          },
          guideLine: [[q.centerX, q.centerY], [q.x, q.y]],
        };
      }
    }
    if (bestQuad) return bestQuad;
  }

  // 3c. Center (circles, arcs, and closed faces/polygons)
  if (modes.has('center')) {
    const candCenters = index.centerTree.search(searchBox);
    let bestCenter: SnapHit | null = null;
    for (const c of candCenters) {
      if (c.edgeId && opts.excludeEdgeIds?.has(c.edgeId)) continue;
      const d = dist2D(cx, cy, c.x, c.y);
      if (d <= pickToleranceM && (!bestCenter || d < bestCenter.distanceM)) {
        bestCenter = {
          mode: 'center',
          at: [c.x, c.y],
          distanceM: d,
          labelSv: SNAP_MODE_LABELS_SV.center,
          target: {
            source: c.source,
            edgeId: c.edgeId,
            faceId: c.faceId,
          },
        };
      }
    }
    if (bestCenter) return bestCenter;
  }

  // 4. Perpendicular foot from anchor onto segment
  if (modes.has('perpendicular') && opts.anchor) {
    const [ax0, ay0] = opts.anchor;
    let bestPerp: SnapHit | null = null;
    for (const s of candSegs) {
      const dx = s.bx - s.ax;
      const dy = s.by - s.ay;
      const lenSq = dx * dx + dy * dy;
      if (lenSq <= 1e-18) continue;
      const t = ((ax0 - s.ax) * dx + (ay0 - s.ay) * dy) / lenSq;
      if (t < 0 || t > 1) continue;
      const px = s.ax + t * dx;
      const py = s.ay + t * dy;
      if (dist2D(px, py, ax0, ay0) <= 1e-6) continue;
      const d = dist2D(cx, cy, px, py);
      if (d <= pickToleranceM && (!bestPerp || d < bestPerp.distanceM)) {
        bestPerp = {
          mode: 'perpendicular',
          at: [px, py],
          distanceM: d,
          labelSv: SNAP_MODE_LABELS_SV.perpendicular,
          target: {
            source: s.source,
            edgeId: s.edgeId,
            segmentIndex: s.segmentIndex,
            t,
            from: [s.ax, s.ay],
            to: [s.bx, s.by],
          },
          guideLine: [opts.anchor, [px, py]],
        };
      }
    }
    if (bestPerp) return bestPerp;
  }

  // 4b. Nearest point on segment (prioritized over virtual apparent intersections at high zoom)
  if (modes.has('nearest')) {
    let bestNear: SnapHit | null = null;
    for (const s of candSegs) {
      const proj = pointToSegmentDist(cx, cy, s.ax, s.ay, s.bx, s.by);
      if (proj.dist <= pickToleranceM && (!bestNear || proj.dist < bestNear.distanceM)) {
        bestNear = {
          mode: 'nearest',
          at: [proj.x, proj.y],
          distanceM: proj.dist,
          labelSv: SNAP_MODE_LABELS_SV.nearest,
          target: {
            source: s.source,
            edgeId: s.edgeId,
            segmentIndex: s.segmentIndex,
            t: proj.t,
            from: [s.ax, s.ay],
            to: [s.bx, s.by],
            sourcePolyline: s.sourcePolyline,
            sourceClosed: s.sourceClosed,
          },
        };
      }
    }
    if (bestNear) return bestNear;
  }

  // 5. Apparent intersection (APPINT: intersection of two segment extensions)
  if (modes.has('apparent_intersection')) {
    const appRadius = Math.min(25, Math.max(pickToleranceM * 25, 2));
    const appSegs = index.segmentTree
      .search({
        minX: cx - appRadius,
        minY: cy - appRadius,
        maxX: cx + appRadius,
        maxY: cy + appRadius,
      })
      .filter((s) => !s.edgeId || !opts.excludeEdgeIds?.has(s.edgeId));

    if (appSegs.length >= 2) {
      const sortedSegs =
        appSegs.length > 48
          ? [...appSegs]
              .sort(
                (a, b) =>
                  pointToSegmentDist(cx, cy, a.ax, a.ay, a.bx, a.by).dist -
                  pointToSegmentDist(cx, cy, b.ax, b.ay, b.bx, b.by).dist,
              )
              .slice(0, 48)
          : appSegs;

      const maxRayDist = Math.min(200, Math.max(pickToleranceM * 40, 25));
      let bestApp: SnapHit | null = null;
      for (let i = 0; i < sortedSegs.length; i++) {
        for (let j = i + 1; j < sortedSegs.length; j++) {
          const s1 = sortedSegs[i];
          const s2 = sortedSegs[j];
          if (
            s1.edgeId &&
            s1.edgeId === s2.edgeId &&
            Math.abs(s1.segmentIndex - s2.segmentIndex) <= 1
          ) {
            continue;
          }
          const inter = intersectLinesInfinite2D(
            [s1.ax, s1.ay],
            [s1.bx, s1.by],
            [s2.ax, s2.ay],
            [s2.bx, s2.by],
          );
          if (!inter) continue;
          const onBothSegments =
            inter.ta >= -1e-6 &&
            inter.ta <= 1 + 1e-6 &&
            inter.tb >= -1e-6 &&
            inter.tb <= 1 + 1e-6;
          if (onBothSegments && modes.has('intersection')) continue;

          const d = dist2D(cx, cy, inter.at[0], inter.at[1]);
          if (d > pickToleranceM) continue;

          const end1 = closerSegmentEnd(s1, inter.at);
          const end2 = closerSegmentEnd(s2, inter.at);
          if (
            dist2D(end1[0], end1[1], inter.at[0], inter.at[1]) > maxRayDist ||
            dist2D(end2[0], end2[1], inter.at[0], inter.at[1]) > maxRayDist
          ) {
            continue;
          }

          if (!bestApp || d < bestApp.distanceM) {
            bestApp = {
              mode: 'apparent_intersection',
              at: inter.at,
              distanceM: d,
              labelSv: SNAP_MODE_LABELS_SV.apparent_intersection,
              target: {
                source: s1.source,
                edgeId: s1.edgeId,
                segmentIndex: s1.segmentIndex,
                t: inter.ta,
                from: [s1.ax, s1.ay],
                to: [s1.bx, s1.by],
              },
              secondaryTarget: {
                source: s2.source,
                edgeId: s2.edgeId,
                segmentIndex: s2.segmentIndex,
                t: inter.tb,
                from: [s2.ax, s2.ay],
                to: [s2.bx, s2.by],
              },
              guideLine: [end1, inter.at],
              secondaryGuideLine: [end2, inter.at],
            };
          }
        }
      }
      if (bestApp) return bestApp;
    }
  }

  // 6. Extension along open endpoints near cursor
  if (modes.has('extension')) {
    const extBox = {
      minX: cx - pickToleranceM * 25,
      minY: cy - pickToleranceM * 25,
      maxX: cx + pickToleranceM * 25,
      maxY: cy + pickToleranceM * 25,
    };
    const extSegs = index.segmentTree
      .search(extBox)
      .filter((s) => !s.edgeId || !opts.excludeEdgeIds?.has(s.edgeId));
    let bestExt: SnapHit | null = null;
    for (const s of extSegs) {
      const candidates: Array<{ end: Coord2D; dirFrom: Coord2D }> = [];
      if (s.isStartOpenEnd) candidates.push({ end: [s.ax, s.ay], dirFrom: [s.bx, s.by] });
      if (s.isEndOpenEnd) candidates.push({ end: [s.bx, s.by], dirFrom: [s.ax, s.ay] });
      for (const cand of candidates) {
        const len = dist2D(cand.dirFrom[0], cand.dirFrom[1], cand.end[0], cand.end[1]);
        if (len <= 1e-9) continue;
        const ux = (cand.end[0] - cand.dirFrom[0]) / len;
        const uy = (cand.end[1] - cand.dirFrom[1]) / len;
        const tRay = (cx - cand.end[0]) * ux + (cy - cand.end[1]) * uy;
        if (tRay <= 1e-6) continue;
        const rx = cand.end[0] + tRay * ux;
        const ry = cand.end[1] + tRay * uy;
        const d = dist2D(cx, cy, rx, ry);
        if (d <= pickToleranceM && (!bestExt || d < bestExt.distanceM)) {
          bestExt = {
            mode: 'extension',
            at: [rx, ry],
            distanceM: d,
            labelSv: SNAP_MODE_LABELS_SV.extension,
            target: {
              source: s.source,
              edgeId: s.edgeId,
              segmentIndex: s.segmentIndex,
              from: [s.ax, s.ay],
              to: [s.bx, s.by],
            },
            guideLine: [cand.end, [rx, ry]],
          };
        }
      }
    }
    if (bestExt) return bestExt;
  }

  // 7. Parallel relative to nearby segments when drawing from an anchor
  if (modes.has('parallel') && opts.anchor) {
    const [ax0, ay0] = opts.anchor;
    const rayLen = dist2D(ax0, ay0, cx, cy);
    if (rayLen > 1e-6) {
      const curAng = Math.atan2(cy - ay0, cx - ax0);
      const tolRad = (5.0 * Math.PI) / 180.0;
      const nearby = index.segmentTree
        .search({
          minX: Math.min(ax0, cx) - 50,
          minY: Math.min(ay0, cy) - 50,
          maxX: Math.max(ax0, cx) + 50,
          maxY: Math.max(ay0, cy) + 50,
        })
        .filter((s) => !s.edgeId || !opts.excludeEdgeIds?.has(s.edgeId));
      let bestPar: SnapHit | null = null;
      let bestErr = tolRad;
      for (const s of nearby) {
        const sLen = dist2D(s.ax, s.ay, s.bx, s.by);
        if (sLen <= 1e-6) continue;
        const segAng = Math.atan2(s.by - s.ay, s.bx - s.ax);
        for (const candAng of [segAng, segAng + Math.PI]) {
          let diff = (curAng - candAng) % (Math.PI * 2);
          if (diff > Math.PI) diff -= Math.PI * 2;
          if (diff < -Math.PI) diff += Math.PI * 2;
          const err = Math.abs(diff);
          if (err <= bestErr) {
            const ux = Math.cos(candAng);
            const uy = Math.sin(candAng);
            const projLen = Math.max(0, (cx - ax0) * ux + (cy - ay0) * uy);
            const px = ax0 + projLen * ux;
            const py = ay0 + projLen * uy;
            const d = dist2D(cx, cy, px, py);
            if (d <= pickToleranceM * 1.5) {
              bestErr = err;
              bestPar = {
                mode: 'parallel',
                at: [px, py],
                distanceM: d,
                labelSv: SNAP_MODE_LABELS_SV.parallel,
                target: {
                  source: s.source,
                  edgeId: s.edgeId,
                  segmentIndex: s.segmentIndex,
                  from: [s.ax, s.ay],
                  to: [s.bx, s.by],
                },
                guideLine: [opts.anchor, [px, py]],
              };
            }
          }
        }
      }
      if (bestPar) return bestPar;
    }
  }

  // 8. Grid snap (bounded relative to grid step so coarse zoom / fine steps don't swallow free points)
  if (modes.has('grid')) {
    const step = opts.gridStepM ?? 1.0;
    if (step > 0) {
      const inv = step < 1 ? Math.round(1 / step) : 0;
      const cleanInv = inv > 0 && Math.abs(step * inv - 1) < 1e-9;
      const gx = cleanInv ? Math.round(cx * inv) / inv : Math.round(cx / step) * step;
      const gy = cleanInv ? Math.round(cy * inv) / inv : Math.round(cy / step) * step;
      const d = dist2D(cx, cy, gx, gy);
      const gridTolM = Math.min(pickToleranceM, step * 0.35);
      if (d <= gridTolM) {
        return {
          mode: 'grid',
          at: [gx, gy],
          distanceM: d,
          labelSv: `${SNAP_MODE_LABELS_SV.grid} (${formatera(step, step < 1 ? 1 : 0)} m)`,
          target: { source: 'grid' },
        };
      }
    }
  }

  return null;
}
