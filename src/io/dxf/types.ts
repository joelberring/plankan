import type {
  Coord2D,
  EngineFeature,
  EngineGeometry,
  FeatureProperties,
  Ring2D,
} from '../../engine/types';

export const DEFAULT_ARC_MAX_SAGITTA_M = 0.005;
export const MAX_INSERT_DEPTH = 16;

export type GrundkartaGroupTable =
  | 'gk_befintliga_byggnader'
  | 'gk_fastighetsgranser'
  | 'gk_hojdkurvor'
  | 'gk_vagmittlinjer'
  | 'gk_ovrigt';

export const GRUNDKARTA_GROUP_TABLES: readonly GrundkartaGroupTable[] = [
  'gk_befintliga_byggnader',
  'gk_fastighetsgranser',
  'gk_hojdkurvor',
  'gk_vagmittlinjer',
  'gk_ovrigt',
];

export interface DxfParseOptions {
  readonly sourceCrs?: string;
  readonly targetCrs?: string;
  readonly arcMaxSagittaM?: number;
  readonly onProgress?: (phase: string, percent: number) => void;
}

export interface GrundkartaLayerImportSummary {
  readonly tableName: GrundkartaGroupTable;
  readonly dxfLayers: readonly string[];
  readonly count: number;
}

export interface GrundkartaImportResult {
  readonly layers: Readonly<Record<GrundkartaGroupTable, readonly EngineFeature[]>>;
  readonly layerSummary: readonly GrundkartaLayerImportSummary[];
  readonly dxfLayerCount: number;
  readonly totalFeatures: number;
  readonly skipped: number;
  readonly sourceCrs: string;
  readonly targetCrs: string;
  readonly arcMaxSagittaM: number;
}

export class DxfParseError extends Error {}

export type DxfPair = readonly [number, string];
export type DxfPairs = readonly DxfPair[];

export interface ParsedArcInfo {
  readonly points: Coord2D[];
  readonly center: Coord2D;
  readonly radius: number;
  readonly startDeg: number;
  readonly endDeg: number;
}

export interface RawEntity {
  readonly type: string;
  readonly body: DxfPair[];
  readonly vertices?: DxfPair[][];
}

export interface RawBlock {
  readonly name: string;
  readonly basePt: Coord2D;
  readonly entities: RawEntity[];
}

export interface DecodedItem {
  readonly dxfLayer: string;
  readonly geometry: EngineGeometry;
  readonly isArea: boolean;
  readonly properties: FeatureProperties;
}

export function decodeDxfBytes(input: Uint8Array | string): string {
  if (typeof input === 'string') return input;
  // Detect UTF-8 BOM or try UTF-8 fatal first, fallback to Windows-1252 for Swedish åäö
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(input);
    return utf8.charCodeAt(0) === 0xfeff ? utf8.slice(1) : utf8;
  } catch {
    return new TextDecoder('windows-1252').decode(input);
  }
}

export function cleanDxfText(raw: string): string {
  const s = raw
    .replace(/%%d/gi, '°')
    .replace(/%%p/gi, '±')
    .replace(/%%c/gi, 'Ø')
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\P/gi, ' ')
    .replace(/\\~/g, ' ')
    .replace(/\\[fFhHwWcCaAqQtT][^;]*;/g, '')
    .replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

export function layerOfBody(body: readonly DxfPair[]): string {
  return body.find(([code]) => code === 8)?.[1] || '0';
}

export function coordsFromBody(body: readonly DxfPair[], xCode: number, yCode: number): Coord2D[] {
  const out: Coord2D[] = [];
  let x: number | undefined;
  for (const [code, value] of body) {
    if (code === xCode) x = Number(value);
    else if (code === yCode && x !== undefined) {
      const y = Number(value);
      if (Number.isFinite(x) && Number.isFinite(y)) out.push([x, y]);
      x = undefined;
    }
  }
  return out;
}

export function numProp(body: readonly DxfPair[], code: number): number | undefined {
  const pair = body.find(([c]) => c === code);
  if (!pair) return undefined;
  const n = Number(pair[1]);
  return Number.isFinite(n) ? n : undefined;
}

export function flagsOfBody(body: readonly DxfPair[]): number {
  return numProp(body, 70) ?? 0;
}

export function roundElevationM(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

export function elevationOfBodies(...bodies: (readonly DxfPair[] | undefined)[]): number | undefined {
  for (const body of bodies) {
    if (!body) continue;
    const v38 = numProp(body, 38);
    if (v38 !== undefined) return v38;
    const v30 = numProp(body, 30);
    if (v30 !== undefined) return v30;
  }
  return undefined;
}

export function closeRing(ring: readonly Coord2D[]): Ring2D {
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return [...ring];
  return [...ring, [first[0], first[1]]];
}

export function openRing(ring: readonly Coord2D[]): Coord2D[] {
  if (ring.length <= 1) return [...ring];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring.slice(0, -1);
  return [...ring];
}

export function transformPt(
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

export function transformGeometry(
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
