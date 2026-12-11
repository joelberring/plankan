/**
 * CAD snapping engine (all 9 snap modes) + Smart Guides + Edge Following.
 *
 * Snap hierarchy & edge-following adapted from Floden
 * (`github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a`, GPL-3.0):
 * `webb/src/karta/snap.ts` and `webb/src/karta/foljkant.ts`.
 * Smart guide snapping (`computeSmartGuideSnap`) ported from `plankarta_core/cad_magic_fill.py`.
 */

import RBush from 'rbush';
import { formatera } from './tal';
import { dist2D, GEOM_TOL_M, PlanarGraph, pointToSegmentDist } from './topology';
import type { Coord2D, EngineFeature, EngineGeometry, FeatureProperties } from './types';

export type SnapMode =
  | 'vertex'
  | 'endpoint'
  | 'midpoint'
  | 'intersection'
  | 'apparent_intersection'
  | 'center'
  | 'quadrant'
  | 'nearest'
  | 'perpendicular'
  | 'parallel'
  | 'extension'
  | 'grid'
  | 'm2p';

export const ALL_SNAP_MODES: readonly SnapMode[] = [
  'vertex',
  'endpoint',
  'midpoint',
  'intersection',
  'apparent_intersection',
  'center',
  'quadrant',
  'nearest',
  'perpendicular',
  'parallel',
  'extension',
  'grid',
  'm2p',
];

export const OSNAP_TOGGLE_MODES: readonly SnapMode[] = [
  'vertex',
  'endpoint',
  'midpoint',
  'intersection',
  'apparent_intersection',
  'center',
  'quadrant',
  'perpendicular',
  'parallel',
  'extension',
  'nearest',
  'grid',
];

export const SNAP_MODE_LABELS_SV: Readonly<Record<SnapMode, string>> = {
  vertex: 'Hörnpunkt',
  endpoint: 'Ändpunkt',
  midpoint: 'Mittpunkt',
  intersection: 'Skärning',
  apparent_intersection: 'Förlängd skärning',
  center: 'Centrum',
  quadrant: 'Kvadrant',
  nearest: 'Närmast på linje',
  perpendicular: 'Vinkelrät',
  parallel: 'Parallell',
  extension: 'Förlängning',
  grid: 'Rutnät',
  m2p: 'Mitt mellan 2 punkter',
};

export type PolarStepDeg = 15 | 30 | 45 | 90;

export const POLAR_STEP_OPTIONS: readonly PolarStepDeg[] = [15, 30, 45, 90];

export const GRID_STEP_OPTIONS_M: readonly number[] = [0.1, 0.5, 1, 5, 10];

export interface IndexedVertex {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly x: number;
  readonly y: number;
  readonly source: 'graph' | 'grundkarta';
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly vertexIndex?: number;
  readonly isEndpoint: boolean;
  readonly sourcePolyline?: readonly Coord2D[];
  readonly sourceClosed?: boolean;
}

export interface IndexedSegment {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly source: 'graph' | 'grundkarta';
  readonly edgeId?: string;
  readonly segmentIndex: number;
  readonly isStartOpenEnd: boolean;
  readonly isEndOpenEnd: boolean;
  readonly sourcePolyline?: readonly Coord2D[];
  readonly sourceClosed?: boolean;
}

export interface IndexedCenter {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly x: number;
  readonly y: number;
  readonly source: 'graph' | 'grundkarta';
  readonly kind: 'arc' | 'circle' | 'face' | 'polygon';
  readonly edgeId?: string;
  readonly faceId?: string;
  readonly radiusM?: number;
}

export interface IndexedQuadrant {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly x: number;
  readonly y: number;
  readonly angleDeg: 0 | 90 | 180 | 270;
  readonly centerX: number;
  readonly centerY: number;
  readonly radiusM: number;
  readonly source: 'graph' | 'grundkarta';
  readonly edgeId?: string;
  readonly faceId?: string;
}

export interface SnapIndex {
  readonly vertexTree: RBush<IndexedVertex>;
  readonly segmentTree: RBush<IndexedSegment>;
  readonly centerTree: RBush<IndexedCenter>;
  readonly quadrantTree: RBush<IndexedQuadrant>;
  readonly allSegments: readonly IndexedSegment[];
  readonly allVertices: readonly IndexedVertex[];
  readonly allCenters: readonly IndexedCenter[];
  readonly allQuadrants: readonly IndexedQuadrant[];
}

