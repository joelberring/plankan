/**
 * PlanarGraph edge/face CAD editing operations:
 * split, trim/extend, split area with line, fill-over, merge faces, and plan boundary union.
 */

import polygonClipping, { type MultiPolygon as PcMultiPolygon } from 'polygon-clipping';
import { formatera } from '../tal';
import {
  dist2D,
  ensureCCWRing,
  ensureClosedRing,
  ensureCWRing,
  GEOM_TOL_M,
  nodeSegments,
  PlanarGraph,
  pointInFace2D,
  pointInRing2D,
  polygonizeGraph,
  signedRingArea,
  type BoundaryRole,
  type FaceLayerName,
  type PlanarSegment,
} from '../topology';
import type { Coord2D, FeatureProperties } from '../types';
import {
  createUuid,
  multiAreaM2,
  propStrClean,
  ROLE_FOR_FACE,
  toPcPolygon,
  verticalRangesOverlap,
} from './shared';

export function splitEdgeAtPoint(
  graph: PlanarGraph,
  edgeId: string,
  pt: Coord2D,
  tolM = GEOM_TOL_M,
): { readonly nodeId: string; readonly edgeIds: readonly string[] } | null {
  return graph.splitEdgeAt(edgeId, pt[0], pt[1], tolM);
}

export function trimOrExtendEdge(
  graph: PlanarGraph,
  edgeId: string,
  end: 'start' | 'end',
  targetEdgeIds?: readonly string[],
  maxExtendM = 500.0,
): { readonly ok: boolean; readonly newEnd?: Coord2D; readonly targetEdgeId?: string; readonly message?: string } {
  const edge = graph.edges.get(edgeId);
  if (!edge) return { ok: false, message: 'Kanten hittades inte.' };
  const poly = graph.getEdgePolyline(edgeId);
  if (poly.length < 2) return { ok: false, message: 'Kanten har för få punkter.' };

  const endPt = end === 'start' ? poly[0] : poly[poly.length - 1];
  const prevPt = end === 'start' ? poly[1] : poly[poly.length - 2];
  const segLen = dist2D(prevPt[0], prevPt[1], endPt[0], endPt[1]);
  if (segLen <= 1e-9) return { ok: false, message: 'Nollängdssegment kan inte förlängas.' };

  // Unit ray starting at prevPt pointing past endPt
  const ux = (endPt[0] - prevPt[0]) / segLen;
  const uy = (endPt[1] - prevPt[1]) / segLen;

  const targets = targetEdgeIds
    ? targetEdgeIds
        .map((id) => graph.edges.get(id))
        .filter((e): e is NonNullable<typeof e> => Boolean(e && e.id !== edgeId))
    : Array.from(graph.edges.values()).filter((e) => e.id !== edgeId);

  // First check if end segment intersects a target strictly before endPt (trim)
  let bestTrimT = Infinity;
  let bestTrimPt: Coord2D | null = null;
  let bestTrimEdgeId: string | undefined;

  // Also check ray beyond endPt up to maxExtendM (extend)
  let bestExtendT = Infinity;
  let bestExtendPt: Coord2D | null = null;
  let bestExtendEdgeId: string | undefined;

  for (const tEdge of targets) {
    const tPoly = graph.getEdgePolyline(tEdge.id);
    for (let i = 0; i < tPoly.length - 1; i++) {
      const c = tPoly[i];
      const d = tPoly[i + 1];
      const sx = d[0] - c[0];
      const sy = d[1] - c[1];
      const cross = ux * sy - uy * sx;
      if (Math.abs(cross) <= 1e-12) continue;
      const qx = c[0] - prevPt[0];
      const qy = c[1] - prevPt[1];
      const tRay = (qx * sy - qy * sx) / cross;
      const uSeg = (qx * uy - qy * ux) / cross;
      if (uSeg < -1e-9 || uSeg > 1 + 1e-9) continue;

      if (tRay > 1e-6 && tRay < segLen - 1e-6) {
        // Trim back to closest cut towards endPt (largest tRay < segLen)
        const distFromEnd = segLen - tRay;
        if (distFromEnd < bestTrimT) {
          bestTrimT = distFromEnd;
          bestTrimPt = [prevPt[0] + tRay * ux, prevPt[1] + tRay * uy];
          bestTrimEdgeId = tEdge.id;
        }
      } else if (tRay > segLen + 1e-6 && tRay <= segLen + maxExtendM) {
        const extDist = tRay - segLen;
        if (extDist < bestExtendT) {
          bestExtendT = extDist;
          bestExtendPt = [prevPt[0] + tRay * ux, prevPt[1] + tRay * uy];
          bestExtendEdgeId = tEdge.id;
        }
      }
    }
  }

  const chosenPt = bestTrimPt ?? bestExtendPt;
  const chosenTargetId = bestTrimPt ? bestTrimEdgeId : bestExtendEdgeId;
  if (!chosenPt || !chosenTargetId) {
    return { ok: false, message: 'Hittade ingen mållinje att trimma eller förlänga till.' };
  }

  // Split target edge at chosenPt so topology has zero T-junctions
  const splitRes = graph.splitEdgeAt(chosenTargetId, chosenPt[0], chosenPt[1], GEOM_TOL_M);
  const exactPt: Coord2D = splitRes
    ? (() => {
        const n = graph.nodes.get(splitRes.nodeId);
        return n ? [n.x, n.y] : chosenPt;
      })()
    : chosenPt;

  const updatedVerts = [...poly];
  if (end === 'start') updatedVerts[0] = exactPt;
  else updatedVerts[updatedVerts.length - 1] = exactPt;

  const roles = [...edge.roles];
  const props = { ...edge.properties };
  graph.deleteEdge(edge.id);
  graph.addEdge(updatedVerts, roles, props, { snapTolM: GEOM_TOL_M, autoNodeIntersections: false });

  return { ok: true, newEnd: exactPt, targetEdgeId: chosenTargetId };
}

