/**
 * Pure TypeScript CAD/GIS topology repair engine for Swedish detaljplan projects (R1.6).
 *
 * - Snaps micro-nodes and boundary gaps <= `snapGapTolM` (default 0.05 m)
 * - Clips overlapping `anvandningsomrade` polygons (preserving vertically distinct
 *   `vertikal_avgransning_min` / `vertikal_avgransning_max` layers)
 * - Clips or fills gaps against `planomrade` and removes slivers < `minSliverAreaM2`
 * - Keeps `egenskapsomrade`, `egenskapslinje`, `egenskapspunkt`, and spatial
 *   `administrativ_bestammelse` inside `planomrade`
 * - Never touches `illustration_*` or `byggratt_3d`
 * - Synchronizes `planbestammelser` 1-to-1 via `applySyncedPlanbestammelser`
 */

import polygonClipping, {
  type MultiPolygon as PcMultiPolygon,
  type Pair as PcPair,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import RBush from 'rbush';
import { BoverketCatalog } from './catalog';
import { applySyncedPlanbestammelser } from './schema';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  MultiLineString2D,
  MultiPolygon2D,
  PlanLayersMap,
  PlanProject,
  Polygon2D,
  Ring2D,
} from './types';

export interface TopologyRepairOptions {
  readonly snapGapTolM?: number; // default 0.05
  readonly minSliverAreaM2?: number; // default 0.05
  readonly fillSmallGaps?: boolean; // default true
}

export interface TopologyRepairResult {
  readonly project: PlanProject;
  readonly snappedNodes: number;
  readonly clippedOverlaps: number;
  readonly filledGaps: number;
  readonly removedSlivers: number;
  readonly summaryLines: readonly string[];
}

interface NodeClusterItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  x: number;
  y: number;
  isPlan: boolean;
}

interface SegItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  isPlan: boolean;
  sourceKey: string;
}

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { readonly dist: number; readonly x: number; readonly y: number; readonly t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    return { dist: Math.hypot(px - ax, py - ay), x: ax, y: ay, t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { dist: Math.hypot(px - x, py - y), x, y, t };
}

function ringSignedArea(ring: readonly PcPair[]): number {
  if (ring.length < 3) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0] - x0;
    const ay = ring[i][1] - y0;
    const bx = ring[i + 1][0] - x0;
    const by = ring[i + 1][1] - y0;
    sum += ax * by - bx * ay;
  }
  const last = ring[ring.length - 1];
  if (last[0] !== ring[0][0] || last[1] !== ring[0][1]) {
    sum += (last[0] - x0) * (ring[0][1] - y0) - (ring[0][0] - x0) * (last[1] - y0);
  }
  return 0.5 * sum;
}

function pcPolygonArea(poly: PcPolygon): number {
  if (poly.length === 0) return 0;
  let area = Math.abs(ringSignedArea(poly[0]));
  for (let i = 1; i < poly.length; i++) {
    area -= Math.abs(ringSignedArea(poly[i]));
  }
  return Math.max(0, area);
}

function pcMultiPolygonArea(mp: PcMultiPolygon): number {
  let total = 0;
  for (const poly of mp) total += pcPolygonArea(poly);
  return total;
}

function cleanRing(coords: readonly (readonly number[])[], forceCCW: boolean): PcRing {
  const out: PcPair[] = [];
  for (const c of coords) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const prev = out[out.length - 1];
    if (!prev || dist(prev[0], prev[1], c[0], c[1]) > 1e-9) {
      out.push([c[0], c[1]]);
    }
  }
  while (out.length >= 2 && dist(out[0][0], out[0][1], out[out.length - 1][0], out[out.length - 1][1]) <= 1e-9) {
    out.pop();
  }
  if (out.length < 3) return [];
  out.push([out[0][0], out[0][1]]);
  const area = ringSignedArea(out);
  if (forceCCW && area < 0) out.reverse();
  else if (!forceCCW && area > 0) out.reverse();
  return out;
}

function toPcMultiPolygon(geom: EngineGeometry | null): PcMultiPolygon {
  if (!geom) return [];
  const rawPolys: Array<readonly (readonly (readonly number[])[])[]> = [];
  if (geom.type === 'Polygon') {
    rawPolys.push(geom.coordinates);
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const p of geom.coordinates) rawPolys.push(p);
  } else if (geom.type === 'GeometryCollection') {
    const out: PcMultiPolygon = [];
    for (const sub of geom.geometries) out.push(...toPcMultiPolygon(sub));
    return out;
  }

  const out: PcMultiPolygon = [];
  for (const poly of rawPolys) {
    if (poly.length === 0) continue;
    const outer = cleanRing(poly[0], true);
    if (outer.length < 4 || Math.abs(ringSignedArea(outer)) <= 1e-8) continue;
    const holes: PcRing[] = [];
    for (let i = 1; i < poly.length; i++) {
      const h = cleanRing(poly[i], false);
      if (h.length >= 4 && Math.abs(ringSignedArea(h)) > 1e-8) holes.push(h);
    }
    const candidate: PcPolygon = [outer, ...holes];
    if (pcPolygonArea(candidate) > 1e-8) {
      out.push(candidate);
    }
  }
  return out;
}

