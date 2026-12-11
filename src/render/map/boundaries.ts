import RBush from 'rbush';
import { SBK_DASH_MM, type EngineFeature, type PlanLayersMap } from '../../engine';
import type { MapPainter } from '../mapPainter';
import { tracePolyline, walkPolylineMarkers, type PaperPoint } from '../symbols';
import { bboxesOverlap, computeGeometryWorldBBox, toPaperPolygons } from './geometry';
import type {
  CanonicalBoundaryTier,
  MapViewport,
  ResolvedBoundaryPolyline,
  ResolvedPlanBoundaries,
  WorldBBox,
} from './types';

export const BOUNDARY_PRIORITY_ORDER: readonly CanonicalBoundaryTier[] = [
  'planomradesgrans',
  'anvandningsgrans',
  'egenskapsgrans',
  'sekundar_egenskapsgrans',
];

interface IndexedBoundarySegment {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly ux: number;
  readonly uy: number;
  readonly len: number;
}

interface BoundaryChainVertex {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

function canonicalizePaperSegment(
  p0: PaperPoint,
  p1: PaperPoint,
  minSegMm: number,
): IndexedBoundarySegment | null {
  if (
    !Number.isFinite(p0[0]) ||
    !Number.isFinite(p0[1]) ||
    !Number.isFinite(p1[0]) ||
    !Number.isFinite(p1[1])
  ) {
    return null;
  }
  const dx0 = p1[0] - p0[0];
  const dy0 = p1[1] - p0[1];
  const len = Math.hypot(dx0, dy0);
  if (!Number.isFinite(len) || len <= minSegMm) return null;

  let ux = dx0 / len;
  let uy = dy0 / len;
  let ax = p0[0];
  let ay = p0[1];
  let bx = p1[0];
  let by = p1[1];
  // Canonical orientation into [0, pi) so shared opposite-winding edges align identically.
  if (ux < -1e-4 || (Math.abs(ux) <= 1e-4 && uy < 0)) {
    ax = p1[0];
    ay = p1[1];
    bx = p0[0];
    by = p0[1];
    ux = -ux;
    uy = -uy;
  }
  return {
    minX: Math.min(ax, bx),
    minY: Math.min(ay, by),
    maxX: Math.max(ax, bx),
    maxY: Math.max(ay, by),
    ax,
    ay,
    bx,
    by,
    ux,
    uy,
    len,
  };
}

function subtractCoveredIntervals(
  seg: IndexedBoundarySegment,
  tree: RBush<IndexedBoundarySegment>,
  tolMm: number,
  minSegMm: number,
  minPieceMm: number,
): IndexedBoundarySegment[] {
  const hits = tree.search({
    minX: seg.minX - tolMm,
    minY: seg.minY - tolMm,
    maxX: seg.maxX + tolMm,
    maxY: seg.maxY + tolMm,
  });

  const covered: Array<[number, number]> = [];
  for (const s of hits) {
    const dot = seg.ux * s.ux + seg.uy * s.uy;
    if (Math.abs(dot) < 0.9998) continue;

    const tA = (s.ax - seg.ax) * seg.ux + (s.ay - seg.ay) * seg.uy;
    const tB = (s.bx - seg.ax) * seg.ux + (s.by - seg.ay) * seg.uy;
    const tMin = Math.min(tA, tB);
    const tMax = Math.max(tA, tB);
    let ov0 = Math.max(0, tMin);
    let ov1 = Math.min(seg.len, tMax);
    if (ov1 - ov0 <= minSegMm) continue;

    const px0 = seg.ax + ov0 * seg.ux;
    const py0 = seg.ay + ov0 * seg.uy;
    const px1 = seg.ax + ov1 * seg.ux;
    const py1 = seg.ay + ov1 * seg.uy;
    const d0 = Math.abs((px0 - s.ax) * -s.uy + (py0 - s.ay) * s.ux);
    const d1 = Math.abs((px1 - s.ax) * -s.uy + (py1 - s.ay) * s.ux);
    if (d0 > tolMm || d1 > tolMm) continue;

    if (ov0 <= tolMm) ov0 = 0;
    if (seg.len - ov1 <= tolMm) ov1 = seg.len;
    if (ov1 > ov0) covered.push([ov0, ov1]);
  }

  if (covered.length === 0) return [seg];

  covered.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const iv of covered) {
    const last = merged[merged.length - 1];
    if (!last || iv[0] > last[1] + tolMm) {
      merged.push([iv[0], iv[1]]);
    } else {
      last[1] = Math.max(last[1], iv[1]);
    }
  }

