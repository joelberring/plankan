/**
 * CAD/grundkarta geometry picking & polyline/polygon extraction helpers.
 */

import { dist2D, ensureClosedRing, GEOM_TOL_M, pointInFace2D, pointToSegmentDist } from '../topology';
import type { Coord2D, EngineFeature, EngineGeometry } from '../types';
import { faceAreaM2, propStrClean } from './shared';

export interface CadPickHit {
  readonly kind: 'polygon' | 'polyline';
  readonly coords: Coord2D[];
  readonly holes: readonly Coord2D[][];
  readonly dxfLayer: string;
  readonly distanceM: number;
  readonly lengthM: number;
  readonly areaM2: number | null;
}

function polylineLengthM(pts: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += dist2D(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
  }
  return sum;
}

function extractCadFeatureRingsAndLines(
  geom: EngineGeometry,
): Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> {
  const out: Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> = [];
  const walk = (g: EngineGeometry): void => {
    switch (g.type) {
      case 'LineString':
        if (g.coordinates.length >= 2) {
          const pts = g.coordinates.map(([x, y]): Coord2D => [x, y]);
          const closed =
            pts.length >= 4 &&
            dist2D(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]) <=
              GEOM_TOL_M * 5;
          out.push({ coords: pts, holes: [], isPolygon: closed });
        }
        break;
      case 'MultiLineString':
        for (const line of g.coordinates) {
          if (line.length < 2) continue;
          const pts = line.map(([x, y]): Coord2D => [x, y]);
          const closed =
            pts.length >= 4 &&
            dist2D(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]) <=
              GEOM_TOL_M * 5;
          out.push({ coords: pts, holes: [], isPolygon: closed });
        }
        break;
      case 'Polygon':
        if (g.coordinates[0] && g.coordinates[0].length >= 4) {
          const holes = g.coordinates
            .slice(1)
            .filter((r) => r.length >= 4)
            .map((r) => ensureClosedRing(r.map(([x, y]): Coord2D => [x, y])));
          out.push({
            coords: g.coordinates[0].map(([x, y]): Coord2D => [x, y]),
            holes,
            isPolygon: true,
          });
        }
        break;
      case 'MultiPolygon':
      case 'MultiPolygonZ':
        for (const poly of g.coordinates) {
          if (poly[0] && poly[0].length >= 4) {
            const holes = poly
              .slice(1)
              .filter((r) => r.length >= 4)
              .map((r) => ensureClosedRing(r.map(([x, y]): Coord2D => [x, y])));
            out.push({
              coords: poly[0].map(([x, y]): Coord2D => [x, y]),
              holes,
              isPolygon: true,
            });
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
  walk(geom);
  return out;
}

/**
 * Picks the closest visible CAD/grundkarta polyline or polygon to `cursorPt`.
 * Prioritizes edges within `pickTolM` (breaking near-ties in favor of smaller/more specific objects),
 * falling back to the smallest enclosing closed polygon.
 */
export function findNearestCadFeature(
  features: readonly EngineFeature[],
  cursorPt: Coord2D,
  pickTolM: number,
): CadPickHit | null {
  let bestEdge: CadPickHit | null = null;
  let bestContaining: CadPickHit | null = null;
  const TIE_EPS_M = 0.02;

  for (let fi = 0; fi < features.length; fi++) {
    const feat = features[fi];
    if (!feat.geometry) continue;
    const dxfLayer =
      propStrClean(feat.properties, 'dxf_layer') ||
      propStrClean(feat.properties, 'fastighet') ||
      propStrClean(feat.properties, 'gatunamn') ||
      'Grundkarta';
    const pieces = extractCadFeatureRingsAndLines(feat.geometry);
    for (const piece of pieces) {
      const pts = piece.coords;
      if (pts.length < 2) continue;
      // Quick bbox rejection
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = pts[i];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (
        cursorPt[0] < minX - pickTolM ||
        cursorPt[0] > maxX + pickTolM ||
        cursorPt[1] < minY - pickTolM ||
        cursorPt[1] > maxY + pickTolM
      ) {
        continue;
      }

      let minD = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const d = pointToSegmentDist(
          cursorPt[0],
          cursorPt[1],
          pts[i][0],
          pts[i][1],
          pts[i + 1][0],
          pts[i + 1][1],
        ).dist;
        if (d < minD) minD = d;
      }

      if (minD <= pickTolM) {
        const closed = piece.isPolygon ? ensureClosedRing(pts) : pts;
        const areaM2 = piece.isPolygon ? faceAreaM2(closed, piece.holes) : null;
        const lenM = polylineLengthM(closed);
        const isCloser = !bestEdge || minD < bestEdge.distanceM - TIE_EPS_M;
        const isTieSmaller =
          bestEdge !== null &&
          Math.abs(minD - bestEdge.distanceM) <= TIE_EPS_M &&
          ((areaM2 !== null && bestEdge.areaM2 !== null && areaM2 < bestEdge.areaM2) ||
            (areaM2 === null && bestEdge.areaM2 !== null) ||
            (areaM2 === null && bestEdge.areaM2 === null && lenM < bestEdge.lengthM));
        if (isCloser || isTieSmaller) {
          bestEdge = {
            kind: piece.isPolygon && areaM2 !== null && areaM2 > 0.01 ? 'polygon' : 'polyline',
            coords: closed,
            holes: piece.holes,
            dxfLayer,
            distanceM: minD,
            lengthM: lenM,
            areaM2: areaM2 !== null && areaM2 > 0.01 ? areaM2 : null,
          };
        }
      } else if (
        piece.isPolygon &&
        cursorPt[0] >= minX &&
        cursorPt[0] <= maxX &&
        cursorPt[1] >= minY &&
        cursorPt[1] <= maxY
      ) {
        const closed = ensureClosedRing(pts);
        if (pointInFace2D(cursorPt[0], cursorPt[1], closed, piece.holes)) {
          const areaM2 = faceAreaM2(closed, piece.holes);
          if (areaM2 > 0.01 && (!bestContaining || areaM2 < (bestContaining.areaM2 ?? Infinity))) {
            bestContaining = {
              kind: 'polygon',
              coords: closed,
              holes: piece.holes,
              dxfLayer,
              distanceM: minD,
              lengthM: polylineLengthM(closed),
              areaM2,
            };
          }
        }
      }
    }
  }

  return bestEdge ?? bestContaining;
}

export interface CadLayerExtractionResult {
  readonly pieces: ReadonlyArray<{
    readonly coords: Coord2D[];
    readonly holes: Coord2D[][];
    readonly isPolygon: boolean;
  }>;
  readonly totalFound: number;
  readonly truncated: boolean;
}

export function extractPolylinesFromCadFeatures(
  features: readonly EngineFeature[],
  maxItems = 400,
): CadLayerExtractionResult {
  const out: Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> = [];
  let totalFound = 0;
  for (const feat of features) {
    if (!feat.geometry) continue;
    const pieces = extractCadFeatureRingsAndLines(feat.geometry);
    for (const p of pieces) {
      if (p.coords.length < 2) continue;
      totalFound += 1;
      if (out.length < maxItems) {
        out.push(p);
      }
    }
  }
  return { pieces: out, totalFound, truncated: totalFound > out.length };
}

export function extractPolylinesFromCadLayer(
  features: readonly EngineFeature[],
  dxfLayer: string,
  maxItems = 400,
): Array<{ readonly coords: Coord2D[]; readonly holes: Coord2D[][]; readonly isPolygon: boolean }> {
  const target = dxfLayer.trim().toLowerCase();
  const matching = features.filter(
    (feat) => propStrClean(feat.properties, 'dxf_layer').toLowerCase() === target,
  );
  return [...extractPolylinesFromCadFeatures(matching, maxItems).pieces];
}
