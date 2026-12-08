import RBush from 'rbush';
import {
  build3dEnvelope,
  computeDirectionalShadowVector,
  createDefaultStudioDocument,
  generateIllustrationsplan,
  gridIntervalM,
  NEUTRAL_PROFILE_ID,
  resolveStudioTheme,
  STUDIO_AREA_MATERIALS,
  unionPolygons,
  type Envelope3DFeature,
  type EngineFeature,
  type EngineGeometry,
  type IllustrationStudioDocument,
  type PlanLayersMap,
  type PropertyScalar,
  type StudioAreaItem,
  type StudioDetailItem,
  type StudioHatchPattern,
  type StudioLineItem,
  type StudioResolvedTheme,
  type StudioTextItem,
  type StudioTreeItem,
  type StudioTreeKind,
} from '../engine';
import type { MapPainter } from './mapPainter';
import {
  computeGeometryWorldBBox,
  visibleWorldExtent,
  worldToPaperMm,
  type GrundkartaLayerRenderItem,
  type MapRenderInput,
  type MapViewport,
  type WorldBBox,
} from './mapView';
import {
  drawCrossMarker,
  tracePolygonRings,
  tracePolyline,
  type PaperBBox,
  type PaperPoint,
  type PaperPolygon,
} from './symbols';

export interface StudioInteractiveOverlay {
  readonly selectedItem?: { readonly kind: string; readonly id: string } | null;
  readonly hoverItem?: { readonly kind: string; readonly id: string } | null;
  readonly previewPoints?: readonly (readonly [number, number])[];
  readonly previewKind?: string;
  readonly previewRadiusM?: number;
}

export type StudioMapRenderData = Pick<
  MapRenderInput,
  'planLayers' | 'grundkartaLayers' | 'profileId'
> & {
  readonly showGrid?: boolean;
  readonly showGrundkartaLabels?: boolean;
  readonly rotationByUuid?: Readonly<Record<string, number>>;
};

function propStr(val: PropertyScalar | undefined): string {
  return val === null || val === undefined ? '' : String(val);
}

