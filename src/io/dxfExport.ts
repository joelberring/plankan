/**
 * Pure TypeScript ASCII DXF (R2000 / AC1015) exporter for Swedish Detaljplan (`Plankarta`).
 *
 * Exports legal plan layers (`DP_PLANOMRADE`, `DP_ANVANDNING`, `DP_EGENSKAP_OMRADE`,
 * `DP_EGENSKAP_LINJE`, `DP_EGENSKAP_PUNKT`, `DP_ADMINISTRATIV`, `DP_TEXT`) plus optional
 * 3D maximum building envelope (`DP_BYGGRATT_3D`) and optional illustrations (`DP_ILLUSTRATION_*`)
 * in SWEREF 99 meters (`$INSUNITS = 6`), compatible with AutoCAD, Focus, Topocad, QGIS, and `src/io/dxf.ts`.
 */

import { getProfile, hexToRgb, resolveFillColor } from '../engine/colors';
import {
  build3dEnvelope,
  polygonArea2D,
  representativePoint2D,
  type Envelope3DResult,
} from '../engine/envelope3d';
import { extractHeightDiamondText } from '../engine/provisions';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  PlanLayersMap,
  PlanMetadata,
} from '../engine/types';

export const DXF_LAYER_PLANOMRADE = 'DP_PLANOMRADE';
export const DXF_LAYER_ANVANDNING = 'DP_ANVANDNING';
export const DXF_LAYER_EGENSKAP_OMRADE = 'DP_EGENSKAP_OMRADE';
export const DXF_LAYER_EGENSKAP_LINJE = 'DP_EGENSKAP_LINJE';
export const DXF_LAYER_EGENSKAP_PUNKT = 'DP_EGENSKAP_PUNKT';
export const DXF_LAYER_ADMINISTRATIV = 'DP_ADMINISTRATIV';
export const DXF_LAYER_TEXT = 'DP_TEXT';
export const DXF_LAYER_BYGGRATT_3D = 'DP_BYGGRATT_3D';
export const DXF_LAYER_ILLUSTRATION_YTA = 'DP_ILLUSTRATION_YTA';
export const DXF_LAYER_ILLUSTRATION_LINJE = 'DP_ILLUSTRATION_LINJE';
export const DXF_LAYER_ILLUSTRATION_PUNKT = 'DP_ILLUSTRATION_PUNKT';

export interface DxfExportOptions {
  readonly profileId?: string;
  readonly envelope?: Envelope3DResult;
  readonly include3dEnvelope?: boolean;
  readonly includeIllustrations?: boolean;
  readonly precisionDecimals?: number;
}

type Pt3 = readonly [number, number, number];

const ACI_PALETTE: ReadonlyArray<readonly [number, number, number, number]> = [
  [1, 255, 0, 0],
  [2, 255, 255, 0],
  [3, 0, 255, 0],
  [4, 0, 255, 255],
  [5, 0, 0, 255],
  [6, 255, 0, 255],
  [8, 128, 128, 128],
  [9, 192, 192, 192],
  [22, 204, 102, 102],
  [30, 255, 127, 0],
  [34, 180, 110, 70],
  [42, 235, 195, 110],
  [52, 245, 225, 125],
  [82, 130, 210, 120],
  [94, 70, 150, 70],
  [142, 135, 190, 235],
  [212, 225, 165, 200],
  [252, 165, 170, 175],
];

function hexToAci(hexColor: string | null | undefined, fallback = 7): number {
  if (!hexColor) return fallback;
  try {
    const [r, g, b] = hexToRgb(hexColor);
    let bestCode = fallback;
    let bestDistSq = Infinity;
    for (const [aci, ar, ag, ab] of ACI_PALETTE) {
      const dr = r - ar;
      const dg = g - ag;
      const db = b - ab;
      const dSq = dr * dr + dg * dg + db * db;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestCode = aci;
      }
    }
    return bestCode;
  } catch {
    return fallback;
  }
}