function sanitizePcMultiPolygon(mp: PcMultiPolygon): PcMultiPolygon {
  const out: PcMultiPolygon = [];
  for (const poly of mp) {
    if (poly.length === 0) continue;
    const outer = cleanRing(poly[0], true);
    if (outer.length < 4 || Math.abs(ringSignedArea(outer)) <= 1e-8) continue;
    const holes: PcRing[] = [];
    for (let i = 1; i < poly.length; i++) {
      const h = cleanRing(poly[i], false);
      if (h.length >= 4 && Math.abs(ringSignedArea(h)) > 1e-8) holes.push(h);
    }
    const cleaned: PcPolygon = [outer, ...holes];
    if (pcPolygonArea(cleaned) > 1e-8) {
      out.push(cleaned);
    }
  }
  if (out.length === 0) return [];
  try {
    return polygonClipping.union(out[0], ...out.slice(1)).filter((p) => pcPolygonArea(p) > 1e-8);
  } catch {
    return out;
  }
}

function pcToEngineMultiPolygon(mp: PcMultiPolygon): EngineGeometry {
  const polys: Polygon2D[] = mp.map((poly) =>
    poly.map((ring) => ring.map(([x, y]): Coord2D => [x, y]) as Ring2D),
  );
  return {
    type: 'MultiPolygon',
    coordinates: polys as MultiPolygon2D,
  };
}

function extractLines2D(geom: EngineGeometry | null): Coord2D[][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map(([x, y]): Coord2D => [x, y])];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((l) => l.map(([x, y]): Coord2D => [x, y]));
  }
  if (geom.type === 'GeometryCollection') {
    const out: Coord2D[][] = [];
    for (const sub of geom.geometries) out.push(...extractLines2D(sub));
    return out;
  }
  return [];
}

function hasNonOverlappingVerticalBounds(
  propsA: FeatureProperties,
  propsB: FeatureProperties,
): boolean {
  const minA = propsA.vertikal_avgransning_min;
  const maxA = propsA.vertikal_avgransning_max;
  const minB = propsB.vertikal_avgransning_min;
  const maxB = propsB.vertikal_avgransning_max;

  const hasA = (minA !== null && minA !== undefined) || (maxA !== null && maxA !== undefined);
  const hasB = (minB !== null && minB !== undefined) || (maxB !== null && maxB !== undefined);
  if (!hasA || !hasB) return false;

  const loA = minA !== null && minA !== undefined ? Number(minA) : -Infinity;
  const hiA = maxA !== null && maxA !== undefined ? Number(maxA) : Infinity;
  const loB = minB !== null && minB !== undefined ? Number(minB) : -Infinity;
  const hiB = maxB !== null && maxB !== undefined ? Number(maxB) : Infinity;

  if (!Number.isFinite(loA) && loA !== -Infinity) return false;
  if (!Number.isFinite(hiA) && hiA !== Infinity) return false;
  if (!Number.isFinite(loB) && loB !== -Infinity) return false;
  if (!Number.isFinite(hiB) && hiB !== Infinity) return false;
  if (loA > hiA || loB > hiB) return false;
  return hiA <= loB || hiB <= loA;
}

function pcUnionList(mps: readonly PcMultiPolygon[]): PcMultiPolygon {
  const valid = mps.filter((m) => m.length > 0);
  if (valid.length === 0) return [];
  if (valid.length === 1) return valid[0];
  try {
    return polygonClipping.union(valid[0], ...valid.slice(1));
  } catch {
    return valid.flat();
  }
}

function safePcDifference(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0) return [];
  if (b.length === 0) return a;
  try {
    return polygonClipping.difference(a, b);
  } catch {
    return [];
  }
}

function safePcIntersection(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0 || b.length === 0) return [];
  try {
    return polygonClipping.intersection(a, b);
  } catch {
    return [];
  }
}

function safePcUnion(a: PcMultiPolygon, b: PcMultiPolygon): PcMultiPolygon {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  try {
    return polygonClipping.union(a, b);
  } catch {
    return [...a, ...b];
  }
}

function pointInRing(px: number, py: number, ring: readonly PcPair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPolygon(px: number, py: number, poly: PcPolygon): boolean {
  if (poly.length === 0 || !pointInRing(px, py, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing(px, py, poly[i])) return false;
  }
  return true;
}

function pointInMultiPolygon(px: number, py: number, mp: PcMultiPolygon): boolean {
  return mp.some((p) => pointInPolygon(px, py, p));
}

function nearestPointOnMultiPolygonBoundary(
  px: number,
  py: number,
  mp: PcMultiPolygon,
): { readonly dist: number; readonly x: number; readonly y: number } {
  let bestDist = Infinity;
  let bestX = px;
  let bestY = py;
  for (const poly of mp) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const res = closestPointOnSegment(
          px,
          py,
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (res.dist < bestDist) {
          bestDist = res.dist;
          bestX = res.x;
          bestY = res.y;
        }
      }
    }
  }
  return { dist: bestDist, x: bestX, y: bestY };
}

