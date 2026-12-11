import type {
  EngineFeature,
  IllustrationStudioDocument,
  PageFormat,
  PageOrientation,
  PhysicalModelConfig,
  PlanLayersMap,
  PlanMetadata,
  PlanTemplateId,
  SectionLineDef,
  SheetDisplayOptions,
  SheetLayoutConfig,
  ValidationIssue,
} from '../../engine';
import type {
  ExtraLayerToggles,
  PlanDraftRecord,
  SolstudieOverridesRecord,
} from '../../io/draftStore';
import type { FileSaveHandle } from '../../io/files';
import type { GpkgDocument } from '../../io/gpkg';
import type { GrundkartaLayerRenderItem, LabelPositionOverrides } from '../../render/mapView';
import type { CameraPresetId } from '../../three/volumeScene';
import type { TaraLeaderboardEntry, TaraProgressState } from '../game/taraChallenge';
import type { TaraHudHandle } from '../game/taraUi';
import type { PlanLegendItem } from '../legend/planLegend';
import type { GrundkartaLayerState } from '../panels/layerPanel';
import type { CadUnderlayRef } from '../steps/step1Underlag';
import type { Step2LegendBrowserUiState } from '../steps/step2Teckenforklaring';
import type { SolstudieMode, Step4TabId } from '../steps/step4Blad';
import type { PlanbeskrivningUiState } from '../steps/step5Leverera';
import type { DrawController } from '../tools/drawController';

export interface ExportPdfHookOptions {
  readonly pageFormat?: PageFormat;
  readonly orientation?: PageOrientation;
  readonly scale?: number;
  readonly autoScale?: boolean;
  readonly columns?: 'auto' | 1 | 2 | 3;
}

export interface ExportSolstudiePdfHookOptions extends ExportPdfHookOptions {
  readonly dates?: readonly string[];
  readonly hours?: readonly (number | string)[];
  readonly defaultExistingHeightM?: number;
  readonly buildingHeightById?: Readonly<Record<string, number>>;
  readonly demolishedBuildingIds?: readonly string[];
}

export type StepId = 1 | 2 | 3 | 4 | 5 | 6;

export interface AppState {
  activeStep: StepId;
  step4Tab: Step4TabId;
  illustrationStyleId: string;
  illustrationStudio: IllustrationStudioDocument;
  volumeStyleId: string;
  volumeCameraPreset: CameraPresetId;
  solstudieDates: string[];
  solstudieHours: Array<number | string>;
  solstudieOverrides: SolstudieOverridesRecord;
  solstudieMode: SolstudieMode;
  solstudieSunHoursDate: string;
  physicalModelConfig: PhysicalModelConfig;
  planbeskrivningState: PlanbeskrivningUiState | null;
  planDoc: GpkgDocument | null;
  planFileName: string | null;
  planMetadata: PlanMetadata;
  grundkartaDoc: GpkgDocument | null;
  grundkartaFileName: string | null;
  cadUnderlays: CadUnderlayRef[];
  grundkartaLayers: GrundkartaLayerState[];
  collapsedGkGroups: Set<string>;
  viewCenter: { e: number; n: number };
  viewOrigin: { e: number; n: number };
  cursorCoord: { n: number; e: number } | null;
  scaleDenominator: number;
  crs: string;
  sheetConfig: SheetLayoutConfig;
  sheetDisplayOptions: SheetDisplayOptions;
  focusedIssue: ValidationIssue | null;
  draftSavedAt: number | null;
  fileSavedAt: number | null;
  hasUnsavedFileChanges: boolean;
  isOmModalOpen: boolean;
  isPlanMetaModalOpen: boolean;
  kommunDialog: { readonly mode: 'new' | 'complete'; readonly templateId?: PlanTemplateId } | null;
  isHelpModalOpen: boolean;
  isPanelCollapsed: boolean;
  isUnderlagDetailCollapsed: boolean;
  collapsedPanelSections: Set<string>;
  planLegend: PlanLegendItem[];
  extraLayerToggles: ExtraLayerToggles;
  legendBrowserUi: Step2LegendBrowserUiState;
  activeLegendItemId: string | null;
  labelPositions: LabelPositionOverrides;
  sectionLines: SectionLineDef[];
  activeSectionId: string | null;
  autosaveEnabled: boolean;
  isAutosavePopoverOpen: boolean;
  pendingDraft: PlanDraftRecord | null;
  feedback: { kind: 'ok' | 'err'; message: string; step?: StepId } | null;
}

export interface TaraAppSnapshot {
  readonly activeStep: StepId;
  readonly step4Tab: Step4TabId;
  readonly planDoc: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly planMetadata: PlanMetadata;
  readonly grundkartaDoc: GpkgDocument | null;
  readonly grundkartaFileName: string | null;
  readonly cadUnderlays: CadUnderlayRef[];
  readonly grundkartaLayers: GrundkartaLayerState[];
  readonly collapsedGkGroups: Set<string>;
  readonly viewCenter: { e: number; n: number };
  readonly viewOrigin: { e: number; n: number };
  readonly cursorCoord: { n: number; e: number } | null;
  readonly scaleDenominator: number;
  readonly crs: string;
  readonly sheetConfig: SheetLayoutConfig;
  readonly sheetDisplayOptions: SheetDisplayOptions;
  readonly focusedIssue: ValidationIssue | null;
  readonly draftSavedAt: number | null;
  readonly fileSavedAt: number | null;
  readonly hasUnsavedFileChanges: boolean;
  readonly planLegend: PlanLegendItem[];
  readonly legendBrowserUi: Step2LegendBrowserUiState;
  readonly extraLayerToggles: ExtraLayerToggles;
  readonly activeLegendItemId: string | null;
  readonly labelPositions: LabelPositionOverrides;
  readonly solstudieMode: SolstudieMode;
  readonly solstudieSunHoursDate: string;
  readonly physicalModelConfig: PhysicalModelConfig;
  readonly planbeskrivningState: PlanbeskrivningUiState | null;
  readonly pendingDraft: PlanDraftRecord | null;
  readonly feedback: { kind: 'ok' | 'err'; message: string; step?: StepId } | null;
}

