/**
 * Pure TypeScript Key Figures & Affected Properties engine for Swedish detaljplaner (R2.1).
 *
 * - Land-use summary (`m²`, `ha`, `%`): Kvartersmark, Allmän plats, Vattenområde, green share
 * - Buildable area, `prickmark`, `korsmark`, allowed BYA, estimated BTA, 3D volume,
 *   exploateringstal (BTA & BYA), and estimated dwelling count (configurable floor height & apt size)
 * - Affected properties (`Berörda fastigheter`, 5 kap. 9 § PBL) via spatial intersection
 *   with `planomrade` + optional `adjacentBufferM` (e.g. 25 m), supporting both polygon and
 *   line-only `gk_fastighetsgranser` + `gk_fastighetstexter` / `gk_ovrigt` labels
 * - CSV and 1-click Word/Excel clipboard HTML+TSV formatters
 */

import {
  type Pair as PcPair,
  type Polygon as PcPolygon,
} from 'polygon-clipping';
import { CATALOG_ATTRIBUTION } from './catalog';
import {
  BUILDABLE_KVARTERSMARK_CODES,
  build3dEnvelope,
  differencePolygons,
  extractPolygons2D,
  intersectPolygons,
  multiPolygonArea2D,
  parseEProvisionLimit,
  polygonArea2D,
  representativePoint2D,
  unionPolygons,
} from './envelope3d';
import { formatera, formateraHogst } from './tal';
import { nodeSegments, polygonizeGraph, type PlanarSegment } from './topology';
import type { Coord2D, EngineFeature, EngineGeometry, FeatureProperties, PlanLayersMap } from './types';

export interface UsageAreaBreakdown {
  readonly beteckning: string;
  readonly anvandningsform: string;
  readonly areaM2: number;
  readonly areaHa: number;
  readonly sharePct: number;
}

export interface AffectedPropertyRow {
  readonly fastighetsbeteckning: string;
  readonly relation: 'inom_planomrade' | 'granne_25m';
  readonly minDistanceM: number;
  readonly affectedAreaM2: number;
  readonly shareOfPlanPct: number;
  readonly usageCodes: readonly string[];
}

export interface PlanKeyFiguresReport {
  readonly planAreaM2: number;
  readonly planAreaHa: number;
  readonly kvartersmarkM2: number;
  readonly allmanPlatsM2: number;
  readonly vattenomradeM2: number;
  readonly usageBreakdown: readonly UsageAreaBreakdown[];
  readonly buildableAreaM2: number;
  readonly allowedByaM2: number;
  readonly estimatedBtaM2: number;
  readonly estimatedVolumeM3: number;
  readonly estimatedDwellingCount: number;
  readonly floorHeightM: number;
  readonly apartmentSizeM2: number;
  readonly exploateringstalBta: number | null;
  readonly exploateringstalBya: number | null;
  readonly greenSharePct: number;
  readonly prickmarkM2: number;
  readonly korsmarkM2: number;
  readonly affectedProperties: readonly AffectedPropertyRow[];
  readonly attribution: typeof CATALOG_ATTRIBUTION;
}

export interface KeyFiguresOptions {
  readonly floorHeightM?: number; // default 3.0
  readonly apartmentSizeM2?: number; // default 70
  readonly adjacentBufferM?: number; // e.g. 0 or 25 (5 kap. 9 § PBL), default 25
  readonly gkFastighetsgranser?: readonly EngineFeature[];
  readonly gkFastighetstexter?: readonly EngineFeature[];
  readonly gkOvrigtText?: readonly EngineFeature[];
  readonly gkHojdkurvor?: readonly EngineFeature[];
}

export type KeyFiguresInputLayers = Pick<
  PlanLayersMap,
  'planomrade' | 'anvandningsomrade' | 'egenskapsomrade'
> &
  Partial<PlanLayersMap>;

const ALLMAN_PLATS_CODES = new Set(['GATA', 'TORG', 'PARK', 'NATUR', 'VÄG', 'GCVÄG', 'SKYDD']);
const GREEN_USE_CODES = new Set(['PARK', 'NATUR', 'SKYDD', 'GRÖN']);
const SWEDISH_PARCEL_LABEL_RE =
  /^[A-ZÅÄÖ][A-ZÅÄÖa-zåäö0-9\s\-]{1,40}\s+\d+(?::\d+)?(?:\s*[A-Za-z])?$/;

