/**
 * 3D Maximum Building Envelope ("Maximal byggrätt") derivation in pure TypeScript.
 *
 * Exact port of `plankarta_core/building_envelope_3d.py` using `polygon-clipping`,
 * `clipper2-js`, and `robust-predicates` in float64 meters (no DOM, no `any`).
 */

import { Clipper, FillRule, Path64, Paths64, Point64 } from 'clipper2-js';
import polygonClipping, {
  type MultiPolygon as PcMultiPolygon,
  type Pair as PcPair,
  type Polygon as PcPolygon,
  type Ring as PcRing,
} from 'polygon-clipping';
import { orient2d } from 'robust-predicates';
import { parseDecimal } from './catalog';
import type {
  Coord2D,
  Coord3D,
  EngineFeature,
  EngineGeometry,
  EngineMultiPolygonZ,
  FeatureProperties,
  MultiPolygon3D,
  PlanLayersMap,
  Polygon3D,
  Ring3D,
} from './types';

export const BUILDABLE_KVARTERSMARK_CODES: ReadonlySet<string> = new Set([
  'B',
  'C',
  'H',
  'K',
  'D',
  'S',
  'U',
  'E',
  'J',
  'F',
  'G',
  'P',
  'T',
  'V',
  'L',
  'N',
  'O',
  'R',
  'Z',
]);

export const DEFAULT_FLOOR_HEIGHT_M = 3.2;
export const DEFAULT_FALLBACK_HEIGHT_M = 9.0;
export const DEFAULT_KORSMARK_HEIGHT_M = 3.5;
export const DEFAULT_UNDER_MARK_DEPTH_M = 4.0;

const NUMBER_RE = /(\d+(?:[.,]\d+)?)/;
const ANGLE_RE = /(?:takvinkel|lutning)[^\d]{0,20}(\d+(?:[.,]\d+)?)\s*(?:grader|°)?/i;
const SETBACK_RE = /minst\s+(\d+(?:[.,]\d+)?)\s*(?:m|meter)\s+från\s+(?:fastighets)?gräns/i;
const ROOF_CLAUSE_RE =
  /\b(?:[a-zåäö]*tak\b|takvinkel|taklutning|sadeltak|pulpettak|valmat|valmtak|sedum|takpapp|taktegel|skiffer|zink|koppar|bandtäckt|plåt)\b/i;
const FACADE_CLAUSE_RE =
  /\b(?:fasad[a-zåäö]*|puts[a-zåäö]*|träpanel|naturträ|träfasad|slamfärg|faluröd[a-zåäö]*|betong|glasfasad|glas|sockel|tegel|rödtegel|gultegel|tegelsten)\b/i;

export type RoofType = 'sadeltak' | 'pulpettak' | 'platt' | 'valmat';
export type PartType3D = 'facade' | 'roof' | 'gable' | 'korsmark_accessory' | 'under_mark';

export interface FProvisionStyle {
  readonly roofType: RoofType;
  readonly roofPitchDeg: number;
  readonly roofColorHex: string;
  readonly roofMaterial: string;
  readonly facadeColorHex: string;
  readonly facadeMaterial: string;
  readonly rawTexts: readonly string[];
}

export interface Envelope3DProperties extends FeatureProperties {
  objekt_uuid: string;
  source_anvandning_uuid: string;
  primar_beteckning: string;
  part_type: PartType3D;
  base_z_m: number;
  top_z_m: number;
  extrusion_m: number;
  ground_z_rh2000: number;
  max_height_m: number;
  height_basis: string;
  max_bya_m2: number;
  footprint_area_m2: number;
  roof_type: RoofType;
  roof_pitch_deg: number;
  facade_color_hex: string;
  facade_material: string;
  roof_color_hex: string;
  roof_material: string;
  render_color_hex: string;
  opacity: number;
  f_provisions_summary: string;
}

export type Envelope3DFeature = EngineFeature<Envelope3DProperties>;

export type EnvelopeInputLayers = Pick<
  PlanLayersMap,
  'anvandningsomrade' | 'egenskapsomrade' | 'planomrade'
> & {
  readonly egenskapspunkt?: readonly EngineFeature[];
  readonly grundkarta_linje?: readonly EngineFeature[];
  readonly grundkarta_punkt?: readonly EngineFeature[];
  readonly grundkarta_hojd?: readonly EngineFeature[];
};

export interface Build3dEnvelopeOptions {
  readonly defaultFloorHeightM?: number;
  readonly includeGables?: boolean;
  readonly includeUnderMark?: boolean;
  readonly defaultGroundZ?: number;
  readonly idFactory?: () => string;
}

export interface Envelope3DResult {
  readonly features: Envelope3DFeature[];
  readonly featureCount: number;
  readonly totalFootprintM2: number;
  readonly totalVolumeM3: number;
}

export interface MrrFrame {
  readonly cx: number;
  readonly cy: number;
  readonly uDir: Coord2D;
  readonly vDir: Coord2D;
  readonly halfL: number;
  readonly halfW: number;
}

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function roundDecimals(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function safeParseNum(token: string): number | null {
  try {
    const parsed = parseDecimal(token);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 2D / 3D geometry helpers (pure float64 TS)
// ---------------------------------------------------------------------------

function ensureClosed2D(coords: readonly (readonly number[])[]): PcRing {
  const out: PcPair[] = [];
  for (const c of coords) {
    if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev[0] - c[0]) > 1e-12 || Math.abs(prev[1] - c[1]) > 1e-12) {
      out.push([c[0], c[1]]);
    }
  }
  if (out.length < 3) return [];
  const first = out[0];
  const last = out[out.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-12 || Math.abs(first[1] - last[1]) > 1e-12) {
    out.push([first[0], first[1]]);
  } else if (out.length >= 4) {
    out[out.length - 1] = [first[0], first[1]];
  }
  return out.length >= 4 ? out : [];
}

function signedRingArea2D(ring: readonly PcPair[]): number {
  if (ring.length < 4) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0);
  }
  return 0.5 * sum;
}

function ensureCCW(ring: readonly PcPair[]): PcRing {
  if (ring.length < 4) return [...ring];
  return signedRingArea2D(ring) >= 0 ? [...ring] : [...ring].reverse();
}

function ensureCW(ring: readonly PcPair[]): PcRing {
  if (ring.length < 4) return [...ring];
  return signedRingArea2D(ring) <= 0 ? [...ring] : [...ring].reverse();
}

export function polygonArea2D(poly: PcPolygon): number {
  if (poly.length === 0) return 0;
  let area = Math.abs(signedRingArea2D(poly[0]));
  for (let i = 1; i < poly.length; i++) {
    area -= Math.abs(signedRingArea2D(poly[i]));
  }
  return Math.max(0, area);
}

export function multiPolygonArea2D(mp: PcMultiPolygon): number {
  let total = 0;
  for (const p of mp) total += polygonArea2D(p);
  return total;
}

function normalizePolygon(rings: readonly PcRing[]): PcPolygon | null {
  if (rings.length === 0) return null;
  const ext = ensureClosed2D(rings[0]);
  if (ext.length < 4 || Math.abs(signedRingArea2D(ext)) <= 1e-6) return null;
  const out: PcPolygon = [ensureCCW(ext)];
  for (let i = 1; i < rings.length; i++) {
    const hole = ensureClosed2D(rings[i]);
    if (hole.length >= 4 && Math.abs(signedRingArea2D(hole)) > 1e-6) {
      out.push(ensureCW(hole));
    }
  }
  return polygonArea2D(out) > 1e-6 ? out : null;
}

export function extractPolygons2D(geom: EngineGeometry | null | undefined): PcPolygon[] {
  if (!geom) return [];
  const out: PcPolygon[] = [];
  if (geom.type === 'Polygon') {
    const rings = geom.coordinates.map((r) => ensureClosed2D(r)).filter((r) => r.length >= 4);
    const norm = normalizePolygon(rings);
    if (norm) out.push(norm);
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      const rings = poly.map((r) => ensureClosed2D(r)).filter((r) => r.length >= 4);
      const norm = normalizePolygon(rings);
      if (norm) out.push(norm);
    }
  } else if (geom.type === 'GeometryCollection') {
    for (const sub of geom.geometries) {
      out.push(...extractPolygons2D(sub));
    }
  }
  return out;
}

function pcToCleanMulti(raw: PcMultiPolygon): PcPolygon[] {
  const out: PcPolygon[] = [];
  for (const poly of raw) {
    const norm = normalizePolygon(poly);
    if (norm) out.push(norm);
  }
  return out;
}

export function unionPolygons(polys: readonly PcPolygon[]): PcPolygon[] {
  if (polys.length === 0) return [];
  if (polys.length === 1) return [polys[0]];
  const [first, ...rest] = polys;
  const res = polygonClipping.union([first], ...rest.map((p): PcMultiPolygon => [p]));
  return pcToCleanMulti(res);
}

export function intersectPolygons(a: readonly PcPolygon[], b: readonly PcPolygon[]): PcPolygon[] {
  if (a.length === 0 || b.length === 0) return [];
  const res = polygonClipping.intersection(a as PcMultiPolygon, b as PcMultiPolygon);
  return pcToCleanMulti(res);
}

export function differencePolygons(a: readonly PcPolygon[], b: readonly PcPolygon[]): PcPolygon[] {
  if (a.length === 0) return [];
  if (b.length === 0) return [...a];
  const res = polygonClipping.difference(a as PcMultiPolygon, b as PcMultiPolygon);
  return pcToCleanMulti(res);
}

function pointInRing2D(px: number, py: number, ring: readonly PcPair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > py !== yj > py) {
      const xIntersect = ((xj - xi) * (py - yi)) / (yj - yi) + xi;
      if (px < xIntersect) inside = !inside;
    }
  }
  return inside;
}

export function pointInPolygon2D(px: number, py: number, poly: PcPolygon): boolean {
  if (poly.length === 0 || !pointInRing2D(px, py, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing2D(px, py, poly[i])) return false;
  }
  return true;
}

export function polygonCentroid2D(poly: PcPolygon): Coord2D {
  const ring = poly[0];
  if (!ring || ring.length === 0) return [0, 0];
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let cx = 0;
  let cy = 0;
  let a2 = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0] - x0;
    const ay = ring[i][1] - y0;
    const bx = ring[i + 1][0] - x0;
    const by = ring[i + 1][1] - y0;
    const cross = ax * by - bx * ay;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
    a2 += cross;
  }
  if (Math.abs(a2) > 1e-12) {
    return [x0 + cx / (3 * a2), y0 + cy / (3 * a2)];
  }
  let sx = 0;
  let sy = 0;
  for (const p of ring) {
    sx += p[0];
    sy += p[1];
  }
  return [sx / ring.length, sy / ring.length];
}

export function representativePoint2D(poly: PcPolygon): Coord2D {
  const rawYs: number[] = [];
  for (const ring of poly) {
    for (const [, y] of ring) rawYs.push(y);
  }
  rawYs.sort((a, b) => a - b);
  const ys: number[] = [];
  for (const y of rawYs) {
    if (ys.length === 0 || y - ys[ys.length - 1] > 1e-9) ys.push(y);
  }
  const candidateYs: number[] = [];
  if (ys.length >= 2) {
    const envMidY = 0.5 * (ys[0] + ys[ys.length - 1]);
    for (let i = 0; i < ys.length - 1; i++) {
      candidateYs.push(0.5 * (ys[i] + ys[i + 1]));
    }
    candidateYs.sort((a, b) => Math.abs(a - envMidY) - Math.abs(b - envMidY));
  }
  for (const y of candidateYs) {
    const xs: number[] = [];
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const y1 = ring[i][1];
        const y2 = ring[i + 1][1];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          const x1 = ring[i][0];
          const x2 = ring[i + 1][0];
          xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
    }
    xs.sort((a, b) => a - b);
    let bestSpan = -1;
    let bestX = 0;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const span = xs[i + 1] - xs[i];
      if (span > bestSpan) {
        bestSpan = span;
        bestX = 0.5 * (xs[i] + xs[i + 1]);
      }
    }
    if (bestSpan > 0 && pointInPolygon2D(bestX, y, poly)) {
      return [bestX, y];
    }
  }
  const c = polygonCentroid2D(poly);
  return pointInPolygon2D(c[0], c[1], poly) ? c : poly[0][0];
}

