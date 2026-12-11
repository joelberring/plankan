import { createElement } from 'lucide';
import {
  BoverketCatalog,
  isSweref99Epsg,
  parseEpsgCode,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanTemplateId,
} from '../../../engine';
import type { GpkgDocument } from '../../../io/gpkg';
import type { GrundkartaLayerState } from '../../panels/layerPanel';

export interface CadUnderlayRef {
  readonly fileName: string;
  readonly doc: GpkgDocument;
  readonly colorOverride: string;
}

export interface Step1State {
  planDoc: GpkgDocument | null;
  planFileName: string | null;
  grundkartaDoc: GpkgDocument | null;
  grundkartaFileName: string | null;
  cadUnderlays?: readonly CadUnderlayRef[];
  grundkartaLayers: GrundkartaLayerState[];
  collapsedGkGroups: Set<string>;
  viewCenter: { e: number; n: number };
  viewOrigin: { e: number; n: number };
  scaleDenominator: number;
  crs: string;
  catalog?: BoverketCatalog;
  profileId?: string;
  autoFitGrundkarta?: boolean;
  isDetailCollapsed?: boolean;
  collapsedPanelSections?: Set<string>;
  planMetadata?: PlanMetadata;
  feedback: { kind: 'ok' | 'err'; message: string } | null;
}

export interface Step1Callbacks {
  onAutoFitApplied?: () => void;
  onToggleDetailCollapsed?: (collapsed: boolean) => void;
  onCreateNewPlan: (templateId?: PlanTemplateId) => void;
  onOpenAbout?: () => void;
  onMetadataChanged?: (patch: Partial<PlanMetadata>) => void;
  onProfileChanged?: (profileId: string) => void;
  onOpenPlanMetadataModal?: () => void;
  shouldConfirmUnsavedFileChanges?: () => boolean;
  onConfirmUnsavedBeforeOpen?: () => Promise<boolean>;
  onPlanLoaded: (
    doc: GpkgDocument,
    fileName: string,
    rawBytes: Uint8Array,
    opts?: { readonly fromImport?: boolean },
  ) => void;
  onPlanSaved: (fileName: string, savedBytes: Uint8Array) => void;
  onGrundkartaLoaded: (doc: GpkgDocument, fileName: string, rawBytes: Uint8Array) => void;
  onCadUnderlayAdded?: (doc: GpkgDocument, fileName: string) => void;
  onRemoveCadUnderlay?: (fileName: string) => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onViewChanged: (centerE: number, centerN: number, scaleDenominator: number) => void;
  onCrsChanged: (crs: string) => void;
  onCursorMoved: (n: number, e: number) => void;
  onGrundkartaLayersChanged: () => void;
  onStartTaraChallenge?: () => void;
}

export interface DxfImportUiState {
  sourceCrs: string;
  progressEl: HTMLProgressElement | null;
  progressTextEl: HTMLElement | null;
}

export const CSS_PX_PER_MM = 96.0 / 25.4;

export function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 16): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function formatMetaValue(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  return String(val);
}

export function emptyPlanLayers(): PlanLayersMap {
  return {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
}

export function tryNormalizeSweref99(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /EPSG[:/]+(?:\d+[:/]+)?(\d{4,6})$/i.exec(trimmed);
  const normalized = match ? `EPSG:${match[1]}` : trimmed.toUpperCase();
  try {
    const code = parseEpsgCode(normalized);
    return isSweref99Epsg(code) ? `EPSG:${code}` : null;
  } catch {
    return null;
  }
}

export function detectNgpTargetCrs(jsonText: string, activeCrs: string): string {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const crsObj = parsed.crs as { properties?: { name?: unknown } } | undefined;
      const fromCrs = tryNormalizeSweref99(crsObj?.properties?.name);
      if (fromCrs) return fromCrs;

      const metaObj = parsed.planmetadata as { crs_plan?: unknown } | undefined;
      const fromMeta = tryNormalizeSweref99(metaObj?.crs_plan);
      if (fromMeta) return fromMeta;

      if (Array.isArray(parsed.features)) {
        for (const f of parsed.features) {
          if (!f || typeof f !== 'object') continue;
          const props = (f as { properties?: Record<string, unknown> }).properties;
          if (!props) continue;
          const typ = String(props.objekt_typ ?? props.featureType ?? props.objekttyp ?? '').toLowerCase();
          if (typ.includes('planomr') || props.plan_uuid) {
            const fromFeature = tryNormalizeSweref99(props.crs_plan);
            if (fromFeature) return fromFeature;
          }
        }
      }
    }
  } catch {
    // Let importDetaljplanNgpV4 surface JSON parse errors clearly
  }
  return tryNormalizeSweref99(activeCrs) ?? 'EPSG:3011';
}