export function splitAreaWithLine(
  graph: PlanarGraph,
  faceId: string,
  cutLine: readonly Coord2D[],
): { readonly ok: boolean; readonly newFaceIds?: readonly string[]; readonly message?: string } {
  const face = graph.faces.get(faceId);
  if (!face) return { ok: false, message: 'Ytan hittades inte.' };
  if (cutLine.length < 2) return { ok: false, message: 'Delningslinjen behöver minst 2 punkter.' };

  const role = ROLE_FOR_FACE[face.layer];

  // Collect face outer + hole boundary segments plus the cut line segments, node & polygonize
  const segments: PlanarSegment[] = [];
  const addRingSegs = (ring: readonly Coord2D[]): void => {
    const closed = ensureClosedRing(ring);
    for (let i = 0; i < closed.length - 1; i++) {
      if (dist2D(closed[i][0], closed[i][1], closed[i + 1][0], closed[i + 1][1]) <= 1e-9) {
        continue;
      }
      segments.push({
        ax: closed[i][0],
        ay: closed[i][1],
        bx: closed[i + 1][0],
        by: closed[i + 1][1],
        sources: [0],
        closure: false,
      });
    }
  };

  addRingSegs(face.outer);
  for (const h of face.holes) addRingSegs(h);
  for (let i = 0; i < cutLine.length - 1; i++) {
    if (dist2D(cutLine[i][0], cutLine[i][1], cutLine[i + 1][0], cutLine[i + 1][1]) <= 1e-9) {
      continue;
    }
    segments.push({
      ax: cutLine[i][0],
      ay: cutLine[i][1],
      bx: cutLine[i + 1][0],
      by: cutLine[i + 1][1],
      sources: [1],
      closure: false,
    });
  }

  const noded = nodeSegments(segments, GEOM_TOL_M);
  const rawFaces = polygonizeGraph(noded);

  const subFaces: Array<{ outer: Coord2D[]; holes: Coord2D[][] }> = [];
  for (const rf of rawFaces) {
    const outer = ensureCCWRing(
      rf.outer.nodes.map((nid): Coord2D => [noded.xs[nid], noded.ys[nid]]),
    );
    if (outer.length < 4) continue;
    // Verify centroid/interior point lies inside original face
    const cx = outer.slice(0, -1).reduce((s, p) => s + p[0], 0) / (outer.length - 1);
    const cy = outer.slice(0, -1).reduce((s, p) => s + p[1], 0) / (outer.length - 1);
    if (!pointInFace2D(cx, cy, face.outer, face.holes)) {
      // Fallback: try midpoint of first chord inside outer
      let inside = false;
      for (let i = 0; i < outer.length - 1; i++) {
        const mx = 0.5 * (outer[i][0] + outer[(i + 2) % (outer.length - 1)][0]);
        const my = 0.5 * (outer[i][1] + outer[(i + 2) % (outer.length - 1)][1]);
        if (pointInRing2D(mx, my, outer) && pointInFace2D(mx, my, face.outer, face.holes)) {
          inside = true;
          break;
        }
      }
      if (!inside) continue;
    }
    const holes = rf.holes.map((h) =>
      ensureCWRing(h.nodes.map((nid): Coord2D => [noded.xs[nid], noded.ys[nid]])),
    );
    subFaces.push({ outer, holes });
  }

  if (subFaces.length < 2) {
    return { ok: false, message: 'Delningslinjen delar inte ytan i två slutna delar.' };
  }

  // Add cutLine as real shared graph edge(s), replace old face with split faces
  graph.addEdge(cutLine, [role], {}, { snapTolM: GEOM_TOL_M, autoNodeIntersections: true });
  const baseProps = { ...face.properties };
  graph.deleteFace(faceId);

  const newIds: string[] = [];
  subFaces.forEach((sf, idx) => {
    const props: FeatureProperties =
      idx === 0
        ? baseProps
        : {
            ...baseProps,
            objekt_uuid: createUuid(),
          };
    newIds.push(graph.addFace(face.layer, sf.outer, sf.holes, props, role));
  });

  return { ok: true, newFaceIds: newIds };
}