function pointToRingBoundaryDist(px: number, py: number, ring: readonly PcPair[]): number {
  let bestSq = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0];
    const ay = ring[i][1];
    const bx = ring[i + 1][0];
    const by = ring[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const ddx = px - qx;
    const ddy = py - qy;
    const dSq = ddx * ddx + ddy * ddy;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

export function pointToPolygonDistance2D(px: number, py: number, poly: PcPolygon): number {
  if (pointInPolygon2D(px, py, poly)) return 0;
  let best = Infinity;
  for (const ring of poly) {
    const d = pointToRingBoundaryDist(px, py, ring);
    if (d < best) best = d;
  }
  return best;
}

export function bufferPolygon2D(
  poly: PcPolygon,
  deltaM: number,
  quadSegs = 16,
): PcPolygon[] {
  if (poly.length === 0 || poly[0].length < 4) return [];
  if (Math.abs(deltaM) <= 1e-9) return [poly];
  const dist = Math.abs(deltaM);
  const circleSteps = Math.max(12, quadSegs * 4);

  // 1. Primary polygon-clipping path (matches Shapely quad_segs=16 vertex count for golden fixtures)
  const clipShapes: PcMultiPolygon[] = [];
  for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0];
      const ay = ring[i][1];
      const bx = ring[i + 1][0];
      const by = ring[i + 1][1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) continue;
      const nx = (-dy / len) * dist;
      const ny = (dx / len) * dist;
      const strip: PcRing = ensureCCW([
        [ax - nx, ay - ny],
        [bx - nx, by - ny],
        [bx + nx, by + ny],
        [ax + nx, ay + ny],
        [ax - nx, ay - ny],
      ]);
      clipShapes.push([[strip]]);

      const disk: PcRing = [];
      for (let s = 0; s < circleSteps; s++) {
        const ang = (2.0 * Math.PI * s) / circleSteps;
        disk.push([ax + dist * Math.cos(ang), ay + dist * Math.sin(ang)]);
      }
      disk.push([disk[0][0], disk[0][1]]);
      clipShapes.push([[ensureCCW(disk)]]);
    }
  }

  if (clipShapes.length === 0) return deltaM < 0 ? [poly] : [];
  try {
    if (deltaM < 0) {
      return pcToCleanMulti(polygonClipping.difference([poly], ...clipShapes));
    }
    return pcToCleanMulti(polygonClipping.union([poly], ...clipShapes));
  } catch {
    // 2. Fallback to exact integer Vatti clipping (Clipper2) when polygon-clipping hits SweepLine degeneracies
  }

  const x0 = poly[0][0][0];
  const y0 = poly[0][0][1];
  const SCALE = 1_000_000;
  const steps = Math.max(8, quadSegs * 4);

  const ringToPath = (ring: readonly PcPair[], wantPositive: boolean): Path64 | null => {
    if (ring.length < 4) return null;
    const path = new Path64();
    for (let i = 0; i < ring.length - 1; i++) {
      path.push(
        new Point64(
          Math.round((ring[i][0] - x0) * SCALE),
          Math.round((ring[i][1] - y0) * SCALE),
        ),
      );
    }
    if (path.length < 3) return null;
    const area = Clipper.area(path);
    if ((wantPositive && area < 0) || (!wantPositive && area > 0)) {
      path.reverse();
    }
    return path;
  };

  const subj = new Paths64();
  for (let rIdx = 0; rIdx < poly.length; rIdx++) {
    const p = ringToPath(poly[rIdx], rIdx === 0);
    if (p) subj.push(p);
  }
  if (subj.length === 0) return [];

  const shapes = new Paths64();
  for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0];
      const ay = ring[i][1];
      const bx = ring[i + 1][0];
      const by = ring[i + 1][1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) continue;
      const nx = (-dy / len) * dist;
      const ny = (dx / len) * dist;
      const strip = ringToPath(
        [
          [ax - nx, ay - ny],
          [bx - nx, by - ny],
          [bx + nx, by + ny],
          [ax + nx, ay + ny],
          [ax - nx, ay - ny],
        ],
        true,
      );
      if (strip) shapes.push(strip);

      const diskCoords: PcPair[] = [];
      for (let s = 0; s < steps; s++) {
        const ang = (2.0 * Math.PI * s) / steps;
        diskCoords.push([ax + dist * Math.cos(ang), ay + dist * Math.sin(ang)]);
      }
      diskCoords.push([diskCoords[0][0], diskCoords[0][1]]);
      const disk = ringToPath(diskCoords, true);
      if (disk) shapes.push(disk);
    }
  }

  if (shapes.length === 0) return deltaM < 0 ? [poly] : [];
  const res =
    deltaM < 0
      ? Clipper.Difference(subj, shapes, FillRule.NonZero)
      : Clipper.Union(subj, shapes, FillRule.NonZero);
  if (res.length === 0) return [];

  const minScaledArea = 1e-8 * SCALE * SCALE;
  const outers: PcRing[] = [];
  const holes: PcRing[] = [];

  for (const p of res) {
    if (p.length < 3) continue;
    const area = Clipper.area(p);
    if (Math.abs(area) <= minScaledArea) continue;
    const ring: PcRing = [];
    for (const pt of p) {
      ring.push([x0 + pt.x / SCALE, y0 + pt.y / SCALE]);
    }
    ring.push([ring[0][0], ring[0][1]]);
    if (area > 0) {
      outers.push(ensureCCW(ring));
    } else {
      holes.push(ensureCW(ring));
    }
  }

  const outPolys: PcPolygon[] = outers.map((outer) => [outer]);
  for (const hole of holes) {
    const hx = hole[0][0];
    const hy = hole[0][1];
    for (const outPoly of outPolys) {
      if (pointInPolygon2D(hx, hy, [outPoly[0]])) {
        outPoly.push(hole);
        break;
      }
    }
  }
  return outPolys;
}

function stripZPolygon(poly: PcPolygon, zValue: number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zValue]));
}

function applyZFnToPolygon(poly: PcPolygon, zFn: (x: number, y: number) => number): Polygon3D {
  return poly.map((ring) => ring.map(([x, y]): Coord3D => [x, y, zFn(x, y)]));
}

// ---------------------------------------------------------------------------
// Provision parsers (f / h / e / setback)
// ---------------------------------------------------------------------------

function splitFClauses(texts: readonly string[]): {
  roofClauses: string[];
  facadeClauses: string[];
  ambiguousClauses: string[];
} {
  const rawClauses: string[] = [];
  for (const t of texts) {
    for (const part of t.toLowerCase().split(/[,.;]+|\s+och\s+|\s+samt\s+/)) {
      const p = part.trim();
      if (p) rawClauses.push(p);
    }
  }

  const expanded: string[] = [];
  for (const cl of rawClauses) {
    const clNoTegeltak = cl.replace(/\btegel(?:tak|röd[a-zåäö]*|rött)\b/g, 'tak');
    const hasR = ROOF_CLAUSE_RE.test(cl);
    const hasF = FACADE_CLAUSE_RE.test(clNoTegeltak);
    if (hasR && hasF && cl.includes(' med ')) {
      for (const sub of cl.split(/\s+med\s+/)) {
        const s = sub.trim();
        if (s) expanded.push(s);
      }
    } else {
      expanded.push(cl);
    }
  }

  const roofClauses: string[] = [];
  const facadeClauses: string[] = [];
  const ambiguousClauses: string[] = [];

  for (const cl of expanded) {
    const clNoTegeltak = cl.replace(/\btegel(?:tak|röd[a-zåäö]*|rött)\b/g, 'tak');
    const hasR = ROOF_CLAUSE_RE.test(cl);
    const hasF = FACADE_CLAUSE_RE.test(clNoTegeltak);
    if (hasR && !hasF) roofClauses.push(cl);
    else if (hasF && !hasR) facadeClauses.push(cl);
    else ambiguousClauses.push(cl);
  }

  return { roofClauses, facadeClauses, ambiguousClauses };
}

function matchRoofStyle(text: string): readonly [string, string] | null {
  if (!text) return null;
  if (
    text.includes('sedum') ||
    text.includes('grönt tak') ||
    text.includes('gröna tak') ||
    text.includes('vegetations')
  ) {
    return ['#5E8048', 'sedumtak'];
  }
  if (text.includes('koppar') || text.includes('ärggrön')) {
    return ['#588B76', 'ärggrön kopparplåt'];
  }
  if (
    ['svart', 'skiffer', 'antracit', 'mörk plåt', 'mörkt tak'].some((k) => text.includes(k))
  ) {
    return ['#2F3337', 'svart plåt/skiffer'];
  }
  if (['zink', 'grå', 'grått', 'galvaniserad', 'bandtäckt'].some((k) => text.includes(k))) {
    return ['#6E747A', 'grå plåt/zink'];
  }
  if (text.includes('brun') || text.includes('brunt')) {
    return ['#7A5238', 'brunt tak'];
  }
  if (
    ['tegelröd', 'tegelrött', 'tegeltak', 'taktegel', 'rött', 'röd', 'röda'].some((k) =>
      text.includes(k),
    )
  ) {
    return ['#B54A35', 'tegelrött tak'];
  }
  if (text.includes('plåt')) {
    return ['#6E747A', 'plåttak'];
  }
  return null;
}

function matchFacadeStyle(text: string): readonly [string, string] | null {
  if (!text) return null;
  const clean = text.replace(/\b[a-zåäö]*tak\b|\btegelröd[a-zåäö]*|\btegelrött\b/g, ' ');
  if (clean.includes('faluröd') || clean.includes('falurött') || clean.includes('slamfärg')) {
    return ['#8C2D25', 'faluröd träpanel'];
  }
  if (
    clean.includes('gult tegel') ||
    clean.includes('gultegel') ||
    (clean.includes('tegel') && (clean.includes('gul') || clean.includes('gult')))
  ) {
    return ['#D2B26E', 'gult tegel'];
  }
  if (
    clean.includes('rött tegel') ||
    clean.includes('rödtegel') ||
    (clean.includes('tegel') && (clean.includes('röd') || clean.includes('rött')))
  ) {
    return ['#A84B38', 'rött tegel'];
  }
  if (clean.includes('tegel')) {
    return ['#A84B38', 'tegel'];
  }
  if (
    clean.includes('träpanel') ||
    clean.includes('naturträ') ||
    clean.includes('träfasad') ||
    /\bträ\b/.test(clean)
  ) {
    if (clean.includes('röd') || clean.includes('rött')) {
      return ['#8C2D25', 'faluröd träpanel'];
    }
    return ['#B98F62', 'träpanel'];
  }
  if (clean.includes('puts')) {
    if (['gul', 'gult', 'ockra'].some((k) => clean.includes(k))) return ['#DFC27D', 'gul puts'];
    if (['grå', 'grått', 'ljusgrå'].some((k) => clean.includes(k))) return ['#B8BCC0', 'grå puts'];
    if (clean.includes('mörk') || clean.includes('svart')) return ['#3C4044', 'mörk puts'];
    if (['röd', 'rött', 'terrakotta'].some((k) => clean.includes(k))) {
      return ['#C46D53', 'röd puts'];
    }
    return ['#ECE8DF', 'ljus puts'];
  }
  if (clean.includes('betong')) return ['#B8BCC0', 'grå betong/puts'];
  if (clean.includes('glas')) return ['#8DB6CD', 'glasfasad'];
  if (['svart', 'mörk', 'mörkgrå', 'antracit'].some((k) => clean.includes(k))) {
    return ['#3C4044', 'mörk fasad'];
  }
  if (['gul', 'gult', 'ockra'].some((k) => clean.includes(k))) return ['#DFC27D', 'gul puts'];
  if (['vit', 'vitt', 'ljus', 'ljusa'].some((k) => clean.includes(k))) {
    return ['#ECE8DF', 'ljus puts'];
  }
  if (clean.includes('grå') || clean.includes('grått')) return ['#B8BCC0', 'grå fasad'];
  if (clean.includes('röd') || clean.includes('rött')) return ['#A84B38', 'röd fasad'];
  return null;
}

