import {
  chooseBestScale,
  toSubscript,
  type DetaljplanLayerName,
  type EngineGeometry,
  type PlanLayersMap,
  type PropertyScalar,
} from '../../engine';
import type { PaperBBox, PaperPoint, PaperPolygon } from '../symbols';
import type { GrundkartaLayerRenderItem, MapViewport, WorldBBox } from './types';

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

export function bboxesOverlap(a: WorldBBox, b: WorldBBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

export function toPaperPolygons(geom: EngineGeometry | null, vp: MapViewport): PaperPolygon[] {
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

export function toPaperLines(geom: EngineGeometry | null, vp: MapViewport): PaperPoint[][] {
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

export function toPaperPoints(geom: EngineGeometry | null, vp: MapViewport): PaperPoint[] {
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

export function paperPolyBBox(poly: PaperPolygon): PaperBBox {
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

export function polygonLabelPointMm(poly: PaperPolygon): PaperPoint {
  return polygonLabelCandidateMm(poly).point;
}

export function multiPolygonLabelPointMm(polys: readonly PaperPolygon[]): {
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

export function propStr(val: PropertyScalar | undefined): string {
  return val === null || val === undefined ? '' : String(val);
}

export function formatParcelLabel(raw: string): [string, string] {
  const cleaned = raw.trim();
  const match = /[ :]*([0-9][0-9:]*)\s*$/.exec(cleaned);
  if (match) {
    const numPart = match[1].trim();
    const blockPart = cleaned.slice(0, match.index).trim().toUpperCase();
    return [blockPart, numPart];
  }
  return [cleaned.toUpperCase(), ''];
}

export function offsetPaperPolyline(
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

export function canonicalPaperLineKey(line: readonly PaperPoint[]): string {
  const fwd = line.map(([x, y]) => `${Math.round(x * 100)}:${Math.round(y * 100)}`).join(',');
  const rev = [...line]
    .reverse()
    .map(([x, y]) => `${Math.round(x * 100)}:${Math.round(y * 100)}`)
    .join(',');
  return fwd <= rev ? fwd : rev;
}

export function formatLineSymbolLabel(props: Record<string, PropertyScalar>): string {
  const bet = propStr(props.beteckning).trim();
  if (bet) return toSubscript(bet);
  const sym = propStr(props.symbol_typ).trim().toLowerCase();
  if (sym === 'utfartsforbud') return 'Utfartsförbud';
  if (sym === 'stangsel') return 'Stängsel';
  if (sym === 'fasadliv') return 'Fasadliv';
  if (sym) return sym;
  return propStr(props.formulering).trim().slice(0, 22) || 'Egenskapslinje';
}

export function lineMidpointAndAngle(line: readonly PaperPoint[]): {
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
