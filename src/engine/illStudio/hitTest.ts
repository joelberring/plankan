/**
 * Geometric hit-testing and feature extraction helpers for Illustrationsplan Studio.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import { pointInPolygon2D, pointToPolygonDistance2D } from '../envelope3d';
import type { Coord2D, EngineFeature } from '../types';
import {
  STUDIO_AREA_MATERIALS,
  type IllustrationStudioDocument,
  type StudioAreaItem,
  type StudioSelectionHit,
  type StudioTextItem,
} from './types';

function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const ex = px - qx;
  const ey = py - qy;
  return ex * ex + ey * ey;
}

function pointToPolylineDistance(
  px: number,
  py: number,
  pts: readonly Coord2D[],
): number {
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]);
  let bestSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = pointToSegmentDistanceSq(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

function closeRing(ring: readonly Coord2D[]): Coord2D[] {
  if (ring.length < 3) return [];
  const out: Coord2D[] = ring.map(([x, y]): Coord2D => [x, y]);
  const first = out[0];
  const last = out[out.length - 1];
  if (Math.hypot(last[0] - first[0], last[1] - first[1]) > 1e-9) {
    out.push([first[0], first[1]]);
  }
  return out.length >= 4 ? out : [];
}

function hitTestTextItem(
  item: StudioTextItem,
  worldX: number,
  worldY: number,
  tolM: number,
): number | null {
  const halfHeight = Math.max(tolM, item.fontSizePt * 0.22);
  const halfWidth = Math.max(halfHeight, Math.min(24, item.text.length * item.fontSizePt * 0.11) + tolM * 0.5);
  const rad = -(item.rotationDeg * Math.PI) / 180.0;
  const dx = worldX - item.x;
  const dy = worldY - item.y;
  const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
  const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
  if (Math.abs(localX) <= halfWidth && Math.abs(localY) <= halfHeight) {
    return Math.hypot(dx, dy);
  }
  return null;
}

/**
 * Performs exact geometric hit-testing across all 5 studio categories in visual stack order:
 * `text` -> `detail` -> `tree` -> `line` -> `area`.
 */
export function hitTestStudioItem(
  doc: IllustrationStudioDocument,
  worldX: number,
  worldY: number,
  tolM: number,
): StudioSelectionHit | null {
  const tol = Number.isFinite(tolM) ? Math.max(0.05, tolM) : 1.0;

  let bestText: StudioSelectionHit | null = null;
  for (let i = doc.texts.length - 1; i >= 0; i--) {
    const t = doc.texts[i];
    const dist = hitTestTextItem(t, worldX, worldY, tol);
    if (dist !== null && (!bestText || dist < bestText.distanceM)) {
      bestText = { kind: 'text', id: t.id, distanceM: dist };
    }
  }
  if (bestText) return bestText;

  let bestDetail: StudioSelectionHit | null = null;
  for (let i = doc.details.length - 1; i >= 0; i--) {
    const d = doc.details[i];
    const dist = Math.hypot(worldX - d.x, worldY - d.y);
    const radius = Math.max(tol, (d.scale ?? 1.0) * 1.4);
    if (dist <= radius && (!bestDetail || dist < bestDetail.distanceM)) {
      bestDetail = { kind: 'detail', id: d.id, distanceM: dist };
    }
  }
  if (bestDetail) return bestDetail;

  let bestTree: StudioSelectionHit | null = null;
  for (let i = doc.trees.length - 1; i >= 0; i--) {
    const tr = doc.trees[i];
    const dist = Math.hypot(worldX - tr.x, worldY - tr.y);
    if (dist <= tr.radiusM + tol) {
      const edgeDist = Math.max(0, dist - tr.radiusM);
      if (!bestTree || edgeDist < bestTree.distanceM) {
        bestTree = { kind: 'tree', id: tr.id, distanceM: edgeDist };
      }
    }
  }
  if (bestTree) return bestTree;

  let bestLine: StudioSelectionHit | null = null;
  for (let i = doc.lines.length - 1; i >= 0; i--) {
    const ln = doc.lines[i];
    const dist = pointToPolylineDistance(worldX, worldY, ln.points);
    const threshold = Math.max(tol, (ln.widthM ?? 0) * 0.5 + tol * 0.5);
    if (dist <= threshold && (!bestLine || dist < bestLine.distanceM)) {
      bestLine = { kind: 'line', id: ln.id, distanceM: dist };
    }
  }
  if (bestLine) return bestLine;

  let bestArea: StudioSelectionHit | null = null;
  for (let i = doc.areas.length - 1; i >= 0; i--) {
    const ar = doc.areas[i];
    const closed = closeRing(ar.ring);
    if (closed.length < 4) continue;
    const poly: PcPolygon = [closed.map(([x, y]) => [x, y])];
    if (pointInPolygon2D(worldX, worldY, poly)) {
      return { kind: 'area', id: ar.id, distanceM: 0 };
    }
    const dist = pointToPolygonDistance2D(worldX, worldY, poly);
    if (dist <= tol && (!bestArea || dist < bestArea.distanceM)) {
      bestArea = { kind: 'area', id: ar.id, distanceM: dist };
    }
  }
  return bestArea;
}

export function listAllStudioFeatureIds(doc: IllustrationStudioDocument): string[] {
  return [
    ...doc.trees.map((t) => t.id),
    ...doc.areas.map((a) => a.id),
    ...doc.lines.map((l) => l.id),
    ...doc.texts.map((x) => x.id),
    ...doc.details.map((d) => d.id),
  ];
}

export function extractStudioAreaRingAsEngineFeature(
  area: StudioAreaItem,
): EngineFeature {
  const closed = closeRing(area.ring);
  return {
    fid: null,
    geometry:
      closed.length >= 4
        ? {
            type: 'Polygon',
            coordinates: [closed],
          }
        : null,
    properties: {
      id: area.id,
      material: area.material,
      hatch: area.hatch,
      label: area.label ?? STUDIO_AREA_MATERIALS[area.material].label,
    },
  };
}