export interface SnapTargetRef {
  readonly source: 'graph' | 'grundkarta' | 'draft' | 'grid';
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly faceId?: string;
  readonly segmentIndex?: number;
  readonly t?: number;
  readonly from?: Coord2D;
  readonly to?: Coord2D;
  readonly sourcePolyline?: readonly Coord2D[];
  readonly sourceClosed?: boolean;
}

export interface SnapHit {
  readonly mode: SnapMode;
  readonly at: Coord2D;
  readonly distanceM: number;
  readonly labelSv: string;
  readonly target: SnapTargetRef;
  readonly secondaryTarget?: SnapTargetRef;
  readonly guideLine?: readonly [Coord2D, Coord2D];
  readonly secondaryGuideLine?: readonly [Coord2D, Coord2D];
}

export interface SnapQueryOptions {
  readonly cursor: Coord2D;
  readonly pickToleranceM: number;
  readonly enabledModes?: ReadonlySet<SnapMode> | readonly SnapMode[];
  readonly anchor?: Coord2D | null;
  readonly gridStepM?: number;
  readonly draftPoints?: readonly Coord2D[];
  readonly excludeEdgeIds?: ReadonlySet<string>;
  readonly excludeNodeIds?: ReadonlySet<string>;
}

function extractGeomsAsPolylines(features: readonly EngineFeature[]): Coord2D[][] {
  const lines: Coord2D[][] = [];
  const walk = (g: EngineGeometry): void => {
    switch (g.type) {
      case 'LineString':
        if (g.coordinates.length >= 2) {
          lines.push(g.coordinates.map(([x, y]): Coord2D => [x, y]));
        }
        break;
      case 'MultiLineString':
        for (const l of g.coordinates) {
          if (l.length >= 2) lines.push(l.map(([x, y]): Coord2D => [x, y]));
        }
        break;
      case 'Polygon':
        for (const r of g.coordinates) {
          if (r.length >= 2) lines.push(r.map(([x, y]): Coord2D => [x, y]));
        }
        break;
      case 'MultiPolygon':
      case 'MultiPolygonZ':
        for (const poly of g.coordinates) {
          for (const r of poly) {
            if (r.length >= 2) lines.push(r.map(([x, y]): Coord2D => [x, y]));
          }
        }
        break;
      case 'GeometryCollection':
        for (const sub of g.geometries) walk(sub);
        break;
      default:
        break;
    }
  };
  for (const f of features) {
    if (f.geometry) walk(f.geometry);
  }
  return lines;
}

function normalizeDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function isAngleOnArcDeg(
  angleDeg: number,
  startDeg: number | undefined,
  endDeg: number | undefined,
  ccw = true,
): boolean {
  if (startDeg === undefined || endDeg === undefined) return true;
  const a = normalizeDeg360(angleDeg);
  const s = normalizeDeg360(startDeg);
  const e = normalizeDeg360(endDeg);
  if (ccw) {
    const sweep = normalizeDeg360(e - s);
    if (sweep <= 1e-6) return true;
    const rel = normalizeDeg360(a - s);
    return rel <= sweep + 1e-4 || rel >= 360 - 1e-4;
  }
  const sweep = normalizeDeg360(s - e);
  if (sweep <= 1e-6) return true;
  const rel = normalizeDeg360(s - a);
  return rel <= sweep + 1e-4 || rel >= 360 - 1e-4;
}

function polygonCentroid2D(ring: readonly Coord2D[]): Coord2D | null {
  if (ring.length < 3) return null;
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const cross = a[0] * b[1] - b[0] * a[1];
    area2 += cross;
    cx += (a[0] + b[0]) * cross;
    cy += (a[1] + b[1]) * cross;
  }
  if (Math.abs(area2) > 1e-12) {
    return [cx / (3 * area2), cy / (3 * area2)];
  }
  // Fallback average of unique vertices
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (
      i === n - 1 &&
      dist2D(ring[0][0], ring[0][1], ring[i][0], ring[i][1]) <= 1e-9
    ) {
      continue;
    }
    sx += ring[i][0];
    sy += ring[i][1];
    count++;
  }
  return count > 0 ? [sx / count, sy / count] : null;
}