function sanitizeDxfText(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

function formatNum(val: number, decimals: number): string {
  if (!Number.isFinite(val)) return '0';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  if (Number.isInteger(normalized)) {
    return String(normalized);
  }
  return normalized.toFixed(decimals).replace(/\.?0+$/, '');
}

class DxfWriter {
  private readonly lines: string[] = [];
  private nextHandle = 1;
  private minX = Infinity;
  private minY = Infinity;
  private minZ = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;
  private maxZ = -Infinity;

  constructor(private readonly decimals: number) {}

  public allocHandle(): string {
    const hex = this.nextHandle.toString(16).toUpperCase();
    this.nextHandle += 1;
    return hex;
  }

  public peekNextHandle(): string {
    return this.nextHandle.toString(16).toUpperCase();
  }

  public pair(code: number, value: string | number): void {
    this.lines.push(String(code));
    if (typeof value === 'number') {
      this.lines.push(Number.isInteger(value) ? String(value) : formatNum(value, this.decimals));
    } else {
      this.lines.push(sanitizeDxfText(value));
    }
  }

  public num(code: number, value: number): void {
    this.lines.push(String(code));
    this.lines.push(formatNum(value, this.decimals));
  }

  public trackPoint(x: number, y: number, z = 0): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
    if (Number.isFinite(z)) {
      if (z < this.minZ) this.minZ = z;
      if (z > this.maxZ) this.maxZ = z;
    }
  }

  public getBounds(): {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  } {
    if (!Number.isFinite(this.minX)) {
      return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
    }
    return {
      minX: this.minX,
      minY: this.minY,
      minZ: Number.isFinite(this.minZ) ? this.minZ : 0,
      maxX: this.maxX,
      maxY: this.maxY,
      maxZ: Number.isFinite(this.maxZ) ? this.maxZ : 0,
    };
  }

  public toLines(): string[] {
    return this.lines;
  }
}

function openRingCoords(ring: readonly (readonly number[])[]): Coord2D[] {
  const pts: Coord2D[] = [];
  for (const c of ring) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const prev = pts[pts.length - 1];
    if (!prev || Math.abs(prev[0] - c[0]) > 1e-9 || Math.abs(prev[1] - c[1]) > 1e-9) {
      pts.push([c[0], c[1]]);
    }
  }
  if (pts.length > 1) {
    const f = pts[0];
    const l = pts[pts.length - 1];
    if (Math.abs(f[0] - l[0]) <= 1e-9 && Math.abs(f[1] - l[1]) <= 1e-9) {
      pts.pop();
    }
  }
  return pts;
}

function openRingCoords3D(ring: readonly (readonly number[])[], overrideZ?: number): Pt3[] {
  const pts: Pt3[] = [];
  for (const c of ring) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const z =
      overrideZ !== undefined
        ? overrideZ
        : c.length >= 3 && Number.isFinite(c[2])
          ? c[2]
          : 0;
    const prev = pts[pts.length - 1];
    if (
      !prev ||
      Math.abs(prev[0] - c[0]) > 1e-9 ||
      Math.abs(prev[1] - c[1]) > 1e-9 ||
      Math.abs(prev[2] - z) > 1e-9
    ) {
      pts.push([c[0], c[1], z]);
    }
  }
  if (pts.length > 1) {
    const f = pts[0];
    const l = pts[pts.length - 1];
    if (
      Math.abs(f[0] - l[0]) <= 1e-9 &&
      Math.abs(f[1] - l[1]) <= 1e-9 &&
      Math.abs(f[2] - l[2]) <= 1e-9
    ) {
      pts.pop();
    }
  }
  return pts;
}

function emitLwPolyline(
  w: DxfWriter,
  layerName: string,
  points: readonly Coord2D[],
  closed: boolean,
  aciColor?: number,
): void {
  if (points.length < 2) return;
  w.pair(0, 'LWPOLYLINE');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbPolyline');
  w.pair(90, points.length);
  w.pair(70, closed ? 1 : 0);
  for (const [x, y] of points) {
    w.trackPoint(x, y, 0);
    w.num(10, x);
    w.num(20, y);
  }
}

function emitPoint(
  w: DxfWriter,
  layerName: string,
  x: number,
  y: number,
  z = 0,
  aciColor?: number,
): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  w.trackPoint(x, y, z);
  w.pair(0, 'POINT');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbPoint');
  w.num(10, x);
  w.num(20, y);
  w.num(30, z);
}

function emitText(
  w: DxfWriter,
  layerName: string,
  text: string,
  x: number,
  y: number,
  heightM: number,
  rotationDeg = 0,
  aciColor?: number,
): void {
  const clean = sanitizeDxfText(text);
  if (!clean || !Number.isFinite(x) || !Number.isFinite(y)) return;
  w.trackPoint(x, y, 0);
  w.pair(0, 'TEXT');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbText');
  w.num(10, x);
  w.num(20, y);
  w.num(30, 0);
  w.num(40, heightM);
  w.pair(1, clean);
  w.num(50, rotationDeg);
  w.pair(72, 1);
  w.num(11, x);
  w.num(21, y);
  w.num(31, 0);
  w.pair(100, 'AcDbText');
  w.pair(73, 2);
}

