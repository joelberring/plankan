import type { MultiPolygon as PcMultiPolygon } from 'polygon-clipping';
import type {
  FeatureProperties,
  PlanLayersMap,
  PropertyScalar,
} from '../types';

export const COMMUN_CODE_RE = /^\d{4}$/;
export const UNRESOLVED_BRACKET_RE = /\[[^\]]*\]/;

export const LEGAL_SPATIAL_LAYERS = [
  'planomrade',
  'anvandningsomrade',
  'egenskapsomrade',
  'egenskapslinje',
  'egenskapspunkt',
  'administrativ_bestammelse',
] as const;

export const PROVISION_LAYERS = [
  'anvandningsomrade',
  'egenskapsomrade',
  'egenskapslinje',
  'egenskapspunkt',
  'administrativ_bestammelse',
] as const;

export type ValidationSeverity = 'ERROR' | 'WARNING' | 'INFO';

export interface ValidationIssue {
  readonly severity: ValidationSeverity;
  readonly code: string;
  readonly message: string;
  readonly layer: string;
  readonly objekt_uuid: string | null;
  readonly x: number | null;
  readonly y: number | null;
  readonly hint: string | null;
}

export interface ValidationSummary {
  readonly planomrade_count: number;
  readonly anvandningsomrade_count: number;
  readonly egenskapsomrade_count: number;
  readonly egenskapslinje_count: number;
  readonly egenskapspunkt_count: number;
  readonly administrativ_bestammelse_count: number;
  readonly map_signatures_count: number;
  readonly table_signatures_count: number;
  readonly is_1to1_consistent: boolean;
}

export interface ValidationReport {
  readonly gpkg_path: string;
  readonly crs: string;
  readonly is_valid: boolean;
  readonly error_count: number;
  readonly warning_count: number;
  readonly info_count: number;
  readonly issues: readonly ValidationIssue[];
  readonly summary: ValidationSummary;
}

export type ValidationInputLayers = Pick<
  PlanLayersMap,
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'administrativ_bestammelse'
  | 'planbestammelser'
>;

export interface BBoxItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  idx: number;
}

export interface AnvRecord {
  props: FeatureProperties;
  mp: PcMultiPolygon;
  bbox: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

export type IssueAdder = (
  severity: ValidationSeverity,
  code: string,
  message: string,
  layer: string,
  opts?: {
    objekt_uuid?: string | null;
    x?: number | null;
    y?: number | null;
    hint?: string | null;
  },
) => void;

export function normStr(val: PropertyScalar | undefined): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s || null;
}

export function hasUnresolvedPlaceholder(val: PropertyScalar | undefined): boolean {
  if (val === null || val === undefined) return false;
  const s = String(val);
  return UNRESOLVED_BRACKET_RE.test(s) || s.includes('#');
}