  const out: IndexedBoundarySegment[] = [];
  let cursor = 0;
  for (const [c0, c1] of merged) {
    if (c0 - cursor > minPieceMm) {
      const piece = canonicalizePaperSegment(
        [seg.ax + cursor * seg.ux, seg.ay + cursor * seg.uy],
        [seg.ax + c0 * seg.ux, seg.ay + c0 * seg.uy],
        minSegMm,
      );
      if (piece) out.push(piece);
    }
    if (c1 > cursor) cursor = c1;
  }
  if (seg.len - cursor > minPieceMm) {
    const piece = canonicalizePaperSegment(
      [seg.ax + cursor * seg.ux, seg.ay + cursor * seg.uy],
      [seg.bx, seg.by],
      minSegMm,
    );
    if (piece) out.push(piece);
  }
  return out;
}

function chainBoundarySegments(
  tier: CanonicalBoundaryTier,
  segs: readonly IndexedBoundarySegment[],
  tolMm: number,
): ResolvedBoundaryPolyline[] {
  if (segs.length === 0) return [];

  const vTree = new RBush<BoundaryChainVertex>();
  const vertices: BoundaryChainVertex[] = [];
  const getVertexId = (x: number, y: number): number => {
    const hits = vTree.search({
      minX: x - tolMm,
      minY: y - tolMm,
      maxX: x + tolMm,
      maxY: y + tolMm,
    });
    let bestId = -1;
    let bestD2 = tolMm * tolMm;
    for (const h of hits) {
      const d2 = (h.x - x) * (h.x - x) + (h.y - y) * (h.y - y);
      if (d2 <= bestD2) {
        bestD2 = d2;
        bestId = h.id;
      }
    }
    if (bestId !== -1) return bestId;
    const v: BoundaryChainVertex = {
      minX: x,
      minY: y,
      maxX: x,
      maxY: y,
      id: vertices.length,
      x,
      y,
    };
    vertices.push(v);
    vTree.insert(v);
    return v.id;
  };

  const edges: Array<{ u: number; v: number; used: boolean }> = [];
  for (const s of segs) {
    const u = getVertexId(s.ax, s.ay);
    const v = getVertexId(s.bx, s.by);
    if (u === v) continue;
    edges.push({ u, v, used: false });
  }
  if (edges.length === 0) return [];

  const adj: number[][] = Array.from({ length: vertices.length }, () => []);
  for (let ei = 0; ei < edges.length; ei++) {
    adj[edges[ei].u].push(ei);
    adj[edges[ei].v].push(ei);
  }
  const origDeg = adj.map((list) => list.length);
  const unusedDeg = [...origDeg];

  const otherEnd = (ei: number, vid: number): number =>
    edges[ei].u === vid ? edges[ei].v : edges[ei].u;

  const edgeDir = (fromVid: number, ei: number): readonly [number, number] => {
    const toVid = otherEnd(ei, fromVid);
    const dx = vertices[toVid].x - vertices[fromVid].x;
    const dy = vertices[toVid].y - vertices[fromVid].y;
    const len = Math.hypot(dx, dy);
    return len > 1e-12 ? [dx / len, dy / len] : [1, 0];
  };

  const compareVerts = (a: number, b: number): number => {
    const dx = vertices[a].x - vertices[b].x;
    if (Math.abs(dx) > 1e-6) return dx;
    return vertices[a].y - vertices[b].y;
  };

  const sortedVids = Array.from({ length: vertices.length }, (_, i) => i).sort(compareVerts);
  for (let vid = 0; vid < adj.length; vid++) {
    adj[vid].sort((e1, e2) => compareVerts(otherEnd(e1, vid), otherEnd(e2, vid)));
  }

  const hasUnusedCollinearPartner = (vid: number, ei: number): boolean => {
    const d1 = edgeDir(vid, ei);
    for (const other of adj[vid]) {
      if (other === ei || edges[other].used) continue;
      const d2 = edgeDir(vid, other);
      if (d1[0] * d2[0] + d1[1] * d2[1] <= -0.985) return true;
    }
    return false;
  };

  const out: ResolvedBoundaryPolyline[] = [];
  const walkChain = (
    startVid: number,
    firstEdgeIdx: number,
    allowSingleNonCollinear: boolean,
  ): void => {
    edges[firstEdgeIdx].used = true;
    unusedDeg[edges[firstEdgeIdx].u] -= 1;
    unusedDeg[edges[firstEdgeIdx].v] -= 1;

    const pts: PaperPoint[] = [[vertices[startVid].x, vertices[startVid].y]];
    let prevDir = edgeDir(startVid, firstEdgeIdx);
    let curVid = otherEnd(firstEdgeIdx, startVid);
    pts.push([vertices[curVid].x, vertices[curVid].y]);

    while (true) {
      if (curVid === startVid) {
        out.push({ tier, points: pts, closed: true });
        return;
      }
      const candidates = adj[curVid].filter((ei) => !edges[ei].used);
      if (candidates.length === 0) break;

      let nextEdgeIdx = -1;
      if (candidates.length === 1 && (origDeg[curVid] === 2 || allowSingleNonCollinear)) {
        nextEdgeIdx = candidates[0];
      } else {
        let bestDot = -Infinity;
        for (const ei of candidates) {
          const d = edgeDir(curVid, ei);
          const dot = prevDir[0] * d[0] + prevDir[1] * d[1];
          if (dot > bestDot) {
            bestDot = dot;
            nextEdgeIdx = ei;
          }
        }
        if (bestDot < 0.985) {
          nextEdgeIdx = -1;
        }
      }

      if (nextEdgeIdx === -1) break;
      edges[nextEdgeIdx].used = true;
      unusedDeg[edges[nextEdgeIdx].u] -= 1;
      unusedDeg[edges[nextEdgeIdx].v] -= 1;
      prevDir = edgeDir(curVid, nextEdgeIdx);
      curVid = otherEnd(nextEdgeIdx, curVid);
      pts.push([vertices[curVid].x, vertices[curVid].y]);
    }

    out.push({ tier, points: pts, closed: false });
  };

  // Pass 1: open chains from degree-1 tips, preserving T/Y branch splits at junctions
  for (const vid of sortedVids) {
    while (unusedDeg[vid] === 1) {
      const ei = adj[vid].find((e) => !edges[e].used);
      if (ei === undefined) break;
      walkChain(vid, ei, false);
    }
  }

  // Pass 2: stems out of branching junctions (prefer non-collinear stems first)
  for (const vid of sortedVids) {
    while (unusedDeg[vid] >= 3) {
      const unused = adj[vid].filter((e) => !edges[e].used);
      if (unused.length === 0) break;
      const stem = unused.find((e) => !hasUnusedCollinearPartner(vid, e)) ?? unused[0];
      walkChain(vid, stem, false);
    }
  }

  // Pass 2b: any newly created degree-1 tips
  for (const vid of sortedVids) {
    while (unusedDeg[vid] === 1) {
      const ei = adj[vid].find((e) => !edges[e].used);
      if (ei === undefined) break;
      walkChain(vid, ei, true);
    }
  }

  // Pass 3: remaining closed loops (or leftover edges)
  for (const vid of sortedVids) {
    while (unusedDeg[vid] > 0) {
      const ei = adj[vid].find((e) => !edges[e].used);
      if (ei === undefined) break;
      walkChain(vid, ei, true);
    }
  }

  return out;
}