export function parseFProvisions(texts: readonly string[], defaultUse = 'B'): FProvisionStyle {
  const cleanedTexts = texts.map((t) => String(t ?? '').trim()).filter(Boolean);
  const combined = cleanedTexts.join(' ').toLowerCase();

  const useCode = (defaultUse || 'B').trim().replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
  let roofType: RoofType = useCode === 'J' || useCode === 'E' || useCode === 'N' ? 'platt' : 'sadeltak';
  let roofPitch = roofType === 'platt' ? 0.0 : 22.0;

  if (
    combined.includes('platt tak') ||
    combined.includes('flackt tak') ||
    combined.includes('flacka tak') ||
    combined.includes('taklutning 0')
  ) {
    roofType = 'platt';
    roofPitch = 0.0;
  } else if (combined.includes('pulpettak')) {
    roofType = 'pulpettak';
    roofPitch = 15.0;
  } else if (combined.includes('valmat') || combined.includes('valmtak')) {
    roofType = 'valmat';
    roofPitch = 25.0;
  } else if (combined.includes('sadeltak')) {
    roofType = 'sadeltak';
    roofPitch = 28.0;
  }

  const angleMatch = ANGLE_RE.exec(combined);
  if (angleMatch) {
    const parsedAngle = safeParseNum(angleMatch[1]);
    if (parsedAngle !== null) {
      roofPitch = Math.max(0.0, Math.min(60.0, parsedAngle));
      if (roofPitch === 0.0) roofType = 'platt';
    }
  } else if (combined.includes('grad')) {
    const m2 = /(\d+(?:[.,]\d+)?)\s*grad/.exec(combined);
    if (m2) {
      const parsedAngle = safeParseNum(m2[1]);
      if (parsedAngle !== null) {
        roofPitch = Math.max(0.0, Math.min(60.0, parsedAngle));
        if (roofPitch === 0.0) roofType = 'platt';
      }
    }
  }

  const { roofClauses, facadeClauses, ambiguousClauses } = splitFClauses(cleanedTexts);

  let roofMatch = matchRoofStyle(roofClauses.join(' '));
  if (roofMatch === null && ambiguousClauses.length > 0) {
    roofMatch = matchRoofStyle(ambiguousClauses.join(' '));
  }
  const [roofColorHex, roofMaterial] = roofMatch ?? ['#B54A35', 'tegelrött tak'];

  let facadeMatch = matchFacadeStyle(facadeClauses.join(' '));
  if (facadeMatch === null && ambiguousClauses.length > 0) {
    facadeMatch = matchFacadeStyle(ambiguousClauses.join(' '));
  }
  const [facadeColorHex, facadeMaterial] = facadeMatch ?? ['#E6DFD1', 'ljus puts'];

  return {
    roofType,
    roofPitchDeg: roofPitch,
    roofColorHex,
    roofMaterial,
    facadeColorHex,
    facadeMaterial,
    rawTexts: cleanedTexts,
  };
}

export function parseHProvisionHeight(text: string): readonly [number | null, string, boolean] {
  if (!text) return [null, 'default', false];
  const low = text.toLowerCase();
  const isAbs =
    low.includes('angivet nollplan') ||
    low.includes('över nollplan') ||
    low.includes('nollplanet') ||
    low.includes('rh 2000') ||
    low.includes('rh2000');

  if (low.includes('våning')) {
    const m = NUMBER_RE.exec(low);
    if (m) {
      const val = safeParseNum(m[1]);
      if (val !== null) return [val, 'vaningar', false];
    }
  }

  let basis = 'default';
  if (low.includes('nockhöjd')) basis = 'nockhojd';
  else if (low.includes('byggnadshöjd')) basis = 'byggnadshojd';
  else if (low.includes('totalhöjd')) basis = 'totalhojd';
  else if (low.includes('höjd')) basis = 'totalhojd';

  const m = NUMBER_RE.exec(low);
  if (m && basis !== 'default') {
    const val = safeParseNum(m[1]);
    if (val !== null) return [val, basis, isAbs];
  }
  return [null, basis, isAbs];
}

export function parseEProvisionLimit(text: string): readonly [number | null, string] {
  if (!text) return [null, ''];
  const low = text.toLowerCase();
  const isPct = low.includes('%') || low.includes('procent');
  const isBta = low.includes('bruttoarea') || low.includes('bta');
  const isBya =
    low.includes('byggnadsarea') ||
    low.includes('bya') ||
    low.includes('utnyttjandegrad') ||
    low.includes('markyta');

  const m = NUMBER_RE.exec(low);
  if (!m) return [null, ''];
  const val = safeParseNum(m[1]);
  if (val === null || val <= 0) return [null, ''];

  if (isBta) return [val, isPct ? 'bta_pct' : 'bta_m2'];
  if (isBya || isPct) return [val, isPct ? 'bya_pct' : 'bya_m2'];
  return [val, 'bya_m2'];
}

function parseSetbackM(text: string): number | null {
  if (!text) return null;
  const m = SETBACK_RE.exec(text);
  if (!m) return null;
  return safeParseNum(m[1]);
}

// ---------------------------------------------------------------------------
// Ground height RH 2000 resolution
// ---------------------------------------------------------------------------

interface GroundHeightPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function collectGroundHeightPoints(layers: EnvelopeInputLayers): GroundHeightPoint[] {
  const pts: GroundHeightPoint[] = [];

  for (const feat of layers.egenskapspunkt ?? []) {
    const props = feat.properties;
    if (String(props.symbol_typ ?? '').trim().toLowerCase() !== 'hojd_rh2000') continue;
    const rawVal = props.varde_numeriskt;
    const numVal = rawVal !== null && rawVal !== undefined ? Number(rawVal) : NaN;
    if (!Number.isFinite(numVal)) continue;
    const geom = feat.geometry;
    if (geom?.type === 'Point') {
      pts.push({ x: geom.coordinates[0], y: geom.coordinates[1], z: numVal });
    }
  }
  if (pts.length > 0) return pts;

  const seenLayers = [
    ...(layers.grundkarta_hojd ?? []),
    ...(layers.grundkarta_punkt ?? []),
    ...(layers.grundkarta_linje ?? []),
  ];

  for (const feat of seenLayers) {
    const props = feat.properties;
    const rawZ = props.hojd_m ?? props.z ?? props.elevation ?? props.HOJD ?? props.hojd;
    const numZ = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
    const geom = feat.geometry;
    if (!geom) continue;

    if (geom.type === 'Point') {
      const c = geom.coordinates;
      const cz = c.length >= 3 ? c[2] : undefined;
      const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
      if (Number.isFinite(z)) pts.push({ x: c[0], y: c[1], z });
    } else if (geom.type === 'MultiPoint') {
      for (const c of geom.coordinates) {
        const cz = c.length >= 3 ? c[2] : undefined;
        const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
        if (Number.isFinite(z)) pts.push({ x: c[0], y: c[1], z });
      }
    } else if (geom.type === 'LineString' && geom.coordinates.length > 0) {
      const mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
      const cz = mid.length >= 3 ? mid[2] : undefined;
      const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
      if (Number.isFinite(z)) pts.push({ x: mid[0], y: mid[1], z });
    } else if (geom.type === 'MultiLineString') {
      for (const line of geom.coordinates) {
        if (line.length === 0) continue;
        const mid: readonly number[] = line[Math.floor(line.length / 2)];
        const cz = mid.length >= 3 ? mid[2] : undefined;
        const z = typeof cz === 'number' && Number.isFinite(cz) ? cz : numZ;
        if (Number.isFinite(z)) pts.push({ x: mid[0], y: mid[1], z });
      }
    }
  }
  return pts;
}

function resolveGroundZ(
  poly: PcPolygon,
  heightPoints: readonly GroundHeightPoint[],
  defaultGroundZ: number,
): number {
  if (heightPoints.length === 0) return defaultGroundZ;
  const insideVals: number[] = [];
  for (const hp of heightPoints) {
    if (pointInPolygon2D(hp.x, hp.y, poly)) insideVals.push(hp.z);
  }
  if (insideVals.length > 0) {
    return insideVals.reduce((s, v) => s + v, 0) / insideVals.length;
  }

  const [cx, cy] = representativePoint2D(poly);
  let nearestVal = heightPoints[0].z;
  let nearestDist = Infinity;
  for (const hp of heightPoints) {
    const d = Math.hypot(hp.x - cx, hp.y - cy);
    if (d < nearestDist) {
      nearestDist = d;
      nearestVal = hp.z;
    }
  }
  return nearestVal;
}

// ---------------------------------------------------------------------------
// MRR (Minimum Rotated Rectangle) via convex hull + rotating calipers
// ---------------------------------------------------------------------------

function convexHull2D(points: readonly PcPair[]): PcPair[] {
  const unique: PcPair[] = [];
  const sorted = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  for (const p of sorted) {
    const prev = unique[unique.length - 1];
    if (!prev || Math.abs(prev[0] - p[0]) > 1e-12 || Math.abs(prev[1] - p[1]) > 1e-12) {
      unique.push(p);
    }
  }
  if (unique.length <= 2) return unique;

  const lower: PcPair[] = [];
  for (const p of unique) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2];
      const b = lower[lower.length - 1];
      if (orient2d(a[0], a[1], b[0], b[1], p[0], p[1]) <= 0) lower.pop();
      else break;
    }
    lower.push(p);
  }
  const upper: PcPair[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2) {
      const a = upper[upper.length - 2];
      const b = upper[upper.length - 1];
      if (orient2d(a[0], a[1], b[0], b[1], p[0], p[1]) <= 0) upper.pop();
      else break;
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function principalMrrFrame(poly: PcPolygon): MrrFrame {
  const outer = poly[0] ?? [];
  const hull = convexHull2D(outer.slice(0, Math.max(0, outer.length - 1)));
  if (hull.length < 3) {
    const [cx, cy] = polygonCentroid2D(poly);
    return { cx, cy, uDir: [1, 0], vDir: [0, 1], halfL: 1, halfW: 1 };
  }

  let bestArea = Infinity;
  let bestE0: Coord2D = [1, 0];
  let bestE1: Coord2D = [0, 1];
  let bestLen0 = 1;
  let bestLen1 = 1;
  let bestCx = 0;
  let bestCy = 0;
  let bestAxisAlignedScore = -1;

  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const elen = Math.hypot(ex, ey);
    if (elen <= 1e-12) continue;
    const ux = ex / elen;
    const uy = ey / elen;
    const vx = -uy;
    const vy = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of hull) {
      const u = p[0] * ux + p[1] * uy;
      const v = p[0] * vx + p[1] * vy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const lenU = maxU - minU;
    const lenV = maxV - minV;
    const area = lenU * lenV;
    const axisScore = Math.max(Math.abs(ux), Math.abs(uy));

    if (
      area < bestArea - 1e-9 ||
      (Math.abs(area - bestArea) <= 1e-9 && axisScore > bestAxisAlignedScore + 1e-9)
    ) {
      bestArea = area;
      bestAxisAlignedScore = axisScore;
      bestE0 = [ux, uy];
      bestE1 = [vx, vy];
      bestLen0 = lenU;
      bestLen1 = lenV;
      const midU = 0.5 * (minU + maxU);
      const midV = 0.5 * (minV + maxV);
      bestCx = midU * ux + midV * vx;
      bestCy = midU * uy + midV * vy;
    }
  }

  let uDir: Coord2D = bestLen0 >= bestLen1 ? bestE0 : bestE1;
  const uNorm = Math.hypot(uDir[0], uDir[1]);
  if (uNorm > 1e-12) uDir = [uDir[0] / uNorm, uDir[1] / uNorm];
  else uDir = [1, 0];

  if (uDir[0] < -1e-6) {
    uDir = [-uDir[0], -uDir[1]];
  } else if (Math.abs(uDir[0]) <= 1e-6 && uDir[1] > 0) {
    uDir = [0, -1];
  }
  const vDir: Coord2D = [-uDir[1], uDir[0]];

  return {
    cx: bestCx,
    cy: bestCy,
    uDir,
    vDir,
    halfL: 0.5 * Math.max(bestLen0, bestLen1, 0.2),
    halfW: 0.5 * Math.max(Math.min(bestLen0, bestLen1), 0.2),
  };
}

function uvToXy(u: number, v: number, frame: MrrFrame): Coord2D {
  return [
    frame.cx + u * frame.uDir[0] + v * frame.vDir[0],
    frame.cy + u * frame.uDir[1] + v * frame.vDir[1],
  ];
}

function xyToUv(x: number, y: number, frame: MrrFrame): Coord2D {
  const dx = x - frame.cx;
  const dy = y - frame.cy;
  return [
    dx * frame.uDir[0] + dy * frame.uDir[1],
    dx * frame.vDir[0] + dy * frame.vDir[1],
  ];
}

// ---------------------------------------------------------------------------
// Footprint shrink & 3D roof / gable construction
// ---------------------------------------------------------------------------

