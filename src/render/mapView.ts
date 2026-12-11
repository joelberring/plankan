import RBush from 'rbush';
import {
  NEUTRAL_PROFILE_ID,
  adjustHexLuminance,
  chooseBestScale,
  generateIllustrationsplan,
  getIllustrationStyle,
  getProfile,
  gridIntervalM,
  resolveFillColor,
  SBK_DASH_MM,
  toSubscript,
  type DetaljplanLayerName,
  type EngineFeature,
  type EngineGeometry,
  type IllustrationStyle,
  type PlanLayersMap,
  type PropertyScalar,
} from '../engine';
import type { MapPainter } from './mapPainter';
import {
  drawCrossMarker,
  drawEgenskapslinjeSymbol,
  drawHeightPointMarker,
  drawKorsmarkPattern,
  drawPrickmarkPattern,
  drawRingmarkPattern,
  drawSecondaryEgenskapsBorder,
  drawUndermarkPattern,
  tracePolygonRings,
  tracePolyline,
  walkPolylineMarkers,
  type PaperBBox,
  type PaperPoint,
  type PaperPolygon,
} from './symbols';

export interface MapViewport {
  readonly boxMm: readonly [number, number, number, number];
  readonly centerE: number;
  readonly centerN: number;
  readonly scale: number;
  readonly originE?: number;
  readonly originN?: number;
  readonly fs?: number;
}

export interface GrundkartaLayerRenderItem {
  readonly tableName: string;
  readonly sourceDxfLayer?: string;
  readonly sourceFileName?: string;
  readonly visible: boolean;
  readonly opacity: number;
  readonly features: readonly EngineFeature[];
  /** Optional custom stroke/label tint for imported CAD-underlag (e.g. arkitekt A-ritning). */
  readonly colorOverride?: string;
}

export interface CadOverlayGap {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly distanceM?: number;
}

export interface CadOverlayGuide {
  readonly a: readonly [number, number];
  readonly b: readonly [number, number];
  readonly kind?: string;
}

export interface CadOverlaySnapMarker {
  readonly at: readonly [number, number];
  readonly mode: string;
  readonly label?: string;
}

export interface CadOverlayVertexHandle {
  readonly coord: readonly [number, number];
  readonly kind: 'node' | 'vertex';
  readonly active?: boolean;
}

export interface CadOverlayBoundaryEdge {
  readonly points: readonly (readonly [number, number])[];
  readonly role: string;
  readonly label?: string;
}

export interface CadOverlayDeleteTarget {
  readonly rings?: readonly (readonly (readonly [number, number])[])[];
  readonly lines?: readonly (readonly (readonly [number, number])[])[];
  readonly points?: readonly (readonly [number, number])[];
}

export interface CadOverlaySelectionBox {
  readonly a: readonly [number, number];
  readonly b: readonly [number, number];
  readonly mode: 'window' | 'crossing' | 'delete';
}

export interface CadOverlayIllustrationLine {
  readonly id: string;
  readonly points: readonly (readonly [number, number])[];
  readonly label?: string;
  readonly selected?: boolean;
}

export interface CadOverlayIllustrationText {
  readonly id: string;
  readonly coord: readonly [number, number];
  readonly text: string;
  readonly fontSizePt: number;
  readonly rotationDeg: number;
  readonly selected?: boolean;
}

export interface CadOverlayInput {
  readonly draftPoints?: readonly (readonly [number, number])[];
  readonly previewLineTo?: readonly [number, number] | null;
  readonly previewPolygonRings?: readonly (readonly (readonly [number, number])[])[];
  readonly previewValid?: boolean;
  readonly previewTone?: 'add' | 'remove' | 'warn';
  readonly cadPickPreview?: {
    readonly coords: readonly (readonly [number, number])[];
    readonly isPolygon: boolean;
  } | null;
  readonly openGaps?: readonly CadOverlayGap[];
  readonly looseEnds?: readonly (readonly [number, number])[];
  readonly smartGuideLines?: readonly CadOverlayGuide[];
  readonly snapMarker?: CadOverlaySnapMarker | null;
  readonly unboundBoundaryEdges?: readonly CadOverlayBoundaryEdge[];
  readonly illustrationLines?: readonly CadOverlayIllustrationLine[];
  readonly illustrationTexts?: readonly CadOverlayIllustrationText[];
  readonly hoveredDeleteTarget?: CadOverlayDeleteTarget | null;
  readonly selectionBox?: CadOverlaySelectionBox | null;
  readonly selectedPolygonRings?: readonly (readonly (readonly [number, number])[])[];
  readonly selectedLines?: readonly (readonly (readonly [number, number])[])[];
  readonly selectedPoints?: readonly (readonly [number, number])[];
  readonly editableVertices?: readonly CadOverlayVertexHandle[];
  readonly highlightPoint?: {
    readonly x: number;
    readonly y: number;
    readonly severity?: 'error' | 'warning' | 'info';
  } | null;
}

export type LabelPositionOverrides = Record<string, readonly [number, number]>;

export interface PlacedPlanLabel {
  readonly key: string;
  readonly kind: 'anvandning' | 'egenskap' | 'punkt';
  readonly text: string;
  readonly worldE: number;
  readonly worldN: number;
  readonly paperX: number;
  readonly paperY: number;
  readonly fontPt: number;
  readonly bold: boolean;
  readonly align: 'center' | 'left' | 'right';
  readonly baseline: 'middle' | 'bottom';
  readonly haloWidthMm: number;
  readonly box: PaperBBox;
  readonly isCustom: boolean;
}

export interface MapRenderInput {
  readonly planLayers: PlanLayersMap;
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly profileId?: string;
  readonly showGrid?: boolean;
  readonly showGridLabels?: boolean;
  readonly showPlanLabels?: boolean;
  readonly showGrundkartaLabels?: boolean;
  readonly skipBackground?: boolean;
  readonly skipGrundkarta?: boolean;
  readonly cadOverlay?: CadOverlayInput;
  readonly labelPositions?: LabelPositionOverrides;
}

export type WorldBBox = readonly [number, number, number, number];

export function worldToPaperMm(
  e: number,
  n: number,
  vp: MapViewport,
): PaperPoint {
  const [mx, my, mw, mh] = vp.boxMm;
  const originE = vp.originE ?? vp.centerE;
  const originN = vp.originN ?? vp.centerN;
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const relE = e - originE;
  const relN = n - originN;
  const cRelE = vp.centerE - originE;
  const cRelN = vp.centerN - originN;
  return [
    mx + mw * 0.5 + (relE - cRelE) * mmPerM,
    my + mh * 0.5 - (relN - cRelN) * mmPerM,
  ];
}

export function paperMmToWorld(
  xMm: number,
  yMm: number,
  vp: MapViewport,
): [number, number] {
  const [mx, my, mw, mh] = vp.boxMm;
  const originE = vp.originE ?? vp.centerE;
  const originN = vp.originN ?? vp.centerN;
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const cRelE = vp.centerE - originE;
  const cRelN = vp.centerN - originN;
  return [
    originE + cRelE + (xMm - mx - mw * 0.5) / mmPerM,
    originN + cRelN - (yMm - my - mh * 0.5) / mmPerM,
  ];
}

export function visibleWorldExtent(vp: MapViewport): WorldBBox {
  const [mx, my, mw, mh] = vp.boxMm;
  const [minE, maxN] = paperMmToWorld(mx, my, vp);
  const [maxE, minN] = paperMmToWorld(mx + mw, my + mh, vp);
  return [minE, minN, maxE, maxN];
}

const cachedGeomBBox = new WeakMap<EngineGeometry, WorldBBox | null>();

export function computeGeometryWorldBBox(geom: EngineGeometry | null): WorldBBox | null {
  if (!geom) return null;
  const cached = cachedGeomBBox.get(geom);
  if (cached !== undefined) return cached;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  const visit = (c: readonly number[]): void => {
    if (c.length < 2) return;
    any = true;
    if (c[0] < minX) minX = c[0];
    if (c[0] > maxX) maxX = c[0];
    if (c[1] < minY) minY = c[1];
    if (c[1] > maxY) maxY = c[1];
  };

  const walk = (g: EngineGeometry): void => {
    switch (g.type) {
      case 'Point':
        visit(g.coordinates);
        break;
      case 'LineString':
      case 'MultiPoint':
        for (const c of g.coordinates) visit(c);
        break;
      case 'Polygon':
      case 'MultiLineString':
        for (const part of g.coordinates) {
          for (const c of part) visit(c);
        }
        break;
      case 'MultiPolygon':
      case 'MultiPolygonZ':
        for (const poly of g.coordinates) {
          for (const ring of poly) {
            for (const c of ring) visit(c);
          }
        }
        break;
      case 'GeometryCollection':
        for (const sub of g.geometries) walk(sub);
        break;
    }
  };

  walk(geom);
  const res: WorldBBox | null = any ? [minX, minY, maxX, maxY] : null;
  cachedGeomBBox.set(geom, res);
  return res;
}

export function computePlanBounds(planLayers: PlanLayersMap): WorldBBox | null {
  const targets: readonly DetaljplanLayerName[] =
    planLayers.planomrade.length > 0
      ? ['planomrade']
      : ['anvandningsomrade', 'egenskapsomrade', 'egenskapslinje', 'egenskapspunkt'];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  for (const name of targets) {
    for (const feat of planLayers[name]) {
      const b = computeGeometryWorldBBox(feat.geometry);
      if (!b) continue;
      any = true;
      if (b[0] < minX) minX = b[0];
      if (b[1] < minY) minY = b[1];
      if (b[2] > maxX) maxX = b[2];
      if (b[3] > maxY) maxY = b[3];
    }
  }
  return any ? [minX, minY, maxX, maxY] : null;
}

const EMPTY_GK_FEATURES: readonly EngineFeature[] = [];
const gkSublayerCache = new WeakMap<
  readonly EngineFeature[],
  Map<string, readonly EngineFeature[]>
>();

/**
 * Filters a grundkarta layer's features by `properties.dxf_layer` with WeakMap
 * caching so sublayer array identities stay stable for RBush and bitmap caches.
 */
export function getFilteredGkSublayerFeatures(
  allFeatures: readonly EngineFeature[],
  sourceDxfLayer?: string,
): readonly EngineFeature[] {
  if (sourceDxfLayer === undefined) return allFeatures;
  let byLayer = gkSublayerCache.get(allFeatures);
  if (!byLayer) {
    byLayer = new Map<string, readonly EngineFeature[]>();
    const buckets = new Map<string, EngineFeature[]>();
    for (let i = 0; i < allFeatures.length; i += 1) {
      const f = allFeatures[i];
      const key = propStr(f.properties.dxf_layer).trim();
      let arr = buckets.get(key);
      if (!arr) {
        arr = [];
        buckets.set(key, arr);
      }
      arr.push(f);
    }
    for (const [k, arr] of buckets) {
      byLayer.set(k, arr);
    }
    gkSublayerCache.set(allFeatures, byLayer);
  }
  return byLayer.get(sourceDxfLayer) ?? EMPTY_GK_FEATURES;
}

/**
 * Computes grundkarta world bounds using 1–99 percentile inlier filtering when
 * there are at least 20 features so distant stray CAD objects do not distort fit.
 */
export function computeRobustGrundkartaBounds(
  layers: readonly GrundkartaLayerRenderItem[],
): { bounds: WorldBBox; outlierCount: number } | null {
  const boxes: WorldBBox[] = [];
  const centersX: number[] = [];
  const centersY: number[] = [];

  for (const layer of layers) {
    for (const feat of layer.features) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (
        !wb ||
        !Number.isFinite(wb[0]) ||
        !Number.isFinite(wb[1]) ||
        !Number.isFinite(wb[2]) ||
        !Number.isFinite(wb[3])
      ) {
        continue;
      }
      boxes.push(wb);
      centersX.push(0.5 * (wb[0] + wb[2]));
      centersY.push(0.5 * (wb[1] + wb[3]));
    }
  }

  const n = boxes.length;
  if (n === 0) return null;

  const unionOf = (indices: readonly number[]): WorldBBox => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const i of indices) {
      const b = boxes[i];
      if (b[0] < minX) minX = b[0];
      if (b[1] < minY) minY = b[1];
      if (b[2] > maxX) maxX = b[2];
      if (b[3] > maxY) maxY = b[3];
    }
    return [minX, minY, maxX, maxY];
  };

  if (n < 20) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of boxes) {
      if (b[0] < minX) minX = b[0];
      if (b[1] < minY) minY = b[1];
      if (b[2] > maxX) maxX = b[2];
      if (b[3] > maxY) maxY = b[3];
    }
    return { bounds: [minX, minY, maxX, maxY], outlierCount: 0 };
  }

  const sortedX = [...centersX].sort((a, b) => a - b);
  const sortedY = [...centersY].sort((a, b) => a - b);
  const loIdx = Math.max(1, Math.floor(n * 0.01));
  const hiIdx = Math.min(n - 2, n - 1 - loIdx);

  const p01X = sortedX[loIdx];
  const p99X = sortedX[hiIdx];
  const p01Y = sortedY[loIdx];
  const p99Y = sortedY[hiIdx];

  const spanX = Math.max(10, p99X - p01X);
  const spanY = Math.max(10, p99Y - p01Y);
  const minFenceX = p01X - spanX * 0.5;
  const maxFenceX = p99X + spanX * 0.5;
  const minFenceY = p01Y - spanY * 0.5;
  const maxFenceY = p99Y + spanY * 0.5;

  const inliers: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const cx = centersX[i];
    const cy = centersY[i];
    if (cx >= minFenceX && cx <= maxFenceX && cy >= minFenceY && cy <= maxFenceY) {
      inliers.push(i);
    }
  }

  if (inliers.length === 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of boxes) {
      if (b[0] < minX) minX = b[0];
      if (b[1] < minY) minY = b[1];
      if (b[2] > maxX) maxX = b[2];
      if (b[3] > maxY) maxY = b[3];
    }
    return { bounds: [minX, minY, maxX, maxY], outlierCount: 0 };
  }

  return {
    bounds: unionOf(inliers),
    outlierCount: n - inliers.length,
  };
}

export const MAP_SCALE_CHOICES: readonly number[] = [
  20, 50, 100, 200, 400, 500, 1000, 2000, 5000, 10000, 20000,
];

/**
 * Selects a map fit scale (supporting up to 1:20000 for large grundkartas)
 * while delegating <= 1:5000 plan extents to chooseBestScale.
 */
