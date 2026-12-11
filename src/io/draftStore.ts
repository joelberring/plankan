import { del, get, set } from 'idb-keyval';
import type {
  IllustrationStudioDocument,
  NgpReadinessReport,
  PhysicalModelConfig,
  PlanSection,
} from '../engine';

export const DRAFT_KEY_PLAN = 'plan_draft';
export const DRAFT_KEY_GRUNDKARTA = 'grundkarta_cache';
export const DRAFT_KEY_CAD_UNDERLAYS = 'cad_underlays_cache';
export const DRAFT_KEY_SOLSTUDIE = 'solstudie_overrides';

export type SolstudieModeDraft = 'matrix' | 'sunhours';

export interface PlanbeskrivningDraftState {
  readonly sections: readonly PlanSection[];
  readonly sourceDocxBytes: Uint8Array | string | null;
  readonly sourceFileName: string | null;
  readonly readinessReport: NgpReadinessReport | null;
  readonly docMeta?: Record<string, unknown> | null;
}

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
  solstudieMode?: SolstudieModeDraft;
  solstudieSunHoursDate?: string;
  physicalModelConfig?: PhysicalModelConfig;
  planbeskrivningState?: PlanbeskrivningDraftState | null;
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

function stripSecretKeys(
  raw: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const lower = k.toLowerCase();
    if (
      lower.includes('apikey') ||
      lower.includes('api_key') ||
      lower.includes('secret') ||
      lower.includes('token') ||
      lower === 'authorization'
    ) {
      continue;
    }
    out[k] = v;
  }
  return out;
}

export function decodeDraftSourceDocxBytes(
  raw: Uint8Array | string | null | undefined,
): Uint8Array | null {
  if (!raw) return null;
  if (raw instanceof Uint8Array) {
    return new Uint8Array(raw);
  }
  if (typeof raw === 'string') {
    try {
      const bin = atob(raw);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    } catch {
      return null;
    }
  }
  return null;
}

export function sanitizePlanbeskrivningDraft(
  pb: PlanbeskrivningDraftState | null | undefined,
): PlanbeskrivningDraftState | null {
  if (!pb || typeof pb !== 'object') return null;
  const sections = Array.isArray(pb.sections) ? [...pb.sections] : [];
  const sourceDocxBytes =
    pb.sourceDocxBytes instanceof Uint8Array
      ? new Uint8Array(pb.sourceDocxBytes)
      : typeof pb.sourceDocxBytes === 'string'
        ? pb.sourceDocxBytes
        : null;
  const sourceFileName = typeof pb.sourceFileName === 'string' ? pb.sourceFileName : null;
  const readinessReport =
    pb.readinessReport && typeof pb.readinessReport === 'object' ? pb.readinessReport : null;
  const docMeta = stripSecretKeys(pb.docMeta ?? null);
  return {
    sections,
    sourceDocxBytes,
    sourceFileName,
    readinessReport,
    docMeta,
  };
}

export function loadPlanDraft(): Promise<PlanDraftRecord | null> {
  return safeGet<PlanDraftRecord>(DRAFT_KEY_PLAN);
}

export function savePlanDraft(draft: PlanDraftRecord): Promise<boolean> {
  const sanitizedDraft: PlanDraftRecord = {
    ...draft,
    planbeskrivningState:
      draft.planbeskrivningState !== undefined
        ? sanitizePlanbeskrivningDraft(draft.planbeskrivningState)
        : undefined,
  };
  return safeSet(DRAFT_KEY_PLAN, sanitizedDraft);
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
