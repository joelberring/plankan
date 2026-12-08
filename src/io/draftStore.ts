import { del, get, set } from 'idb-keyval';
import type { IllustrationStudioDocument } from '../engine';

export const DRAFT_KEY_PLAN = 'plan_draft';
export const DRAFT_KEY_GRUNDKARTA = 'grundkarta_cache';
export const DRAFT_KEY_CAD_UNDERLAYS = 'cad_underlays_cache';
export const DRAFT_KEY_SOLSTUDIE = 'solstudie_overrides';

export interface ExtraLayerToggles {
  administrativGrans: boolean;
  sekundarEgenskapsgrans: boolean;
  illustrationLinjer: boolean;
  illustrationText: boolean;
}

export function createDefaultExtraLayerToggles(): ExtraLayerToggles {
  return {
    administrativGrans: false,
    sekundarEgenskapsgrans: false,
    illustrationLinjer: false,
    illustrationText: false,
  };
}

export interface PlanDraftRecord {
  planGpkgBytes: Uint8Array;
  fileName: string | null;
  savedAt: string;
  crs?: string;
  planMeta?: Record<string, string | number | null>;
  sheetConfig?: Record<string, unknown>;
  sheetDisplayOptions?: Record<string, string | boolean | undefined>;
  graphState?: unknown;
  planLegend?: unknown;
  extraLayerToggles?: ExtraLayerToggles;
  labelPositions?: Record<string, readonly [number, number]>;
  sectionLines?: unknown;
  activeSectionId?: string | null;
  illustrationStudio?: IllustrationStudioDocument;
}

export interface GrundkartaCacheRecord {
  grundkartaGpkgBytes: Uint8Array;
  fileName: string | null;
  layerVisibility: Record<string, boolean>;
  savedAt: string;
}

export interface CadUnderlayCacheEntry {
  fileName: string;
  colorOverride: string;
  gpkgBytes: Uint8Array;
  layerVisibility: Record<string, boolean>;
}

export interface CadUnderlaysCacheRecord {
  underlays: CadUnderlayCacheEntry[];
  savedAt: string;
}

export interface SolstudieOverridesRecord {
  defaultExistingHeightM: number;
  buildingHeightById: Record<string, number>;
  demolishedBuildingIds: string[];
}

async function safeGet<T>(key: string): Promise<T | null> {
  try {
    const val = await get<T>(key);
    return val ?? null;
  } catch {
    return null;
  }
}

async function safeSet<T>(key: string, value: T): Promise<boolean> {
  try {
    await set(key, value);
    return true;
  } catch {
    return false;
  }
}

async function safeDel(key: string): Promise<boolean> {
  try {
    await del(key);
    return true;
  } catch {
    return false;
  }
}

export function loadPlanDraft(): Promise<PlanDraftRecord | null> {
  return safeGet<PlanDraftRecord>(DRAFT_KEY_PLAN);
}

export function savePlanDraft(draft: PlanDraftRecord): Promise<boolean> {
  return safeSet(DRAFT_KEY_PLAN, draft);
}

export function clearPlanDraft(): Promise<boolean> {
  return safeDel(DRAFT_KEY_PLAN);
}

export function loadGrundkartaCache(): Promise<GrundkartaCacheRecord | null> {
  return safeGet<GrundkartaCacheRecord>(DRAFT_KEY_GRUNDKARTA);
}

export function saveGrundkartaCache(cache: GrundkartaCacheRecord): Promise<boolean> {
  return safeSet(DRAFT_KEY_GRUNDKARTA, cache);
}

export function clearGrundkartaCache(): Promise<boolean> {
  return safeDel(DRAFT_KEY_GRUNDKARTA);
}

export function loadCadUnderlaysCache(): Promise<CadUnderlaysCacheRecord | null> {
  return safeGet<CadUnderlaysCacheRecord>(DRAFT_KEY_CAD_UNDERLAYS);
}

export function saveCadUnderlaysCache(cache: CadUnderlaysCacheRecord): Promise<boolean> {
  return safeSet(DRAFT_KEY_CAD_UNDERLAYS, cache);
}

export function clearCadUnderlaysCache(): Promise<boolean> {
  return safeDel(DRAFT_KEY_CAD_UNDERLAYS);
}

export function loadSolstudieOverrides(): Promise<SolstudieOverridesRecord | null> {
  return safeGet<SolstudieOverridesRecord>(DRAFT_KEY_SOLSTUDIE);
}

export function saveSolstudieOverrides(overrides: SolstudieOverridesRecord): Promise<boolean> {
  return safeSet(DRAFT_KEY_SOLSTUDIE, overrides);
}
