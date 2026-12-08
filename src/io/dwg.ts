/**
 * Offline binary DWG parser & Stockholm Grundkarta classifier for Planverktyget (F8).
 *
 * Powered by GNU LibreDWG WASM (`@mlightcad/libredwg-web`, GPL-3.0) instantiated 100 %
 * offline via `createModule({ wasmBinary, print: () => {}, printErr: () => {} })` +
 * `LibreDwg.createByWasmInstance(wasmInstance)` with zero network calls (`fetch` / `locateFile`).
 *
 * Reuses Stockholm Grundkarta classification (`classifyDxfLayerToGrundkarta`), adaptive curve
 * tessellation (`arcSteps`, `bulgedPoints`, `evaluateBSpline` with `DEFAULT_ARC_MAX_SAGITTA_M = 0.005 m`
 * and preserved arc metadata) from `src/io/dxf.ts` and SWEREF 99 / RT 90 reprojection from
 * `src/engine/sweref.ts`.
 */

import {
  createModule,
  Dwg_File_Type,
  LibreDwg,
  type Dwg3dFaceEntity,
  type DwgArcEdge,
  type DwgArcEntity,
  type DwgBlockRecordTableEntry,
  type DwgBoundaryPath,
  type DwgCircleEntity,
  type DwgDatabase,
  type DwgEdgeBoundaryPath,
  type DwgEllipseEdge,
  type DwgEllipseEntity,
  type DwgEntity,
  type DwgHatchEntity,
  type DwgInsertEntity,
  type DwgLineEdge,
  type DwgLineEntity,
  type DwgLWPolylineEntity,
  type DwgMTextEntity,
  type DwgPoint2D,
  type DwgPointEntity,
  type DwgPolyline2dEntity,
  type DwgPolyline3dEntity,
  type DwgPolylineBoundaryPath,
  type DwgSolidEntity,
  type DwgSplineEdge,
  type DwgSplineEntity,
  type DwgTextEntity,
  type LibreDwgEx,
  type DwgBoundaryPathEdge,
} from '@mlightcad/libredwg-web';
import { OCS_ENTITY_TYPES, ocsTransform, type ExtrusionLike, type OcsTransform } from '../engine/ocs';
import { transformCoord } from '../engine/sweref';
import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  Ring2D,
} from '../engine/types';
import {
  arcSteps,
  bulgedPoints,
  classifyDxfLayerToGrundkarta,
  DEFAULT_ARC_MAX_SAGITTA_M,
  evaluateBSpline,
  GRUNDKARTA_GROUP_TABLES,
  type DxfParseOptions,
  type GrundkartaGroupTable,
  type GrundkartaImportResult,
  type GrundkartaLayerImportSummary,
} from './dxf';

export class DwgParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DwgParseError';
  }
}

const TWO_PI = Math.PI * 2;
const RAD_TO_DEG = 180 / Math.PI;
const MAX_INSERT_DEPTH = 16;

// LibreDWG LWPOLYLINE flag bitmasks (binary DWG format)
const LWPOLYLINE_FLAG_HAS_ELEVATION = 0x008;
const LWPOLYLINE_FLAG_CLOSED = 0x200;

// Classic POLYLINE2D / POLYLINE3D flag bitmasks
const POLYLINE_FLAG_CLOSED = 0x01;
const POLYLINE_FLAG_POLYGON_MESH = 0x10;
const POLYLINE_FLAG_POLYFACE_MESH = 0x40;

/**
 * Detects whether a byte buffer starts with an AutoCAD binary DWG version header
 * (`AC10xx`, e.g. `AC1009`..`AC1032`).
 */
export function isDwgBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 6) return false;
  return (
    bytes[0] === 0x41 && // 'A'
    bytes[1] === 0x43 && // 'C'
    bytes[2] === 0x31 && // '1'
    bytes[3] === 0x30 && // '0'
    bytes[4] >= 0x30 &&
    bytes[4] <= 0x39 &&
    bytes[5] >= 0x30 &&
    bytes[5] <= 0x39
  );
}

// ---------------------------------------------------------------------------
// Offline LibreDWG WASM Module Lifecycle (cached per worker/thread, no leaks)
// ---------------------------------------------------------------------------

interface CachedLibreDwg {
  readonly byteLength: number;
  readonly promise: Promise<LibreDwgEx>;
}

let cachedLibreDwg: CachedLibreDwg | null = null;

function initLibreDwgWithWasm(libredwgWasmBytes: Uint8Array): Promise<LibreDwgEx> {
  if (cachedLibreDwg && cachedLibreDwg.byteLength === libredwgWasmBytes.byteLength) {
    return cachedLibreDwg.promise;
  }
  const wasmCopy = new Uint8Array(libredwgWasmBytes.byteLength);
  wasmCopy.set(libredwgWasmBytes);

  const promise = (async (): Promise<LibreDwgEx> => {
    const wasmInstance = await createModule({
      wasmBinary: wasmCopy,
      print: () => {},
      printErr: () => {},
    });
    return LibreDwg.createByWasmInstance(wasmInstance);
  })();

  cachedLibreDwg = { byteLength: libredwgWasmBytes.byteLength, promise };
  promise.catch(() => {
    if (cachedLibreDwg?.promise === promise) {
      cachedLibreDwg = null;
    }
  });
  return promise;
}

// ---------------------------------------------------------------------------
// Geometry & Text Helpers
// ---------------------------------------------------------------------------

interface DecodedItem {
  readonly dxfLayer: string;
  readonly geometry: EngineGeometry;
  readonly isArea: boolean;
  readonly properties: FeatureProperties;
}

