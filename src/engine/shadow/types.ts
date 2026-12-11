/**
 * Shared types and constants for 2D vector ground shadow calculation.
 */

import type { Polygon as PcPolygon } from 'polygon-clipping';
import type { EngineFeature } from '../types';

export const DEFAULT_EXISTING_BUILDING_HEIGHT_M = 12.0;

export const MIN_VERT_DIST = 1e-5;
export const MIN_RING_AREA = 1e-6;
export const CLIPPER_SCALE = 1_000_000;
export const MAX_LOCAL_SPAN_FOR_CLIPPER = 5_000_000; // keeps scaled coords well below Number.MAX_SAFE_INTEGER

export type BBox2D = readonly [number, number, number, number];

export type ExistingBuildingHeightSource =
  | 'override'
  | 'geometry_3d'
  | 'attribute'
  | 'floors'
  | 'default';

export interface ExistingBuildingSpec {
  readonly id: string;
  readonly label: string;
  readonly polygons: readonly PcPolygon[];
  readonly heightM: number;
  readonly isDefaultHeight: boolean;
  readonly heightSource: ExistingBuildingHeightSource;
  readonly demolished: boolean;
}

export interface ShadowOverrides {
  readonly defaultExistingHeightM?: number;
  readonly buildingHeightById?: Readonly<Record<string, number>>;
  readonly demolishedBuildingIds?: readonly string[];
  readonly groundZ?: number;
}

export type Pt3 = readonly [number, number, number];
export type Poly3 = readonly (readonly Pt3[])[];

export interface PreparedExtrusion {
  readonly polys: readonly PcPolygon[];
  readonly baseZ: number;
  readonly topZ: number;
  readonly bbox: BBox2D;
}

export interface PreparedFaces3d {
  readonly polys3: readonly Poly3[];
  readonly bbox: BBox2D;
}

export interface PreparedShadowScene {
  readonly groundZ: number;
  readonly existingBuildings: readonly ExistingBuildingSpec[];
  readonly existingBboxes: readonly (BBox2D | null)[];
  readonly proposedFootprints: PcPolygon[];
  readonly proposedExtrusions: readonly PreparedExtrusion[];
  readonly proposedFaces3d: readonly PreparedFaces3d[];
  readonly proposedBbox: BBox2D | null;
}

export interface ShadowComputeInput {
  readonly byggrattFeatures: readonly EngineFeature[];
  readonly existingBuildingFeatures?: readonly EngineFeature[];
  readonly overrides?: ShadowOverrides;
  readonly cullBounds?: readonly [number, number, number, number];
  readonly prepared?: PreparedShadowScene;
}

export interface ShadowComputeResult {
  readonly aboveHorizon: boolean;
  readonly groundZ: number;
  readonly shadowFactorMPerM: number | null;
  readonly existingShadow: PcPolygon[];
  readonly proposedOwnShadow: PcPolygon[];
  readonly proposedTotalShadow: PcPolygon[];
  readonly additionalShadow: PcPolygon[];
  readonly existingBuildings: readonly ExistingBuildingSpec[];
  readonly proposedFootprints: PcPolygon[];
  readonly existingShadowAreaM2: number;
  readonly proposedTotalShadowAreaM2: number;
  readonly additionalShadowAreaM2: number;
}