function emit3dFace(
  w: DxfWriter,
  layerName: string,
  p0: Pt3,
  p1: Pt3,
  p2: Pt3,
  p3: Pt3,
  aciColor?: number,
): void {
  w.trackPoint(p0[0], p0[1], p0[2]);
  w.trackPoint(p1[0], p1[1], p1[2]);
  w.trackPoint(p2[0], p2[1], p2[2]);
  w.trackPoint(p3[0], p3[1], p3[2]);

  w.pair(0, '3DFACE');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDbFace');
  w.num(10, p0[0]);
  w.num(20, p0[1]);
  w.num(30, p0[2]);
  w.num(11, p1[0]);
  w.num(21, p1[1]);
  w.num(31, p1[2]);
  w.num(12, p2[0]);
  w.num(22, p2[1]);
  w.num(32, p2[2]);
  w.num(13, p3[0]);
  w.num(23, p3[1]);
  w.num(33, p3[2]);
  w.pair(70, 0);
}

function emit3dPolyline(
  w: DxfWriter,
  layerName: string,
  points: readonly Pt3[],
  closed = true,
  aciColor?: number,
): void {
  if (points.length < 2) return;
  const polyZ = points[0][2];
  w.pair(0, 'POLYLINE');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
  if (aciColor !== undefined) {
    w.pair(62, aciColor);
  }
  w.pair(100, 'AcDb3dPolyline');
  w.pair(66, 1);
  w.num(10, 0);
  w.num(20, 0);
  w.num(30, polyZ);
  w.pair(70, closed ? 9 : 8);

  for (const [x, y, z] of points) {
    w.trackPoint(x, y, z);
    w.pair(0, 'VERTEX');
    w.pair(5, w.allocHandle());
    w.pair(100, 'AcDbEntity');
    w.pair(8, layerName);
    w.pair(100, 'AcDbVertex');
    w.pair(100, 'AcDb3dPolylineVertex');
    w.num(10, x);
    w.num(20, y);
    w.num(30, z);
    w.pair(70, 32);
  }

  w.pair(0, 'SEQEND');
  w.pair(5, w.allocHandle());
  w.pair(100, 'AcDbEntity');
  w.pair(8, layerName);
}

function extractPolygonRingsList(geom: EngineGeometry | null): Array<readonly (readonly (readonly number[])[])[]> {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    return [...geom.coordinates];
  }
  if (geom.type === 'GeometryCollection') {
    const out: Array<readonly (readonly (readonly number[])[])[]> = [];
    for (const sub of geom.geometries) {
      out.push(...extractPolygonRingsList(sub));
    }
    return out;
  }
  return [];
}

function extractLineCoordsList(geom: EngineGeometry | null): Array<readonly (readonly number[])[]> {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return [...geom.coordinates];
  if (geom.type === 'GeometryCollection') {
    const out: Array<readonly (readonly number[])[]> = [];
    for (const sub of geom.geometries) {
      out.push(...extractLineCoordsList(sub));
    }
    return out;
  }
  return [];
}

function extractPointCoordsList(geom: EngineGeometry | null): Array<readonly number[]> {
  if (!geom) return [];
  if (geom.type === 'Point') return [geom.coordinates];
  if (geom.type === 'MultiPoint') return [...geom.coordinates];
  if (geom.type === 'GeometryCollection') {
    const out: Array<readonly number[]> = [];
    for (const sub of geom.geometries) {
      out.push(...extractPointCoordsList(sub));
    }
    return out;
  }
  return [];
}

function polygonLabelCoord(geom: EngineGeometry | null): Coord2D | null {
  const polys = extractPolygonRingsList(geom);
  if (polys.length === 0) return null;
  let bestPoly: Array<Array<[number, number]>> | null = null;
  let bestArea = -1;
  for (const poly of polys) {
    const normRings: Array<Array<[number, number]>> = [];
    for (const ring of poly) {
      const open = openRingCoords(ring);
      if (open.length >= 3) {
        const closed: Array<[number, number]> = open.map(([x, y]) => [x, y]);
        closed.push([open[0][0], open[0][1]]);
        normRings.push(closed);
      }
    }
    if (normRings.length === 0) continue;
    const area = polygonArea2D(normRings);
    if (area > bestArea) {
      bestArea = area;
      bestPoly = normRings;
    }
  }
  if (!bestPoly) return null;
  return representativePoint2D(bestPoly);
}