function pointInOrOnMultiPolygon(px: number, py: number, mp: PcMultiPolygon, tol = 1e-6): boolean {
  if (pointInMultiPolygon(px, py, mp)) return true;
  return nearestPointOnMultiPolygonBoundary(px, py, mp).dist <= tol;
}

function clipLineSegmentsToMultiPolygon(
  lines: readonly (readonly Coord2D[])[],
  mp: PcMultiPolygon,
): { readonly clipped: Coord2D[][]; readonly modified: boolean } {
  const out: Coord2D[][] = [];
  let modified = false;

  for (const line of lines) {
    if (line.length < 2) {
      if (line.length > 0) modified = true;
      continue;
    }
    let activeChain: Coord2D[] = [];

    const flushChain = (): void => {
      if (activeChain.length >= 2) {
        let len = 0;
        for (let k = 0; k < activeChain.length - 1; k++) {
          len += dist(activeChain[k][0], activeChain[k][1], activeChain[k + 1][0], activeChain[k + 1][1]);
        }
        if (len > 1e-4) {
          out.push(activeChain);
        }
      }
      activeChain = [];
    };

    for (let i = 0; i < line.length - 1; i++) {
      const ax = line[i][0];
      const ay = line[i][1];
      const bx = line[i + 1][0];
      const by = line[i + 1][1];
      const rx = bx - ax;
      const ry = by - ay;
      const segLen = Math.hypot(rx, ry);
      if (segLen <= 1e-9) continue;

      const tValues: number[] = [0, 1];
      for (const poly of mp) {
        for (const ring of poly) {
          for (let k = 0; k < ring.length - 1; k++) {
            const cx = ring[k][0];
            const cy = ring[k][1];
            const dx = ring[k + 1][0];
            const dy = ring[k + 1][1];
            const sx = dx - cx;
            const sy = dy - cy;
            const denom = rx * sy - ry * sx;
            const qx = cx - ax;
            const qy = cy - ay;
            if (Math.abs(denom) > 1e-12) {
              const t = (qx * sy - qy * sx) / denom;
              const u = (qx * ry - qy * rx) / denom;
              if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
                tValues.push(t);
              }
            } else {
              const lenSq = rx * rx + ry * ry;
              for (const [px, py] of [[cx, cy], [dx, dy]] as const) {
                const tProj = ((px - ax) * rx + (py - ay) * ry) / lenSq;
                if (tProj > 1e-9 && tProj < 1 - 1e-9) {
                  const perp = Math.abs((px - ax) * ry - (py - ay) * rx) / segLen;
                  if (perp <= 1e-7) tValues.push(tProj);
                }
              }
            }
          }
        }
      }

      tValues.sort((u, v) => u - v);
      const uniqT: number[] = [tValues[0]];
      for (let ti = 1; ti < tValues.length; ti++) {
        if (tValues[ti] - uniqT[uniqT.length - 1] > 1e-9) {
          uniqT.push(tValues[ti]);
        }
      }

      for (let ti = 0; ti < uniqT.length - 1; ti++) {
        const t0 = uniqT[ti];
        const t1 = uniqT[ti + 1];
        if (segLen * (t1 - t0) <= 1e-6) continue;
        const tMid = 0.5 * (t0 + t1);
        const mx = ax + tMid * rx;
        const my = ay + tMid * ry;
        if (pointInOrOnMultiPolygon(mx, my, mp, 1e-4)) {
          const p0: Coord2D = [ax + t0 * rx, ay + t0 * ry];
          const p1: Coord2D = [ax + t1 * rx, ay + t1 * ry];
          if (activeChain.length === 0) {
            activeChain.push(p0, p1);
          } else {
            const last = activeChain[activeChain.length - 1];
            if (dist(last[0], last[1], p0[0], p0[1]) <= 1e-5) {
              activeChain.push(p1);
            } else {
              flushChain();
              activeChain.push(p0, p1);
            }
          }
        } else {
          modified = true;
          flushChain();
        }
      }
    }
    flushChain();
  }

  return { clipped: out, modified };
}