/**
 * Adapted from O-Tid fill-over: subtracts the new area from existing faces
 * in `targetLayer` (skipping vertically disjoint `anvandningsomrade` layers)
 * and inserts the new face cleanly.
 */
export function fillOverArea(
  graph: PlanarGraph,
  targetLayer: FaceLayerName,
  newOuter: readonly Coord2D[],
  newHoles: readonly (readonly Coord2D[])[],
  properties: FeatureProperties,
  minPieceAreaM2 = 0.01,
): {
  readonly createdFaceId: string;
  readonly modifiedFaceIds: readonly string[];
  readonly removedFaceIds: readonly string[];
} {
  const role: BoundaryRole = ROLE_FOR_FACE[targetLayer];
  const cellPoly = toPcPolygon(newOuter, newHoles);
  const modifiedFaceIds: string[] = [];
  const removedFaceIds: string[] = [];

  for (const face of Array.from(graph.faces.values())) {
    if (face.layer !== targetLayer) continue;
    if (targetLayer === 'anvandningsomrade' && !verticalRangesOverlap(face.properties, properties)) {
      continue;
    }
    const existingPoly = toPcPolygon(face.outer, face.holes);
    let overlap: PcMultiPolygon;
    try {
      overlap = polygonClipping.intersection(existingPoly, cellPoly);
    } catch {
      continue;
    }
    if (multiAreaM2(overlap) <= minPieceAreaM2) continue;

    let diff: PcMultiPolygon;
    try {
      diff = polygonClipping.difference(existingPoly, cellPoly);
    } catch {
      continue;
    }

    const oldProps = { ...face.properties };
    graph.deleteFace(face.id);

    const kept = diff.filter((p) => p.length > 0 && multiAreaM2([p]) >= minPieceAreaM2);
    if (kept.length === 0) {
      removedFaceIds.push(face.id);
      continue;
    }

    kept.forEach((piece, idx) => {
      const pOuter = piece[0].map(([x, y]): Coord2D => [x, y]);
      const pHoles = piece.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
      const pieceProps = idx === 0 ? oldProps : { ...oldProps, objekt_uuid: createUuid() };
      const nid = graph.addFace(targetLayer, pOuter, pHoles, pieceProps, role);
      modifiedFaceIds.push(nid);
    });
  }

  const createdFaceId = graph.addFace(targetLayer, newOuter, newHoles, properties, role);
  return { createdFaceId, modifiedFaceIds, removedFaceIds };
}

export interface MergeFacesResult {
  readonly ok: boolean;
  readonly mergedFaceId?: string;
  readonly removedEdgeIds?: readonly string[];
  readonly areaM2?: number;
  readonly message?: string;
}

