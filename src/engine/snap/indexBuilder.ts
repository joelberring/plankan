import RBush from 'rbush';
import { dist2D, GEOM_TOL_M, PlanarGraph } from '../topology';
import type { Coord2D, EngineFeature, EngineGeometry, FeatureProperties } from '../types';
import { normalizeDeg360 } from './math';
import type {
  IndexedCenter,
  IndexedQuadrant,
  IndexedSegment,
  IndexedVertex,
  SnapIndex,
} from './types';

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