export interface TaraSessionState {
  readonly startedAtMs: number;
  showTip: boolean;
  hasVisitedStep4Valid: boolean;
  finished: {
    readonly playerTimeMs: number;
    readonly taraTimeMs: number;
    readonly beatPreviousTara: boolean;
    readonly latestRunId: string;
    entries: TaraLeaderboardEntry[];
  } | null;
}

export interface UnsavedConfirmState {
  readonly actionLabel: string;
  readonly resolve: (result: 'save' | 'discard' | 'cancel') => void;
}

export interface RelocatePlanDialogState {
  readonly planCenter: readonly [number, number];
  readonly gkCenter: readonly [number, number];
  readonly distM: number;
  readonly gkBounds: readonly [number, number, number, number];
}

export interface AppHost {
  readonly state: AppState;
  cadController: DrawController;
  gkSnapDirty: boolean;
  controllerSyncedRev: number;
  autosaveFileHandle: FileSaveHandle | null;
  pendingAutoFitGrundkarta: boolean;
  unsavedConfirmState: UnsavedConfirmState | null;
  relocatePlanDialog: RelocatePlanDialogState | null;
  draftSaveTimer: number | null;
  diskSaveTimer: number | null;
  draftSavePending: boolean;
  draftSavingInFlight: boolean;
  taraModal: 'intro' | 'finish' | null;
  taraSession: TaraSessionState | null;
  taraPreSnapshot: TaraAppSnapshot | null;
  taraHudHandle: TaraHudHandle | null;
  taraTimerId: number | null;
  coordNEl: HTMLElement | null;
  coordEEl: HTMLElement | null;
  scaleEl: HTMLElement | null;
  savedEl: HTMLElement | null;
  fileStateEl: HTMLElement | null;
  autosavePopoverEl: HTMLElement | null;
  autosaveBtnEl: HTMLButtonElement | null;
  brandProjectEl: HTMLElement | null;
  render(): void;
  navigateToStep(targetStep: StepId): void;
  updateStatusCoords(n: number, e: number): void;
  updateStatusScale(scaleDenominator: number): void;
  updateStatusSaveState(): void;
  markUnsavedFileChanges(): void;
  scheduleDraftSave(): void;
  saveCurrentPlan(opts?: { readonly pickNewFile?: boolean }): Promise<boolean>;
  syncControllerToPlanDoc(): PlanLayersMap;
  rebuildControllerFromPlanDoc(doc: GpkgDocument | null): void;
  hasControllerContent(): boolean;
  applyMetadataPatch(patch: Partial<PlanMetadata>): void;
  applyCrsChange(nextCrs: string, opts?: { readonly reprojectCoordinates?: boolean }): void;
  collectGrundkartaFeatures(): EngineFeature[];
  buildCombinedCadRenderItems(includeUnderlays?: boolean): GrundkartaLayerRenderItem[];
  buildGrundkartaLayerStates(
    doc: GpkgDocument,
    savedVisibility?: Readonly<Record<string, boolean>>,
  ): GrundkartaLayerState[];
  persistCadUnderlaysCache(): Promise<void>;
  addCadUnderlayDoc(doc: GpkgDocument, fileName: string): void;
  removeCadUnderlay(fileName: string): void;
  promptAddCadUnderlay(): Promise<void>;
  evaluateTaraChallengeProgress(): TaraProgressState | null;
  openTaraIntro(): void;
  startTaraChallenge(): void;
  exitTaraChallenge(keepPracticePlan: boolean): void;
  requestCreateNewPlan(templateId?: PlanTemplateId): void;
  ensureUnsavedChangesHandled(actionLabel: string): Promise<boolean>;
  createNewPlanFromTemplate(choice: {
    readonly templateId: PlanTemplateId;
    readonly kommun: import('../../engine').Kommun;
    readonly crs: string;
    readonly profileId: string;
    readonly plannamn: string;
    readonly startMode?: 'underlag' | 'rita';
  }): void;
  relocatePlanToGrundkarta(
    dx: number,
    dy: number,
    targetCenter: readonly [number, number],
  ): void;
  restorePendingDraft(): Promise<void>;
  discardPendingDraft(): Promise<void>;
  buildDraftRecord(
    planGpkgBytes: Uint8Array,
    fileName: string | null,
    savedAt?: string,
  ): PlanDraftRecord;
  formatDraftStatusText(): string;
  formatFileStatusText(): string;
  syncAutosaveButtonLabel(): void;
  feedbackForStep(step: StepId): { kind: 'ok' | 'err'; message: string } | null;
}