function isFinitePoint2D<P extends DwgPoint2D>(pt: P | undefined | null): pt is P {
  return pt !== null && pt !== undefined && Number.isFinite(pt.x) && Number.isFinite(pt.y);
}

function closeRing(ring: readonly Coord2D[]): Ring2D {
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return [...ring];
  return [...ring, [first[0], first[1]]];
}

function openRing(ring: readonly Coord2D[]): Coord2D[] {
  if (ring.length <= 1) return [...ring];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring.slice(0, -1);
  return [...ring];
}

function dedupeSequential(points: readonly Coord2D[]): Coord2D[] {
  const out: Coord2D[] = [];
  for (const pt of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 1e-9) {
      out.push(pt);
    }
  }
  return out;
}

function sweepRadOf(startRad: number, endRad: number): number {
  const sweep = (((endRad - startRad) % TWO_PI) + TWO_PI) % TWO_PI;
  return sweep === 0 && Math.abs(endRad - startRad) > 1e-12 ? TWO_PI : sweep;
}

function normalizeDeg(deg: number): number {
  const rounded = Math.round(deg * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundElevationM(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

function arcPointsRad(
  cx: number,
  cy: number,
  radius: number,
  startRad: number,
  sweepRad: number,
  sagitta: number,
): Coord2D[] {
  const steps = arcSteps(sweepRad, radius, sagitta);
  const points: Coord2D[] = [];
  for (let at = 0; at <= steps; at += 1) {
    const angle = startRad + (sweepRad * at) / steps;
    const x = cx + radius * Math.cos(angle);
    const y = cy + radius * Math.sin(angle);
    points.push([x, y]);
  }
  return points;
}

function ellipsePointsRad(
  cx: number,
  cy: number,
  majorX: number,
  majorY: number,
  ratio: number,
  startRad: number,
  endRad: number,
  ccw: boolean,
  sagitta: number,
): Coord2D[] {
  const majorLen = Math.hypot(majorX, majorY);
  if (!(majorLen > 0) || !Number.isFinite(ratio)) return [];
  const rawSweep = sweepRadOf(startRad, endRad);
  const sweep = rawSweep > 0 ? rawSweep : TWO_PI;
  const effectiveRadius = Math.max(majorLen, majorLen * Math.abs(ratio));
  const steps = arcSteps(sweep, effectiveRadius, sagitta);
  const from = ccw ? startRad : -startRad;
  const dir = ccw ? 1 : -1;
  const points: Coord2D[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const ang = from + (dir * sweep * step) / steps;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    points.push([
      cx + majorX * c - majorY * ratio * s,
      cy + majorY * c + majorX * ratio * s,
    ]);
  }
  return points;
}

function cleanCadText(raw: string): string {
  const s = raw
    .replace(/%%d/gi, '°')
    .replace(/%%p/gi, '±')
    .replace(/%%c/gi, 'Ø')
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\P/gi, ' ')
    .replace(/\\~/g, ' ')
    .replace(/\\S([^;^#]*)[\^/#]([^;]*);/g, '$1/$2')
    .replace(/\\[fFhHwWcCaAqQtTpP][^;]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\\\/g, '\\')
    .replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

function transformPt(
  pt: Coord2D,
  basePt: Coord2D,
  insPt: Coord2D,
  sx: number,
  sy: number,
  rotRad: number,
): Coord2D {
  const dx = (pt[0] - basePt[0]) * sx;
  const dy = (pt[1] - basePt[1]) * sy;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  return [insPt[0] + dx * cosR - dy * sinR, insPt[1] + dx * sinR + dy * cosR];
}

function transformGeometry(
  geom: EngineGeometry,
  mapFn: (pt: Coord2D) => Coord2D,
): EngineGeometry {
  switch (geom.type) {
    case 'Point':
      return { type: 'Point', coordinates: mapFn([geom.coordinates[0], geom.coordinates[1]]) };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) => line.map((c) => mapFn([c[0], c[1]]))),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((c) => mapFn([c[0], c[1]]))),
        ),
      };
    default:
      return geom;
  }
}

// ---------------------------------------------------------------------------
// HATCH Boundary Extraction & Ring Nesting
// ---------------------------------------------------------------------------

function ringSignedArea(ring: readonly Coord2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function pointInRing(pt: Coord2D, ring: readonly Coord2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function nestHatchRings(rings: readonly Coord2D[][]): Coord2D[][][] {
  if (rings.length === 0) return [];
  if (rings.length === 1) return [[rings[0]]];
  const ordered = [...rings].sort(
    (a, b) => Math.abs(ringSignedArea(b)) - Math.abs(ringSignedArea(a)),
  );
  const parent = new Array<number>(ordered.length).fill(-1);
  for (let i = 1; i < ordered.length; i += 1) {
    const probe = ordered[i][0];
    for (let j = i - 1; j >= 0; j -= 1) {
      if (pointInRing(probe, ordered[j])) {
        parent[i] = j;
        break;
      }
    }
  }
  const depth = (idx: number): number => {
    let d = 0;
    let cur = parent[idx];
    while (cur >= 0) {
      d += 1;
      cur = parent[cur];
    }
    return d;
  };
  const polys: Coord2D[][][] = [];
  const polyIndexByOuter = new Map<number, number>();
  for (let i = 0; i < ordered.length; i += 1) {
    const d = depth(i);
    if (d % 2 === 0) {
      polyIndexByOuter.set(i, polys.length);
      polys.push([ordered[i]]);
    } else {
      const pIdx = polyIndexByOuter.get(parent[i]);
      if (pIdx !== undefined) {
        polys[pIdx].push(ordered[i]);
      }
    }
  }
  return polys;
}

function isPolylineBoundaryPath(path: DwgBoundaryPath): path is DwgPolylineBoundaryPath {
  return 'vertices' in path;
}

function extractHatchAreas(ent: DwgHatchEntity, sagitta: number): Coord2D[][][] {
  const paths = ent.boundaryPaths ?? [];
  const rings: Coord2D[][] = [];

  for (const bPath of paths) {
    let ring: Coord2D[] = [];
    if (isPolylineBoundaryPath(bPath)) {
      const verts: { at: Coord2D; bulge: number }[] = [];
      for (const v of bPath.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        verts.push({
          at: [v.x, v.y],
          bulge: bPath.hasBulge && Number.isFinite(v.bulge) ? v.bulge : 0,
        });
      }
      if (verts.length >= 2) {
        ring = bulgedPoints(verts, true, sagitta);
      }
    } else {
      const edgePath = bPath as DwgEdgeBoundaryPath<DwgBoundaryPathEdge>;
      const pts: Coord2D[] = [];
      const addPart = (part: readonly Coord2D[]): void => {
        for (const pt of part) {
          const last = pts[pts.length - 1];
          if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 1e-9) {
            pts.push(pt);
          }
        }
      };

      for (const edge of edgePath.edges ?? []) {
        if (edge.type === 1) {
          const le = edge as DwgLineEdge;
          if (isFinitePoint2D(le.start) && isFinitePoint2D(le.end)) {
            addPart([
              [le.start.x, le.start.y],
              [le.end.x, le.end.y],
            ]);
          }
        } else if (edge.type === 2) {
          const ae = edge as DwgArcEdge;
          if (isFinitePoint2D(ae.center) && Number.isFinite(ae.radius) && ae.radius > 0) {
            const ccw = ae.isCCW === undefined ? true : Boolean(ae.isCCW);
            const start = Number.isFinite(ae.startAngle) ? ae.startAngle : 0;
            const end = Number.isFinite(ae.endAngle) ? ae.endAngle : TWO_PI;
            const sweep = sweepRadOf(start, end) || TWO_PI;
            const from = ccw ? start : -start;
            const dir = ccw ? 1 : -1;
            const steps = arcSteps(sweep, ae.radius, sagitta);
            const part: Coord2D[] = [];
            for (let s = 0; s <= steps; s += 1) {
              const ang = from + (dir * sweep * s) / steps;
              part.push([
                ae.center.x + ae.radius * Math.cos(ang),
                ae.center.y + ae.radius * Math.sin(ang),
              ]);
            }
            addPart(part);
          }
        } else if (edge.type === 3) {
          const ee = edge as DwgEllipseEdge;
          if (isFinitePoint2D(ee.center) && isFinitePoint2D(ee.end)) {
            const ccw = ee.isCCW === undefined ? true : Boolean(ee.isCCW);
            const start = Number.isFinite(ee.startAngle) ? ee.startAngle : 0;
            const end = Number.isFinite(ee.endAngle) ? ee.endAngle : TWO_PI;
            const ratio = Number.isFinite(ee.lengthOfMinorAxis) ? ee.lengthOfMinorAxis : 1;
            addPart(
              ellipsePointsRad(
                ee.center.x,
                ee.center.y,
                ee.end.x,
                ee.end.y,
                ratio,
                start,
                end,
                ccw,
                sagitta,
              ),
            );
          }
        } else if (edge.type === 4) {
          const se = edge as DwgSplineEdge;
          const fitPts = (se.fitDatum ?? [])
            .filter(isFinitePoint2D)
            .map((p): Coord2D => [p.x, p.y]);
          if (fitPts.length >= 2) {
            addPart(fitPts);
          } else {
            const ctrlPts: Coord2D[] = [];
            const weights: number[] = [];
            for (const cp of se.controlPoints ?? []) {
              if (!isFinitePoint2D(cp)) continue;
              ctrlPts.push([cp.x, cp.y]);
              weights.push(
                cp.weight !== undefined && Number.isFinite(cp.weight) && cp.weight > 0
                  ? cp.weight
                  : 1,
              );
            }
            const knots = (se.knots ?? []).filter(Number.isFinite);
            const hasWeights = weights.some((w) => w !== 1);
            addPart(
              evaluateBSpline(
                ctrlPts,
                se.degree || 3,
                knots,
                hasWeights ? weights : undefined,
                sagitta,
              ),
            );
          }
        }
      }
      ring = pts;
    }

    const open = openRing(ring);
    if (open.length >= 3) {
      rings.push(open);
    }
  }

  return nestHatchRings(rings);
}

// ---------------------------------------------------------------------------
// Entity Decoder (supports recursive INSERT block expansion up to depth 16)
// ---------------------------------------------------------------------------

interface OcsCarrier {
  readonly extrusionDirection?: ExtrusionLike;
  readonly elevation?: number | { readonly x?: number; readonly y?: number; readonly z?: number };
  readonly center?: { readonly z?: number };
  readonly insertionPoint?: { readonly z?: number };
  readonly startPoint?: { readonly z?: number };
  readonly corner1?: { readonly z?: number };
  readonly vertices?: readonly { readonly z?: number }[];
}

function ocsElevationOfDwg(ent: OcsCarrier): number {
  const elevVal =
    typeof ent.elevation === 'number'
      ? ent.elevation
      : ent.elevation && typeof ent.elevation === 'object'
        ? ent.elevation.z
        : undefined;
  const candidates = [
    elevVal,
    ent.center?.z,
    ent.insertionPoint?.z,
    ent.startPoint?.z,
    ent.corner1?.z,
    ent.vertices?.[0]?.z,
  ];
  for (const v of candidates) if (typeof v === 'number' && Number.isFinite(v)) return v;
  return 0;
}

function mapOcsItemDwg(item: DecodedItem, ocs: OcsTransform, z: number): DecodedItem {
  const properties = { ...item.properties };
  if (ocs.tilted) {
    if ('elevation' in properties) properties.elevation = null;
    if ('hojd' in properties) properties.hojd = null;
  } else {
    const wcsHeight = roundElevationM(ocs.wcsZ(0, 0, z));
    if ('elevation' in properties && properties.elevation !== null) properties.elevation = wcsHeight;
    if ('hojd' in properties && properties.hojd !== null) properties.hojd = String(wcsHeight);
  }
  if (ocs.flipped && typeof properties.rotation_deg === 'number') {
    properties.rotation_deg = normalizeDeg(180 - properties.rotation_deg);
  }
  return {
    ...item,
    geometry: transformGeometry(item.geometry, (pt) => ocs.toWcs(pt[0], pt[1], z)),
    properties,
  };
}

/**
 * Decodes one entity and maps OCS coordinates to WCS when the entity has a non-default
 * extrusion: mirrored (0,0,-1) or tilted planes. Geometry is built in OCS first and
 * mapped uniformly via `ocs.toWcs(x, y, z)`.
 */
function decodeDwgEntity(
  ent: DwgEntity,
  blocks: ReadonlyMap<string, DwgBlockRecordTableEntry>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const carrier = ent as unknown as OcsCarrier;
  const ocs = OCS_ENTITY_TYPES.has(ent.type) ? ocsTransform(carrier.extrusionDirection) : null;
  if (!ocs) {
    return decodeDwgEntityPlanar(
      ent,
      blocks,
      sagitta,
      inheritedLayer,
      onSkip,
      depth,
      visitedBlocks,
    );
  }
  const planar = { ...ent, extrusionDirection: undefined } as unknown as DwgEntity;
  const z = ocsElevationOfDwg(carrier);
  return decodeDwgEntityPlanar(
    planar,
    blocks,
    sagitta,
    inheritedLayer,
    onSkip,
    depth,
    visitedBlocks,
  ).map((item) => mapOcsItemDwg(item, ocs, z));
}

function decodeDwgEntityPlanar(
  ent: DwgEntity,
  blocks: ReadonlyMap<string, DwgBlockRecordTableEntry>,
  sagitta: number,
  inheritedLayer: string | undefined,
  onSkip: () => void,
  depth = 0,
  visitedBlocks: ReadonlySet<string> = new Set(),
): DecodedItem[] {
  const rawLayer = ent.layer && ent.layer.trim() !== '' ? ent.layer : '0';
  const dxfLayer = rawLayer === '0' && inheritedLayer ? inheritedLayer : rawLayer;

  switch (ent.type) {
    case 'POINT': {
      const pEnt = ent as DwgPointEntity;
      if (!isFinitePoint2D(pEnt.position)) {
        onSkip();
        return [];
      }
      const rotDeg =
        Number.isFinite(pEnt.angle) && pEnt.angle !== 0 ? pEnt.angle * RAD_TO_DEG : null;
      return [
        {
          dxfLayer,
          geometry: { type: 'Point', coordinates: [pEnt.position.x, pEnt.position.y] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'POINT',
            rotation_deg: rotDeg,
          },
        },
      ];
    }

    case 'TEXT': {
      const tEnt = ent as DwgTextEntity;
      const hasAlign =
        (tEnt.halign !== 0 || tEnt.valign !== 0) &&
        isFinitePoint2D(tEnt.endPoint) &&
        (tEnt.endPoint.x !== 0 || tEnt.endPoint.y !== 0);
      const chosen = hasAlign ? tEnt.endPoint : tEnt.startPoint;
      if (!isFinitePoint2D(chosen)) {
        onSkip();
        return [];
      }
      const text = cleanCadText(tEnt.text ?? '');
      const heightM = Number.isFinite(tEnt.textHeight) ? tEnt.textHeight : null;
      const rotDeg = Number.isFinite(tEnt.rotation) ? normalizeDeg(tEnt.rotation * RAD_TO_DEG) : 0;
      return [
        {
          dxfLayer,
          geometry: { type: 'Point', coordinates: [chosen.x, chosen.y] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'TEXT',
            text,
            text_height_m: heightM,
            rotation_deg: rotDeg,
          },
        },
      ];
    }

    case 'MTEXT': {
      const mEnt = ent as DwgMTextEntity;
      if (!isFinitePoint2D(mEnt.insertionPoint)) {
        onSkip();
        return [];
      }
      const text = cleanCadText(mEnt.text ?? '');
      const heightM = Number.isFinite(mEnt.textHeight) ? mEnt.textHeight : null;
      let rotDeg = 0;
      if (
        mEnt.direction &&
        Number.isFinite(mEnt.direction.x) &&
        Number.isFinite(mEnt.direction.y) &&
        Math.hypot(mEnt.direction.x, mEnt.direction.y) > 1e-9
      ) {
        rotDeg = normalizeDeg(Math.atan2(mEnt.direction.y, mEnt.direction.x) * RAD_TO_DEG);
      } else {
        if (Number.isFinite(mEnt.rotation)) {
          rotDeg = normalizeDeg(mEnt.rotation * RAD_TO_DEG);
        }
        const mtextOcs = ocsTransform((mEnt as unknown as OcsCarrier).extrusionDirection);
        if (mtextOcs?.flipped) {
          rotDeg = normalizeDeg(180 - rotDeg);
        }
      }
      return [
        {
          dxfLayer,
          geometry: {
            type: 'Point',
            coordinates: [mEnt.insertionPoint.x, mEnt.insertionPoint.y],
          },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'MTEXT',
            text,
            text_height_m: heightM,
            rotation_deg: rotDeg,
          },
        },
      ];
    }

    case 'INSERT': {
      const iEnt = ent as DwgInsertEntity;
      if (!isFinitePoint2D(iEnt.insertionPoint)) {
        onSkip();
        return [];
      }
      const insPt: Coord2D = [iEnt.insertionPoint.x, iEnt.insertionPoint.y];
      const blockName = iEnt.name ?? '';
      const blockKey = blockName.toUpperCase();
      const sx = Number.isFinite(iEnt.xScale) && iEnt.xScale !== 0 ? iEnt.xScale : 1;
      const sy = Number.isFinite(iEnt.yScale) && iEnt.yScale !== 0 ? iEnt.yScale : 1;
      const rotRad = Number.isFinite(iEnt.rotation) ? iEnt.rotation : 0;
      const rotDeg = normalizeDeg(rotRad * RAD_TO_DEG);
      const cols = Math.max(1, Math.trunc(Number.isFinite(iEnt.columnCount) ? iEnt.columnCount : 1));
      const rows = Math.max(1, Math.trunc(Number.isFinite(iEnt.rowCount) ? iEnt.rowCount : 1));
      const colSp = Number.isFinite(iEnt.columnSpacing) ? iEnt.columnSpacing : 0;
      const rowSp = Number.isFinite(iEnt.rowSpacing) ? iEnt.rowSpacing : 0;

      const block = blocks.get(blockName) ?? blocks.get(blockKey);
      if (
        !block ||
        !block.entities ||
        block.entities.length === 0 ||
        depth >= MAX_INSERT_DEPTH ||
        visitedBlocks.has(blockKey)
      ) {
        return [
          {
            dxfLayer,
            geometry: { type: 'Point', coordinates: insPt },
            isArea: false,
            properties: {
              dxf_layer: dxfLayer,
              entity_type: 'INSERT',
              block_name: blockName,
              rotation_deg: rotDeg,
            },
          },
        ];
      }

      const nextVisited = new Set(visitedBlocks);
      nextVisited.add(blockKey);

      const basePt: Coord2D = [
        Number.isFinite(block.basePoint?.x) ? block.basePoint.x : 0,
        Number.isFinite(block.basePoint?.y) ? block.basePoint.y : 0,
      ];

      const out: DecodedItem[] = [];
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const offsetX = c * colSp;
          const offsetY = r * rowSp;
          const cellIns: Coord2D = [
            insPt[0] + offsetX * Math.cos(rotRad) - offsetY * Math.sin(rotRad),
            insPt[1] + offsetX * Math.sin(rotRad) + offsetY * Math.cos(rotRad),
          ];
          const mapFn = (pt: Coord2D): Coord2D =>
            transformPt(pt, basePt, cellIns, sx, sy, rotRad);

          for (const child of block.entities) {
            const decodedChildren = decodeDwgEntity(
              child,
              blocks,
              sagitta,
              dxfLayer,
              onSkip,
              depth + 1,
              nextVisited,
            );
            for (const item of decodedChildren) {
              const xGeom = transformGeometry(item.geometry, mapFn);
              const props: FeatureProperties = {
                ...item.properties,
                dxf_layer: item.dxfLayer,
                block_name: blockName,
              };
              if (typeof props.text_height_m === 'number') {
                props.text_height_m = props.text_height_m * Math.abs(sy);
              }
              if (typeof props.rotation_deg === 'number') {
                let childRot = props.rotation_deg;
                if (sx < 0 && sy >= 0) {
                  childRot = 180 - childRot;
                } else if (sx >= 0 && sy < 0) {
                  childRot = -childRot;
                } else if (sx < 0 && sy < 0) {
                  childRot = childRot + 180;
                }
                props.rotation_deg = normalizeDeg(childRot + rotDeg);
              }
              out.push({
                ...item,
                geometry: xGeom,
                properties: props,
              });
            }
          }
        }
      }
      return out;
    }

    case 'LINE': {
      const lEnt = ent as DwgLineEntity;
      if (!isFinitePoint2D(lEnt.startPoint) || !isFinitePoint2D(lEnt.endPoint)) {
        onSkip();
        return [];
      }
      const a: Coord2D = [lEnt.startPoint.x, lEnt.startPoint.y];
      const b: Coord2D = [lEnt.endPoint.x, lEnt.endPoint.y];
      const z = lEnt.startPoint.z;
      const elev = Number.isFinite(z) && z !== 0 ? roundElevationM(z) : null;
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiLineString', coordinates: [[a, b]] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'LINE',
            elevation: elev,
          },
        },
      ];
    }

    case 'ARC': {
      const aEnt = ent as DwgArcEntity;
      const radius = aEnt.radius;
      if (
        !isFinitePoint2D(aEnt.center) ||
        !Number.isFinite(radius) ||
        radius <= 0 ||
        !Number.isFinite(aEnt.startAngle) ||
        !Number.isFinite(aEnt.endAngle)
      ) {
        onSkip();
        return [];
      }
      const sweepRad = sweepRadOf(aEnt.startAngle, aEnt.endAngle);
      const pts = arcPointsRad(
        aEnt.center.x,
        aEnt.center.y,
        radius,
        aEnt.startAngle,
        sweepRad,
        sagitta,
      );
      const center: Coord2D = [aEnt.center.x, aEnt.center.y];
      const startDeg = normalizeDeg(aEnt.startAngle * RAD_TO_DEG);
      const endDeg = normalizeDeg(aEnt.endAngle * RAD_TO_DEG);
      const arcMeta = JSON.stringify({
        center_x: center[0],
        center_y: center[1],
        radius_m: radius,
        start_deg: startDeg,
        end_deg: endDeg,
        sagitta_m: sagitta,
      });
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiLineString', coordinates: [pts] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'ARC',
            arc_center_x: center[0],
            arc_center_y: center[1],
            arc_radius_m: radius,
            arc_start_deg: startDeg,
            arc_end_deg: endDeg,
            arc_sagitta_m: sagitta,
            arc_json: arcMeta,
          },
        },
      ];
    }

    case 'CIRCLE': {
      const cEnt = ent as DwgCircleEntity;
      const radius = cEnt.radius;
      if (!isFinitePoint2D(cEnt.center) || !Number.isFinite(radius) || radius <= 0) {
        onSkip();
        return [];
      }
      const center: Coord2D = [cEnt.center.x, cEnt.center.y];
      const ring = closeRing(arcPointsRad(center[0], center[1], radius, 0, TWO_PI, sagitta));
      const circleMeta = JSON.stringify({
        center_x: center[0],
        center_y: center[1],
        radius_m: radius,
        sagitta_m: sagitta,
      });
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiPolygon', coordinates: [[ring]] },
          isArea: true,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'CIRCLE',
            arc_center_x: center[0],
            arc_center_y: center[1],
            arc_radius_m: radius,
            arc_sagitta_m: sagitta,
            arc_json: circleMeta,
          },
        },
      ];
    }

    case 'ELLIPSE': {
      const eEnt = ent as DwgEllipseEntity;
      if (
        !isFinitePoint2D(eEnt.center) ||
        !isFinitePoint2D(eEnt.majorAxisEndPoint) ||
        !Number.isFinite(eEnt.axisRatio) ||
        eEnt.axisRatio <= 0
      ) {
        onSkip();
        return [];
      }
      const startRad = Number.isFinite(eEnt.startAngle) ? eEnt.startAngle : 0;
      const endRad = Number.isFinite(eEnt.endAngle) ? eEnt.endAngle : TWO_PI;
      const pts = ellipsePointsRad(
        eEnt.center.x,
        eEnt.center.y,
        eEnt.majorAxisEndPoint.x,
        eEnt.majorAxisEndPoint.y,
        eEnt.axisRatio,
        startRad,
        endRad,
        true,
        sagitta,
      );
      if (pts.length < 2) {
        onSkip();
        return [];
      }
      const sweep = sweepRadOf(startRad, endRad);
      const isFull = sweep === 0 || Math.abs(sweep - TWO_PI) < 1e-6;
      const open = openRing(pts);
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isFull &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isFull ? [...open, open[0]] : pts],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'ELLIPSE',
          },
        },
      ];
    }

    case 'LWPOLYLINE': {
      const lwEnt = ent as DwgLWPolylineEntity;
      const closedFlag = (lwEnt.flag & LWPOLYLINE_FLAG_CLOSED) !== 0;
      const verts: { at: Coord2D; bulge: number }[] = [];
      for (const v of lwEnt.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        verts.push({
          at: [v.x, v.y],
          bulge: Number.isFinite(v.bulge) ? v.bulge : 0,
        });
      }
      const points = verts.some((v) => v.bulge !== 0)
        ? bulgedPoints(verts, closedFlag, sagitta)
        : verts.map((v) => v.at);
      if (points.length < 2) {
        onSkip();
        return [];
      }
      const open = openRing(points);
      const isClosed = closedFlag || open.length < points.length;
      const hasElevFlag = (lwEnt.flag & LWPOLYLINE_FLAG_HAS_ELEVATION) !== 0;
      const elev =
        Number.isFinite(lwEnt.elevation) && (hasElevFlag || lwEnt.elevation !== 0)
          ? roundElevationM(lwEnt.elevation)
          : null;
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isClosed &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isClosed ? [...open, open[0]] : open],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'LWPOLYLINE',
            elevation: elev,
            hojd: elev !== null ? String(elev) : null,
          },
        },
      ];
    }

    case 'POLYLINE2D': {
      const p2Ent = ent as DwgPolyline2dEntity;
      if ((p2Ent.flag & (POLYLINE_FLAG_POLYGON_MESH | POLYLINE_FLAG_POLYFACE_MESH)) !== 0) {
        onSkip();
        return [];
      }
      const closedFlag = (p2Ent.flag & POLYLINE_FLAG_CLOSED) !== 0;
      const verts: { at: Coord2D; bulge: number }[] = [];
      let firstZ: number | undefined;
      for (const v of p2Ent.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        if (firstZ === undefined && Number.isFinite(v.z) && v.z !== 0) {
          firstZ = v.z;
        }
        verts.push({
          at: [v.x, v.y],
          bulge: Number.isFinite(v.bulge) ? v.bulge : 0,
        });
      }
      const points = verts.some((v) => v.bulge !== 0)
        ? bulgedPoints(verts, closedFlag, sagitta)
        : verts.map((v) => v.at);
      if (points.length < 2) {
        onSkip();
        return [];
      }
      const open = openRing(points);
      const isClosed = closedFlag || open.length < points.length;
      const rawElev =
        Number.isFinite(p2Ent.elevation) && p2Ent.elevation !== 0
          ? p2Ent.elevation
          : firstZ;
      const elev = rawElev !== undefined ? roundElevationM(rawElev) : null;
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isClosed &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isClosed ? [...open, open[0]] : open],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'POLYLINE2D',
            elevation: elev,
            hojd: elev !== null ? String(elev) : null,
          },
        },
      ];
    }

    case 'POLYLINE3D': {
      const p3Ent = ent as DwgPolyline3dEntity;
      const closedFlag = (p3Ent.flag & POLYLINE_FLAG_CLOSED) !== 0;
      const pts: Coord2D[] = [];
      let firstZ: number | undefined;
      for (const v of p3Ent.vertices ?? []) {
        if (!isFinitePoint2D(v)) continue;
        if (firstZ === undefined && Number.isFinite(v.z) && v.z !== 0) {
          firstZ = v.z;
        }
        pts.push([v.x, v.y]);
      }
      if (pts.length < 2) {
        onSkip();
        return [];
      }
      const open = openRing(pts);
      const isClosed = closedFlag || open.length < pts.length;
      const elev = firstZ !== undefined ? roundElevationM(firstZ) : null;
      const targetGroup = classifyDxfLayerToGrundkarta(dxfLayer);
      const treatAsArea =
        isClosed &&
        open.length >= 3 &&
        (targetGroup === 'gk_befintliga_byggnader' || targetGroup === 'gk_fastighetsgranser');
      return [
        {
          dxfLayer,
          geometry: treatAsArea
            ? { type: 'MultiPolygon', coordinates: [[closeRing(open)]] }
            : {
                type: 'MultiLineString',
                coordinates: [isClosed ? [...open, open[0]] : open],
              },
          isArea: treatAsArea,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'POLYLINE3D',
            elevation: elev,
            hojd: elev !== null ? String(elev) : null,
          },
        },
      ];
    }

    case 'SPLINE': {
      const sEnt = ent as DwgSplineEntity;
      const fitPts = (sEnt.fitPoints ?? [])
        .filter(isFinitePoint2D)
        .map((p): Coord2D => [p.x, p.y]);
      let points: Coord2D[];
      if (fitPts.length >= 2) {
        points = fitPts;
      } else {
        const ctrlPts = (sEnt.controlPoints ?? [])
          .filter(isFinitePoint2D)
          .map((p): Coord2D => [p.x, p.y]);
        const knots = (sEnt.knots ?? []).filter(Number.isFinite);
        const weights =
          sEnt.weights && sEnt.weights.length === ctrlPts.length ? sEnt.weights : undefined;
        points = evaluateBSpline(ctrlPts, sEnt.degree || 3, knots, weights, sagitta);
      }
      if (points.length < 2) {
        onSkip();
        return [];
      }
      const closed = (sEnt.flag & 1) === 1;
      const line = closed ? [...openRing(points), points[0]] : points;
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiLineString', coordinates: [line] },
          isArea: false,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'SPLINE',
          },
        },
      ];
    }

    case 'SOLID': {
      const solEnt = ent as DwgSolidEntity;
      // AutoCAD SOLID corners are stored in bow-tie order: 1, 2, 4, 3
      const rawCorners = [solEnt.corner1, solEnt.corner2, solEnt.corner4, solEnt.corner3].filter(
        isFinitePoint2D,
      );
      const pts = dedupeSequential(rawCorners.map((c): Coord2D => [c.x, c.y]));
      const open = openRing(pts);
      if (open.length < 3) {
        onSkip();
        return [];
      }
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiPolygon', coordinates: [[closeRing(open)]] },
          isArea: true,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: 'SOLID',
          },
        },
      ];
    }

    case '3DFACE': {
      const fEnt = ent as Dwg3dFaceEntity;
      const rawCorners = [fEnt.corner1, fEnt.corner2, fEnt.corner3, fEnt.corner4].filter(
        isFinitePoint2D,
      );
      const pts = dedupeSequential(rawCorners.map((c): Coord2D => [c.x, c.y]));
      const open = openRing(pts);
      if (open.length < 3) {
        onSkip();
        return [];
      }
      return [
        {
          dxfLayer,
          geometry: { type: 'MultiPolygon', coordinates: [[closeRing(open)]] },
          isArea: true,
          properties: {
            dxf_layer: dxfLayer,
            entity_type: '3DFACE',
          },
        },
      ];
    }

    case 'HATCH': {
      const hEnt = ent as DwgHatchEntity;
      const areas = extractHatchAreas(hEnt, sagitta);
      if (areas.length === 0) {
        onSkip();
        return [];
      }
      return areas.map((rings) => ({
        dxfLayer,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [rings.map((r) => closeRing(r))],
        },
        isArea: true,
        properties: {
          dxf_layer: dxfLayer,
          entity_type: 'HATCH',
        },
      }));
    }

    default:
      onSkip();
      return [];
  }
}

