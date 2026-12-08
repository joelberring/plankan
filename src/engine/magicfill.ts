/**
 * CAD Magic Fill (Fyll yta) engine in float64 SWEREF 99 meters.
 *
 * Gap closing & polygonization adapted from O-Tid
 * (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * `packages/map-revision/src/faces/close-gaps.ts` and `bridge-gaps.ts`,
 * combined with boundary role semantics from `plankarta_core/cad_magic_fill.py`.
 */

import {
  dist2D,
  ensureCCWRing,
  ensureCWRing,
  GEOM_TOL_M,
  graphAdjacency,
  nodeSegments,
  PlanarGraph,
  pointInFace2D,
  pointToSegmentDist,
  polygonizeGraph,
  signedRingArea,
  type BoundaryRole,
  type FaceLayerName,
  type NodedGraph,
  type PlanarSegment,
} from './topology';
import type { Coord2D, FeatureProperties } from './types';

export const DEFAULT_MAGIC_FILL_GAP_TOL_M = 0.01;
const SHORTCUT_FACTOR = 2.0;

export type EgenskapsBoundaryFilter = 'all' | 'primary' | 'secondary';

export interface MagicFillOptions {
  readonly boundaryFilter?: EgenskapsBoundaryFilter;
}

export const FILL_TARGET_ROLES: Readonly<Record<FaceLayerName, readonly BoundaryRole[]>> = {
  planomrade: ['planomradesgrans'],
  anvandningsomrade: ['planomradesgrans', 'anvandningsgrans'],
  egenskapsomrade: [
    'planomradesgrans',
    'anvandningsgrans',
    'egenskapsgrans',
    'sekundar_egenskapsgrans',
  ],
  illustration_yta: [
    'planomradesgrans',
    'anvandningsgrans',
    'egenskapsgrans',
    'sekundar_egenskapsgrans',
    'illustration',
  ],
};

export function resolveFillRoles(
  targetLayer: FaceLayerName,
  boundaryFilter: EgenskapsBoundaryFilter = 'all',
): readonly BoundaryRole[] {
  if (targetLayer === 'egenskapsomrade') {
    if (boundaryFilter === 'primary') {
      return ['planomradesgrans', 'anvandningsgrans', 'egenskapsgrans'];
    }
    if (boundaryFilter === 'secondary') {
      return ['planomradesgrans', 'anvandningsgrans', 'sekundar_egenskapsgrans'];
    }
  }
  return FILL_TARGET_ROLES[targetLayer];
}

const PRIMARY_ROLE_FOR_FACE: Readonly<Record<FaceLayerName, BoundaryRole>> = {
  planomrade: 'planomradesgrans',
  anvandningsomrade: 'anvandningsgrans',
  egenskapsomrade: 'egenskapsgrans',
  illustration_yta: 'illustration',
};

export interface MagicFillGapSegment {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly distanceM: number;
}

export interface MagicFillPreviewOk {
  readonly ok: true;
  readonly targetLayer: FaceLayerName;
  readonly outer: Coord2D[];
  readonly holes: Coord2D[][];
  readonly edgeIds: string[];
  readonly bridgedGaps: readonly MagicFillGapSegment[];
  readonly areaM2: number;
  readonly interiorLooseEnds?: readonly Coord2D[];
}

export interface MagicFillPreviewFail {
  readonly ok: false;
  readonly targetLayer: FaceLayerName;
  readonly reason: string;
  readonly openGaps: readonly MagicFillGapSegment[];
  readonly looseEnds: readonly Coord2D[];
}

export type MagicFillPreviewResult = MagicFillPreviewOk | MagicFillPreviewFail;

export type MagicFillCommitResult =
  | {
      readonly ok: true;
      readonly faceId: string;
      readonly bridgedGaps: readonly MagicFillGapSegment[];
      readonly areaM2: number;
    }
  | MagicFillPreviewFail;

