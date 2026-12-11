/**
 * Fillet (R=0 sharp join & R>0 tangent arc) and Chamfer (D bevel) on PlanarGraph edges.
 */

import {
  dist2D,
  ensureClosedRing,
  ensureOpenRing,
  GEOM_TOL_M,
  PlanarGraph,
  pointToSegmentDist,
  signedRingArea,
} from '../topology';
import type { Coord2D, FeatureProperties } from '../types';
import { DEFAULT_CAD_ARC_SAGITTA_M, sampleCircularArc } from './arcs';
import { normDeg360, ROLE_FOR_FACE } from './shared';

interface CornerJoinSetup {
  readonly corner: Coord2D;
  readonly uA: Coord2D;
  readonly uB: Coord2D;
  readonly availLenA: number;
  readonly availLenB: number;
  readonly endA: 'start' | 'end';
  readonly endB: 'start' | 'end';
  readonly polyA: Coord2D[];
  readonly polyB: Coord2D[];
}

function solveCornerJoin(
  polyA: Coord2D[],
  polyB: Coord2D[],
  pickA?: Coord2D,
  pickB?: Coord2D,
): { readonly ok: true; readonly setup: CornerJoinSetup } | { readonly ok: false; readonly message: string } {
  if (polyA.length < 2 || polyB.length < 2) {
    return { ok: false, message: 'Valda kanter måste ha minst två punkter.' };
  }

  // Pick which end segment of A and B to intersect
  const endCandA: Array<'start' | 'end'> =
    polyA.length === 2 ? ['end'] : ['start', 'end'];
  const endCandB: Array<'start' | 'end'> =
    polyB.length === 2 ? ['end'] : ['start', 'end'];

  const segForEnd = (poly: Coord2D[], end: 'start' | 'end'): [Coord2D, Coord2D] =>
    end === 'start' ? [poly[0], poly[1]] : [poly[poly.length - 2], poly[poly.length - 1]];

  let best: {
    corner: Coord2D;
    eA: 'start' | 'end';
    eB: 'start' | 'end';
    segA: [Coord2D, Coord2D];
    segB: [Coord2D, Coord2D];
    tA: number;
    tB: number;
    score: number;
  } | null = null;

  for (const eA of endCandA) {
    const segA = segForEnd(polyA, eA);
    const rx = segA[1][0] - segA[0][0];
    const ry = segA[1][1] - segA[0][1];
    if (Math.hypot(rx, ry) <= 1e-9) continue;

    for (const eB of endCandB) {
      const segB = segForEnd(polyB, eB);
      const sx = segB[1][0] - segB[0][0];
      const sy = segB[1][1] - segB[0][1];
      if (Math.hypot(sx, sy) <= 1e-9) continue;

      const cross = rx * sy - ry * sx;
      if (Math.abs(cross) <= 1e-10) continue;

      const qx = segB[0][0] - segA[0][0];
      const qy = segB[0][1] - segA[0][1];
      const tA = (qx * sy - qy * sx) / cross;
      const tB = (qx * ry - qy * rx) / cross;
      const ix = segA[0][0] + tA * rx;
      const iy = segA[0][1] + tA * ry;

      const dEndA = Math.min(dist2D(ix, iy, segA[0][0], segA[0][1]), dist2D(ix, iy, segA[1][0], segA[1][1]));
      const dEndB = Math.min(dist2D(ix, iy, segB[0][0], segB[0][1]), dist2D(ix, iy, segB[1][0], segB[1][1]));
      const pickBonus =
        (pickA ? pointToSegmentDist(pickA[0], pickA[1], segA[0][0], segA[0][1], segA[1][0], segA[1][1]).dist : 0) +
        (pickB ? pointToSegmentDist(pickB[0], pickB[1], segB[0][0], segB[0][1], segB[1][0], segB[1][1]).dist : 0);
      const score = dEndA + dEndB + pickBonus * 2;
      if (!best || score < best.score) {
        best = { corner: [ix, iy], eA, eB, segA, segB, tA, tB, score };
      }
    }
  }

  if (!best) {
    return { ok: false, message: 'Linjerna är parallella och kan inte kopplas ihop.' };
  }

  const resolveEdgeSide = (
    poly: Coord2D[],
    seg: [Coord2D, Coord2D],
    t: number,
    corner: Coord2D,
    pick?: Coord2D,
  ): { end: 'start' | 'end'; u: Coord2D; avail: number } => {
    const [s0, s1] = seg;
    const len = dist2D(s0[0], s0[1], s1[0], s1[1]);
    if (poly.length === 2) {
      if (t <= 1e-6) {
        return {
          end: 'start',
          u: [(s1[0] - s0[0]) / len, (s1[1] - s0[1]) / len],
          avail: dist2D(corner[0], corner[1], s1[0], s1[1]),
        };
      }
      if (t >= 1 - 1e-6) {
        return {
          end: 'end',
          u: [(s0[0] - s1[0]) / len, (s0[1] - s1[1]) / len],
          avail: dist2D(corner[0], corner[1], s0[0], s0[1]),
        };
      }
      // Corner strictly inside segment: keep side of pick (or longer side)
      const d0 = dist2D(s0[0], s0[1], corner[0], corner[1]);
      const d1 = dist2D(s1[0], s1[1], corner[0], corner[1]);
      let keepEndSide = d1 > d0;
      if (pick) {
        const pProj = pointToSegmentDist(pick[0], pick[1], s0[0], s0[1], s1[0], s1[1]);
        keepEndSide = pProj.t >= t;
      }
      if (keepEndSide) {
        return {
          end: 'start',
          u: [(s1[0] - s0[0]) / len, (s1[1] - s0[1]) / len],
          avail: d1,
        };
      }
      return {
        end: 'end',
        u: [(s0[0] - s1[0]) / len, (s0[1] - s1[1]) / len],
        avail: d0,
      };
    }

    // Multi-segment polyline: modify the end closest to corner
    const dFirst = dist2D(poly[0][0], poly[0][1], corner[0], corner[1]);
    const dLast = dist2D(poly[poly.length - 1][0], poly[poly.length - 1][1], corner[0], corner[1]);
    if (dFirst <= dLast) {
      const nextPt = poly[1];
      const avail = dist2D(corner[0], corner[1], nextPt[0], nextPt[1]);
      const segL = Math.max(1e-9, dist2D(poly[0][0], poly[0][1], nextPt[0], nextPt[1]));
      return {
        end: 'start',
        u: [(nextPt[0] - poly[0][0]) / segL, (nextPt[1] - poly[0][1]) / segL],
        avail,
      };
    }
    const prevPt = poly[poly.length - 2];
    const lastPt = poly[poly.length - 1];
    const avail = dist2D(corner[0], corner[1], prevPt[0], prevPt[1]);
    const segL = Math.max(1e-9, dist2D(lastPt[0], lastPt[1], prevPt[0], prevPt[1]));
    return {
      end: 'end',
      u: [(prevPt[0] - lastPt[0]) / segL, (prevPt[1] - lastPt[1]) / segL],
      avail,
    };
  };

  const sideA = resolveEdgeSide(polyA, best.segA, best.tA, best.corner, pickA);
  const sideB = resolveEdgeSide(polyB, best.segB, best.tB, best.corner, pickB);

  return {
    ok: true,
    setup: {
      corner: best.corner,
      uA: sideA.u,
      uB: sideB.u,
      availLenA: sideA.avail,
      availLenB: sideB.avail,
      endA: sideA.end,
      endB: sideB.end,
      polyA,
      polyB,
    },
  };
}