function shrinkToTargetArea(poly: PcPolygon, targetAreaM2: number): PcPolygon {
  const area = polygonArea2D(poly);
  if (targetAreaM2 <= 0 || area <= targetAreaM2) return poly;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly[0] ?? []) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const maxSpan = Math.max(maxX - minX, maxY - minY, 1.0);

  let lo = 0.0;
  let hi = maxSpan * 0.5;
  let bestPoly: PcPolygon | null = null;

  for (let iter = 0; iter < 28; iter++) {
    const mid = 0.5 * (lo + hi);
    const shrunk = bufferPolygon2D(poly, -mid);
    if (shrunk.length === 0) {
      hi = mid;
      continue;
    }
    const sArea = multiPolygonArea2D(shrunk);
    if (sArea > targetAreaM2) {
      lo = mid;
    } else {
      bestPoly = shrunk.reduce((a, b) => (polygonArea2D(a) >= polygonArea2D(b) ? a : b));
      hi = mid;
    }
  }

  if (
    bestPoly !== null &&
    polygonArea2D(bestPoly) >= targetAreaM2 * 0.85 &&
    polygonArea2D(bestPoly) <= targetAreaM2 * 1.0001
  ) {
    return bestPoly;
  }

  // Fallback: proportional scaling around representative point clipped to original polygon
  const [ox, oy] = representativePoint2D(poly);
  let loS = 0.01;
  let hiS = 1.0;
  let bestScaled: PcPolygon | null = null;
  for (let iter = 0; iter < 28; iter++) {
    const midS = 0.5 * (loS + hiS);
    const scaled: PcPolygon = poly.map((ring) =>
      ring.map(([x, y]): PcPair => [ox + (x - ox) * midS, oy + (y - oy) * midS]),
    );
    const clipped = intersectPolygons([scaled], [poly]);
    if (clipped.length === 0) {
      hiS = midS;
      continue;
    }
    const totalA = multiPolygonArea2D(clipped);
    if (totalA > targetAreaM2) {
      hiS = midS;
    } else {
      bestScaled = clipped.reduce((a, b) => (polygonArea2D(a) >= polygonArea2D(b) ? a : b));
      loS = midS;
    }
  }
  return bestScaled ?? bestPoly ?? poly;
}

function buildFlatRoofCap3d(
  footprint: PcPolygon,
  facadeTopZ: number,
  roofTopZ: number,
): Polygon3D[] {
  const faces: Polygon3D[] = [stripZPolygon(footprint, roofTopZ)];
  for (const ring of footprint) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i];
      const b = ring[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4) continue;
      faces.push([
        [
          [a[0], a[1], facadeTopZ],
          [b[0], b[1], facadeTopZ],
          [b[0], b[1], roofTopZ],
          [a[0], a[1], roofTopZ],
          [a[0], a[1], facadeTopZ],
        ],
      ]);
    }
  }
  return faces;
}

function rectPolyFromUv(
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  frame: MrrFrame,
): PcPolygon {
  const p0 = uvToXy(u0, v0, frame);
  const p1 = uvToXy(u1, v0, frame);
  const p2 = uvToXy(u1, v1, frame);
  const p3 = uvToXy(u0, v1, frame);
  return [
    ensureCCW([
      [p0[0], p0[1]],
      [p1[0], p1[1]],
      [p2[0], p2[1]],
      [p3[0], p3[1]],
      [p0[0], p0[1]],
    ]),
  ];
}

interface SkeletonVertex {
  readonly id: number;
  readonly pt: Coord2D;
  readonly tCreate: number;
  vel: Coord2D;
  isReflex: boolean;
  isPinch: boolean;
  prev: SkeletonVertex;
  next: SkeletonVertex;
  prevEdge: SkeletonEdge;
  nextEdge: SkeletonEdge;
  alive: boolean;
}

interface SkeletonEdge {
  readonly id: number;
  readonly faceId: number;
  readonly p0: Coord2D;
  readonly u: Coord2D;
  readonly n: Coord2D;
  vStart: SkeletonVertex;
  vEnd: SkeletonVertex;
  tLast: number;
  pStartLast: Coord2D;
  pEndLast: Coord2D;
  alive: boolean;
}

interface SkeletonSlab {
  readonly a0: Coord2D;
  readonly b0: Coord2D;
  readonly b1: Coord2D;
  readonly a1: Coord2D;
}

interface StraightSkeletonFace {
  readonly poly: PcPolygon;
  readonly p0: Coord2D;
  readonly n: Coord2D;
}

interface StraightSkeletonResult {
  readonly maxT: number;
  readonly faces: readonly StraightSkeletonFace[];
}