function closePlanarGaps(
  graph: NodedGraph,
  toleranceM: number,
  snapM: number,
): { closures: PlanarSegment[]; looseEnds: number[] } {
  const { xs, ys, edges } = graph;
  const around = graphAdjacency(graph);
  const ends: number[] = [];
  around.forEach((list, node) => {
    if (list.length === 1) ends.push(node);
  });
  if (ends.length === 0 || toleranceM <= 0) {
    return { closures: [], looseEnds: ends };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let n = 0; n < xs.length; n++) {
    if (xs[n] < minX) minX = xs[n];
    if (xs[n] > maxX) maxX = xs[n];
    if (ys[n] < minY) minY = ys[n];
    if (ys[n] > maxY) maxY = ys[n];
  }

  const MAX_GRID = 1024;
  const cell = Math.max(toleranceM * 2, Math.max(maxX - minX, maxY - minY) / MAX_GRID, 1e-6);
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell));
  const rows = Math.max(1, Math.ceil((maxY - minY) / cell));
  const col = (x: number): number => Math.max(0, Math.min(cols - 1, Math.floor((x - minX) / cell)));
  const row = (y: number): number => Math.max(0, Math.min(rows - 1, Math.floor((y - minY) / cell)));
  const grid: (number[] | undefined)[] = new Array<number[] | undefined>(cols * rows);

  edges.forEach((edge, idx) => {
    const c0 = col(Math.min(xs[edge.u], xs[edge.v]));
    const c1 = col(Math.max(xs[edge.u], xs[edge.v]));
    const r0 = row(Math.min(ys[edge.u], ys[edge.v]));
    const r1 = row(Math.max(ys[edge.u], ys[edge.v]));
    for (let c = c0; c <= c1; c++) {
      for (let r = r0; r <= r1; r++) {
        (grid[r * cols + c] ??= []).push(idx);
      }
    }
  });

  const closures: PlanarSegment[] = [];
  const seen = new Int32Array(edges.length).fill(-1);

  for (let order = 0; order < ends.length; order++) {
    const end = ends[order];
    const px = xs[end];
    const py = ys[end];
    const own = edges[around[end][0]];
    const from = own.u === end ? own.v : own.u;
    const len = Math.hypot(px - xs[from], py - ys[from]);
    if (len <= 1e-12) continue;
    const dx = (px - xs[from]) / len;
    const dy = (py - ys[from]) / len;

    const horizon = toleranceM * SHORTCUT_FACTOR;
    const pathDist = new Map<number, number>([[end, 0]]);
    const queue = [end];
    for (let at = 0; at < queue.length; at++) {
      const node = queue[at];
      const dCur = pathDist.get(node) ?? Infinity;
      for (const idx of around[node]) {
        const e = edges[idx];
        const next = e.u === node ? e.v : e.u;
        const total = dCur + Math.hypot(xs[next] - xs[node], ys[next] - ys[node]);
        if (total < horizon && total < (pathDist.get(next) ?? Infinity)) {
          pathDist.set(next, total);
          queue.push(next);
        }
      }
    }

    const isShortcut = (edge: { u: number; v: number }, x: number, y: number, d: number): boolean => {
      const viaU = (pathDist.get(edge.u) ?? Infinity) + Math.hypot(x - xs[edge.u], y - ys[edge.u]);
      const viaV = (pathDist.get(edge.v) ?? Infinity) + Math.hypot(x - xs[edge.v], y - ys[edge.v]);
      return Math.min(viaU, viaV) >= d * SHORTCUT_FACTOR;
    };

    let ray = Infinity;
    let rayX = 0;
    let rayY = 0;
    let near = Infinity;
    let nearX = 0;
    let nearY = 0;

    const c0 = col(px - toleranceM);
    const c1 = col(px + toleranceM);
    const r0 = row(py - toleranceM);
    const r1 = row(py + toleranceM);

    for (let c = c0; c <= c1; c++) {
      for (let r = r0; r <= r1; r++) {
        for (const idx of grid[r * cols + c] ?? []) {
          if (seen[idx] === order) continue;
          seen[idx] = order;
          const edge = edges[idx];
          if (edge.u === end || edge.v === end) continue;
          const ax = xs[edge.u];
          const ay = ys[edge.u];
          const sx = xs[edge.v] - ax;
          const sy = ys[edge.v] - ay;

          const cross = dx * sy - dy * sx;
          if (Math.abs(cross) > 1e-12) {
            const qx = ax - px;
            const qy = ay - py;
            const along = (qx * sy - qy * sx) / cross;
            const on = (qx * dy - qy * dx) / cross;
            if (
              along > snapM &&
              along <= toleranceM &&
              along < ray &&
              on >= 0 &&
              on <= 1
            ) {
              const x = px + along * dx;
              const y = py + along * dy;
              if (isShortcut(edge, x, y, along)) {
                ray = along;
                rayX = x;
                rayY = y;
              }
            }
          }

          const proj = pointToSegmentDist(px, py, ax, ay, xs[edge.v], ys[edge.v]);
          if (
            proj.dist > snapM &&
            proj.dist <= toleranceM &&
            proj.dist < near &&
            isShortcut(edge, proj.x, proj.y, proj.dist)
          ) {
            near = proj.dist;
            nearX = proj.x;
            nearY = proj.y;
          }
        }
      }
    }

    if (ray < Infinity) {
      closures.push({ ax: px, ay: py, bx: rayX, by: rayY, sources: [], closure: true });
    } else if (near < Infinity) {
      closures.push({ ax: px, ay: py, bx: nearX, by: nearY, sources: [], closure: true });
    }
  }

  return { closures, looseEnds: ends };
}