function finiteOrZero(val: number): number {
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function roundDecimals(val: number, decimals: number): number {
  if (!Number.isFinite(val)) return 0;
  const factor = Math.pow(10, decimals);
  const out = Math.round(val * factor) / factor;
  return Object.is(out, -0) ? 0 : out;
}

function propStr(props: FeatureProperties, key: string): string {
  const v = props[key];
  return v === null || v === undefined ? '' : String(v).trim();
}

function inferAnvandningsform(props: FeatureProperties, beteckning: string): string {
  const raw = propStr(props, 'anvandningsform');
  if (raw) {
    const low = raw.toLowerCase();
    if (low === 'allmän plats') return 'Allmän plats';
    if (low === 'vattenområde') return 'Vattenområde';
    if (low === 'kvartersmark') return 'Kvartersmark';
    return raw;
  }
  const base = beteckning.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
  if (ALLMAN_PLATS_CODES.has(base)) return 'Allmän plats';
  if (base === 'W') return 'Vattenområde';
  return 'Kvartersmark';
}

function isGreenUsage(beteckning: string, form: string): boolean {
  const base = beteckning.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
  if (GREEN_USE_CODES.has(base)) return true;
  if (form === 'Allmän plats') {
    const low = beteckning.toLowerCase();
    return low.includes('park') || low.includes('natur') || low.includes('grön');
  }
  return false;
}

function computeBBox(polys: readonly PcPolygon[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const p of polys) {
    for (const r of p) {
      for (const [x, y] of r) {
        any = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return any ? { minX, minY, maxX, maxY } : null;
}

function bboxOverlaps(
  a: { minX: number; minY: number; maxX: number; maxY: number },
  b: { minX: number; minY: number; maxX: number; maxY: number },
  pad = 0,
): boolean {
  return !(
    a.maxX < b.minX - pad ||
    a.minX > b.maxX + pad ||
    a.maxY < b.minY - pad ||
    a.minY > b.maxY + pad
  );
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

function pointInPolygons(px: number, py: number, polys: readonly PcPolygon[]): boolean {
  for (const poly of polys) {
    if (poly.length === 0 || !pointInRing(px, py, poly[0])) continue;
    let inHole = false;
    for (let i = 1; i < poly.length; i++) {
      if (pointInRing(px, py, poly[i])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function pointToSegmentDistSq(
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
    const ddx = px - ax;
    const ddy = py - ay;
    return ddx * ddx + ddy * ddy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const ddx = px - qx;
  const ddy = py - qy;
  return ddx * ddx + ddy * ddy;
}

function pointToPolygonsDist(px: number, py: number, polys: readonly PcPolygon[]): number {
  if (pointInPolygons(px, py, polys)) return 0;
  let bestSq = Infinity;
  for (const poly of polys) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const dSq = pointToSegmentDistSq(
          px,
          py,
          ring[i][0],
          ring[i][1],
          ring[i + 1][0],
          ring[i + 1][1],
        );
        if (dSq < bestSq) bestSq = dSq;
      }
    }
  }
  return Math.sqrt(bestSq);
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  if (
    Math.max(ax, bx) < Math.min(cx, dx) ||
    Math.max(cx, dx) < Math.min(ax, bx) ||
    Math.max(ay, by) < Math.min(cy, dy) ||
    Math.max(cy, dy) < Math.min(ay, by)
  ) {
    return false;
  }
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  const onSeg = (p: number, q: number, x1: number, y1: number, x2: number, y2: number): boolean =>
    p >= Math.min(x1, x2) - 1e-9 &&
    p <= Math.max(x1, x2) + 1e-9 &&
    q >= Math.min(y1, y2) - 1e-9 &&
    q <= Math.max(y1, y2) + 1e-9;
  if (Math.abs(o1) <= 1e-12 && onSeg(cx, cy, ax, ay, bx, by)) return true;
  if (Math.abs(o2) <= 1e-12 && onSeg(dx, dy, ax, ay, bx, by)) return true;
  if (Math.abs(o3) <= 1e-12 && onSeg(ax, ay, cx, cy, dx, dy)) return true;
  if (Math.abs(o4) <= 1e-12 && onSeg(bx, by, cx, cy, dx, dy)) return true;
  return false;
}

function segmentToSegmentDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.sqrt(
    Math.min(
      pointToSegmentDistSq(ax, ay, cx, cy, dx, dy),
      pointToSegmentDistSq(bx, by, cx, cy, dx, dy),
      pointToSegmentDistSq(cx, cy, ax, ay, bx, by),
      pointToSegmentDistSq(dx, dy, ax, ay, bx, by),
    ),
  );
}

function polygonsMinDistance(polysA: readonly PcPolygon[], polysB: readonly PcPolygon[]): number {
  for (const pa of polysA) {
    if (pa.length > 0 && pa[0].length > 0 && pointInPolygons(pa[0][0][0], pa[0][0][1], polysB)) {
      return 0;
    }
  }
  for (const pb of polysB) {
    if (pb.length > 0 && pb[0].length > 0 && pointInPolygons(pb[0][0][0], pb[0][0][1], polysA)) {
      return 0;
    }
  }

  let best = Infinity;
  for (const polyA of polysA) {
    for (const ringA of polyA) {
      for (let i = 0; i < ringA.length - 1; i++) {
        const ax = ringA[i][0];
        const ay = ringA[i][1];
        const bx = ringA[i + 1][0];
        const by = ringA[i + 1][1];
        for (const polyB of polysB) {
          for (const ringB of polyB) {
            for (let j = 0; j < ringB.length - 1; j++) {
              const d = segmentToSegmentDistance(
                ax,
                ay,
                bx,
                by,
                ringB[j][0],
                ringB[j][1],
                ringB[j + 1][0],
                ringB[j + 1][1],
              );
              if (d < best) {
                best = d;
                if (best === 0) return 0;
              }
            }
          }
        }
      }
    }
  }
  return best;
}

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

function extractLines2D(geom: EngineGeometry | null | undefined): Coord2D[][] {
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

function extractPoints2D(geom: EngineGeometry | null | undefined): Coord2D[] {
  if (!geom) return [];
  if (geom.type === 'Point') return [[geom.coordinates[0], geom.coordinates[1]]];
  if (geom.type === 'MultiPoint') return geom.coordinates.map(([x, y]): Coord2D => [x, y]);
  if (geom.type === 'GeometryCollection') {
    const out: Coord2D[] = [];
    for (const sub of geom.geometries) out.push(...extractPoints2D(sub));
    return out;
  }
  return [];
}

interface LabelPoint {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  consumed: boolean;
}

function computeAffectedProperties(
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

export function computePlanKeyFigures(
  layers: KeyFiguresInputLayers,
  opts?: KeyFiguresOptions,
): PlanKeyFiguresReport {
  const floorHeightM =
    opts?.floorHeightM !== undefined && Number.isFinite(opts.floorHeightM) && opts.floorHeightM > 0
      ? opts.floorHeightM
      : 3.0;
  const apartmentSizeM2 =
    opts?.apartmentSizeM2 !== undefined &&
    Number.isFinite(opts.apartmentSizeM2) &&
    opts.apartmentSizeM2 > 0
      ? opts.apartmentSizeM2
      : 70;
  const adjacentBufferM =
    opts?.adjacentBufferM !== undefined && Number.isFinite(opts.adjacentBufferM)
      ? Math.max(0, opts.adjacentBufferM)
      : 25;

  const planPolys = unionPolygons(
    layers.planomrade.flatMap((f) => extractPolygons2D(f.geometry)),
  );
  const allAnvPolys = layers.anvandningsomrade.flatMap((f) => extractPolygons2D(f.geometry));
  const rawPlanAreaM2 = finiteOrZero(multiPolygonArea2D(planPolys));
  const effectivePlanPolys = planPolys.length > 0 ? planPolys : unionPolygons(allAnvPolys);
  const planAreaM2 =
    rawPlanAreaM2 > 0 ? rawPlanAreaM2 : finiteOrZero(multiPolygonArea2D(effectivePlanPolys));
  const planAreaHa = planAreaM2 > 0 ? planAreaM2 / 10000 : 0;

  let kvartersmarkM2 = 0;
  let allmanPlatsM2 = 0;
  let vattenomradeM2 = 0;
  let greenAreaM2 = 0;

  const anvItems: Array<{
    readonly uuid: string;
    readonly beteckning: string;
    readonly primar: string;
    readonly form: string;
    readonly polys: PcPolygon[];
    readonly props: FeatureProperties;
  }> = [];

  const usageMap = new Map<string, { beteckning: string; anvandningsform: string; areaM2: number }>();

  for (const feat of layers.anvandningsomrade) {
    const polys = extractPolygons2D(feat.geometry);
    if (polys.length === 0) continue;
    const area = finiteOrZero(multiPolygonArea2D(polys));
    if (area <= 0) continue;
    const primar = propStr(feat.properties, 'primar_beteckning') || propStr(feat.properties, 'beteckning');
    const beteckning = propStr(feat.properties, 'kombinerad_beteckning') || primar || '?';
    const form = inferAnvandningsform(feat.properties, primar || beteckning);
    const uuid = propStr(feat.properties, 'objekt_uuid');

    anvItems.push({ uuid, beteckning, primar: primar || beteckning, form, polys, props: feat.properties });

    if (form === 'Allmän plats') allmanPlatsM2 += area;
    else if (form === 'Vattenområde') vattenomradeM2 += area;
    else kvartersmarkM2 += area;

    if (isGreenUsage(beteckning, form)) {
      greenAreaM2 += area;
    }

    const key = `${beteckning}\0${form}`;
    const prev = usageMap.get(key);
    if (prev) {
      prev.areaM2 += area;
    } else {
      usageMap.set(key, { beteckning, anvandningsform: form, areaM2: area });
    }
  }

  const denomArea = planAreaM2 > 0 ? planAreaM2 : kvartersmarkM2 + allmanPlatsM2 + vattenomradeM2;
  const usageBreakdown: UsageAreaBreakdown[] = Array.from(usageMap.values())
    .map((u) => ({
      beteckning: u.beteckning,
      anvandningsform: u.anvandningsform,
      areaM2: roundDecimals(u.areaM2, 1),
      areaHa: roundDecimals(u.areaM2 / 10000, 4),
      sharePct: denomArea > 0 ? roundDecimals((u.areaM2 / denomArea) * 100, 1) : 0,
    }))
    .sort((a, b) => b.areaM2 - a.areaM2 || a.beteckning.localeCompare(b.beteckning, 'sv'));

  // Extract prickmark, korsmark, under_mark, and e-BTA caps
  const prickEntries: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const korsEntries: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const underEntries: Array<{ polys: PcPolygon[]; props: FeatureProperties }> = [];
  const eBtaCaps: Array<{ polys: PcPolygon[]; val: number; kind: string }> = [];

  for (const ef of layers.egenskapsomrade) {
    const polys = extractPolygons2D(ef.geometry);
    if (polys.length === 0) continue;
    const p = ef.properties;
    const sym = propStr(p, 'symbol_typ').toLowerCase();
    const bet = propStr(p, 'beteckning').toLowerCase();
    const kat = propStr(p, 'kategori').toLowerCase();
    const formLow = propStr(p, 'formulering').toLowerCase();

    if (
      sym === 'prickmark' ||
      formLow.includes('får inte uppföras') ||
      formLow.includes('inte förses med byggnad')
    ) {
      prickEntries.push({ polys, props: p });
    } else if (sym === 'korsmark' || formLow.includes('komplementbyggnad')) {
      korsEntries.push({ polys, props: p });
    } else if (
      sym === 'under_mark' ||
      sym === 'undermark' ||
      sym === 'ringmark' ||
      sym === 'byggnadsverk_under_mark' ||
      formLow.includes('byggnadsverk under mark')
    ) {
      underEntries.push({ polys, props: p });
    }

    if (bet.startsWith('e') || kat.includes('utnyttjandegrad') || formLow.includes('bruttoarea')) {
      const [val, kind] = parseEProvisionLimit(propStr(p, 'formulering'));
      if (val !== null && (kind === 'bta_m2' || kind === 'bta_pct')) {
        eBtaCaps.push({ polys, val, kind });
      }
    }
  }

  const prickUnion = unionPolygons(prickEntries.flatMap((e) => e.polys));
  const korsUnion = unionPolygons(korsEntries.flatMap((e) => e.polys));

  const prickmarkM2 = finiteOrZero(
    effectivePlanPolys.length > 0
      ? multiPolygonArea2D(intersectPolygons(prickUnion, effectivePlanPolys))
      : multiPolygonArea2D(prickUnion),
  );
  const korsmarkM2 = finiteOrZero(
    effectivePlanPolys.length > 0
      ? multiPolygonArea2D(intersectPolygons(korsUnion, effectivePlanPolys))
      : multiPolygonArea2D(korsUnion),
  );

  // Collect ground height points (same logic as envelope3d.ts) to exclude underground layers
  const groundHeightPts: Array<{ x: number; y: number; z: number }> = [];
  for (const ptFeat of layers.egenskapspunkt ?? []) {
    if (propStr(ptFeat.properties, 'symbol_typ').toLowerCase() !== 'hojd_rh2000') continue;
    const rawVal = ptFeat.properties.varde_numeriskt;
    const numVal = rawVal !== null && rawVal !== undefined ? Number(rawVal) : NaN;
    if (!Number.isFinite(numVal) || ptFeat.geometry?.type !== 'Point') continue;
    groundHeightPts.push({
      x: ptFeat.geometry.coordinates[0],
      y: ptFeat.geometry.coordinates[1],
      z: numVal,
    });
  }
  if (groundHeightPts.length === 0) {
    for (const hFeat of opts?.gkHojdkurvor ?? []) {
      const rawZ =
        hFeat.properties.hojd_m ??
        hFeat.properties.z ??
        hFeat.properties.elevation ??
        hFeat.properties.HOJD ??
        hFeat.properties.hojd;
      const numZ = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
      const g = hFeat.geometry;
      if (!g) continue;
      if (g.type === 'Point') {
        const c: readonly number[] = g.coordinates;
        const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2] : numZ;
        if (Number.isFinite(z)) groundHeightPts.push({ x: c[0], y: c[1], z });
      } else if (g.type === 'LineString' && g.coordinates.length > 0) {
        const mid: readonly number[] = g.coordinates[Math.floor(g.coordinates.length / 2)];
        const z = mid.length >= 3 && Number.isFinite(mid[2]) ? mid[2] : numZ;
        if (Number.isFinite(z)) groundHeightPts.push({ x: mid[0], y: mid[1], z });
      } else if (g.type === 'MultiLineString') {
        for (const line of g.coordinates) {
          if (line.length === 0) continue;
          const mid: readonly number[] = line[Math.floor(line.length / 2)];
          const z = mid.length >= 3 && Number.isFinite(mid[2]) ? mid[2] : numZ;
          if (Number.isFinite(z)) groundHeightPts.push({ x: mid[0], y: mid[1], z });
        }
      }
    }
  }

  const resolveZoneGroundZ = (poly: PcPolygon): number => {
    if (groundHeightPts.length === 0) return 0.0;
    const insideVals = groundHeightPts
      .filter((hp) => pointInPolygons(hp.x, hp.y, [poly]))
      .map((hp) => hp.z);
    if (insideVals.length > 0) {
      return insideVals.reduce((s, v) => s + v, 0) / insideVals.length;
    }
    const [cx, cy] = representativePoint2D(poly);
    let bestZ = groundHeightPts[0].z;
    let bestD = Infinity;
    for (const hp of groundHeightPts) {
      const d = Math.hypot(hp.x - cx, hp.y - cy);
      if (d < bestD) {
        bestD = d;
        bestZ = hp.z;
      }
    }
    return bestZ;
  };

  const parseOptVert = (val: unknown): number | null => {
    if (val === null || val === undefined || typeof val === 'boolean') return null;
    if (typeof val === 'string' && val.trim() === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };

  const vertRangesOverlap = (propsA: FeatureProperties, propsB: FeatureProperties): boolean => {
    const minA = parseOptVert(propsA.vertikal_avgransning_min);
    const maxA = parseOptVert(propsA.vertikal_avgransning_max);
    const minB = parseOptVert(propsB.vertikal_avgransning_min);
    const maxB = parseOptVert(propsB.vertikal_avgransning_max);
    if ((minA === null && maxA === null) || (minB === null && maxB === null)) return true;
    const loA = minA ?? -Infinity;
    const hiA = maxA ?? Infinity;
    const loB = minB ?? -Infinity;
    const hiB = maxB ?? Infinity;
    if (loA > hiA || loB > hiB) return true;
    return !(hiA <= loB || hiB <= loA);
  };

  const buildableZonePolys: PcPolygon[] = [];
  for (const anv of anvItems) {
    const baseCode = anv.primar.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
    if (anv.form === 'Allmän plats' || anv.form === 'Vattenområde') continue;
    if (anv.form !== 'Kvartersmark' && !BUILDABLE_KVARTERSMARK_CODES.has(baseCode)) continue;

    // Exclude underground anvandningsomrade layers (vertikal_avgransning_max <= groundZ, matching envelope3d.ts)
    const vMax = parseOptVert(anv.props.vertikal_avgransning_max);
    const zoneGroundZ = resolveZoneGroundZ(anv.polys[0]);
    if (vMax !== null && vMax <= zoneGroundZ) continue;

    const zoneExclusions = unionPolygons([
      ...prickEntries.filter((e) => vertRangesOverlap(anv.props, e.props)).flatMap((e) => e.polys),
      ...korsEntries.filter((e) => vertRangesOverlap(anv.props, e.props)).flatMap((e) => e.polys),
      ...underEntries.filter((e) => vertRangesOverlap(anv.props, e.props)).flatMap((e) => e.polys),
    ]);
    const bZones = differencePolygons(anv.polys, zoneExclusions);
    buildableZonePolys.push(...bZones);
  }
  const buildableAreaM2 = finiteOrZero(multiPolygonArea2D(unionPolygons(buildableZonePolys)));

  // Run 3D envelope to obtain BYA, height, and volume
  const envelope = build3dEnvelope(
    {
      planomrade: layers.planomrade,
      anvandningsomrade: layers.anvandningsomrade,
      egenskapsomrade: layers.egenskapsomrade,
      egenskapspunkt: layers.egenskapspunkt,
      grundkarta_hojd: opts?.gkHojdkurvor,
    },
    {
      defaultFloorHeightM: floorHeightM,
      includeGables: true,
      includeUnderMark: false,
    },
  );

  let estimatedBtaM2 = 0;
  let residentialBtaM2 = 0;
  const anvByUuid = new Map<string, { beteckning: string; primar: string; areaM2: number; polys: PcPolygon[] }>();
  for (const item of anvItems) {
    if (item.uuid) {
      anvByUuid.set(item.uuid, {
        beteckning: item.beteckning,
        primar: item.primar,
        areaM2: multiPolygonArea2D(item.polys),
        polys: item.polys,
      });
    }
  }

  for (const feat of envelope.features) {
    if (feat.properties.part_type !== 'facade') continue;
    const fpArea = Number(feat.properties.footprint_area_m2 ?? 0);
    if (!Number.isFinite(fpArea) || fpArea <= 0) continue;

    const hBasis = String(feat.properties.height_basis ?? '');
    const topZ = Number(feat.properties.top_z_m ?? 0);
    const baseZ = Number(feat.properties.base_z_m ?? 0);
    const rawH = Number.isFinite(topZ) && Number.isFinite(baseZ) ? topZ - baseZ : 0;
    const facadeH = Math.max(floorHeightM, rawH);
    const floors =
      hBasis === 'vaningar'
        ? Math.max(1, Math.round(facadeH / floorHeightM))
        : Math.max(1, Math.floor((facadeH + 0.1) / floorHeightM));

    let zoneBta = fpArea * floors;
    const srcAnv = anvByUuid.get(String(feat.properties.source_anvandning_uuid ?? ''));
    if (srcAnv) {
      for (const cap of eBtaCaps) {
        if (multiPolygonArea2D(intersectPolygons(srcAnv.polys, cap.polys)) > 1e-2) {
          const capVal =
            cap.kind === 'bta_pct' ? srcAnv.areaM2 * (cap.val / 100.0) : cap.val;
          if (Number.isFinite(capVal) && capVal > 0 && capVal < zoneBta) {
            zoneBta = capVal;
          }
        }
      }
    }

    if (!Number.isFinite(zoneBta) || zoneBta < 0) continue;
    estimatedBtaM2 += zoneBta;

    const bet = String(feat.properties.primar_beteckning ?? '').trim().toUpperCase();
    const fullBet = (srcAnv?.beteckning ?? bet).toUpperCase();
    const baseLetters = fullBet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#\s]+/g, '');
    if (baseLetters.includes('B')) {
      if (baseLetters === 'B') {
        residentialBtaM2 += zoneBta;
      } else {
        // Mixed use (e.g. BC): assume ground floor non-residential when > 1 floor
        const resShare = floors > 1 ? (floors - 1) / floors : 0.5;
        residentialBtaM2 += zoneBta * resShare;
      }
    }
  }

  const allowedByaM2 = roundDecimals(finiteOrZero(envelope.totalFootprintM2), 1);
  const roundedBtaM2 = roundDecimals(finiteOrZero(estimatedBtaM2), 1);
  const estimatedVolumeM3 = roundDecimals(finiteOrZero(envelope.totalVolumeM3), 1);
  const estimatedDwellingCount =
    Number.isFinite(residentialBtaM2) && residentialBtaM2 > 0
      ? Math.max(1, Math.round(residentialBtaM2 / apartmentSizeM2))
      : 0;

  const exploateringstalBta =
    planAreaM2 > 0 && kvartersmarkM2 > 0 ? roundDecimals(roundedBtaM2 / planAreaM2, 3) : null;
  const exploateringstalBya =
    planAreaM2 > 0 && kvartersmarkM2 > 0 ? roundDecimals(allowedByaM2 / planAreaM2, 3) : null;
  const greenSharePct =
    denomArea > 0 ? roundDecimals(Math.min(100, (greenAreaM2 / denomArea) * 100), 1) : 0;

  const affectedProperties = computeAffectedProperties(
    effectivePlanPolys,
    planAreaM2,
    anvItems,
    adjacentBufferM,
    opts,
  );

  return {
    planAreaM2: roundDecimals(planAreaM2, 1),
    planAreaHa: roundDecimals(planAreaHa, 4),
    kvartersmarkM2: roundDecimals(kvartersmarkM2, 1),
    allmanPlatsM2: roundDecimals(allmanPlatsM2, 1),
    vattenomradeM2: roundDecimals(vattenomradeM2, 1),
    usageBreakdown,
    buildableAreaM2: roundDecimals(buildableAreaM2, 1),
    allowedByaM2,
    estimatedBtaM2: roundedBtaM2,
    estimatedVolumeM3,
    estimatedDwellingCount,
    floorHeightM,
    apartmentSizeM2,
    exploateringstalBta,
    exploateringstalBya,
    greenSharePct,
    prickmarkM2: roundDecimals(prickmarkM2, 1),
    korsmarkM2: roundDecimals(korsmarkM2, 1),
    affectedProperties,
    attribution: CATALOG_ATTRIBUTION,
  };
}

function csvEscape(cell: string | number): string {
  const s = String(cell);
  if (s.includes(';') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function formatKeyFiguresCsv(report: PlanKeyFiguresReport): string {
  const lines: string[] = [];
  const row = (...cols: Array<string | number>): void => {
    lines.push(cols.map(csvEscape).join(';'));
  };

  row('Avsnitt', 'Nyckeltal', 'Värde', 'Enhet', 'Notering');
  row('Sammanfattning', 'Planområdesarea', formateraHogst(report.planAreaM2, 1), 'm²', `${formateraHogst(report.planAreaHa, 4)} ha`);
  row('Sammanfattning', 'Kvartersmark', formateraHogst(report.kvartersmarkM2, 1), 'm²', '');
  row('Sammanfattning', 'Allmän plats', formateraHogst(report.allmanPlatsM2, 1), 'm²', '');
  row('Sammanfattning', 'Vattenområde', formateraHogst(report.vattenomradeM2, 1), 'm²', '');
  row('Sammanfattning', 'Byggbar markyta (exkl. prick/korsmark)', formateraHogst(report.buildableAreaM2, 1), 'm²', '');
  row('Sammanfattning', 'Prickmark', formateraHogst(report.prickmarkM2, 1), 'm²', '');
  row('Sammanfattning', 'Korsmark', formateraHogst(report.korsmarkM2, 1), 'm²', '');
  row('Sammanfattning', 'Tillåten BYA', formateraHogst(report.allowedByaM2, 1), 'm²', '');
  row('Sammanfattning', 'Uppskattad BTA', formateraHogst(report.estimatedBtaM2, 1), 'm²', `Våningshöjd ${formateraHogst(report.floorHeightM, 2)} m`);
  row('Sammanfattning', 'Uppskattad byggnadsvolym', formateraHogst(report.estimatedVolumeM3, 1), 'm³', '');
  row('Sammanfattning', 'Exploateringstal (e-tal BTA)', report.exploateringstalBta !== null ? formateraHogst(report.exploateringstalBta, 3) : '-', '-', '');
  row('Sammanfattning', 'Exploateringstal (BYA)', report.exploateringstalBya !== null ? formateraHogst(report.exploateringstalBya, 3) : '-', '-', '');
  row('Sammanfattning', 'Grönyteandel', formateraHogst(report.greenSharePct, 1), '%', '');
  row('Sammanfattning', 'Uppskattat antal lägenheter', report.estimatedDwellingCount, 'st', `Snitt ${formateraHogst(report.apartmentSizeM2, 0)} m²/lgh`);

  lines.push('');
  row('Markanvändning', 'Beteckning', 'Användningsform', 'Area (m²)', 'Area (ha)', 'Andel (%)');
  for (const u of report.usageBreakdown) {
    row(
      'Markanvändning',
      u.beteckning,
      u.anvandningsform,
      formateraHogst(u.areaM2, 1),
      formateraHogst(u.areaHa, 4),
      formateraHogst(u.sharePct, 1),
    );
  }

  lines.push('');
  row('Berörda fastigheter', 'Fastighetsbeteckning', 'Relation', 'Min avstånd (m)', 'Berörd area (m²)', 'Andel av plan (%)', 'Användning');
  for (const p of report.affectedProperties) {
    row(
      'Berörda fastigheter',
      p.fastighetsbeteckning,
      p.relation === 'inom_planomrade' ? 'Inom planområde' : 'Granne (inom buffert)',
      formateraHogst(p.minDistanceM, 2),
      formateraHogst(p.affectedAreaM2, 1),
      formateraHogst(p.shareOfPlanPct, 1),
      p.usageCodes.join(', '),
    );
  }

  lines.push('');
  row('Källa', report.attribution);
  return lines.join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatKeyFiguresClipboardTable(report: PlanKeyFiguresReport): {
  readonly html: string;
  readonly tsv: string;
} {
  const summaryRows: Array<readonly [string, string, string]> = [
    ['Planområdesarea', `${formatera(report.planAreaM2, 1)} m²`, `${formatera(report.planAreaHa, 4)} ha`],
    ['Kvartersmark', `${formatera(report.kvartersmarkM2, 1)} m²`, ''],
    ['Allmän plats', `${formatera(report.allmanPlatsM2, 1)} m²`, ''],
    ['Vattenområde', `${formatera(report.vattenomradeM2, 1)} m²`, ''],
    ['Byggbar yta', `${formatera(report.buildableAreaM2, 1)} m²`, 'Exkl. prick-/korsmark'],
    ['Prickmark', `${formatera(report.prickmarkM2, 1)} m²`, ''],
    ['Korsmark', `${formatera(report.korsmarkM2, 1)} m²`, ''],
    ['Tillåten BYA', `${formatera(report.allowedByaM2, 1)} m²`, ''],
    ['Uppskattad BTA', `${formatera(report.estimatedBtaM2, 1)} m²`, `Våningshöjd ${formateraHogst(report.floorHeightM, 2)} m`],
    ['Uppskattad volym', `${formatera(report.estimatedVolumeM3, 1)} m³`, ''],
    ['Exploateringstal (BTA)', report.exploateringstalBta !== null ? formatera(report.exploateringstalBta, 2) : '–', ''],
    ['Exploateringstal (BYA)', report.exploateringstalBya !== null ? formatera(report.exploateringstalBya, 2) : '–', ''],
    ['Grönyteandel', `${formatera(report.greenSharePct, 1)} %`, ''],
    ['Uppskattat antal lägenheter', `${report.estimatedDwellingCount} st`, `à ${formateraHogst(report.apartmentSizeM2, 0)} m²`],
  ];

  const tsvLines: string[] = [
    'Nyckeltal\tVärde\tNotering',
    ...summaryRows.map((r) => `${r[0]}\t${r[1]}\t${r[2]}`),
  ];

  if (report.usageBreakdown.length > 0) {
    tsvLines.push('', 'Beteckning\tAnvändningsform\tArea (m²)\tArea (ha)\tAndel (%)');
    for (const u of report.usageBreakdown) {
      tsvLines.push(
        `${u.beteckning}\t${u.anvandningsform}\t${formatera(u.areaM2, 1)}\t${formatera(u.areaHa, 4)}\t${formatera(u.sharePct, 1)}`,
      );
    }
  }

  if (report.affectedProperties.length > 0) {
    tsvLines.push('', 'Fastighetsbeteckning\tRelation\tAvstånd (m)\tArea i plan (m²)\tAndel (%)\tAnvändning');
    for (const p of report.affectedProperties) {
      tsvLines.push(
        `${p.fastighetsbeteckning}\t${p.relation === 'inom_planomrade' ? 'Inom planområde' : 'Granne'}\t${formateraHogst(p.minDistanceM, 2)}\t${formatera(p.affectedAreaM2, 1)}\t${formatera(p.shareOfPlanPct, 1)}\t${p.usageCodes.join(', ')}`,
      );
    }
  }
  tsvLines.push('', report.attribution);

  const htmlParts: string[] = [
    '<div>',
    '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:sans-serif;font-size:10pt;">',
    '<thead><tr><th align="left">Nyckeltal</th><th align="right">Värde</th><th align="left">Notering</th></tr></thead>',
    '<tbody>',
    ...summaryRows.map(
      (r) =>
        `<tr><td>${escapeHtml(r[0])}</td><td align="right">${escapeHtml(r[1])}</td><td>${escapeHtml(r[2])}</td></tr>`,
    ),
    '</tbody></table>',
  ];

  if (report.usageBreakdown.length > 0) {
    htmlParts.push(
      '<br/><table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:sans-serif;font-size:10pt;">',
      '<thead><tr><th align="left">Beteckning</th><th align="left">Användningsform</th><th align="right">Area (m²)</th><th align="right">Area (ha)</th><th align="right">Andel (%)</th></tr></thead>',
      '<tbody>',
      ...report.usageBreakdown.map(
        (u) =>
          `<tr><td>${escapeHtml(u.beteckning)}</td><td>${escapeHtml(u.anvandningsform)}</td><td align="right">${escapeHtml(formatera(u.areaM2, 1))}</td><td align="right">${escapeHtml(formatera(u.areaHa, 4))}</td><td align="right">${escapeHtml(formatera(u.sharePct, 1))}</td></tr>`,
      ),
      '</tbody></table>',
    );
  }

  if (report.affectedProperties.length > 0) {
    htmlParts.push(
      '<br/><table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:sans-serif;font-size:10pt;">',
      '<thead><tr><th align="left">Fastighetsbeteckning</th><th align="left">Relation</th><th align="right">Avstånd (m)</th><th align="right">Area i plan (m²)</th><th align="right">Andel (%)</th><th align="left">Användning</th></tr></thead>',
      '<tbody>',
      ...report.affectedProperties.map(
        (p) =>
          `<tr><td>${escapeHtml(p.fastighetsbeteckning)}</td><td>${escapeHtml(p.relation === 'inom_planomrade' ? 'Inom planområde' : 'Granne')}</td><td align="right">${escapeHtml(formateraHogst(p.minDistanceM, 2))}</td><td align="right">${escapeHtml(formatera(p.affectedAreaM2, 1))}</td><td align="right">${escapeHtml(formatera(p.shareOfPlanPct, 1))}</td><td>${escapeHtml(p.usageCodes.join(', '))}</td></tr>`,
      ),
      '</tbody></table>',
    );
  }

  htmlParts.push(`<p style="font-size:9pt;color:#555;">${escapeHtml(report.attribution)}</p></div>`);

  return {
    html: htmlParts.join('\n'),
    tsv: tsvLines.join('\n'),
  };
}