function lineMidpointCoord(geom: EngineGeometry | null): Coord2D | null {
  const lines = extractLineCoordsList(geom);
  if (lines.length === 0) return null;
  const line = lines[0];
  if (line.length === 0) return null;
  if (line.length === 1) return [line[0][0], line[0][1]];
  let totalLen = 0;
  for (let i = 0; i < line.length - 1; i += 1) {
    totalLen += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  }
  if (totalLen <= 0) return [line[0][0], line[0][1]];
  const half = totalLen * 0.5;
  let acc = 0;
  for (let i = 0; i < line.length - 1; i += 1) {
    const ax = line[i][0];
    const ay = line[i][1];
    const bx = line[i + 1][0];
    const by = line[i + 1][1];
    const seg = Math.hypot(bx - ax, by - ay);
    if (acc + seg >= half && seg > 0) {
      const t = (half - acc) / seg;
      return [ax + (bx - ax) * t, ay + (by - ay) * t];
    }
    acc += seg;
  }
  const mid = line[Math.floor(line.length / 2)];
  return [mid[0], mid[1]];
}

function signedArea2D(pts: readonly Pt3[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function pointInTri2D(px: number, py: number, a: Pt3, b: Pt3, c: Pt3): boolean {
  const cross = (u: Pt3, v: Pt3, x: number, y: number): number =>
    (v[0] - u[0]) * (y - u[1]) - (v[1] - u[1]) * (x - u[0]);
  const c1 = cross(a, b, px, py);
  const c2 = cross(b, c, px, py);
  const c3 = cross(c, a, px, py);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

function triangulateRing3D(ringOpen: readonly Pt3[]): Array<readonly [Pt3, Pt3, Pt3]> {
  const n = ringOpen.length;
  if (n < 3) return [];
  if (n === 3) return [[ringOpen[0], ringOpen[1], ringOpen[2]]];

  const ccw = signedArea2D(ringOpen) >= 0;
  const ordered = ccw ? [...ringOpen] : [...ringOpen].reverse();
  const indices = ordered.map((_, idx) => idx);
  const tris: Array<readonly [Pt3, Pt3, Pt3]> = [];

  let guard = 0;
  while (indices.length > 3 && guard < n * n + 8) {
    guard += 1;
    let earFound = false;
    for (let i = 0; i < indices.length; i += 1) {
      const iPrev = indices[(i - 1 + indices.length) % indices.length];
      const iCurr = indices[i];
      const iNext = indices[(i + 1) % indices.length];
      const a = ordered[iPrev];
      const b = ordered[iCurr];
      const c = ordered[iNext];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-10) continue;

      let containsAny = false;
      for (let j = 0; j < indices.length; j += 1) {
        const idx = indices[j];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        const p = ordered[idx];
        if (pointInTri2D(p[0], p[1], a, b, c)) {
          containsAny = true;
          break;
        }
      }
      if (containsAny) continue;

      tris.push([a, b, c]);
      indices.splice(i, 1);
      earFound = true;
      break;
    }
    if (!earFound) break;
  }

  if (indices.length === 3) {
    tris.push([ordered[indices[0]], ordered[indices[1]], ordered[indices[2]]]);
  }
  return tris;
}

function emitPolygonFeature(
  w: DxfWriter,
  layerName: string,
  geom: EngineGeometry | null,
  aciColor?: number,
): void {
  const polys = extractPolygonRingsList(geom);
  for (const poly of polys) {
    for (const ring of poly) {
      const open = openRingCoords(ring);
      if (open.length >= 3) {
        emitLwPolyline(w, layerName, open, true, aciColor);
      }
    }
  }
}

function emitLineFeature(
  w: DxfWriter,
  layerName: string,
  geom: EngineGeometry | null,
  aciColor?: number,
): void {
  const lines = extractLineCoordsList(geom);
  for (const line of lines) {
    const pts: Coord2D[] = [];
    for (const c of line) {
      if (c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
        pts.push([c[0], c[1]]);
      }
    }
    if (pts.length < 2) continue;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const isClosed =
      pts.length >= 4 && Math.abs(first[0] - last[0]) <= 1e-9 && Math.abs(first[1] - last[1]) <= 1e-9;
    const outPts = isClosed ? pts.slice(0, -1) : pts;
    emitLwPolyline(w, layerName, outPts, isClosed, aciColor);
  }
}

function emitEnvelopeFeature3D(w: DxfWriter, feat: EngineFeature): void {
  const props: FeatureProperties = feat.properties ?? {};
  const partType = String(props.part_type ?? '').trim().toLowerCase();
  const baseZ = Number(props.base_z_m ?? 0);
  const topZ = Number(props.top_z_m ?? baseZ);
  const renderColor = typeof props.render_color_hex === 'string' ? props.render_color_hex : null;
  const aciColor = hexToAci(renderColor, 30);

  const polys = extractPolygonRingsList(feat.geometry);
  if (polys.length === 0) return;

  const isExtrudedPrism =
    (partType === 'facade' || partType === 'korsmark_accessory' || partType === 'under_mark') &&
    Number.isFinite(baseZ) &&
    Number.isFinite(topZ) &&
    topZ > baseZ + 1e-4;

  if (isExtrudedPrism) {
    for (const poly of polys) {
      for (const ring of poly) {
        const baseRing = openRingCoords3D(ring, baseZ);
        const topRing = openRingCoords3D(ring, topZ);
        if (baseRing.length < 3) continue;

        emit3dPolyline(w, DXF_LAYER_BYGGRATT_3D, baseRing, true, aciColor);
        emit3dPolyline(w, DXF_LAYER_BYGGRATT_3D, topRing, true, aciColor);

        for (let i = 0; i < baseRing.length; i += 1) {
          const j = (i + 1) % baseRing.length;
          emit3dFace(
            w,
            DXF_LAYER_BYGGRATT_3D,
            baseRing[i],
            baseRing[j],
            topRing[j],
            topRing[i],
            aciColor,
          );
        }
      }

      if (partType === 'korsmark_accessory' || partType === 'under_mark') {
        const outerTop = openRingCoords3D(poly[0] ?? [], topZ);
        if (outerTop.length === 4) {
          emit3dFace(
            w,
            DXF_LAYER_BYGGRATT_3D,
            outerTop[0],
            outerTop[1],
            outerTop[2],
            outerTop[3],
            aciColor,
          );
        } else {
          for (const [a, b, c] of triangulateRing3D(outerTop)) {
            emit3dFace(w, DXF_LAYER_BYGGRATT_3D, a, b, c, c, aciColor);
          }
        }
      }
    }
    return;
  }

  // Roof / gable / explicit 3D surface faces
  for (const poly of polys) {
    for (const ring of poly) {
      const pts3 = openRingCoords3D(ring);
      if (pts3.length < 3) continue;
      emit3dPolyline(w, DXF_LAYER_BYGGRATT_3D, pts3, true, aciColor);

      if (pts3.length === 3) {
        emit3dFace(w, DXF_LAYER_BYGGRATT_3D, pts3[0], pts3[1], pts3[2], pts3[2], aciColor);
      } else if (pts3.length === 4) {
        emit3dFace(w, DXF_LAYER_BYGGRATT_3D, pts3[0], pts3[1], pts3[2], pts3[3], aciColor);
      } else {
        for (const [a, b, c] of triangulateRing3D(pts3)) {
          emit3dFace(w, DXF_LAYER_BYGGRATT_3D, a, b, c, c, aciColor);
        }
      }
    }
  }
}

interface LayerDef {
  readonly name: string;
  readonly aciColor: number;
  readonly linetype: string;
}

function buildTablesSection(
  w: DxfWriter,
  layerDefs: readonly LayerDef[],
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
): string[] {
  const t = new DxfWriter(6);
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const viewH = Math.max(10, bounds.maxY - bounds.minY);
  const viewW = Math.max(10, bounds.maxX - bounds.minX);

  t.pair(0, 'SECTION');
  t.pair(2, 'TABLES');

  // VPORT
  t.pair(0, 'TABLE');
  t.pair(2, 'VPORT');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'VPORT');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbViewportTableRecord');
  t.pair(2, '*ACTIVE');
  t.pair(70, 0);
  t.num(10, 0);
  t.num(20, 0);
  t.num(11, 1);
  t.num(21, 1);
  t.num(12, cx);
  t.num(22, cy);
  t.num(40, viewH);
  t.num(41, viewW / viewH);
  t.pair(0, 'ENDTAB');

  // LTYPE
  const ltypes: ReadonlyArray<readonly [string, string, readonly number[]]> = [
    ['CONTINUOUS', 'Solid line', []],
    ['DASHED', 'Dashed __ __ __ __', [2.0, -1.0]],
    ['DASHDOT', 'Dash dot __ . __ . __', [3.0, -1.0, 0.2, -1.0]],
  ];
  t.pair(0, 'TABLE');
  t.pair(2, 'LTYPE');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, ltypes.length);
  for (const [ltName, desc, pattern] of ltypes) {
    t.pair(0, 'LTYPE');
    t.pair(5, w.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbLinetypeTableRecord');
    t.pair(2, ltName);
    t.pair(70, 0);
    t.pair(3, desc);
    t.pair(72, 65);
    t.pair(73, pattern.length);
    const totalLen = pattern.reduce((s, v) => s + Math.abs(v), 0);
    t.num(40, totalLen);
    for (const seg of pattern) {
      t.pair(49, seg);
      t.pair(74, 0);
    }
  }
  t.pair(0, 'ENDTAB');

  // LAYER
  t.pair(0, 'TABLE');
  t.pair(2, 'LAYER');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, layerDefs.length);
  for (const lyr of layerDefs) {
    t.pair(0, 'LAYER');
    t.pair(5, w.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbLayerTableRecord');
    t.pair(2, lyr.name);
    t.pair(70, 0);
    t.pair(62, lyr.aciColor);
    t.pair(6, lyr.linetype);
  }
  t.pair(0, 'ENDTAB');

  // STYLE
  t.pair(0, 'TABLE');
  t.pair(2, 'STYLE');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'STYLE');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbTextStyleTableRecord');
  t.pair(2, 'STANDARD');
  t.pair(70, 0);
  t.num(40, 0);
  t.num(41, 1);
  t.num(50, 0);
  t.pair(71, 0);
  t.num(42, 2.5);
  t.pair(3, 'txt');
  t.pair(4, '');
  t.pair(0, 'ENDTAB');

  // APPID
  t.pair(0, 'TABLE');
  t.pair(2, 'APPID');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 1);
  t.pair(0, 'APPID');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTableRecord');
  t.pair(100, 'AcDbRegAppTableRecord');
  t.pair(2, 'ACAD');
  t.pair(70, 0);
  t.pair(0, 'ENDTAB');

  // BLOCK_RECORD
  t.pair(0, 'TABLE');
  t.pair(2, 'BLOCK_RECORD');
  t.pair(5, w.allocHandle());
  t.pair(100, 'AcDbSymbolTable');
  t.pair(70, 2);
  for (const brName of ['*Model_Space', '*Paper_Space']) {
    t.pair(0, 'BLOCK_RECORD');
    t.pair(5, w.allocHandle());
    t.pair(100, 'AcDbSymbolTableRecord');
    t.pair(100, 'AcDbBlockTableRecord');
    t.pair(2, brName);
  }
  t.pair(0, 'ENDTAB');

  t.pair(0, 'ENDSEC');
  return t.toLines();
}