function collectBoundarySegments(
  graph: PlanarGraph,
  targetLayer: FaceLayerName,
  options?: MagicFillOptions,
): { segments: PlanarSegment[]; edgeIdsByIndex: string[] } {
  const allowed = new Set<BoundaryRole>(resolveFillRoles(targetLayer, options?.boundaryFilter));
  const segments: PlanarSegment[] = [];
  const edgeIdsByIndex: string[] = [];

  for (const edge of graph.edges.values()) {
    if (!edge.roles.some((r) => allowed.has(r))) continue;
    const poly = graph.getEdgePolyline(edge.id);
    if (poly.length < 2) continue;
    const srcIdx = edgeIdsByIndex.length;
    edgeIdsByIndex.push(edge.id);
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i];
      const b = poly[i + 1];
      if (dist2D(a[0], a[1], b[0], b[1]) <= 1e-9) continue;
      segments.push({
        ax: a[0],
        ay: a[1],
        bx: b[0],
        by: b[1],
        sources: [srcIdx],
        closure: false,
      });
    }
  }

  return { segments, edgeIdsByIndex };
}

function findContainingFace(
  noded: NodedGraph,
  clickPt: Coord2D,
  edgeIdsByIndex: readonly string[],
): {
  readonly outer: Coord2D[];
  readonly holes: Coord2D[][];
  readonly edgeIds: string[];
  readonly areaM2: number;
  readonly usedClosureEdges: readonly number[];
} | null {
  const rawFaces = polygonizeGraph(noded);
  let best: {
    outer: Coord2D[];
    holes: Coord2D[][];
    edgeIds: string[];
    areaM2: number;
    usedClosureEdges: number[];
  } | null = null;

  for (const rf of rawFaces) {
    const outerPts = rf.outer.nodes.map((nid): Coord2D => [noded.xs[nid], noded.ys[nid]]);
    const holePts = rf.holes.map((h) =>
      h.nodes.map((nid): Coord2D => [noded.xs[nid], noded.ys[nid]]),
    );
    if (!pointInFace2D(clickPt[0], clickPt[1], outerPts, holePts)) continue;

    const outer = ensureCCWRing(outerPts);
    const holes = holePts.map(ensureCWRing).filter((h) => h.length >= 4);
    const holeArea = holes.reduce((acc, h) => acc + Math.abs(signedRingArea(h)), 0);
    const areaM2 = Math.max(0, Math.abs(signedRingArea(outer)) - holeArea);
    if (areaM2 <= 1e-6) continue;

    const edgeSet = new Set<string>();
    const closureEdges: number[] = [];
    for (const eIdx of [...rf.outer.edges, ...rf.holes.flatMap((h) => h.edges)]) {
      const ne = noded.edges[eIdx];
      if (!ne) continue;
      if (ne.closure) closureEdges.push(eIdx);
      for (const sIdx of ne.sources) {
        const eid = edgeIdsByIndex[sIdx];
        if (eid) edgeSet.add(eid);
      }
    }

    if (!best || areaM2 < best.areaM2) {
      best = {
        outer,
        holes,
        edgeIds: Array.from(edgeSet),
        areaM2,
        usedClosureEdges: closureEdges,
      };
    }
  }
  return best;
}

