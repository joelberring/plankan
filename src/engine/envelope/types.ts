import { parseDecimal } from '../catalog';
import type {
  Coord2D,
  EngineFeature,
  EngineMultiPolygonZ,
  FeatureProperties,
  MultiPolygon3D,
  PlanLayersMap,
  Polygon3D,
} from '../types';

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

export function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function roundDecimals(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export function safeParseNum(token: string): number | null {
  try {
    const parsed = parseDecimal(token);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function asMultiPolygonZ(polys: readonly Polygon3D[]): EngineMultiPolygonZ {
  return {
    type: 'MultiPolygonZ',
    coordinates: polys as MultiPolygon3D,
  };
}