function sharedBoundaryScore(gap: PcPolygon, neighbor: PcMultiPolygon): { sharedLen: number; minDist: number } {
  let sharedLen = 0;
  let minDist = Infinity;

  for (const ringG of gap) {
    for (let i = 0; i < ringG.length - 1; i++) {
      const gx0 = ringG[i][0];
      const gy0 = ringG[i][1];
      const gx1 = ringG[i + 1][0];
      const gy1 = ringG[i + 1][1];
      const segLen = dist(gx0, gy0, gx1, gy1);
      if (segLen <= 1e-9) continue;
      const midX = 0.5 * (gx0 + gx1);
      const midY = 0.5 * (gy0 + gy1);
      const nearMid = nearestPointOnMultiPolygonBoundary(midX, midY, neighbor);
      if (nearMid.dist < minDist) minDist = nearMid.dist;
      const nearA = nearestPointOnMultiPolygonBoundary(gx0, gy0, neighbor);
      const nearB = nearestPointOnMultiPolygonBoundary(gx1, gy1, neighbor);
      if (nearA.dist < minDist) minDist = nearA.dist;
      if (nearB.dist < minDist) minDist = nearB.dist;
      if (nearMid.dist <= 1e-3 && (nearA.dist <= 1e-3 || nearB.dist <= 1e-3)) {
        sharedLen += segLen;
      }
    }
  }
  return { sharedLen, minDist };
}

function mapCoordsInGeometry(
  geom: EngineGeometry | null,
  mapPt: (x: number, y: number) => Coord2D,
): EngineGeometry | null {
  if (!geom) return null;
  switch (geom.type) {
    case 'Point': {
      const [nx, ny] = mapPt(geom.coordinates[0], geom.coordinates[1]);
      return geom.coordinates.length >= 3
        ? { type: 'Point', coordinates: [nx, ny, geom.coordinates[2] ?? 0] }
        : { type: 'Point', coordinates: [nx, ny] };
    }
    case 'MultiPoint':
      return {
        type: 'MultiPoint',
        coordinates: geom.coordinates.map((c) => {
          const [nx, ny] = mapPt(c[0], c[1]);
          return c.length >= 3 ? ([nx, ny, c[2] ?? 0] as const) : ([nx, ny] as const);
        }),
      };
    case 'LineString':
      return {
        type: 'LineString',
        coordinates: geom.coordinates.map((c) => {
          const [nx, ny] = mapPt(c[0], c[1]);
          return c.length >= 3 ? ([nx, ny, c[2] ?? 0] as const) : ([nx, ny] as const);
        }),
      };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) =>
          line.map((c) => mapPt(c[0], c[1])),
        ) as MultiLineString2D,
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) =>
          ring.map((c) => mapPt(c[0], c[1])),
        ) as Polygon2D,
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((c) => mapPt(c[0], c[1]))),
        ) as MultiPolygon2D,
      };
    case 'MultiPolygonZ':
      return {
        type: 'MultiPolygonZ',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) =>
            ring.map((c) => {
              const [nx, ny] = mapPt(c[0], c[1]);
              return [nx, ny, c[2]] as const;
            }),
          ),
        ),
      };
    case 'GeometryCollection':
      return {
        type: 'GeometryCollection',
        geometries: geom.geometries
          .map((sub) => mapCoordsInGeometry(sub, mapPt))
          .filter((g): g is EngineGeometry => g !== null),
      };
  }
}

function collectCoordsFromGeometry(geom: EngineGeometry | null, out: Coord2D[]): void {
  if (!geom) return;
  switch (geom.type) {
    case 'Point':
      out.push([geom.coordinates[0], geom.coordinates[1]]);
      break;
    case 'MultiPoint':
    case 'LineString':
      for (const c of geom.coordinates) out.push([c[0], c[1]]);
      break;
    case 'MultiLineString':
      for (const line of geom.coordinates) {
        for (const c of line) out.push([c[0], c[1]]);
      }
      break;
    case 'Polygon':
      for (const ring of geom.coordinates) {
        for (const c of ring) out.push([c[0], c[1]]);
      }
      break;
    case 'MultiPolygon':
    case 'MultiPolygonZ':
      for (const poly of geom.coordinates) {
        for (const ring of poly) {
          for (const c of ring) out.push([c[0], c[1]]);
        }
      }
      break;
    case 'GeometryCollection':
      for (const sub of geom.geometries) collectCoordsFromGeometry(sub, out);
      break;
  }
}

function cloneFeature(feat: EngineFeature): EngineFeature {
  return {
    fid: feat.fid,
    geometry: feat.geometry,
    properties: { ...feat.properties },
  };
}

function cloneLayers(layers: PlanLayersMap): PlanLayersMap {
  return {
    planomrade: layers.planomrade.map(cloneFeature),
    anvandningsomrade: layers.anvandningsomrade.map(cloneFeature),
    egenskapsomrade: layers.egenskapsomrade.map(cloneFeature),
    egenskapslinje: layers.egenskapslinje.map(cloneFeature),
    egenskapspunkt: layers.egenskapspunkt.map(cloneFeature),
    administrativ_bestammelse: layers.administrativ_bestammelse.map(cloneFeature),
    planbestammelser: layers.planbestammelser.map(cloneFeature),
    // Never touch illustration_* or byggratt_3d
    illustration_yta: layers.illustration_yta.map(cloneFeature),
    illustration_linje: layers.illustration_linje.map(cloneFeature),
    illustration_punkt: layers.illustration_punkt.map(cloneFeature),
    byggratt_3d: layers.byggratt_3d.map(cloneFeature),
  };
}