/**
 * Deduplicates shared polygon boundary segments and enforces strict SBK priority:
 * `planomradesgrans` > `anvandningsgrans` > `egenskapsgrans` > `sekundar_egenskapsgrans`.
 * Collinear subsegments covered by equal- or higher-priority boundaries are suppressed/split.
 */
export function resolveCanonicalBoundaryPolylines(
  planLayers: PlanLayersMap,
  vp: MapViewport,
  visExtent?: WorldBBox,
): ResolvedPlanBoundaries {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const tolMm = Math.min(0.08, Math.max(0.005, 0.0015 * mmPerM));
  const minSegMm = 0.005;
  const minPieceMm = Math.max(0.02, tolMm * 2);

  const tree = new RBush<IndexedBoundarySegment>();
  const collected: Record<CanonicalBoundaryTier, IndexedBoundarySegment[]> = {
    planomradesgrans: [],
    anvandningsgrans: [],
    egenskapsgrans: [],
    sekundar_egenskapsgrans: [],
  };

  const ingestLayerFeatures = (
    tier: CanonicalBoundaryTier,
    features: readonly EngineFeature[],
  ): void => {
    const dest = collected[tier];
    for (const feat of features) {
      if (!feat.geometry) continue;
      if (visExtent) {
        const wb = computeGeometryWorldBBox(feat.geometry);
        if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      }
      for (const poly of toPaperPolygons(feat.geometry, vp)) {
        for (const ring of poly) {
          if (ring.length < 2) continue;
          for (let i = 0; i < ring.length; i++) {
            const p0 = ring[i];
            const p1 = ring[(i + 1) % ring.length];
            const seg = canonicalizePaperSegment(p0, p1, minSegMm);
            if (!seg) continue;
            const pieces = subtractCoveredIntervals(seg, tree, tolMm, minSegMm, minPieceMm);
            for (const piece of pieces) {
              tree.insert(piece);
              dest.push(piece);
            }
          }
        }
      }
    }
  };

  ingestLayerFeatures('planomradesgrans', planLayers.planomrade);
  ingestLayerFeatures('anvandningsgrans', planLayers.anvandningsomrade);
  ingestLayerFeatures(
    'egenskapsgrans',
    planLayers.egenskapsomrade.filter((f) => Number(f.properties.sekundar_grans ?? 0) !== 1),
  );
  ingestLayerFeatures(
    'sekundar_egenskapsgrans',
    planLayers.egenskapsomrade.filter((f) => Number(f.properties.sekundar_grans ?? 0) === 1),
  );

  return {
    planomradesgrans: chainBoundarySegments('planomradesgrans', collected.planomradesgrans, tolMm),
    anvandningsgrans: chainBoundarySegments('anvandningsgrans', collected.anvandningsgrans, tolMm),
    egenskapsgrans: chainBoundarySegments('egenskapsgrans', collected.egenskapsgrans, tolMm),
    sekundar_egenskapsgrans: chainBoundarySegments(
      'sekundar_egenskapsgrans',
      collected.sekundar_egenskapsgrans,
      tolMm,
    ),
  };
}