function ringSignedArea2D(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

function cleanSkeletonRing(coords: readonly Coord2D[], wantCCW: boolean): Coord2D[] {
  const pts = coords.slice();
  if (
    pts.length > 1 &&
    Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9
  ) {
    pts.pop();
  }
  const dedup: Coord2D[] = [];
  for (const p of pts) {
    if (
      dedup.length === 0 ||
      Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 1e-7
    ) {
      dedup.push([p[0], p[1]]);
    }
  }
  if (
    dedup.length > 1 &&
    Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) <
      1e-7
  ) {
    dedup.pop();
  }
  if (dedup.length < 3) return [];

  const sa = ringSignedArea2D(dedup);
  if ((wantCCW && sa < 0) || (!wantCCW && sa > 0)) dedup.reverse();

  let changed = true;
  while (changed && dedup.length >= 3) {
    changed = false;
    for (let i = 0; i < dedup.length; i++) {
      const p0 = dedup[(i - 1 + dedup.length) % dedup.length];
      const p1 = dedup[i];
      const p2 = dedup[(i + 1) % dedup.length];
      const dx1 = p1[0] - p0[0];
      const dy1 = p1[1] - p0[1];
      const dx2 = p2[0] - p1[0];
      const dy2 = p2[1] - p1[1];
      const l1 = Math.hypot(dx1, dy1);
      const l2 = Math.hypot(dx2, dy2);
      if (l1 < 1e-7 || l2 < 1e-7) {
        dedup.splice(i, 1);
        changed = true;
        break;
      }
      const cross = (dx1 * dy2 - dy1 * dx2) / (l1 * l2);
      const dot = (dx1 * dx2 + dy1 * dy2) / (l1 * l2);
      if (Math.abs(cross) < 1e-7 && dot > 0) {
        dedup.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return dedup.length >= 3 ? dedup : [];
}

/**
 * Computes the 2D straight-skeleton face partition of a polygon (with 0 or more holes)
 * in local meter coordinates around its first outer vertex.
 */
function computeStraightSkeleton2D(ringsInput: readonly PcRing[]): StraightSkeletonResult | null {
  if (ringsInput.length === 0 || ringsInput[0].length < 4) return null;
  const ox = ringsInput[0][0][0];
  const oy = ringsInput[0][0][1];

  const rings = ringsInput
    .map((r, idx) =>
      cleanSkeletonRing(
        r.map(([x, y]): Coord2D => [x - ox, y - oy]),
        idx === 0,
      ),
    )
    .filter((r) => r.length >= 3);
  if (rings.length === 0) return null;

  const vertices: SkeletonVertex[] = [];
  const edges: SkeletonEdge[] = [];
  const faceSlabs: Array<{ p0: Coord2D; n: Coord2D; slabs: SkeletonSlab[] }> = [];

  const updateVertexMotion = (v: SkeletonVertex): void => {
    const e1 = v.prevEdge;
    const e2 = v.nextEdge;
    const cross = e1.u[0] * e2.u[1] - e1.u[1] * e2.u[0];
    const dot = e1.u[0] * e2.u[0] + e1.u[1] * e2.u[1];
    v.isReflex = cross < -1e-8;
    const det = e1.n[0] * e2.n[1] - e1.n[1] * e2.n[0];
    if (Math.abs(det) > 1e-7) {
      v.vel = [(e2.n[1] - e1.n[1]) / det, (e1.n[0] - e2.n[0]) / det];
      v.isPinch = false;
    } else if (dot > 0) {
      v.vel = [e1.n[0], e1.n[1]];
      v.isPinch = false;
    } else {
      v.vel = [0, 0];
      v.isPinch = true;
    }
  };

  for (const r of rings) {
    const m = r.length;
    const ringVerts: SkeletonVertex[] = [];
    for (const p of r) {
      const v = {
        id: vertices.length,
        pt: [p[0], p[1]] as Coord2D,
        tCreate: 0,
        vel: [0, 0] as Coord2D,
        isReflex: false,
        isPinch: false,
        alive: true,
      } as SkeletonVertex;
      vertices.push(v);
      ringVerts.push(v);
    }
    for (let i = 0; i < m; i++) {
      const a = ringVerts[i];
      const b = ringVerts[(i + 1) % m];
      const dx = b.pt[0] - a.pt[0];
      const dy = b.pt[1] - a.pt[1];
      const len = Math.hypot(dx, dy);
      if (len <= 1e-9) return null;
      const u: Coord2D = [dx / len, dy / len];
      const n: Coord2D = [-u[1], u[0]];
      const faceId = faceSlabs.length;
      faceSlabs.push({ p0: [a.pt[0], a.pt[1]], n, slabs: [] });
      const e: SkeletonEdge = {
        id: edges.length,
        faceId,
        p0: [a.pt[0], a.pt[1]],
        u,
        n,
        vStart: a,
        vEnd: b,
        tLast: 0,
        pStartLast: [a.pt[0], a.pt[1]],
        pEndLast: [b.pt[0], b.pt[1]],
        alive: true,
      };
      edges.push(e);
      a.next = b;
      b.prev = a;
      a.nextEdge = e;
      b.prevEdge = e;
    }
    for (const v of ringVerts) updateVertexMotion(v);
  }

  const posAt = (v: SkeletonVertex, t: number): Coord2D => [
    v.pt[0] + (t - v.tCreate) * v.vel[0],
    v.pt[1] + (t - v.tCreate) * v.vel[1],
  ];

  const flushEdge = (e: SkeletonEdge, tNew: number): void => {
    const aNew = posAt(e.vStart, tNew);
    const bNew = posAt(e.vEnd, tNew);
    if (tNew > e.tLast + 1e-8) {
      faceSlabs[e.faceId].slabs.push({
        a0: e.pStartLast,
        b0: e.pEndLast,
        b1: bNew,
        a1: aNew,
      });
    }
    e.tLast = tNew;
    e.pStartLast = aNew;
    e.pEndLast = bNew;
  };

  let tNow = 0;
  let maxT = 0;
  let guard = 0;

  while (guard++ < 4000) {
    let cleaned = false;
    for (const v of vertices) {
      if (!v.alive) continue;
      if (v.next === v || v.prev === v) {
        v.alive = false;
        v.nextEdge.alive = false;
        v.prevEdge.alive = false;
        cleaned = true;
        break;
      }
      if (v.next.next === v) {
        const w = v.next;
        flushEdge(v.nextEdge, tNow);
        flushEdge(w.nextEdge, tNow);
        v.alive = false;
        w.alive = false;
        v.nextEdge.alive = false;
        w.nextEdge.alive = false;
        cleaned = true;
        break;
      }
      if (v.isPinch) {
        const e1 = v.prevEdge;
        const e2 = v.nextEdge;
        const a = v.prev;
        const b = v.next;
        flushEdge(e1, tNow);
        flushEdge(e2, tNow);
        if (a === b.next) {
          flushEdge(b.nextEdge, tNow);
          a.alive = false;
          b.alive = false;
          v.alive = false;
          e1.alive = false;
          e2.alive = false;
          b.nextEdge.alive = false;
          cleaned = true;
          break;
        }
        const pv = posAt(v, tNow);
        const pa = posAt(a, tNow);
        const pb = posAt(b, tNow);
        const l1 = Math.hypot(pv[0] - pa[0], pv[1] - pa[1]);
        const l2 = Math.hypot(pb[0] - pv[0], pb[1] - pv[1]);
        if (Math.abs(l1 - l2) <= 1e-4) {
          const mid: Coord2D = [0.5 * (pa[0] + pb[0]), 0.5 * (pa[1] + pb[1])];
          const w = {
            id: vertices.length,
            pt: mid,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a.prev,
            next: b.next,
            prevEdge: a.prevEdge,
            nextEdge: b.nextEdge,
            alive: true,
          } as SkeletonVertex;
          vertices.push(w);
          flushEdge(a.prevEdge, tNow);
          flushEdge(b.nextEdge, tNow);
          a.prev.next = w;
          b.next.prev = w;
          a.prevEdge.vEnd = w;
          b.nextEdge.vStart = w;
          a.alive = false;
          b.alive = false;
          v.alive = false;
          e1.alive = false;
          e2.alive = false;
          updateVertexMotion(w);
        } else if (l1 < l2) {
          flushEdge(a.prevEdge, tNow);
          const w = {
            id: vertices.length,
            pt: pa,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a.prev,
            next: b,
            prevEdge: a.prevEdge,
            nextEdge: e2,
            alive: true,
          } as SkeletonVertex;
          vertices.push(w);
          a.prev.next = w;
          b.prev = w;
          a.prevEdge.vEnd = w;
          e2.vStart = w;
          e2.pStartLast = pa;
          a.alive = false;
          v.alive = false;
          e1.alive = false;
          updateVertexMotion(w);
        } else {
          flushEdge(b.nextEdge, tNow);
          const w = {
            id: vertices.length,
            pt: pb,
            tCreate: tNow,
            vel: [0, 0] as Coord2D,
            isReflex: false,
            isPinch: false,
            prev: a,
            next: b.next,
            prevEdge: e1,
            nextEdge: b.nextEdge,
            alive: true,
          } as SkeletonVertex;
          vertices.push(w);
          a.next = w;
          b.next.prev = w;
          e1.vEnd = w;
          e1.pEndLast = pb;
          b.nextEdge.vStart = w;
          b.alive = false;
          v.alive = false;
          e2.alive = false;
          updateVertexMotion(w);
        }
        cleaned = true;
        break;
      }
    }
    if (cleaned) continue;

    type Ev =
      | { kind: 'edge'; t: number; e: SkeletonEdge }
      | {
          kind: 'split';
          t: number;
          v: SkeletonVertex;
          e: SkeletonEdge;
          X: Coord2D;
          da: number;
          db: number;
        };
    let bestEv: Ev | null = null;

    for (const e of edges) {
      if (!e.alive) continue;
      const a = e.vStart;
      const b = e.vEnd;
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const l0 = (pb[0] - pa[0]) * e.u[0] + (pb[1] - pa[1]) * e.u[1];
      const dL = (b.vel[0] - a.vel[0]) * e.u[0] + (b.vel[1] - a.vel[1]) * e.u[1];
      if (dL < -1e-9) {
        const tEv = tNow + Math.max(0, l0 / -dL);
        if (!bestEv || tEv < bestEv.t - 1e-9) {
          bestEv = { kind: 'edge', t: tEv, e };
        }
      }
    }

    for (const v of vertices) {
      if (!v.alive || !v.isReflex) continue;
      const pv = posAt(v, tNow);
      for (const e of edges) {
        if (!e.alive || e === v.prevEdge || e === v.nextEdge || e.vStart === v || e.vEnd === v) {
          continue;
        }
        const dist0 = (pv[0] - e.p0[0]) * e.n[0] + (pv[1] - e.p0[1]) * e.n[1] - tNow;
        const dDist = v.vel[0] * e.n[0] + v.vel[1] * e.n[1] - 1.0;
        if (dist0 >= -1e-6 && dDist < -1e-9) {
          const tEv = tNow + Math.max(0, dist0 / -dDist);
          if (bestEv && tEv > bestEv.t + 1e-9) continue;
          const X = posAt(v, tEv);
          const paS = posAt(e.vStart, tEv);
          const pbS = posAt(e.vEnd, tEv);
          const sA = paS[0] * e.u[0] + paS[1] * e.u[1];
          const sB = pbS[0] * e.u[0] + pbS[1] * e.u[1];
          const sX = X[0] * e.u[0] + X[1] * e.u[1];
          if (sX >= Math.min(sA, sB) - 1e-5 && sX <= Math.max(sA, sB) + 1e-5) {
            const da = Math.abs(sX - sA);
            const db = Math.abs(sX - sB);
            if ((e.vStart === v.next && da <= 1e-4) || (e.vEnd === v.prev && db <= 1e-4)) {
              continue;
            }
            const isEnd = da <= 1e-4 || db <= 1e-4;
            if (
              !bestEv ||
              tEv < bestEv.t - 1e-9 ||
              (Math.abs(tEv - bestEv.t) <= 1e-9 &&
                bestEv.kind === 'split' &&
                !isEnd &&
                (bestEv.da <= 1e-4 || bestEv.db <= 1e-4))
            ) {
              bestEv = { kind: 'split', t: tEv, v, e, X, da, db };
            }
          }
        }
      }
    }

    if (!bestEv) break;
    tNow = bestEv.t;
    if (tNow > maxT) maxT = tNow;

    if (bestEv.kind === 'edge') {
      const e = bestEv.e;
      const a = e.vStart;
      const b = e.vEnd;
      flushEdge(e, tNow);
      flushEdge(a.prevEdge, tNow);
      flushEdge(b.nextEdge, tNow);
      const mid = posAt(a, tNow);
      const w = {
        id: vertices.length,
        pt: mid,
        tCreate: tNow,
        vel: [0, 0] as Coord2D,
        isReflex: false,
        isPinch: false,
        prev: a.prev,
        next: b.next,
        prevEdge: a.prevEdge,
        nextEdge: b.nextEdge,
        alive: true,
      } as SkeletonVertex;
      vertices.push(w);
      a.prev.next = w;
      b.next.prev = w;
      a.prevEdge.vEnd = w;
      b.nextEdge.vStart = w;
      updateVertexMotion(w);
      a.alive = false;
      b.alive = false;
      e.alive = false;
    } else {
      const { v, e, X } = bestEv;
      const a = e.vStart;
      const b = e.vEnd;
      flushEdge(e, tNow);
      flushEdge(v.prevEdge, tNow);
      flushEdge(v.nextEdge, tNow);
      const pa = posAt(a, tNow);
      const pb = posAt(b, tNow);
      const da = Math.hypot(X[0] - pa[0], X[1] - pa[1]);
      const db = Math.hypot(X[0] - pb[0], X[1] - pb[1]);
      if (da <= 1e-4) {
        flushEdge(a.prevEdge, tNow);
        const v1 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a.prev,
          next: v.next,
          prevEdge: a.prevEdge,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v1);
        const v2 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b,
          prevEdge: v.prevEdge,
          nextEdge: e,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v2);
        a.prev.next = v1;
        v.next.prev = v1;
        a.prevEdge.vEnd = v1;
        v.nextEdge.vStart = v1;
        v.prev.next = v2;
        b.prev = v2;
        v.prevEdge.vEnd = v2;
        e.vStart = v2;
        e.pStartLast = X;
        updateVertexMotion(v1);
        updateVertexMotion(v2);
        a.alive = false;
        v.alive = false;
      } else if (db <= 1e-4) {
        flushEdge(b.nextEdge, tNow);
        const v1 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a,
          next: v.next,
          prevEdge: e,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v1);
        const v2 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b.next,
          prevEdge: v.prevEdge,
          nextEdge: b.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v2);
        a.next = v1;
        v.next.prev = v1;
        e.vEnd = v1;
        v.nextEdge.vStart = v1;
        e.pEndLast = X;
        v.prev.next = v2;
        b.next.prev = v2;
        v.prevEdge.vEnd = v2;
        b.nextEdge.vStart = v2;
        updateVertexMotion(v1);
        updateVertexMotion(v2);
        b.alive = false;
        v.alive = false;
      } else {
        const eRight = {
          id: edges.length,
          faceId: e.faceId,
          p0: e.p0,
          u: e.u,
          n: e.n,
          vStart: null as unknown as SkeletonVertex,
          vEnd: b,
          tLast: tNow,
          pStartLast: X,
          pEndLast: pb,
          alive: true,
        } as SkeletonEdge;
        edges.push(eRight);
        const v1 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: a,
          next: v.next,
          prevEdge: e,
          nextEdge: v.nextEdge,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v1);
        const v2 = {
          id: vertices.length,
          pt: X,
          tCreate: tNow,
          vel: [0, 0] as Coord2D,
          isReflex: false,
          isPinch: false,
          prev: v.prev,
          next: b,
          prevEdge: v.prevEdge,
          nextEdge: eRight,
          alive: true,
        } as SkeletonVertex;
        vertices.push(v2);
        a.next = v1;
        e.vEnd = v1;
        e.pEndLast = X;
        v.next.prev = v1;
        v.nextEdge.vStart = v1;
        v.prev.next = v2;
        v.prevEdge.vEnd = v2;
        eRight.vStart = v2;
        b.prev = v2;
        b.prevEdge = eRight;
        updateVertexMotion(v1);
        updateVertexMotion(v2);
        v.alive = false;
      }
    }
  }

  const faces: StraightSkeletonFace[] = [];
  for (const fs of faceSlabs) {
    const slabPolys: PcPolygon[] = [];
    for (const s of fs.slabs) {
      const raw: Coord2D[] = [s.a0, s.b0, s.b1, s.a1];
      const dedup: Coord2D[] = [];
      for (const p of raw) {
        if (
          dedup.length === 0 ||
          Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 1e-7
        ) {
          dedup.push(p);
        }
      }
      if (
        dedup.length > 1 &&
        Math.hypot(
          dedup[0][0] - dedup[dedup.length - 1][0],
          dedup[0][1] - dedup[dedup.length - 1][1],
        ) < 1e-7
      ) {
        dedup.pop();
      }
      if (dedup.length < 3 || Math.abs(ringSignedArea2D(dedup)) < 1e-6) continue;
      if (ringSignedArea2D(dedup) < 0) dedup.reverse();
      const closed: PcRing = [...dedup.map(([x, y]): PcPair => [x, y]), [dedup[0][0], dedup[0][1]]];
      slabPolys.push([closed]);
    }
    if (slabPolys.length === 0) continue;

    let merged: PcPolygon[] = slabPolys;
    if (slabPolys.length > 1) {
      try {
        merged = unionPolygons(slabPolys);
      } catch {
        merged = slabPolys;
      }
    }

    const p0World: Coord2D = [fs.p0[0] + ox, fs.p0[1] + oy];
    for (const poly of merged) {
      if (poly.length === 0 || poly[0].length < 4) continue;
      const worldRing: PcRing = ensureCCW(
        poly[0].map(([x, y]): PcPair => [x + ox, y + oy]),
      );
      if (Math.abs(signedRingArea2D(worldRing)) <= 1e-6) continue;
      faces.push({
        poly: [worldRing],
        p0: p0World,
        n: fs.n,
      });
    }
  }

  if (faces.length === 0 || maxT <= 1e-6) return null;
  return { maxT, faces };
}

function splitHolePolygons2D(poly: PcPolygon): PcPolygon[] {
  if (poly.length <= 1) return [poly];
  const hole = poly[1];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly[0]) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  let hx0 = Infinity;
  let hx1 = -Infinity;
  for (const [x] of hole) {
    if (x < hx0) hx0 = x;
    if (x > hx1) hx1 = x;
  }
  const midX = 0.5 * (hx0 + hx1);
  const pad = Math.max(maxX - minX, maxY - minY, 10) + 10;
  const leftBox: PcPolygon = [
    ensureCCW([
      [minX - pad, minY - pad],
      [midX, minY - pad],
      [midX, maxY + pad],
      [minX - pad, maxY + pad],
      [minX - pad, minY - pad],
    ]),
  ];
  const rightBox: PcPolygon = [
    ensureCCW([
      [midX, minY - pad],
      [maxX + pad, minY - pad],
      [maxX + pad, maxY + pad],
      [midX, maxY + pad],
      [midX, minY - pad],
    ]),
  ];
  const out: PcPolygon[] = [];
  for (const sub of [...intersectPolygons([poly], [leftBox]), ...intersectPolygons([poly], [rightBox])]) {
    if (sub.length > 1) out.push(...splitHolePolygons2D(sub));
    else if (polygonArea2D(sub) > 1e-6) out.push(sub);
  }
  return out;
}

interface CourtyardPulpettakData {
  readonly pieces: readonly StraightSkeletonFace[];
  readonly maxOuterD: number;
}

function computeCourtyardPulpettakData(footprint: PcPolygon): CourtyardPulpettakData | null {
  if (footprint.length === 0) return null;
  const outerSkel = computeStraightSkeleton2D([footprint[0]]);
  if (!outerSkel) return null;

  const pieces: StraightSkeletonFace[] = [];
  let maxOuterD = 0;
  for (const f of outerSkel.faces) {
    for (const inter of intersectPolygons([f.poly], [footprint])) {
      for (const simple of splitHolePolygons2D(inter)) {
        if (polygonArea2D(simple) <= 1e-6) continue;
        pieces.push({ poly: simple, p0: f.p0, n: f.n });
        for (const [x, y] of simple[0]) {
          const d = (x - f.p0[0]) * f.n[0] + (y - f.p0[1]) * f.n[1];
          if (d > maxOuterD) maxOuterD = d;
        }
      }
    }
  }
  if (pieces.length === 0 || maxOuterD <= 1e-6) return null;
  return { pieces, maxOuterD };
}

