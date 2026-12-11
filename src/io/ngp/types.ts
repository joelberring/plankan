import type { BoverketCatalog } from '../../engine/catalog';
import type { PlanLayersMap, PlanMetadata } from '../../engine/types';
import type { GpkgDocument } from '../gpkg';

export interface NgpImportOptions {
  readonly targetCrs?: string;
  readonly catalog?: BoverketCatalog;
}

export interface NgpImportResult {
  readonly doc: GpkgDocument;
  readonly layers: PlanLayersMap;
  readonly metadata: PlanMetadata | null;
  readonly sourceCrs: string;
  readonly targetCrs: string;
  readonly warnings: string[];
  readonly importedCount: number;
  readonly unknownProvisionCodes: string[];
}

export type LegalSpatialLayerName =
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'administrativ_bestammelse';

export function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function optStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export function optNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function optIntBool(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  const n = Number(val);
  if (Number.isFinite(n)) return n !== 0 ? 1 : 0;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === 'ja' || s === '1') return 1;
  if (s === 'false' || s === 'nej' || s === '0') return 0;
  return fallback;
}