function bboxesOverlap(a: WorldBBox, b: WorldBBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function rgbaTupleToHexAndAlpha(rgbaCsv: string): readonly [string, number] {
  const parts = rgbaCsv.split(',').map((s) => Number(s.trim()));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) {
    return ['#8C8A84', 0.6];
  }
  const toHex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  const alpha =
    parts.length >= 4 && Number.isFinite(parts[3])
      ? Math.max(0, Math.min(1, parts[3] / 255))
      : 0.65;
  return [`#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`, alpha];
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

function ringBBox(ring: readonly PaperPoint[]): PaperBBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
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

function polygonLabelPointMm(poly: PaperPolygon): PaperPoint {
  const bbox = paperPolyBBox(poly);
  const cx = 0.5 * (bbox.minX + bbox.maxX);
  const cy = 0.5 * (bbox.minY + bbox.maxY);
  const w = bbox.maxX - bbox.minX;
  const h = bbox.maxY - bbox.minY;
  if (w <= 0 || h <= 0) return [cx, cy];

  let bestX = cx;
  let bestY = cy;
  let bestDist = pointInPaperPolygon(cx, cy, poly)
    ? distToPolygonBoundaryMm(cx, cy, poly)
    : -1;

  const steps = 6;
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
  return [bestX, bestY];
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
      const feat = features[i];
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb) continue;
      items.push({
        minX: wb[0],
        minY: wb[1],
        maxX: wb[2],
        maxY: wb[3],
        feature: feat,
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

interface EnvelopeHeightEntry {
  readonly bbox: WorldBBox;
  readonly heightM: number;
  readonly partType: string;
}

const envelopeHeightCache = new WeakMap<
  readonly EngineFeature[],
  {
    readonly egenskapsRef: readonly EngineFeature[];
    readonly planRef: readonly EngineFeature[];
    readonly entries: readonly EnvelopeHeightEntry[];
  }
>();

function getBuildingHeightEntries(planLayers: PlanLayersMap): readonly EnvelopeHeightEntry[] {
  if (planLayers.anvandningsomrade.length === 0) return [];
  const cached = envelopeHeightCache.get(planLayers.anvandningsomrade);
  if (
    cached &&
    cached.egenskapsRef === planLayers.egenskapsomrade &&
    cached.planRef === planLayers.planomrade
  ) {
    return cached.entries;
  }
  const env = build3dEnvelope({
    anvandningsomrade: planLayers.anvandningsomrade,
    egenskapsomrade: planLayers.egenskapsomrade,
    planomrade: planLayers.planomrade,
    egenskapspunkt: planLayers.egenskapspunkt,
  });
  const entries: EnvelopeHeightEntry[] = [];
  for (const feat of env.features as readonly Envelope3DFeature[]) {
    const pt = feat.properties.part_type;
    if (pt !== 'facade' && pt !== 'korsmark_accessory' && pt !== 'roof') continue;
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb) continue;
    const hRaw = Number(feat.properties.max_height_m ?? feat.properties.extrusion_m ?? 9.0);
    const heightM = Number.isFinite(hRaw) && hRaw > 0.5 ? hRaw : 9.0;
    entries.push({ bbox: wb, heightM, partType: pt });
  }
  envelopeHeightCache.set(planLayers.anvandningsomrade, {
    egenskapsRef: planLayers.egenskapsomrade,
    planRef: planLayers.planomrade,
    entries,
  });
  return entries;
}

function resolveBuildingHeightM(
  wb: WorldBBox,
  typ: string,
  entries: readonly EnvelopeHeightEntry[],
): number {
  const fallback = typ === 'komplementbyggnad' ? 3.5 : 9.0;
  if (entries.length === 0) return fallback;
  const cx = 0.5 * (wb[0] + wb[2]);
  const cy = 0.5 * (wb[1] + wb[3]);
  let bestHeight = 0;
  let found = false;
  for (const entry of entries) {
    const eb = entry.bbox;
    if (cx >= eb[0] - 0.5 && cx <= eb[2] + 0.5 && cy >= eb[1] - 0.5 && cy <= eb[3] + 0.5) {
      if (typ === 'komplementbyggnad' && entry.partType === 'korsmark_accessory') {
        return entry.heightM;
      }
      if (entry.heightM > bestHeight) {
        bestHeight = entry.heightM;
        found = true;
      }
    }
  }
  if (found) return bestHeight;
  for (const entry of entries) {
    if (bboxesOverlap(wb, entry.bbox)) {
      if (entry.heightM > bestHeight) {
        bestHeight = entry.heightM;
        found = true;
      }
    }
  }
  return found ? bestHeight : fallback;
}

function hashCell(ix: number, iy: number, seed = 17): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function mulberry32(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function renderStyledGrundkartaStudio(
  painter: MapPainter,
  layers: readonly GrundkartaLayerRenderItem[],
  visExtent: WorldBBox,
  vp: MapViewport,
  theme: StudioResolvedTheme,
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
    if (isBuilding && theme.gkBuildingFill) {
      painter.setFill(theme.gkBuildingFill, Math.min(1.0, op * 1.1));
    }
    painter.setStroke(
      isContour
        ? theme.gkContour
        : isBuilding
          ? theme.gkBuildingOutline
          : gk.colorOverride ?? theme.gkLine,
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
      if (
        feat.geometry?.type !== 'Point' &&
        Math.max(wb[2] - wb[0], wb[3] - wb[1]) * mmPerM < 0.12
      ) {
        continue;
      }
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length > 0) {
        for (const poly of polys) {
          tracePolygonRings(painter, poly);
          if (isBuilding && theme.gkBuildingFill) painter.fill('evenodd');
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
    painter.setFont(7.0, { bold: false, family: 'Arimo' });
    for (const lbl of parcelLabels) {
      const txt = lbl.block && lbl.num ? `${lbl.block} ${lbl.num}` : lbl.block || lbl.num;
      painter.drawText(txt, lbl.x, lbl.y, {
        align: 'center',
        baseline: 'middle',
        colorHex: theme.gkLabel,
      });
    }
    painter.setFont(5.8, { bold: false, family: 'Arimo' });
    for (const lbl of roadLabels) {
      painter.save();
      painter.translate(lbl.x, lbl.y);
      painter.rotate(lbl.angleRad);
      painter.drawText(lbl.text, 0, -0.5, {
        align: 'center',
        baseline: 'bottom',
        colorHex: theme.gkLabel,
      });
      painter.restore();
    }
  }
}

function drawSweptShadowForPolygon(
  painter: MapPainter,
  geom: EngineGeometry | null,
  dxM: number,
  dyM: number,
  vp: MapViewport,
  colorHex: string,
  opacity: number,
): void {
  if (!geom || Math.hypot(dxM, dyM) < 0.05) return;
  const polys = toPaperPolygons(geom, vp);
  if (polys.length === 0) return;

  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const sxMm = dxM * mmPerM;
  const syMm = -dyM * mmPerM;
  if (Math.hypot(sxMm, syMm) < 0.08) return;

  painter.save();
  painter.setFill(colorHex, Math.max(0, Math.min(1, opacity)));

  for (const poly of polys) {
    const outer = poly[0];
    if (!outer || outer.length < 3) continue;

    // Build unified swept shadow polygon using polygon-clipping in paper mm when manageable
    if (outer.length <= 48) {
      const baseRing = outer.map(([x, y]): [number, number] => [x, y]);
      const shiftedRing = outer.map(([x, y]): [number, number] => [x + sxMm, y + syMm]);
      const toMerge: Array<[[number, number][]]> = [[baseRing], [shiftedRing]];
      for (let i = 0; i < outer.length - 1; i++) {
        const ax = outer[i][0];
        const ay = outer[i][1];
        const bx = outer[i + 1][0];
        const by = outer[i + 1][1];
        if (Math.hypot(bx - ax, by - ay) < 0.05) continue;
        toMerge.push([
          [
            [ax, ay],
            [bx, by],
            [bx + sxMm, by + syMm],
            [ax + sxMm, ay + syMm],
            [ax, ay],
          ],
        ]);
      }
      const unified = unionPolygons(toMerge);
      if (unified.length > 0) {
        for (const uPoly of unified) {
          tracePolygonRings(
            painter,
            uPoly.map((r) => r.map(([x, y]): PaperPoint => [x, y])),
          );
          painter.fill('evenodd');
        }
        continue;
      }
    }

    // Fallback: shifted footprint
    painter.save();
    painter.translate(sxMm, syMm);
    tracePolygonRings(painter, poly);
    painter.fill('evenodd');
    painter.restore();
  }
  painter.restore();
}

export function drawVectorHatchPattern(
  painter: MapPainter,
  rings: PaperPolygon,
  bbox: PaperBBox,
  pattern: StudioHatchPattern,
  colorHex: string,
  intensity = 0.75,
  spacingMm = 2.2,
  seed = 17,
): void {
  if (pattern === 'none') return;
  const w = bbox.maxX - bbox.minX;
  const h = bbox.maxY - bbox.minY;
  if (w <= 0.2 || h <= 0.2) return;

  const effIntensity = Math.max(0.1, Math.min(1.0, intensity));
  const baseStep = Math.max(1.0, Math.min(12.0, spacingMm));

  painter.save();
  tracePolygonRings(painter, rings);
  painter.clip('evenodd');
  painter.setDash([]);
  painter.setLineCap('butt');
  painter.setLineJoin('miter');

  if (pattern === 'diagonal_45' || pattern === 'cross_hatch') {
    const step =
      pattern === 'cross_hatch' ? Math.max(1.3, baseStep) : Math.max(1.1, baseStep);
    const span = h;
    const minDiag = bbox.minX - span;
    const maxDiag = bbox.maxX + span;
    const safeStep = Math.max(step, (maxDiag - minDiag) / 260);
    painter.setStroke(
      colorHex,
      pattern === 'cross_hatch' ? 0.12 : 0.14,
      Math.min(0.85, (pattern === 'cross_hatch' ? 0.48 : 0.56) * effIntensity),
    );
    painter.beginPath();
    for (let x = minDiag; x <= maxDiag; x += safeStep) {
      painter.moveTo(x, bbox.maxY);
      painter.lineTo(x + span, bbox.minY);
    }
    painter.stroke();

    if (pattern === 'cross_hatch') {
      painter.beginPath();
      for (let x = minDiag; x <= maxDiag; x += safeStep) {
        painter.moveTo(x, bbox.minY);
        painter.lineTo(x + span, bbox.maxY);
      }
      painter.stroke();
    }
  } else if (pattern === 'paving_grid') {
    const rowH = Math.max(1.2, baseStep * 0.75);
    const colW = Math.max(1.6, baseStep * 1.15);
    const safeRowH = Math.max(rowH, h / 140);
    const safeColW = Math.max(colW, w / 140);
    painter.setStroke(colorHex, 0.13, Math.min(0.85, 0.54 * effIntensity));
    painter.beginPath();
    let rowIdx = 0;
    for (let y = bbox.minY + safeRowH * 0.5; y <= bbox.maxY; y += safeRowH) {
      painter.moveTo(bbox.minX, y);
      painter.lineTo(bbox.maxX, y);
      const nextY = Math.min(bbox.maxY, y + safeRowH);
      const stagger = rowIdx % 2 === 1 ? safeColW * 0.5 : 0;
      for (let x = bbox.minX + stagger; x <= bbox.maxX; x += safeColW) {
        painter.moveTo(x, y);
        painter.lineTo(x, nextY);
      }
      rowIdx++;
    }
    painter.stroke();
  } else if (pattern === 'wood_deck') {
    const plankH = Math.max(0.95, baseStep * 0.65);
    const safePlankH = Math.max(plankH, h / 160);
    const jointStep = safePlankH * 6.5;
    painter.setStroke(colorHex, 0.14, Math.min(0.88, 0.6 * effIntensity));
    painter.beginPath();
    let rowIdx = 0;
    for (let y = bbox.minY + safePlankH * 0.5; y <= bbox.maxY; y += safePlankH) {
      painter.moveTo(bbox.minX, y);
      painter.lineTo(bbox.maxX, y);
      const nextY = Math.min(bbox.maxY, y + safePlankH);
      const stagger = ((rowIdx * 37) % 10) * 0.1 * jointStep;
      for (let x = bbox.minX + stagger; x <= bbox.maxX; x += jointStep) {
        painter.moveTo(x, y);
        painter.lineTo(x, nextY);
      }
      rowIdx++;
    }
    painter.stroke();
  } else if (pattern === 'water_ripples') {
    const rowH = Math.max(1.7, baseStep);
    const safeRowH = Math.max(rowH, h / 90);
    const waveLen = Math.max(3.6, safeRowH * 2.2);
    const amp = Math.min(0.32, safeRowH * 0.14);
    painter.setStroke(colorHex, 0.15, Math.min(0.86, 0.58 * effIntensity));
    painter.setLineCap('round');
    painter.beginPath();
    let rowIdx = 0;
    for (let y = bbox.minY + safeRowH * 0.6; y <= bbox.maxY; y += safeRowH) {
      const phase = (rowIdx % 2) * waveLen * 0.5;
      const stepX = Math.max(0.8, waveLen * 0.25);
      let started = false;
      for (let x = bbox.minX - phase; x <= bbox.maxX + stepX; x += stepX) {
        const wy = y + Math.sin(((x + phase) / waveLen) * Math.PI * 2) * amp;
        if (!started) {
          painter.moveTo(x, wy);
          started = true;
        } else {
          painter.lineTo(x, wy);
        }
      }
      rowIdx++;
    }
    painter.stroke();
  } else if (pattern === 'meadow_dots') {
    const cell = Math.max(2.2, baseStep * 1.15);
    const areaMm2 = w * h;
    const minCellForBudget = Math.sqrt(Math.max(1, areaMm2 / 1400));
    const step = Math.max(cell, minCellForBudget);
    const startIx = Math.floor(bbox.minX / step);
    const endIx = Math.ceil(bbox.maxX / step);
    const startIy = Math.floor(bbox.minY / step);
    const endIy = Math.ceil(bbox.maxY / step);

    painter.setStroke(colorHex, 0.13, Math.min(0.85, 0.62 * effIntensity));
    painter.setLineCap('round');
    painter.beginPath();
    const dotPoints: PaperPoint[] = [];
    for (let iy = startIy; iy <= endIy; iy++) {
      for (let ix = startIx; ix <= endIx; ix++) {
        const r0 = hashCell(ix, iy, seed);
        if (r0 < 0.42) continue;
        const jx = (hashCell(ix + 11, iy - 7, seed) - 0.5) * step * 0.55;
        const jy = (hashCell(ix - 5, iy + 13, seed) - 0.5) * step * 0.55;
        const cx = ix * step + jx;
        const cy = iy * step + jy;
        if (r0 > 0.68) {
          // Delicate 3-blade botanical grass tuft
          painter.moveTo(cx, cy + 0.2);
          painter.lineTo(cx - 0.28, cy - 0.32);
          painter.moveTo(cx, cy + 0.2);
          painter.lineTo(cx, cy - 0.38);
          painter.moveTo(cx, cy + 0.2);
          painter.lineTo(cx + 0.28, cy - 0.3);
        } else {
          dotPoints.push([cx, cy]);
        }
      }
    }
    painter.stroke();
    if (dotPoints.length > 0) {
      painter.setFill(colorHex, Math.min(0.82, 0.55 * effIntensity));
      painter.beginPath();
      for (const [dx, dy] of dotPoints) {
        painter.moveTo(dx + 0.2, dy);
        painter.arc(dx, dy, 0.2, 0, Math.PI * 2);
      }
      painter.fill('nonzero');
    }
  } else if (pattern === 'gravel') {
    const cell = Math.max(1.7, baseStep * 0.9);
    const minCellForBudget = Math.sqrt(Math.max(1, (w * h) / 1800));
    const step = Math.max(cell, minCellForBudget);
    const startIx = Math.floor(bbox.minX / step);
    const endIx = Math.ceil(bbox.maxX / step);
    const startIy = Math.floor(bbox.minY / step);
    const endIy = Math.ceil(bbox.maxY / step);

    painter.setFill(colorHex, Math.min(0.8, 0.52 * effIntensity));
    painter.beginPath();
    for (let iy = startIy; iy <= endIy; iy++) {
      for (let ix = startIx; ix <= endIx; ix++) {
        const r0 = hashCell(ix, iy, seed + 3);
        if (r0 < 0.28) continue;
        const jx = (hashCell(ix + 19, iy, seed) - 0.5) * step * 0.7;
        const jy = (hashCell(ix, iy + 23, seed) - 0.5) * step * 0.7;
        const rad = 0.13 + hashCell(ix + 3, iy + 5, seed) * 0.16;
        const cx = ix * step + jx;
        const cy = iy * step + jy;
        painter.moveTo(cx + rad, cy);
        painter.arc(cx, cy, rad, 0, Math.PI * 2);
      }
    }
    painter.fill('nonzero');
  } else if (pattern === 'stipple') {
    const cell = Math.max(1.4, baseStep * 0.85);
    const minCellForBudget = Math.sqrt(Math.max(1, (w * h) / 2000));
    const step = Math.max(cell, minCellForBudget);
    const startIx = Math.floor(bbox.minX / step);
    const endIx = Math.ceil(bbox.maxX / step);
    const startIy = Math.floor(bbox.minY / step);
    const endIy = Math.ceil(bbox.maxY / step);

    painter.setFill(colorHex, Math.min(0.82, 0.56 * effIntensity));
    painter.beginPath();
    for (let iy = startIy; iy <= endIy; iy++) {
      const stagger = iy % 2 === 1 ? step * 0.5 : 0;
      for (let ix = startIx; ix <= endIx; ix++) {
        const cx = ix * step + stagger + (hashCell(ix, iy, seed) - 0.5) * step * 0.25;
        const cy = iy * step + (hashCell(ix + 7, iy + 1, seed) - 0.5) * step * 0.25;
        painter.moveTo(cx + 0.16, cy);
        painter.arc(cx, cy, 0.16, 0, Math.PI * 2);
      }
    }
    painter.fill('nonzero');
  }

  painter.restore();
}

function drawStudioAreaItem(
  painter: MapPainter,
  area: StudioAreaItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
): void {
  if (area.ring.length < 3) return;
  const paperRing: PaperPoint[] = area.ring.map((c) => worldToPaperMm(c[0], c[1], vp));
  const mat = STUDIO_AREA_MATERIALS[area.material];
  const fillHex = area.fillHex ?? mat.fillHex;
  const strokeHex = area.strokeHex ?? mat.strokeHex;
  const opacity = Math.max(0, Math.min(1, area.opacity ?? mat.opacity));
  const rings: PaperPolygon = [paperRing];
  const pb = ringBBox(paperRing);

  painter.save();
  painter.setFill(fillHex, opacity);
  tracePolygonRings(painter, rings);
  painter.fill('evenodd');

  if (area.hatch !== 'none') {
    drawVectorHatchPattern(
      painter,
      rings,
      pb,
      area.hatch,
      strokeHex,
      Math.max(0.45, theme.hatchIntensity),
      area.hatchSpacingMm ?? mat.hatchSpacingMm,
      area.id.length * 31 + Math.round(area.ring[0][0]),
    );
  }

  painter.setStroke(strokeHex, 0.22, Math.min(1, opacity + 0.08));
  painter.setDash([]);
  painter.setLineJoin('round');
  tracePolygonRings(painter, rings);
  painter.stroke();

  if (area.label && pb.maxX - pb.minX > 6 && pb.maxY - pb.minY > 4) {
    const [lx, ly] = polygonLabelPointMm(rings);
    painter.setFont(6.8, { bold: false, italic: true, family: 'Arimo' });
    painter.drawText(area.label, lx, ly, {
      align: 'center',
      baseline: 'middle',
      colorHex: theme.text,
      haloColorHex: theme.paper,
      haloWidthMm: 0.55,
    });
  }
  painter.restore();
}

function drawScallopedHedgeLine(
  painter: MapPainter,
  pts: readonly PaperPoint[],
  wMm: number,
  fillHex: string,
  strokeHex: string,
  shadowPaperOffset: readonly [number, number] | null,
  shadowHex: string,
  shadowOpacity: number,
): void {
  if (pts.length < 2) return;
  const halfW = Math.max(0.45, wMm * 0.5);
  const lobes: Array<{ x: number; y: number; r: number }> = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const ay = pts[i][1];
    const bx = pts[i + 1][0];
    const by = pts[i + 1][1];
    const segLen = Math.hypot(bx - ax, by - ay);
    if (segLen < 0.05) continue;
    const step = Math.max(0.75, halfW * 1.15);
    const count = Math.max(2, Math.ceil(segLen / step));
    for (let k = 0; k <= count; k++) {
      const t = k / count;
      const jitter = 0.86 + ((k * 37 + i * 19) % 10) * 0.028;
      lobes.push({
        x: ax + t * (bx - ax),
        y: ay + t * (by - ay),
        r: halfW * jitter,
      });
    }
  }
  if (lobes.length === 0) return;

  if (shadowPaperOffset && Math.hypot(shadowPaperOffset[0], shadowPaperOffset[1]) > 0.05) {
    painter.save();
    painter.translate(shadowPaperOffset[0], shadowPaperOffset[1]);
    painter.setFill(shadowHex, Math.min(0.32, shadowOpacity * 0.85));
    painter.beginPath();
    for (const l of lobes) {
      painter.moveTo(l.x + l.r, l.y);
      painter.arc(l.x, l.y, l.r, 0, Math.PI * 2);
    }
    painter.fill('nonzero');
    painter.restore();
  }

  // Dark scalloped border pass then inner botanical fill pass for crisp unified silhouette
  painter.save();
  painter.setFill(strokeHex, 0.95);
  painter.beginPath();
  for (const l of lobes) {
    const rOut = l.r + 0.18;
    painter.moveTo(l.x + rOut, l.y);
    painter.arc(l.x, l.y, rOut, 0, Math.PI * 2);
  }
  painter.fill('nonzero');

  painter.setFill(fillHex, 1.0);
  painter.beginPath();
  for (const l of lobes) {
    painter.moveTo(l.x + l.r, l.y);
    painter.arc(l.x, l.y, l.r, 0, Math.PI * 2);
  }
  painter.fill('nonzero');

  // Center twig spine ("mitterkvist")
  painter.setStroke(strokeHex, 0.14, 0.7);
  painter.setDash([]);
  painter.setLineCap('round');
  tracePolyline(painter, pts);
  painter.stroke();
  painter.restore();
}

function drawStudioLineItem(
  painter: MapPainter,
  line: StudioLineItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
  shadowConfig: IllustrationStudioDocument['shadow'],
): void {
  if (line.points.length < 2) return;
  const pts: PaperPoint[] = line.points.map((c) => worldToPaperMm(c[0], c[1], vp));
  const mmPerM = 1000.0 / Math.max(1, vp.scale);

  painter.save();
  if (line.kind === 'hack') {
    const wMm = Math.max(0.9, (line.widthM ?? 1.4) * mmPerM);
    let shadowOff: [number, number] | null = null;
    if (shadowConfig.enabled) {
      const [dxM, dyM] = computeDirectionalShadowVector(
        shadowConfig.azimuthDeg,
        shadowConfig.lengthFactor,
        1.4,
      );
      shadowOff = [dxM * mmPerM, -dyM * mmPerM];
    }
    drawScallopedHedgeLine(
      painter,
      pts,
      wMm,
      line.colorHex ?? theme.hedgeFillHex,
      theme.hedgeStrokeHex,
      shadowOff,
      shadowConfig.colorHex || theme.shadowColorHex,
      shadowConfig.opacity,
    );
  } else if (line.kind === 'gangstrak') {
    const wMm = Math.max(0.9, (line.widthM ?? 2.0) * mmPerM);
    painter.setStroke(theme.gangvag[0], wMm, 0.95);
    painter.setLineCap('round');
    painter.setLineJoin('round');
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();

    painter.setStroke(line.colorHex ?? theme.gangvag[1], 0.24, 0.92);
    painter.setLineCap('butt');
    painter.setDash([1.9, 1.3]);
    tracePolyline(painter, pts);
    painter.stroke();
  } else if (line.kind === 'cykelstrak') {
    const wMm = Math.max(1.0, (line.widthM ?? 2.4) * mmPerM);
    const col = line.colorHex ?? '#B35D48';
    painter.setStroke(col, wMm, 0.26);
    painter.setLineCap('round');
    painter.setLineJoin('round');
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();

    painter.setStroke(col, 0.26, 0.92);
    painter.setLineCap('butt');
    painter.setDash([1.8, 1.2]);
    tracePolyline(painter, pts);
    painter.stroke();
  } else if (line.kind === 'mur_kantsten') {
    const wMm = Math.max(0.45, (line.widthM ?? 0.45) * mmPerM);
    const col = line.colorHex ?? theme.ink;
    painter.setStroke(col, wMm, 0.96);
    painter.setLineCap('square');
    painter.setLineJoin('miter');
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();

    painter.setStroke(theme.paper, Math.max(0.14, wMm * 0.28), 0.72);
    tracePolyline(painter, pts);
    painter.stroke();
  } else if (line.kind === 'siktlinje') {
    const col = line.colorHex ?? theme.accent;
    painter.setStroke(col, 0.3, 0.92);
    painter.setDash([3.8, 1.2, 0.5, 1.2]);
    painter.setLineCap('butt');
    tracePolyline(painter, pts);
    painter.stroke();

    // Origin circle at start
    painter.setDash([]);
    painter.setFill(theme.paper, 1.0);
    painter.setStroke(col, 0.26, 0.95);
    painter.beginPath();
    painter.arc(pts[0][0], pts[0][1], 0.7, 0, Math.PI * 2);
    painter.fill('nonzero');
    painter.stroke();

    // Sight cone at end
    const pPrev = pts[pts.length - 2];
    const pEnd = pts[pts.length - 1];
    const ang = Math.atan2(pEnd[1] - pPrev[1], pEnd[0] - pPrev[0]);
    const coneLen = 2.6;
    const spread = 0.36;
    painter.beginPath();
    painter.moveTo(
      pEnd[0] - Math.cos(ang - spread) * coneLen,
      pEnd[1] - Math.sin(ang - spread) * coneLen,
    );
    painter.lineTo(pEnd[0], pEnd[1]);
    painter.lineTo(
      pEnd[0] - Math.cos(ang + spread) * coneLen,
      pEnd[1] - Math.sin(ang + spread) * coneLen,
    );
    painter.stroke();
  } else if (line.kind === 'pil') {
    const col = line.colorHex ?? theme.ink;
    painter.setStroke(col, 0.36, 0.96);
    painter.setDash([]);
    painter.setLineCap('round');
    painter.setLineJoin('round');
    tracePolyline(painter, pts);
    painter.stroke();

    const pPrev = pts[pts.length - 2];
    const pEnd = pts[pts.length - 1];
    const ang = Math.atan2(pEnd[1] - pPrev[1], pEnd[0] - pPrev[0]);
    const headLen = 2.2;
    const wing = 0.42;
    painter.setFill(col, 0.98);
    painter.beginPath();
    painter.moveTo(pEnd[0], pEnd[1]);
    painter.lineTo(
      pEnd[0] - Math.cos(ang - wing) * headLen,
      pEnd[1] - Math.sin(ang - wing) * headLen,
    );
    painter.lineTo(
      pEnd[0] - Math.cos(ang + wing) * headLen,
      pEnd[1] - Math.sin(ang + wing) * headLen,
    );
    painter.closePath();
    painter.fill('nonzero');
  }

  if (line.label) {
    const mid = lineMidpointAndAngle(pts);
    if (mid && mid.lengthMm >= 4) {
      painter.save();
      painter.translate(mid.x, mid.y);
      painter.rotate(mid.angleRad);
      painter.setFont(6.5, { bold: false, italic: line.kind === 'siktlinje', family: 'Arimo' });
      painter.drawText(line.label, 0, -1.2, {
        align: 'center',
        baseline: 'bottom',
        colorHex: line.colorHex ?? theme.text,
        haloColorHex: theme.paper,
        haloWidthMm: 0.55,
      });
      painter.restore();
    }
  }
  painter.restore();
}

function drawStudioDetailItem(
  painter: MapPainter,
  detail: StudioDetailItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
): void {
  const [px, py] = worldToPaperMm(detail.x, detail.y, vp);
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const sc = Math.max(0.5, Math.min(3, detail.scale ?? 1.0));
  const baseR = Math.max(1.3, 1.8 * mmPerM) * sc;
  const rad = (detail.rotationDeg * Math.PI) / 180;

  painter.save();
  painter.translate(px, py);
  if (Math.abs(rad) > 1e-6) painter.rotate(rad);
  painter.setDash([]);

  if (detail.kind === 'entre') {
    // Architectural folded entrance arrow
    painter.setFill(theme.entre[0], 1.0);
    painter.setStroke(theme.entre[1], 0.24, 1.0);
    painter.beginPath();
    painter.moveTo(0, -baseR);
    painter.lineTo(baseR * 0.78, baseR * 0.72);
    painter.lineTo(0, baseR * 0.36);
    painter.lineTo(-baseR * 0.78, baseR * 0.72);
    painter.closePath();
    painter.fill('nonzero');
    painter.stroke();
  } else if (detail.kind === 'bank') {
    // Plan-view park bench with wooden slats
    const bw = baseR * 1.45;
    const bh = baseR * 0.62;
    painter.setFill('#C9A87C', 1.0);
    painter.setStroke(theme.ink, 0.18, 0.95);
    painter.beginPath();
    painter.rect(-bw * 0.5, -bh * 0.5, bw, bh);
    painter.fill('nonzero');
    painter.stroke();

    painter.setStroke('#6B4F30', 0.12, 0.85);
    painter.beginPath();
    painter.moveTo(-bw * 0.45, -bh * 0.16);
    painter.lineTo(bw * 0.45, -bh * 0.16);
    painter.moveTo(-bw * 0.45, bh * 0.16);
    painter.lineTo(bw * 0.45, bh * 0.16);
    painter.stroke();
  } else if (detail.kind === 'cykel') {
    // Bicycle rack plan icon (parallel U-bars inside pad)
    const rw = baseR * 1.35;
    const rh = baseR * 0.9;
    painter.setFill(theme.paper, 0.88);
    painter.setStroke(theme.ink, 0.16, 0.85);
    painter.beginPath();
    painter.rect(-rw * 0.5, -rh * 0.5, rw, rh);
    painter.fill('nonzero');
    painter.stroke();

    painter.setStroke(theme.accent, 0.2, 0.95);
    painter.beginPath();
    for (const dx of [-rw * 0.28, 0, rw * 0.28]) {
      painter.moveTo(dx, -rh * 0.32);
      painter.lineTo(dx, rh * 0.32);
    }
    painter.stroke();
  } else if (detail.kind === 'aktivitet') {
    // Concentric plaza / meeting node
    painter.setFill(theme.torg[0], 0.95);
    painter.setStroke(theme.accent, 0.26, 0.95);
    painter.beginPath();
    painter.arc(0, 0, baseR * 0.95, 0, Math.PI * 2);
    painter.fill('nonzero');
    painter.stroke();

    painter.setStroke(theme.ink, 0.15, 0.85);
    painter.beginPath();
    painter.arc(0, 0, baseR * 0.48, 0, Math.PI * 2);
    painter.moveTo(-baseR * 0.72, 0);
    painter.lineTo(baseR * 0.72, 0);
    painter.moveTo(0, -baseR * 0.72);
    painter.lineTo(0, baseR * 0.72);
    painter.stroke();
  }

  painter.restore();
}

function buildOrganicLobeRing(
  cx: number,
  cy: number,
  r: number,
  lobes: number,
  amplitude: number,
  seed: number,
): PaperPoint[] {
  const rng = mulberry32(seed);
  const phases: number[] = [];
  for (let i = 0; i < lobes; i++) {
    phases.push((rng() - 0.5) * 0.36);
  }
  const steps = lobes * 3;
  const pts: PaperPoint[] = [];
  for (let s = 0; s < steps; s++) {
    const t = (s / steps) * Math.PI * 2;
    const lobeAngle = (s / 3) * Math.PI;
    const idx = Math.floor(s / 3) % lobes;
    const mod = Math.abs(Math.sin(lobeAngle)) * amplitude + phases[idx] * amplitude;
    const rad = r * (1.0 - amplitude * 0.45 + mod);
    pts.push([cx + Math.cos(t) * rad, cy + Math.sin(t) * rad]);
  }
  return pts;
}

function drawBotanicalTree(
  painter: MapPainter,
  tree: StudioTreeItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
  shadowConfig: IllustrationStudioDocument['shadow'],
): void {
  const [px, py] = worldToPaperMm(tree.x, tree.y, vp);
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const r = Math.max(1.0, tree.radiusM * mmPerM);
  const baseFill = tree.colorOverride ?? theme.treeCanopyHex;
  const altFill = tree.colorOverride ?? theme.treeCanopyAltHex;

  // Directional shadow vector in paper mm
  let sxMm = r * 0.28;
  let syMm = r * 0.28;
  if (shadowConfig.enabled) {
    const treeHeightM =
      tree.kind === 'buske'
        ? Math.max(1.6, tree.radiusM * 1.1)
        : Math.min(13.0, Math.max(4.5, tree.radiusM * 2.1));
    const [dxM, dyM] = computeDirectionalShadowVector(
      shadowConfig.azimuthDeg,
      shadowConfig.lengthFactor * 0.58,
      treeHeightM,
    );
    sxMm = dxM * mmPerM;
    syMm = -dyM * mmPerM;
  }

  const sLen = Math.hypot(sxMm, syMm);
  const sxUnit = sLen > 1e-4 ? sxMm / sLen : 0.707;
  const syUnit = sLen > 1e-4 ? syMm / sLen : 0.707;

  painter.save();
  painter.setDash([]);

  // 1. Directional cast shadow
  if (shadowConfig.enabled && sLen > 0.05) {
    const shColor = shadowConfig.colorHex || theme.treeShadowHex || '#232B34';
    const shOpacity = Math.min(0.32, Math.max(0.08, shadowConfig.opacity * 0.85));
    painter.setFill(shColor, shOpacity);
    if (tree.kind === 'barrtrad') {
      const shPts = buildStarConiferPoints(px + sxMm, py + syMm, r, 10, tree.seed);
      tracePolygonRings(painter, [shPts]);
      painter.fill('nonzero');
    } else if (tree.kind === 'buske') {
      drawShrubClusterPath(painter, px + sxMm, py + syMm, r, tree.seed);
      painter.fill('nonzero');
    } else {
      const lobes = tree.kind === 'solitar' ? 14 : 11;
      const amp = tree.kind === 'prydnadstrad' ? 0.1 : 0.16;
      const shRing = buildOrganicLobeRing(px + sxMm, py + syMm, r, lobes, amp, tree.seed);
      tracePolygonRings(painter, [shRing]);
      painter.fill('nonzero');
    }
  }

  // 2. Tree crown by botanical kind
  if (tree.kind === 'lovtrad_tysk') {
    const crown = buildOrganicLobeRing(px, py, r, 11, 0.16, tree.seed);
    painter.setFill(baseFill, theme.treeCanopyOpacity);
    tracePolygonRings(painter, [crown]);
    painter.fill('nonzero');

    // Inner crescent shadow clipped to crown on side away from sun
    painter.save();
    tracePolygonRings(painter, [crown]);
    painter.clip('nonzero');
    painter.setFill(altFill, 0.34);
    painter.beginPath();
    painter.arc(px + sxUnit * r * 0.32, py + syUnit * r * 0.32, r * 0.86, 0, Math.PI * 2);
    painter.fill('nonzero');

    if (theme.treeHighlightHex) {
      painter.setFill(theme.treeHighlightHex, theme.treeHighlightOpacity);
      painter.beginPath();
      painter.arc(px - sxUnit * r * 0.28, py - syUnit * r * 0.28, r * 0.56, 0, Math.PI * 2);
      painter.fill('nonzero');
    }
    painter.restore();

    if (theme.treeOutlineWidthMm > 0) {
      painter.setStroke(
        theme.treeOutlineHex,
        theme.treeOutlineWidthMm,
        theme.treeOutlineWidthMm > 0 ? 0.92 : 0,
      );
      tracePolygonRings(painter, [crown]);
      painter.stroke();
    }

    // Branch cross ("grenkors") + trunk center
    const arm = r * 0.36;
    painter.setStroke(theme.treeTrunkHex, Math.max(0.11, r * 0.045), 0.72);
    painter.setLineCap('round');
    painter.beginPath();
    painter.moveTo(px - arm, py - arm * 0.35);
    painter.lineTo(px + arm, py + arm * 0.35);
    painter.moveTo(px - arm * 0.35, py + arm);
    painter.lineTo(px + arm * 0.35, py - arm);
    painter.stroke();

    painter.setFill(theme.treeTrunkHex, 0.94);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.24, r * 0.14), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (tree.kind === 'solitar') {
    const crown = buildOrganicLobeRing(px, py, r, 14, 0.18, tree.seed);
    painter.setFill(baseFill, theme.treeCanopyOpacity);
    tracePolygonRings(painter, [crown]);
    painter.fill('nonzero');

    // Second sculpted canopy ring
    const innerRing = buildOrganicLobeRing(px, py, r * 0.72, 10, 0.14, tree.seed + 5);
    painter.setFill(theme.treeSecondRingHex ?? altFill, theme.treeSecondRingOpacity || 0.36);
    tracePolygonRings(painter, [innerRing]);
    painter.fill('nonzero');

    if (theme.treeHighlightHex) {
      painter.setFill(theme.treeHighlightHex, theme.treeHighlightOpacity);
      painter.beginPath();
      painter.arc(px - sxUnit * r * 0.24, py - syUnit * r * 0.24, r * 0.46, 0, Math.PI * 2);
      painter.fill('nonzero');
    }

    painter.setStroke(theme.treeOutlineHex, Math.max(0.22, theme.treeOutlineWidthMm), 0.95);
    tracePolygonRings(painter, [crown]);
    painter.stroke();

    painter.setStroke(theme.treeOutlineHex, 0.12, 0.55);
    tracePolygonRings(painter, [innerRing]);
    painter.stroke();

    // 5-branch radiating canopy structure
    painter.setStroke(theme.treeTrunkHex, Math.max(0.13, r * 0.048), 0.78);
    painter.setLineCap('round');
    painter.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.3;
      painter.moveTo(px, py);
      painter.lineTo(px + Math.cos(a) * r * 0.46, py + Math.sin(a) * r * 0.46);
    }
    painter.stroke();

    painter.setFill(theme.treeTrunkHex, 0.96);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.28, r * 0.16), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (tree.kind === 'barrtrad') {
    const star = buildStarConiferPoints(px, py, r, 10, tree.seed);
    painter.setFill(altFill, Math.min(0.95, theme.treeCanopyOpacity + 0.08));
    tracePolygonRings(painter, [star]);
    painter.fill('nonzero');

    const innerStar = buildStarConiferPoints(px, py, r * 0.52, 8, tree.seed + 11);
    painter.setFill(theme.treeTrunkHex, 0.35);
    tracePolygonRings(painter, [innerStar]);
    painter.fill('nonzero');

    painter.setStroke(theme.treeOutlineHex, Math.max(0.16, theme.treeOutlineWidthMm), 0.92);
    tracePolygonRings(painter, [star]);
    painter.stroke();

    painter.setFill(theme.treeTrunkHex, 0.96);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.24, r * 0.14), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (tree.kind === 'prydnadstrad') {
    const outer = buildOrganicLobeRing(px, py, r, 9, 0.09, tree.seed);
    painter.setFill(
      tree.colorOverride ?? theme.treeHighlightHex ?? baseFill,
      Math.min(0.88, theme.treeCanopyOpacity),
    );
    tracePolygonRings(painter, [outer]);
    painter.fill('nonzero');

    painter.setStroke(theme.treeOutlineHex, Math.max(0.15, theme.treeOutlineWidthMm * 0.85), 0.85);
    tracePolygonRings(painter, [outer]);
    painter.stroke();

    painter.setStroke(theme.treeOutlineHex, 0.13, 0.65);
    painter.beginPath();
    painter.arc(px, py, r * 0.58, 0, Math.PI * 2);
    painter.stroke();

    painter.setFill(theme.accent, 0.72);
    painter.beginPath();
    painter.arc(px, py, Math.max(0.22, r * 0.13), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else {
    // buske
    drawShrubClusterPath(painter, px, py, r, tree.seed);
    painter.setFill(tree.colorOverride ?? theme.hedgeFillHex, 0.9);
    painter.fill('nonzero');
    painter.setStroke(theme.hedgeStrokeHex, 0.18, 0.9);
    drawShrubClusterPath(painter, px, py, r, tree.seed);
    painter.stroke();
  }

  if (tree.label) {
    painter.setFont(5.8, { bold: false, italic: true, family: 'Arimo' });
    painter.drawText(tree.label, px, py + r + 0.9, {
      align: 'center',
      baseline: 'top',
      colorHex: theme.text,
      haloColorHex: theme.paper,
      haloWidthMm: 0.5,
    });
  }
  painter.restore();
}

function buildStarConiferPoints(
  cx: number,
  cy: number,
  r: number,
  points: number,
  seed: number,
): PaperPoint[] {
  const rng = mulberry32(seed);
  const out: PaperPoint[] = [];
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const a = (i / total) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const rad = i % 2 === 0 ? r * (0.9 + rng() * 0.14) : r * (0.52 + rng() * 0.1);
    out.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
  }
  return out;
}

function drawShrubClusterPath(
  painter: MapPainter,
  cx: number,
  cy: number,
  r: number,
  seed: number,
): void {
  const rng = mulberry32(seed);
  painter.beginPath();
  const count = 4;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rng() * 0.6;
    const dist = r * (0.28 + rng() * 0.18);
    const lr = r * (0.48 + rng() * 0.16);
    const lx = cx + Math.cos(a) * dist;
    const ly = cy + Math.sin(a) * dist;
    painter.moveTo(lx + lr, ly);
    painter.arc(lx, ly, lr, 0, Math.PI * 2);
  }
}

function drawStudioTextItem(
  painter: MapPainter,
  item: StudioTextItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
): void {
  if (!item.text) return;
  const [px, py] = worldToPaperMm(item.x, item.y, vp);
  const rad = (-item.rotationDeg * Math.PI) / 180;
  const isBold = item.style === 'rubrik' || item.style === 'platsnamn';
  const isItalic = item.style === 'anteckning';
  const defaultColor =
    item.style === 'rubrik'
      ? theme.ink
      : item.style === 'anteckning'
        ? theme.muted
        : theme.text;
  const letterSpacingPt =
    item.style === 'rubrik' ? 0.6 : item.style === 'platsnamn' ? 0.35 : 0;

  painter.save();
  painter.translate(px, py);
  if (Math.abs(rad) > 1e-6) painter.rotate(rad);
  painter.setFont(item.fontSizePt, { bold: isBold, italic: isItalic, family: 'Arimo' });
  painter.drawText(item.text, 0, 0, {
    align: 'center',
    baseline: 'middle',
    colorHex: item.colorHex ?? defaultColor,
    haloColorHex: theme.paper,
    haloWidthMm: item.style === 'rubrik' ? 0.75 : 0.6,
    letterSpacingPt,
  });
  painter.restore();
}

function drawHandleBox(painter: MapPainter, x: number, y: number, colorHex: string): void {
  const s = 1.4;
  painter.setFill('#FFFFFF', 0.96);
  painter.setStroke(colorHex, 0.3, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(x - s * 0.5, y - s * 0.5, s, s);
  painter.fill('nonzero');
  painter.stroke();
}

function drawSelectionOrHoverForItem(
  painter: MapPainter,
  studioDoc: IllustrationStudioDocument,
  item: { readonly kind: string; readonly id: string },
  vp: MapViewport,
  isHover: boolean,
): void {
  const col = isHover ? '#0EA5E9' : '#0284C7';
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  painter.save();
  painter.setStroke(col, isHover ? 0.35 : 0.45, isHover ? 0.72 : 0.95);
  painter.setDash(isHover ? [1.6, 1.2] : [2.0, 1.0]);

  if (item.kind === 'tree') {
    const t = studioDoc.trees.find((x) => x.id === item.id);
    if (t) {
      const [px, py] = worldToPaperMm(t.x, t.y, vp);
      const r = Math.max(1.2, t.radiusM * mmPerM) + 0.9;
      painter.beginPath();
      painter.arc(px, py, r, 0, Math.PI * 2);
      painter.stroke();
      if (!isHover) {
        drawHandleBox(painter, px + r, py, col);
        drawHandleBox(painter, px - r, py, col);
      }
    }
  } else if (item.kind === 'detail') {
    const d = studioDoc.details.find((x) => x.id === item.id);
    if (d) {
      const [px, py] = worldToPaperMm(d.x, d.y, vp);
      const r = Math.max(2.2, 2.5 * mmPerM);
      painter.beginPath();
      painter.rect(px - r, py - r, r * 2, r * 2);
      painter.stroke();
      if (!isHover) drawHandleBox(painter, px, py, col);
    }
  } else if (item.kind === 'text') {
    const txt = studioDoc.texts.find((x) => x.id === item.id);
    if (txt) {
      const [px, py] = worldToPaperMm(txt.x, txt.y, vp);
      const w = Math.max(6, txt.text.length * txt.fontSizePt * 0.22);
      const h = Math.max(3.5, txt.fontSizePt * 0.44);
      painter.beginPath();
      painter.rect(px - w * 0.5 - 1.2, py - h * 0.5 - 0.8, w + 2.4, h + 1.6);
      painter.stroke();
      if (!isHover) {
        drawHandleBox(painter, px - w * 0.5 - 1.2, py - h * 0.5 - 0.8, col);
        drawHandleBox(painter, px + w * 0.5 + 1.2, py + h * 0.5 + 0.8, col);
      }
    }
  } else if (item.kind === 'line') {
    const ln = studioDoc.lines.find((x) => x.id === item.id);
    if (ln && ln.points.length >= 2) {
      const pts = ln.points.map((c) => worldToPaperMm(c[0], c[1], vp));
      tracePolyline(painter, pts);
      painter.stroke();
      if (!isHover) {
        for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, col);
      }
    }
  } else if (item.kind === 'area') {
    const ar = studioDoc.areas.find((x) => x.id === item.id);
    if (ar && ar.ring.length >= 3) {
      const pts = ar.ring.map((c) => worldToPaperMm(c[0], c[1], vp));
      tracePolygonRings(painter, [pts]);
      painter.stroke();
      if (!isHover) {
        for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, col);
      }
    }
  }
  painter.restore();
}

function renderInteractiveStudioOverlay(
  painter: MapPainter,
  studioDoc: IllustrationStudioDocument,
  overlay: StudioInteractiveOverlay,
  vp: MapViewport,
): void {
  if (overlay.hoverItem) {
    drawSelectionOrHoverForItem(painter, studioDoc, overlay.hoverItem, vp, true);
  }
  if (overlay.selectedItem) {
    drawSelectionOrHoverForItem(painter, studioDoc, overlay.selectedItem, vp, false);
  }

  const rawPts = overlay.previewPoints;
  if (!rawPts || rawPts.length === 0) return;
  const pts = rawPts.map((c) => worldToPaperMm(c[0], c[1], vp));
  const mmPerM = 1000.0 / Math.max(1, vp.scale);

  painter.save();
  painter.setStroke('#0284C7', 0.42, 0.92);
  painter.setDash([2.2, 1.2]);
  painter.setLineCap('round');

  if (pts.length === 1) {
    const r = Math.max(1.2, (overlay.previewRadiusM ?? 3.0) * mmPerM);
    painter.setFill('#0284C7', 0.14);
    painter.beginPath();
    painter.arc(pts[0][0], pts[0][1], r, 0, Math.PI * 2);
    painter.fill('nonzero');
    painter.stroke();
  } else if (overlay.previewKind === 'area' && pts.length >= 3) {
    painter.setFill('#0284C7', 0.14);
    tracePolygonRings(painter, [pts]);
    painter.fill('evenodd');
    tracePolygonRings(painter, [pts]);
    painter.stroke();
    for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, '#0284C7');
  } else {
    tracePolyline(painter, pts);
    painter.stroke();
    for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, '#0284C7');
  }
  painter.restore();
}