function resolveCourtyardRoofSpan(footprint: PcPolygon, roofType: RoofType): number {
  if (roofType === 'pulpettak') {
    const pData = computeCourtyardPulpettakData(footprint);
    if (pData && pData.maxOuterD > 0.25) return pData.maxOuterD;
  }
  const skel = computeStraightSkeleton2D(footprint);
  if (skel && skel.maxT > 0.25) return skel.maxT;
  return principalMrrFrame(footprint).halfW;
}

function buildCourtyardRoofFaces3d(
  footprint: PcPolygon,
  roofType: RoofType,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  const rise = ridgeZ - eavesZ;
  if (rise <= 1e-4) return [stripZPolygon(footprint, ridgeZ)];

  if (roofType === 'pulpettak') {
    const pData = computeCourtyardPulpettakData(footprint);
    if (pData) {
      const slope = rise / Math.max(pData.maxOuterD, 1e-6);
      return pData.pieces.map((piece) =>
        applyZFnToPolygon(piece.poly, (x, y) => {
          const d = Math.max(0.0, (x - piece.p0[0]) * piece.n[0] + (y - piece.p0[1]) * piece.n[1]);
          return Math.min(ridgeZ, eavesZ + slope * d);
        }),
      );
    }
  }

  const skel = computeStraightSkeleton2D(footprint);
  if (skel) {
    const slope = rise / Math.max(skel.maxT, 1e-6);
    return skel.faces.map((face) =>
      applyZFnToPolygon(face.poly, (x, y) => {
        const d = Math.max(0.0, (x - face.p0[0]) * face.n[0] + (y - face.p0[1]) * face.n[1]);
        return Math.min(ridgeZ, eavesZ + slope * d);
      }),
    );
  }

  return [stripZPolygon(footprint, ridgeZ)];
}

function buildCourtyardPulpettakWalls3d(
  footprint: PcPolygon,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  if (footprint.length <= 1 || ridgeZ <= eavesZ + 1e-4) return [];
  const pData = computeCourtyardPulpettakData(footprint);
  if (!pData) return [];

  const rise = ridgeZ - eavesZ;
  const slope = rise / Math.max(pData.maxOuterD, 1e-6);

  const evalOuterZ = (x: number, y: number): number => {
    let bestD = Infinity;
    for (const piece of pData.pieces) {
      const d = (x - piece.p0[0]) * piece.n[0] + (y - piece.p0[1]) * piece.n[1];
      if (d >= -1e-4 && d < bestD) bestD = Math.max(0.0, d);
    }
    if (!Number.isFinite(bestD)) bestD = pData.maxOuterD;
    return Math.min(ridgeZ, eavesZ + slope * bestD);
  };

  const walls: Polygon3D[] = [];
  for (let rIdx = 1; rIdx < footprint.length; rIdx++) {
    const ring = footprint[rIdx];
    for (let i = 0; i < ring.length - 1; i++) {
      const a: Coord2D = [ring[i][0], ring[i][1]];
      const b: Coord2D = [ring[i + 1][0], ring[i + 1][1]];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4) continue;
      const za = evalOuterZ(a[0], a[1]);
      const zb = evalOuterZ(b[0], b[1]);
      if (Math.max(za, zb) <= eavesZ + 1e-3) continue;
      if (za > eavesZ + 1e-3 && zb > eavesZ + 1e-3) {
        walls.push([
          [
            [a[0], a[1], eavesZ],
            [b[0], b[1], eavesZ],
            [b[0], b[1], zb],
            [a[0], a[1], za],
            [a[0], a[1], eavesZ],
          ],
        ]);
      } else if (zb > eavesZ + 1e-3) {
        walls.push([
          [
            [a[0], a[1], eavesZ],
            [b[0], b[1], eavesZ],
            [b[0], b[1], zb],
            [a[0], a[1], eavesZ],
          ],
        ]);
      } else {
        walls.push([
          [
            [a[0], a[1], eavesZ],
            [b[0], b[1], eavesZ],
            [a[0], a[1], za],
            [a[0], a[1], eavesZ],
          ],
        ]);
      }
    }
  }
  return walls;
}

function buildRoofFaces3d(
  footprint: PcPolygon,
  roofType: RoofType,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  if (roofType === 'platt' || ridgeZ <= eavesZ + 1e-4) {
    return [stripZPolygon(footprint, ridgeZ)];
  }
  if (footprint.length > 1) {
    return buildCourtyardRoofFaces3d(footprint, roofType, eavesZ, ridgeZ);
  }

  const frame = principalMrrFrame(footprint);
  const rise = ridgeZ - eavesZ;
  const extent = 2.0 * (frame.halfL + frame.halfW) + 20.0;

  if (roofType === 'pulpettak') {
    const shedZ = (x: number, y: number): number => {
      const [, v] = xyToUv(x, y, frame);
      const frac = Math.max(0.0, Math.min(1.0, (v + frame.halfW) / Math.max(2.0 * frame.halfW, 1e-6)));
      return eavesZ + rise * frac;
    };
    return [applyZFnToPolygon(footprint, shedZ)];
  }

  if (roofType === 'valmat') {
    const r = Math.max(0.0, frame.halfL - frame.halfW);
    const slope = rise / Math.max(frame.halfW, 1e-6);

    const makePoly = (pts: readonly Coord2D[]): PcPolygon => [
      ensureCCW([...pts, pts[0]].map(([x, y]): PcPair => [x, y])),
    ];

    const sectors: PcPolygon[] = [
      makePoly([
        uvToXy(-r, 0.0, frame),
        uvToXy(r, 0.0, frame),
        uvToXy(r + extent, extent, frame),
        uvToXy(-r - extent, extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0.0, frame),
        uvToXy(-r, 0.0, frame),
        uvToXy(-r - extent, -extent, frame),
        uvToXy(r + extent, -extent, frame),
      ]),
      makePoly([
        uvToXy(r, 0.0, frame),
        uvToXy(r + extent, -extent, frame),
        uvToXy(r + extent, extent, frame),
      ]),
      makePoly([
        uvToXy(-r, 0.0, frame),
        uvToXy(-r - extent, extent, frame),
        uvToXy(-r - extent, -extent, frame),
      ]),
    ];

    const valmatZ = (x: number, y: number, idx: number): number => {
      const [u, v] = xyToUv(x, y, frame);
      let d = 0;
      if (idx === 0) d = Math.max(0.0, v);
      else if (idx === 1) d = Math.max(0.0, -v);
      else if (idx === 2) d = Math.max(0.0, u - r);
      else d = Math.max(0.0, -r - u);
      return Math.max(eavesZ, ridgeZ - slope * d);
    };

    const faces: Polygon3D[] = [];
    for (let idx = 0; idx < sectors.length; idx++) {
      const pieces = intersectPolygons([footprint], [sectors[idx]]);
      for (const sub of pieces) {
        faces.push(applyZFnToPolygon(sub, (x, y) => valmatZ(x, y, idx)));
      }
    }
    if (faces.length > 0) return faces;
  }

  // Default: sadeltak (gable roof) — split along ridge line (v = 0)
  const slope = rise / Math.max(frame.halfW, 1e-6);
  const gableZ = (x: number, y: number): number => {
    const [, v] = xyToUv(x, y, frame);
    return Math.max(eavesZ, ridgeZ - slope * Math.abs(v));
  };

  const posHalf = rectPolyFromUv(-extent, extent, 0.0, extent, frame);
  const negHalf = rectPolyFromUv(-extent, extent, -extent, 0.0, frame);
  const facesGable: Polygon3D[] = [];
  for (const half of [posHalf, negHalf]) {
    for (const sub of intersectPolygons([footprint], [half])) {
      facesGable.push(applyZFnToPolygon(sub, gableZ));
    }
  }
  if (facesGable.length === 0) {
    facesGable.push(applyZFnToPolygon(footprint, gableZ));
  }
  return facesGable;
}

function buildGableEndWalls3d(
  footprint: PcPolygon,
  eavesZ: number,
  ridgeZ: number,
): Polygon3D[] {
  if (ridgeZ <= eavesZ + 1e-4) return [];
  if (footprint.length > 1) return [];
  const frame = principalMrrFrame(footprint);
  const rise = ridgeZ - eavesZ;
  const slope = rise / Math.max(frame.halfW, 1e-6);

  const gableZ = (x: number, y: number): number => {
    const [, v] = xyToUv(x, y, frame);
    return Math.max(eavesZ, ridgeZ - slope * Math.abs(v));
  };

  const walls: Polygon3D[] = [];
  for (const ring of footprint) {
    for (let i = 0; i < ring.length - 1; i++) {
      const p0: Coord2D = [ring[i][0], ring[i][1]];
      const p1: Coord2D = [ring[i + 1][0], ring[i + 1][1]];
      if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-4) continue;
      const [, v0] = xyToUv(p0[0], p0[1], frame);
      const [, v1] = xyToUv(p1[0], p1[1], frame);
      const z0 = gableZ(p0[0], p0[1]);
      const z1 = gableZ(p1[0], p1[1]);

      const segments: Array<readonly [Coord2D, Coord2D, number, number]> = [];
      if (v0 * v1 < -1e-10) {
        const t = Math.abs(v0) / (Math.abs(v0) + Math.abs(v1));
        const pm: Coord2D = [p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1])];
        const zm = ridgeZ;
        if (z0 <= eavesZ + 1e-3 && z1 <= eavesZ + 1e-3) {
          const tri: Ring3D = [
            [p0[0], p0[1], eavesZ],
            [p1[0], p1[1], eavesZ],
            [pm[0], pm[1], zm],
            [p0[0], p0[1], eavesZ],
          ];
          walls.push([tri]);
          continue;
        }
        segments.push([p0, pm, z0, zm], [pm, p1, zm, z1]);
      } else {
        segments.push([p0, p1, z0, z1]);
      }

      for (const [a, b, za, zb] of segments) {
        if (Math.max(za, zb) <= eavesZ + 1e-3) continue;
        if (za > eavesZ + 1e-3 && zb > eavesZ + 1e-3) {
          walls.push([
            [
              [a[0], a[1], eavesZ],
              [b[0], b[1], eavesZ],
              [b[0], b[1], zb],
              [a[0], a[1], za],
              [a[0], a[1], eavesZ],
            ],
          ]);
        } else if (zb > eavesZ + 1e-3) {
          walls.push([
            [
              [a[0], a[1], eavesZ],
              [b[0], b[1], eavesZ],
              [b[0], b[1], zb],
              [a[0], a[1], eavesZ],
            ],
          ]);
        } else {
          walls.push([
            [
              [a[0], a[1], eavesZ],
              [b[0], b[1], eavesZ],
              [a[0], a[1], za],
              [a[0], a[1], eavesZ],
            ],
          ]);
        }
      }
    }
  }
  return walls;
}

interface VerticalRange {
  readonly min: number | null;
  readonly max: number | null;
}