export function chooseMapFitScale(
  extentWM: number,
  extentHM: number,
  viewWMm: number,
  viewHMm: number,
): number {
  const w = Math.max(10, extentWM);
  const h = Math.max(10, extentHM);
  if (viewWMm <= 0 || viewHMm <= 0) return 1000;
  const fillAt5000 = Math.max((w * 1000.0) / 5000 / viewWMm, (h * 1000.0) / 5000 / viewHMm);
  if (fillAt5000 <= 0.8) {
    return chooseBestScale(w, h, viewWMm, viewHMm);
  }
  // Larger than a standard plan scale (typically a whole grundkarta): pick a
  // free scale that fills about 92 % of the view, rounded up to whole 500s,
  // instead of jumping to 1:10000 or 1:20000 and leaving most of the view empty.
  const needed = Math.max((w * 1000.0) / (viewWMm * 0.92), (h * 1000.0) / (viewHMm * 0.92));
  return Math.min(20000, Math.ceil(needed / 500) * 500);
}

function bboxesOverlap(a: WorldBBox, b: WorldBBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function toPaperPolygons(geom: EngineGeometry | null, vp: MapViewport): PaperPolygon[] {
  if (!geom) return [];
  if (geom.type === 'Polygon') {
    return [geom.coordinates.map((ring) => ring.map((c) => worldToPaperMm(c[0], c[1], vp)))];
  }
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    return geom.coordinates.map((poly) =>
      poly.map((ring) => ring.map((c) => worldToPaperMm(c[0], c[1], vp))),
    );
  }
  if (geom.type === 'GeometryCollection') {
    const out: PaperPolygon[] = [];
    for (const sub of geom.geometries) out.push(...toPaperPolygons(sub, vp));
    return out;
  }
  return [];
}

function toPaperLines(geom: EngineGeometry | null, vp: MapViewport): PaperPoint[][] {
  if (!geom) return [];
  if (geom.type === 'LineString') {
    return [geom.coordinates.map((c) => worldToPaperMm(c[0], c[1], vp))];
  }
  if (geom.type === 'MultiLineString') {
    return geom.coordinates.map((line) => line.map((c) => worldToPaperMm(c[0], c[1], vp)));
  }
  if (geom.type === 'GeometryCollection') {
    const out: PaperPoint[][] = [];
    for (const sub of geom.geometries) out.push(...toPaperLines(sub, vp));
    return out;
  }
  return [];
}

function toPaperPoints(geom: EngineGeometry | null, vp: MapViewport): PaperPoint[] {
  if (!geom) return [];
  if (geom.type === 'Point') {
    return [worldToPaperMm(geom.coordinates[0], geom.coordinates[1], vp)];
  }
  if (geom.type === 'MultiPoint') {
    return geom.coordinates.map((c) => worldToPaperMm(c[0], c[1], vp));
  }
  if (geom.type === 'GeometryCollection') {
    const out: PaperPoint[] = [];
    for (const sub of geom.geometries) out.push(...toPaperPoints(sub, vp));
    return out;
  }
  return [];
}

function paperPolyBBox(poly: PaperPolygon): PaperBBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of poly) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, minY, maxX, maxY };
}

function pointInRingMm(px: number, py: number, ring: readonly PaperPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPaperPolygon(px: number, py: number, poly: PaperPolygon): boolean {
  if (poly.length === 0 || !pointInRingMm(px, py, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRingMm(px, py, poly[i])) return false;
  }
  return true;
}

function distToPolygonBoundaryMm(px: number, py: number, poly: PaperPolygon): number {
  let bestSq = Infinity;
  for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0];
      const ay = ring[i][1];
      const bx = ring[i + 1][0];
      const by = ring[i + 1][1];
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const qx = ax + t * dx;
      const qy = ay + t * dy;
      const dSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
      if (dSq < bestSq) bestSq = dSq;
    }
  }
  return Math.sqrt(bestSq);
}

/** Pole-of-inaccessibility interior label point (handles L-shaped polygons like GATA). */
function polygonLabelCandidateMm(poly: PaperPolygon): {
  readonly point: PaperPoint;
  readonly dist: number;
  readonly box: PaperBBox;
} {
  const bbox = paperPolyBBox(poly);
  const cx = 0.5 * (bbox.minX + bbox.maxX);
  const cy = 0.5 * (bbox.minY + bbox.maxY);
  const w = bbox.maxX - bbox.minX;
  const h = bbox.maxY - bbox.minY;
  if (w <= 0 || h <= 0) {
    return { point: [cx, cy], dist: -1, box: bbox };
  }

  let bestX = cx;
  let bestY = cy;
  let bestDist = pointInPaperPolygon(cx, cy, poly)
    ? distToPolygonBoundaryMm(cx, cy, poly)
    : -1;

  const steps = 12;
  for (let ix = 1; ix < steps; ix++) {
    const px = bbox.minX + (w * ix) / steps;
    for (let iy = 1; iy < steps; iy++) {
      const py = bbox.minY + (h * iy) / steps;
      if (!pointInPaperPolygon(px, py, poly)) continue;
      const d = distToPolygonBoundaryMm(px, py, poly);
      if (d > bestDist) {
        bestDist = d;
        bestX = px;
        bestY = py;
      }
    }
  }

  // Recursive 2-step refinement around the best interior point
  const refine = (
    curX: number,
    curY: number,
    curDist: number,
    halfX: number,
    halfY: number,
    depth: number,
  ): readonly [number, number, number] => {
    if (depth <= 0 || (halfX <= 1e-6 && halfY <= 1e-6)) {
      return [curX, curY, curDist];
    }
    let nx = curX;
    let ny = curY;
    let nd = curDist;
    const subSteps = 2;
    for (let ix = -subSteps; ix <= subSteps; ix++) {
      const px = curX + (halfX * ix) / subSteps;
      for (let iy = -subSteps; iy <= subSteps; iy++) {
        if (ix === 0 && iy === 0) continue;
        const py = curY + (halfY * iy) / subSteps;
        if (!pointInPaperPolygon(px, py, poly)) continue;
        const d = distToPolygonBoundaryMm(px, py, poly);
        if (d > nd) {
          nd = d;
          nx = px;
          ny = py;
        }
      }
    }
    return refine(nx, ny, nd, halfX * 0.5, halfY * 0.5, depth - 1);
  };

  [bestX, bestY, bestDist] = refine(bestX, bestY, bestDist, w / steps, h / steps, 2);

  return { point: [bestX, bestY], dist: bestDist, box: bbox };
}

function polygonLabelPointMm(poly: PaperPolygon): PaperPoint {
  return polygonLabelCandidateMm(poly).point;
}

function multiPolygonLabelPointMm(polys: readonly PaperPolygon[]): {
  readonly point: PaperPoint;
  readonly polyBox: PaperBBox;
} {
  let best = polygonLabelCandidateMm(polys[0]);
  for (let i = 1; i < polys.length; i++) {
    const cand = polygonLabelCandidateMm(polys[i]);
    if (cand.dist > best.dist) {
      best = cand;
    }
  }
  return { point: best.point, polyBox: best.box };
}

function propStr(val: PropertyScalar | undefined): string {
  return val === null || val === undefined ? '' : String(val);
}

function formatParcelLabel(raw: string): [string, string] {
  const cleaned = raw.trim();
  const match = /[ :]*([0-9][0-9:]*)\s*$/.exec(cleaned);
  if (match) {
    const numPart = match[1].trim();
    const blockPart = cleaned.slice(0, match.index).trim().toUpperCase();
    return [blockPart, numPart];
  }
  return [cleaned.toUpperCase(), ''];
}

function offsetPaperPolyline(
  line: readonly PaperPoint[],
  offsetMm: number,
): PaperPoint[] {
  if (Math.abs(offsetMm) < 1e-6 || line.length < 2) return [...line];
  const segNormals: Array<readonly [number, number]> = [];
  for (let i = 0; i < line.length - 1; i++) {
    const dx = line[i + 1][0] - line[i][0];
    const dy = line[i + 1][1] - line[i][1];
    const len = Math.hypot(dx, dy);
    if (len <= 1e-9) {
      segNormals.push([0, 0]);
    } else {
      segNormals.push([-dy / len, dx / len]);
    }
  }
  const out: PaperPoint[] = [];
  for (let i = 0; i < line.length; i++) {
    let nx = 0;
    let ny = 0;
    if (i === 0) {
      [nx, ny] = segNormals[0];
    } else if (i === line.length - 1) {
      [nx, ny] = segNormals[segNormals.length - 1];
    } else {
      const a = segNormals[i - 1];
      const b = segNormals[i];
      const sx = a[0] + b[0];
      const sy = a[1] + b[1];
      const sl = Math.hypot(sx, sy);
      if (sl > 1e-6) {
        nx = sx / sl;
        ny = sy / sl;
      } else {
        [nx, ny] = b;
      }
    }
    out.push([line[i][0] + nx * offsetMm, line[i][1] + ny * offsetMm]);
  }
  return out;
}

function canonicalPaperLineKey(line: readonly PaperPoint[]): string {
  const fwd = line.map(([x, y]) => `${Math.round(x * 100)}:${Math.round(y * 100)}`).join(',');
  const rev = [...line]
    .reverse()
    .map(([x, y]) => `${Math.round(x * 100)}:${Math.round(y * 100)}`)
    .join(',');
  return fwd <= rev ? fwd : rev;
}

function formatLineSymbolLabel(props: Record<string, PropertyScalar>): string {
  const bet = propStr(props.beteckning).trim();
  if (bet) return toSubscript(bet);
  const sym = propStr(props.symbol_typ).trim().toLowerCase();
  if (sym === 'utfartsforbud') return 'Utfartsförbud';
  if (sym === 'stangsel') return 'Stängsel';
  if (sym === 'fasadliv') return 'Fasadliv';
  if (sym) return sym;
  return propStr(props.formulering).trim().slice(0, 22) || 'Egenskapslinje';
}

function lineMidpointAndAngle(line: readonly PaperPoint[]): {
  x: number;
  y: number;
  angleRad: number;
  lengthMm: number;
} | null {
  if (line.length < 2) return null;
  let totalLen = 0;
  for (let i = 0; i < line.length - 1; i++) {
    totalLen += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  }
  if (totalLen <= 0.1) return null;
  const target = totalLen * 0.5;
  let acc = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const ax = line[i][0];
    const ay = line[i][1];
    const bx = line[i + 1][0];
    const by = line[i + 1][1];
    const segLen = Math.hypot(bx - ax, by - ay);
    if (acc + segLen >= target) {
      const t = segLen > 0 ? (target - acc) / segLen : 0;
      let ang = Math.atan2(by - ay, bx - ax);
      if (ang > Math.PI * 0.5) ang -= Math.PI;
      else if (ang < -Math.PI * 0.5) ang += Math.PI;
      return {
        x: ax + t * (bx - ax),
        y: ay + t * (by - ay),
        angleRad: ang,
        lengthMm: totalLen,
      };
    }
    acc += segLen;
  }
  return null;
}

interface GkTreeItem {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly feature: EngineFeature;
}

const gkSpatialTreeCache = new WeakMap<readonly EngineFeature[], RBush<GkTreeItem>>();

function queryVisibleGkFeatures(
  features: readonly EngineFeature[],
  visExtent: WorldBBox,
): readonly EngineFeature[] {
  if (features.length <= 500) return features;
  let tree = gkSpatialTreeCache.get(features);
  if (!tree) {
    tree = new RBush<GkTreeItem>();
    const items: GkTreeItem[] = [];
    for (let i = 0; i < features.length; i += 1) {
      const f = features[i];
      const wb = computeGeometryWorldBBox(f.geometry);
      if (!wb) continue;
      items.push({
        minX: wb[0],
        minY: wb[1],
        maxX: wb[2],
        maxY: wb[3],
        feature: f,
      });
    }
    tree.load(items);
    gkSpatialTreeCache.set(features, tree);
  }
  const hits = tree.search({
    minX: visExtent[0],
    minY: visExtent[1],
    maxX: visExtent[2],
    maxY: visExtent[3],
  });
  return hits.map((h) => h.feature);
}

const gkHasCadTextCache = new WeakMap<readonly EngineFeature[], boolean>();

function gkFeaturesHaveCadText(features: readonly EngineFeature[]): boolean {
  const cached = gkHasCadTextCache.get(features);
  if (cached !== undefined) return cached;
  let found = false;
  for (let i = 0; i < features.length; i += 1) {
    if (propStr(features[i].properties.text).trim().length > 0) {
      found = true;
      break;
    }
  }
  gkHasCadTextCache.set(features, found);
  return found;
}

