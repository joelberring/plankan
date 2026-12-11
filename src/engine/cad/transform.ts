/**
 * Transform: Move / Copy / Rotate / Mirror with full PlanarGraph precision.
 */

import { dist2D, GEOM_TOL_M, PlanarGraph } from '../topology';
import type { Coord2D, FeatureProperties } from '../types';
import { createUuid, ROLE_FOR_FACE } from './shared';

export type TransformSpec =
  | { readonly kind: 'translate'; readonly dx: number; readonly dy: number; readonly copy?: boolean }
  | { readonly kind: 'rotate'; readonly origin: Coord2D; readonly angleDeg: number; readonly copy?: boolean }
  | { readonly kind: 'mirror'; readonly lineA: Coord2D; readonly lineB: Coord2D; readonly copy?: boolean };

export interface TransformTarget {
  readonly kind: 'face' | 'edge' | 'point';
  readonly id: string;
}

export interface TransformResult {
  readonly ok: boolean;
  readonly newTarget?: TransformTarget;
  readonly message?: string;
}

export function transformCoord2D(pt: Coord2D, spec: TransformSpec): Coord2D {
  const [x, y] = pt;
  if (spec.kind === 'translate') {
    return [x + spec.dx, y + spec.dy];
  }
  if (spec.kind === 'rotate') {
    const rad = (spec.angleDeg * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const rx = x - spec.origin[0];
    const ry = y - spec.origin[1];
    return [
      spec.origin[0] + rx * cosR - ry * sinR,
      spec.origin[1] + rx * sinR + ry * cosR,
    ];
  }
  // Mirror across line (lineA, lineB)
  const dx = spec.lineB[0] - spec.lineA[0];
  const dy = spec.lineB[1] - spec.lineA[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) return [x, y];
  const vx = x - spec.lineA[0];
  const vy = y - spec.lineA[1];
  const t = (vx * dx + vy * dy) / lenSq;
  const projX = spec.lineA[0] + t * dx;
  const projY = spec.lineA[1] + t * dy;
  return [2 * projX - x, 2 * projY - y];
}

export function previewTransformedCoords(
  graph: PlanarGraph,
  target: TransformTarget,
  spec: TransformSpec,
): { readonly rings: Coord2D[][]; readonly lines: Coord2D[][]; readonly points: Coord2D[] } {
  if (target.kind === 'point') {
    const p = graph.points.get(target.id);
    return {
      rings: [],
      lines: [],
      points: p ? [transformCoord2D([p.x, p.y], spec)] : [],
    };
  }
  if (target.kind === 'edge') {
    const poly = graph.getEdgePolyline(target.id);
    return {
      rings: [],
      lines: poly.length >= 2 ? [poly.map((pt) => transformCoord2D(pt, spec))] : [],
      points: [],
    };
  }
  const face = graph.faces.get(target.id);
  if (!face) return { rings: [], lines: [], points: [] };
  return {
    rings: [
      face.outer.map((pt) => transformCoord2D(pt, spec)),
      ...face.holes.map((h) => h.map((pt) => transformCoord2D(pt, spec))),
    ],
    lines: [],
    points: [],
  };
}

export function transformGraphTarget(
  graph: PlanarGraph,
  target: TransformTarget,
  spec: TransformSpec,
): TransformResult {
  if (spec.kind === 'mirror') {
    if (dist2D(spec.lineA[0], spec.lineA[1], spec.lineB[0], spec.lineB[1]) <= 1e-6) {
      return { ok: false, message: 'Speglingslinjen måste ha två skilda punkter.' };
    }
  }

  const isCopy = Boolean(spec.copy);

  if (target.kind === 'point') {
    const pt = graph.points.get(target.id);
    if (!pt) return { ok: false, message: 'Punkten hittades inte.' };
    const [nx, ny] = transformCoord2D([pt.x, pt.y], spec);
    if (isCopy) {
      const nextProps = { ...pt.properties, objekt_uuid: createUuid() };
      const nid = graph.addPointFeature(pt.layer, nx, ny, nextProps);
      return { ok: true, newTarget: { kind: 'point', id: nid } };
    }
    graph.movePointFeature(pt.id, nx, ny);
    return { ok: true, newTarget: { kind: 'point', id: pt.id } };
  }

  if (target.kind === 'edge') {
    const edge = graph.edges.get(target.id);
    if (!edge) return { ok: false, message: 'Linjen hittades inte.' };
    const poly = graph.getEdgePolyline(edge.id);
    if (poly.length < 2) return { ok: false, message: 'Linjen har för få punkter.' };
    const nextPoly = poly.map((p) => transformCoord2D(p, spec));
    const nextProps: FeatureProperties = isCopy
      ? { ...edge.properties, objekt_uuid: createUuid() }
      : { ...edge.properties };
    // Transform arc center metadata if present
    if (
      typeof nextProps['arc_center_x'] === 'number' &&
      typeof nextProps['arc_center_y'] === 'number'
    ) {
      const [ncx, ncy] = transformCoord2D(
        [nextProps['arc_center_x'], nextProps['arc_center_y']],
        spec,
      );
      nextProps['arc_center_x'] = ncx;
      nextProps['arc_center_y'] = ncy;
    }

    const roles = [...edge.roles];
    if (!isCopy) {
      const usedByFace = Array.from(graph.faces.values()).some((f) => f.edgeIds.includes(edge.id));
      if (usedByFace) {
        return {
          ok: false,
          message: 'Kanten tillhör en yta — välj ytan eller använd Kopiera.',
        };
      }
      graph.deleteEdge(edge.id);
    }
    const ids = graph.addEdge(nextPoly, roles, nextProps, {
      snapTolM: GEOM_TOL_M,
      autoNodeIntersections: true,
    });
    if (ids.length === 0) return { ok: false, message: 'Kunde inte skapa transformerad linje.' };
    return { ok: true, newTarget: { kind: 'edge', id: ids[0] } };
  }

  // Face transform
  const face = graph.faces.get(target.id);
  if (!face) return { ok: false, message: 'Ytan hittades inte.' };
  const role = ROLE_FOR_FACE[face.layer];
  const nextOuter = face.outer.map((p) => transformCoord2D(p, spec));
  const nextHoles = face.holes.map((h) => h.map((p) => transformCoord2D(p, spec)));
  const nextProps: FeatureProperties = isCopy
    ? { ...face.properties, objekt_uuid: createUuid() }
    : { ...face.properties };

  if (!isCopy) {
    const oldEdgeIds = [...face.edgeIds];
    graph.deleteFace(face.id);
    const stillUsed = new Set<string>();
    for (const f of graph.faces.values()) {
      for (const eid of f.edgeIds) stillUsed.add(eid);
    }
    for (const eid of oldEdgeIds) {
      if (stillUsed.has(eid)) continue;
      const e = graph.edges.get(eid);
      if (e && !e.roles.includes('egenskapslinje')) {
        graph.deleteEdge(eid);
      }
    }
  }

  const newFaceId = graph.addFace(face.layer, nextOuter, nextHoles, nextProps, role);
  return { ok: true, newTarget: { kind: 'face', id: newFaceId } };
}