/**
 * Renders the full Illustrationsplan Studio map to any `MapPainter` (Canvas 2D, SVG, or PDF)
 * in crisp vector geometry with German/Nordic competition aesthetics, height-aware directional
 * shadows, vector hatch patterns, botanical trees, lines, details, and optional interactive overlay.
 */
export function renderIllustrationStudioMapToPainter(
  painter: MapPainter,
  data: StudioMapRenderData,
  vp: MapViewport,
  studioDocInput?: IllustrationStudioDocument,
  interactiveOverlay?: StudioInteractiveOverlay,
): void {
  const studioDoc = studioDocInput ?? createDefaultStudioDocument();
  const theme = resolveStudioTheme(studioDoc.studioStyleId);
  const st = theme.baseIllustrationStyle;
  const [mx, my, mw, mh] = vp.boxMm;
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const visExtent = visibleWorldExtent(vp);

  let ytaFeats = data.planLayers.illustration_yta ?? [];
  let linjeFeats = data.planLayers.illustration_linje ?? [];
  let punktFeats = data.planLayers.illustration_punkt ?? [];
  let rotationByUuid: Readonly<Record<string, number>> = data.rotationByUuid ?? {};

  if (
    studioDoc.showAutoIllustration !== false &&
    ytaFeats.length === 0 &&
    data.planLayers.anvandningsomrade.length > 0
  ) {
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

  // 1. Theme paper + styled grundkarta
  painter.setFill(theme.paper, 1.0);
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.fill('nonzero');

  renderStyledGrundkartaStudio(
    painter,
    data.grundkartaLayers,
    visExtent,
    vp,
    theme,
    data.showGrundkartaLabels !== false,
  );

  // 2. Auto-synthesized illustration_yta with height-aware shadows & German auto surface hatching
  if (studioDoc.showAutoIllustration !== false) {
    const heightEntries =
      studioDoc.shadow.enabled && studioDoc.shadow.heightAware
        ? getBuildingHeightEntries(data.planLayers)
        : [];

    // Pass A: non-building ground surfaces first, then building shadows, then buildings & roofs
    const groundItems: EngineFeature[] = [];
    const buildingItems: EngineFeature[] = [];
    const roofItems: EngineFeature[] = [];

    for (const feat of ytaFeats) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ === 'byggnad_illustration' || typ === 'komplementbyggnad') {
        buildingItems.push(feat);
      } else if (typ === 'takfall_sol' || typ === 'takfall_skugga' || typ === 'tak_parapet') {
        roofItems.push(feat);
      } else {
        groundItems.push(feat);
      }
    }

    // 2a. Ground surfaces + automatic German hatching
    for (const feat of groundItems) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb) continue;
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length === 0) continue;

      let fillHex = theme.other[0];
      let strokeHex = theme.other[1];
      let strokeW = 0.16;
      if (typ === 'gata_yta') {
        [fillHex, strokeHex] = theme.gata;
        strokeW = 0.18;
      } else if (typ === 'trottoar_yta') {
        [fillHex, strokeHex] = theme.trottoar;
        strokeW = 0.16;
      } else if (typ === 'gard') {
        [fillHex, strokeHex] = theme.gard;
        strokeW = 0.18;
      } else if (typ === 'park_yta') {
        [fillHex, strokeHex] = theme.park;
        strokeW = 0.2;
      } else if (typ === 'torg_yta') {
        [fillHex, strokeHex] = theme.torg;
        strokeW = 0.2;
      } else if (typ === 'vatten_illustration') {
        [fillHex, strokeHex] = theme.vatten;
        strokeW = 0.22;
      }

      painter.save();
      painter.setFill(fillHex, 1.0);
      painter.setStroke(strokeHex, strokeW, 1.0);
      painter.setDash([]);
      painter.setLineJoin('miter');
      for (const poly of polys) {
        const pb = paperPolyBBox(poly);
        tracePolygonRings(painter, poly);
        painter.fill('evenodd');

        if (studioDoc.autoSurfaceHatching) {
          if (typ === 'torg_yta') {
            drawVectorHatchPattern(
              painter,
              poly,
              pb,
              'paving_grid',
              theme.torgJoint,
              Math.max(0.55, theme.hatchIntensity),
              2.2,
              Math.round(wb[0]),
            );
          } else if (typ === 'park_yta' || typ === 'gard') {
            drawVectorHatchPattern(
              painter,
              poly,
              pb,
              'meadow_dots',
              theme.parkDot,
              Math.max(0.55, theme.hatchIntensity),
              typ === 'park_yta' ? 2.6 : 3.1,
              Math.round(wb[0] + wb[1]),
            );
          } else if (typ === 'vatten_illustration') {
            drawVectorHatchPattern(
              painter,
              poly,
              pb,
              'water_ripples',
              theme.vatten[1],
              Math.max(0.6, theme.hatchIntensity),
              2.1,
              Math.round(wb[0]),
            );
          }
        }

        tracePolygonRings(painter, poly);
        painter.stroke();
      }
      painter.restore();
    }

    // 2b. Height-aware directional cast shadows under buildings
    if (studioDoc.shadow.enabled) {
      const shCol = studioDoc.shadow.colorHex || theme.shadowColorHex;
      const shOp = Math.max(0, Math.min(1, studioDoc.shadow.opacity));
      for (const feat of buildingItems) {
        const wb = computeGeometryWorldBBox(feat.geometry);
        if (!wb) continue;
        const typ = propStr(feat.properties.typ).trim().toLowerCase();
        const heightM = studioDoc.shadow.heightAware
          ? resolveBuildingHeightM(wb, typ, heightEntries)
          : typ === 'komplementbyggnad'
            ? 3.5
            : 9.0;
        const [dxM, dyM] = computeDirectionalShadowVector(
          studioDoc.shadow.azimuthDeg,
          studioDoc.shadow.lengthFactor,
          heightM,
        );
        drawSweptShadowForPolygon(painter, feat.geometry, dxM, dyM, vp, shCol, shOp);
      }
    }

    // 2c. Building footprints & roofs
    for (const feat of [...buildingItems, ...roofItems]) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      const rawHex = propStr(feat.properties.farg_hex).trim();
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length === 0) continue;

      let fillHex = theme.building;
      const strokeHex = theme.buildingOutlineHex;
      let strokeW = theme.buildingOutlineWidthMm;
      let shadeHatch = false;

      if (typ === 'komplementbyggnad') {
        fillHex = theme.accessory;
        strokeW = Math.max(0.12, theme.buildingOutlineWidthMm * 0.85);
      } else if (typ === 'byggnad_illustration') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.building;
      } else if (typ === 'takfall_sol') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.roofSun;
      } else if (typ === 'takfall_skugga') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.roofShade;
        shadeHatch =
          studioDoc.autoSurfaceHatching &&
          (Boolean(theme.roofShadeHatch) ||
            theme.styleId === 'tysk_wettbewerb' ||
            theme.styleId === 'nordisk_tusch');
      } else if (typ === 'tak_parapet') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.roofFlat;
      }

      painter.save();
      painter.setFill(fillHex, 1.0);
      if (strokeW > 0) painter.setStroke(strokeHex, strokeW, 1.0);
      painter.setDash([]);
      painter.setLineJoin('miter');
      for (const poly of polys) {
        tracePolygonRings(painter, poly);
        painter.fill('evenodd');
        if (shadeHatch) {
          const pb = paperPolyBBox(poly);
          drawVectorHatchPattern(
            painter,
            poly,
            pb,
            'diagonal_45',
            theme.roofShadeHatch ?? theme.hatchColorHex,
            Math.max(0.65, theme.hatchIntensity),
            1.2,
            23,
          );
        }
        if (strokeW > 0) {
          tracePolygonRings(painter, poly);
          painter.stroke();
        }
      }
      painter.restore();
    }
  }

  // 3. User studioDoc.areas (all 8 vector hatch patterns inside clip('evenodd'))
  for (const area of studioDoc.areas) {
    drawStudioAreaItem(painter, area, vp, theme);
  }

  // 4. Orienting planomrade border
  if (studioDoc.showPlanBorder) {
    const [borderCol, borderW] = theme.planBorder;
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
  }

  // 5. Auto lines + user studioDoc.lines
  if (studioDoc.showAutoIllustration !== false) {
    for (const feat of linjeFeats) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      const lines = toPaperLines(feat.geometry, vp);
      if (lines.length === 0) continue;

      painter.save();
      if (typ === 'illustration_linje') {
        painter.setStroke('#64748B', 0.32, 0.9);
        painter.setDash([2.6, 1.4]);
      } else if (typ === 'kantsten') {
        painter.setStroke(theme.kantsten[0], theme.kantsten[1], 1.0);
        painter.setDash([]);
      } else if (typ === 'nocklinje') {
        painter.setStroke(theme.nock[0], theme.nock[1], 1.0);
        painter.setDash([]);
      } else if (typ === 'tak_parapet_linje') {
        painter.setStroke(theme.parapet, 0.28, 1.0);
        painter.setDash([]);
      } else {
        painter.setStroke(theme.gangvag[0], Math.max(0.8, 1.8 * mmPerM), 1.0);
        painter.setLineCap('round');
        painter.setDash([]);
        for (const line of lines) {
          tracePolyline(painter, line);
          painter.stroke();
        }
        painter.setStroke(theme.gangvag[1], 0.28, 1.0);
        painter.setLineCap('butt');
        painter.setDash([2.0, 1.4]);
      }
      for (const line of lines) {
        tracePolyline(painter, line);
        painter.stroke();
      }
      painter.restore();
    }
  }

  for (const line of studioDoc.lines) {
    drawStudioLineItem(painter, line, vp, theme, studioDoc.shadow);
  }

  // 6. Auto entrances + user studioDoc.details
  if (studioDoc.showAutoIllustration !== false) {
    for (const feat of punktFeats) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ !== 'entre') continue;
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const uid = propStr(feat.properties.objekt_uuid);
      const pts = toPaperPoints(feat.geometry, vp);
      const azDeg = rotationByUuid[uid] ?? Number(feat.properties.rotation_deg ?? 0);
      if (feat.geometry?.type === 'Point') {
        const [wx, wy] = feat.geometry.coordinates;
        drawStudioDetailItem(
          painter,
          { id: uid || 'auto_entre', kind: 'entre', x: wx, y: wy, rotationDeg: azDeg },
          vp,
          theme,
        );
      } else {
        for (const [px, py] of pts) {
          const rad = (azDeg * Math.PI) / 180;
          const r = Math.max(1.2, 1.8 * mmPerM);
          painter.save();
          painter.translate(px, py);
          painter.rotate(rad);
          painter.setFill(theme.entre[0], 1.0);
          painter.setStroke(theme.entre[1], 0.24, 1.0);
          painter.beginPath();
          painter.moveTo(0, -r * 0.9);
          painter.lineTo(r * 0.72, r * 0.65);
          painter.lineTo(-r * 0.72, r * 0.65);
          painter.closePath();
          painter.fill('nonzero');
          painter.stroke();
          painter.restore();
        }
      }
    }
  }

  for (const detail of studioDoc.details) {
    drawStudioDetailItem(painter, detail, vp, theme);
  }

  // 7. Botanical trees (auto-trees + user studioDoc.trees)
  if (studioDoc.showAutoTrees) {
    let autoTreeIdx = 0;
    for (const feat of punktFeats) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ === 'entre' || typ === 'illustration_text') continue;
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      if (feat.geometry?.type !== 'Point') continue;
      const [wx, wy] = feat.geometry.coordinates;
      const radM = Number(feat.properties.radius_m ?? 2.6);
      const kind: StudioTreeKind = autoTreeIdx % 5 === 0 ? 'prydnadstrad' : 'lovtrad_tysk';
      autoTreeIdx++;
      drawBotanicalTree(
        painter,
        {
          id: propStr(feat.properties.objekt_uuid) || `auto_tree_${autoTreeIdx}`,
          kind,
          x: wx,
          y: wy,
          radiusM: Number.isFinite(radM) && radM > 0.3 ? radM : 2.6,
          seed: autoTreeIdx * 73 + Math.round(wx + wy),
        },
        vp,
        theme,
        studioDoc.shadow,
      );
    }
  }

  for (const tree of studioDoc.trees) {
    drawBotanicalTree(painter, tree, vp, theme, studioDoc.shadow);
  }

  // 8. Auto texts + user studioDoc.texts
  if (studioDoc.showAutoIllustration !== false) {
    for (const feat of punktFeats) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ !== 'illustration_text') continue;
      if (feat.geometry?.type !== 'Point') continue;
      const textVal = propStr(feat.properties.label) || propStr(feat.properties.text);
      if (!textVal) continue;
      const [wx, wy] = feat.geometry.coordinates;
      const sizePtRaw = Number(feat.properties.font_size_pt ?? feat.properties.radius_m ?? 10);
      const rotDeg = Number(feat.properties.rotation_deg ?? 0);
      drawStudioTextItem(
        painter,
        {
          id: propStr(feat.properties.objekt_uuid) || 'auto_text',
          x: wx,
          y: wy,
          text: textVal,
          style: 'etikett',
          fontSizePt: Number.isFinite(sizePtRaw) && sizePtRaw > 0 ? sizePtRaw : 10,
          rotationDeg: Number.isFinite(rotDeg) ? rotDeg : 0,
        },
        vp,
        theme,
      );
    }
  }

  for (const txt of studioDoc.texts) {
    drawStudioTextItem(painter, txt, vp, theme);
  }

  // Subtle coordinate grid crosses when explicitly requested
  if (data.showGrid) {
    const step = gridIntervalM(vp.scale, data.profileId ?? NEUTRAL_PROFILE_ID);
    const [vMinE, vMinN, vMaxE, vMaxN] = visExtent;
    const gx0 = Math.ceil(vMinE / step) * step;
    const gy0 = Math.ceil(vMinN / step) * step;
    const [gridHex, gridAlpha] = rgbaTupleToHexAndAlpha(st.grid_rgba);
    const halfArm = 1.2 * (vp.fs ?? 1.0);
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

  // 9. Optional live-canvas interactive overlay (never in exported PDF/PNG/SVG)
  if (interactiveOverlay) {
    renderInteractiveStudioOverlay(painter, studioDoc, interactiveOverlay, vp);
  }

  painter.restore();
}