export function renderGrundkarta(
  painter: MapPainter,
  layers: readonly GrundkartaLayerRenderItem[],
  visExtent: WorldBBox,
  vp: MapViewport,
  showLabels: boolean,
): void {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const PT_TO_MM_GK = 25.4 / 72.0;
  const orderWeight = (name: string): number => {
    if (name === 'gk_fastighetsgranser') return 0;
    if (name === 'gk_vagmittlinjer') return 1;
    if (name === 'gk_befintliga_byggnader') return 2;
    if (name === 'gk_hojdkurvor') return 3;
    return 4;
  };
  const sorted = [...layers]
    .filter((l) => l.visible && l.opacity > 0)
    .sort((a, b) => orderWeight(a.tableName) - orderWeight(b.tableName));

  const parcelLabels: Array<{ x: number; y: number; block: string; num: string }> = [];
  const roadLabels: Array<{ x: number; y: number; angleRad: number; text: string }> = [];
  const contourLabels: Array<{ x: number; y: number; angleRad: number; text: string }> = [];
  const dxfTextLabels: Array<{
    x: number;
    y: number;
    angleRad: number;
    text: string;
    opacity: number;
    fontPt: number;
    colorHex: string;
  }> = [];
  let hasContourCadText = false;

  for (const gk of sorted) {
    const name = gk.tableName;
    const op = Math.max(0, Math.min(1, gk.opacity));
    const isParcel = name === 'gk_fastighetsgranser';
    const isBuilding = name === 'gk_befintliga_byggnader';
    const isContour = name === 'gk_hojdkurvor';
    const isRoad = name === 'gk_vagmittlinjer';
    const contourHasCadText = isContour && gkFeaturesHaveCadText(gk.features);
    if (contourHasCadText) {
      hasContourCadText = true;
    }

    painter.save();
    if (gk.colorOverride) {
      painter.setStroke(gk.colorOverride, 0.16, op);
      painter.setDash([]);
    } else if (isContour) {
      painter.setStroke('#00B85C', 0.13, op);
      painter.setDash([]);
    } else if (isParcel) {
      painter.setStroke('#8C8C8C', 0.13, op);
      painter.setDash([2.4, 1.2]);
    } else if (isBuilding) {
      painter.setStroke('#8C8C8C', 0.18, op);
      painter.setDash([]);
    } else {
      painter.setStroke('#8C8C8C', 0.13, op);
      painter.setDash([]);
    }
    painter.setLineCap('butt');
    painter.setLineJoin('miter');

    const visibleFeats = queryVisibleGkFeatures(gk.features, visExtent);
    const useBatchedStroke = visibleFeats.length > 200;
    const skipSubpixel = visibleFeats.length > 1200;
    let batchedCount = 0;
    if (useBatchedStroke) painter.beginPath();

    const flushBatch = (): void => {
      if (batchedCount > 0) {
        painter.stroke();
        painter.beginPath();
        batchedCount = 0;
      }
    };

    for (let fi = 0; fi < visibleFeats.length; fi += 1) {
      const feat = visibleFeats[fi];
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      if (
        skipSubpixel &&
        feat.geometry?.type !== 'Point' &&
        Math.max(wb[2] - wb[0], wb[3] - wb[1]) * mmPerM < 0.12
      ) {
        continue;
      }

      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length > 0) {
        for (const poly of polys) {
          if (useBatchedStroke) {
            for (const ring of poly) {
              if (ring.length < 2) continue;
              painter.moveTo(ring[0][0], ring[0][1]);
              for (let ri = 1; ri < ring.length; ri += 1) {
                painter.lineTo(ring[ri][0], ring[ri][1]);
              }
              painter.closePath();
            }
            batchedCount += 1;
            if (batchedCount >= 400) flushBatch();
          } else {
            tracePolygonRings(painter, poly);
            painter.stroke();
          }

          if (showLabels && isParcel) {
            const rawText = propStr(feat.properties.fastighet);
            if (rawText) {
              const pb = paperPolyBBox(poly);
              if (pb.maxX - pb.minX >= 10 && pb.maxY - pb.minY >= 6) {
                const [lx, ly] = polygonLabelPointMm(poly);
                const [block, num] = formatParcelLabel(rawText);
                parcelLabels.push({ x: lx, y: ly, block, num });
              }
            }
          }
        }
        continue;
      }

      const lines = toPaperLines(feat.geometry, vp);
      if (lines.length > 0) {
        for (const line of lines) {
          if (useBatchedStroke) {
            if (line.length >= 2) {
              painter.moveTo(line[0][0], line[0][1]);
              for (let li = 1; li < line.length; li += 1) {
                painter.lineTo(line[li][0], line[li][1]);
              }
              batchedCount += 1;
              if (batchedCount >= 400) flushBatch();
            }
          } else {
            tracePolyline(painter, line);
            painter.stroke();
          }

          if (showLabels && (isRoad || (isContour && !contourHasCadText))) {
            const txt = propStr(
              isRoad ? feat.properties.gatunamn : feat.properties.hojd,
            ).trim();
            if (txt) {
              const mid = lineMidpointAndAngle(line);
              if (mid && mid.lengthMm >= 12) {
                if (isRoad) {
                  roadLabels.push({ x: mid.x, y: mid.y, angleRad: mid.angleRad, text: txt });
                } else {
                  contourLabels.push({ x: mid.x, y: mid.y, angleRad: mid.angleRad, text: txt });
                }
              }
            }
          }
        }
        continue;
      }

      const pts = toPaperPoints(feat.geometry, vp);
      const dxfText = propStr(feat.properties.text).trim();
      if (dxfText && pts.length > 0) {
        if (isContour) {
          hasContourCadText = true;
        }
        if (showLabels) {
          const rawHeight = Number(feat.properties.text_height_m);
          const heightM = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 1.5;
          const heightMm = heightM * mmPerM;
          if (heightMm >= 1.0) {
            const fontPt = Math.min(72, heightMm / PT_TO_MM_GK);
            const rotDeg = Number(feat.properties.rotation_deg ?? 0);
            const angleRad = Number.isFinite(rotDeg) ? (-rotDeg * Math.PI) / 180 : 0;
            dxfTextLabels.push({
              x: pts[0][0],
              y: pts[0][1],
              angleRad,
              text: dxfText,
              opacity: op,
              fontPt,
              colorHex: gk.colorOverride ?? (isContour ? '#00B85C' : '#8C8C8C'),
            });
          }
        }
        continue;
      }
      if (useBatchedStroke) {
        for (const [px, py] of pts) {
          painter.moveTo(px + 0.45, py);
          painter.arc(px, py, 0.45, 0, Math.PI * 2);
          batchedCount += 1;
          if (batchedCount >= 400) flushBatch();
        }
      } else {
        for (const [px, py] of pts) {
          painter.beginPath();
          painter.arc(px, py, 0.45, 0, Math.PI * 2);
          painter.stroke();
        }
      }
    }
    if (useBatchedStroke) flushBatch();
    painter.restore();
  }

  if (!showLabels) return;

  // Parcel labels
  painter.setFont(9.0, { bold: false, family: 'Arimo' });
  for (const lbl of parcelLabels) {
    if (lbl.block && lbl.num) {
      painter.drawText(lbl.block, lbl.x, lbl.y - 1.6, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#8C8C8C',
        letterSpacingPt: 2.2,
      });
      painter.drawText(lbl.num, lbl.x, lbl.y + 1.8, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#8C8C8C',
        letterSpacingPt: 0.6,
      });
    } else {
      painter.drawText(lbl.block || lbl.num, lbl.x, lbl.y, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#8C8C8C',
        letterSpacingPt: 1.5,
      });
    }
  }

  // Road names
  painter.setFont(6.5, { bold: false, family: 'Arimo' });
  for (const lbl of roadLabels) {
    painter.save();
    painter.translate(lbl.x, lbl.y);
    painter.rotate(lbl.angleRad);
    painter.drawText(lbl.text, 0, -0.6, {
      align: 'center',
      baseline: 'bottom',
      colorHex: '#8C8C8C',
      letterSpacingPt: 1.2,
    });
    painter.restore();
  }

  // Contour elevations (skipped when gk_hojdkurvor already contains CAD text labels)
  if (!hasContourCadText && contourLabels.length > 0) {
    painter.setFont(5.5, { bold: false, family: 'Arimo' });
    for (const lbl of contourLabels) {
      painter.save();
      painter.translate(lbl.x, lbl.y);
      painter.rotate(lbl.angleRad);
      painter.drawText(lbl.text, 0, 0, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#00B85C',
        haloColorHex: '#FFFFFF',
        haloWidthMm: 0.5,
      });
      painter.restore();
    }
  }

  // DXF TEXT / MTEXT labels (scaled by world text_height_m)
  for (const lbl of dxfTextLabels) {
    painter.save();
    painter.setFont(lbl.fontPt, { bold: false, family: 'Arimo' });
    painter.translate(lbl.x, lbl.y);
    if (lbl.angleRad !== 0) painter.rotate(lbl.angleRad);
    painter.drawText(lbl.text, 0, 0, {
      align: 'left',
      baseline: 'middle',
      colorHex: lbl.colorHex,
      opacity: lbl.opacity,
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.4,
    });
    painter.restore();
  }
}

const PT_TO_MM_LBL = 25.4 / 72.0;

function estimatePlanLabelBox(
  x: number,
  y: number,
  text: string,
  fontPt: number,
  align: 'center' | 'left' | 'right' = 'center',
  baseline: 'middle' | 'bottom' = 'middle',
): PaperBBox {
  const h = fontPt * PT_TO_MM_LBL * 1.05;
  const w = Math.max(h * 0.8, text.length * fontPt * PT_TO_MM_LBL * 0.62);
  const minX = align === 'center' ? x - w * 0.5 : align === 'right' ? x - w : x;
  const maxX = align === 'center' ? x + w * 0.5 : align === 'right' ? x : x + w;
  const minY = baseline === 'middle' ? y - h * 0.5 : y - h;
  const maxY = baseline === 'middle' ? y + h * 0.5 : y;
  return { minX, minY, maxX, maxY };
}

export function computePlacedPlanLabels(
  data: Pick<MapRenderInput, 'planLayers' | 'profileId' | 'labelPositions'>,
  vp: MapViewport,
): PlacedPlanLabel[] {
  const profileId = data.profileId ?? NEUTRAL_PROFILE_ID;
  const profile = getProfile(profileId);
  const isSbk = String(profile.layoutStyle['cartography'] ?? '').toLowerCase() === 'sbk';
  const visExtent = visibleWorldExtent(vp);
  const overrides = data.labelPositions;

  const anvLabelQueue: Array<{
    key: string;
    x: number;
    y: number;
    text: string;
    polyBox: PaperBBox;
  }> = [];

  data.planLayers.anvandningsomrade.forEach((feat, idx) => {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) return;
    const p = feat.properties;
    const primar = propStr(p.primar_beteckning).trim();
    const komb = propStr(p.kombinerad_beteckning).trim();
    const polys = toPaperPolygons(feat.geometry, vp);
    const labelTxt = (komb || primar).toUpperCase();
    if (labelTxt && polys.length > 0) {
      const uid = propStr(p.objekt_uuid).trim();
      const key = uid
        ? `anv:${uid}`
        : `anv:${idx}:${Math.round(wb[0] * 10)}:${Math.round(wb[1] * 10)}`;
      const best = multiPolygonLabelPointMm(polys);
      anvLabelQueue.push({
        key,
        x: best.point[0],
        y: best.point[1],
        text: labelTxt,
        polyBox: best.polyBox,
      });
    }
  });

  const egLabelBuckets = new Map<
    string,
    { x: number; y: number; tokens: Set<string>; polyBox: PaperBBox }
  >();
  for (const feat of data.planLayers.egenskapsomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const polys = toPaperPolygons(feat.geometry, vp);
    const rawBet = propStr(p.beteckning).trim();
    if (
      rawBet &&
      !((sym === 'prickmark' || sym === 'korsmark' || sym === 'ringmark') && rawBet === '') &&
      polys.length > 0
    ) {
      const subBet = toSubscript(rawBet);
      const bucketKey = `${Math.round(wb[0] * 10)}:${Math.round(wb[1] * 10)}:${Math.round(wb[2] * 10)}:${Math.round(wb[3] * 10)}`;
      const existing = egLabelBuckets.get(bucketKey);
      if (existing) {
        existing.tokens.add(subBet);
      } else {
        const best = multiPolygonLabelPointMm(polys);
        egLabelBuckets.set(bucketKey, {
          x: best.point[0],
          y: best.point[1],
          tokens: new Set([subBet]),
          polyBox: best.polyBox,
        });
      }
    }
  }

  const egLabels = Array.from(egLabelBuckets.entries()).map(([bKey, b]) => ({
    key: `eg:${bKey}`,
    x: b.x,
    y: b.y,
    text: Array.from(b.tokens)
      .sort((a, c) => (a < c ? -1 : a > c ? 1 : 0))
      .join('  '),
    polyBox: b.polyBox,
  }));

  for (const al of anvLabelQueue) {
    if (overrides?.[al.key]) continue;
    for (const el of egLabels) {
      if (overrides?.[el.key]) continue;
      if (Math.abs(al.x - el.x) < 9.0 && Math.abs(al.y - el.y) < 7.0) {
        al.y -= 3.2;
        el.y += 3.2;
      }
    }
  }

  const placedLabelBoxes: PaperBBox[] = [];
  const boxesOverlapMm = (a: PaperBBox, b: PaperBBox): boolean =>
    a.minX < b.maxX + 0.6 &&
    a.maxX + 0.6 > b.minX &&
    a.minY < b.maxY + 0.4 &&
    a.maxY + 0.4 > b.minY;
  const collidesAny = (cand: PaperBBox): boolean =>
    placedLabelBoxes.some((pb) => boxesOverlapMm(cand, pb));

  const placeCollisionFree = (
    x: number,
    y: number,
    text: string,
    baseFontPt: number,
    minFontPt: number,
    polyBox: PaperBBox,
  ): { readonly x: number; readonly y: number; readonly fontPt: number; readonly box: PaperBBox } => {
    const baseBox = estimatePlanLabelBox(x, y, text, baseFontPt);
    const polyW = polyBox.maxX - polyBox.minX;
    const polyH = polyBox.maxY - polyBox.minY;
    const fitsPoly =
      baseBox.maxX - baseBox.minX <= polyW * 1.15 &&
      baseBox.maxY - baseBox.minY <= polyH * 1.35;
    if (!collidesAny(baseBox) && fitsPoly) {
      placedLabelBoxes.push(baseBox);
      return { x, y, fontPt: baseFontPt, box: baseBox };
    }

    const fontSteps: number[] = [];
    for (let pt = baseFontPt; pt >= minFontPt; pt -= 2.5) {
      fontSteps.push(pt);
    }
    if (fontSteps[fontSteps.length - 1] !== minFontPt) fontSteps.push(minFontPt);

    const offsets: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [0, -3.2],
      [0, 3.2],
      [-4.0, 0],
      [4.0, 0],
      [0, -6.0],
      [0, 6.0],
      [-5.5, -3.5],
      [5.5, 3.5],
    ];

    for (const fPt of fontSteps) {
      const est = estimatePlanLabelBox(x, y, text, fPt);
      const w = est.maxX - est.minX;
      const h = est.maxY - est.minY;
      if (fPt > minFontPt && (w > polyW * 1.15 || h > polyH * 1.35)) {
        continue;
      }
      for (const [dx, dy] of offsets) {
        const cx = x + dx;
        const cy = y + dy;
        const cand = estimatePlanLabelBox(cx, cy, text, fPt);
        if (!collidesAny(cand)) {
          placedLabelBoxes.push(cand);
          return { x: cx, y: cy, fontPt: fPt, box: cand };
        }
      }
    }

    const fallback = estimatePlanLabelBox(x, y, text, minFontPt);
    placedLabelBoxes.push(fallback);
    return { x, y, fontPt: minFontPt, box: fallback };
  };

  const out: PlacedPlanLabel[] = [];
  const baseAnvPt = isSbk ? 20.0 : 12.0;
  const baseEgPt = isSbk ? 15.0 : 10.0;

  if (overrides) {
    for (const al of anvLabelQueue) {
      const ov = overrides[al.key];
      if (!ov) continue;
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      placedLabelBoxes.push(estimatePlanLabelBox(px, py, al.text, baseAnvPt));
    }
    for (const el of egLabels) {
      const ov = overrides[el.key];
      if (!ov) continue;
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      placedLabelBoxes.push(estimatePlanLabelBox(px, py, el.text, baseEgPt));
    }
  }

  for (const al of anvLabelQueue) {
    const ov = overrides?.[al.key];
    if (ov) {
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      out.push({
        key: al.key,
        kind: 'anvandning',
        text: al.text,
        worldE: ov[0],
        worldN: ov[1],
        paperX: px,
        paperY: py,
        fontPt: baseAnvPt,
        bold: !isSbk,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.7 : 1.1,
        box: estimatePlanLabelBox(px, py, al.text, baseAnvPt),
        isCustom: true,
      });
    } else {
      const placed = placeCollisionFree(al.x, al.y, al.text, baseAnvPt, 8.0, al.polyBox);
      const [we, wn] = paperMmToWorld(placed.x, placed.y, vp);
      out.push({
        key: al.key,
        kind: 'anvandning',
        text: al.text,
        worldE: we,
        worldN: wn,
        paperX: placed.x,
        paperY: placed.y,
        fontPt: placed.fontPt,
        bold: !isSbk,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.7 : 1.1,
        box: placed.box,
        isCustom: false,
      });
    }
  }

  for (const el of egLabels) {
    const ov = overrides?.[el.key];
    if (ov) {
      const [px, py] = worldToPaperMm(ov[0], ov[1], vp);
      out.push({
        key: el.key,
        kind: 'egenskap',
        text: el.text,
        worldE: ov[0],
        worldN: ov[1],
        paperX: px,
        paperY: py,
        fontPt: baseEgPt,
        bold: false,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.8 : 1.2,
        box: estimatePlanLabelBox(px, py, el.text, baseEgPt),
        isCustom: true,
      });
    } else {
      const placed = placeCollisionFree(el.x, el.y, el.text, baseEgPt, 7.5, el.polyBox);
      const [we, wn] = paperMmToWorld(placed.x, placed.y, vp);
      out.push({
        key: el.key,
        kind: 'egenskap',
        text: el.text,
        worldE: we,
        worldN: wn,
        paperX: placed.x,
        paperY: placed.y,
        fontPt: placed.fontPt,
        bold: false,
        align: 'center',
        baseline: 'middle',
        haloWidthMm: isSbk ? 0.8 : 1.2,
        box: placed.box,
        isCustom: false,
      });
    }
  }

  data.planLayers.egenskapspunkt.forEach((feat, idx) => {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) return;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const pts = toPaperPoints(feat.geometry, vp);
    let lbl = propStr(p.beteckning).trim();
    if (sym === 'hojd_rh2000' && p.varde_numeriskt !== null && p.varde_numeriskt !== undefined) {
      const val = Number(p.varde_numeriskt);
      if (Number.isFinite(val)) {
        const s = val.toFixed(1).replace('.', ',');
        lbl = val >= 0 ? `+${s}` : s;
      }
    }
    if (!lbl) return;
    const uid = propStr(p.objekt_uuid).trim();
    pts.forEach(([px, py], ptIdx) => {
      const key = uid
        ? pts.length > 1
          ? `pt:${uid}:${ptIdx}`
          : `pt:${uid}`
        : `pt:${idx}:${ptIdx}:${Math.round(wb[0] * 10)}:${Math.round(wb[1] * 10)}`;
      const ov = overrides?.[key];
      if (ov) {
        const [ox, oy] = worldToPaperMm(ov[0], ov[1], vp);
        const ovBox = estimatePlanLabelBox(ox, oy, lbl, 8.5, 'center', 'middle');
        placedLabelBoxes.push(ovBox);
        out.push({
          key,
          kind: 'punkt',
          text: lbl,
          worldE: ov[0],
          worldN: ov[1],
          paperX: ox,
          paperY: oy,
          fontPt: 8.5,
          bold: false,
          align: 'center',
          baseline: 'middle',
          haloWidthMm: 0.7,
          box: ovBox,
          isCustom: true,
        });
      } else {
        const pointOffsets: ReadonlyArray<
          readonly [number, number, 'left' | 'right' | 'center', 'bottom' | 'middle']
        > = [
          [1.5, -1.2, 'left', 'bottom'],
          [1.5, 2.8, 'left', 'bottom'],
          [-1.5, -1.2, 'right', 'bottom'],
          [-1.5, 2.8, 'right', 'bottom'],
          [0, -2.8, 'center', 'bottom'],
          [0, 3.2, 'center', 'bottom'],
          // Wider escape offsets when a point marker falls directly on top of a large 20pt use label (e.g. PARK)
          [0, -4.6, 'center', 'bottom'],
          [0, 7.2, 'center', 'bottom'],
          [1.5, -5.2, 'left', 'bottom'],
          [1.5, 7.8, 'left', 'bottom'],
        ];
        let chosenTx = px + 1.5;
        let chosenTy = py - 1.2;
        let chosenAlign: 'left' | 'right' | 'center' = 'left';
        let chosenBaseline: 'bottom' | 'middle' = 'bottom';
        let chosenBox = estimatePlanLabelBox(chosenTx, chosenTy, lbl, 8.5, chosenAlign, chosenBaseline);
        for (const [dx, dy, alignCand, baseCand] of pointOffsets) {
          const cx = px + dx;
          const cy = py + dy;
          const candBox = estimatePlanLabelBox(cx, cy, lbl, 8.5, alignCand, baseCand);
          if (!collidesAny(candBox)) {
            chosenTx = cx;
            chosenTy = cy;
            chosenAlign = alignCand;
            chosenBaseline = baseCand;
            chosenBox = candBox;
            break;
          }
        }
        placedLabelBoxes.push(chosenBox);
        const [we, wn] = paperMmToWorld(chosenTx, chosenTy, vp);
        out.push({
          key,
          kind: 'punkt',
          text: lbl,
          worldE: we,
          worldN: wn,
          paperX: chosenTx,
          paperY: chosenTy,
          fontPt: 8.5,
          bold: false,
          align: chosenAlign,
          baseline: chosenBaseline,
          haloWidthMm: 0.7,
          box: chosenBox,
          isCustom: false,
        });
      }
    });
  });

  return out;
}

