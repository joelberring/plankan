import { createElement } from 'lucide';
import type {
  EngineFeature,
  PlanLayersMap,
  PlanMetadata,
  PlanProject,
  TopologyRepairResult,
  ValidationIssue,
  ValidationReport,
  ValidationSeverity,
} from '../../../engine';
import { getCachedEngineFeaturesForGpkgLayer, type GpkgDocument } from '../../../io/gpkg';
import type { GrundkartaLayerRenderItem, LabelPositionOverrides } from '../../../render/mapView';

export const CSS_PX_PER_MM = 96.0 / 25.4;

export function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 16): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export interface Step3State {
  readonly planLayers: PlanLayersMap;
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly grundkartaDoc?: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly planMetadata?: PlanMetadata | null;
  readonly crs: string;
  readonly profileId?: string;
  readonly viewCenter: { e: number; n: number };
  readonly viewOrigin: { e: number; n: number };
  readonly scaleDenominator: number;
  readonly focusedIssue: ValidationIssue | null;
  readonly labelPositions?: LabelPositionOverrides;
  readonly collapsedPanelSections?: Set<string>;
  readonly feedback?: { readonly kind: 'ok' | 'err'; readonly message: string } | null;
}

export interface Step3Callbacks {
  readonly onFocusIssue: (issue: ValidationIssue) => void;
  readonly onOpenInEditor: (issue: ValidationIssue | null) => void;
  readonly onGoToBlad: () => void;
  readonly onRevalidate: () => void;
  readonly onApplyRepairedProject?: (project: PlanProject, result: TopologyRepairResult) => void;
  readonly onFeedback?: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  readonly onUpdateMetadata?: (patch: Partial<PlanMetadata>) => void;
  readonly onGoToTeckenforklaring?: () => void;
}

export type MetaQuickFixField =
  | 'diarienummer'
  | 'kommunnamn'
  | 'plannamn'
  | 'huvudmannaskap'
  | 'kommunkod'
  | 'genomforandetid_ar';

export interface GranskaSession {
  activeLayers: PlanLayersMap;
  currentPlanMetadata: PlanMetadata;
  report: ValidationReport;
  activeSeverityFilter: 'ALL' | ValidationSeverity;
  localFocused: ValidationIssue | null;
  destroyed: boolean;
  schedulePreview: () => void;
  scheduleBackgroundMap: () => void;
  applyInlineMetadataPatch: (patch: Partial<PlanMetadata>) => void;
}

export function severityLabel(sev: ValidationSeverity): string {
  if (sev === 'ERROR') return 'Fel';
  if (sev === 'WARNING') return 'Varning';
  return 'Info';
}

export function fallbackPlanMetadata(crs: string): PlanMetadata {
  return {
    plan_uuid: '00000000-0000-4000-8000-000000000000',
    kommunkod: null,
    kommunnamn: null,
    plannamn: 'Detaljplan',
    diarienummer: null,
    aktbeteckning: null,
    lagrum: 'PBL (2010:900)',
    status: null,
    skede: null,
    datum_paborjad: null,
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: null,
    crs_plan: crs,
    crs_hojd: 'RH 2000',
    grundkarta_datum: null,
    upprattad_av: null,
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };
}

export function collectGrundkartaTableFeatures(
  grundkartaDoc: GpkgDocument | null | undefined,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  tableName: string,
): EngineFeature[] {
  const raw = grundkartaDoc?.layers[tableName];
  if (raw) {
    return [...getCachedEngineFeaturesForGpkgLayer(raw)];
  }
  const out: EngineFeature[] = [];
  for (const item of grundkartaLayers) {
    if (item.tableName === tableName) {
      out.push(...item.features);
    }
  }
  return out;
}