// ---------------------------------------------------------------------------
// Public Entry Point: Binary DWG -> GrundkartaImportResult
// ---------------------------------------------------------------------------

export function convertDwgDatabaseToGrundkarta(
  db: DwgDatabase,
  options: DxfParseOptions = {},
  unknownEntityCount = 0,
): GrundkartaImportResult {
  const sagitta = options.arcMaxSagittaM ?? DEFAULT_ARC_MAX_SAGITTA_M;
  const sourceCrs = (options.sourceCrs ?? 'EPSG:3011').toUpperCase();
  const targetCrs = (options.targetCrs ?? sourceCrs).toUpperCase();
  const onProgress = options.onProgress;

  const entities = db.entities ?? [];
  const blockEntries = db.tables?.BLOCK_RECORD?.entries ?? [];

  onProgress?.('Tolkar och klassificerar objekt...', 65);

  const blocks = new Map<string, DwgBlockRecordTableEntry>();
  for (const blk of blockEntries) {
    if (!blk.name) continue;
    blocks.set(blk.name, blk);
    const upper = blk.name.toUpperCase();
    if (!blocks.has(upper)) {
      blocks.set(upper, blk);
    }
  }

  const grouped: Record<GrundkartaGroupTable, EngineFeature[]> = {
    gk_befintliga_byggnader: [],
    gk_fastighetsgranser: [],
    gk_hojdkurvor: [],
    gk_vagmittlinjer: [],
    gk_ovrigt: [],
  };
  const dxfLayersByGroup: Record<GrundkartaGroupTable, Set<string>> = {
    gk_befintliga_byggnader: new Set<string>(),
    gk_fastighetsgranser: new Set<string>(),
    gk_hojdkurvor: new Set<string>(),
    gk_vagmittlinjer: new Set<string>(),
    gk_ovrigt: new Set<string>(),
  };
  const allDxfLayers = new Set<string>();
  let skipped = unknownEntityCount;

  const needReproj = sourceCrs !== targetCrs;
  const mapCoord = (pt: Coord2D): Coord2D => {
    if (!needReproj) return pt;
    const [nx, ny] = transformCoord(pt[0], pt[1], sourceCrs, targetCrs);
    return [nx, ny];
  };

  const totalEnts = entities.length;
  for (let i = 0; i < totalEnts; i += 1) {
    if (onProgress && totalEnts >= 500 && i % Math.max(1, Math.floor(totalEnts / 6)) === 0) {
      const pct = 65 + Math.floor((i / totalEnts) * 30);
      onProgress('Tolkar och klassificerar objekt...', pct);
    }
    const decoded = decodeDwgEntity(entities[i], blocks, sagitta, undefined, () => {
      skipped += 1;
    });
    for (const item of decoded) {
      allDxfLayers.add(item.dxfLayer);
      const group = classifyDxfLayerToGrundkarta(item.dxfLayer);
      dxfLayersByGroup[group].add(item.dxfLayer);

      const geom = needReproj ? transformGeometry(item.geometry, mapCoord) : item.geometry;
      const list = grouped[group];
      const props: FeatureProperties = { ...item.properties };
      if (group === 'gk_befintliga_byggnader' && props.byggnad_id === undefined) {
        props.byggnad_id = String(props.text ?? props.block_name ?? `B${list.length + 1}`);
      } else if (group === 'gk_fastighetsgranser' && props.fastighet === undefined) {
        props.fastighet = props.text !== undefined ? String(props.text) : '';
      } else if (group === 'gk_vagmittlinjer' && props.gatunamn === undefined) {
        props.gatunamn = props.text !== undefined ? String(props.text) : '';
      } else if (group === 'gk_hojdkurvor' && props.hojd === undefined) {
        props.hojd =
          props.elevation !== null && props.elevation !== undefined
            ? String(roundElevationM(Number(props.elevation)))
            : props.text !== undefined
              ? String(props.text)
              : '';
      }

      list.push({
        fid: list.length + 1,
        geometry: geom,
        properties: props,
      });
    }
  }

  onProgress?.('Klar', 100);

  const layerSummary: GrundkartaLayerImportSummary[] = GRUNDKARTA_GROUP_TABLES.map(
    (tableName) => ({
      tableName,
      dxfLayers: Array.from(dxfLayersByGroup[tableName]).sort(),
      count: grouped[tableName].length,
    }),
  );

  const totalFeatures = GRUNDKARTA_GROUP_TABLES.reduce(
    (sum, t) => sum + grouped[t].length,
    0,
  );

  return {
    layers: grouped,
    layerSummary,
    dxfLayerCount: allDxfLayers.size,
    totalFeatures,
    skipped,
    sourceCrs,
    targetCrs,
    arcMaxSagittaM: sagitta,
  };
}