function replaceCornerInRing(
  ring: readonly Coord2D[],
  corner: Coord2D,
  uA: Coord2D,
  uB: Coord2D,
  transitionAtoB: readonly Coord2D[],
): Coord2D[] {
  const open = ensureOpenRing(ring);
  const n = open.length;
  if (n < 3) return ensureClosedRing(ring);
  const idx = open.findIndex((p) => dist2D(p[0], p[1], corner[0], corner[1]) <= GEOM_TOL_M * 2);
  if (idx < 0) return ensureClosedRing(ring);

  const prev = open[(idx - 1 + n) % n];
  const next = open[(idx + 1) % n];
  const vPrev: Coord2D = [prev[0] - corner[0], prev[1] - corner[1]];
  const vNext: Coord2D = [next[0] - corner[0], next[1] - corner[1]];
  const lPrev = Math.max(1e-9, Math.hypot(vPrev[0], vPrev[1]));
  const lNext = Math.max(1e-9, Math.hypot(vNext[0], vNext[1]));
  const dotPrevA = (vPrev[0] * uA[0] + vPrev[1] * uA[1]) / lPrev;
  const dotNextB = (vNext[0] * uB[0] + vNext[1] * uB[1]) / lNext;
  const dotPrevB = (vPrev[0] * uB[0] + vPrev[1] * uB[1]) / lPrev;
  const dotNextA = (vNext[0] * uA[0] + vNext[1] * uA[1]) / lNext;

  const replacement =
    dotPrevA + dotNextB >= dotPrevB + dotNextA
      ? [...transitionAtoB]
      : [...transitionAtoB].reverse();

  const out: Coord2D[] = [];
  for (let i = 0; i < n; i++) {
    if (i === idx) {
      for (const rp of replacement) {
        const tail = out[out.length - 1];
        if (!tail || dist2D(tail[0], tail[1], rp[0], rp[1]) > 1e-9) {
          out.push(rp);
        }
      }
    } else {
      const tail = out[out.length - 1];
      if (!tail || dist2D(tail[0], tail[1], open[i][0], open[i][1]) > 1e-9) {
        out.push(open[i]);
      }
    }
  }
  return ensureClosedRing(out);
}

