import { CATALOG_ATTRIBUTION } from '../catalog';
import type { EngineFeature, FeatureProperties, PlanLayersMap } from '../types';

export interface UsageAreaBreakdown {
  readonly beteckning: string;
  readonly anvandningsform: string;
  readonly areaM2: number;
  readonly areaHa: number;
  readonly sharePct: number;
}

export interface AffectedPropertyRow {
  readonly fastighetsbeteckning: string;
  readonly relation: 'inom_planomrade' | 'granne_25m';
  readonly minDistanceM: number;
  readonly affectedAreaM2: number;
  readonly shareOfPlanPct: number;
  readonly usageCodes: readonly string[];
}

export interface PlanKeyFiguresReport {
  readonly planAreaM2: number;
  readonly planAreaHa: number;
  readonly kvartersmarkM2: number;
  readonly allmanPlatsM2: number;
  readonly vattenomradeM2: number;
  readonly usageBreakdown: readonly UsageAreaBreakdown[];
  readonly buildableAreaM2: number;
  readonly allowedByaM2: number;
  readonly estimatedBtaM2: number;
  readonly estimatedVolumeM3: number;
  readonly estimatedDwellingCount: number;
  readonly floorHeightM: number;
  readonly apartmentSizeM2: number;
  readonly exploateringstalBta: number | null;
  readonly exploateringstalBya: number | null;
  readonly greenSharePct: number;
  readonly prickmarkM2: number;
  readonly korsmarkM2: number;
  readonly affectedProperties: readonly AffectedPropertyRow[];
  readonly attribution: typeof CATALOG_ATTRIBUTION;
}

export interface KeyFiguresOptions {
  readonly floorHeightM?: number;
  readonly apartmentSizeM2?: number;
  readonly adjacentBufferM?: number;
  readonly gkFastighetsgranser?: readonly EngineFeature[];
  readonly gkFastighetstexter?: readonly EngineFeature[];
  readonly gkOvrigtText?: readonly EngineFeature[];
  readonly gkHojdkurvor?: readonly EngineFeature[];
}

export type KeyFiguresInputLayers = Pick<
  PlanLayersMap,
  'planomrade' | 'anvandningsomrade' | 'egenskapsomrade'
> &
  Partial<PlanLayersMap>;

export const ALLMAN_PLATS_CODES = new Set(['GATA', 'TORG', 'PARK', 'NATUR', 'VÄG', 'GCVÄG', 'SKYDD']);
export const GREEN_USE_CODES = new Set(['PARK', 'NATUR', 'SKYDD', 'GRÖN']);
export const SWEDISH_PARCEL_LABEL_RE =
  /^[A-ZÅÄÖ][A-ZÅÄÖa-zåäö0-9\s\-]{1,40}\s+\d+(?::\d+)?(?:\s*[A-Za-z])?$/;

export function finiteOrZero(val: number): number {
  return Number.isFinite(val) && val > 0 ? val : 0;
}

export function roundDecimals(val: number, decimals: number): number {
  if (!Number.isFinite(val)) return 0;
  const factor = Math.pow(10, decimals);
  const out = Math.round(val * factor) / factor;
  return Object.is(out, -0) ? 0 : out;
}

export function propStr(props: FeatureProperties, key: string): string {
  const v = props[key];
  return v === null || v === undefined ? '' : String(v).trim();
}

export function inferAnvandningsform(props: FeatureProperties, beteckning: string): string {
  const raw = propStr(props, 'anvandningsform');
  if (raw) {
    const low = raw.toLowerCase();
    if (low === 'allmän plats') return 'Allmän plats';
    if (low === 'vattenområde') return 'Vattenområde';
    if (low === 'kvartersmark') return 'Kvartersmark';
    return raw;
  }
  const base = beteckning.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
  if (ALLMAN_PLATS_CODES.has(base)) return 'Allmän plats';
  if (base === 'W') return 'Vattenområde';
  return 'Kvartersmark';
}

export function isGreenUsage(beteckning: string, form: string): boolean {
  const base = beteckning.replace(/[0-9₀₁₂₃₄₅₆₇₈₉#]+/g, '').toUpperCase();
  if (GREEN_USE_CODES.has(base)) return true;
  if (form === 'Allmän plats') {
    const low = beteckning.toLowerCase();
    return low.includes('park') || low.includes('natur') || low.includes('grön');
  }
  return false;
}
