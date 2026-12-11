/**
 * Public domain types for the architectural and legal cross-section engine.
 */

import type { RoofType } from '../envelope3d';
import type { ShadowOverrides } from '../shadows';
import type { EngineFeature, SectionLineDef, SectionMode } from '../types';

export type { SectionLineDef, SectionMode };

export interface SectionGroundSample {
  readonly s: number;
  readonly e: number;
  readonly n: number;
  readonly z: number;
}

export type SectionSpanKind =
  | 'byggratt'
  | 'korsmark'
  | 'prickmark'
  | 'under_mark'
  | 'allman_plats'
  | 'vatten';

export interface SectionHeightPoint {
  readonly s: number;
  readonly z: number;
}

export interface SectionLegalEnvelopeSpan {
  readonly id: string;
  readonly kind: SectionSpanKind;
  readonly s0: number;
  readonly s1: number;
  readonly baseZ: number;
  readonly eavesZ: number;
  readonly topZ: number;
  readonly groundZ: number;
  readonly maxHeightM: number;
  readonly floorsEst: number | null;
  readonly roofType: RoofType | 'none';
  readonly roofPitchDeg: number;
  readonly roofProfile: readonly SectionHeightPoint[];
  readonly primarBeteckning: string;
  readonly bfsBeteckning: string;
  readonly label: string;
  readonly hText: string;
  readonly fillHex: string;
  readonly facadeColorHex: string;
  readonly roofColorHex: string;
  readonly heightBasis: string;
}

export type SectionCutKind =
  | 'existing_building'
  | 'illustrative_building'
  | 'illustrative_accessory'
  | 'road'
  | 'sidewalk'
  | 'park'
  | 'water'
  | 'tree'
  | 'pedestrian';

export interface SectionBuildingCut {
  readonly id: string;
  readonly kind: SectionCutKind;
  readonly s0: number;
  readonly s1: number;
  readonly baseZ: number;
  readonly eavesZ: number;
  readonly topZ: number;
  readonly heightM: number;
  readonly roofType: RoofType | 'none';
  readonly roofProfile: readonly SectionHeightPoint[];
  readonly label: string;
  readonly fillHex: string;
  readonly strokeHex: string;
  readonly isExisting: boolean;
}

export interface SectionGrundkartaLayerInput {
  readonly kind?: string;
  readonly role?: string;
  readonly tableName?: string;
  readonly geometry?: unknown;
  readonly features?: readonly unknown[];
  readonly heightM?: number;
  readonly properties?: Readonly<Record<string, unknown>>;
}

export interface SectionGrundkartaInput {
  readonly layers?: readonly SectionGrundkartaLayerInput[];
  readonly existingBuildings?: readonly EngineFeature[];
  readonly groundFeatures?: readonly EngineFeature[];
}

export interface ComputeSectionProfileOptions {
  readonly sampleStepM?: number;
  readonly shadowOverrides?: ShadowOverrides;
  readonly profileId?: string;
  readonly defaultGroundZ?: number;
}

export interface SectionProfile {
  readonly line: SectionLineDef;
  readonly mode: SectionMode;
  readonly lengthM: number;
  readonly verticalScale: number;
  readonly crs: string;
  readonly hojdSystem: string;
  readonly labelA: string;
  readonly labelB: string;
  readonly startCoord: readonly [number, number];
  readonly endCoord: readonly [number, number];
  readonly groundSamples: readonly SectionGroundSample[];
  readonly minGroundZ: number;
  readonly maxGroundZ: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly legalSpans: readonly SectionLegalEnvelopeSpan[];
  readonly buildingCuts: readonly SectionBuildingCut[];
  readonly planSpan: readonly [number, number] | null;
}