export type CanonicalBoundaryTier =
  | 'planomradesgrans'
  | 'anvandningsgrans'
  | 'egenskapsgrans'
  | 'sekundar_egenskapsgrans';

export const BOUNDARY_PRIORITY_ORDER: readonly CanonicalBoundaryTier[] = [
  'planomradesgrans',
  'anvandningsgrans',
  'egenskapsgrans',
  'sekundar_egenskapsgrans',
];

export interface ResolvedBoundaryPolyline {
  readonly tier: CanonicalBoundaryTier;
  readonly points: readonly PaperPoint[];
  readonly closed: boolean;
}

export interface ResolvedPlanBoundaries {
  readonly planomradesgrans: readonly ResolvedBoundaryPolyline[];
  readonly anvandningsgrans: readonly ResolvedBoundaryPolyline[];
  readonly egenskapsgrans: readonly ResolvedBoundaryPolyline[];
  readonly sekundar_egenskapsgrans: readonly ResolvedBoundaryPolyline[];
}

interface IndexedBoundarySegment {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly ux: number;
  readonly uy: number;
  readonly len: number;
}

interface BoundaryChainVertex {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

function canonicalizePaperSegment(
  p0: PaperPoint,
  p1: PaperPoint,
  minSegMm: number,
): IndexedBoundarySegment | null {
  if (
    !Number.isFinite(p0[0]) ||
    !Number.isFinite(p0[1]) ||
    !Number.isFinite(p1[0]) ||
    !Number.isFinite(p1[1])
  ) {
    return null;
  }
  const dx0 = p1[0] - p0[0];
  const dy0 = p1[1] - p0[1];
  const len = Math.hypot(dx0, dy0);
  if (!Number.isFinite(len) || len <= minSegMm) return null;

  let ux = dx0 / len;
  let uy = dy0 / len;
  let ax = p0[0];
  let ay = p0[1];
  let bx = p1[0];
  let by = p1[1];
  // Canonical orientation into [0, pi) so shared opposite-winding edges align identically.
  if (ux < -1e-4 || (Math.abs(ux) <= 1e-4 && uy < 0)) {
    ax = p1[0];
    ay = p1[1];
    bx = p0[0];
    by = p0[1];
    ux = -ux;
    uy = -uy;
  }
  return {
    minX: Math.min(ax, bx),
    minY: Math.min(ay, by),
    maxX: Math.max(ax, bx),
    maxY: Math.max(ay, by),
    ax,
    ay,
    bx,
    by,
    ux,
    uy,
    len,
  };
}

function subtractCoveredIntervals(
  seg: IndexedBoundarySegment,
  tree: RBush<IndexedBoundarySegment>,
  tolMm: number,
  minSegMm: number,
  minPieceMm: number,
): IndexedBoundarySegment[] {
  const hits = tree.search({
    minX: seg.minX - tolMm,
    minY: seg.minY - tolMm,
    maxX: seg.maxX + tolMm,
    maxY: seg.maxY + tolMm,
  });

  const covered: Array<[number, number]> = [];
  for (const s of hits) {
    const dot = seg.ux * s.ux + seg.uy * s.uy;
    if (Math.abs(dot) < 0.9998) continue;

    const tA = (s.ax - seg.ax) * seg.ux + (s.ay - seg.ay) * seg.uy;
    const tB = (s.bx - seg.ax) * seg.ux + (s.by - seg.ay) * seg.uy;
    const tMin = Math.min(tA, tB);
    const tMax = Math.max(tA, tB);
    let ov0 = Math.max(0, tMin);
    let ov1 = Math.min(seg.len, tMax);
    if (ov1 - ov0 <= minSegMm) continue;

    const px0 = seg.ax + ov0 * seg.ux;
    const py0 = seg.ay + ov0 * seg.uy;
    const px1 = seg.ax + ov1 * seg.ux;
    const py1 = seg.ay + ov1 * seg.uy;
    const d0 = Math.abs((px0 - s.ax) * -s.uy + (py0 - s.ay) * s.ux);
    const d1 = Math.abs((px1 - s.ax) * -s.uy + (py1 - s.ay) * s.ux);
    if (d0 > tolMm || d1 > tolMm) continue;

    if (ov0 <= tolMm) ov0 = 0;
    if (seg.len - ov1 <= tolMm) ov1 = seg.len;
    if (ov1 > ov0) covered.push([ov0, ov1]);
  }

  if (covered.length === 0) return [seg];

  covered.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const iv of covered) {
    const last = merged[merged.length - 1];
    if (!last || iv[0] > last[1] + tolMm) {
      merged.push([iv[0], iv[1]]);
    } else {
      last[1] = Math.max(last[1], iv[1]);
    }
  }

  const out: IndexedBoundarySegment[] = [];
  let cursor = 0;
  for (const [c0, c1] of merged) {
    if (c0 - cursor > minPieceMm) {
      const piece = canonicalizePaperSegment(
        [seg.ax + cursor * seg.ux, seg.ay + cursor * seg.uy],
        [seg.ax + c0 * seg.ux, seg.ay + c0 * seg.uy],
        minSegMm,
      );
      if (piece) out.push(piece);
    }
    if (c1 > cursor) cursor = c1;
  }
  if (seg.len - cursor > minPieceMm) {
    const piece = canonicalizePaperSegment(
      [seg.ax + cursor * seg.ux, seg.ay + cursor * seg.uy],
      [seg.bx, seg.by],
      minSegMm,
    );
    if (piece) out.push(piece);
  }
  return out;
}