function applyCornerTransitionToGraph(
  graph: PlanarGraph,
  edgeIdA: string,
  edgeIdB: string,
  setup: CornerJoinSetup,
  endPtA: Coord2D,
  endPtB: Coord2D,
  connectorPts: readonly Coord2D[] | null,
  connectorProps: FeatureProperties,
): { readonly updatedEdgeIds: string[]; readonly connectorEdgeId?: string } {
  const edgeA = graph.edges.get(edgeIdA)!;
  const edgeB = graph.edges.get(edgeIdB)!;
  const rolesA = [...edgeA.roles];
  const rolesB = [...edgeB.roles];
  const propsA = { ...edgeA.properties };
  const propsB = { ...edgeB.properties };
  const unionRoles = Array.from(new Set([...rolesA, ...rolesB]));

  // Snapshot faces referencing either edge so they stay valid after corner update
  const affectedFaces = Array.from(graph.faces.values())
    .filter((f) => f.edgeIds.includes(edgeIdA) || f.edgeIds.includes(edgeIdB))
    .map((f) => ({
      layer: f.layer,
      outer: f.outer.map((p): Coord2D => [p[0], p[1]]),
      holes: f.holes.map((h) => h.map((p): Coord2D => [p[0], p[1]])),
      properties: { ...f.properties },
      role: ROLE_FOR_FACE[f.layer],
    }));

  const newPolyA = [...setup.polyA];
  if (setup.endA === 'start') newPolyA[0] = endPtA;
  else newPolyA[newPolyA.length - 1] = endPtA;

  const newPolyB = [...setup.polyB];
  if (setup.endB === 'start') newPolyB[0] = endPtB;
  else newPolyB[newPolyB.length - 1] = endPtB;

  graph.deleteEdge(edgeIdA);
  graph.deleteEdge(edgeIdB);

  const updatedEdgeIds: string[] = [];
  if (dist2D(newPolyA[0][0], newPolyA[0][1], newPolyA[newPolyA.length - 1][0], newPolyA[newPolyA.length - 1][1]) > 1e-6) {
    updatedEdgeIds.push(
      ...graph.addEdge(newPolyA, rolesA, propsA, { snapTolM: GEOM_TOL_M, autoNodeIntersections: false }),
    );
  }
  if (dist2D(newPolyB[0][0], newPolyB[0][1], newPolyB[newPolyB.length - 1][0], newPolyB[newPolyB.length - 1][1]) > 1e-6) {
    updatedEdgeIds.push(
      ...graph.addEdge(newPolyB, rolesB, propsB, { snapTolM: GEOM_TOL_M, autoNodeIntersections: false }),
    );
  }

  let connectorEdgeId: string | undefined;
  if (connectorPts && connectorPts.length >= 2) {
    const cIds = graph.addEdge(connectorPts, unionRoles, connectorProps, {
      snapTolM: GEOM_TOL_M,
      autoNodeIntersections: false,
    });
    connectorEdgeId = cIds[0];
    updatedEdgeIds.push(...cIds);
  }

  const transition = connectorPts && connectorPts.length >= 2 ? connectorPts : [setup.corner];
  for (const af of affectedFaces) {
    const newOuter = replaceCornerInRing(af.outer, setup.corner, setup.uA, setup.uB, transition);
    const newHoles = af.holes.map((h) =>
      replaceCornerInRing(h, setup.corner, setup.uA, setup.uB, transition),
    );
    if (newOuter.length >= 4 && Math.abs(signedRingArea(newOuter)) > 1e-6) {
      graph.addFace(af.layer, newOuter, newHoles, af.properties, af.role);
    }
  }

  return { updatedEdgeIds, connectorEdgeId };
}