function buildBlocksSection(w: DxfWriter): string[] {
  const b = new DxfWriter(6);
  b.pair(0, 'SECTION');
  b.pair(2, 'BLOCKS');
  for (const blkName of ['*Model_Space', '*Paper_Space']) {
    b.pair(0, 'BLOCK');
    b.pair(5, w.allocHandle());
    b.pair(100, 'AcDbEntity');
    b.pair(8, '0');
    b.pair(100, 'AcDbBlockBegin');
    b.pair(2, blkName);
    b.pair(70, 0);
    b.num(10, 0);
    b.num(20, 0);
    b.num(30, 0);
    b.pair(3, blkName);
    b.pair(1, '');
    b.pair(0, 'ENDBLK');
    b.pair(5, w.allocHandle());
    b.pair(100, 'AcDbEntity');
    b.pair(8, '0');
    b.pair(100, 'AcDbBlockEnd');
  }
  b.pair(0, 'ENDSEC');
  return b.toLines();
}

function buildHeaderSection(
  bounds: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number },
  handSeed: string,
  decimals: number,
  commentLines: readonly string[],
): string[] {
  const h = new DxfWriter(decimals);
  for (const c of commentLines) {
    h.pair(999, c);
  }
  h.pair(0, 'SECTION');
  h.pair(2, 'HEADER');

  h.pair(9, '$ACADVER');
  h.pair(1, 'AC1015');

  h.pair(9, '$DWGCODEPAGE');
  h.pair(3, 'ANSI_1252');

  h.pair(9, '$INSUNITS');
  h.pair(70, 6);

  h.pair(9, '$MEASUREMENT');
  h.pair(70, 1);

  h.pair(9, '$HANDSEED');
  h.pair(5, handSeed);

  h.pair(9, '$EXTMIN');
  h.num(10, bounds.minX);
  h.num(20, bounds.minY);
  h.num(30, bounds.minZ);

  h.pair(9, '$EXTMAX');
  h.num(10, bounds.maxX);
  h.num(20, bounds.maxY);
  h.num(30, bounds.maxZ);

  h.pair(9, '$LIMMIN');
  h.num(10, bounds.minX);
  h.num(20, bounds.minY);

  h.pair(9, '$LIMMAX');
  h.num(10, bounds.maxX);
  h.num(20, bounds.maxY);

  h.pair(0, 'ENDSEC');
  return h.toLines();
}