function chainBoundarySegments(
  tier: CanonicalBoundaryTier,
  segs: readonly IndexedBoundarySegment[],
  tolMm: number,
): ResolvedBoundaryPolyline[] {
  if (segs.length === 0) return [];

  const vTree = new RBush<BoundaryChainVertex>();
  const vertices: BoundaryChainVertex[] = [];
  const getVertexId = (x: number, y: number): number => {
    const hits = vTree.search({
      minX: x - tolMm,
      minY: y - tolMm,
      maxX: x + tolMm,
      maxY: y + tolMm,
    });
    let bestId = -1;
    let bestD2 = tolMm * tolMm;
    for (const h of hits) {
      const d2 = (h.x - x) * (h.x - x) + (h.y - y) * (h.y - y);
      if (d2 <= bestD2) {
        bestD2 = d2;
        bestId = h.id;
      }
    }
    if (bestId !== -1) return bestId;
    const v: BoundaryChainVertex = {
      minX: x,
      minY: y,
      maxX: x,
      maxY: y,
      id: vertices.length,
      x,
      y,
    };
    vertices.push(v);
    vTree.insert(v);
    return v.id;
  };

  const edges: Array<{ u: number; v: number; used: boolean }> = [];
  for (const s of segs) {
    const u = getVertexId(s.ax, s.ay);
    const v = getVertexId(s.bx, s.by);
    if (u === v) continue;
    edges.push({ u, v, used: false });
  }
  if (edges.length === 0) return [];

  const adj: number[][] = Array.from({ length: vertices.length }, () => []);
  for (let ei = 0; ei < edges.length; ei++) {
    adj[edges[ei].u].push(ei);
    adj[edges[ei].v].push(ei);
  }
  const origDeg = adj.map((list) => list.length);
  const unusedDeg = [...origDeg];

  const otherEnd = (ei: number, vid: number): number =>
    edges[ei].u === vid ? edges[ei].v : edges[ei].u;

  const edgeDir = (fromVid: number, ei: number): readonly [number, number] => {
    const toVid = otherEnd(ei, fromVid);
    const dx = vertices[toVid].x - vertices[fromVid].x;
    const dy = vertices[toVid].y - vertices[fromVid].y;
    const len = Math.hypot(dx, dy);
    return len > 1e-12 ? [dx / len, dy / len] : [1, 0];
  };

  const compareVerts = (a: number, b: number): number => {
    const dx = vertices[a].x - vertices[b].x;
    if (Math.abs(dx) > 1e-6) return dx;
    return vertices[a].y - vertices[b].y;
  };

  const sortedVids = Array.from({ length: vertices.length }, (_, i) => i).sort(compareVerts);
  for (let vid = 0; vid < adj.length; vid++) {
    adj[vid].sort((e1, e2) => compareVerts(otherEnd(e1, vid), otherEnd(e2, vid)));
  }

  const hasUnusedCollinearPartner = (vid: number, ei: number): boolean => {
    const d1 = edgeDir(vid, ei);
    for (const other of adj[vid]) {
      if (other === ei || edges[other].used) continue;
      const d2 = edgeDir(vid, other);
      if (d1[0] * d2[0] + d1[1] * d2[1] <= -0.985) return true;
    }
    return false;
  };

  const out: ResolvedBoundaryPolyline[] = [];
  const walkChain = (
    startVid: number,
    firstEdgeIdx: number,
    allowSingleNonCollinear: boolean,
  ): void => {
    edges[firstEdgeIdx].used = true;
    unusedDeg[edges[firstEdgeIdx].u] -= 1;
    unusedDeg[edges[firstEdgeIdx].v] -= 1;

    const pts: PaperPoint[] = [[vertices[startVid].x, vertices[startVid].y]];
    let prevDir = edgeDir(startVid, firstEdgeIdx);
    let curVid = otherEnd(firstEdgeIdx, startVid);
    pts.push([vertices[curVid].x, vertices[curVid].y]);

    while (true) {
      if (curVid === startVid) {
        out.push({ tier, points: pts, closed: true });
        return;
      }
      const candidates = adj[curVid].filter((ei) => !edges[ei].used);
      if (candidates.length === 0) break;

      let nextEdgeIdx = -1;
      if (candidates.length === 1 && (origDeg[curVid] === 2 || allowSingleNonCollinear)) {
        nextEdgeIdx = candidates[0];
      } else {
        let bestDot = -Infinity;
        for (const ei of candidates) {
          const d = edgeDir(curVid, ei);
          const dot = prevDir[0] * d[0] + prevDir[1] * d[1];
          if (dot > bestDot) {
            bestDot = dot;
            nextEdgeIdx = ei;
          }
        }
        if (bestDot < 0.985) {
          nextEdgeIdx = -1;
        }
      }

      if (nextEdgeIdx === -1) break;
      edges[nextEdgeIdx].used = true;
      unusedDeg[edges[nextEdgeIdx].u] -= 1;
      unusedDeg[edges[nextEdgeIdx].v] -= 1;
      prevDir = edgeDir(curVid, nextEdgeIdx);
      curVid = otherEnd(nextEdgeIdx, curVid);
      pts.push([vertices[curVid].x, vertices[curVid].y]);
    }

    out.push({ tier, points: pts, closed: false });
  };

  // Pass 1: open chains from degree-1 tips, preserving T/Y branch splits at junctions
  for (const vid of sortedVids) {
    while (unusedDeg[vid] === 1) {
      const ei = adj[vid].find((e) => !edges[e].used);
      if (ei === undefined) break;
      walkChain(vid, ei, false);
    }
  }

  // Pass 2: stems out of branching junctions (prefer non-collinear stems first)
  for (const vid of sortedVids) {
    while (unusedDeg[vid] >= 3) {
      const unused = adj[vid].filter((e) => !edges[e].used);
      if (unused.length === 0) break;
      const stem = unused.find((e) => !hasUnusedCollinearPartner(vid, e)) ?? unused[0];
      walkChain(vid, stem, false);
    }
  }

  // Pass 2b: any newly created degree-1 tips
  for (const vid of sortedVids) {
    while (unusedDeg[vid] === 1) {
      const ei = adj[vid].find((e) => !edges[e].used);
      if (ei === undefined) break;
      walkChain(vid, ei, true);
    }
  }

  // Pass 3: remaining closed loops (or leftover edges)
  for (const vid of sortedVids) {
    while (unusedDeg[vid] > 0) {
      const ei = adj[vid].find((e) => !edges[e].used);
      if (ei === undefined) break;
      walkChain(vid, ei, true);
    }
  }

  return out;
}

/**
 * Deduplicates shared polygon boundary segments and enforces strict SBK priority:
 * `planomradesgrans` > `anvandningsgrans` > `egenskapsgrans` > `sekundar_egenskapsgrans`.
 * Collinear subsegments covered by equal- or higher-priority boundaries are suppressed/split.
 */
export function resolveCanonicalBoundaryPolylines(
  planLayers: PlanLayersMap,
  vp: MapViewport,
  visExtent?: WorldBBox,
): ResolvedPlanBoundaries {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const tolMm = Math.min(0.08, Math.max(0.005, 0.0015 * mmPerM));
  const minSegMm = 0.005;
  const minPieceMm = Math.max(0.02, tolMm * 2);

  const tree = new RBush<IndexedBoundarySegment>();
  const collected: Record<CanonicalBoundaryTier, IndexedBoundarySegment[]> = {
    planomradesgrans: [],
    anvandningsgrans: [],
    egenskapsgrans: [],
    sekundar_egenskapsgrans: [],
  };

  const ingestLayerFeatures = (
    tier: CanonicalBoundaryTier,
    features: readonly EngineFeature[],
  ): void => {
    const dest = collected[tier];
    for (const feat of features) {
      if (!feat.geometry) continue;
      if (visExtent) {
        const wb = computeGeometryWorldBBox(feat.geometry);
        if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      }
      for (const poly of toPaperPolygons(feat.geometry, vp)) {
        for (const ring of poly) {
          if (ring.length < 2) continue;
          for (let i = 0; i < ring.length; i++) {
            const p0 = ring[i];
            const p1 = ring[(i + 1) % ring.length];
            const seg = canonicalizePaperSegment(p0, p1, minSegMm);
            if (!seg) continue;
            const pieces = subtractCoveredIntervals(seg, tree, tolMm, minSegMm, minPieceMm);
            for (const piece of pieces) {
              tree.insert(piece);
              dest.push(piece);
            }
          }
        }
      }
    }
  };

  ingestLayerFeatures('planomradesgrans', planLayers.planomrade);
  ingestLayerFeatures('anvandningsgrans', planLayers.anvandningsomrade);
  ingestLayerFeatures(
    'egenskapsgrans',
    planLayers.egenskapsomrade.filter((f) => Number(f.properties.sekundar_grans ?? 0) !== 1),
  );
  ingestLayerFeatures(
    'sekundar_egenskapsgrans',
    planLayers.egenskapsomrade.filter((f) => Number(f.properties.sekundar_grans ?? 0) === 1),
  );

  return {
    planomradesgrans: chainBoundarySegments('planomradesgrans', collected.planomradesgrans, tolMm),
    anvandningsgrans: chainBoundarySegments('anvandningsgrans', collected.anvandningsgrans, tolMm),
    egenskapsgrans: chainBoundarySegments('egenskapsgrans', collected.egenskapsgrans, tolMm),
    sekundar_egenskapsgrans: chainBoundarySegments(
      'sekundar_egenskapsgrans',
      collected.sekundar_egenskapsgrans,
      tolMm,
    ),
  };
}

function strokeBoundaryPolylines(
  painter: MapPainter,
  polylines: readonly ResolvedBoundaryPolyline[],
  color: string,
  widthMm: number,
  dashMm: readonly number[],
  lineCap: 'butt' | 'round' | 'square' = 'butt',
): void {
  if (polylines.length === 0) return;
  painter.save();
  painter.setStroke(color, widthMm, 1.0);
  painter.setDash(dashMm);
  painter.setLineCap(lineCap);
  painter.setLineJoin('miter');
  for (const pl of polylines) {
    if (pl.points.length < 2) continue;
    tracePolyline(painter, pl.points);
    if (pl.closed) painter.closePath();
    painter.stroke();
  }
  painter.restore();
}

function drawSecondaryEgenskapsPolylines(
  painter: MapPainter,
  polylines: readonly ResolvedBoundaryPolyline[],
  widthMm: number,
  color = '#000000',
): void {
  if (polylines.length === 0) return;
  painter.save();
  painter.setStroke(color, widthMm, 1.0);
  painter.setDash(SBK_DASH_MM.dash);
  painter.setLineCap('butt');
  painter.setLineJoin('miter');
  for (const pl of polylines) {
    if (pl.points.length < 2) continue;
    tracePolyline(painter, pl.points);
    if (pl.closed) painter.closePath();
    painter.stroke();
  }

  painter.setDash([]);
  painter.setStroke(color, 0.3, 1.0);
  const halfCross = 1.2;
  painter.beginPath();
  for (const pl of polylines) {
    if (pl.points.length < 2) continue;
    walkPolylineMarkers(pl.points, 9.0, (x, y, ang) => {
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      painter.moveTo(x - halfCross * c, y - halfCross * s);
      painter.lineTo(x + halfCross * c, y + halfCross * s);
      painter.moveTo(x + halfCross * s, y - halfCross * c);
      painter.lineTo(x - halfCross * s, y + halfCross * c);
    });
  }
  painter.stroke();
  painter.restore();
}