function detectCircularRing(ring: readonly Coord2D[]): { readonly center: Coord2D; readonly radiusM: number } | null {
  const closed =
    ring.length >= 4 &&
    dist2D(ring[0][0], ring[0][1], ring[ring.length - 1][0], ring[ring.length - 1][1]) <= GEOM_TOL_M;
  const unique = closed ? ring.slice(0, -1) : ring;
  if (unique.length < 16) return null;
  const center = polygonCentroid2D(ring);
  if (!center) return null;
  let sumR = 0;
  for (const pt of unique) {
    sumR += dist2D(center[0], center[1], pt[0], pt[1]);
  }
  const rMean = sumR / unique.length;
  if (!(rMean > 0.05)) return null;
  const tol = Math.max(0.01, rMean * 0.005);
  for (const pt of unique) {
    if (Math.abs(dist2D(center[0], center[1], pt[0], pt[1]) - rMean) > tol) {
      return null;
    }
  }
  return { center, radiusM: rMean };
}

function parseArcMetaFromProperties(props: FeatureProperties): {
  readonly cx: number;
  readonly cy: number;
  readonly radiusM: number;
  readonly startDeg?: number;
  readonly endDeg?: number;
  readonly ccw: boolean;
  readonly isCircle: boolean;
} | null {
  const rawCx = props['arc_center_x'];
  const rawCy = props['arc_center_y'];
  const rawR = props['arc_radius_m'];
  if (
    typeof rawCx === 'number' &&
    typeof rawCy === 'number' &&
    typeof rawR === 'number' &&
    Number.isFinite(rawCx) &&
    Number.isFinite(rawCy) &&
    Number.isFinite(rawR) &&
    rawR > 1e-6
  ) {
    const startDeg =
      typeof props['arc_start_deg'] === 'number' && Number.isFinite(props['arc_start_deg'])
        ? props['arc_start_deg']
        : undefined;
    const endDeg =
      typeof props['arc_end_deg'] === 'number' && Number.isFinite(props['arc_end_deg'])
        ? props['arc_end_deg']
        : undefined;
    const ccw = props['arc_ccw'] === false || props['arc_ccw'] === 0 ? false : true;
    const isCircle =
      props['entity_type'] === 'CIRCLE' || (startDeg === undefined && endDeg === undefined);
    return { cx: rawCx, cy: rawCy, radiusM: rawR, startDeg, endDeg, ccw, isCircle };
  }
  const rawJson = props['arc_json'];
  if (typeof rawJson === 'string' && rawJson.length > 2) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const cx = Number(parsed['center_x']);
      const cy = Number(parsed['center_y']);
      const radiusM = Number(parsed['radius_m']);
      if (Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(radiusM) && radiusM > 1e-6) {
        const startDeg =
          typeof parsed['start_deg'] === 'number' && Number.isFinite(parsed['start_deg'])
            ? parsed['start_deg']
            : undefined;
        const endDeg =
          typeof parsed['end_deg'] === 'number' && Number.isFinite(parsed['end_deg'])
            ? parsed['end_deg']
            : undefined;
        const ccw = parsed['ccw'] === false ? false : true;
        return {
          cx,
          cy,
          radiusM,
          startDeg,
          endDeg,
          ccw,
          isCircle: startDeg === undefined && endDeg === undefined,
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function appendQuadrantsForArc(
  out: IndexedQuadrant[],
  cx: number,
  cy: number,
  radiusM: number,
  source: 'graph' | 'grundkarta',
  opts: {
    readonly startDeg?: number;
    readonly endDeg?: number;
    readonly ccw?: boolean;
    readonly edgeId?: string;
    readonly faceId?: string;
  },
): void {
  const specs: ReadonlyArray<readonly [0 | 90 | 180 | 270, number, number]> = [
    [0, cx + radiusM, cy],
    [90, cx, cy + radiusM],
    [180, cx - radiusM, cy],
    [270, cx, cy - radiusM],
  ];
  for (const [deg, qx, qy] of specs) {
    if (!isAngleOnArcDeg(deg, opts.startDeg, opts.endDeg, opts.ccw ?? true)) continue;
    out.push({
      minX: qx,
      minY: qy,
      maxX: qx,
      maxY: qy,
      x: qx,
      y: qy,
      angleDeg: deg,
      centerX: cx,
      centerY: cy,
      radiusM,
      source,
      edgeId: opts.edgeId,
      faceId: opts.faceId,
    });
  }
}

export function buildSnapIndex(
  graph: PlanarGraph,
  grundkartaFeatures: readonly EngineFeature[] = [],
): SnapIndex {
  const vertexTree = new RBush<IndexedVertex>();
  const segmentTree = new RBush<IndexedSegment>();
  const centerTree = new RBush<IndexedCenter>();
  const quadrantTree = new RBush<IndexedQuadrant>();
  const allVertices: IndexedVertex[] = [];
  const allSegments: IndexedSegment[] = [];
  const allCenters: IndexedCenter[] = [];
  const allQuadrants: IndexedQuadrant[] = [];

  // Node degree count for endpoint identification
  const nodeDegree = new Map<string, number>();
  for (const edge of graph.edges.values()) {
    nodeDegree.set(edge.from, (nodeDegree.get(edge.from) ?? 0) + 1);
    nodeDegree.set(edge.to, (nodeDegree.get(edge.to) ?? 0) + 1);
  }

  for (const node of graph.nodes.values()) {
    const v: IndexedVertex = {
      minX: node.x,
      minY: node.y,
      maxX: node.x,
      maxY: node.y,
      x: node.x,
      y: node.y,
      source: 'graph',
      nodeId: node.id,
      isEndpoint: (nodeDegree.get(node.id) ?? 0) <= 1,
    };
    allVertices.push(v);
  }

  for (const edge of graph.edges.values()) {
    const poly = graph.getEdgePolyline(edge.id);
    for (let i = 1; i < poly.length - 1; i++) {
      allVertices.push({
        minX: poly[i][0],
        minY: poly[i][1],
        maxX: poly[i][0],
        maxY: poly[i][1],
        x: poly[i][0],
        y: poly[i][1],
        source: 'graph',
        edgeId: edge.id,
        vertexIndex: i,
        isEndpoint: false,
      });
    }
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i];
      const b = poly[i + 1];
      allSegments.push({
        minX: Math.min(a[0], b[0]),
        minY: Math.min(a[1], b[1]),
        maxX: Math.max(a[0], b[0]),
        maxY: Math.max(a[1], b[1]),
        ax: a[0],
        ay: a[1],
        bx: b[0],
        by: b[1],
        source: 'graph',
        edgeId: edge.id,
        segmentIndex: i,
        isStartOpenEnd: i === 0 && (nodeDegree.get(edge.from) ?? 0) === 1,
        isEndOpenEnd: i === poly.length - 2 && (nodeDegree.get(edge.to) ?? 0) === 1,
      });
    }

    const arcMeta = parseArcMetaFromProperties(edge.properties);
    if (arcMeta) {
      allCenters.push({
        minX: arcMeta.cx,
        minY: arcMeta.cy,
        maxX: arcMeta.cx,
        maxY: arcMeta.cy,
        x: arcMeta.cx,
        y: arcMeta.cy,
        source: 'graph',
        kind: arcMeta.isCircle ? 'circle' : 'arc',
        edgeId: edge.id,
        radiusM: arcMeta.radiusM,
      });
      appendQuadrantsForArc(allQuadrants, arcMeta.cx, arcMeta.cy, arcMeta.radiusM, 'graph', {
        startDeg: arcMeta.startDeg,
        endDeg: arcMeta.endDeg,
        ccw: arcMeta.ccw,
        edgeId: edge.id,
      });
    }
  }

  // Face centers (and circular face quadrants)
  for (const face of graph.faces.values()) {
    const circ = detectCircularRing(face.outer);
    if (circ) {
      allCenters.push({
        minX: circ.center[0],
        minY: circ.center[1],
        maxX: circ.center[0],
        maxY: circ.center[1],
        x: circ.center[0],
        y: circ.center[1],
        source: 'graph',
        kind: 'circle',
        faceId: face.id,
        radiusM: circ.radiusM,
      });
      appendQuadrantsForArc(allQuadrants, circ.center[0], circ.center[1], circ.radiusM, 'graph', {
        faceId: face.id,
      });
    } else {
      const centroid = polygonCentroid2D(face.outer);
      if (centroid) {
        allCenters.push({
          minX: centroid[0],
          minY: centroid[1],
          maxX: centroid[0],
          maxY: centroid[1],
          x: centroid[0],
          y: centroid[1],
          source: 'graph',
          kind: 'face',
          faceId: face.id,
        });
      }
    }
  }

  // Grundkarta vertices, segments, arc/circle centers & quadrants, and polygon centers
  const gkLines = extractGeomsAsPolylines(grundkartaFeatures);
  for (const line of gkLines) {
    const isClosed =
      line.length >= 3 &&
      dist2D(line[0][0], line[0][1], line[line.length - 1][0], line[line.length - 1][1]) <=
        GEOM_TOL_M;
    for (let i = 0; i < line.length; i++) {
      allVertices.push({
        minX: line[i][0],
        minY: line[i][1],
        maxX: line[i][0],
        maxY: line[i][1],
        x: line[i][0],
        y: line[i][1],
        source: 'grundkarta',
        vertexIndex: i,
        isEndpoint: !isClosed && (i === 0 || i === line.length - 1),
        sourcePolyline: line,
        sourceClosed: isClosed,
      });
      if (i < line.length - 1) {
        const a = line[i];
        const b = line[i + 1];
        allSegments.push({
          minX: Math.min(a[0], b[0]),
          minY: Math.min(a[1], b[1]),
          maxX: Math.max(a[0], b[0]),
          maxY: Math.max(a[1], b[1]),
          ax: a[0],
          ay: a[1],
          bx: b[0],
          by: b[1],
          source: 'grundkarta',
          segmentIndex: i,
          isStartOpenEnd: !isClosed && i === 0,
          isEndOpenEnd: !isClosed && i === line.length - 2,
          sourcePolyline: line,
          sourceClosed: isClosed,
        });
      }
    }
  }

  for (const feat of grundkartaFeatures) {
    const arcMeta = parseArcMetaFromProperties(feat.properties);
    if (arcMeta) {
      allCenters.push({
        minX: arcMeta.cx,
        minY: arcMeta.cy,
        maxX: arcMeta.cx,
        maxY: arcMeta.cy,
        x: arcMeta.cx,
        y: arcMeta.cy,
        source: 'grundkarta',
        kind: arcMeta.isCircle ? 'circle' : 'arc',
        radiusM: arcMeta.radiusM,
      });
      appendQuadrantsForArc(allQuadrants, arcMeta.cx, arcMeta.cy, arcMeta.radiusM, 'grundkarta', {
        startDeg: arcMeta.startDeg,
        endDeg: arcMeta.endDeg,
        ccw: arcMeta.ccw,
      });
      continue;
    }
    if (!feat.geometry) continue;
    const outerRings: Coord2D[][] = [];
    if (feat.geometry.type === 'Polygon' && feat.geometry.coordinates[0]) {
      outerRings.push(feat.geometry.coordinates[0].map(([x, y]): Coord2D => [x, y]));
    } else if (feat.geometry.type === 'MultiPolygon' || feat.geometry.type === 'MultiPolygonZ') {
      for (const poly of feat.geometry.coordinates) {
        if (poly[0]) outerRings.push(poly[0].map(([x, y]): Coord2D => [x, y]));
      }
    }
    for (const ring of outerRings) {
      const circ = detectCircularRing(ring);
      if (circ) {
        allCenters.push({
          minX: circ.center[0],
          minY: circ.center[1],
          maxX: circ.center[0],
          maxY: circ.center[1],
          x: circ.center[0],
          y: circ.center[1],
          source: 'grundkarta',
          kind: 'circle',
          radiusM: circ.radiusM,
        });
        appendQuadrantsForArc(allQuadrants, circ.center[0], circ.center[1], circ.radiusM, 'grundkarta', {});
      } else {
        const centroid = polygonCentroid2D(ring);
        if (centroid) {
          allCenters.push({
            minX: centroid[0],
            minY: centroid[1],
            maxX: centroid[0],
            maxY: centroid[1],
            x: centroid[0],
            y: centroid[1],
            source: 'grundkarta',
            kind: 'polygon',
          });
        }
      }
    }
  }

  vertexTree.load(allVertices);
  segmentTree.load(allSegments);
  centerTree.load(allCenters);
  quadrantTree.load(allQuadrants);
  return {
    vertexTree,
    segmentTree,
    centerTree,
    quadrantTree,
    allSegments,
    allVertices,
    allCenters,
    allQuadrants,
  };
}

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

// ---------------------------------------------------------------------------
// AutoCAD M2P (Mid Between 2 Points), OTRACK & Polar / Ortho Tracking
// ---------------------------------------------------------------------------

export function computeMidBetweenTwoPoints(p1: Coord2D, p2: Coord2D): SnapHit {
  const mid: Coord2D = [0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1])];
  return {
    mode: 'm2p',
    at: mid,
    distanceM: 0,
    labelSv: SNAP_MODE_LABELS_SV.m2p,
    target: { source: 'draft', from: p1, to: p2 },
    guideLine: [p1, p2],
  };
}