export interface FilletResult {
  readonly ok: boolean;
  readonly cornerPoint?: Coord2D;
  readonly arcEdgeId?: string;
  readonly arcPoints?: readonly Coord2D[];
  readonly updatedEdgeIds?: readonly string[];
  readonly radiusM?: number;
  readonly maxSagittaM?: number;
  readonly message?: string;
}

/**
 * AutoCAD Fillet (`R = 0` sharp corner Trim+Extend join, or `R > 0` tangent circular arc with sagitta <= 0.005 m).
 */
export function filletEdges(
  graph: PlanarGraph,
  edgeIdA: string,
  edgeIdB: string,
  radiusM: number,
  options?: {
    readonly pickA?: Coord2D;
    readonly pickB?: Coord2D;
    readonly maxSagittaM?: number;
  },
): FilletResult {
  if (edgeIdA === edgeIdB) {
    return { ok: false, message: 'Välj två olika kanter att hörnkoppla eller avrunda.' };
  }
  if (!Number.isFinite(radiusM) || radiusM < 0) {
    return { ok: false, message: 'Avrundningsradien måste vara >= 0 m.' };
  }
  if (!graph.edges.has(edgeIdA) || !graph.edges.has(edgeIdB)) {
    return { ok: false, message: 'En av de valda kanterna hittades inte.' };
  }

  const polyA = graph.getEdgePolyline(edgeIdA);
  const polyB = graph.getEdgePolyline(edgeIdB);
  const solved = solveCornerJoin(polyA, polyB, options?.pickA, options?.pickB);
  if (!solved.ok) {
    return { ok: false, message: solved.message };
  }
  const { setup } = solved;

  // R = 0: exact sharp corner join (Trim + Extend in one click)
  if (radiusM <= 1e-9) {
    const res = applyCornerTransitionToGraph(
      graph,
      edgeIdA,
      edgeIdB,
      setup,
      setup.corner,
      setup.corner,
      null,
      {},
    );
    return {
      ok: true,
      cornerPoint: setup.corner,
      updatedEdgeIds: res.updatedEdgeIds,
      radiusM: 0,
      maxSagittaM: 0,
    };
  }

  // R > 0: circular fillet arc tangent to both edges
  const dot = Math.max(-1, Math.min(1, setup.uA[0] * setup.uB[0] + setup.uA[1] * setup.uB[1]));
  const theta = Math.acos(dot);
  if (theta <= 1e-4 || Math.PI - theta <= 1e-4) {
    return { ok: false, message: 'Vinkeln mellan linjerna tillåter inte avrundning.' };
  }

  const tanHalf = Math.tan(theta * 0.5);
  const sinHalf = Math.sin(theta * 0.5);
  const tDist = radiusM / tanHalf;
  if (tDist > setup.availLenA - 1e-6 || tDist > setup.availLenB - 1e-6) {
    return {
      ok: false,
      message: 'Avrundningsradien är för stor för de valda kanterna.',
    };
  }

  const tanA: Coord2D = [
    setup.corner[0] + setup.uA[0] * tDist,
    setup.corner[1] + setup.uA[1] * tDist,
  ];
  const tanB: Coord2D = [
    setup.corner[0] + setup.uB[0] * tDist,
    setup.corner[1] + setup.uB[1] * tDist,
  ];

  const bx = setup.uA[0] + setup.uB[0];
  const by = setup.uA[1] + setup.uB[1];
  const bLen = Math.hypot(bx, by);
  const cDist = radiusM / sinHalf;
  const cx = setup.corner[0] + (bx / bLen) * cDist;
  const cy = setup.corner[1] + (by / bLen) * cDist;

  const angA = Math.atan2(tanA[1] - cy, tanA[0] - cx);
  const angB = Math.atan2(tanB[1] - cy, tanB[0] - cx);
  let sweep = (angB - angA) % (Math.PI * 2);
  if (sweep > Math.PI) sweep -= Math.PI * 2;
  if (sweep < -Math.PI) sweep += Math.PI * 2;

  const sagitta = options?.maxSagittaM ?? DEFAULT_CAD_ARC_SAGITTA_M;
  const sampled = sampleCircularArc(cx, cy, radiusM, angA, sweep, sagitta, tanA, tanB);
  const startDeg = normDeg360((angA * 180) / Math.PI);
  const endDeg = normDeg360((angB * 180) / Math.PI);
  const ccw = sweep >= 0;

  const arcProps: FeatureProperties = {
    entity_type: 'ARC',
    arc_center_x: cx,
    arc_center_y: cy,
    arc_radius_m: radiusM,
    arc_start_deg: startDeg,
    arc_end_deg: endDeg,
    arc_ccw: ccw ? 1 : 0,
    arc_sagitta_m: sampled.actualSagittaM,
    arc_json: JSON.stringify({
      center_x: cx,
      center_y: cy,
      radius_m: radiusM,
      start_deg: startDeg,
      end_deg: endDeg,
      ccw,
      sagitta_m: sampled.actualSagittaM,
    }),
  };

  const res = applyCornerTransitionToGraph(
    graph,
    edgeIdA,
    edgeIdB,
    setup,
    tanA,
    tanB,
    sampled.points,
    arcProps,
  );

  return {
    ok: true,
    cornerPoint: setup.corner,
    arcEdgeId: res.connectorEdgeId,
    arcPoints: sampled.points,
    updatedEdgeIds: res.updatedEdgeIds,
    radiusM,
    maxSagittaM: sampled.actualSagittaM,
  };
}