export function strokeBoundaryPolylines(
  painter: MapPainter,
  polylines: readonly ResolvedBoundaryPolyline[],
  color: string,
  widthMm: number,
  dashMm: readonly number[],
  lineCap: 'butt' | 'round' | 'square' = 'butt',
): void {
  if (polylines.length === 0) return;
  painter.save();
  painter.setStroke(color, widthMm, 1.0);
  painter.setDash(dashMm);
  painter.setLineCap(lineCap);
  painter.setLineJoin('miter');
  for (const pl of polylines) {
    if (pl.points.length < 2) continue;
    tracePolyline(painter, pl.points);
    if (pl.closed) painter.closePath();
    painter.stroke();
  }
  painter.restore();
}

export function drawSecondaryEgenskapsPolylines(
  painter: MapPainter,
  polylines: readonly ResolvedBoundaryPolyline[],
  widthMm: number,
  color = '#000000',
): void {
  if (polylines.length === 0) return;
  painter.save();
  painter.setStroke(color, widthMm, 1.0);
  painter.setDash(SBK_DASH_MM.dash);
  painter.setLineCap('butt');
  painter.setLineJoin('miter');
  for (const pl of polylines) {
    if (pl.points.length < 2) continue;
    tracePolyline(painter, pl.points);
    if (pl.closed) painter.closePath();
    painter.stroke();
  }

  painter.setDash([]);
  painter.setStroke(color, 0.3, 1.0);
  const halfCross = 1.2;
  painter.beginPath();
  for (const pl of polylines) {
    if (pl.points.length < 2) continue;
    walkPolylineMarkers(pl.points, 9.0, (x, y, ang) => {
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      painter.moveTo(x - halfCross * c, y - halfCross * s);
      painter.lineTo(x + halfCross * c, y + halfCross * s);
      painter.moveTo(x + halfCross * s, y - halfCross * c);
      painter.lineTo(x - halfCross * s, y + halfCross * c);
    });
  }
  painter.stroke();
  painter.restore();
}