export function renderMapToPainter(
  painter: MapPainter,
  data: MapRenderInput,
  vp: MapViewport,
): void {
  const profileId = data.profileId ?? NEUTRAL_PROFILE_ID;
  const profile = getProfile(profileId);
  const isSbk = String(profile.layoutStyle['cartography'] ?? '').toLowerCase() === 'sbk';
  const [mx, my, mw, mh] = vp.boxMm;
  const fs = vp.fs ?? 1.0;
  const visExtent = visibleWorldExtent(vp);
  const originPaper = worldToPaperMm(
    vp.originE ?? vp.centerE,
    vp.originN ?? vp.centerN,
    vp,
  );

  painter.save();
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.clip('nonzero');

  // White paper background
  if (!data.skipBackground) {
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(mx, my, mw, mh);
    painter.fill('nonzero');
  }

  // 1. Grundkarta (underneath fills)
  if (!data.skipGrundkarta) {
    renderGrundkarta(
      painter,
      data.grundkartaLayers,
      visExtent,
      vp,
      data.showGrundkartaLabels !== false,
    );
  }

  // 2. anvandningsomrade fills with multiply blend
  painter.save();
  painter.setBlendMultiply(true);
  for (const feat of data.planLayers.anvandningsomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const primar = propStr(p.primar_beteckning).trim();
    const farg = propStr(p.farg_namn).trim();
    const spec = resolveFillColor(farg || null, primar, profileId);

    const polys = toPaperPolygons(feat.geometry, vp);
    painter.setFill(spec.hexFill, spec.opacity);
    for (const poly of polys) {
      tracePolygonRings(painter, poly);
      painter.fill('evenodd');
    }
  }
  painter.setBlendMultiply(false);
  painter.restore();

  // 3. egenskapsomrade hatches (underneath boundary strokes)
  for (const feat of data.planLayers.egenskapsomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const polys = toPaperPolygons(feat.geometry, vp);

    for (const poly of polys) {
      const pb = paperPolyBBox(poly);
      if (sym === 'prickmark') {
        drawPrickmarkPattern(painter, poly, pb, originPaper);
      } else if (sym === 'korsmark') {
        drawKorsmarkPattern(painter, poly, pb, originPaper);
      } else if (sym === 'ringmark') {
        drawRingmarkPattern(painter, poly, pb, originPaper);
      } else if (sym === 'under_mark' || sym === 'undermark' || sym === 'byggnadsverk_under_mark') {
        drawUndermarkPattern(painter, poly, pb);
      }
    }
  }

  // 4. Deduplicated & priority-ordered boundary lines:
  //    sekundar_egenskapsgrans < egenskapsgrans < anvandningsgrans < planomradesgrans (section 7 ON TOP)
  const boundaries = resolveCanonicalBoundaryPolylines(data.planLayers, vp, visExtent);

  const egStyle = profile.boundaryStyles['egenskapsgrans'];
  const secStyle = profile.boundaryStyles['sekundar_egenskapsgrans'];
  const egWidth = egStyle?.width_mm ?? 0.3;
  const egColor = egStyle?.color ?? '#000000';
  const egPattern = (egStyle?.pattern ?? 'dash').toLowerCase();
  const secWidth = secStyle?.width_mm ?? 0.3;
  const secColor = secStyle?.color ?? '#000000';

  drawSecondaryEgenskapsPolylines(
    painter,
    boundaries.sekundar_egenskapsgrans,
    secWidth,
    secColor,
  );
  strokeBoundaryPolylines(
    painter,
    boundaries.egenskapsgrans,
    egColor,
    egWidth,
    SBK_DASH_MM[egPattern] ?? SBK_DASH_MM.dash,
    'butt',
  );

  const anvStyle = profile.boundaryStyles['anvandningsgrans'];
  const anvWidth = anvStyle?.width_mm ?? 0.35;
  const anvColor = anvStyle?.color ?? '#000000';
  const anvPattern = (anvStyle?.pattern ?? 'dashdot').toLowerCase();
  strokeBoundaryPolylines(
    painter,
    boundaries.anvandningsgrans,
    anvColor,
    anvWidth,
    SBK_DASH_MM[anvPattern] ?? SBK_DASH_MM.dashdot,
    'butt',
  );

  // 5. administrativ_bestammelse (spatial)
  const admStyle = profile.boundaryStyles['administrativ_grans'];
  painter.save();
  painter.setStroke(admStyle?.color ?? '#000000', admStyle?.width_mm ?? 0.45, 1.0);
  painter.setDash(SBK_DASH_MM[admStyle?.pattern ?? 'dashdotdot'] ?? SBK_DASH_MM.dashdotdot);
  painter.setLineCap('butt');
  for (const feat of data.planLayers.administrativ_bestammelse) {
    if (!feat.geometry) continue;
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    for (const poly of toPaperPolygons(feat.geometry, vp)) {
      tracePolygonRings(painter, poly);
      painter.stroke();
    }
    for (const line of toPaperLines(feat.geometry, vp)) {
      tracePolyline(painter, line);
      painter.stroke();
      const lbl = propStr(feat.properties.beteckning).trim() || propStr(feat.properties.anteckning).trim();
      if (lbl) {
        const mid = lineMidpointAndAngle(line);
        if (mid && mid.lengthMm >= 6) {
          painter.save();
          painter.translate(mid.x, mid.y);
          painter.rotate(mid.angleRad);
          painter.setFont(7.2, { bold: true, family: 'Arimo' });
          painter.drawText(lbl, 0, -1.3, {
            align: 'center',
            baseline: 'bottom',
            colorHex: '#000000',
            haloColorHex: '#FFFFFF',
            haloWidthMm: 0.7,
          });
          painter.restore();
        }
      }
    }
  }
  painter.restore();

  // 6. egenskapslinje (supports stacked/combined provisions along the same edge)
  const lineGroups = new Map<
    string,
    Array<{ readonly line: PaperPoint[]; readonly sym: string; readonly label: string }>
  >();
  for (const feat of data.planLayers.egenskapslinje) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const sym = propStr(feat.properties.symbol_typ);
    const label = formatLineSymbolLabel(feat.properties);
    for (const line of toPaperLines(feat.geometry, vp)) {
      if (line.length < 2) continue;
      const key = canonicalPaperLineKey(line);
      const list = lineGroups.get(key) ?? [];
      list.push({ line, sym, label });
      lineGroups.set(key, list);
    }
  }
  for (const group of lineGroups.values()) {
    if (group.length === 1) {
      drawEgenskapslinjeSymbol(painter, group[0].line, group[0].sym);
      continue;
    }
    const labels: string[] = [];
    const seenLabels = new Set<string>();
    group.forEach((item, idx) => {
      const offsetMm = (idx - (group.length - 1) * 0.5) * 1.4;
      const shifted = offsetPaperPolyline(item.line, offsetMm);
      drawEgenskapslinjeSymbol(painter, shifted, item.sym);
      if (item.label && !seenLabels.has(item.label)) {
        seenLabels.add(item.label);
        labels.push(item.label);
      }
    });
    const mid = lineMidpointAndAngle(group[0].line);
    if (mid && mid.lengthMm >= 6 && labels.length > 0) {
      painter.save();
      painter.translate(mid.x, mid.y);
      painter.rotate(mid.angleRad);
      painter.setFont(7.0, { bold: true, family: 'Arimo' });
      painter.drawText(labels.join(' + '), 0, -2.0, {
        align: 'center',
        baseline: 'bottom',
        colorHex: '#111827',
        haloColorHex: '#FFFFFF',
        haloWidthMm: 0.8,
      });
      painter.restore();
    }
  }

  // 7. planomrade border ON TOP
  const planStyle = profile.boundaryStyles['planomrade'];
  const planWidth = planStyle?.width_mm ?? 0.7;
  if (!isSbk && planStyle?.halo_width_mm && (planStyle.halo_alpha ?? 0) > 0) {
    for (const feat of data.planLayers.planomrade) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const polys = toPaperPolygons(feat.geometry, vp);
      painter.save();
      painter.setStroke(
        planStyle.halo_color ?? '#888888',
        planStyle.halo_width_mm,
        planStyle.halo_alpha ?? 0.45,
      );
      painter.setDash([]);
      painter.setLineJoin('round');
      for (const poly of polys) {
        tracePolygonRings(painter, poly);
        painter.stroke();
      }
      painter.restore();
    }
  }
  const planDash = isSbk ? [] : (SBK_DASH_MM[planStyle?.pattern ?? 'solid'] ?? []);
  strokeBoundaryPolylines(
    painter,
    boundaries.planomradesgrans,
    planStyle?.color ?? '#000000',
    planWidth,
    planDash,
    planDash.length === 0 ? 'square' : 'butt',
  );

  // 8. egenskapspunkt markers
  for (const feat of data.planLayers.egenskapspunkt) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const pts = toPaperPoints(feat.geometry, vp);

    for (const [px, py] of pts) {
      if (sym === 'hojd_rh2000') {
        drawHeightPointMarker(painter, px, py);
      } else {
        painter.save();
        painter.setFill('#9FD18B', 0.85);
        painter.setStroke('#000000', 0.25, 1.0);
        painter.beginPath();
        painter.arc(px, py, 1.2, 0, Math.PI * 2);
        painter.fill('nonzero');
        painter.stroke();
        painter.restore();
      }
    }
  }

  // 9. Plan Labels (anvandningsomrade, egenskapsomrade & egenskapspunkt)
  if (data.showPlanLabels !== false) {
    const placedLabels = computePlacedPlanLabels(data, vp);
    for (const lbl of placedLabels) {
      painter.setFont(lbl.fontPt, { bold: lbl.bold, family: 'Arimo' });
      painter.drawText(lbl.text, lbl.paperX, lbl.paperY, {
        align: lbl.align,
        baseline: lbl.baseline,
        colorHex: '#000000',
        haloColorHex: '#FFFFFF',
        haloWidthMm: lbl.haloWidthMm,
      });
    }
  }

  // 10. Coordinate grid crosses & N=/E= labels
  if (data.showGrid !== false) {
    const step = gridIntervalM(vp.scale, profileId);
    const [vMinE, vMinN, vMaxE, vMaxN] = visExtent;
    const gx0 = Math.ceil(vMinE / step) * step;
    const gy0 = Math.ceil(vMinN / step) * step;
    const halfArm = 1.3 * fs;
    const planBounds = computePlanBounds(data.planLayers);

    let bestCross: { score: number; gx: number; gy: number; lx: number; ly: number } | null =
      null;

    // Guard against huge grid counts when zoomed far out
    const countX = Math.floor((vMaxE - gx0) / step) + 1;
    const countY = Math.floor((vMaxN - gy0) / step) + 1;
    if (countX <= 40 && countY <= 40) {
      for (let gx = gx0; gx <= vMaxE; gx += step) {
        for (let gy = gy0; gy <= vMaxN; gy += step) {
          const [lx, ly] = worldToPaperMm(gx, gy, vp);
          drawCrossMarker(painter, lx, ly, halfArm, '#5A5A5A', 0.18);

          if (data.showGridLabels !== false && planBounds) {
            const fx = (lx - mx) / mw;
            const fy = (ly - my) / mh;
            const insidePlan =
              gx >= planBounds[0] - 8 &&
              gx <= planBounds[2] + 8 &&
              gy >= planBounds[1] - 8 &&
              gy <= planBounds[3] + 8;
            if (fx > 0.04 && fx < 0.92 && fy > 0.04 && fy < 0.94 && !insidePlan) {
              const score = Math.abs(fx - 0.62) + Math.abs(fy - 0.3);
              if (!bestCross || score < bestCross.score) {
                bestCross = { score, gx, gy, lx, ly };
              }
            }
          }
        }
      }

      if (bestCross) {
        painter.setFont(8.5 * fs, { bold: false, family: 'Arimo' });
        painter.drawText(`N=${Math.round(bestCross.gy)}`, bestCross.lx + 2.0, bestCross.ly - 1.0, {
          align: 'left',
          baseline: 'bottom',
          colorHex: '#3C3C3C',
        });
        painter.save();
        painter.translate(bestCross.lx - 1.0, bestCross.ly - 2.0);
        painter.rotate(-Math.PI * 0.5);
        painter.drawText(`E=${Math.round(bestCross.gx)}`, 0, 0, {
          align: 'left',
          baseline: 'bottom',
          colorHex: '#3C3C3C',
        });
        painter.restore();
      }
    }
  }

  if (data.cadOverlay) {
    renderCadOverlayToPainter(painter, data.cadOverlay, vp);
  }

  painter.restore();
}

export interface RenderIllustrationOptions {
  readonly rotationByUuid?: Readonly<Record<string, number>>;
  readonly showGrid?: boolean;
  readonly showGrundkartaLabels?: boolean;
}

function rgbaTupleToHexAndAlpha(rgbaCsv: string): readonly [string, number] {
  const parts = rgbaCsv.split(',').map((s) => Number(s.trim()));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) {
    return ['#8C8A84', 0.65];
  }
  const toHex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
  const alpha = parts.length >= 4 && Number.isFinite(parts[3]) ? Math.max(0, Math.min(1, parts[3] / 255)) : 0.65;
  return [`#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`, alpha];
}

function renderStyledGrundkarta(
  painter: MapPainter,
  layers: readonly GrundkartaLayerRenderItem[],
  visExtent: WorldBBox,
  vp: MapViewport,
  style: IllustrationStyle,
  showLabels: boolean,
): void {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const orderWeight = (name: string): number => {
    if (name === 'gk_fastighetsgranser') return 0;
    if (name === 'gk_vagmittlinjer') return 1;
    if (name === 'gk_befintliga_byggnader') return 2;
    if (name === 'gk_hojdkurvor') return 3;
    return 4;
  };
  const sorted = [...layers]
    .filter((l) => l.visible && l.opacity > 0)
    .sort((a, b) => orderWeight(a.tableName) - orderWeight(b.tableName));

  const parcelLabels: Array<{ x: number; y: number; block: string; num: string }> = [];
  const roadLabels: Array<{ x: number; y: number; angleRad: number; text: string }> = [];

  for (const gk of sorted) {
    const name = gk.tableName;
    const op = Math.max(0, Math.min(1, gk.opacity));
    const isParcel = name === 'gk_fastighetsgranser';
    const isBuilding = name === 'gk_befintliga_byggnader';
    const isContour = name === 'gk_hojdkurvor';
    const isRoad = name === 'gk_vagmittlinjer';

    painter.save();
    if (isBuilding && style.gk_building_fill) {
      painter.setFill(style.gk_building_fill, Math.min(1.0, op * 1.1));
    }
    painter.setStroke(
      isContour ? style.gk_contour : isBuilding ? style.gk_building_outline : style.gk_line,
      isBuilding ? 0.16 : 0.14,
      op,
    );
    painter.setDash(isParcel ? [2.2, 1.1] : []);
    painter.setLineCap('butt');
    painter.setLineJoin('miter');

    const visibleFeats = queryVisibleGkFeatures(gk.features, visExtent);
    for (const feat of visibleFeats) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      if (feat.geometry?.type !== 'Point' && Math.max(wb[2] - wb[0], wb[3] - wb[1]) * mmPerM < 0.12) {
        continue;
      }
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length > 0) {
        for (const poly of polys) {
          tracePolygonRings(painter, poly);
          if (isBuilding && style.gk_building_fill) painter.fill('evenodd');
          painter.stroke();
          if (showLabels && isParcel) {
            const rawText = propStr(feat.properties.fastighet);
            if (rawText) {
              const pb = paperPolyBBox(poly);
              if (pb.maxX - pb.minX >= 10 && pb.maxY - pb.minY >= 6) {
                const [lx, ly] = polygonLabelPointMm(poly);
                const [block, num] = formatParcelLabel(rawText);
                parcelLabels.push({ x: lx, y: ly, block, num });
              }
            }
          }
        }
        continue;
      }
      const lines = toPaperLines(feat.geometry, vp);
      for (const line of lines) {
        tracePolyline(painter, line);
        painter.stroke();
        if (showLabels && isRoad) {
          const txt = propStr(feat.properties.gatunamn).trim();
          if (txt) {
            const mid = lineMidpointAndAngle(line);
            if (mid && mid.lengthMm >= 12) {
              roadLabels.push({ x: mid.x, y: mid.y, angleRad: mid.angleRad, text: txt });
            }
          }
        }
      }
    }
    painter.restore();
  }

  if (showLabels) {
    painter.setFont(7.2, { bold: false, family: 'Arimo' });
    for (const lbl of parcelLabels) {
      const txt = lbl.block && lbl.num ? `${lbl.block} ${lbl.num}` : lbl.block || lbl.num;
      painter.drawText(txt, lbl.x, lbl.y, {
        align: 'center',
        baseline: 'middle',
        colorHex: style.gk_label,
      });
    }
    painter.setFont(6.0, { bold: false, family: 'Arimo' });
    for (const lbl of roadLabels) {
      painter.save();
      painter.translate(lbl.x, lbl.y);
      painter.rotate(lbl.angleRad);
      painter.drawText(lbl.text, 0, -0.5, {
        align: 'center',
        baseline: 'bottom',
        colorHex: style.gk_label,
      });
      painter.restore();
    }
  }
}