export function repairPlanTopology(
  project: PlanProject,
  opts?: TopologyRepairOptions,
): TopologyRepairResult {
  const snapGapTolM = Math.max(0, opts?.snapGapTolM ?? 0.05);
  const minSliverAreaM2 = Math.max(1e-6, opts?.minSliverAreaM2 ?? 0.05);
  const fillSmallGaps = opts?.fillSmallGaps !== false;

  const layers = cloneLayers(project.layers);
  const catalog = BoverketCatalog.load();

  let snappedNodes = 0;
  let clippedOverlaps = 0;
  let filledGaps = 0;
  let removedSlivers = 0;

  // 1. Vertex-to-vertex & vertex-to-segment snapping (<= snapGapTolM)
  if (snapGapTolM > 0) {
    const clusterTree = new RBush<NodeClusterItem>();
    const registerLayerVertices = (feats: readonly EngineFeature[], isPlan: boolean): void => {
      const pts: Coord2D[] = [];
      for (const f of feats) collectCoordsFromGeometry(f.geometry, pts);
      for (const [x, y] of pts) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const cands = clusterTree.search({
          minX: x - snapGapTolM,
          minY: y - snapGapTolM,
          maxX: x + snapGapTolM,
          maxY: y + snapGapTolM,
        });
        let found = false;
        for (const c of cands) {
          if (dist(x, y, c.x, c.y) <= snapGapTolM) {
            found = true;
            break;
          }
        }
        if (!found) {
          clusterTree.insert({ minX: x, minY: y, maxX: x, maxY: y, x, y, isPlan });
        }
      }
    };

    registerLayerVertices(layers.planomrade, true);
    registerLayerVertices(layers.anvandningsomrade, false);
    registerLayerVertices(layers.egenskapsomrade, false);
    registerLayerVertices(layers.egenskapslinje, false);
    registerLayerVertices(layers.egenskapspunkt, false);
    registerLayerVertices(layers.administrativ_bestammelse, false);

    const snapToCluster = (x: number, y: number, selfIsPlan: boolean): Coord2D => {
      const cands = clusterTree.search({
        minX: x - snapGapTolM,
        minY: y - snapGapTolM,
        maxX: x + snapGapTolM,
        maxY: y + snapGapTolM,
      });
      let bestPlan: NodeClusterItem | null = null;
      let bestPlanD = snapGapTolM + 1e-12;
      let bestOther: NodeClusterItem | null = null;
      let bestOtherD = snapGapTolM + 1e-12;
      for (const c of cands) {
        const d = dist(x, y, c.x, c.y);
        if (d > snapGapTolM) continue;
        if (c.isPlan) {
          if (d < bestPlanD) {
            bestPlanD = d;
            bestPlan = c;
          }
        } else if (!selfIsPlan && d < bestOtherD) {
          bestOtherD = d;
          bestOther = c;
        }
      }
      const best = bestPlan ?? bestOther;
      const bestD = bestPlan ? bestPlanD : bestOtherD;
      if (best && bestD > 1e-9) {
        snappedNodes += 1;
        return [best.x, best.y];
      }
      return best ? [best.x, best.y] : [x, y];
    };

    const applyVertexSnap = (feats: EngineFeature[], selfIsPlan: boolean): void => {
      for (let i = 0; i < feats.length; i++) {
        if (!feats[i].geometry) continue;
        feats[i] = {
          ...feats[i],
          geometry: mapCoordsInGeometry(feats[i].geometry, (x, y) => snapToCluster(x, y, selfIsPlan)),
        };
      }
    };

    applyVertexSnap(layers.planomrade, true);
    applyVertexSnap(layers.anvandningsomrade, false);
    applyVertexSnap(layers.egenskapsomrade, false);
    applyVertexSnap(layers.egenskapslinje, false);
    applyVertexSnap(layers.egenskapspunkt, false);
    applyVertexSnap(layers.administrativ_bestammelse, false);

    // Segment projection snap onto planomrade & anvandningsomrade boundaries
    const segTree = new RBush<SegItem>();
    const addPolygonSegs = (
      feats: readonly EngineFeature[],
      isPlan: boolean,
      layerTag: string,
    ): void => {
      for (let fi = 0; fi < feats.length; fi++) {
        const sourceKey = `${layerTag}:${fi}`;
        for (const poly of toPcMultiPolygon(feats[fi].geometry)) {
          for (const ring of poly) {
            for (let i = 0; i < ring.length - 1; i++) {
              const ax = ring[i][0];
              const ay = ring[i][1];
              const bx = ring[i + 1][0];
              const by = ring[i + 1][1];
              if (dist(ax, ay, bx, by) <= 1e-9) continue;
              segTree.insert({
                minX: Math.min(ax, bx),
                minY: Math.min(ay, by),
                maxX: Math.max(ax, bx),
                maxY: Math.max(ay, by),
                ax,
                ay,
                bx,
                by,
                isPlan,
                sourceKey,
              });
            }
          }
        }
      }
    };
    addPolygonSegs(layers.planomrade, true, 'plan');
    addPolygonSegs(layers.anvandningsomrade, false, 'anv');

    const snapToSeg = (x: number, y: number, currentSourceKey: string): Coord2D => {
      const cands = segTree.search({
        minX: x - snapGapTolM,
        minY: y - snapGapTolM,
        maxX: x + snapGapTolM,
        maxY: y + snapGapTolM,
      });
      let bestPlan: { dist: number; x: number; y: number } | null = null;
      let bestOther: { dist: number; x: number; y: number } | null = null;
      let onOtherBoundary = false;

      for (const s of cands) {
        if (!s.isPlan && s.sourceKey === currentSourceKey) {
          continue; // Never short-circuit on own segments
        }
        const res = closestPointOnSegment(x, y, s.ax, s.ay, s.bx, s.by);
        if (s.isPlan) {
          if (res.dist <= 1e-9) {
            return [x, y]; // Already exact on planomrade boundary
          }
          if (res.dist <= snapGapTolM) {
            if (!bestPlan || res.dist < bestPlan.dist) bestPlan = res;
          }
        } else {
          if (dist(x, y, s.ax, s.ay) <= 1e-9 || dist(x, y, s.bx, s.by) <= 1e-9 || res.dist <= 1e-9) {
            onOtherBoundary = true;
            continue;
          }
          if (res.dist <= snapGapTolM) {
            if (!bestOther || res.dist < bestOther.dist) bestOther = res;
          }
        }
      }
      const chosen = bestPlan ?? (onOtherBoundary ? null : bestOther);
      if (chosen) {
        snappedNodes += 1;
        return [chosen.x, chosen.y];
      }
      return [x, y];
    };

    const applySegSnap = (feats: EngineFeature[], layerTag: string): void => {
      for (let i = 0; i < feats.length; i++) {
        if (!feats[i].geometry) continue;
        const sourceKey = `${layerTag}:${i}`;
        feats[i] = {
          ...feats[i],
          geometry: mapCoordsInGeometry(feats[i].geometry, (x, y) => snapToSeg(x, y, sourceKey)),
        };
      }
    };

    applySegSnap(layers.anvandningsomrade, 'anv');
    applySegSnap(layers.egenskapsomrade, 'eg');
    applySegSnap(layers.egenskapslinje, 'egl');
    applySegSnap(layers.egenskapspunkt, 'egp');
    applySegSnap(layers.administrativ_bestammelse, 'adm');
  }

  // Sanitize planomrade polygons
  const planMps: PcMultiPolygon[] = [];
  for (let i = 0; i < layers.planomrade.length; i++) {
    const cleanMp = sanitizePcMultiPolygon(toPcMultiPolygon(layers.planomrade[i].geometry));
    if (cleanMp.length > 0) {
      planMps.push(cleanMp);
      layers.planomrade[i] = {
        ...layers.planomrade[i],
        geometry: pcToEngineMultiPolygon(cleanMp),
      };
    }
  }
  const planUnion = pcUnionList(planMps);
  const planArea = pcMultiPolygonArea(planUnion);

  if (planUnion.length === 0 || planArea <= 1e-6) {
    // Still strip slivers < minSliverAreaM2 and sync planbestammelser
    const filterSlivers = (feats: EngineFeature[]): EngineFeature[] => {
      const kept: EngineFeature[] = [];
      for (const f of feats) {
        const mp = sanitizePcMultiPolygon(toPcMultiPolygon(f.geometry));
        const big = mp.filter((p) => {
          if (pcPolygonArea(p) < minSliverAreaM2) {
            removedSlivers += 1;
            return false;
          }
          return true;
        });
        if (big.length > 0) {
          kept.push({ ...f, fid: kept.length + 1, geometry: pcToEngineMultiPolygon(big) });
        }
      }
      return kept;
    };
    layers.anvandningsomrade = filterSlivers(layers.anvandningsomrade);
    layers.egenskapsomrade = filterSlivers(layers.egenskapsomrade);
    applySyncedPlanbestammelser(layers, catalog);
    return {
      project: { crs: project.crs, metadata: project.metadata, layers },
      snappedNodes,
      clippedOverlaps,
      filledGaps,
      removedSlivers,
      summaryLines: [
        `Snappade noder/punkter: ${snappedNodes}`,
        `Borttagna smala rester (< ${minSliverAreaM2} m²): ${removedSlivers}`,
        'Varning: Planområde saknas — klippning och luckfyllnad mot plangräns hoppades över.',
      ],
    };
  }

  // 2. Clip anvandningsomrade to planUnion, remove slivers, resolve 2D overlaps (respecting vertical separation)
  const acceptedAnv: Array<{ feat: EngineFeature; mp: PcMultiPolygon }> = [];

  for (const feat of layers.anvandningsomrade) {
    let mp = sanitizePcMultiPolygon(toPcMultiPolygon(feat.geometry));
    if (mp.length === 0) continue;

    // Clip to planomrade
    const outsidePlan = safePcDifference(mp, planUnion);
    if (pcMultiPolygonArea(outsidePlan) > 1e-6) {
      clippedOverlaps += 1;
    }
    mp = sanitizePcMultiPolygon(safePcIntersection(mp, planUnion));

    // Drop slivers < minSliverAreaM2
    const sized: PcMultiPolygon = [];
    for (const p of mp) {
      if (pcPolygonArea(p) < minSliverAreaM2) {
        removedSlivers += 1;
      } else {
        sized.push(p);
      }
    }
    mp = sized;
    if (mp.length === 0) continue;

    // Clip against earlier accepted anvandningsomrade whose vertical range overlaps
    const blockers: PcMultiPolygon[] = [];
    for (const prev of acceptedAnv) {
      if (!hasNonOverlappingVerticalBounds(feat.properties, prev.feat.properties)) {
        blockers.push(prev.mp);
      }
    }
    if (blockers.length > 0) {
      const blockerUnion = pcUnionList(blockers);
      const inter = safePcIntersection(mp, blockerUnion);
      if (pcMultiPolygonArea(inter) > 1e-6) {
        clippedOverlaps += 1;
        const diff = sanitizePcMultiPolygon(safePcDifference(mp, blockerUnion));
        const keptDiff: PcMultiPolygon = [];
        for (const p of diff) {
          if (pcPolygonArea(p) < minSliverAreaM2) {
            removedSlivers += 1;
          } else {
            keptDiff.push(p);
          }
        }
        mp = keptDiff;
      }
    }

    if (mp.length > 0) {
      acceptedAnv.push({ feat: cloneFeature(feat), mp });
    }
  }

  // 3. Fill gaps inside planomrade
  if (fillSmallGaps && acceptedAnv.length > 0) {
    const anvUnion = pcUnionList(acceptedAnv.map((a) => a.mp));
    const gaps = safePcDifference(planUnion, anvUnion);
    const gapPolys = gaps.filter((p) => pcPolygonArea(p) > 1e-6);

    for (const gp of gapPolys) {
      let bestIdx = -1;
      let bestSharedLen = -1;
      let bestDist = Infinity;

      for (let i = 0; i < acceptedAnv.length; i++) {
        const { sharedLen, minDist } = sharedBoundaryScore(gp, acceptedAnv[i].mp);
        if (
          sharedLen > bestSharedLen + 1e-6 ||
          (Math.abs(sharedLen - bestSharedLen) <= 1e-6 && minDist < bestDist)
        ) {
          bestSharedLen = sharedLen;
          bestDist = minDist;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        if (bestDist <= 1e-2) {
          const merged = sanitizePcMultiPolygon(
            safePcUnion(acceptedAnv[bestIdx].mp, [gp]),
          );
          acceptedAnv[bestIdx] = {
            ...acceptedAnv[bestIdx],
            mp: merged.length > 0 ? merged : [...acceptedAnv[bestIdx].mp, gp],
          };
        } else {
          const templateProps: FeatureProperties = {
            ...acceptedAnv[bestIdx].feat.properties,
            objekt_uuid: createUuid(),
          };
          acceptedAnv.push({
            feat: {
              fid: null,
              geometry: pcToEngineMultiPolygon([gp]),
              properties: templateProps,
            },
            mp: [gp],
          });
        }
        filledGaps += 1;
      }
    }
  }

  layers.anvandningsomrade = acceptedAnv.map((item, idx) => ({
    ...item.feat,
    fid: idx + 1,
    geometry: pcToEngineMultiPolygon(item.mp),
  }));

  // 4. Keep egenskapsomrade & spatial polygon administrativ_bestammelse inside planUnion
  const clipPolygonLayerToPlan = (feats: readonly EngineFeature[]): EngineFeature[] => {
    const out: EngineFeature[] = [];
    for (const feat of feats) {
      if (!feat.geometry) {
        out.push(cloneFeature(feat));
        continue;
      }
      const mp = sanitizePcMultiPolygon(toPcMultiPolygon(feat.geometry));
      if (mp.length === 0) continue;

      const outside = safePcDifference(mp, planUnion);
      if (pcMultiPolygonArea(outside) > 1e-6) {
        clippedOverlaps += 1;
      }
      const inside = sanitizePcMultiPolygon(safePcIntersection(mp, planUnion));
      const kept: PcMultiPolygon = [];
      for (const p of inside) {
        if (pcPolygonArea(p) < minSliverAreaM2) {
          removedSlivers += 1;
        } else {
          kept.push(p);
        }
      }
      if (kept.length > 0) {
        out.push({
          ...cloneFeature(feat),
          fid: out.length + 1,
          geometry: pcToEngineMultiPolygon(kept),
        });
      }
    }
    return out;
  };

  layers.egenskapsomrade = clipPolygonLayerToPlan(layers.egenskapsomrade);

  // 5. Keep egenskapslinje inside planUnion
  const clippedLines: EngineFeature[] = [];
  for (const feat of layers.egenskapslinje) {
    const lines = extractLines2D(feat.geometry);
    if (lines.length === 0) continue;
    const res = clipLineSegmentsToMultiPolygon(lines, planUnion);
    if (res.modified) clippedOverlaps += 1;
    if (res.clipped.length > 0) {
      clippedLines.push({
        ...cloneFeature(feat),
        fid: clippedLines.length + 1,
        geometry: {
          type: 'MultiLineString',
          coordinates: res.clipped as MultiLineString2D,
        },
      });
    }
  }
  layers.egenskapslinje = clippedLines;

  // 6. Keep egenskapspunkt inside planUnion
  const keptPoints: EngineFeature[] = [];
  for (const feat of layers.egenskapspunkt) {
    if (!feat.geometry) continue;
    if (feat.geometry.type === 'Point') {
      const [px, py] = feat.geometry.coordinates;
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      if (pointInOrOnMultiPolygon(px, py, planUnion, 1e-4)) {
        keptPoints.push({ ...cloneFeature(feat), fid: keptPoints.length + 1 });
      } else {
        const near = nearestPointOnMultiPolygonBoundary(px, py, planUnion);
        snappedNodes += 1;
        keptPoints.push({
          ...cloneFeature(feat),
          fid: keptPoints.length + 1,
          geometry: { type: 'Point', coordinates: [near.x, near.y] },
        });
      }
    } else if (feat.geometry.type === 'MultiPoint') {
      const pts: Coord2D[] = [];
      for (const c of feat.geometry.coordinates) {
        if (!Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
        if (pointInOrOnMultiPolygon(c[0], c[1], planUnion, 1e-4)) {
          pts.push([c[0], c[1]]);
        } else {
          const near = nearestPointOnMultiPolygonBoundary(c[0], c[1], planUnion);
          snappedNodes += 1;
          pts.push([near.x, near.y]);
        }
      }
      if (pts.length > 0) {
        keptPoints.push({
          ...cloneFeature(feat),
          fid: keptPoints.length + 1,
          geometry: { type: 'MultiPoint', coordinates: pts },
        });
      }
    }
  }
  layers.egenskapspunkt = keptPoints;

  // 7. Keep spatial administrativ_bestammelse inside planUnion (null geometry preserved)
  const keptAdmin: EngineFeature[] = [];
  for (const feat of layers.administrativ_bestammelse) {
    if (!feat.geometry) {
      keptAdmin.push({ ...cloneFeature(feat), fid: keptAdmin.length + 1 });
      continue;
    }
    if (feat.geometry.type === 'LineString' || feat.geometry.type === 'MultiLineString') {
      const lines = extractLines2D(feat.geometry);
      const res = clipLineSegmentsToMultiPolygon(lines, planUnion);
      if (res.modified) clippedOverlaps += 1;
      if (res.clipped.length > 0) {
        keptAdmin.push({
          ...cloneFeature(feat),
          fid: keptAdmin.length + 1,
          geometry: {
            type: 'MultiLineString',
            coordinates: res.clipped as MultiLineString2D,
          },
        });
      }
    } else {
      const mp = sanitizePcMultiPolygon(toPcMultiPolygon(feat.geometry));
      if (mp.length === 0) continue;
      const outside = safePcDifference(mp, planUnion);
      if (pcMultiPolygonArea(outside) > 1e-6) clippedOverlaps += 1;
      const inside = sanitizePcMultiPolygon(safePcIntersection(mp, planUnion));
      const kept = inside.filter((p) => {
        if (pcPolygonArea(p) < minSliverAreaM2) {
          removedSlivers += 1;
          return false;
        }
        return true;
      });
      if (kept.length > 0) {
        keptAdmin.push({
          ...cloneFeature(feat),
          fid: keptAdmin.length + 1,
          geometry: pcToEngineMultiPolygon(kept),
        });
      }
    }
  }
  layers.administrativ_bestammelse = keptAdmin;

  // 8. Sync planbestammelser 1-to-1
  applySyncedPlanbestammelser(layers, catalog);

  const remainingGaps = pcMultiPolygonArea(
    safePcDifference(
      planUnion,
      pcUnionList(acceptedAnv.map((a) => a.mp)),
    ),
  );

  const summaryLines: string[] = [
    `Snappade noder/punkter (≤ ${snapGapTolM.toFixed(2)} m): ${snappedNodes}`,
    `Klippta överlapp/ytterkanter: ${clippedOverlaps}`,
    `Fyllda luckor i användningsområden: ${filledGaps}`,
    `Borttagna smala rester (< ${minSliverAreaM2} m²): ${removedSlivers}`,
  ];
  if (remainingGaps > 1e-4) {
    summaryLines.push(
      `Kvarvarande ofyllda luckor inom planområdet: ${remainingGaps.toFixed(2)} m²`,
    );
  }

  return {
    project: {
      crs: project.crs,
      metadata: project.metadata,
      layers,
    },
    snappedNodes,
    clippedOverlaps,
    filledGaps,
    removedSlivers,
    summaryLines,
  };
}