function parseOptionalVerticalNum(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function getVerticalRange(props: FeatureProperties): VerticalRange {
  return {
    min: parseOptionalVerticalNum(props.vertikal_avgransning_min),
    max: parseOptionalVerticalNum(props.vertikal_avgransning_max),
  };
}

function hasExplicitVerticalBounds(r: VerticalRange): boolean {
  return r.min !== null || r.max !== null;
}

function verticalBoundsOverlap(propsA: FeatureProperties, propsB: FeatureProperties): boolean {
  const a = getVerticalRange(propsA);
  const b = getVerticalRange(propsB);
  if (!hasExplicitVerticalBounds(a) || !hasExplicitVerticalBounds(b)) return true;
  const loA = a.min ?? -Infinity;
  const hiA = a.max ?? Infinity;
  const loB = b.min ?? -Infinity;
  const hiB = b.max ?? Infinity;
  if (loA > hiA || loB > hiB) return true;
  return !(hiA <= loB || hiB <= loA);
}

// ---------------------------------------------------------------------------
// Zone height resolution
// ---------------------------------------------------------------------------

function resolveZoneHeightAndRoof(
  footprint: PcPolygon,
  hProps: readonly FeatureProperties[],
  fStyle: FProvisionStyle,
  groundZ: number,
  defaultFloorHeightM: number,
  vRange?: VerticalRange,
): readonly [number, number, number, string, number, number] {
  const baseZ = vRange?.min ?? groundZ;
  const vMax = vRange?.max ?? null;

  let chosenH: number | null = null;
  let chosenBasis = 'default';
  let chosenAbs = false;

  for (const hp of hProps) {
    const [val, basis, isAbs] = parseHProvisionHeight(String(hp.formulering ?? ''));
    if (val === null) continue;
    if (chosenH === null) {
      chosenH = val;
      chosenBasis = basis;
      chosenAbs = isAbs;
    } else if (
      (basis === 'nockhojd' || basis === 'totalhojd') &&
      chosenBasis !== 'nockhojd' &&
      chosenBasis !== 'totalhojd'
    ) {
      chosenH = val;
      chosenBasis = basis;
      chosenAbs = isAbs;
    }
  }

  let pitch = fStyle.roofPitchDeg;
  if (fStyle.roofType === 'platt') pitch = 0.0;

  const spanHalfW =
    footprint.length > 1 && pitch > 0
      ? resolveCourtyardRoofSpan(footprint, fStyle.roofType)
      : principalMrrFrame(footprint).halfW;

  let rawRise = pitch > 0 ? Math.tan((pitch * Math.PI) / 180.0) * Math.max(spanHalfW, 0.5) : 0.0;
  rawRise = Math.min(rawRise, 8.0);

  let eavesZ: number;
  let ridgeZ: number;
  let basisOut = chosenBasis;

  if (chosenH === null) {
    if (vMax !== null && vMax > baseZ) {
      ridgeZ = Math.max(baseZ + 0.2, vMax);
      const span = ridgeZ - baseZ;
      const cappedRise = pitch > 0 ? Math.min(rawRise, span * 0.45) : 0.0;
      eavesZ = pitch > 0 ? Math.max(baseZ + Math.min(2.0, span * 0.5), ridgeZ - cappedRise) : ridgeZ;
      return [eavesZ, ridgeZ, Math.max(0.2, span), 'vertikal_avgransning', pitch, baseZ];
    }
    const maxHM = DEFAULT_FALLBACK_HEIGHT_M;
    ridgeZ = baseZ + maxHM;
    eavesZ = pitch > 0 ? Math.max(baseZ + 2.4, ridgeZ - rawRise) : ridgeZ;
    return [eavesZ, ridgeZ, maxHM, 'default', pitch, baseZ];
  }

  if (chosenBasis === 'vaningar') {
    const floors = Math.max(1.0, chosenH);
    const maxHM = floors * defaultFloorHeightM + (pitch > 0 ? 2.0 : 0.5);
    ridgeZ = baseZ + maxHM;
    eavesZ = baseZ + floors * defaultFloorHeightM;
  } else if (chosenBasis === 'byggnadshojd') {
    eavesZ = chosenAbs ? chosenH : baseZ + chosenH;
    if (eavesZ <= baseZ + 0.5) eavesZ = baseZ + Math.max(0.5, chosenH);
    ridgeZ = eavesZ + rawRise;
  } else {
    ridgeZ = chosenAbs ? chosenH : baseZ + chosenH;
    if (ridgeZ <= baseZ + 0.5) ridgeZ = baseZ + Math.max(0.5, chosenH);
    const rawSpan = Math.max(0.5, ridgeZ - baseZ);
    eavesZ = ridgeZ;
    if (pitch > 0) {
      const cappedRise = Math.min(rawRise, rawSpan * 0.45);
      eavesZ = Math.min(ridgeZ, Math.max(baseZ + 2.0, ridgeZ - cappedRise));
    }
  }

  if (vMax !== null && ridgeZ > vMax) {
    ridgeZ = Math.max(baseZ + 0.2, vMax);
    const span = ridgeZ - baseZ;
    if (pitch <= 0) {
      eavesZ = ridgeZ;
    } else {
      const cappedRise = Math.min(rawRise, span * 0.45);
      eavesZ = Math.min(ridgeZ, Math.max(baseZ + Math.min(2.0, span * 0.5), ridgeZ - cappedRise));
    }
    basisOut = `${chosenBasis}+vertikal_cap`;
  }

  const maxHM = Math.max(0.2, ridgeZ - baseZ);
  return [eavesZ, ridgeZ, maxHM, basisOut, pitch, baseZ];
}

function buildFSummary(fStyle: FProvisionStyle): string {
  if (fStyle.rawTexts.length > 0) {
    return fStyle.rawTexts.join(' | ');
  }
  return `${fStyle.roofType} (${Math.round(fStyle.roofPitchDeg)}°), ${fStyle.roofMaterial}, ${fStyle.facadeMaterial}`;
}

function asMultiPolygonZ(polys: readonly Polygon3D[]): EngineMultiPolygonZ {
  return {
    type: 'MultiPolygonZ',
    coordinates: polys as MultiPolygon3D,
  };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export function build3dEnvelope(
  layers: EnvelopeInputLayers,
  options: Build3dEnvelopeOptions = {},
): Envelope3DResult {
  const defaultFloorHeightM = options.defaultFloorHeightM ?? DEFAULT_FLOOR_HEIGHT_M;
  const includeGables = options.includeGables ?? true;
  const includeUnderMark = options.includeUnderMark ?? true;
  const defaultGroundZ = options.defaultGroundZ ?? 0.0;
  const makeUuid = options.idFactory ?? createUuid;

  const anvFeats = layers.anvandningsomrade ?? [];
  const egFeats = layers.egenskapsomrade ?? [];
  const heightPoints = collectGroundHeightPoints(layers);

  const prickEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const korsEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties; totalArea: number }> = [];
  const underEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const hEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties; totalArea: number }> = [];
  const eEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const fEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties }> = [];
  const setbackEntries: Array<{ geom: PcPolygon[]; props: FeatureProperties; distM: number }> = [];

  for (const ef of egFeats) {
    const polys = extractPolygons2D(ef.geometry);
    if (polys.length === 0) continue;
    const p = ef.properties;
    const sym = String(p.symbol_typ ?? '').trim().toLowerCase();
    const bet = String(p.beteckning ?? '').trim().toLowerCase();
    const kat = String(p.kategori ?? '').trim().toLowerCase();
    const form = String(p.formulering ?? '').trim();
    const formLow = form.toLowerCase();

    if (
      sym === 'prickmark' ||
      formLow.includes('får inte uppföras') ||
      formLow.includes('inte förses med byggnad')
    ) {
      prickEntries.push({ geom: polys, props: p });
    } else if (sym === 'korsmark' || formLow.includes('komplementbyggnad')) {
      korsEntries.push({ geom: polys, props: p, totalArea: multiPolygonArea2D(polys) });
    } else if (
      sym === 'under_mark' ||
      sym === 'undermark' ||
      sym === 'ringmark' ||
      sym === 'byggnadsverk_under_mark' ||
      formLow.includes('byggnadsverk under mark')
    ) {
      underEntries.push({ geom: polys, props: p });
    }

    if (
      bet.startsWith('e') ||
      kat.includes('utnyttjandegrad') ||
      formLow.includes('byggnadsarea') ||
      formLow.includes('bruttoarea')
    ) {
      eEntries.push({ geom: polys, props: p });
    }
    if (
      bet.startsWith('h') ||
      kat.includes('höjd') ||
      formLow.includes('våning') ||
      formLow.includes('nockhöjd') ||
      formLow.includes('totalhöjd') ||
      formLow.includes('byggnadshöjd')
    ) {
      hEntries.push({ geom: polys, props: p, totalArea: multiPolygonArea2D(polys) });
    }
    if (
      bet.startsWith('f') ||
      bet.startsWith('o') ||
      kat.includes('utformning') ||
      kat.includes('takvinkel')
    ) {
      fEntries.push({ geom: polys, props: p });
    }
    if (bet.startsWith('p') || kat.includes('placering')) {
      const sb = parseSetbackM(form);
      if (sb !== null && sb > 0) {
        setbackEntries.push({ geom: polys, props: p, distM: sb });
      }
    }
  }

  const features: Envelope3DFeature[] = [];
  let totalFootprintM2 = 0;
  let totalVolumeM3 = 0;

  for (const af of anvFeats) {
    const aprops = af.properties;
    const primarBet = String(aprops.primar_beteckning ?? aprops.beteckning ?? '').trim();
    const anvForm = String(aprops.anvandningsform ?? '').trim();
    const anvUuid = String(aprops.objekt_uuid ?? '');
    const baseCode = primarBet.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();

    if (anvForm !== 'Kvartersmark' && !BUILDABLE_KVARTERSMARK_CODES.has(baseCode)) continue;
    if (anvForm === 'Allmän plats' || anvForm === 'Vattenområde') continue;

    const anvPolys = extractPolygons2D(af.geometry);
    if (anvPolys.length === 0) continue;

    const vRange = getVerticalRange(aprops);
    const zoneSampleGroundZ = resolveGroundZ(anvPolys[0], heightPoints, defaultGroundZ);

    // Vertically delimited volume entirely at or below ground (e.g. underground garage -6..0 m):
    // emit ONLY `under_mark` so shadows.ts & sunHours.ts never treat it as an above-ground shadow-caster.
    if (vRange.max !== null && vRange.max <= zoneSampleGroundZ) {
      if (includeUnderMark) {
        for (const up of anvPolys) {
          const uArea = polygonArea2D(up);
          if (uArea <= 1e-3) continue;
          const groundZ = resolveGroundZ(up, heightPoints, defaultGroundZ);
          if (vRange.max > groundZ) continue;
          const baseZ =
            vRange.min !== null
              ? Math.min(vRange.min, vRange.max - 0.2)
              : vRange.max - DEFAULT_UNDER_MARK_DEPTH_M;
          const topZ = vRange.max;
          const extrusion = Math.max(0.2, topZ - baseZ);
          features.push({
            fid: null,
            geometry: asMultiPolygonZ([stripZPolygon(up, 0.0)]),
            properties: {
              objekt_uuid: makeUuid(),
              source_anvandning_uuid: anvUuid,
              primar_beteckning: primarBet,
              part_type: 'under_mark',
              base_z_m: roundDecimals(baseZ, 3),
              top_z_m: roundDecimals(topZ, 3),
              extrusion_m: roundDecimals(extrusion, 3),
              ground_z_rh2000: roundDecimals(groundZ, 3),
              max_height_m: roundDecimals(extrusion, 3),
              height_basis: 'under_mark',
              max_bya_m2: roundDecimals(uArea, 2),
              footprint_area_m2: roundDecimals(uArea, 2),
              roof_type: 'platt',
              roof_pitch_deg: 0.0,
              facade_color_hex: '#7A8C99',
              facade_material: 'underbyggnad / garage',
              roof_color_hex: '#6B7C88',
              roof_material: 'bjälklag',
              render_color_hex: '#7A8C99',
              opacity: 0.55,
              f_provisions_summary: `Underjordisk anläggning (${roundDecimals(baseZ, 1)}..${roundDecimals(topZ, 1)} m).`,
            },
          });
        }
      }
      continue;
    }

    const prickUnion = unionPolygons(
      prickEntries.filter((e) => verticalBoundsOverlap(aprops, e.props)).flatMap((e) => e.geom),
    );
    const matchingKorsEntries = korsEntries.filter((k) => verticalBoundsOverlap(aprops, k.props));
    const korsUnion = unionPolygons(matchingKorsEntries.flatMap((k) => k.geom));
    const underPolys = underEntries
      .filter((u) => verticalBoundsOverlap(aprops, u.props))
      .flatMap((u) => u.geom);
    const underUnion = unionPolygons(underPolys);
    const exclusionUnion = unionPolygons([...prickUnion, ...underUnion, ...korsUnion]);

    const parentArea = Math.max(multiPolygonArea2D(anvPolys), 1e-6);
    let buildableZones = differencePolygons(anvPolys, exclusionUnion);

    if (prickUnion.length === 0) {
      for (const sb of setbackEntries) {
        if (!verticalBoundsOverlap(aprops, sb.props)) continue;
        if (intersectPolygons(anvPolys, sb.geom).length > 0) {
          const inset = buildableZones.flatMap((p) => bufferPolygon2D(p, -sb.distM));
          if (inset.length > 0) buildableZones = inset;
        }
      }
    }

    const zoneELimits: Array<readonly [number, string]> = [];
    for (const ee of eEntries) {
      if (!verticalBoundsOverlap(aprops, ee.props)) continue;
      const inter = intersectPolygons(anvPolys, ee.geom);
      if (multiPolygonArea2D(inter) > 1e-3) {
        const [eVal, eKind] = parseEProvisionLimit(String(ee.props.formulering ?? ''));
        if (eVal !== null) zoneELimits.push([eVal, eKind]);
      }
    }

    const zoneHProps: FeatureProperties[] = [];
    for (const he of hEntries) {
      if (!verticalBoundsOverlap(aprops, he.props)) continue;
      if (multiPolygonArea2D(intersectPolygons(anvPolys, he.geom)) > 1e-3) {
        zoneHProps.push(he.props);
      }
    }

    const zoneFTexts: string[] = [];
    for (const fe of fEntries) {
      if (!verticalBoundsOverlap(aprops, fe.props)) continue;
      if (multiPolygonArea2D(intersectPolygons(anvPolys, fe.geom)) > 1e-3) {
        const ft = String(fe.props.formulering ?? '').trim();
        if (ft) zoneFTexts.push(ft);
      }
    }

    const fStyle = parseFProvisions(zoneFTexts, primarBet || 'B');
    const buildableTotalArea = multiPolygonArea2D(buildableZones);

    for (const bPoly of buildableZones) {
      const zoneArea = polygonArea2D(bPoly);
      if (zoneArea <= 1e-3) continue;
      const share = buildableTotalArea > 1e-6 ? zoneArea / buildableTotalArea : 1.0;

      const groundZ = resolveGroundZ(bPoly, heightPoints, defaultGroundZ);
      const [, , initialMaxHM] = resolveZoneHeightAndRoof(
        bPoly,
        zoneHProps,
        fStyle,
        groundZ,
        defaultFloorHeightM,
        vRange,
      );

      let maxByaM2: number | null = null;
      for (const [eVal, eKind] of zoneELimits) {
        let cap: number;
        if (eKind === 'bya_m2') {
          cap = eVal * share;
        } else if (eKind === 'bya_pct') {
          cap = parentArea * (eVal / 100.0) * share;
        } else if (eKind === 'bta_m2') {
          const estFloors = Math.max(1, Math.floor(initialMaxHM / defaultFloorHeightM));
          cap = (eVal / estFloors) * share;
        } else if (eKind === 'bta_pct') {
          const estFloors = Math.max(1, Math.floor(initialMaxHM / defaultFloorHeightM));
          cap = ((parentArea * (eVal / 100.0)) / estFloors) * share;
        } else {
          continue;
        }
        if (maxByaM2 === null || cap < maxByaM2) maxByaM2 = cap;
      }

      let finalPoly = bPoly;
      if (maxByaM2 !== null && polygonArea2D(finalPoly) > maxByaM2) {
        finalPoly = shrinkToTargetArea(finalPoly, maxByaM2);
      }

      const fpArea = polygonArea2D(finalPoly);
      if (fpArea <= 1e-3) continue;

      const [eavesZ, ridgeZ, maxHM, hBasis, pitch, baseZ] = resolveZoneHeightAndRoof(
        finalPoly,
        zoneHProps,
        fStyle,
        groundZ,
        defaultFloorHeightM,
        vRange,
      );

      const isFlatCap = fStyle.roofType === 'platt' || ridgeZ <= eavesZ + 1e-4;
      let capH = 0.0;
      let facadeTopZ = eavesZ;
      let facadeExtrusion = Math.max(0.2, eavesZ - baseZ);
      if (isFlatCap) {
        capH = Math.min(0.25, Math.max(0.05, (ridgeZ - baseZ) * 0.2));
        facadeTopZ = ridgeZ - capH;
        facadeExtrusion = Math.max(0.2, facadeTopZ - baseZ);
      }

      totalFootprintM2 += fpArea;
      totalVolumeM3 += fpArea * (facadeExtrusion + capH + 0.5 * Math.max(0.0, ridgeZ - eavesZ));

      const fSummary = buildFSummary(fStyle);
      const commonMeta = {
        source_anvandning_uuid: anvUuid,
        primar_beteckning: primarBet,
        ground_z_rh2000: roundDecimals(groundZ, 3),
        max_height_m: roundDecimals(maxHM, 3),
        height_basis: hBasis,
        max_bya_m2: maxByaM2 !== null ? roundDecimals(maxByaM2, 2) : roundDecimals(fpArea, 2),
        footprint_area_m2: roundDecimals(fpArea, 2),
        roof_type: fStyle.roofType,
        roof_pitch_deg: roundDecimals(pitch, 2),
        facade_color_hex: fStyle.facadeColorHex,
        facade_material: fStyle.facadeMaterial,
        roof_color_hex: fStyle.roofColorHex,
        roof_material: fStyle.roofMaterial,
        f_provisions_summary: fSummary,
      };

      // 1. Facade MultiPolygonZ (Z = 0.0 to avoid double elevation in 3D extrusion)
      const facadeGeom = asMultiPolygonZ([stripZPolygon(finalPoly, 0.0)]);
      features.push({
        fid: null,
        geometry: facadeGeom,
        properties: {
          ...commonMeta,
          objekt_uuid: makeUuid(),
          part_type: 'facade',
          base_z_m: roundDecimals(baseZ, 3),
          top_z_m: roundDecimals(facadeTopZ, 3),
          extrusion_m: roundDecimals(facadeExtrusion, 3),
          render_color_hex: fStyle.facadeColorHex,
          opacity: 1.0,
        },
      });

      // 2. Roof MultiPolygonZ
      if (isFlatCap) {
        const roofFaces = buildFlatRoofCap3d(finalPoly, facadeTopZ, ridgeZ);
        features.push({
          fid: null,
          geometry: asMultiPolygonZ(roofFaces),
          properties: {
            ...commonMeta,
            objekt_uuid: makeUuid(),
            part_type: 'roof',
            base_z_m: 0.0,
            top_z_m: roundDecimals(ridgeZ, 3),
            extrusion_m: 0.0,
            render_color_hex: fStyle.roofColorHex,
            opacity: 1.0,
          },
        });
      } else {
        const roofFaces = buildRoofFaces3d(finalPoly, fStyle.roofType, eavesZ, ridgeZ);
        features.push({
          fid: null,
          geometry: asMultiPolygonZ(roofFaces),
          properties: {
            ...commonMeta,
            objekt_uuid: makeUuid(),
            part_type: 'roof',
            base_z_m: 0.0,
            top_z_m: roundDecimals(ridgeZ, 3),
            extrusion_m: 0.0,
            render_color_hex: fStyle.roofColorHex,
            opacity: 1.0,
          },
        });

        if (
          includeGables &&
          (fStyle.roofType === 'sadeltak' ||
            (finalPoly.length > 1 && fStyle.roofType === 'pulpettak'))
        ) {
          const gableWalls =
            finalPoly.length > 1 && fStyle.roofType === 'pulpettak'
              ? buildCourtyardPulpettakWalls3d(finalPoly, eavesZ, ridgeZ)
              : buildGableEndWalls3d(finalPoly, eavesZ, ridgeZ);
          if (gableWalls.length > 0) {
            features.push({
              fid: null,
              geometry: asMultiPolygonZ(gableWalls),
              properties: {
                ...commonMeta,
                objekt_uuid: makeUuid(),
                part_type: 'gable',
                base_z_m: 0.0,
                top_z_m: roundDecimals(ridgeZ, 3),
                extrusion_m: 0.0,
                render_color_hex: fStyle.facadeColorHex,
                opacity: 1.0,
              },
            });
          }
        }
      }
    }

    // Korsmark accessory buildings (capped at DEFAULT_KORSMARK_HEIGHT_M unless explicit h-provision)
    for (const ke of matchingKorsEntries) {
      let kInter = intersectPolygons(ke.geom, anvPolys);
      if (prickUnion.length > 0) {
        kInter = differencePolygons(kInter, prickUnion);
      }
      for (const kp of kInter) {
        const kArea = polygonArea2D(kp);
        if (kArea <= 1e-3) continue;
        const groundZ = resolveGroundZ(kp, heightPoints, defaultGroundZ);
        const kBaseZ = vRange.min ?? groundZ;

        let kHeight = DEFAULT_KORSMARK_HEIGHT_M;
        let kBasis = 'default';
        for (const he of hEntries) {
          if (!verticalBoundsOverlap(aprops, he.props) || !verticalBoundsOverlap(ke.props, he.props)) {
            continue;
          }
          if (he.totalArea <= 1.2 * ke.totalArea) {
            const interArea = multiPolygonArea2D(intersectPolygons(he.geom, [kp]));
            if (interArea > 0.5 * kArea) {
              const [val, basis, isAbs] = parseHProvisionHeight(
                String(he.props.formulering ?? ''),
              );
              if (val !== null) {
                kBasis = basis;
                if (basis === 'vaningar') {
                  kHeight = Math.max(1.0, val) * defaultFloorHeightM;
                } else if (isAbs) {
                  kHeight = Math.max(0.5, val - kBaseZ);
                } else {
                  kHeight = Math.max(0.5, val);
                }
              }
              break;
            }
          }
        }
        if (vRange.max !== null && kBaseZ + kHeight > vRange.max) {
          kHeight = Math.max(0.2, vRange.max - kBaseZ);
        }

        totalFootprintM2 += kArea;
        totalVolumeM3 += kArea * kHeight;
        features.push({
          fid: null,
          geometry: asMultiPolygonZ([stripZPolygon(kp, 0.0)]),
          properties: {
            objekt_uuid: makeUuid(),
            source_anvandning_uuid: anvUuid,
            primar_beteckning: primarBet,
            part_type: 'korsmark_accessory',
            base_z_m: roundDecimals(kBaseZ, 3),
            top_z_m: roundDecimals(kBaseZ + kHeight, 3),
            extrusion_m: roundDecimals(kHeight, 3),
            ground_z_rh2000: roundDecimals(groundZ, 3),
            max_height_m: roundDecimals(kHeight, 3),
            height_basis: kBasis,
            max_bya_m2: roundDecimals(kArea, 2),
            footprint_area_m2: roundDecimals(kArea, 2),
            roof_type: 'platt',
            roof_pitch_deg: 0.0,
            facade_color_hex: '#D4CFC4',
            facade_material: 'komplementbyggnad',
            roof_color_hex: '#9FA3A7',
            roof_material: 'platt tak',
            render_color_hex: '#D4CFC4',
            opacity: 0.9,
            f_provisions_summary: 'Endast komplementbyggnad (korsmark)',
          },
        });
      }
    }

    // Under-mark volumes (garages / källarvåning)
    if (includeUnderMark && underPolys.length > 0) {
      const underZones = intersectPolygons(underPolys, anvPolys);
      for (const up of underZones) {
        const uArea = polygonArea2D(up);
        if (uArea <= 1e-3) continue;
        const groundZ = resolveGroundZ(up, heightPoints, defaultGroundZ);
        features.push({
          fid: null,
          geometry: asMultiPolygonZ([stripZPolygon(up, 0.0)]),
          properties: {
            objekt_uuid: makeUuid(),
            source_anvandning_uuid: anvUuid,
            primar_beteckning: primarBet,
            part_type: 'under_mark',
            base_z_m: roundDecimals(groundZ - DEFAULT_UNDER_MARK_DEPTH_M, 3),
            top_z_m: roundDecimals(groundZ, 3),
            extrusion_m: DEFAULT_UNDER_MARK_DEPTH_M,
            ground_z_rh2000: roundDecimals(groundZ, 3),
            max_height_m: DEFAULT_UNDER_MARK_DEPTH_M,
            height_basis: 'under_mark',
            max_bya_m2: roundDecimals(uArea, 2),
            footprint_area_m2: roundDecimals(uArea, 2),
            roof_type: 'platt',
            roof_pitch_deg: 0.0,
            facade_color_hex: '#7A8C99',
            facade_material: 'underbyggnad / garage',
            roof_color_hex: '#6B7C88',
            roof_material: 'bjälklag',
            render_color_hex: '#7A8C99',
            opacity: 0.55,
            f_provisions_summary: 'Underjordisk anläggning (4,0 m under mark).',
          },
        });
      }
    }
  }

  return {
    features,
    featureCount: features.length,
    totalFootprintM2: roundDecimals(totalFootprintM2, 2),
    totalVolumeM3: roundDecimals(totalVolumeM3, 1),
  };
}