export interface OtrackPoint {
  readonly pt: Coord2D;
  readonly tangentAngleRad?: number;
}

export interface OtrackHit {
  readonly at: Coord2D;
  readonly distanceM: number;
  readonly labelSv: string;
  readonly trackPoints: readonly Coord2D[];
  readonly guideLines: ReadonlyArray<readonly [Coord2D, Coord2D]>;
  readonly isIntersection: boolean;
}

export interface OtrackQueryOptions {
  readonly cursor: Coord2D;
  readonly trackPoints: readonly OtrackPoint[];
  readonly pickToleranceM: number;
  readonly polarStepDeg?: PolarStepDeg;
}

function buildOtrackDirections(tp: OtrackPoint, polarStepDeg?: PolarStepDeg): number[] {
  const dirs: number[] = [0, Math.PI / 2];
  if (polarStepDeg && polarStepDeg < 90) {
    const stepRad = (polarStepDeg * Math.PI) / 180;
    for (let a = stepRad; a < Math.PI - 1e-6; a += stepRad) {
      if (Math.abs(a - Math.PI / 2) > 1e-6) {
        dirs.push(a);
      }
    }
  }
  if (tp.tangentAngleRad !== undefined && Number.isFinite(tp.tangentAngleRad)) {
    const t0 = ((tp.tangentAngleRad % Math.PI) + Math.PI) % Math.PI;
    const t90 = (t0 + Math.PI / 2) % Math.PI;
    for (const cand of [t0, t90]) {
      if (!dirs.some((d) => Math.abs(d - cand) < 1e-4 || Math.abs(d - cand - Math.PI) < 1e-4)) {
        dirs.push(cand);
      }
    }
  }
  return dirs;
}