export async function parseDwgToGrundkarta(
  bytes: Uint8Array,
  libredwgWasmBytes: Uint8Array,
  options: DxfParseOptions = {},
): Promise<GrundkartaImportResult> {
  if (!bytes || bytes.byteLength < 6 || !isDwgBytes(bytes)) {
    throw new DwgParseError(
      'Ogiltig DWG-fil: saknar giltigt AC10-filhuvud. Kontrollera att filen är en binär AutoCAD DWG-fil.',
    );
  }
  if (!libredwgWasmBytes || libredwgWasmBytes.byteLength === 0) {
    throw new DwgParseError('LibreDWG WASM-modulen saknas.');
  }

  const onProgress = options.onProgress;

  onProgress?.('Initierar DWG-tolk (LibreDWG)...', 5);
  let libredwg: LibreDwgEx;
  try {
    libredwg = await initLibreDwgWithWasm(libredwgWasmBytes);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new DwgParseError(`Kunde inte initiera DWG-tolken: ${detail}`);
  }

  onProgress?.('Avkodar binär DWG-fil...', 20);
  const inputBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

  let dataPtr: number | undefined;
  let db: DwgDatabase;
  let unknownEntityCount = 0;

  try {
    dataPtr = libredwg.dwg_read_data(inputBuffer as ArrayBuffer, Dwg_File_Type.DWG);
    if (!dataPtr) {
      throw new DwgParseError(
        'Kunde inte läsa DWG-filen. Filen kan vara skadad eller använda ett format som inte stöds — spara som ASCII DXF som reserv.',
      );
    }
    onProgress?.('Konverterar DWG-objekt...', 45);
    const converted = libredwg.convertEx(dataPtr);
    db = converted.database;
    unknownEntityCount = converted.stats.unknownEntityCount ?? 0;
  } catch (err: unknown) {
    if (err instanceof DwgParseError) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new DwgParseError(`Fel vid tolkning av DWG-fil: ${detail}`);
  } finally {
    if (dataPtr) {
      libredwg.dwg_free(dataPtr);
    }
  }

  const entities = db.entities ?? [];
  const blockEntries = db.tables?.BLOCK_RECORD?.entries ?? [];
  if (entities.length === 0 && unknownEntityCount === 0 && blockEntries.length === 0) {
    throw new DwgParseError(
      'DWG-filen innehåller inga läsbara objekt. Filen kan vara tom eller skadad — prova att spara som ASCII DXF.',
    );
  }

  return convertDwgDatabaseToGrundkarta(db, options, unknownEntityCount);
}