export function renderIllustrationsplanToPainter(
  painter: MapPainter,
  data: Pick<MapRenderInput, 'planLayers' | 'grundkartaLayers' | 'profileId'>,
  vp: MapViewport,
  styleId = 'arkitekt',
  options: RenderIllustrationOptions = {},
): void {
  const st = getIllustrationStyle(styleId);
  const [mx, my, mw, mh] = vp.boxMm;
  const fs = vp.fs ?? 1.0;
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const visExtent = visibleWorldExtent(vp);

  let ytaFeats = data.planLayers.illustration_yta ?? [];
  let linjeFeats = data.planLayers.illustration_linje ?? [];
  let punktFeats = data.planLayers.illustration_punkt ?? [];
  let rotationByUuid: Readonly<Record<string, number>> = options.rotationByUuid ?? {};

  if (ytaFeats.length === 0 && data.planLayers.anvandningsomrade.length > 0) {
    const synth = generateIllustrationsplan(data.planLayers);
    ytaFeats = synth.illustration_yta;
    linjeFeats = synth.illustration_linje;
    punktFeats = synth.illustration_punkt;
    rotationByUuid = { ...synth.rotationByUuid, ...rotationByUuid };
  }

  painter.save();
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.clip('nonzero');

  // 1. Style paper background
  painter.setFill(st.paper, 1.0);
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.fill('nonzero');

  // 2. Styled Grundkarta
  renderStyledGrundkarta(
    painter,
    data.grundkartaLayers,
    visExtent,
    vp,
    st,
    options.showGrundkartaLabels !== false,
  );

  // 3. illustration_yta
  const [outCol, outW] = st.building_outline;
  const shadowSpec = st.shadow;

  for (const feat of ytaFeats) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const typ = propStr(feat.properties.typ).trim().toLowerCase();
    const rawHex = propStr(feat.properties.farg_hex).trim();
    const polys = toPaperPolygons(feat.geometry, vp);
    if (polys.length === 0) continue;

    let fillHex = st.other[0];
    let strokeHex = st.other[1];
    let strokeW = 0.16;
    let isShadowed = false;
    let isHatch = false;

    if (typ === 'gata_yta') {
      [fillHex, strokeHex] = st.gata;
      strokeW = 0.18;
    } else if (typ === 'trottoar_yta') {
      [fillHex, strokeHex] = st.trottoar;
      strokeW = 0.16;
    } else if (typ === 'gard') {
      [fillHex, strokeHex] = st.gard;
      strokeW = 0.18;
    } else if (typ === 'park_yta') {
      [fillHex, strokeHex] = st.park;
      strokeW = 0.2;
    } else if (typ === 'torg_yta') {
      [fillHex, strokeHex] = st.torg;
      strokeW = 0.2;
    } else if (typ === 'vatten_illustration') {
      [fillHex, strokeHex] = st.vatten;
      strokeW = 0.22;
    } else if (typ === 'komplementbyggnad') {
      fillHex = st.accessory;
      strokeHex = outCol;
      strokeW = Math.max(0.12, outW * 0.85);
      isShadowed = true;
    } else if (typ === 'byggnad_illustration') {
      fillHex = st.use_plan_colors && rawHex ? rawHex : st.building;
      if (st.use_plan_colors && st.roof_lighten > 100) {
        fillHex = adjustHexLuminance(fillHex, (st.roof_lighten - 100) / 100);
      }
      strokeHex = outCol;
      strokeW = outW;
      isShadowed = true;
    } else if (typ === 'takfall_sol' || typ === 'takfall_skugga' || typ === 'tak_parapet') {
      if (st.use_plan_colors && rawHex) {
        fillHex =
          st.roof_lighten > 100
            ? adjustHexLuminance(rawHex, (st.roof_lighten - 100) / 100)
            : rawHex;
      } else if (typ === 'takfall_sol') {
        fillHex = st.roof_sun;
      } else if (typ === 'takfall_skugga') {
        fillHex = st.roof_shade;
      } else {
        fillHex = st.roof_flat;
      }
      strokeHex = outCol;
      strokeW = outW;
      isHatch = typ === 'takfall_skugga' && Boolean(st.roof_shade_hatch);
    }

    // SE shadow cast under buildings / accessory
    if (isShadowed && shadowSpec) {
      const offMm = shadowSpec[0] * 0.65 * fs;
      painter.save();
      painter.translate(offMm, offMm);
      painter.setFill(shadowSpec[2], shadowSpec[3]);
      for (const poly of polys) {
        tracePolygonRings(painter, poly);
        painter.fill('evenodd');
      }
      painter.restore();
    }

    painter.save();
    painter.setFill(fillHex, 1.0);
    if (strokeW > 0) {
      painter.setStroke(strokeHex, strokeW, 1.0);
    }
    painter.setDash([]);
    painter.setLineJoin('miter');
    for (const poly of polys) {
      tracePolygonRings(painter, poly);
      painter.fill('evenodd');
      if (isHatch && st.roof_shade_hatch) {
        const pb = paperPolyBBox(poly);
        painter.save();
        tracePolygonRings(painter, poly);
        painter.clip('evenodd');
        painter.setStroke(st.roof_shade_hatch, 0.14, 0.72);
        const stepMm = 1.25;
        const span = pb.maxY - pb.minY;
        painter.beginPath();
        for (let x = pb.minX - span; x <= pb.maxX + span; x += stepMm) {
          painter.moveTo(x, pb.maxY);
          painter.lineTo(x + span, pb.minY);
        }
        painter.stroke();
        painter.restore();
      }
      if (strokeW > 0) {
        tracePolygonRings(painter, poly);
        painter.stroke();
      }
    }

    // Park stipple dots / torg paving joints
    if (typ === 'park_yta') {
      const [wx0, wy0, wx1, wy1] = wb;
      painter.setFill(st.park_dot, 0.85);
      for (const poly of polys) {
        const pb = paperPolyBBox(poly);
        painter.save();
        tracePolygonRings(painter, poly);
        painter.clip('evenodd');
        const stepMm = Math.max(3.0, 7.0 * mmPerM);
        for (let px = pb.minX + stepMm * 0.4; px < pb.maxX; px += stepMm) {
          for (let py = pb.minY + stepMm * 0.4; py < pb.maxY; py += stepMm) {
            if (((Math.round(px + wx0) + Math.round(py + wy0)) & 1) === 0 && wx1 > wx0 && wy1 > wy0) {
              painter.beginPath();
              painter.arc(px, py, 0.28, 0, Math.PI * 2);
              painter.fill('nonzero');
            }
          }
        }
        painter.restore();
      }
    }
    painter.restore();
  }

  // 4. Orienting planomrade border
  const [borderCol, borderW] = st.plan_border;
  painter.save();
  painter.setStroke(borderCol, borderW, 1.0);
  painter.setDash([4.5, 1.3, 0.6, 1.3]);
  painter.setLineCap('butt');
  for (const feat of data.planLayers.planomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    for (const poly of toPaperPolygons(feat.geometry, vp)) {
      tracePolygonRings(painter, poly);
      painter.stroke();
    }
  }
  painter.restore();

  // 5. illustration_linje
  for (const feat of linjeFeats) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const typ = propStr(feat.properties.typ).trim().toLowerCase();
    const lines = toPaperLines(feat.geometry, vp);
    if (lines.length === 0) continue;

    painter.save();
    if (typ === 'illustration_linje') {
      painter.setStroke('#64748b', 0.32, 0.9);
      painter.setDash([2.6, 1.4]);
    } else if (typ === 'kantsten') {
      painter.setStroke(st.kantsten[0], st.kantsten[1], 1.0);
      painter.setDash([]);
    } else if (typ === 'nocklinje') {
      painter.setStroke(st.nock[0], st.nock[1], 1.0);
      painter.setDash([]);
    } else if (typ === 'tak_parapet_linje') {
      painter.setStroke(st.parapet, 0.28, 1.0);
      painter.setDash([]);
    } else {
      // gangvag
      painter.setStroke(st.gangvag[0], Math.max(0.8, 1.8 * mmPerM), 1.0);
      painter.setLineCap('round');
      painter.setDash([]);
      for (const line of lines) {
        tracePolyline(painter, line);
        painter.stroke();
      }
      painter.setStroke(st.gangvag[1], 0.28, 1.0);
      painter.setLineCap('butt');
      painter.setDash([2.0, 1.4]);
    }
    for (const line of lines) {
      tracePolyline(painter, line);
      painter.stroke();
    }
    painter.restore();
  }

  // 6. illustration_punkt (trees + entrances)
  for (const feat of punktFeats) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const typ = propStr(feat.properties.typ).trim().toLowerCase();
    const uid = propStr(feat.properties.objekt_uuid);
    const pts = toPaperPoints(feat.geometry, vp);
    if (pts.length === 0) continue;

    for (const [px, py] of pts) {
      if (typ === 'illustration_text') {
        const textVal = propStr(feat.properties.label) || propStr(feat.properties.text);
        if (!textVal) continue;
        const sizePtRaw = Number(feat.properties.font_size_pt ?? feat.properties.radius_m ?? 11);
        const sizePt = Number.isFinite(sizePtRaw) && sizePtRaw > 0 ? sizePtRaw : 11;
        const rotDeg = Number(feat.properties.rotation_deg ?? 0);
        const rad = Number.isFinite(rotDeg) ? (-rotDeg * Math.PI) / 180 : 0;
        painter.save();
        painter.translate(px, py);
        if (Math.abs(rad) > 1e-6) painter.rotate(rad);
        painter.setFont(sizePt, { bold: false, family: 'Arimo' });
        painter.drawText(textVal, 0, 0, {
          align: 'center',
          baseline: 'middle',
          colorHex: '#334155',
          haloColorHex: '#FFFFFF',
          haloWidthMm: 0.7,
        });
        painter.restore();
      } else if (typ === 'entre') {
        const azDeg = rotationByUuid[uid] ?? Number(feat.properties.rotation_deg ?? 0);
        const rad = (azDeg * Math.PI) / 180;
        const r = Math.max(1.2, 1.8 * mmPerM);
        painter.save();
        painter.translate(px, py);
        painter.rotate(rad);
        painter.setFill(st.entre[0], 1.0);
        painter.setStroke(st.entre[1], 0.25, 1.0);
        painter.beginPath();
        painter.moveTo(0, -r * 0.9);
        painter.lineTo(r * 0.72, r * 0.65);
        painter.lineTo(-r * 0.72, r * 0.65);
        painter.closePath();
        painter.fill('nonzero');
        painter.stroke();
        painter.restore();
      } else {
        // Tree canopy
        const radM = Number(feat.properties.radius_m ?? 2.5);
        const r = Math.max(1.0, (Number.isFinite(radM) ? radM : 2.5) * mmPerM);
        painter.save();
        if (st.tree_shadow) {
          painter.setFill(st.tree_shadow[0], st.tree_shadow[1]);
          painter.beginPath();
          painter.arc(px + 0.28 * r, py + 0.28 * r, r, 0, Math.PI * 2);
          painter.fill('nonzero');
        }
        if (st.tree_second_ring) {
          painter.setFill(st.tree_second_ring[0], st.tree_second_ring[1]);
          painter.beginPath();
          painter.arc(px + 0.14 * r, py + 0.1 * r, r * 0.88, 0, Math.PI * 2);
          painter.fill('nonzero');
        }
        painter.setFill(st.tree_canopy[0], st.tree_canopy[1]);
        painter.beginPath();
        painter.arc(px, py, r, 0, Math.PI * 2);
        painter.fill('nonzero');
        if (st.tree_outline[1] > 0) {
          painter.setStroke(st.tree_outline[0], st.tree_outline[1], st.tree_outline[2]);
          painter.setDash([]);
          painter.beginPath();
          painter.arc(px, py, r, 0, Math.PI * 2);
          painter.stroke();
        }
        if (st.tree_highlight) {
          painter.setFill(st.tree_highlight[0], st.tree_highlight[1]);
          painter.beginPath();
          painter.arc(px - 0.24 * r, py - 0.24 * r, r * 0.56, 0, Math.PI * 2);
          painter.fill('nonzero');
        }
        painter.setFill(st.tree_trunk, 0.92);
        painter.beginPath();
        painter.arc(px, py, Math.max(0.25, r * 0.18), 0, Math.PI * 2);
        painter.fill('nonzero');
        painter.restore();
      }
    }
  }

  // 7. Coordinate grid crosses
  if (options.showGrid !== false) {
    const step = gridIntervalM(vp.scale, data.profileId ?? NEUTRAL_PROFILE_ID);
    const [vMinE, vMinN, vMaxE, vMaxN] = visExtent;
    const gx0 = Math.ceil(vMinE / step) * step;
    const gy0 = Math.ceil(vMinN / step) * step;
    const [gridHex, gridAlpha] = rgbaTupleToHexAndAlpha(st.grid_rgba);
    const halfArm = 1.25 * fs;
    const countX = Math.floor((vMaxE - gx0) / step) + 1;
    const countY = Math.floor((vMaxN - gy0) / step) + 1;
    if (countX <= 40 && countY <= 40) {
      painter.save();
      painter.setStroke(gridHex, 0.16, gridAlpha);
      for (let gx = gx0; gx <= vMaxE; gx += step) {
        for (let gy = gy0; gy <= vMaxN; gy += step) {
          const [lx, ly] = worldToPaperMm(gx, gy, vp);
          drawCrossMarker(painter, lx, ly, halfArm, gridHex, 0.16);
        }
      }
      painter.restore();
    }
  }

  painter.restore();
}

const SNAP_MODE_LABEL_SV: Readonly<Record<string, string>> = {
  vertex: 'Hörn',
  endpoint: 'Ändpunkt',
  midpoint: 'Mittpunkt',
  intersection: 'Skärning',
  nearest: 'Närmast på linje',
  perpendicular: 'Vinkelrätt',
  parallel: 'Parallellt',
  extension: 'Förlängning',
  grid: 'Rutnät',
};