export function computeOtrackSnap(opts: OtrackQueryOptions): OtrackHit | null {
  const { cursor, trackPoints, pickToleranceM, polarStepDeg } = opts;
  if (trackPoints.length === 0 || !(pickToleranceM > 0)) return null;
  const [cx, cy] = cursor;

  const perPointDirs = trackPoints.map((tp) => buildOtrackDirections(tp, polarStepDeg));

  // 1. Intersection of tracking lines from 2 distinct reference points
  if (trackPoints.length >= 2) {
    let bestInter: OtrackHit | null = null;
    for (let i = 0; i < trackPoints.length; i++) {
      const pA = trackPoints[i].pt;
      const dirsA = perPointDirs[i];
      for (let j = i + 1; j < trackPoints.length; j++) {
        const pB = trackPoints[j].pt;
        const dirsB = perPointDirs[j];
        for (const aRad of dirsA) {
          const uxA = Math.cos(aRad);
          const uyA = Math.sin(aRad);
          for (const bRad of dirsB) {
            const uxB = Math.cos(bRad);
            const uyB = Math.sin(bRad);
            const det = uxA * uyB - uyA * uxB;
            if (Math.abs(det) <= 1e-6) continue;
            const dx = pB[0] - pA[0];
            const dy = pB[1] - pA[1];
            const tA = (dx * uyB - dy * uxB) / det;
            const ix = pA[0] + tA * uxA;
            const iy = pA[1] + tA * uyA;
            const d = dist2D(cx, cy, ix, iy);
            if (d <= pickToleranceM && (!bestInter || d < bestInter.distanceM)) {
              bestInter = {
                at: [ix, iy],
                distanceM: d,
                labelSv: 'Spårskärning (OTRACK)',
                trackPoints: [pA, pB],
                guideLines: [
                  [pA, [ix, iy]],
                  [pB, [ix, iy]],
                ],
                isIntersection: true,
              };
            }
          }
        }
      }
    }
    if (bestInter) return bestInter;
  }

  // 2. Single tracking line projection from any reference point
  let bestRay: OtrackHit | null = null;
  for (let i = 0; i < trackPoints.length; i++) {
    const pA = trackPoints[i].pt;
    const dirsA = perPointDirs[i];
    if (dist2D(cx, cy, pA[0], pA[1]) <= 1e-6) continue;
    for (const aRad of dirsA) {
      const ux = Math.cos(aRad);
      const uy = Math.sin(aRad);
      const projT = (cx - pA[0]) * ux + (cy - pA[1]) * uy;
      if (Math.abs(projT) <= 1e-6) continue;
      const px = pA[0] + projT * ux;
      const py = pA[1] + projT * uy;
      const d = dist2D(cx, cy, px, py);
      if (d <= pickToleranceM && (!bestRay || d < bestRay.distanceM)) {
        const angDeg = normalizeDeg360((Math.atan2(py - pA[1], px - pA[0]) * 180) / Math.PI);
        bestRay = {
          at: [px, py],
          distanceM: d,
          labelSv: `Spårlinje ${Math.round(angDeg)}°`,
          trackPoints: [pA],
          guideLines: [[pA, [px, py]]],
          isIntersection: false,
        };
      }
    }
  }

  return bestRay;
}