/**
 * Exports a Detaljplan project (`layers` and `meta`) as a clean layered ASCII DXF (`AC1015`),
 * in SWEREF 99 meters (`$INSUNITS = 6`), round-trip parseable by `parseDxfToGrundkarta`.
 */
export function exportPlanToDxfString(
  layers: Partial<PlanLayersMap>,
  meta: PlanMetadata | null | undefined,
  opts: DxfExportOptions = {},
): string {
  const decimals = Math.max(1, Math.min(8, Math.trunc(opts.precisionDecimals ?? 4)));
  const profileId = opts.profileId ?? 'boverket_standard';
  // Validate profileId early if provided
  getProfile(profileId);

  const include3d = opts.include3dEnvelope !== false;
  const includeIllust = opts.includeIllustrations === true;

  const entityWriter = new DxfWriter(decimals);

  // Reserve low handles cleanly by writing entities first into entityWriter
  entityWriter.pair(0, 'SECTION');
  entityWriter.pair(2, 'ENTITIES');

  // 1. DP_PLANOMRADE
  for (const feat of layers.planomrade ?? []) {
    emitPolygonFeature(entityWriter, DXF_LAYER_PLANOMRADE, feat.geometry, 7);
  }

  // 2. DP_ANVANDNING + DP_TEXT
  for (const feat of layers.anvandningsomrade ?? []) {
    const p = feat.properties ?? {};
    const primBet = String(p.primar_beteckning ?? '').trim();
    const kombBet = String(p.kombinerad_beteckning ?? primBet).trim();
    const fargNamn = typeof p.farg_namn === 'string' ? p.farg_namn : null;
    const fillSpec = resolveFillColor(fargNamn, primBet || kombBet, profileId);
    const aci = hexToAci(fillSpec.hexFill, 2);

    emitPolygonFeature(entityWriter, DXF_LAYER_ANVANDNING, feat.geometry, aci);

    if (kombBet) {
      const pt = polygonLabelCoord(feat.geometry);
      if (pt) {
        emitText(entityWriter, DXF_LAYER_TEXT, kombBet, pt[0], pt[1], 3.0, 0, 7);
      }
    }
  }

  // 3. DP_EGENSKAP_OMRADE + DP_TEXT
  for (const feat of layers.egenskapsomrade ?? []) {
    const p = feat.properties ?? {};
    emitPolygonFeature(entityWriter, DXF_LAYER_EGENSKAP_OMRADE, feat.geometry, 3);
    const bet = String(p.beteckning ?? '').trim();
    if (bet) {
      const pt = polygonLabelCoord(feat.geometry);
      if (pt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, pt[0], pt[1], 2.0, 0, 3);
      }
    }
  }

  // 4. DP_EGENSKAP_LINJE + DP_TEXT
  for (const feat of layers.egenskapslinje ?? []) {
    const p = feat.properties ?? {};
    emitLineFeature(entityWriter, DXF_LAYER_EGENSKAP_LINJE, feat.geometry, 4);
    const bet = String(p.beteckning ?? '').trim();
    if (bet) {
      const pt = lineMidpointCoord(feat.geometry);
      if (pt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, pt[0], pt[1], 2.0, 0, 4);
      }
    }
  }

  // 5. DP_EGENSKAP_PUNKT + DP_TEXT
  for (const feat of layers.egenskapspunkt ?? []) {
    const p = feat.properties ?? {};
    const pts = extractPointCoordsList(feat.geometry);
    const bet = String(p.beteckning ?? '').trim();
    const labelText =
      bet ||
      (p.varde_numeriskt !== null && p.varde_numeriskt !== undefined
        ? extractHeightDiamondText({
            formulering: p.formulering,
            varde_numeriskt: p.varde_numeriskt,
          })
        : '');
    for (const c of pts) {
      const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0;
      emitPoint(entityWriter, DXF_LAYER_EGENSKAP_PUNKT, c[0], c[1], z, 1);
      if (labelText) {
        emitText(entityWriter, DXF_LAYER_TEXT, labelText, c[0], c[1], 2.0, 0, 1);
      }
    }
  }

  // 6. DP_ADMINISTRATIV + DP_TEXT
  for (const feat of layers.administrativ_bestammelse ?? []) {
    if (!feat.geometry) continue;
    const p = feat.properties ?? {};
    const bet = String(p.beteckning ?? '').trim();

    emitPolygonFeature(entityWriter, DXF_LAYER_ADMINISTRATIV, feat.geometry, 5);
    emitLineFeature(entityWriter, DXF_LAYER_ADMINISTRATIV, feat.geometry, 5);
    const admPts = extractPointCoordsList(feat.geometry);
    for (const c of admPts) {
      const z = c.length >= 3 && Number.isFinite(c[2]) ? c[2] : 0;
      emitPoint(entityWriter, DXF_LAYER_ADMINISTRATIV, c[0], c[1], z, 5);
    }

    if (bet) {
      const polyPt = polygonLabelCoord(feat.geometry);
      const linePt = polyPt ? null : lineMidpointCoord(feat.geometry);
      if (polyPt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, polyPt[0], polyPt[1], 2.0, 0, 5);
      } else if (linePt) {
        emitText(entityWriter, DXF_LAYER_TEXT, bet, linePt[0], linePt[1], 2.0, 0, 5);
      } else {
        for (const c of admPts) {
          emitText(entityWriter, DXF_LAYER_TEXT, bet, c[0], c[1], 2.0, 0, 5);
        }
      }
    }
  }

  // 7. DP_BYGGRATT_3D
  let envelopeFeats: readonly EngineFeature[] = [];
  if (include3d) {
    if (opts.envelope) {
      envelopeFeats = opts.envelope.features;
    } else if ((layers.byggratt_3d?.length ?? 0) > 0) {
      envelopeFeats = layers.byggratt_3d ?? [];
    } else if ((layers.anvandningsomrade?.length ?? 0) > 0) {
      envelopeFeats = build3dEnvelope({
        planomrade: layers.planomrade ?? [],
        anvandningsomrade: layers.anvandningsomrade ?? [],
        egenskapsomrade: layers.egenskapsomrade ?? [],
        egenskapspunkt: layers.egenskapspunkt ?? [],
      }).features;
    }
    for (const envFeat of envelopeFeats) {
      emitEnvelopeFeature3D(entityWriter, envFeat);
    }
  }

  // 8. Optional DP_ILLUSTRATION_*
  if (includeIllust) {
    for (const feat of layers.illustration_yta ?? []) {
      emitPolygonFeature(entityWriter, DXF_LAYER_ILLUSTRATION_YTA, feat.geometry, 8);
      const lbl = String(feat.properties?.label ?? '').trim();
      if (lbl) {
        const pt = polygonLabelCoord(feat.geometry);
        if (pt) emitText(entityWriter, DXF_LAYER_TEXT, lbl, pt[0], pt[1], 1.8, 0, 8);
      }
    }
    for (const feat of layers.illustration_linje ?? []) {
      emitLineFeature(entityWriter, DXF_LAYER_ILLUSTRATION_LINJE, feat.geometry, 8);
    }
    for (const feat of layers.illustration_punkt ?? []) {
      for (const c of extractPointCoordsList(feat.geometry)) {
        emitPoint(entityWriter, DXF_LAYER_ILLUSTRATION_PUNKT, c[0], c[1], 0, 8);
      }
    }
  }

  entityWriter.pair(0, 'ENDSEC');

  const layerDefs: LayerDef[] = [
    { name: '0', aciColor: 7, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_PLANOMRADE, aciColor: 7, linetype: 'DASHDOT' },
    { name: DXF_LAYER_ANVANDNING, aciColor: 2, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_EGENSKAP_OMRADE, aciColor: 3, linetype: 'DASHED' },
    { name: DXF_LAYER_EGENSKAP_LINJE, aciColor: 4, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_EGENSKAP_PUNKT, aciColor: 1, linetype: 'CONTINUOUS' },
    { name: DXF_LAYER_ADMINISTRATIV, aciColor: 5, linetype: 'DASHDOT' },
    { name: DXF_LAYER_TEXT, aciColor: 7, linetype: 'CONTINUOUS' },
  ];
  if (include3d) {
    layerDefs.push({ name: DXF_LAYER_BYGGRATT_3D, aciColor: 30, linetype: 'CONTINUOUS' });
  }
  if (includeIllust) {
    layerDefs.push(
      { name: DXF_LAYER_ILLUSTRATION_YTA, aciColor: 8, linetype: 'CONTINUOUS' },
      { name: DXF_LAYER_ILLUSTRATION_LINJE, aciColor: 8, linetype: 'CONTINUOUS' },
      { name: DXF_LAYER_ILLUSTRATION_PUNKT, aciColor: 8, linetype: 'CONTINUOUS' },
    );
  }

  const bounds = entityWriter.getBounds();
  // Allocate table & block handles on entityWriter so every handle in the file is strictly unique
  const tablesLines = buildTablesSection(entityWriter, layerDefs, bounds);
  const blocksLines = buildBlocksSection(entityWriter);
  const handSeed = entityWriter.peekNextHandle();

  const comments: string[] = [
    `Detaljplan DXF-export: ${meta?.plannamn ?? 'Detaljplan'} (${meta?.crs_plan ?? 'EPSG:3011'})`,
    'Källa: Boverket, Planbestämmelsekatalogen',
  ];
  const headerLines = buildHeaderSection(bounds, handSeed, decimals, comments);

  const allLines = [
    ...headerLines,
    ...tablesLines,
    ...blocksLines,
    ...entityWriter.toLines(),
    '0',
    'EOF',
  ];

  return `${allLines.join('\n')}\n`;
}