export function renderCadOverlayToPainter(
  painter: MapPainter,
  overlay: CadOverlayInput,
  vp: MapViewport,
): void {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const markerMm = 1.8;
  const thinMm = 0.35;
  const medMm = 0.55;

  painter.save();

  // 0. Unbound / newly drawn boundary edges (always visible even before Fyll yta!)
  if (overlay.unboundBoundaryEdges && overlay.unboundBoundaryEdges.length > 0) {
    for (const be of overlay.unboundBoundaryEdges) {
      if (be.points.length < 2) continue;
      const pts = be.points.map((c) => worldToPaperMm(c[0], c[1], vp));
      if (be.role === 'sekundar_egenskapsgrans') {
        drawSecondaryEgenskapsBorder(painter, [pts], 0.32);
      } else if (be.role === 'administrativ_grans') {
        painter.setStroke('#000000', 0.52, 0.98);
        painter.setDash(SBK_DASH_MM.dashdotdot);
        painter.setLineCap('butt');
        tracePolyline(painter, pts);
        painter.stroke();
        painter.setDash([]);
        if (be.label) {
          const mid = lineMidpointAndAngle(pts);
          if (mid && mid.lengthMm >= 5) {
            painter.save();
            painter.translate(mid.x, mid.y);
            painter.rotate(mid.angleRad);
            painter.setFont(7.2, { bold: true, family: 'Arimo' });
            painter.drawText(be.label, 0, -1.3, {
              align: 'center',
              baseline: 'bottom',
              colorHex: '#000000',
              haloColorHex: '#FFFFFF',
              haloWidthMm: 0.7,
            });
            painter.restore();
          }
        }
      } else if (be.role === 'planomradesgrans') {
        painter.setStroke('#000000', 0.7, 1.0);
        painter.setDash([]);
        painter.setLineCap('square');
        painter.setLineJoin('miter');
        tracePolyline(painter, pts);
        painter.stroke();
      } else if (be.role === 'anvandningsgrans') {
        painter.setStroke('#0f172a', 0.4, 0.96);
        painter.setDash(SBK_DASH_MM.dashdot);
        painter.setLineCap('butt');
        tracePolyline(painter, pts);
        painter.stroke();
        painter.setDash([]);
      } else {
        // egenskapsgrans / other boundary
        painter.setStroke('#0f172a', 0.34, 0.94);
        painter.setDash(SBK_DASH_MM.dash);
        painter.setLineCap('butt');
        tracePolyline(painter, pts);
        painter.stroke();
        painter.setDash([]);
      }
    }
  }

  // 0b. Non-legal illustration lines & texts in CAD canvas
  if (overlay.illustrationLines && overlay.illustrationLines.length > 0) {
    for (const il of overlay.illustrationLines) {
      if (il.points.length < 2) continue;
      const pts = il.points.map((c) => worldToPaperMm(c[0], c[1], vp));
      painter.setStroke(il.selected ? '#0284c7' : '#64748b', il.selected ? 0.55 : 0.32, 0.9);
      painter.setDash([2.6, 1.4]);
      painter.setLineCap('butt');
      tracePolyline(painter, pts);
      painter.stroke();
      painter.setDash([]);
    }
  }

  if (overlay.illustrationTexts && overlay.illustrationTexts.length > 0) {
    for (const it of overlay.illustrationTexts) {
      const [px, py] = worldToPaperMm(it.coord[0], it.coord[1], vp);
      const rad = (-it.rotationDeg * Math.PI) / 180;
      painter.save();
      painter.translate(px, py);
      if (Math.abs(rad) > 1e-6) painter.rotate(rad);
      painter.setFont(it.fontSizePt, { bold: false, family: 'Arimo' });
      painter.drawText(it.text, 0, 0, {
        align: 'center',
        baseline: 'middle',
        colorHex: it.selected ? '#0284c7' : '#334155',
        haloColorHex: '#FFFFFF',
        haloWidthMm: 0.75,
      });
      if (it.selected) {
        const w = Math.max(4, it.text.length * (it.fontSizePt * 0.22));
        const h = Math.max(3, it.fontSizePt * 0.42);
        painter.setStroke('#0284c7', 0.32, 0.95);
        painter.setDash([1.6, 1.0]);
        painter.beginPath();
        painter.rect(-w * 0.5 - 1.2, -h * 0.5 - 0.8, w + 2.4, h + 1.6);
        painter.stroke();
        painter.setDash([]);
      }
      painter.restore();
    }
  }

  // 1. Selected polygons, lines & points
  if (overlay.selectedPolygonRings && overlay.selectedPolygonRings.length > 0) {
    const paperRings: PaperPolygon = overlay.selectedPolygonRings.map((ring) =>
      ring.map((c) => worldToPaperMm(c[0], c[1], vp)),
    );
    painter.setFill('#0284c7', 0.14);
    tracePolygonRings(painter, paperRings);
    painter.fill('evenodd');
    painter.setStroke('#0284c7', medMm * 1.35, 0.95);
    painter.setDash([]);
    tracePolygonRings(painter, paperRings);
    painter.stroke();
  }

  if (overlay.selectedLines && overlay.selectedLines.length > 0) {
    painter.setStroke('#0284c7', medMm * 1.4, 0.95);
    painter.setDash([]);
    for (const line of overlay.selectedLines) {
      if (line.length < 2) continue;
      const pts = line.map((c) => worldToPaperMm(c[0], c[1], vp));
      tracePolyline(painter, pts);
      painter.stroke();
    }
  }

  if (overlay.selectedPoints && overlay.selectedPoints.length > 0) {
    for (const pt of overlay.selectedPoints) {
      const [px, py] = worldToPaperMm(pt[0], pt[1], vp);
      painter.setStroke('#0284c7', medMm, 0.98);
      painter.setFill('#ffffff', 0.85);
      painter.beginPath();
      painter.arc(px, py, markerMm * 1.15, 0, Math.PI * 2);
      painter.fill();
      painter.stroke();
    }
  }

  // 1b. Red delete-tool hover target highlight
  if (overlay.hoveredDeleteTarget) {
    const dt = overlay.hoveredDeleteTarget;
    if (dt.rings && dt.rings.length > 0) {
      const paperRings: PaperPolygon = dt.rings.map((ring) =>
        ring.map((c) => worldToPaperMm(c[0], c[1], vp)),
      );
      painter.setFill('#dc2626', 0.22);
      tracePolygonRings(painter, paperRings);
      painter.fill('evenodd');
      painter.setStroke('#dc2626', medMm * 1.5, 0.98);
      painter.setDash([]);
      tracePolygonRings(painter, paperRings);
      painter.stroke();
    }
    if (dt.lines && dt.lines.length > 0) {
      painter.setStroke('#dc2626', medMm * 1.6, 0.98);
      painter.setDash([]);
      for (const line of dt.lines) {
        if (line.length < 2) continue;
        tracePolyline(painter, line.map((c) => worldToPaperMm(c[0], c[1], vp)));
        painter.stroke();
      }
    }
    if (dt.points && dt.points.length > 0) {
      for (const pt of dt.points) {
        const [px, py] = worldToPaperMm(pt[0], pt[1], vp);
        painter.setStroke('#dc2626', medMm * 1.4, 0.98);
        painter.setFill('#fecaca', 0.85);
        painter.beginPath();
        painter.arc(px, py, markerMm * 1.3, 0, Math.PI * 2);
        painter.fill();
        painter.stroke();
      }
    }
  }

  // 1c. AutoCAD selection / delete sweep box
  if (overlay.selectionBox) {
    const [ax, ay] = worldToPaperMm(overlay.selectionBox.a[0], overlay.selectionBox.a[1], vp);
    const [bx, by] = worldToPaperMm(overlay.selectionBox.b[0], overlay.selectionBox.b[1], vp);
    const rx = Math.min(ax, bx);
    const ry = Math.min(ay, by);
    const rw = Math.abs(bx - ax);
    const rh = Math.abs(by - ay);
    const col =
      overlay.selectionBox.mode === 'delete'
        ? '#dc2626'
        : overlay.selectionBox.mode === 'crossing'
          ? '#16a34a'
          : '#0284c7';
    painter.setFill(col, overlay.selectionBox.mode === 'delete' ? 0.14 : 0.12);
    painter.beginPath();
    painter.rect(rx, ry, rw, rh);
    painter.fill('nonzero');
    painter.setStroke(col, 0.45, 0.96);
    painter.setDash(overlay.selectionBox.mode === 'window' ? [] : [2.2, 1.3]);
    painter.beginPath();
    painter.rect(rx, ry, rw, rh);
    painter.stroke();
    painter.setDash([]);
  }

  // 2. Magic fill / rectangle / split / stamp preview polygons
  if (overlay.previewPolygonRings && overlay.previewPolygonRings.length > 0) {
    const paperRings: PaperPolygon = overlay.previewPolygonRings.map((ring) =>
      ring.map((c) => worldToPaperMm(c[0], c[1], vp)),
    );
    const col =
      overlay.previewValid === false || overlay.previewTone === 'remove'
        ? '#dc2626'
        : overlay.previewTone === 'warn'
          ? '#d97706'
          : '#15803d';
    painter.setFill(col, overlay.previewTone === 'remove' ? 0.2 : 0.24);
    tracePolygonRings(painter, paperRings);
    painter.fill('evenodd');
    painter.setStroke(col, medMm, 0.95);
    painter.setDash([2.0, 1.0]);
    tracePolygonRings(painter, paperRings);
    painter.stroke();
    painter.setDash([]);
  }

  // 2b. Pick-from-CAD hover preview
  if (overlay.cadPickPreview && overlay.cadPickPreview.coords.length >= 2) {
    const pts = overlay.cadPickPreview.coords.map((c) => worldToPaperMm(c[0], c[1], vp));
    if (overlay.cadPickPreview.isPolygon && pts.length >= 4) {
      painter.setFill('#9a4a2c', 0.16);
      tracePolygonRings(painter, [pts]);
      painter.fill('evenodd');
    }
    painter.setStroke('#9a4a2c', medMm * 1.5, 0.96);
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();
  }

  // 3. Open gaps & loose ends (red diagnostic highlights)
  if (overlay.openGaps && overlay.openGaps.length > 0) {
    painter.setStroke('#dc2626', medMm * 1.4, 0.98);
    painter.setDash([1.5, 1.0]);
    for (const g of overlay.openGaps) {
      const a = worldToPaperMm(g.ax, g.ay, vp);
      const b = worldToPaperMm(g.bx, g.by, vp);
      tracePolyline(painter, [a, b]);
      painter.stroke();
      for (const [px, py] of [a, b]) {
        painter.beginPath();
        painter.arc(px, py, markerMm * 0.9, 0, Math.PI * 2);
        painter.stroke();
      }
    }
    painter.setDash([]);
  }

  if (overlay.looseEnds && overlay.looseEnds.length > 0) {
    painter.setStroke('#dc2626', medMm, 0.98);
    painter.setFill('#fecaca', 0.85);
    for (const pt of overlay.looseEnds) {
      const [px, py] = worldToPaperMm(pt[0], pt[1], vp);
      painter.beginPath();
      painter.arc(px, py, markerMm * 0.85, 0, Math.PI * 2);
      painter.fill();
      painter.stroke();
    }
  }

  // 4. Smart guides (perpendicular, parallel, extension)
  if (overlay.smartGuideLines && overlay.smartGuideLines.length > 0) {
    painter.setStroke('#0891b2', thinMm, 0.85);
    painter.setDash([1.6, 1.2]);
    for (const guide of overlay.smartGuideLines) {
      const a = worldToPaperMm(guide.a[0], guide.a[1], vp);
      const b = worldToPaperMm(guide.b[0], guide.b[1], vp);
      tracePolyline(painter, [a, b]);
      painter.stroke();
    }
    painter.setDash([]);
  }

  // 5. Draft polyline & rubber-band segment
  const draft = overlay.draftPoints ?? [];
  if (draft.length > 0) {
    const paperDraft = draft.map((c) => worldToPaperMm(c[0], c[1], vp));
    if (paperDraft.length >= 2) {
      painter.setStroke('#0f766e', medMm, 0.95);
      painter.setDash([]);
      tracePolyline(painter, paperDraft);
      painter.stroke();
    }
    if (overlay.previewLineTo) {
      const last = paperDraft[paperDraft.length - 1];
      const target = worldToPaperMm(overlay.previewLineTo[0], overlay.previewLineTo[1], vp);
      painter.setStroke('#0f766e', thinMm * 1.2, 0.85);
      painter.setDash([1.8, 1.1]);
      tracePolyline(painter, [last, target]);
      painter.stroke();
      painter.setDash([]);

      const dx = target[0] - last[0];
      const dy = target[1] - last[1];
      const paperLen = Math.hypot(dx, dy);
      if (paperLen > 5 && mmPerM > 0) {
        const lastW = draft[draft.length - 1];
        const worldLen = Math.hypot(
          overlay.previewLineTo[0] - lastW[0],
          overlay.previewLineTo[1] - lastW[1],
        );
        const midX = 0.5 * (last[0] + target[0]);
        const midY = 0.5 * (last[1] + target[1]);
        painter.setFont(7.5, { bold: true });
        painter.drawText(`${worldLen.toFixed(2).replace('.', ',')} m`, midX, midY - 1.4, {
          align: 'center',
          baseline: 'bottom',
          colorHex: '#0f766e',
          haloColorHex: '#ffffff',
          haloWidthMm: 0.7,
        });
      }
    }
    for (let i = 0; i < paperDraft.length; i++) {
      const [px, py] = paperDraft[i];
      painter.setFill(i === 0 ? '#0f766e' : '#ffffff', 0.95);
      painter.setStroke('#0f766e', thinMm, 1);
      painter.beginPath();
      painter.arc(px, py, i === 0 ? markerMm * 0.85 : markerMm * 0.6, 0, Math.PI * 2);
      painter.fill();
      painter.stroke();
    }
  }

  // 6. Editable vertex handles
  if (overlay.editableVertices && overlay.editableVertices.length > 0) {
    for (const vh of overlay.editableVertices) {
      const [px, py] = worldToPaperMm(vh.coord[0], vh.coord[1], vp);
      const r = vh.active ? markerMm * 0.95 : markerMm * 0.7;
      painter.setFill(vh.active ? '#f59e0b' : vh.kind === 'node' ? '#ffffff' : '#e0f2fe', 0.96);
      painter.setStroke(vh.active ? '#b45309' : '#0284c7', thinMm, 1);
      painter.beginPath();
      if (vh.kind === 'node') {
        painter.rect(px - r, py - r, r * 2, r * 2);
      } else {
        painter.arc(px, py, r, 0, Math.PI * 2);
      }
      painter.fill();
      painter.stroke();
    }
  }

  // 7. Step 3 Granska issue highlight crosshair
  if (overlay.highlightPoint) {
    const [hx, hy] = worldToPaperMm(overlay.highlightPoint.x, overlay.highlightPoint.y, vp);
    const col =
      overlay.highlightPoint.severity === 'warning'
        ? '#d97706'
        : overlay.highlightPoint.severity === 'info'
          ? '#0284c7'
          : '#dc2626';
    painter.setStroke(col, medMm * 1.4, 0.95);
    painter.setFill(col, 0.12);
    painter.beginPath();
    painter.arc(hx, hy, markerMm * 2.2, 0, Math.PI * 2);
    painter.fill();
    painter.stroke();
    drawCrossMarker(painter, hx, hy, markerMm * 1.6, col, medMm);
  }

  // 8. Active snap marker + label
  if (overlay.snapMarker) {
    const [sx, sy] = worldToPaperMm(overlay.snapMarker.at[0], overlay.snapMarker.at[1], vp);
    const mode = overlay.snapMarker.mode;
    const r = markerMm * 0.95;
    painter.setStroke('#c2410c', medMm * 1.1, 1);
    painter.setFill('#fff7ed', 0.9);
    painter.setDash([]);

    if (mode === 'vertex' || mode === 'endpoint') {
      painter.beginPath();
      painter.rect(sx - r, sy - r, r * 2, r * 2);
      painter.fill();
      painter.stroke();
    } else if (mode === 'midpoint') {
      painter.beginPath();
      painter.moveTo(sx, sy - r * 1.15);
      painter.lineTo(sx + r * 1.05, sy + r * 0.85);
      painter.lineTo(sx - r * 1.05, sy + r * 0.85);
      painter.closePath();
      painter.fill();
      painter.stroke();
    } else if (mode === 'intersection') {
      painter.beginPath();
      painter.moveTo(sx - r, sy - r);
      painter.lineTo(sx + r, sy + r);
      painter.moveTo(sx - r, sy + r);
      painter.lineTo(sx + r, sy - r);
      painter.stroke();
    } else if (mode === 'perpendicular') {
      painter.beginPath();
      painter.moveTo(sx - r, sy - r);
      painter.lineTo(sx - r, sy + r);
      painter.lineTo(sx + r, sy + r);
      painter.moveTo(sx - r, sy + r * 0.25);
      painter.lineTo(sx - r * 0.25, sy + r * 0.25);
      painter.lineTo(sx - r * 0.25, sy + r);
      painter.stroke();
    } else if (mode === 'parallel') {
      painter.beginPath();
      painter.moveTo(sx - r * 0.7, sy + r);
      painter.lineTo(sx + r * 0.2, sy - r);
      painter.moveTo(sx - r * 0.1, sy + r);
      painter.lineTo(sx + r * 0.8, sy - r);
      painter.stroke();
    } else if (mode === 'grid') {
      drawCrossMarker(painter, sx, sy, r, '#c2410c', medMm);
    } else {
      painter.beginPath();
      painter.moveTo(sx, sy - r * 1.1);
      painter.lineTo(sx + r * 1.1, sy);
      painter.lineTo(sx, sy + r * 1.1);
      painter.lineTo(sx - r * 1.1, sy);
      painter.closePath();
      painter.fill();
      painter.stroke();
    }

    const label = overlay.snapMarker.label ?? SNAP_MODE_LABEL_SV[mode] ?? mode;
    painter.setFont(7.0, { bold: true });
    painter.drawText(label, sx + r * 1.4, sy - r * 0.8, {
      align: 'left',
      baseline: 'bottom',
      colorHex: '#9a3412',
      haloColorHex: '#ffffff',
      haloWidthMm: 0.7,
    });
  }

  painter.restore();
}
