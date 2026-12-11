import type {
  EngineFeature,
  ModelFrame,
  ModelWorkspaceSpec,
  PavingCardboardCutout,
  PhysicalModelBuildingMesh,
  PhysicalModelConfig,
  PlanMetadata,
  PlanProject,
  RidgeMode,
  SliceLimitExceededInfo,
  SurroundingBuildingOverride,
  SurroundingBuildingSummary,
  TerrainDemGrid,
  TerrainMesh3D,
  TerrainSliceLevel,
  WorkspacePaginationResult,
  CutoutWorkspaceCheckResult,
} from '../../../engine';
import type { SolstudieOverridesRecord } from '../../../io/draftStore';
import type { GrundkartaLayerRenderItem } from '../../../render/mapView';

export type PhysicalModelSubViewId = '3d' | 'slices' | 'paving';

export interface SheetFitResult {
  readonly cssPxPerMm: number;
  readonly cssW: number;
  readonly cssH: number;
}

export interface PhysicalModelViewContext {
  readonly stageEl: HTMLElement;
  readonly railEl: HTMLElement;
  readonly panelEl: HTMLElement;
  readonly stageNodesPrefix: readonly HTMLElement[];
  readonly emptyGuidanceBanner?: HTMLElement | null;
  readonly project: PlanProject;
  readonly metadata: PlanMetadata | null;
  readonly gkItems: readonly GrundkartaLayerRenderItem[];
  readonly baseName: string;
  readonly config: PhysicalModelConfig;
  readonly solOverrides: SolstudieOverridesRecord;
  readonly bindCardClearance: (card: HTMLElement, onPanelToggled?: () => void) => void;
  readonly onConfigChanged: (next: PhysicalModelConfig) => void;
  readonly onSolOverridesChanged: (next: SolstudieOverridesRecord) => void;
  readonly onFeedback: (fb: { kind: 'ok' | 'err'; message: string } | null) => void;
}

export interface PhysicalModelViewHandle {
  dispose(): void;
}

export interface ComputedModelData {
  readonly frame: ModelFrame;
  readonly terrainGrid: TerrainDemGrid;
  readonly terrainMesh: TerrainMesh3D;
  readonly slices: readonly TerrainSliceLevel[];
  readonly sliceLimitExceeded: SliceLimitExceededInfo | null;
  readonly slicePagination: WorkspacePaginationResult;
  readonly pavingFit: CutoutWorkspaceCheckResult;
  readonly oversizedParts: readonly string[];
  readonly buildings: readonly PhysicalModelBuildingMesh[];
  readonly summaries: readonly SurroundingBuildingSummary[];
  readonly cutout: PavingCardboardCutout;
  readonly gkBuildingFeatures: readonly EngineFeature[];
}

export interface SoftwareSceneController {
  setCameraPose(headingDeg: number, pitchDeg: number): void;
  setSelectedBuilding(sourceId: string | null): void;
  redraw(): void;
  dispose(): void;
}

export interface WebGl3dController {
  setCameraPreset(preset: 'sw' | 'ne' | 'top'): void;
  setSelectedBuilding(sourceId: string | null): void;
  resize(): void;
  dispose(): void;
}

export interface PmReadoutEls {
  dimsReadoutEl: HTMLElement | null;
  terrainSpanEl: HTMLElement | null;
  terrainWarnSlotEl: HTMLElement | null;
  sliceLimitWarnSlotEl: HTMLElement | null;
  sheetCountEl: HTMLElement | null;
  oversizedWarnSlotEl: HTMLElement | null;
  preExportSummaryEl: HTMLElement | null;
}

export interface PmPanelActions {
  readonly isDisposed: () => boolean;
  readonly getSubView: () => PhysicalModelSubViewId;
  readonly getCfg: () => PhysicalModelConfig;
  readonly getWorkspace: () => ModelWorkspaceSpec;
  readonly getData: () => ComputedModelData;
  readonly getSelectedBuildingId: () => string | null;
  readonly setSelectedBuildingId: (id: string | null) => void;
  readonly getShowOutsideBuildings: () => boolean;
  readonly setShowOutsideBuildings: (show: boolean) => void;
  readonly selectedBulkBuildingIds: Set<string>;
  readonly getBulkHeightDraft: () => string;
  readonly setBulkHeightDraft: (val: string) => void;
  readonly updateConfig: (
    next: PhysicalModelConfig,
    opts?: { readonly resyncPanel?: boolean },
  ) => void;
  readonly updateWorkspace: (
    nextWs: ModelWorkspaceSpec,
    opts?: { readonly resyncPanel?: boolean },
  ) => void;
  readonly updateBuildingOverride: (
    sourceId: string,
    patch: Partial<SurroundingBuildingOverride> & { readonly ridgeMode?: RidgeMode },
    opts?: {
      readonly syncDemolished?: boolean;
      readonly syncHeight?: boolean;
      readonly resyncPanel?: boolean;
    },
  ) => void;
  readonly applyBulkBuildingHeight: (targetIds: readonly string[], heightM: number) => void;
  readonly syncSceneSelectedBuilding: (id: string | null) => void;
  readonly renderRightPanel: () => void;
}
