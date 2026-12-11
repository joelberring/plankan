import {
  type Pair as PcPair,
  type Polygon as PcPolygon,
} from 'polygon-clipping';
import {
  extractPolygons2D,
  intersectPolygons,
  multiPolygonArea2D,
  polygonArea2D,
} from '../envelope3d';
import { nodeSegments, polygonizeGraph, type PlanarSegment } from '../topology';
import type { EngineFeature, FeatureProperties } from '../types';
import {
  bboxOverlaps,
  computeBBox,
  extractLines2D,
  extractPoints2D,
  pointInPolygons,
  pointToPolygonsDist,
  polygonsMinDistance,
} from './geom2d';
import {
  type AffectedPropertyRow,
  finiteOrZero,
  type KeyFiguresOptions,
  propStr,
  roundDecimals,
  SWEDISH_PARCEL_LABEL_RE,
} from './types';

function extractParcelLabel(props: FeatureProperties): string {
  for (const key of [
    'fastighetsbeteckning',
    'fastighet',
    'registerenhet',
    'beteckning',
    'text',
    'label',
    'namn',
  ]) {
    const val = propStr(props, key);
    if (val) return val;
  }
  return '';
}

interface LabelPoint {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  consumed: boolean;
}

export function computeAffectedProperties(
  planPolys: readonly PcPolygon[],
  planAreaM2: number,
  anvItems: ReadonlyArray<{ readonly beteckning: string; readonly polys: readonly PcPolygon[] }>,
  adjacentBufferM: number,
  opts?: KeyFiguresOptions,
): AffectedPropertyRow[] {
  if (planPolys.length === 0) return [];
  const planBbox = computeBBox(planPolys);
  if (!planBbox) return [];

  const parcelPolys: Array<{ label: string; polys: PcPolygon[] }> = [];
  const labelPoints: LabelPoint[] = [];
  const lineSegments: PlanarSegment[] = [];

  const addLabelPointsFromFeatures = (
    feats: readonly EngineFeature[] | undefined,
    strictPropertyPattern: boolean,
  ): void => {
    if (!feats) return;
    for (const f of feats) {
      const lbl = extractParcelLabel(f.properties);
      if (!lbl) continue;
      if (strictPropertyPattern && !SWEDISH_PARCEL_LABEL_RE.test(lbl)) continue;
      const pts = extractPoints2D(f.geometry);
      for (const [x, y] of pts) {
        labelPoints.push({ x, y, text: lbl, consumed: false });
      }
    }
  };

  addLabelPointsFromFeatures(opts?.gkFastighetstexter, false);
  addLabelPointsFromFeatures(opts?.gkOvrigtText, true);

  for (const feat of opts?.gkFastighetsgranser ?? []) {
    if (!feat.geometry) continue;
    const polys = extractPolygons2D(feat.geometry);
    if (polys.length > 0) {
      const label = extractParcelLabel(feat.properties);
      parcelPolys.push({ label, polys });
      continue;
    }
    const lines = extractLines2D(feat.geometry);
    if (lines.length > 0) {
      for (const line of lines) {
        for (let i = 0; i < line.length - 1; i++) {
          const ax = line[i][0];
          const ay = line[i][1];
          const bx = line[i + 1][0];
          const by = line[i + 1][1];
          if (
            !Number.isFinite(ax) ||
            !Number.isFinite(ay) ||
            !Number.isFinite(bx) ||
            !Number.isFinite(by) ||
            Math.hypot(bx - ax, by - ay) <= 1e-6
          ) {
            continue;
          }
          lineSegments.push({ ax, ay, bx, by, sources: [0], closure: false });
        }
      }
      continue;
    }
    const pts = extractPoints2D(feat.geometry);
    if (pts.length > 0) {
      const lbl = extractParcelLabel(feat.properties);
      if (lbl) {
        for (const [x, y] of pts) {
          labelPoints.push({ x, y, text: lbl, consumed: false });
        }
      }
    }
  }

  // Polygonize line-only fastighetsgranser when available
  if (lineSegments.length > 0) {
    // Filter segments to relevant bbox (plan + buffer + reasonable margin) to keep polygonization fast
    const pad = Math.max(adjacentBufferM, 25) + 250;
    const nearSegs = lineSegments.filter(
      (s) =>
        Math.max(s.ax, s.bx) >= planBbox.minX - pad &&
        Math.min(s.ax, s.bx) <= planBbox.maxX + pad &&
        Math.max(s.ay, s.by) >= planBbox.minY - pad &&
        Math.min(s.ay, s.by) <= planBbox.maxY + pad,
    );
    if (nearSegs.length > 0) {
      const noded = nodeSegments(nearSegs, 0.05);
      const rawFaces = polygonizeGraph(noded);
      for (const face of rawFaces) {
        const ringFromCycle = (nodes: readonly number[]): PcPair[] => {
          const ring: PcPair[] = nodes.map((nid) => [noded.xs[nid], noded.ys[nid]]);
          if (ring.length >= 3) ring.push([ring[0][0], ring[0][1]]);
          return ring;
        };
        const outer = ringFromCycle(face.outer.nodes);
        if (outer.length < 4) continue;
        const holes = face.holes.map((h) => ringFromCycle(h.nodes)).filter((h) => h.length >= 4);
        const poly: PcPolygon = [outer, ...holes];
        if (polygonArea2D(poly) <= 1.0) continue;

        let matchedLabel = '';
        for (const lp of labelPoints) {
          if (pointInPolygons(lp.x, lp.y, [poly])) {
            matchedLabel = lp.text;
            lp.consumed = true;
            break;
          }
        }
        parcelPolys.push({ label: matchedLabel, polys: [poly] });
      }
    }
  }

  // Attach labelPoints to unlabeled polygon parcels if any label lies inside
  for (const parcel of parcelPolys) {
    if (parcel.label) {
      // Mark any label point inside this parcel as consumed so it doesn't emit duplicate open-label rows
      for (const lp of labelPoints) {
        if (!lp.consumed && pointInPolygons(lp.x, lp.y, parcel.polys)) {
          lp.consumed = true;
        }
      }
      continue;
    }
    for (const lp of labelPoints) {
      if (!lp.consumed && pointInPolygons(lp.x, lp.y, parcel.polys)) {
        parcel.label = lp.text;
        lp.consumed = true;
        break;
      }
    }
  }

  interface MutablePropAgg {
    fastighetsbeteckning: string;
    relation: 'inom_planomrade' | 'granne_25m';
    minDistanceM: number;
    affectedAreaM2: number;
    usageCodes: Set<string>;
  }
  const aggMap = new Map<string, MutablePropAgg>();

  let unnamedCounter = 0;
  for (const parcel of parcelPolys) {
    const pBbox = computeBBox(parcel.polys);
    if (!pBbox || !bboxOverlaps(pBbox, planBbox, adjacentBufferM + 0.5)) continue;

    const inter = intersectPolygons(parcel.polys, planPolys);
    const affectedArea = finiteOrZero(multiPolygonArea2D(inter));
    const isInside = affectedArea > 1e-2;
    const minDist = isInside ? 0 : polygonsMinDistance(parcel.polys, planPolys);
    if (!Number.isFinite(minDist)) continue;

    if (!isInside) {
      if (adjacentBufferM <= 0) continue;
      if (minDist > adjacentBufferM + 1e-4) continue;
    }

    let label = parcel.label.trim();
    if (!label) {
      unnamedCounter += 1;
      label = `Okänd fastighet ${unnamedCounter}`;
    }

    const usageCodes = new Set<string>();
    if (isInside) {
      for (const anv of anvItems) {
        if (multiPolygonArea2D(intersectPolygons(inter, anv.polys)) > 1e-2) {
          usageCodes.add(anv.beteckning);
        }
      }
    }

    const existing = aggMap.get(label);
    if (!existing) {
      aggMap.set(label, {
        fastighetsbeteckning: label,
        relation: isInside ? 'inom_planomrade' : 'granne_25m',
        minDistanceM: isInside ? 0 : roundDecimals(minDist, 2),
        affectedAreaM2: roundDecimals(affectedArea, 1),
        usageCodes,
      });
    } else {
      if (isInside) {
        existing.relation = 'inom_planomrade';
        existing.minDistanceM = 0;
      } else {
        existing.minDistanceM = Math.min(existing.minDistanceM, roundDecimals(minDist, 2));
      }
      existing.affectedAreaM2 = roundDecimals(existing.affectedAreaM2 + affectedArea, 1);
      for (const code of usageCodes) existing.usageCodes.add(code);
    }
  }

  // Fallback for open line-only fastighetsgranser with unconsumed labelPoints
  for (const lp of labelPoints) {
    if (lp.consumed) continue;
    if (!Number.isFinite(lp.x) || !Number.isFinite(lp.y)) continue;
    const dist = pointToPolygonsDist(lp.x, lp.y, planPolys);
    if (!Number.isFinite(dist)) continue;
    const isInside = pointInPolygons(lp.x, lp.y, planPolys);
    if (!isInside && (adjacentBufferM <= 0 || dist > adjacentBufferM + 1e-4)) continue;

    const existing = aggMap.get(lp.text);
    if (existing) continue;

    const usageCodes = new Set<string>();
    if (isInside) {
      for (const anv of anvItems) {
        if (pointInPolygons(lp.x, lp.y, anv.polys)) {
          usageCodes.add(anv.beteckning);
        }
      }
    }

    aggMap.set(lp.text, {
      fastighetsbeteckning: lp.text,
      relation: isInside ? 'inom_planomrade' : 'granne_25m',
      minDistanceM: isInside ? 0 : roundDecimals(dist, 2),
      affectedAreaM2: 0,
      usageCodes,
    });
  }

  const rows: AffectedPropertyRow[] = Array.from(aggMap.values()).map((a) => ({
    fastighetsbeteckning: a.fastighetsbeteckning,
    relation: a.relation,
    minDistanceM: a.minDistanceM,
    affectedAreaM2: a.affectedAreaM2,
    shareOfPlanPct:
      a.relation === 'inom_planomrade' && planAreaM2 > 0
        ? roundDecimals((a.affectedAreaM2 / planAreaM2) * 100, 1)
        : 0,
    usageCodes: Array.from(a.usageCodes).sort(),
  }));

  rows.sort((a, b) => {
    if (a.relation !== b.relation) {
      return a.relation === 'inom_planomrade' ? -1 : 1;
    }
    if (a.relation === 'inom_planomrade' && b.affectedAreaM2 !== a.affectedAreaM2) {
      return b.affectedAreaM2 - a.affectedAreaM2;
    }
    if (a.relation === 'granne_25m' && a.minDistanceM !== b.minDistanceM) {
      return a.minDistanceM - b.minDistanceM;
    }
    return a.fastighetsbeteckning.localeCompare(b.fastighetsbeteckning, 'sv');
  });

  return rows;
}
