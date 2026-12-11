/**
 * Public types, configuration factory, and shared numeric helpers for 3D physical architectural models.
 */

import type { ExistingBuildingHeightSource } from '../shadows';
import type { Coord2D, Polygon2D, Polygon3D } from '../types';

export type PhysicalModelScale = 200 | 400 | 500 | 1000 | 2000 | number;

export type SurroundingRoofForm = 'platt' | 'sadeltak' | 'valmat' | 'pulpettak';

export type RidgeMode = 'auto' | 'across' | 'angle';

export interface SurroundingBuildingOverride {
  readonly heightM?: number;
  readonly roofForm?: SurroundingRoofForm;
  readonly roofPitchDeg?: number;
  readonly ridgeMode?: RidgeMode;
  readonly ridgeAngleDeg?: number;
  readonly demolished?: boolean;
}

export type StlLayoutMode = 'flat_grid' | 'terrain_coords';
export type TerrainSurfaceMode = 'stepped' | 'smooth';

export interface PhysicalModelConfig {
  readonly scaleDenominator: PhysicalModelScale;
  readonly contourStepM: number;
  readonly marginM: number;
  readonly rotationDeg: number;
  readonly offsetEM: number;
  readonly offsetNM: number;
  readonly sockelDepthM: number;
  readonly stlLayoutMode: StlLayoutMode;
  readonly terrainMode: TerrainSurfaceMode;
  readonly cutBuildingsFromCardboard: boolean;
  readonly engravePlanBoundary: boolean;
  readonly engravePropertyBounds: boolean;
  readonly engraveLayers: Readonly<Record<string, boolean>>;
  readonly buildingOverrides: Readonly<Record<string, SurroundingBuildingOverride>>;
}

export interface ModelFrame {
  readonly centerE: number;
  readonly centerN: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly rotationDeg: number;
  readonly scaleDenominator: number;
  readonly contourStepM: number;
  readonly mmPerM: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly sliceThicknessMm: number;
  readonly localBoundsM: readonly [number, number, number, number];
  readonly planBoundsLocalM: readonly [number, number, number, number] | null;
  readonly worldPolygon: Polygon2D;
}

export interface TerrainHeightSampler {
  sampleZ(localX: number, localY: number): number;
}

export interface PhysicalModelBuildingMesh {
  readonly id: string;
  readonly sourceId: string;
  readonly label: string;
  readonly kind: 'proposal' | 'surrounding';
  readonly footprintLocalM: Polygon2D;
  readonly terrainMinZ: number;
  readonly terrainMeanZ: number;
  readonly terrainMaxZ: number;
  readonly baseZ: number;
  readonly eavesZ: number;
  readonly ridgeZ: number;
  readonly heightM: number;
  readonly isDefaultHeight?: boolean;
  readonly isAssumedHeight?: boolean;
  readonly heightSource?: ExistingBuildingHeightSource;
  readonly roofForm: SurroundingRoofForm;
  readonly roofPitchDeg: number;
  readonly ridgeMode: RidgeMode;
  readonly ridgeAngleDeg: number;
  readonly faces3d: readonly Polygon3D[];
  readonly walls3d: readonly Polygon3D[];
  readonly roof3d: readonly Polygon3D[];
  readonly bottom3d: readonly Polygon3D[];
}

export interface SurroundingBuildingSummary {
  readonly id: string;
  readonly label: string;
  readonly defaultHeightM: number;
  readonly heightM: number;
  readonly isDefaultHeight: boolean;
  readonly isAssumedHeight: boolean;
  readonly heightSource: ExistingBuildingHeightSource;
  readonly roofForm: SurroundingRoofForm;
  readonly roofPitchDeg: number;
  readonly ridgeMode: RidgeMode;
  readonly ridgeAngleDeg: number;
  readonly demolished: boolean;
  readonly inFrame: boolean;
}

export function createDefaultPhysicalModelConfig(
  overrides: Partial<PhysicalModelConfig> = {},
): PhysicalModelConfig {
  return {
    scaleDenominator: overrides.scaleDenominator ?? 500,
    contourStepM: overrides.contourStepM ?? 1,
    marginM: overrides.marginM ?? 60,
    rotationDeg: overrides.rotationDeg ?? 0,
    offsetEM: overrides.offsetEM ?? 0,
    offsetNM: overrides.offsetNM ?? 0,
    sockelDepthM: overrides.sockelDepthM ?? 2,
    stlLayoutMode: overrides.stlLayoutMode ?? 'flat_grid',
    terrainMode: overrides.terrainMode ?? 'stepped',
    cutBuildingsFromCardboard: overrides.cutBuildingsFromCardboard ?? true,
    engravePlanBoundary: overrides.engravePlanBoundary ?? true,
    engravePropertyBounds: overrides.engravePropertyBounds ?? false,
    engraveLayers: overrides.engraveLayers ? { ...overrides.engraveLayers } : {},
    buildingOverrides: overrides.buildingOverrides ? { ...overrides.buildingOverrides } : {},
  };
}

export function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

export function toPolygon2D(poly: readonly (readonly (readonly [number, number])[])[]): Polygon2D {
  return poly.map((ring) => ring.map(([x, y]): Coord2D => [x, y]));
}
