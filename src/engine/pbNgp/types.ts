import { BoverketCatalog, CATALOG_ATTRIBUTION } from '../catalog';
import type {
  ActivePlanProvision,
  Bfs20208Taxonomy,
  ProvisionLink,
} from '../planbeskrivningTaxonomy';
import type { PlanMetadata } from '../types';

export const NGP_PLANBESKRIVNING_SCHEMA_VERSION = '2.0';
export const NGP_PLANBESKRIVNING_MEDIA_TYPE = 'application/vnd.lm.planbeskrivning.v2+json';

export interface CrossValidationIssue {
  readonly severity: 'ERROR' | 'WARNING' | 'INFO';
  readonly code: string;
  readonly message: string;
  readonly source: 'plankarta' | 'planbeskrivning' | 'cross';
  readonly beteckning?: string | null;
  readonly katalogUuid?: string | null;
  readonly hint?: string | null;
}

export interface NgpReadinessReport {
  readonly status: 'NGP_READY' | 'INCOMPLETE';
  readonly plankartaValid: boolean;
  readonly plankartaErrorCount: number;
  readonly missingMandatoryThemes: readonly string[];
  readonly unmotivatedProvisions: readonly ActivePlanProvision[];
  readonly unmatchedPlanbeskrivningRefs: readonly ProvisionLink[];
  readonly metadataMismatches: readonly string[];
  readonly coverageRatio: number;
  readonly issues: readonly CrossValidationIssue[];
  readonly attribution: typeof CATALOG_ATTRIBUTION;
}

/** Structural subset of key figures report so M4 has zero coupling to sibling files. */
export interface PlanKeyFiguresSummary {
  readonly planAreaM2: number;
  readonly planAreaHa: number;
  readonly kvartersmarkM2: number;
  readonly allmanPlatsM2: number;
  readonly vattenomradeM2: number;
  readonly usageBreakdown: readonly {
    readonly beteckning: string;
    readonly anvandningsform: string;
    readonly areaM2: number;
    readonly sharePct: number;
  }[];
  readonly allowedByaM2: number;
  readonly estimatedBtaM2: number;
  readonly estimatedDwellingCount: number;
  readonly exploateringstalBta: number | null;
  readonly exploateringstalBya: number | null;
  readonly greenSharePct: number;
  readonly prickmarkM2: number;
  readonly korsmarkM2: number;
}

export interface ExportNgpV2Options {
  readonly catalog?: BoverketCatalog;
  readonly taxonomy?: Bfs20208Taxonomy;
  readonly docMeta?: Record<string, unknown>;
}

export interface ValidateNgpReadinessOptions {
  readonly textExtractedMeta?: Partial<PlanMetadata>;
  readonly docMeta?: Record<string, unknown>;
  readonly crs?: string;
  readonly taxonomy?: Bfs20208Taxonomy;
}

export function normalizeHuvudmannaskap(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const low = String(val).trim().toLowerCase();
  if (!low) return null;
  if (low.includes('delat') || low.includes('delad')) return 'delat';
  if (low.includes('kommun')) return 'kommunalt';
  if (low.includes('enskilt') || low.includes('enskild')) return 'enskilt';
  return low;
}