export function mergeAdjacentFaces(
  graph: PlanarGraph,
  faceIdA: string,
  faceIdB: string,
): MergeFacesResult {
  if (faceIdA === faceIdB) {
    return { ok: false, message: 'Välj två olika ytor att slå ihop.' };
  }
  const faceA = graph.faces.get(faceIdA);
  const faceB = graph.faces.get(faceIdB);
  if (!faceA || !faceB) {
    return { ok: false, message: 'En av de valda ytorna hittades inte.' };
  }
  if (faceA.layer !== faceB.layer) {
    return {
      ok: false,
      message: 'Ytorna måste tillhöra samma lager (t.ex. två användnings- eller två egenskapsytor).',
    };
  }

  const polyA = toPcPolygon(faceA.outer, faceA.holes);
  const polyB = toPcPolygon(faceB.outer, faceB.holes);
  let united: PcMultiPolygon;
  try {
    united = polygonClipping.union(polyA, polyB);
  } catch {
    return { ok: false, message: 'Kunde inte slå ihop ytorna geometriskt.' };
  }

  if (united.length !== 1 || united[0].length === 0) {
    return {
      ok: false,
      message: 'Ytorna måste gränsa till varandra längs en delad kant för att slås ihop.',
    };
  }

  const mergedPoly = united[0];
  const mergedOuter = mergedPoly[0].map(([x, y]): Coord2D => [x, y]);
  const mergedHoles = mergedPoly.slice(1).map((h) => h.map(([x, y]): Coord2D => [x, y]));
  const areaM2 = multiAreaM2(united);
  const role = ROLE_FOR_FACE[faceA.layer];
  const keptProps = { ...faceA.properties };

  // Identify edges shared solely between faceA and faceB (not referenced by any other face)
  const sharedCandidateIds = faceA.edgeIds.filter((eid) => faceB.edgeIds.includes(eid));
  const otherFaceEdgeIds = new Set<string>();
  for (const f of graph.faces.values()) {
    if (f.id === faceIdA || f.id === faceIdB) continue;
    for (const eid of f.edgeIds) otherFaceEdgeIds.add(eid);
  }

  graph.deleteFace(faceIdA);
  graph.deleteFace(faceIdB);

  const removedEdgeIds: string[] = [];
  for (const eid of sharedCandidateIds) {
    if (otherFaceEdgeIds.has(eid)) continue;
    const edge = graph.edges.get(eid);
    if (!edge) continue;
    // Keep egenskapslinje or planomradesgrans if this merge is on an inner layer
    if (
      faceA.layer !== 'planomrade' &&
      (edge.roles.includes('planomradesgrans') || edge.roles.includes('egenskapslinje'))
    ) {
      continue;
    }
    if (graph.deleteEdge(eid)) {
      removedEdgeIds.push(eid);
    }
  }

  const mergedFaceId = graph.addFace(faceA.layer, mergedOuter, mergedHoles, keptProps, role);
  return {
    ok: true,
    mergedFaceId,
    removedEdgeIds,
    areaM2,
  };
}

export interface PlanBoundaryFromUsesResult {
  readonly ok: boolean;
  readonly faceIds: readonly string[];
  readonly totalAreaM2: number;
  readonly message: string;
}

/**
 * Computes the union of all `anvandningsomrade` faces in `graph` and creates/replaces
 * `planomrade` around their outer boundary ring(s).
 */
export function buildPlanBoundaryFromUseAreas(
  graph: PlanarGraph,
  minAreaM2 = 0.01,
): PlanBoundaryFromUsesResult {
  const useFaces = Array.from(graph.faces.values()).filter(
    (f) => f.layer === 'anvandningsomrade',
  );
  if (useFaces.length === 0) {
    return {
      ok: false,
      faceIds: [],
      totalAreaM2: 0,
      message: 'Det finns inga användningsområden att skapa plangräns runt.',
    };
  }

  const polys = useFaces.map((f) => toPcPolygon(f.outer, f.holes));
  let merged: PcMultiPolygon;
  try {
    merged = polygonClipping.union(polys[0], ...polys.slice(1));
  } catch {
    return {
      ok: false,
      faceIds: [],
      totalAreaM2: 0,
      message: 'Kunde inte beräkna sammanslagen yttre plangräns.',
    };
  }

  const validPolys = merged.filter((p) => p.length > 0 && multiAreaM2([p]) >= minAreaM2);
  if (validPolys.length === 0) {
    return {
      ok: false,
      faceIds: [],
      totalAreaM2: 0,
      message: 'Användningsområdena har för liten sammanlagd area.',
    };
  }

  const existingPlans = Array.from(graph.faces.values()).filter(
    (f) => f.layer === 'planomrade',
  );
  const preservedProps: FeatureProperties =
    existingPlans.length > 0 ? { ...existingPlans[0].properties } : {};
  for (const old of existingPlans) {
    graph.deleteFace(old.id);
  }

  const createdIds: string[] = [];
  let totalAreaM2 = 0;
  validPolys.forEach((poly, idx) => {
    const outer = ensureClosedRing(poly[0].map(([x, y]): Coord2D => [x, y]));
    const holes = poly
      .slice(1)
      .map((h) => ensureClosedRing(h.map(([x, y]): Coord2D => [x, y])))
      .filter((h) => Math.abs(signedRingArea(h)) >= minAreaM2);
    const props: FeatureProperties =
      idx === 0
        ? {
            ...preservedProps,
            objekt_uuid: propStrClean(preservedProps, 'objekt_uuid') || createUuid(),
          }
        : { ...preservedProps, objekt_uuid: createUuid() };
    const fid = graph.addFace('planomrade', outer, holes, props, 'planomradesgrans');
    createdIds.push(fid);
    totalAreaM2 += multiAreaM2([poly]);
  });

  return {
    ok: true,
    faceIds: createdIds,
    totalAreaM2,
    message:
      createdIds.length === 1
        ? `Plangräns skapad runt ritade ytor (${formatera(totalAreaM2, 1)} m²).`
        : `Plangräns skapad runt ${createdIds.length} delområden (${formatera(totalAreaM2, 1)} m²).`,
  };
}