export interface ChamferResult {
  readonly ok: boolean;
  readonly cornerPoint?: Coord2D;
  readonly chamferEdgeId?: string;
  readonly points?: readonly [Coord2D, Coord2D];
  readonly updatedEdgeIds?: readonly string[];
  readonly message?: string;
}

/**
 * AutoCAD Chamfer: bevels corner between two edges by exact distances `distanceA` and `distanceB` (m).
 */
export function chamferEdges(
  graph: PlanarGraph,
  edgeIdA: string,
  edgeIdB: string,
  distanceA: number,
  distanceB = distanceA,
  options?: {
    readonly pickA?: Coord2D;
    readonly pickB?: Coord2D;
  },
): ChamferResult {
  if (edgeIdA === edgeIdB) {
    return { ok: false, message: 'Välj två olika kanter att avfasa.' };
  }
  if (!Number.isFinite(distanceA) || distanceA <= 0 || !Number.isFinite(distanceB) || distanceB <= 0) {
    return { ok: false, message: 'Avfasningsavståndet måste vara större än 0 m.' };
  }
  if (!graph.edges.has(edgeIdA) || !graph.edges.has(edgeIdB)) {
    return { ok: false, message: 'En av de valda kanterna hittades inte.' };
  }

  const polyA = graph.getEdgePolyline(edgeIdA);
  const polyB = graph.getEdgePolyline(edgeIdB);
  const solved = solveCornerJoin(polyA, polyB, options?.pickA, options?.pickB);
  if (!solved.ok) {
    return { ok: false, message: solved.message };
  }
  const { setup } = solved;

  if (distanceA > setup.availLenA - 1e-6 || distanceB > setup.availLenB - 1e-6) {
    return { ok: false, message: 'Avfasningsavståndet är för stort för de valda kanterna.' };
  }

  const ptA: Coord2D = [
    setup.corner[0] + setup.uA[0] * distanceA,
    setup.corner[1] + setup.uA[1] * distanceA,
  ];
  const ptB: Coord2D = [
    setup.corner[0] + setup.uB[0] * distanceB,
    setup.corner[1] + setup.uB[1] * distanceB,
  ];

  const res = applyCornerTransitionToGraph(
    graph,
    edgeIdA,
    edgeIdB,
    setup,
    ptA,
    ptB,
    [ptA, ptB],
    {},
  );

  return {
    ok: true,
    cornerPoint: setup.corner,
    chamferEdgeId: res.connectorEdgeId,
    points: [ptA, ptB],
    updatedEdgeIds: res.updatedEdgeIds,
  };
}