function collectInteriorLooseEnds(
  noded: NodedGraph,
  looseNodeIds: readonly number[],
  faceOuter: readonly Coord2D[],
  faceHoles: readonly (readonly Coord2D[])[],
): Coord2D[] {
  if (looseNodeIds.length === 0) return [];
  const res: Coord2D[] = [];
  for (const nid of looseNodeIds) {
    const x = noded.xs[nid];
    const y = noded.ys[nid];
    if (pointInFace2D(x, y, faceOuter, faceHoles)) {
      res.push([x, y]);
      continue;
    }
    let nearOuter = false;
    for (let i = 0; i < faceOuter.length - 1; i++) {
      if (
        pointToSegmentDist(
          x,
          y,
          faceOuter[i][0],
          faceOuter[i][1],
          faceOuter[i + 1][0],
          faceOuter[i + 1][1],
        ).dist <= 0.5
      ) {
        nearOuter = true;
        break;
      }
    }
    if (nearOuter) {
      res.push([x, y]);
    }
  }
  return res;
}

export function previewMagicFill(
  graph: PlanarGraph,
  clickPt: Coord2D,
  targetLayer: FaceLayerName,
  gapToleranceM: number = DEFAULT_MAGIC_FILL_GAP_TOL_M,
  options?: MagicFillOptions,
): MagicFillPreviewResult {
  const { segments, edgeIdsByIndex } = collectBoundarySegments(graph, targetLayer, options);
  if (segments.length === 0) {
    return {
      ok: false,
      targetLayer,
      reason: 'Inga gränslinjer finns för det valda fyllnadslagret.',
      openGaps: [],
      looseEnds: [],
    };
  }

  const baseNoded = nodeSegments(segments, GEOM_TOL_M);
  const direct = findContainingFace(baseNoded, clickPt, edgeIdsByIndex);
  if (direct) {
    const { looseEnds: baseLooseNodeIds } = closePlanarGaps(baseNoded, 0, GEOM_TOL_M);
    if (baseLooseNodeIds.length > 0) {
      const interiorTol = Math.max(gapToleranceM, 0.25);
      const { closures } = closePlanarGaps(baseNoded, interiorTol, GEOM_TOL_M);
      if (closures.length > 0) {
        const bridgedNoded = nodeSegments([...segments, ...closures], GEOM_TOL_M);
        const bridged = findContainingFace(bridgedNoded, clickPt, edgeIdsByIndex);
        if (bridged && bridged.areaM2 < direct.areaM2 - 1e-3) {
          const bridgedGaps: MagicFillGapSegment[] = bridged.usedClosureEdges.map((eIdx) => {
            const ne = bridgedNoded.edges[eIdx];
            const ax = bridgedNoded.xs[ne.u];
            const ay = bridgedNoded.ys[ne.u];
            const bx = bridgedNoded.xs[ne.v];
            const by = bridgedNoded.ys[ne.v];
            return { ax, ay, bx, by, distanceM: dist2D(ax, ay, bx, by) };
          });
          const { looseEnds: remainingLooseNodeIds } = closePlanarGaps(bridgedNoded, 0, GEOM_TOL_M);
          const remainingInteriorLooseEnds = collectInteriorLooseEnds(
            bridgedNoded,
            remainingLooseNodeIds,
            bridged.outer,
            bridged.holes,
          );
          return {
            ok: true,
            targetLayer,
            outer: bridged.outer,
            holes: bridged.holes,
            edgeIds: bridged.edgeIds,
            bridgedGaps,
            areaM2: bridged.areaM2,
            ...(remainingInteriorLooseEnds.length > 0
              ? { interiorLooseEnds: remainingInteriorLooseEnds }
              : {}),
          };
        }
      }
      const interiorLooseEnds = collectInteriorLooseEnds(
        baseNoded,
        baseLooseNodeIds,
        direct.outer,
        direct.holes,
      );
      if (interiorLooseEnds.length > 0) {
        return {
          ok: true,
          targetLayer,
          outer: direct.outer,
          holes: direct.holes,
          edgeIds: direct.edgeIds,
          bridgedGaps: [],
          areaM2: direct.areaM2,
          interiorLooseEnds,
        };
      }
    }
    return {
      ok: true,
      targetLayer,
      outer: direct.outer,
      holes: direct.holes,
      edgeIds: direct.edgeIds,
      bridgedGaps: [],
      areaM2: direct.areaM2,
    };
  }

  // Try closing small gaps up to gapToleranceM
  if (gapToleranceM > GEOM_TOL_M) {
    const { closures } = closePlanarGaps(baseNoded, gapToleranceM, GEOM_TOL_M);
    if (closures.length > 0) {
      const bridgedNoded = nodeSegments([...segments, ...closures], GEOM_TOL_M);
      const bridged = findContainingFace(bridgedNoded, clickPt, edgeIdsByIndex);
      if (bridged) {
        const bridgedGaps: MagicFillGapSegment[] = bridged.usedClosureEdges.map((eIdx) => {
          const ne = bridgedNoded.edges[eIdx];
          const ax = bridgedNoded.xs[ne.u];
          const ay = bridgedNoded.ys[ne.u];
          const bx = bridgedNoded.xs[ne.v];
          const by = bridgedNoded.ys[ne.v];
          return { ax, ay, bx, by, distanceM: dist2D(ax, ay, bx, by) };
        });
        return {
          ok: true,
          targetLayer,
          outer: bridged.outer,
          holes: bridged.holes,
          edgeIds: bridged.edgeIds,
          bridgedGaps,
          areaM2: bridged.areaM2,
        };
      }
    }
  }

  // Diagnostic: identify loose ends and open gaps wider than gapToleranceM so UI can highlight them in red
  const { looseEnds } = closePlanarGaps(baseNoded, 0, GEOM_TOL_M);
  const looseCoords: Coord2D[] = looseEnds.map((nid) => [baseNoded.xs[nid], baseNoded.ys[nid]]);
  const diagClosures = closePlanarGaps(
    baseNoded,
    Math.max(gapToleranceM * 10, 5.0),
    GEOM_TOL_M,
  ).closures;
  const openGaps: MagicFillGapSegment[] = diagClosures.map((c) => ({
    ax: c.ax,
    ay: c.ay,
    bx: c.bx,
    by: c.by,
    distanceM: dist2D(c.ax, c.ay, c.bx, c.by),
  }));

  return {
    ok: false,
    targetLayer,
    reason:
      openGaps.length > 0
        ? `Öppna glapp hittades (${openGaps.length} st) större än toleransen ${(gapToleranceM * 100).toFixed(1).replace('.', ',')} cm.`
        : 'Klickpunkten ligger inte inom en sluten yta av gällande gränslinjer.',
    openGaps,
    looseEnds: looseCoords,
  };
}