export interface PolarOrthoOptions {
  readonly anchor: Coord2D;
  readonly cursor: Coord2D;
  readonly orthoEnabled: boolean;
  readonly polarEnabled: boolean;
  readonly polarStepDeg: PolarStepDeg;
  readonly shiftPressed?: boolean;
  readonly angleToleranceDeg?: number;
}

export interface PolarOrthoResult {
  readonly snappedXy: Coord2D;
  readonly kind: 'ortho' | 'polar' | 'shift_lock' | 'free';
  readonly angleDeg: number;
  readonly lengthM: number;
  readonly labelSv: string;
  readonly guideLine: readonly [Coord2D, Coord2D] | null;
}

export function computePolarOrOrthoSnap(opts: PolarOrthoOptions): PolarOrthoResult {
  const [ax, ay] = opts.anchor;
  const [cx, cy] = opts.cursor;
  const dx = cx - ax;
  const dy = cy - ay;
  const rawDist = Math.hypot(dx, dy);
  const rawAngle = rawDist > 1e-12 ? normalizeDeg360((Math.atan2(dy, dx) * 180) / Math.PI) : 0;

  // 1. Hard Ortho (F8): 0° / 90° / 180° / 270°
  if (opts.orthoEnabled) {
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const sx = horizontal ? cx : ax;
    const sy = horizontal ? ay : cy;
    const len = Math.hypot(sx - ax, sy - ay);
    const ang = horizontal ? (dx >= 0 ? 0 : 180) : dy >= 0 ? 90 : 270;
    const rad = (ang * Math.PI) / 180;
    const guideLen = Math.max(len * 1.4, rawDist * 1.4, 50);
    return {
      snappedXy: [sx, sy],
      kind: 'ortho',
      angleDeg: ang,
      lengthM: len,
      labelSv: `Orto ${ang}°`,
      guideLine: [[ax, ay], [ax + Math.cos(rad) * guideLen, ay + Math.sin(rad) * guideLen]],
    };
  }

  // 2. Illustrator Shift temporary 45° / 90° hard lock
  if (opts.shiftPressed) {
    const step = 45;
    const snappedAng = normalizeDeg360(Math.round(rawAngle / step) * step);
    const rad = (snappedAng * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const proj = Math.max(0, dx * ux + dy * uy);
    const sx = ax + proj * ux;
    const sy = ay + proj * uy;
    const guideLen = Math.max(proj * 1.4, rawDist * 1.4, 50);
    return {
      snappedXy: [sx, sy],
      kind: 'shift_lock',
      angleDeg: snappedAng,
      lengthM: proj,
      labelSv: `Shift-lås ${snappedAng}°`,
      guideLine: [[ax, ay], [ax + ux * guideLen, ay + uy * guideLen]],
    };
  }

  // 3. Polar Tracking (F10): soft angle snap to multiples of polarStepDeg
  if (opts.polarEnabled && rawDist > 1e-9) {
    const step = opts.polarStepDeg;
    const tol = opts.angleToleranceDeg ?? Math.min(5.0, step * 0.35);
    const nearest = normalizeDeg360(Math.round(rawAngle / step) * step);
    const err = angleDiffDeg(rawAngle, nearest);
    if (err <= tol) {
      const rad = (nearest * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const proj = Math.max(0, dx * ux + dy * uy);
      const sx = ax + proj * ux;
      const sy = ay + proj * uy;
      const guideLen = Math.max(proj * 1.5, rawDist * 1.5, 50);
      return {
        snappedXy: [sx, sy],
        kind: 'polar',
        angleDeg: nearest,
        lengthM: proj,
        labelSv: `Polär ${nearest}°`,
        guideLine: [[ax, ay], [ax + ux * guideLen, ay + uy * guideLen]],
      };
    }
  }

  return {
    snappedXy: [cx, cy],
    kind: 'free',
    angleDeg: rawAngle,
    lengthM: rawDist,
    labelSv: '',
    guideLine: null,
  };
}

// ---------------------------------------------------------------------------
// Smart Guide Snap (port of plankarta_core/cad_magic_fill.py)
// ---------------------------------------------------------------------------

export interface SmartGuideSnap {
  readonly snappedXy: Coord2D;
  readonly kind: string;
  readonly label: string;
  readonly angleDeg: number;
  readonly lengthM: number;
  readonly guideLines: ReadonlyArray<readonly [Coord2D, Coord2D]>;
  readonly refSegment: readonly [Coord2D, Coord2D] | null;
  readonly alignLines: ReadonlyArray<readonly [Coord2D, Coord2D]>;
}

export interface SmartGuideOptions {
  readonly anchorXy: Coord2D;
  readonly cursorXy: Coord2D;
  readonly prevXy?: Coord2D | null;
  readonly referenceSegments?: ReadonlyArray<readonly [Coord2D, Coord2D]>;
  readonly referenceVertices?: readonly Coord2D[];
  readonly angleToleranceDeg?: number;
  readonly alignToleranceM?: number;
  readonly vertexToleranceM?: number;
  readonly lockedLengthM?: number | null;
  readonly forceOrtho45?: boolean;
}

function fmtSvNum(val: number, dec = 2): string {
  return val.toFixed(dec).replace('.', ',');
}

function angleDiffDeg(a: number, b: number): number {
  const diff = (((a - b + 180.0) % 360.0) + 360.0) % 360.0 - 180.0;
  return Math.abs(diff);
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

// ---------------------------------------------------------------------------
// Follow Edge (adapted from Floden webb/src/karta/foljkant.ts)
// ---------------------------------------------------------------------------

export function followEdgePath(
  polyline: readonly Coord2D[],
  closed: boolean,
  startPt: Coord2D,
  endPt: Coord2D,
  toleranceM = GEOM_TOL_M,
): Coord2D[] | null {
  const chain = closed && polyline.length >= 2 ? [...polyline, polyline[0]] : [...polyline];
  if (chain.length < 2) return null;

  const locate = (pt: Coord2D) => {
    let best = { idx: 0, t: 0, at: chain[0], dist: Infinity };
    for (let i = 0; i < chain.length - 1; i++) {
      const p = pointToSegmentDist(
        pt[0],
        pt[1],
        chain[i][0],
        chain[i][1],
        chain[i + 1][0],
        chain[i + 1][1],
      );
      if (p.dist < best.dist) {
        best = { idx: i, t: p.t, at: [p.x, p.y], dist: p.dist };
      }
    }
    return best;
  };

  const from = locate(startPt);
  if (from.dist > toleranceM) return null;
  const to = locate(endPt);
  const n = chain.length - 1;
  const s0 = from.idx + from.t;
  const s1 = to.idx + to.t;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    cum.push(cum[i] + dist2D(chain[i][0], chain[i][1], chain[i + 1][0], chain[i + 1][1]));
  }
  const arcLen = (loc: { idx: number; t: number }): number =>
    cum[loc.idx] + loc.t * (cum[loc.idx + 1] - cum[loc.idx]);

  const eps = 1e-9;
  let middle: Array<{ v: number; d: number }> = [];
  if (!closed) {
    const forward = s1 >= s0;
    for (let v = 1; v < n; v++) {
      if (forward ? v > s0 + eps && v < s1 - eps : v < s0 - eps && v > s1 + eps) {
        middle.push({ v, d: Math.abs(v - s0) });
      }
    }
  } else {
    const total = cum[n];
    const fwdDist = (((arcLen(to) - arcLen(from)) % total) + total) % total;
    const forward = fwdDist <= total - fwdDist;
    const d1 = forward ? (((s1 - s0) % n) + n) % n : (((s0 - s1) % n) + n) % n;
    for (let v = 0; v < n; v++) {
      const d = forward ? (((v - s0) % n) + n) % n : (((s0 - v) % n) + n) % n;
      if (d > eps && d < d1 - eps) middle.push({ v, d });
    }
  }
  middle = middle.sort((a, b) => a.d - b.d);
  return [...middle.map((m) => chain[m.v]), to.at];
}