export function commitMagicFill(
  graph: PlanarGraph,
  clickPt: Coord2D,
  targetLayer: FaceLayerName,
  properties: FeatureProperties,
  gapToleranceM: number = DEFAULT_MAGIC_FILL_GAP_TOL_M,
  allowBridge = true,
  options?: MagicFillOptions,
): MagicFillCommitResult {
  const preview = previewMagicFill(graph, clickPt, targetLayer, gapToleranceM, options);
  if (!preview.ok) return preview;

  if (preview.bridgedGaps.length > 0 && !allowBridge) {
    return {
      ok: false,
      targetLayer,
      reason: `Ytan har ${preview.bridgedGaps.length} glapp som kräver bekräftad glappslutning.`,
      openGaps: preview.bridgedGaps,
      looseEnds: preview.bridgedGaps.map((g) => [g.ax, g.ay]),
    };
  }

  const role: BoundaryRole =
    targetLayer === 'egenskapsomrade' && options?.boundaryFilter === 'secondary'
      ? 'sekundar_egenskapsgrans'
      : PRIMARY_ROLE_FOR_FACE[targetLayer];
  for (const gap of preview.bridgedGaps) {
    graph.addEdge([[gap.ax, gap.ay], [gap.bx, gap.by]], [role], {}, {
      snapTolM: GEOM_TOL_M,
      autoNodeIntersections: true,
    });
  }

  // Re-collect edge IDs along the face boundary from graph after any gap bridging
  const faceId = graph.addFace(targetLayer, preview.outer, preview.holes, properties, role);
  return {
    ok: true,
    faceId,
    bridgedGaps: preview.bridgedGaps,
    areaM2: preview.areaM2,
  };
}
