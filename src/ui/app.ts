import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  createElement,
  Download,
  FolderOpen,
  HelpCircle,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Save,
  TriangleAlert,
  X,
} from 'lucide';
import {
  NEUTRAL_PROFILE_ID,
  KOMMUNER,
  CRS_FRIENDLY_NAMES,
  defaultCrsForKommun,
  defaultProfileForKommun,
  findKommun,
  getProfile,
  listProfiles,
  type Kommun,
  build3dEnvelope,
  computePlanRawBounds,
  createDefaultPhysicalModelConfig,
  createDefaultStudioDocument,
  createPlanTemplateProject,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  DEFAULT_STUDIO_STYLE_ID,
  defaultOriginForCrs,
  defaultStudioCaptionTitle,
  deleteSelectionWithCleanup,
  exportDetaljplanNgpV4,
  extractPlanMetadata,
  formatera,
  gpkgLayersToEngineLayers,
  kommunCenterSweref,
  listIllustrationStyles,
  parseStudioDocument,
  PLAN_TEMPLATES,
  PlanarGraph,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  transformCoord,
  type EngineFeature,
  type EngineGeometry,
  type FeatureProperties,
  type GraphSelectionTarget,
  type IllustrationStudioDocument,
  type MultiPolygon2D,
  type PageFormat,
  type PageOrientation,
  type PhysicalModelConfig,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanTemplateId,
  type Polygon2D,
  type PropertyScalar,
  type Ring2D,
  type SectionLineDef,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
  type ValidationIssue,
} from '../engine';
import {
  createEmptyPlanGpkg,
  exportGpkg,
  getCachedEngineFeaturesForGpkgLayer,
  getDocumentCrsString,
  getLayerSummary,
  loadGpkg,
  syncEngineLayersToGpkgDoc,
  type GpkgDocument,
} from '../io/gpkg';
import {
  openBinaryFile,
  saveBinaryFileWithHandle,
  supportsDirectFileAutosave,
  writeBinaryToFileHandle,
  type FileSaveHandle,
} from '../io/files';
import { DEFAULT_ARC_MAX_SAGITTA_M } from '../io/dxf';
import {
  isDwgBytesHeader,
  parseDwgToGpkgInWorker,
  parseDxfToGpkgInWorker,
} from '../io/workerRunner';
import {
  clearCadUnderlaysCache,
  clearPlanDraft,
  createDefaultExtraLayerToggles,
  decodeDraftSourceDocxBytes,
  loadCadUnderlaysCache,
  loadGrundkartaCache,
  loadPlanDraft,
  loadSolstudieOverrides,
  sanitizePlanbeskrivningDraft,
  saveCadUnderlaysCache,
  saveGrundkartaCache,
  savePlanDraft,
  saveSolstudieOverrides,
  type CadUnderlayCacheEntry,
  type ExtraLayerToggles,
  type PlanDraftRecord,
  type SolstudieOverridesRecord,
} from '../io/draftStore';
import { CanvasBackend } from '../render/canvasBackend';
import {
  chooseMapFitScale,
  computePlanBounds,
  computeRobustGrundkartaBounds,
  getFilteredGkSublayerFeatures,
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
} from '../render/mapView';
import {
  exportIllustrationsplanPdfBytes,
  renderIllustrationsplanPngDataUrl,
} from '../sheet/illustrationSheet';
import { createSbkSheetModel } from '../sheet/sheetModel';
import { exportPlankartaPdfBytes } from '../sheet/sheetPdf';
import { exportSolstudiePdfBytes } from '../sheet/solSheet';
import { exportVolymstudiePdfBytes } from '../sheet/volumeSheet';
import { buildVolumeObjMtl, type ObjMtlResult } from '../three/objExport';
import {
  renderVolumeSnapshot,
  type CameraPresetId,
  type VolumeSnapshotOptions,
  type VolumeSnapshotResult,
} from '../three/volumeScene';
import { BoverketCatalog } from '../engine';
import type { LabelPositionOverrides } from '../render/mapView';
import { getSwedishLayerLabel, I18N_SV } from './i18n-sv';
import {
  buildFeaturePropsFromLegendItem,
  createDefaultStarterLegend,
  derivePlanLegendFromLayers,
  legendItemDisplayTitle,
  legendSignature,
  type PlanLegendItem,
} from './legend/planLegend';
import { renderHelpModal } from './panels/helpModal';
import type { GrundkartaLayerState } from './panels/layerPanel';
import { renderStep1Underlag, type CadUnderlayRef } from './steps/step1Underlag';
import {
  createDefaultLegendBrowserUiState,
  renderStep2Teckenforklaring,
  type Step2LegendBrowserUiState,
} from './steps/step2Teckenforklaring';
import { renderStep2Rita } from './steps/step2Rita';
import { isMetadataIssue, renderStep3Granska } from './steps/step3Granska';
import {
  buildEffectiveDisplayOptions,
  buildGrundkartaItemsForSheet,
  buildPlanProjectForSheet,
  renderStep4Blad,
  type SolstudieMode,
  type Step4TabId,
} from './steps/step4Blad';
import {
  buildDeliveryZipBytes,
  renderStep5Leverera,
  type PlanbeskrivningUiState,
} from './steps/step5Leverera';
import { DrawController } from './tools/drawController';
import { installGlobalTooltip, setElementTooltip, type TooltipController } from './tooltip';
import {
  createTaraGrundkartaDoc,
  createTaraPlanMetadata,
  createTaraStarterGraph,
  TARA_CRS,
  TARA_INITIAL_SCALE,
  TARA_VIEW_CENTER,
} from './game/taraScene';
import {
  computeTaraRecordMs,
  didBeatPreviousTaraTarget,
  evaluateTaraProgress,
  getBestHumanTimeMs,
  loadTaraLeaderboard,
  renameTaraLeaderboardEntry,
  saveTaraRun,
  type TaraLeaderboardEntry,
  type TaraProgressState,
} from './game/taraChallenge';
import {
  createTaraHudBar,
  renderTaraFinishModal,
  renderTaraIntroModal,
  type TaraHudHandle,
} from './game/taraUi';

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

interface WindowWithRefHelper extends Window {
  __planverktygetRenderReference1500?: () => string;
  __planverktygetExportSheetPdf?: (opts?: ExportPdfHookOptions) => Promise<Uint8Array>;
  __planverktygetRenderIllustrationPng?: (
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ) => string;
  __planverktygetExportIllustrationPdf?: (
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ) => Promise<Uint8Array>;
  __planverktygetRenderVolumeSnapshot?: (
    styleId?: string,
    opts?: VolumeSnapshotOptions,
  ) => VolumeSnapshotResult;
  __planverktygetExportVolumePdf?: (
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ) => Promise<Uint8Array>;
  __planverktygetBuildVolumeObjMtl?: (styleId?: string) => ObjMtlResult;
  __planverktygetExportSolstudiePdf?: (
    opts?: ExportSolstudiePdfHookOptions,
  ) => Promise<Uint8Array>;
  __planverktygetExportNgpV4?: () => string;
  __planverktygetExportDeliveryZip?: () => Promise<Uint8Array>;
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

function emptyPlanLayersMap(): PlanLayersMap {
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

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function createDefaultPlanMetadata(crs = 'EPSG:3011'): PlanMetadata {
  return {
    plan_uuid: createUuid(),
    kommunkod: null,
    kommunnamn: null,
    plannamn: 'Ny detaljplan',
    diarienummer: null,
    aktbeteckning: null,
    lagrum: 'PBL (2010:900)',
    status: 'Påbörjad',
    skede: 'Samråd',
    datum_paborjad: null,
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: 'Kommunalt',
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

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '15');
  el.setAttribute('height', '15');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function formatTimeHHMM(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

const AUTOSAVE_PREF_KEY = 'plankan_autosave_enabled';

function loadAutosavePref(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(AUTOSAVE_PREF_KEY) !== '0';
    }
  } catch {
    // Ignore storage restrictions
  }
  return true;
}

function saveAutosavePref(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(AUTOSAVE_PREF_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore storage restrictions
  }
}

interface TaraAppSnapshot {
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

interface TaraSessionState {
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

export class PlanverktygetApp {
  private readonly root: HTMLElement;
  private state: AppState;
  private cadController: DrawController;
  private gkSnapDirty = false;
  private readonly handleKeyDownBound: (ev: KeyboardEvent) => void;
  private readonly handlePageHideBound: () => void;
  private readonly handleBeforeUnloadBound: (ev: BeforeUnloadEvent) => void;
  private readonly handleVisibilityChangeBound: () => void;
  private readonly handleDocPointerDownBound: (ev: PointerEvent) => void;
  private cleanupActiveStep: (() => void) | null = null;
  private readonly tooltipCtrl: TooltipController;
  private coordNEl: HTMLElement | null = null;
  private coordEEl: HTMLElement | null = null;
  private scaleEl: HTMLElement | null = null;
  private savedEl: HTMLElement | null = null;
  private fileStateEl: HTMLElement | null = null;
  private autosavePopoverEl: HTMLElement | null = null;
  private autosaveBtnEl: HTMLButtonElement | null = null;
  private brandProjectEl: HTMLElement | null = null;
  private autosaveFileHandle: FileSaveHandle | null = null;
  private controllerSyncedRev = 0;
  private unsavedConfirmState: {
    readonly actionLabel: string;
    readonly resolve: (result: 'save' | 'discard' | 'cancel') => void;
  } | null = null;
  private relocatePlanDialog: {
    readonly planCenter: readonly [number, number];
    readonly gkCenter: readonly [number, number];
    readonly distM: number;
    readonly gkBounds: readonly [number, number, number, number];
  } | null = null;
  private pendingAutoFitGrundkarta = false;
  private draftSaveTimer: number | null = null;
  private diskSaveTimer: number | null = null;
  private draftSavePending = false;
  private draftSavingInFlight = false;
  private taraModal: 'intro' | 'finish' | null = null;
  private taraSession: TaraSessionState | null = null;
  private taraPreSnapshot: TaraAppSnapshot | null = null;
  private taraHudHandle: TaraHudHandle | null = null;
  private taraTimerId: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.tooltipCtrl = installGlobalTooltip(this.root);
    const [initE, initN] = defaultOriginForCrs('EPSG:3011');
    this.state = {
      activeStep: 1,
      step4Tab: 'plankarta',
      illustrationStyleId: DEFAULT_STUDIO_STYLE_ID,
      illustrationStudio: createDefaultStudioDocument(),
      volumeStyleId: 'material',
      volumeCameraPreset: 'sw',
      solstudieDates: SOL_DATE_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.dateIso),
      solstudieHours: [...SOL_DEFAULT_HOURS],
      solstudieOverrides: {
        defaultExistingHeightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
        buildingHeightById: {},
        demolishedBuildingIds: [],
      },
      solstudieMode: 'matrix',
      solstudieSunHoursDate: '2027-06-21',
      physicalModelConfig: createDefaultPhysicalModelConfig(),
      planbeskrivningState: null,
      planDoc: null,
      planFileName: null,
      planMetadata: createDefaultPlanMetadata('EPSG:3011'),
      grundkartaDoc: null,
      grundkartaFileName: null,
      cadUnderlays: [],
      grundkartaLayers: [],
      collapsedGkGroups: new Set<string>(),
      viewCenter: { e: initE, n: initN },
      viewOrigin: { e: initE, n: initN },
      cursorCoord: { n: initN, e: initE },
      scaleDenominator: 500,
      crs: 'EPSG:3011',
      sheetConfig: {
        pageFormat: 'B2',
        orientation: 'landscape',
        scale: 500,
        autoScale: true,
        profileId: NEUTRAL_PROFILE_ID,
        columns: 'auto',
      },
      sheetDisplayOptions: {},
      focusedIssue: null,
      draftSavedAt: null,
      fileSavedAt: null,
      hasUnsavedFileChanges: false,
      isOmModalOpen: false,
      isPlanMetaModalOpen: false,
      kommunDialog: null,
      isHelpModalOpen: false,
      isPanelCollapsed: false,
      isUnderlagDetailCollapsed: false,
      collapsedPanelSections: new Set<string>(['step4:standardtexts']),
      planLegend: [],
      extraLayerToggles: createDefaultExtraLayerToggles(),
      legendBrowserUi: createDefaultLegendBrowserUiState(),
      activeLegendItemId: null,
      labelPositions: {},
      sectionLines: [],
      activeSectionId: null,
      autosaveEnabled: loadAutosavePref(),
      isAutosavePopoverOpen: false,
      pendingDraft: null,
      feedback: null,
    };
    this.cadController = new DrawController(new PlanarGraph(), []);

    this.handleKeyDownBound = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        if (this.state.planDoc) {
          void this.saveCurrentPlan();
        }
        return;
      }
      if (ev.key === 'Escape') {
        if (this.state.isAutosavePopoverOpen) {
          this.state.isAutosavePopoverOpen = false;
          if (this.autosavePopoverEl) this.autosavePopoverEl.hidden = true;
          this.autosaveBtnEl?.setAttribute('aria-expanded', 'false');
        }
        if (this.unsavedConfirmState) {
          const pending = this.unsavedConfirmState;
          this.unsavedConfirmState = null;
          this.render();
          pending.resolve('cancel');
          return;
        }
        if (this.relocatePlanDialog) {
          this.relocatePlanDialog = null;
          this.render();
          return;
        }
        if (
          this.state.isHelpModalOpen ||
          this.state.isOmModalOpen ||
          this.state.isPlanMetaModalOpen ||
          this.taraModal === 'intro'
        ) {
          this.state.isHelpModalOpen = false;
          this.state.isOmModalOpen = false;
          this.state.isPlanMetaModalOpen = false;
          if (this.taraModal === 'intro') {
            this.taraModal = null;
          }
          this.render();
        }
      }
    };
    this.handlePageHideBound = () => {
      if (this.state.autosaveEnabled && this.draftSavePending && this.state.planDoc) {
        void this.flushDraftSave();
      }
    };
    this.handleBeforeUnloadBound = (ev: BeforeUnloadEvent) => {
      if (this.state.autosaveEnabled && this.draftSavePending && this.state.planDoc) {
        void this.flushDraftSave();
      }
      if (!this.taraSession && this.state.planDoc !== null && this.state.hasUnsavedFileChanges) {
        ev.preventDefault();
        ev.returnValue = '';
      }
    };
    this.handleVisibilityChangeBound = () => {
      if (
        document.visibilityState === 'hidden' &&
        this.state.autosaveEnabled &&
        this.draftSavePending &&
        this.state.planDoc
      ) {
        void this.flushDraftSave();
      }
    };
    this.handleDocPointerDownBound = (ev: PointerEvent) => {
      if (!this.state.isAutosavePopoverOpen || !this.autosavePopoverEl) return;
      const wrap = this.autosavePopoverEl.parentElement;
      if (ev.target instanceof Node && wrap && !wrap.contains(ev.target)) {
        this.state.isAutosavePopoverOpen = false;
        this.autosavePopoverEl.hidden = true;
        this.autosaveBtnEl?.setAttribute('aria-expanded', 'false');
      }
    };
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('pagehide', this.handlePageHideBound);
    window.addEventListener('beforeunload', this.handleBeforeUnloadBound);
    document.addEventListener('visibilitychange', this.handleVisibilityChangeBound);
    window.addEventListener('pointerdown', this.handleDocPointerDownBound, true);
    const winHelper = window as WindowWithRefHelper;
    winHelper.__planverktygetRenderReference1500 = () => this.renderReference1500Png();
    winHelper.__planverktygetExportSheetPdf = (opts) => this.exportSheetPdfForHook(opts);
    winHelper.__planverktygetRenderIllustrationPng = (styleId, opts) =>
      this.renderIllustrationPngForHook(styleId, opts);
    winHelper.__planverktygetExportIllustrationPdf = (styleId, opts) =>
      this.exportIllustrationPdfForHook(styleId, opts);
    winHelper.__planverktygetRenderVolumeSnapshot = (styleId, opts) =>
      this.renderVolumeSnapshotForHook(styleId, opts);
    winHelper.__planverktygetExportVolumePdf = (styleId, opts) =>
      this.exportVolumePdfForHook(styleId, opts);
    winHelper.__planverktygetBuildVolumeObjMtl = (styleId) =>
      this.buildVolumeObjMtlForHook(styleId);
    winHelper.__planverktygetExportSolstudiePdf = (opts) =>
      this.exportSolstudiePdfForHook(opts);
    winHelper.__planverktygetExportNgpV4 = () => this.exportNgpV4ForHook();
    winHelper.__planverktygetExportDeliveryZip = () => this.exportDeliveryZipForHook();
    void this.restoreSolstudieOverrides();
    void this.checkInitialDraft();
    this.render();
  }

  private async checkInitialDraft(): Promise<void> {
    try {
      const draft = await loadPlanDraft();
      if (!draft || this.state.planDoc) return;
      this.state.pendingDraft = draft;
      this.render();
    } catch {
      // Ignorera lagringsfel i begränsade webbläsarlägen
    }
  }

  private async restorePendingDraft(): Promise<void> {
    const draft = this.state.pendingDraft;
    if (!draft) return;
    try {
      const doc = await loadGpkg(draft.planGpkgBytes);
      this.state.planDoc = doc;
      this.state.planFileName = draft.fileName ?? 'utkast.gpkg';
      this.state.focusedIssue = null;
      this.state.pendingDraft = null;
      const docCrs = draft.crs ?? getDocumentCrsString(doc);
      if (docCrs) this.state.crs = docCrs;

      if (draft.sheetDisplayOptions) {
        this.state.sheetDisplayOptions = {
          ...(draft.sheetDisplayOptions as SheetDisplayOptions),
        };
      }
      if (draft.sheetConfig) {
        this.state.sheetConfig = {
          ...this.state.sheetConfig,
          ...(draft.sheetConfig as Partial<SheetLayoutConfig>),
        };
      }

      this.rebuildControllerFromPlanDoc(doc);
      if (draft.planMeta) {
        this.applyMetadataPatch(draft.planMeta as Partial<PlanMetadata>);
        this.syncControllerToPlanDoc();
      }

      const derivedLegend = derivePlanLegendFromLayers(
        gpkgLayersToEngineLayers(doc.layers),
        BoverketCatalog.load(),
      );
      if (Array.isArray(draft.planLegend)) {
        const seenSigs = new Set(derivedLegend.map((i) => legendSignature(i)));
        for (const raw of draft.planLegend as PlanLegendItem[]) {
          if (raw && typeof raw === 'object' && typeof raw.beteckning === 'string') {
            const sig = legendSignature(raw);
            if (!seenSigs.has(sig)) {
              seenSigs.add(sig);
              derivedLegend.push(raw);
            }
          }
        }
      }
      this.state.planLegend = derivedLegend;
      this.state.extraLayerToggles = draft.extraLayerToggles
        ? { ...createDefaultExtraLayerToggles(), ...draft.extraLayerToggles }
        : createDefaultExtraLayerToggles();
      this.state.activeLegendItemId = null;
      this.state.labelPositions = draft.labelPositions ? { ...draft.labelPositions } : {};
      this.state.sectionLines = Array.isArray(draft.sectionLines)
        ? (draft.sectionLines as SectionLineDef[])
        : [];
      this.state.activeSectionId =
        typeof draft.activeSectionId === 'string' ? draft.activeSectionId : null;
      this.state.illustrationStudio = draft.illustrationStudio
        ? parseStudioDocument(JSON.stringify(draft.illustrationStudio))
        : createDefaultStudioDocument(this.state.planMetadata.plannamn);
      this.state.illustrationStyleId = this.state.illustrationStudio.studioStyleId;
      this.state.solstudieMode =
        draft.solstudieMode === 'sunhours' ? 'sunhours' : 'matrix';
      this.state.solstudieSunHoursDate =
        typeof draft.solstudieSunHoursDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(draft.solstudieSunHoursDate)
          ? draft.solstudieSunHoursDate
          : '2027-06-21';
      this.state.physicalModelConfig = draft.physicalModelConfig
        ? createDefaultPhysicalModelConfig(draft.physicalModelConfig)
        : createDefaultPhysicalModelConfig();
      const sanitizedPb = sanitizePlanbeskrivningDraft(draft.planbeskrivningState ?? null);
      this.state.planbeskrivningState = sanitizedPb
        ? {
            sections: sanitizedPb.sections,
            sourceDocxBytes: decodeDraftSourceDocxBytes(sanitizedPb.sourceDocxBytes),
            sourceFileName: sanitizedPb.sourceFileName,
            readinessReport: sanitizedPb.readinessReport,
            docMeta: sanitizedPb.docMeta ?? null,
          }
        : null;
      this.autosaveFileHandle = null;
      this.state.legendBrowserUi = createDefaultLegendBrowserUiState();

      const bounds = computePlanBounds(gpkgLayersToEngineLayers(doc.layers));
      if (bounds) {
        const cx = 0.5 * (bounds[0] + bounds[2]);
        const cy = 0.5 * (bounds[1] + bounds[3]);
        this.state.viewCenter = { e: cx, n: cy };
        this.state.viewOrigin = { e: cx, n: cy };
        this.state.cursorCoord = { n: cy, e: cx };
      }

      if (!this.state.grundkartaDoc) {
        const gkCache = await loadGrundkartaCache();
        if (gkCache) {
          try {
            const gkDoc = await loadGpkg(gkCache.grundkartaGpkgBytes);
            this.state.grundkartaDoc = gkDoc;
            this.state.grundkartaFileName = gkCache.fileName ?? 'grundkarta.gpkg';
            this.state.grundkartaLayers = [
              ...this.state.grundkartaLayers.filter((l) => l.isCadUnderlay),
              ...this.buildGrundkartaLayerStates(gkDoc, gkCache.layerVisibility),
            ];
            this.gkSnapDirty = true;
          } catch {
            // Ignorera trasig grundkartecache utan att avbryta planåterställning
          }
        }
      }

      if (this.state.cadUnderlays.length === 0) {
        const ulCache = await loadCadUnderlaysCache();
        if (ulCache && ulCache.underlays.length > 0) {
          const restoredUnderlays: CadUnderlayRef[] = [];
          const restoredLayers: GrundkartaLayerState[] = [];
          for (const entry of ulCache.underlays) {
            try {
              const ulDoc = await loadGpkg(entry.gpkgBytes);
              restoredUnderlays.push({
                fileName: entry.fileName,
                doc: ulDoc,
                colorOverride: entry.colorOverride,
              });
              const layers = this.buildCadUnderlayLayerStates(
                ulDoc,
                entry.fileName,
                entry.colorOverride,
                entry.layerVisibility,
              );
              if (layers.length > 12) {
                this.state.collapsedGkGroups.add(`underlay:${entry.fileName}`);
              }
              restoredLayers.push(...layers);
            } catch {
              // Ignorera trasigt enskilt underlag utan att avbryta återställning
            }
          }
          if (restoredUnderlays.length > 0) {
            this.state.cadUnderlays = restoredUnderlays;
            this.state.grundkartaLayers = [
              ...restoredLayers,
              ...this.state.grundkartaLayers.filter((l) => !l.isCadUnderlay),
            ];
            this.gkSnapDirty = true;
          }
        }
      }

      const dt = new Date(draft.savedAt);
      this.state.draftSavedAt = Number.isFinite(dt.getTime()) ? dt.getTime() : null;
      this.state.fileSavedAt = null;
      this.state.hasUnsavedFileChanges = true;
      if (this.state.activeStep === 1 && this.cadController.graph.faces.size > 0) {
        this.state.activeStep = 3;
      }
      this.state.feedback = {
        kind: 'ok',
        message: I18N_SV.draftRecovery.restoredMessage,
        step: this.state.activeStep,
      };
      this.render();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.pendingDraft = null;
      this.state.feedback = {
        kind: 'err',
        message: `${I18N_SV.draftRecovery.restoreErrorPrefix}${msg}`,
        step: this.state.activeStep,
      };
      this.render();
    }
  }

  private async discardPendingDraft(): Promise<void> {
    this.state.pendingDraft = null;
    try {
      await clearPlanDraft();
    } catch {
      // Ignorera lagringsfel i begränsade webbläsarlägen
    }
    this.render();
  }

  private formatDraftStatusText(): string {
    return this.state.draftSavedAt !== null
      ? `Utkast i webbläsaren ${formatTimeHHMM(new Date(this.state.draftSavedAt))}`
      : 'Utkast: ej sparat';
  }

  private formatFileStatusText(): string {
    if (this.state.fileSavedAt !== null && !this.state.hasUnsavedFileChanges) {
      return `Fil sparad ${formatTimeHHMM(new Date(this.state.fileSavedAt))}`;
    }
    if (this.state.fileSavedAt !== null && this.state.hasUnsavedFileChanges) {
      return 'Fil: osparade ändringar';
    }
    return 'Fil: inte sparad';
  }

  private updateStatusSaveState(): void {
    if (this.savedEl) {
      this.savedEl.textContent = this.formatDraftStatusText();
    }
    if (this.fileStateEl) {
      this.fileStateEl.textContent = this.formatFileStatusText();
    }
  }

  private markUnsavedFileChanges(): void {
    if (!this.state.planDoc) return;
    if (!this.state.hasUnsavedFileChanges) {
      this.state.hasUnsavedFileChanges = true;
      this.updateStatusSaveState();
    }
  }

  public confirmUnsavedFileChanges(actionLabel: string): Promise<'save' | 'discard' | 'cancel'> {
    if (this.unsavedConfirmState) {
      const prev = this.unsavedConfirmState;
      this.unsavedConfirmState = null;
      prev.resolve('cancel');
    }
    return new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
      this.unsavedConfirmState = { actionLabel, resolve };
      this.render();
    });
  }

  private async ensureUnsavedChangesHandled(actionLabel: string): Promise<boolean> {
    if (this.state.planDoc === null || !this.state.hasUnsavedFileChanges) {
      return true;
    }
    const choice = await this.confirmUnsavedFileChanges(actionLabel);
    if (choice === 'cancel') return false;
    if (choice === 'save') {
      return await this.saveCurrentPlan();
    }
    return true;
  }

  private requestCreateNewPlan(templateId?: PlanTemplateId): void {
    if (this.state.planDoc === null || !this.state.hasUnsavedFileChanges) {
      this.state.kommunDialog = { mode: 'new', templateId };
      this.render();
      return;
    }
    void this.ensureUnsavedChangesHandled('skapa en ny plan').then((proceed) => {
      if (!proceed) return;
      this.state.kommunDialog = { mode: 'new', templateId };
      this.render();
    });
  }

  private scheduleDraftSave(): void {
    if (this.taraSession) return;
    if (!this.state.planDoc) return;
    if (!this.state.autosaveEnabled) {
      this.draftSavePending = false;
      if (this.draftSaveTimer !== null) {
        window.clearTimeout(this.draftSaveTimer);
        this.draftSaveTimer = null;
      }
      if (this.diskSaveTimer !== null) {
        window.clearTimeout(this.diskSaveTimer);
        this.diskSaveTimer = null;
      }
      return;
    }
    this.draftSavePending = true;
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
    }
    this.draftSaveTimer = window.setTimeout(() => {
      this.draftSaveTimer = null;
      void this.flushDraftSave();
    }, 300);
    if (this.autosaveFileHandle) {
      this.scheduleDiskSave();
    }
  }

  private scheduleDiskSave(): void {
    if (!this.state.planDoc || !this.state.autosaveEnabled || !this.autosaveFileHandle) return;
    if (this.diskSaveTimer !== null) {
      window.clearTimeout(this.diskSaveTimer);
    }
    this.diskSaveTimer = window.setTimeout(() => {
      this.diskSaveTimer = null;
      void this.flushDiskSave();
    }, 1200);
  }

  private async flushDiskSave(): Promise<void> {
    if (!this.state.planDoc || !this.state.autosaveEnabled || !this.autosaveFileHandle) return;
    try {
      this.syncControllerToPlanDoc();
      const bytes = await exportGpkg(this.state.planDoc);
      const ok = await writeBinaryToFileHandle(this.autosaveFileHandle, bytes);
      if (!ok) {
        this.autosaveFileHandle = null;
        this.syncAutosaveButtonLabel();
      } else {
        this.state.hasUnsavedFileChanges = false;
        this.state.fileSavedAt = Date.now();
        this.updateStatusSaveState();
      }
    } catch {
      this.autosaveFileHandle = null;
      this.syncAutosaveButtonLabel();
    }
  }

  private syncAutosaveButtonLabel(): void {
    if (!this.autosaveBtnEl) return;
    const isFile = Boolean(this.autosaveFileHandle) && this.state.autosaveEnabled;
    const lbl = !this.state.autosaveEnabled
      ? 'Autosparning: Av'
      : isFile
        ? 'Autosparning: Fil'
        : 'Autosparning: På';
    this.autosaveBtnEl.textContent = lbl;
    this.autosaveBtnEl.classList.toggle('is-off', !this.state.autosaveEnabled);
    this.autosaveBtnEl.classList.toggle('is-file', isFile);
  }

  private buildDraftRecord(
    planGpkgBytes: Uint8Array,
    fileName: string | null,
    savedAt = new Date().toISOString(),
  ): PlanDraftRecord {
    return {
      planGpkgBytes,
      fileName,
      savedAt,
      crs: this.state.crs,
      planMeta: { ...(this.state.planMetadata as unknown as Record<string, string | number | null>) },
      sheetConfig: { ...(this.state.sheetConfig as unknown as Record<string, unknown>) },
      sheetDisplayOptions: {
        ...(this.state.sheetDisplayOptions as Record<string, string | boolean | undefined>),
      },
      planLegend: this.state.planLegend,
      extraLayerToggles: { ...this.state.extraLayerToggles },
      labelPositions: this.state.labelPositions,
      sectionLines: this.state.sectionLines,
      activeSectionId: this.state.activeSectionId,
      illustrationStudio: this.state.illustrationStudio,
      solstudieMode: this.state.solstudieMode,
      solstudieSunHoursDate: this.state.solstudieSunHoursDate,
      physicalModelConfig: this.state.physicalModelConfig,
      planbeskrivningState: this.state.planbeskrivningState
        ? sanitizePlanbeskrivningDraft({
            sections: this.state.planbeskrivningState.sections,
            sourceDocxBytes: this.state.planbeskrivningState.sourceDocxBytes,
            sourceFileName: this.state.planbeskrivningState.sourceFileName,
            readinessReport: this.state.planbeskrivningState.readinessReport,
            docMeta: this.state.planbeskrivningState.docMeta ?? null,
          })
        : null,
    };
  }

  private async flushDraftSave(): Promise<void> {
    if (this.taraSession) return;
    if (!this.state.planDoc || !this.state.autosaveEnabled) return;
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
    }
    if (this.draftSavingInFlight) {
      this.draftSavePending = true;
      return;
    }
    this.draftSavePending = false;
    this.draftSavingInFlight = true;
    try {
      const bytes = await exportGpkg(this.state.planDoc);
      const ok = await savePlanDraft(this.buildDraftRecord(bytes, this.state.planFileName));
      if (ok) {
        this.state.draftSavedAt = Date.now();
        this.updateStatusSaveState();
      }
    } catch {
      // Ignorera bakgrundslagringsfel tyst
    } finally {
      this.draftSavingInFlight = false;
      if (this.draftSavePending && this.state.autosaveEnabled) {
        this.scheduleDraftSave();
      }
    }
  }

  private async restoreSolstudieOverrides(): Promise<void> {
    try {
      const saved = await loadSolstudieOverrides();
      if (!saved) return;
      this.state.solstudieOverrides = {
        defaultExistingHeightM:
          typeof saved.defaultExistingHeightM === 'number' &&
          Number.isFinite(saved.defaultExistingHeightM)
            ? saved.defaultExistingHeightM
            : DEFAULT_EXISTING_BUILDING_HEIGHT_M,
        buildingHeightById: { ...(saved.buildingHeightById ?? {}) },
        demolishedBuildingIds: [...(saved.demolishedBuildingIds ?? [])],
      };
      if (this.state.activeStep === 5 && this.state.step4Tab === 'solstudie') {
        this.render();
      }
    } catch {
      // Ignorera lagringsfel i begränsade webbläsarlägen
    }
  }

  private resolveHookSheetConfig(opts?: ExportPdfHookOptions): SheetLayoutConfig {
    return {
      ...this.state.sheetConfig,
      pageFormat: opts?.pageFormat ?? this.state.sheetConfig.pageFormat,
      orientation: opts?.orientation ?? this.state.sheetConfig.orientation,
      scale: opts?.scale ?? this.state.sheetConfig.scale,
      autoScale: opts?.autoScale ?? this.state.sheetConfig.autoScale,
      columns: opts?.columns ?? this.state.sheetConfig.columns,
    };
  }

  private legacyIllustrationStyleId(): string {
    const sid = this.state.illustrationStyleId;
    return (listIllustrationStyles() as readonly string[]).includes(sid) ? sid : 'arkitekt';
  }

  private ensureHookSynced(): void {
    if (this.state.activeStep === 3 && (this.state.planDoc !== null || this.hasControllerContent())) {
      this.syncControllerToPlanDoc();
    }
  }

  private renderIllustrationPngForHook(
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ): string {
    this.ensureHookSynced();
    const cfg = this.resolveHookSheetConfig(opts);
    const { project } = buildPlanProjectForSheet(this.state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(
      this.state.grundkartaDoc,
      this.state.grundkartaLayers,
    );
    const effectiveStyle = styleId ?? this.state.illustrationStudio.studioStyleId;
    const studioForHook: IllustrationStudioDocument = {
      ...this.state.illustrationStudio,
      studioStyleId: effectiveStyle,
    };
    return renderIllustrationsplanPngDataUrl(
      project,
      gkItems,
      cfg,
      effectiveStyle,
      2.5,
      this.state.sheetDisplayOptions,
      studioForHook,
    ).dataUrl;
  }

  private async exportIllustrationPdfForHook(
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ): Promise<Uint8Array> {
    this.ensureHookSynced();
    const cfg = this.resolveHookSheetConfig(opts);
    const { project } = buildPlanProjectForSheet(this.state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(
      this.state.grundkartaDoc,
      this.state.grundkartaLayers,
    );
    const effectiveStyle = styleId ?? this.state.illustrationStudio.studioStyleId;
    const studioForHook: IllustrationStudioDocument = {
      ...this.state.illustrationStudio,
      studioStyleId: effectiveStyle,
    };
    return exportIllustrationsplanPdfBytes(
      project,
      gkItems,
      cfg,
      effectiveStyle,
      this.state.sheetDisplayOptions,
      studioForHook,
    );
  }

  private renderVolumeSnapshotForHook(
    styleId?: string,
    opts?: VolumeSnapshotOptions,
  ): VolumeSnapshotResult {
    this.ensureHookSynced();
    const { project } = buildPlanProjectForSheet(this.state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(
      this.state.grundkartaDoc,
      this.state.grundkartaLayers,
    );
    return renderVolumeSnapshot(
      {
        planLayers: project.layers,
        grundkartaLayers: gkItems,
        profileId: this.state.sheetConfig.profileId,
        styleId: styleId ?? this.state.volumeStyleId,
      },
      opts,
    );
  }

  private async exportVolumePdfForHook(
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ): Promise<Uint8Array> {
    this.ensureHookSynced();
    const cfg = this.resolveHookSheetConfig({
      pageFormat: opts?.pageFormat ?? 'A3',
      orientation: opts?.orientation ?? 'landscape',
      ...opts,
    });
    const { project } = buildPlanProjectForSheet(this.state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(
      this.state.grundkartaDoc,
      this.state.grundkartaLayers,
    );
    return exportVolymstudiePdfBytes(
      project,
      gkItems,
      cfg,
      styleId ?? this.state.volumeStyleId,
    );
  }

  private buildVolumeObjMtlForHook(styleId?: string): ObjMtlResult {
    this.ensureHookSynced();
    const { project } = buildPlanProjectForSheet(this.state.planDoc);
    const feats =
      project.layers.byggratt_3d.length > 0
        ? project.layers.byggratt_3d
        : build3dEnvelope(project.layers).features;
    return buildVolumeObjMtl(feats, {
      styleId: styleId ?? this.state.volumeStyleId,
      profileId: this.state.sheetConfig.profileId,
    });
  }

  private async exportSheetPdfForHook(
    opts?: ExportPdfHookOptions,
  ): Promise<Uint8Array> {
    this.ensureHookSynced();
    const cfg: SheetLayoutConfig = {
      ...this.state.sheetConfig,
      pageFormat: opts?.pageFormat ?? this.state.sheetConfig.pageFormat,
      orientation: opts?.orientation ?? this.state.sheetConfig.orientation,
      scale: opts?.scale ?? this.state.sheetConfig.scale,
      autoScale: opts?.autoScale ?? this.state.sheetConfig.autoScale,
      columns: opts?.columns ?? this.state.sheetConfig.columns,
    };
    const { project } = buildPlanProjectForSheet(this.state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(
      this.state.grundkartaDoc,
      this.state.grundkartaLayers,
    );
    const effDisplay = buildEffectiveDisplayOptions(
      this.state.sheetDisplayOptions,
      this.state.extraLayerToggles,
      this.state.sectionLines,
      this.state.activeSectionId,
    );
    const model = createSbkSheetModel(project, cfg, effDisplay);
    const show3d = Boolean(effDisplay.show_3d_inset);
    const insetSnap = show3d
      ? renderVolumeSnapshot(
          {
            planLayers: project.layers,
            grundkartaLayers: gkItems,
            profileId: cfg.profileId,
            styleId: this.state.volumeStyleId,
          },
          { widthPx: 960, heightPx: 600, preset: 'sw' },
        )
      : null;
    return exportPlankartaPdfBytes(
      model,
      project,
      gkItems,
      { labelPositions: this.state.labelPositions },
      {
        showSectionLines: Boolean(effDisplay.show_section_lines),
        sectionLines: this.state.sectionLines.length > 0 ? this.state.sectionLines : undefined,
        show3dInset: show3d,
        inset3dPngBytes: insetSnap?.pngBytes,
      },
    );
  }

  private exportNgpV4ForHook(): string {
    this.ensureHookSynced();
    const { project, metadata } = buildPlanProjectForSheet(this.state.planDoc);
    const ngp = exportDetaljplanNgpV4(project.layers, metadata, {
      sourceCrs: project.crs,
    });
    return JSON.stringify(ngp, null, 2);
  }

  private async exportDeliveryZipForHook(): Promise<Uint8Array> {
    this.ensureHookSynced();
    const res = await buildDeliveryZipBytes({
      planDoc: this.state.planDoc,
      planFileName: this.state.planFileName,
      crs: this.state.crs,
      grundkartaDoc: this.state.grundkartaDoc,
      grundkartaFileName: this.state.grundkartaFileName,
      grundkartaLayers: this.state.grundkartaLayers,
      sheetConfig: this.state.sheetConfig,
      displayOptions: this.state.sheetDisplayOptions,
      illustrationStyleId: this.legacyIllustrationStyleId(),
      volumeStyleId: this.state.volumeStyleId,
      solstudieDates: this.state.solstudieDates,
      solstudieHours: this.state.solstudieHours,
      solstudieOverrides: this.state.solstudieOverrides,
      sectionLines: this.state.sectionLines,
      activeSectionId: this.state.activeSectionId,
      illustrationStudio: this.state.illustrationStudio,
      planbeskrivningState: this.state.planbeskrivningState,
      feedback: this.state.feedback,
    });
    return res.zipBytes;
  }

  private async exportSolstudiePdfForHook(
    opts?: ExportSolstudiePdfHookOptions,
  ): Promise<Uint8Array> {
    this.ensureHookSynced();
    const cfg = this.resolveHookSheetConfig({
      pageFormat: opts?.pageFormat ?? 'A3',
      orientation: opts?.orientation ?? 'landscape',
      ...opts,
    });
    const { project } = buildPlanProjectForSheet(this.state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(
      this.state.grundkartaDoc,
      this.state.grundkartaLayers,
    );
    const baseOv = this.state.solstudieOverrides;
    return exportSolstudiePdfBytes(project, gkItems, cfg, {
      dates: opts?.dates ?? this.state.solstudieDates,
      hours: opts?.hours ?? this.state.solstudieHours,
      overrides: {
        defaultExistingHeightM:
          opts?.defaultExistingHeightM ?? baseOv.defaultExistingHeightM,
        buildingHeightById:
          opts?.buildingHeightById ?? baseOv.buildingHeightById,
        demolishedBuildingIds:
          opts?.demolishedBuildingIds ?? baseOv.demolishedBuildingIds,
      },
    });
  }

  private buildGrundkartaLayerStates(
    doc: GpkgDocument,
    savedVisibility?: Readonly<Record<string, boolean>>,
  ): GrundkartaLayerState[] {
    const summary = getLayerSummary(doc);
    const out: GrundkartaLayerState[] = [];
    for (const item of summary) {
      if (item.tableName !== 'gk_ovrigt') {
        out.push({
          tableName: item.tableName,
          label: getSwedishLayerLabel(item.tableName),
          featureCount: item.count,
          visible: savedVisibility?.[item.tableName] ?? true,
          opacity: 1.0,
        });
        continue;
      }

      const raw = doc.layers[item.tableName];
      const feats = raw ? getCachedEngineFeaturesForGpkgLayer(raw) : [];
      const counts = new Map<string, number>();
      let hasNamedLayer = false;
      for (let i = 0; i < feats.length; i += 1) {
        const dxfLayer = String(feats[i].properties.dxf_layer ?? '').trim();
        if (dxfLayer) hasNamedLayer = true;
        counts.set(dxfLayer, (counts.get(dxfLayer) ?? 0) + 1);
      }

      if (!hasNamedLayer || counts.size === 0) {
        out.push({
          tableName: item.tableName,
          label: getSwedishLayerLabel(item.tableName),
          featureCount: item.count,
          visible: savedVisibility?.[item.tableName] ?? true,
          opacity: 1.0,
        });
        continue;
      }

      const sortedLayers = Array.from(counts.entries()).sort(([a], [b]) => {
        if (!a && b) return 1;
        if (a && !b) return -1;
        return a.localeCompare(b, 'sv');
      });
      for (const [dxfLayer, count] of sortedLayers) {
        const visKey = `${item.tableName}:${dxfLayer}`;
        out.push({
          tableName: item.tableName,
          sourceDxfLayer: dxfLayer,
          label: dxfLayer || getSwedishLayerLabel(item.tableName),
          featureCount: count,
          visible: savedVisibility?.[visKey] ?? savedVisibility?.[item.tableName] ?? true,
          opacity: 1.0,
        });
      }
    }
    return out;
  }

  private buildCadUnderlayLayerStates(
    doc: GpkgDocument,
    fileName: string,
    colorOverride: string,
    savedVisibility?: Readonly<Record<string, boolean>>,
  ): GrundkartaLayerState[] {
    const out: GrundkartaLayerState[] = [];
    for (const [tableName, raw] of Object.entries(doc.layers)) {
      const feats = getCachedEngineFeaturesForGpkgLayer(raw);
      if (feats.length === 0) continue;
      const counts = new Map<string, number>();
      let hasNamed = false;
      for (const f of feats) {
        const dxfLayer = String(f.properties.dxf_layer ?? '').trim();
        if (dxfLayer) hasNamed = true;
        counts.set(dxfLayer, (counts.get(dxfLayer) ?? 0) + 1);
      }
      if (!hasNamed) {
        out.push({
          tableName,
          sourceFileName: fileName,
          isCadUnderlay: true,
          colorOverride,
          label: getSwedishLayerLabel(tableName),
          featureCount: feats.length,
          visible: savedVisibility?.[tableName] ?? true,
          opacity: 0.9,
        });
        continue;
      }
      const sorted = Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b, 'sv'));
      for (const [dxfLayer, count] of sorted) {
        const visKey = `${tableName}:${dxfLayer}`;
        out.push({
          tableName,
          sourceDxfLayer: dxfLayer,
          sourceFileName: fileName,
          isCadUnderlay: true,
          colorOverride,
          label: dxfLayer || getSwedishLayerLabel(tableName),
          featureCount: count,
          visible: savedVisibility?.[visKey] ?? savedVisibility?.[tableName] ?? true,
          opacity: 0.9,
        });
      }
    }
    return out;
  }

  private async persistCadUnderlaysCache(): Promise<void> {
    try {
      if (this.state.cadUnderlays.length === 0) {
        await clearCadUnderlaysCache();
        return;
      }
      const entries: CadUnderlayCacheEntry[] = [];
      for (const ul of this.state.cadUnderlays) {
        const gpkgBytes = await exportGpkg(ul.doc);
        const visEntries = this.state.grundkartaLayers
          .filter((l) => l.isCadUnderlay && l.sourceFileName === ul.fileName)
          .map((l) => [
            l.sourceDxfLayer !== undefined ? `${l.tableName}:${l.sourceDxfLayer}` : l.tableName,
            l.visible,
          ]);
        entries.push({
          fileName: ul.fileName,
          colorOverride: ul.colorOverride,
          gpkgBytes,
          layerVisibility: Object.fromEntries(visEntries),
        });
      }
      await saveCadUnderlaysCache({
        underlays: entries,
        savedAt: new Date().toISOString(),
      });
    } catch {
      // Ignorera lagringsfel i begränsade webbläsarlägen
    }
  }

  private buildCombinedCadRenderItems(includeUnderlays = true): GrundkartaLayerRenderItem[] {
    const items: GrundkartaLayerRenderItem[] = [];
    const underlayByFile = new Map(this.state.cadUnderlays.map((u) => [u.fileName, u]));
    for (const ls of this.state.grundkartaLayers) {
      if (ls.isCadUnderlay) {
        if (!includeUnderlays || !ls.sourceFileName) continue;
        const ul = underlayByFile.get(ls.sourceFileName);
        const raw = ul?.doc.layers[ls.tableName];
        if (!raw) continue;
        const allFeats = getCachedEngineFeaturesForGpkgLayer(raw);
        items.push({
          tableName: ls.tableName,
          sourceDxfLayer: ls.sourceDxfLayer,
          sourceFileName: ls.sourceFileName,
          visible: ls.visible,
          opacity: ls.opacity,
          colorOverride: ls.colorOverride ?? ul?.colorOverride,
          features: getFilteredGkSublayerFeatures(allFeats, ls.sourceDxfLayer),
        });
      } else {
        if (!this.state.grundkartaDoc) continue;
        const raw = this.state.grundkartaDoc.layers[ls.tableName];
        if (!raw) continue;
        const allFeats = getCachedEngineFeaturesForGpkgLayer(raw);
        items.push({
          tableName: ls.tableName,
          sourceDxfLayer: ls.sourceDxfLayer,
          visible: ls.visible,
          opacity: ls.opacity,
          features: getFilteredGkSublayerFeatures(allFeats, ls.sourceDxfLayer),
        });
      }
    }
    return items;
  }

  private collectGrundkartaFeatures(): EngineFeature[] {
    const items = this.buildCombinedCadRenderItems(true);
    const out: EngineFeature[] = [];
    for (const item of items) {
      if (!item.visible || item.opacity <= 0) continue;
      for (const f of item.features) {
        out.push(f);
      }
    }
    return out;
  }

  private addCadUnderlayDoc(doc: GpkgDocument, fileName: string): void {
    const palette = ['#1D63A8', '#9A4A2C', '#0F766E', '#6D28D9'];
    const color = palette[this.state.cadUnderlays.length % palette.length];
    const cleanName = fileName.trim() || `cad_underlag_${this.state.cadUnderlays.length + 1}`;
    // Replace existing underlay with same filename if re-imported
    this.state.cadUnderlays = [
      ...this.state.cadUnderlays.filter((u) => u.fileName !== cleanName),
      { fileName: cleanName, doc, colorOverride: color },
    ];
    const keptLayers = this.state.grundkartaLayers.filter(
      (l) => !(l.isCadUnderlay && l.sourceFileName === cleanName),
    );
    const newLayers = this.buildCadUnderlayLayerStates(doc, cleanName, color);
    if (newLayers.length > 12) {
      this.state.collapsedGkGroups.add(`underlay:${cleanName}`);
    }
    this.state.grundkartaLayers = [...newLayers, ...keptLayers];
    this.gkSnapDirty = true;
    this.cadController.setGrundkartaFeatures(this.collectGrundkartaFeatures());

    const hasPlanGeom =
      this.state.planDoc !== null &&
      computePlanBounds(gpkgLayersToEngineLayers(this.state.planDoc.layers)) !== null;
    if (!hasPlanGeom && !this.state.grundkartaDoc) {
      const robust = computeRobustGrundkartaBounds(this.buildCombinedCadRenderItems(true));
      if (robust) {
        const [minX, minY, maxX, maxY] = robust.bounds;
        const cx = 0.5 * (minX + maxX);
        const cy = 0.5 * (minY + maxY);
        this.state.viewCenter = { e: cx, n: cy };
        this.state.viewOrigin = { e: cx, n: cy };
        this.state.cursorCoord = { n: cy, e: cx };
        this.state.scaleDenominator = chooseMapFitScale(maxX - minX, maxY - minY, 230, 140);
        this.pendingAutoFitGrundkarta = true;
      }
    }
    this.state.feedback = {
      kind: 'ok',
      message: `CAD-underlag tillagt: ${cleanName} (${newLayers.length} lager). Använd «Hämta från CAD» i Rita plan för att föra över linjer/ytor.`,
      step: this.state.activeStep,
    };
    void this.persistCadUnderlaysCache();
    this.render();
  }

  private removeCadUnderlay(fileName: string): void {
    this.state.cadUnderlays = this.state.cadUnderlays.filter((u) => u.fileName !== fileName);
    this.state.grundkartaLayers = this.state.grundkartaLayers.filter(
      (l) => !(l.isCadUnderlay && l.sourceFileName === fileName),
    );
    this.gkSnapDirty = true;
    this.cadController.setGrundkartaFeatures(this.collectGrundkartaFeatures());
    void this.persistCadUnderlaysCache();
    this.render();
  }

  private async promptAddCadUnderlay(): Promise<void> {
    try {
      const opened = await openBinaryFile(
        ['.dwg', '.dxf', '.gpkg'],
        'CAD-underlag från A/L (.dwg, .dxf, .gpkg)',
      );
      if (!opened) return;
      const lower = opened.name.toLowerCase();
      if (lower.endsWith('.dwg') || isDwgBytesHeader(opened.bytes)) {
        const { doc } = await parseDwgToGpkgInWorker(opened.bytes, {
          sourceCrs: this.state.crs,
          targetCrs: this.state.crs,
          arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
        });
        this.addCadUnderlayDoc(doc, opened.name);
      } else if (lower.endsWith('.dxf')) {
        const { doc } = await parseDxfToGpkgInWorker(opened.bytes, {
          sourceCrs: this.state.crs,
          targetCrs: this.state.crs,
          arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
        });
        this.addCadUnderlayDoc(doc, opened.name);
      } else {
        const doc = await loadGpkg(opened.bytes);
        this.addCadUnderlayDoc(doc, opened.name);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.feedback = {
        kind: 'err',
        message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
        step: this.state.activeStep,
      };
      this.render();
    }
  }

  private rebuildControllerFromPlanDoc(doc: GpkgDocument | null): void {
    const gkFeatures = this.collectGrundkartaFeatures();
    if (!doc) {
      this.cadController = new DrawController(new PlanarGraph(), gkFeatures);
      this.controllerSyncedRev = this.cadController.getGraphRevision();
      return;
    }
    const layers = gpkgLayersToEngineLayers(doc.layers);
    const extracted = extractPlanMetadata(layers.planomrade);
    if (extracted) {
      this.state.planMetadata = extracted;
    }
    const graph = PlanarGraph.buildFromPlanProject({
      crs: this.state.crs,
      metadata: this.state.planMetadata,
      layers,
    });
    this.cadController = new DrawController(graph, gkFeatures);
    this.controllerSyncedRev = this.cadController.getGraphRevision();
  }

  private hasControllerContent(): boolean {
    const g = this.cadController.graph;
    return (
      g.faces.size > 0 ||
      g.edges.size > 0 ||
      g.points.size > 0 ||
      g.adminFeatures.size > 0 ||
      g.extraLayers.illustration_linje.length > 0 ||
      g.extraLayers.illustration_punkt.length > 0
    );
  }

  private mergeDerivedLegendItems(layers: PlanLayersMap): void {
    const derived = derivePlanLegendFromLayers(layers, BoverketCatalog.load());
    const existingSigs = new Set(this.state.planLegend.map((i) => legendSignature(i)));
    const newlyAdded = derived.filter((item) => !existingSigs.has(legendSignature(item)));
    if (newlyAdded.length > 0) {
      this.state.planLegend = [...this.state.planLegend, ...newlyAdded];
    }
  }

  private navigateToStep(targetStep: StepId): void {
    const prevStep = this.state.activeStep;
    if (this.cleanupActiveStep) {
      this.cleanupActiveStep();
      this.cleanupActiveStep = null;
    }
    if (prevStep === 3 && (this.state.planDoc !== null || this.hasControllerContent())) {
      const layers = this.syncControllerToPlanDoc();
      this.mergeDerivedLegendItems(layers);
      this.scheduleDraftSave();
    }
    this.state.activeStep = targetStep;
    this.render();
  }

  private reprojectGraphAndView(fromCrs: string, toCrs: string): void {
    if (fromCrs.toUpperCase() === toCrs.toUpperCase()) return;
    const mapPt = (x: number, y: number): [number, number] => transformCoord(x, y, fromCrs, toCrs);
    const reprojectGeom = (geom: EngineGeometry | null): EngineGeometry | null => {
      if (!geom) return null;
      if (geom.type === 'Point') {
        return { type: 'Point', coordinates: mapPt(geom.coordinates[0], geom.coordinates[1]) };
      }
      if (geom.type === 'MultiPoint') {
        return { type: 'MultiPoint', coordinates: geom.coordinates.map((c) => mapPt(c[0], c[1])) };
      }
      if (geom.type === 'LineString') {
        return { type: 'LineString', coordinates: geom.coordinates.map((c) => mapPt(c[0], c[1])) };
      }
      if (geom.type === 'MultiLineString') {
        return {
          type: 'MultiLineString',
          coordinates: geom.coordinates.map((line) => line.map((c) => mapPt(c[0], c[1]))),
        };
      }
      if (geom.type === 'Polygon') {
        return {
          type: 'Polygon',
          coordinates: geom.coordinates.map((ring) => ring.map((c) => mapPt(c[0], c[1])) as Ring2D) as Polygon2D,
        };
      }
      if (geom.type === 'MultiPolygon') {
        return {
          type: 'MultiPolygon',
          coordinates: geom.coordinates.map((poly) =>
            poly.map((ring) => ring.map((c) => mapPt(c[0], c[1])) as Ring2D) as Polygon2D,
          ) as MultiPolygon2D,
        };
      }
      return geom;
    };

    const g = this.cadController.graph;
    for (const node of g.nodes.values()) {
      const [nx, ny] = mapPt(node.x, node.y);
      node.x = nx;
      node.y = ny;
    }
    for (const edge of g.edges.values()) {
      edge.vertices = edge.vertices.map((v) => mapPt(v[0], v[1]));
    }
    for (const face of g.faces.values()) {
      g.syncFaceRingsFromEdges(face);
    }
    for (const pt of g.points.values()) {
      const [nx, ny] = mapPt(pt.x, pt.y);
      pt.x = nx;
      pt.y = ny;
    }
    for (const af of g.adminFeatures.values()) {
      if (af.geometry) {
        af.geometry = reprojectGeom(af.geometry);
      }
    }
    const reprojectLayer = (feats: EngineFeature[]): EngineFeature[] =>
      feats.map((f) => ({ ...f, geometry: reprojectGeom(f.geometry) }));
    const snap = g.snapshot();
    g.restoreSnapshot({
      ...snap,
      extraLayers: {
        illustration_linje: reprojectLayer(snap.extraLayers.illustration_linje),
        illustration_punkt: reprojectLayer(snap.extraLayers.illustration_punkt),
        byggratt_3d: reprojectLayer(snap.extraLayers.byggratt_3d),
      },
    });

    const [vcE, vcN] = mapPt(this.state.viewCenter.e, this.state.viewCenter.n);
    this.state.viewCenter = { e: vcE, n: vcN };
    const [voE, voN] = mapPt(this.state.viewOrigin.e, this.state.viewOrigin.n);
    this.state.viewOrigin = { e: voE, n: voN };
    if (this.state.cursorCoord) {
      const [ce, cn] = mapPt(this.state.cursorCoord.e, this.state.cursorCoord.n);
      this.state.cursorCoord = { n: cn, e: ce };
    }
    const nextLabels: LabelPositionOverrides = {};
    for (const [k, pos] of Object.entries(this.state.labelPositions)) {
      nextLabels[k] = mapPt(pos[0], pos[1]);
    }
    this.state.labelPositions = nextLabels;
    this.state.sectionLines = this.state.sectionLines.map((sl) => ({
      ...sl,
      a: mapPt(sl.a[0], sl.a[1]),
      b: mapPt(sl.b[0], sl.b[1]),
    }));
  }

  private applyCrsChange(
    nextCrs: string,
    opts?: { readonly reprojectCoordinates?: boolean },
  ): void {
    const prevCrs = this.state.crs;
    if (opts?.reprojectCoordinates && prevCrs.toUpperCase() !== nextCrs.toUpperCase() && this.hasControllerContent()) {
      this.cadController.recordMutation(`Koordinatbyte ${prevCrs} -> ${nextCrs}`, () => {
        this.reprojectGraphAndView(prevCrs, nextCrs);
        return true;
      });
    }
    this.state.crs = nextCrs;
    this.applyMetadataPatch({ crs_plan: nextCrs });
    if (this.state.planDoc) {
      this.syncControllerToPlanDoc();
      if (prevCrs.toUpperCase() !== nextCrs.toUpperCase()) {
        this.markUnsavedFileChanges();
      }
    }
    this.scheduleDraftSave();
  }

  private syncControllerToPlanDoc(): PlanLayersMap {
    const proj = this.cadController.graph.exportToPlanProject(
      this.state.planMetadata,
      this.state.crs,
    );
    this.state.planDoc = syncEngineLayersToGpkgDoc(
      this.state.planDoc,
      proj.layers,
      this.state.crs,
    );
    return proj.layers;
  }

  private resolveGrundkartaCenter(): {
    readonly center: readonly [number, number];
    readonly bounds: readonly [number, number, number, number];
  } | null {
    if (this.state.grundkartaLayers.length === 0) return null;
    const gkItems = this.buildCombinedCadRenderItems(true);
    const robust = computeRobustGrundkartaBounds(gkItems);
    if (!robust) return null;
    const [minX, minY, maxX, maxY] = robust.bounds;
    const cx = 0.5 * (minX + maxX);
    const cy = 0.5 * (minY + maxY);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
    return { center: [cx, cy], bounds: robust.bounds };
  }

  private resolveNewPlanOrigin(
    kommunkod: string,
    crs: string,
  ): {
    readonly origin: readonly [number, number];
    readonly gkBounds: readonly [number, number, number, number] | null;
  } {
    const gk = this.resolveGrundkartaCenter();
    if (gk) {
      return { origin: gk.center, gkBounds: gk.bounds };
    }
    const center =
      kommunCenterSweref(kommunkod, crs) ?? defaultOriginForCrs(crs, kommunkod);
    return { origin: center, gkBounds: null };
  }

  private computeAllPlanGeometryBounds(
    planLayers: PlanLayersMap,
  ): readonly [number, number, number, number] | null {
    const raw = computePlanRawBounds(planLayers);
    if (raw) return raw;
    const primary = computePlanBounds(planLayers);
    if (primary) return primary;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let any = false;
    const visitCoord = (c: readonly number[]): void => {
      if (c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return;
      any = true;
      if (c[0] < minX) minX = c[0];
      if (c[0] > maxX) maxX = c[0];
      if (c[1] < minY) minY = c[1];
      if (c[1] > maxY) maxY = c[1];
    };
    const walkGeom = (geom: EngineGeometry | null): void => {
      if (!geom) return;
      if (geom.type === 'Point') visitCoord(geom.coordinates);
      else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
        geom.coordinates.forEach(visitCoord);
      } else if (geom.type === 'MultiLineString' || geom.type === 'Polygon') {
        geom.coordinates.forEach((part) => part.forEach(visitCoord));
      } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
        geom.coordinates.forEach((poly) => poly.forEach((ring) => ring.forEach(visitCoord)));
      } else if (geom.type === 'GeometryCollection') {
        geom.geometries.forEach(walkGeom);
      }
    };
    for (const feat of [
      ...planLayers.administrativ_bestammelse,
      ...planLayers.illustration_yta,
      ...planLayers.illustration_linje,
      ...planLayers.illustration_punkt,
      ...planLayers.byggratt_3d,
    ]) {
      walkGeom(feat.geometry);
    }
    return any ? [minX, minY, maxX, maxY] : null;
  }

  private relocatePlanToGrundkarta(
    dx: number,
    dy: number,
    targetCenter: readonly [number, number],
  ): void {
    const translateGeom = (geom: EngineGeometry | null): EngineGeometry | null => {
      if (!geom) return null;
      if (geom.type === 'Point') {
        return {
          type: 'Point',
          coordinates: [geom.coordinates[0] + dx, geom.coordinates[1] + dy],
        };
      }
      if (geom.type === 'MultiPoint') {
        return {
          type: 'MultiPoint',
          coordinates: geom.coordinates.map((c) => [c[0] + dx, c[1] + dy]),
        };
      }
      if (geom.type === 'LineString') {
        return {
          type: 'LineString',
          coordinates: geom.coordinates.map((c) => [c[0] + dx, c[1] + dy]),
        };
      }
      if (geom.type === 'MultiLineString') {
        return {
          type: 'MultiLineString',
          coordinates: geom.coordinates.map((line) => line.map((c) => [c[0] + dx, c[1] + dy])),
        };
      }
      if (geom.type === 'Polygon') {
        return {
          type: 'Polygon',
          coordinates: geom.coordinates.map((ring) =>
            ring.map((c) => [c[0] + dx, c[1] + dy]) as Ring2D,
          ) as Polygon2D,
        };
      }
      if (geom.type === 'MultiPolygon') {
        return {
          type: 'MultiPolygon',
          coordinates: geom.coordinates.map((poly) =>
            poly.map((ring) => ring.map((c) => [c[0] + dx, c[1] + dy]) as Ring2D) as Polygon2D,
          ) as MultiPolygon2D,
        };
      }
      return geom;
    };

    this.cadController.recordMutation('Flytta planen till grundkartan', () => {
      const g = this.cadController.graph;
      for (const node of g.nodes.values()) {
        node.x += dx;
        node.y += dy;
      }
      for (const edge of g.edges.values()) {
        edge.vertices = edge.vertices.map((v) => [v[0] + dx, v[1] + dy]);
      }
      for (const face of g.faces.values()) {
        g.syncFaceRingsFromEdges(face);
      }
      for (const pt of g.points.values()) {
        pt.x += dx;
        pt.y += dy;
      }
      for (const af of g.adminFeatures.values()) {
        if (af.geometry) {
          af.geometry = translateGeom(af.geometry);
        }
      }
      const translateLayer = (feats: EngineFeature[]): EngineFeature[] =>
        feats.map((f) => ({ ...f, geometry: translateGeom(f.geometry) }));
      const snap = g.snapshot();
      g.restoreSnapshot({
        ...snap,
        extraLayers: {
          illustration_linje: translateLayer(snap.extraLayers.illustration_linje),
          illustration_punkt: translateLayer(snap.extraLayers.illustration_punkt),
          byggratt_3d: translateLayer(snap.extraLayers.byggratt_3d),
        },
      });
      return true;
    });
    this.controllerSyncedRev = this.cadController.getGraphRevision();

    const nextLabels: LabelPositionOverrides = {};
    for (const [k, pos] of Object.entries(this.state.labelPositions)) {
      nextLabels[k] = [pos[0] + dx, pos[1] + dy];
    }
    this.state.labelPositions = nextLabels;

    this.state.sectionLines = this.state.sectionLines.map((sl) => ({
      ...sl,
      a: [sl.a[0] + dx, sl.a[1] + dy],
      b: [sl.b[0] + dx, sl.b[1] + dy],
    }));

    const studio = this.state.illustrationStudio;
    this.state.illustrationStudio = {
      ...studio,
      trees: studio.trees.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy })),
      areas: studio.areas.map((a) => ({
        ...a,
        ring: a.ring.map((pt) => [pt[0] + dx, pt[1] + dy] as const),
      })),
      lines: studio.lines.map((l) => ({
        ...l,
        points: l.points.map((pt) => [pt[0] + dx, pt[1] + dy] as const),
      })),
      texts: studio.texts.map((txt) => ({ ...txt, x: txt.x + dx, y: txt.y + dy })),
      details: studio.details.map((d) => ({ ...d, x: d.x + dx, y: d.y + dy })),
    };

    this.state.viewCenter = { e: targetCenter[0], n: targetCenter[1] };
    this.state.viewOrigin = { e: targetCenter[0], n: targetCenter[1] };
    this.state.cursorCoord = { n: targetCenter[1], e: targetCenter[0] };
    this.state.focusedIssue = null;

    const layers = this.syncControllerToPlanDoc();
    this.mergeDerivedLegendItems(layers);
    const bounds = this.computeAllPlanGeometryBounds(layers);
    if (bounds) {
      this.state.scaleDenominator = chooseMapFitScale(
        Math.max(40, bounds[2] - bounds[0]),
        Math.max(40, bounds[3] - bounds[1]),
        220,
        150,
      );
    }

    this.markUnsavedFileChanges();
    this.scheduleDraftSave();
    this.state.feedback = {
      kind: 'ok',
      message: 'Planen flyttades till grundkartans läge.',
      step: this.state.activeStep,
    };
    this.render();
  }

  private createNewEmptyPlan(choice: {
    readonly kommun: Kommun;
    readonly crs: string;
    readonly profileId: string;
    readonly plannamn: string;
    readonly startMode?: 'underlag' | 'rita';
  }): void {
    this.state.crs = choice.crs;
    this.state.sheetConfig = { ...this.state.sheetConfig, profileId: choice.profileId };
    const meta: PlanMetadata = {
      ...createDefaultPlanMetadata(choice.crs),
      kommunkod: choice.kommun.kod,
      kommunnamn: choice.kommun.namn,
      plannamn: choice.plannamn.trim() || 'Ny detaljplan',
    };
    this.state.planMetadata = meta;
    this.state.planDoc = createEmptyPlanGpkg(choice.crs);
    this.state.planFileName = 'ny_detaljplan.gpkg';
    this.state.focusedIssue = null;
    this.state.isPlanMetaModalOpen = false;
    this.state.sheetDisplayOptions = {};
    this.state.planLegend = [];
    this.state.extraLayerToggles = createDefaultExtraLayerToggles();
    this.state.legendBrowserUi = createDefaultLegendBrowserUiState();
    this.state.activeLegendItemId = null;
    this.state.labelPositions = {};
    this.state.sectionLines = [];
    this.state.activeSectionId = null;
    this.state.planbeskrivningState = null;
    this.state.solstudieMode = 'matrix';
    this.state.solstudieSunHoursDate = '2027-06-21';
    this.state.physicalModelConfig = createDefaultPhysicalModelConfig();
    this.state.illustrationStudio = createDefaultStudioDocument(meta.plannamn);
    this.state.illustrationStyleId = this.state.illustrationStudio.studioStyleId;
    this.autosaveFileHandle = null;
    this.cadController = new DrawController(new PlanarGraph(), this.collectGrundkartaFeatures());
    this.controllerSyncedRev = this.cadController.getGraphRevision();
    const { origin, gkBounds } = this.resolveNewPlanOrigin(choice.kommun.kod, choice.crs);
    this.state.viewCenter = { e: origin[0], n: origin[1] };
    this.state.viewOrigin = { e: origin[0], n: origin[1] };
    this.state.cursorCoord = { n: origin[1], e: origin[0] };
    if (gkBounds) {
      this.state.scaleDenominator = chooseMapFitScale(
        Math.max(40, gkBounds[2] - gkBounds[0]),
        Math.max(40, gkBounds[3] - gkBounds[1]),
        230,
        140,
      );
      this.pendingAutoFitGrundkarta = true;
    }
    this.state.pendingDraft = null;
    this.state.hasUnsavedFileChanges = true;
    this.state.fileSavedAt = null;
    this.state.draftSavedAt = null;
    const startStep: StepId = choice.startMode === 'rita' ? 3 : 1;
    this.state.activeStep = startStep;
    this.state.feedback = {
      kind: 'ok',
      message:
        startStep === 1
          ? 'Ny tom detaljplan skapad. Lägg in grundkarta eller arkitektfiler här, eller gå vidare till Teckenförklaring / Rita plan.'
          : 'Ny tom detaljplan skapad. Redo att skissa direkt — lägg till underlag eller bestämmelser när du vill.',
      step: startStep,
    };
    this.scheduleDraftSave();
    this.render();
  }

  private createNewPlanFromTemplate(choice: {
    readonly templateId: PlanTemplateId;
    readonly kommun: Kommun;
    readonly crs: string;
    readonly profileId: string;
    readonly plannamn: string;
    readonly startMode?: 'underlag' | 'rita';
  }): void {
    if (choice.templateId === 'tom') {
      this.createNewEmptyPlan(choice);
      return;
    }

    const catalog = BoverketCatalog.load();
    const plannamn = choice.plannamn.trim() || 'Ny detaljplan';
    const { origin } = this.resolveNewPlanOrigin(choice.kommun.kod, choice.crs);
    const project = createPlanTemplateProject(choice.templateId, {
      crs: choice.crs,
      plannamn,
      kommunkod: choice.kommun.kod,
      kommun: choice.kommun.namn,
      katalog: catalog,
      genomforandetidAr: 10,
      origin,
    });

    this.state.crs = project.crs;
    this.state.sheetConfig = { ...this.state.sheetConfig, profileId: choice.profileId };
    this.state.planMetadata = project.metadata ?? {
      ...createDefaultPlanMetadata(project.crs),
      kommunkod: choice.kommun.kod,
      kommunnamn: choice.kommun.namn,
      plannamn,
    };

    const emptyDoc = createEmptyPlanGpkg(project.crs);
    this.state.planDoc = syncEngineLayersToGpkgDoc(emptyDoc, project.layers, project.crs);
    this.state.planFileName = `${choice.templateId}.gpkg`;
    this.state.focusedIssue = null;
    this.state.isPlanMetaModalOpen = false;
    this.state.sheetDisplayOptions = {};
    this.state.planLegend = derivePlanLegendFromLayers(project.layers, catalog);
    this.state.extraLayerToggles = createDefaultExtraLayerToggles();
    this.state.legendBrowserUi = createDefaultLegendBrowserUiState();
    this.state.activeLegendItemId = null;
    this.state.labelPositions = {};
    this.state.sectionLines = [];
    this.state.activeSectionId = null;
    this.state.planbeskrivningState = null;
    this.state.solstudieMode = 'matrix';
    this.state.solstudieSunHoursDate = '2027-06-21';
    this.state.physicalModelConfig = createDefaultPhysicalModelConfig();
    this.state.illustrationStudio = createDefaultStudioDocument(this.state.planMetadata.plannamn);
    this.state.illustrationStyleId = this.state.illustrationStudio.studioStyleId;
    this.autosaveFileHandle = null;

    const graph = PlanarGraph.buildFromPlanProject(project);
    this.cadController = new DrawController(graph, this.collectGrundkartaFeatures());
    this.controllerSyncedRev = this.cadController.getGraphRevision();

    const bounds = computePlanBounds(project.layers);
    if (bounds) {
      const cx = 0.5 * (bounds[0] + bounds[2]);
      const cy = 0.5 * (bounds[1] + bounds[3]);
      this.state.viewCenter = { e: cx, n: cy };
      this.state.viewOrigin = { e: cx, n: cy };
      this.state.cursorCoord = { n: cy, e: cx };
      this.state.scaleDenominator = chooseMapFitScale(
        Math.max(40, bounds[2] - bounds[0]),
        Math.max(40, bounds[3] - bounds[1]),
        220,
        150,
      );
    } else {
      this.state.viewCenter = { e: origin[0], n: origin[1] };
      this.state.viewOrigin = { e: origin[0], n: origin[1] };
      this.state.cursorCoord = { n: origin[1], e: origin[0] };
    }

    this.state.pendingDraft = null;
    this.state.hasUnsavedFileChanges = true;
    this.state.fileSavedAt = null;
    this.state.draftSavedAt = null;
    const startStep: StepId = choice.startMode === 'underlag' ? 1 : 3;
    this.state.activeStep = startStep;
    const tplMeta = PLAN_TEMPLATES.find((t) => t.id === choice.templateId);
    this.state.feedback = {
      kind: 'ok',
      message:
        startStep === 1
          ? `Planmall «${tplMeta?.label ?? choice.templateId}» skapad. Lägg in grundkarta eller arkitektfiler här, eller gå vidare till Rita plan.`
          : `Planmall «${tplMeta?.label ?? choice.templateId}» skapad (${this.state.planLegend.length} bestämmelser). Redo att rita, granska eller exportera.`,
      step: startStep,
    };
    this.scheduleDraftSave();
    this.render();
  }

  private async saveCurrentPlan(opts?: { readonly pickNewFile?: boolean }): Promise<boolean> {
    if (!this.state.planDoc) return false;
    try {
      this.syncControllerToPlanDoc();
      const bytes = await exportGpkg(this.state.planDoc);
      const suggestedName = this.state.planFileName ?? 'detaljplan.gpkg';

      let saved = false;
      let outName = suggestedName;
      let linkedHandle = this.autosaveFileHandle;

      if (!opts?.pickNewFile && this.autosaveFileHandle) {
        const wroteDirect = await writeBinaryToFileHandle(this.autosaveFileHandle, bytes);
        if (wroteDirect) {
          saved = true;
          outName = this.autosaveFileHandle.name || suggestedName;
        } else {
          this.autosaveFileHandle = null;
          linkedHandle = null;
        }
      }

      if (!saved) {
        const res = await saveBinaryFileWithHandle(bytes, suggestedName, 'GeoPackage (.gpkg)', '.gpkg');
        saved = res.saved;
        outName = res.fileName;
        linkedHandle = res.handle;
        this.autosaveFileHandle = res.handle;
      }

      if (saved) {
        this.state.planFileName = outName;
        this.state.hasUnsavedFileChanges = false;
        this.state.fileSavedAt = Date.now();
        this.updateStatusSaveState();
        this.state.feedback = {
          kind: 'ok',
          message: linkedHandle
            ? `${I18N_SV.step1.saveSuccess} Filen (${outName}) är nu länkad för automatisk sparning.`
            : I18N_SV.step1.saveSuccess,
          step: this.state.activeStep,
        };
        void savePlanDraft(this.buildDraftRecord(bytes, outName)).then((ok) => {
          if (ok) {
            this.state.draftSavedAt = Date.now();
            this.updateStatusSaveState();
          }
        });
        this.render();
        return true;
      }
      return false;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.feedback = {
        kind: 'err',
        message: `${I18N_SV.step1.saveErrorPrefix}${msg}`,
        step: this.state.activeStep,
      };
      this.render();
      return false;
    }
  }

  private matchesLegendPrimaryProps(item: PlanLegendItem, props: FeatureProperties): boolean {
    const kat = String(props['katalog_uuid'] ?? '');
    const kod = String(props['bestammelsekod'] ?? '');
    const katMatch = item.katalogUuid
      ? kat === item.katalogUuid || (!kat && kod === item.bestammelsekod)
      : kod === item.bestammelsekod;
    if (!katMatch) return false;

    const bet =
      item.targetLayer === 'anvandningsomrade'
        ? String(props['primar_beteckning'] ?? props['kombinerad_beteckning'] ?? '')
        : String(props['beteckning'] ?? '');
    const form = String(props['formulering'] ?? '');
    if (bet !== item.beteckning) return false;
    if (item.targetLayer === 'anvandningsomrade') {
      return !form || !item.formulering || form === item.formulering;
    }
    return form === item.formulering;
  }

  private matchesLegendSecondaryUse(item: PlanLegendItem, props: FeatureProperties): boolean {
    if (item.targetLayer !== 'anvandningsomrade') return false;
    const secBet = String(props['sekundar_anvandning'] ?? '');
    if (!secBet || secBet !== item.beteckning) return false;
    const secKat = String(props['sekundar_katalog_uuid'] ?? '');
    return !secKat || !item.katalogUuid || secKat === item.katalogUuid;
  }

  private updateLegendItemAndPropagate(id: string, updated: PlanLegendItem): void {
    const oldItem = this.state.planLegend.find((item) => item.id === id);
    if (!oldItem) return;

    this.state.planLegend = this.state.planLegend.map((item) => (item.id === id ? updated : item));
    this.state.legendBrowserUi.editingItemId = null;

    const fullNextProps = buildFeaturePropsFromLegendItem(updated);
    const patch: FeatureProperties = {};
    for (const [k, v] of Object.entries(fullNextProps)) {
      if (k !== 'objekt_uuid' && v !== undefined) {
        patch[k] = v;
      }
    }
    if (updated.targetLayer === 'egenskapsomrade') {
      patch['sekundar_grans'] = updated.sekundarGrans ? 1 : 0;
    }

    let updatedCount = 0;
    this.cadController.recordMutation(
      `Uppdatera bestämmelse ${updated.beteckning || updated.formulering.slice(0, 24)}`,
      () => {
        if (updated.targetLayer === 'anvandningsomrade') {
          for (const face of this.cadController.graph.faces.values()) {
            if (face.layer !== 'anvandningsomrade') continue;
            if (this.matchesLegendPrimaryProps(oldItem, face.properties)) {
              const secBet = String(face.properties['sekundar_anvandning'] ?? '').trim();
              const komb = secBet ? `${updated.beteckning}${secBet}` : updated.beteckning;
              if (
                this.cadController.graph.updateFaceProperties(face.id, {
                  anvandningsform: updated.anvandningsform,
                  primar_beteckning: updated.beteckning,
                  kombinerad_beteckning: komb,
                  katalog_uuid: updated.katalogUuid,
                  bestammelsekod: updated.bestammelsekod,
                  formulering: updated.formulering,
                  farg_namn: updated.fargNamn,
                })
              ) {
                updatedCount += 1;
              }
            } else if (this.matchesLegendSecondaryUse(oldItem, face.properties)) {
              const primBet = String(face.properties['primar_beteckning'] ?? '').trim();
              const komb = primBet ? `${primBet}${updated.beteckning}` : updated.beteckning;
              if (
                this.cadController.graph.updateFaceProperties(face.id, {
                  sekundar_anvandning: updated.beteckning,
                  sekundar_katalog_uuid: updated.katalogUuid,
                  kombinerad_beteckning: komb,
                })
              ) {
                updatedCount += 1;
              }
            }
          }
        } else if (updated.targetLayer === 'egenskapsomrade') {
          for (const face of this.cadController.graph.faces.values()) {
            if (face.layer === 'egenskapsomrade' && this.matchesLegendPrimaryProps(oldItem, face.properties)) {
              if (this.cadController.graph.updateFaceProperties(face.id, patch)) {
                updatedCount += 1;
              }
            }
          }
        } else if (updated.targetLayer === 'egenskapslinje') {
          for (const edge of this.cadController.graph.edges.values()) {
            if (!edge.roles.includes('egenskapslinje')) continue;
            if (edge.lineProvisions && edge.lineProvisions.length > 0) {
              let edgeMatched = false;
              edge.lineProvisions = edge.lineProvisions.map((lp) => {
                if (!this.matchesLegendPrimaryProps(oldItem, lp)) return lp;
                edgeMatched = true;
                updatedCount += 1;
                return { ...lp, ...patch };
              });
              if (edgeMatched) {
                edge.properties = { ...edge.lineProvisions[0] };
              }
            } else if (this.matchesLegendPrimaryProps(oldItem, edge.properties)) {
              for (const [k, v] of Object.entries(patch)) {
                edge.properties[k] = v;
              }
              updatedCount += 1;
            }
          }
        } else if (updated.targetLayer === 'egenskapspunkt') {
          for (const pt of this.cadController.graph.points.values()) {
            if (pt.layer === 'egenskapspunkt' && this.matchesLegendPrimaryProps(oldItem, pt.properties)) {
              for (const [k, v] of Object.entries(patch)) {
                pt.properties[k] = v;
              }
              updatedCount += 1;
            }
          }
        } else if (updated.targetLayer === 'administrativ_bestammelse') {
          for (const af of this.cadController.graph.adminFeatures.values()) {
            if (this.matchesLegendPrimaryProps(oldItem, af.properties)) {
              if (this.cadController.graph.updateAdminFeature(af.id, patch)) {
                updatedCount += 1;
              }
            }
          }
          for (const edge of this.cadController.graph.edges.values()) {
            if (
              edge.roles.includes('administrativ_grans') &&
              this.matchesLegendPrimaryProps(oldItem, edge.properties)
            ) {
              for (const [k, v] of Object.entries(patch)) {
                edge.properties[k] = v;
              }
              updatedCount += 1;
            }
          }
        }
        return updatedCount > 0;
      },
    );

    if (
      this.cadController.getActiveLegendMeta()?.id === oldItem.id &&
      updated.targetLayer !== 'administrativ_bestammelse'
    ) {
      const areaMode =
        updated.targetLayer === 'anvandningsomrade' || updated.targetLayer === 'egenskapsomrade'
          ? this.cadController.getLegendAreaMode()
          : undefined;
      this.cadController.activateLegendPlacement(
        {
          id: updated.id,
          title: legendItemDisplayTitle(updated),
          formulering: updated.formulering,
          targetLayer: updated.targetLayer,
          anvandningsform: updated.anvandningsform,
        },
        fullNextProps,
        areaMode,
      );
    }

    if (updatedCount > 0) {
      this.state.focusedIssue = null;
    }
    if (this.state.planDoc) {
      this.syncControllerToPlanDoc();
      this.markUnsavedFileChanges();
    }
    this.scheduleDraftSave();
    const label = updated.beteckning || legendItemDisplayTitle(updated);
    this.state.feedback = {
      kind: 'ok',
      message:
        updatedCount > 0
          ? `Bestämmelse «${label}» uppdaterad (${updatedCount} ritade objekt i kartan synkades).`
          : `Bestämmelse «${label}» uppdaterad i teckenförklaringen.`,
      step: 2,
    };
    this.render();
  }

  private removeLegendItemAndCleanup(
    id: string,
    opts?: { readonly removeDrawnReferences?: boolean },
  ): void {
    const removed = this.state.planLegend.find((i) => i.id === id);
    if (!removed) return;

    this.state.planLegend = this.state.planLegend.filter((i) => i.id !== id);
    if (this.state.activeLegendItemId === id) {
      this.state.activeLegendItemId = null;
    }
    if (this.cadController.getActiveLegendMeta()?.id === id) {
      this.cadController.clearActiveLegend();
    }

    let clearedCount = 0;
    const shouldClearRefs = Boolean(opts?.removeDrawnReferences || removed.isPlanWide);
    if (shouldClearRefs) {
      const label = removed.beteckning || legendItemDisplayTitle(removed);
      this.cadController.recordMutation(`Ta bort ${label} från teckenförklaring`, () => {
        const targets: GraphSelectionTarget[] = [];
        const g = this.cadController.graph;

        if (removed.targetLayer === 'anvandningsomrade') {
          for (const face of g.faces.values()) {
            if (face.layer !== 'anvandningsomrade') continue;
            if (this.matchesLegendPrimaryProps(removed, face.properties)) {
              targets.push({ kind: 'face', id: face.id });
            } else if (this.matchesLegendSecondaryUse(removed, face.properties)) {
              const prim = String(face.properties['primar_beteckning'] ?? '').trim();
              if (
                g.updateFaceProperties(face.id, {
                  sekundar_anvandning: null,
                  sekundar_katalog_uuid: null,
                  kombinerad_beteckning: prim || null,
                })
              ) {
                clearedCount += 1;
              }
            }
          }
        } else if (removed.targetLayer === 'egenskapsomrade') {
          for (const face of g.faces.values()) {
            if (face.layer === 'egenskapsomrade' && this.matchesLegendPrimaryProps(removed, face.properties)) {
              targets.push({ kind: 'face', id: face.id });
            }
          }
        } else if (removed.targetLayer === 'egenskapslinje') {
          for (const edge of Array.from(g.edges.values())) {
            if (!edge.roles.includes('egenskapslinje')) continue;
            if (edge.lineProvisions && edge.lineProvisions.length > 0) {
              const remaining = edge.lineProvisions.filter(
                (lp) => !this.matchesLegendPrimaryProps(removed, lp),
              );
              const diff = edge.lineProvisions.length - remaining.length;
              if (diff > 0) {
                clearedCount += diff;
                if (remaining.length > 0) {
                  edge.lineProvisions = remaining;
                  edge.properties = { ...remaining[0] };
                } else {
                  edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
                  edge.lineProvisions = undefined;
                  edge.properties = {};
                  if (edge.roles.length === 0 && !g.isEdgeUsedByAnyFace(edge.id)) {
                    targets.push({ kind: 'edge', id: edge.id });
                  }
                }
              }
            } else if (this.matchesLegendPrimaryProps(removed, edge.properties)) {
              clearedCount += 1;
              edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
              edge.lineProvisions = undefined;
              edge.properties = {};
              if (edge.roles.length === 0 && !g.isEdgeUsedByAnyFace(edge.id)) {
                targets.push({ kind: 'edge', id: edge.id });
              }
            }
          }
        } else if (removed.targetLayer === 'egenskapspunkt') {
          for (const pt of g.points.values()) {
            if (pt.layer === 'egenskapspunkt' && this.matchesLegendPrimaryProps(removed, pt.properties)) {
              targets.push({ kind: 'point', id: pt.id });
            }
          }
        } else if (removed.targetLayer === 'administrativ_bestammelse') {
          for (const af of Array.from(g.adminFeatures.values())) {
            const matchesAdmin =
              this.matchesLegendPrimaryProps(removed, af.properties) ||
              (removed.isPlanWide &&
                af.geometry === null &&
                String(af.properties['katalog_uuid'] ?? '') === removed.katalogUuid &&
                String(af.properties['formulering'] ?? '') === removed.formulering);
            if (matchesAdmin) {
              targets.push({ kind: 'admin', id: af.id });
            }
          }
          if (opts?.removeDrawnReferences) {
            for (const edge of Array.from(g.edges.values())) {
              if (
                edge.roles.includes('administrativ_grans') &&
                this.matchesLegendPrimaryProps(removed, edge.properties)
              ) {
                clearedCount += 1;
                edge.properties = {};
              }
            }
          }
        }

        if (targets.length > 0) {
          const res = deleteSelectionWithCleanup(g, targets);
          clearedCount += res.deletedCount;
        }

        const sel = this.cadController.getSelection();
        if (sel) {
          const stillExists =
            (sel.kind === 'face' && g.faces.has(sel.id)) ||
            (sel.kind === 'edge' && g.edges.has(sel.id)) ||
            (sel.kind === 'point' && g.points.has(sel.id)) ||
            (sel.kind === 'admin' && g.adminFeatures.has(sel.id));
          if (!stillExists) {
            this.cadController.setSelection(null);
          }
        }
        return clearedCount > 0;
      });
    }

    if (clearedCount > 0) {
      this.state.focusedIssue = null;
    }
    if (this.state.planDoc) {
      this.syncControllerToPlanDoc();
      this.markUnsavedFileChanges();
    }
    this.scheduleDraftSave();
    const label = removed.beteckning || legendItemDisplayTitle(removed);
    this.state.feedback = {
      kind: 'ok',
      message:
        clearedCount > 0
          ? `Bestämmelse «${label}» togs bort från teckenförklaringen (${clearedCount} ritade objekt rensades).`
          : `Bestämmelse «${label}» togs bort från teckenförklaringen.`,
      step: 2,
    };
    this.render();
  }

  private selectIssueObjectInController(issue: ValidationIssue | null): void {
    if (!issue) return;
    if (issue.x !== null && issue.y !== null) {
      this.state.viewCenter = { e: issue.x, n: issue.y };
      this.state.scaleDenominator = Math.min(this.state.scaleDenominator, 500);
      this.state.cursorCoord = { n: issue.y, e: issue.x };
    }
    if (issue.objekt_uuid) {
      for (const f of this.cadController.graph.faces.values()) {
        const uid = String(f.properties.objekt_uuid ?? f.properties.plan_uuid ?? '');
        if (uid === issue.objekt_uuid) {
          this.cadController.setSelection({ kind: 'face', id: f.id });
          return;
        }
      }
      for (const e of this.cadController.graph.edges.values()) {
        if (String(e.properties.objekt_uuid ?? '') === issue.objekt_uuid) {
          this.cadController.setSelection({ kind: 'edge', id: e.id });
          return;
        }
      }
      for (const pt of this.cadController.graph.points.values()) {
        if (String(pt.properties.objekt_uuid ?? '') === issue.objekt_uuid) {
          this.cadController.setSelection({ kind: 'point', id: pt.id });
          return;
        }
      }
      for (const af of this.cadController.graph.adminFeatures.values()) {
        if (String(af.properties.objekt_uuid ?? '') === issue.objekt_uuid) {
          this.cadController.setSelection({ kind: 'admin', id: af.id });
          return;
        }
      }
    }
  }

  private applyMetadataPatch(patch: Partial<PlanMetadata>): void {
    const prevPlanName = this.state.planMetadata.plannamn;
    this.state.planMetadata = {
      ...this.state.planMetadata,
      ...patch,
    };
    if (patch.plannamn !== undefined) {
      if (this.brandProjectEl) {
        const display = this.state.planDoc
          ? this.state.planMetadata.plannamn?.trim() || 'Ny detaljplan'
          : 'Nytt projekt';
        this.brandProjectEl.textContent = display;
        this.brandProjectEl.title = this.state.planDoc
          ? `${display} — ${I18N_SV.step1.editMetadataTooltip}`
          : display;
      }
      const prevDefaultTitle = defaultStudioCaptionTitle(prevPlanName);
      const bareDefaultTitle = defaultStudioCaptionTitle(null);
      if (
        this.state.illustrationStudio.caption.title === prevDefaultTitle ||
        this.state.illustrationStudio.caption.title === bareDefaultTitle
      ) {
        this.state.illustrationStudio = {
          ...this.state.illustrationStudio,
          caption: {
            ...this.state.illustrationStudio.caption,
            title: defaultStudioCaptionTitle(this.state.planMetadata.plannamn),
          },
        };
      }
    }
    for (const face of this.cadController.graph.faces.values()) {
      if (face.layer === 'planomrade') {
        for (const [k, v] of Object.entries(patch)) {
          if (v !== undefined) {
            face.properties[k] = v as PropertyScalar;
          }
        }
      }
    }
    if (!this.state.planDoc) return;
    const planLayer = this.state.planDoc.layers.planomrade;
    if (!planLayer || planLayer.features.length === 0) return;
    const props = planLayer.features[0].properties as Record<string, PropertyScalar>;
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) {
        props[k] = v as PropertyScalar;
      }
    }
  }

  private renderReference1500Png(): string {
    const pxPerMm = 150.0 / 25.4;
    const widthPx = 2280;
    const heightPx = 2430;
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    const emptyLayers: PlanLayersMap = {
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
    const planLayers = this.state.planDoc
      ? gpkgLayersToEngineLayers(this.state.planDoc.layers)
      : emptyLayers;
    const bounds = computePlanBounds(planLayers);
    const baseE = bounds ? 0.5 * (bounds[0] + bounds[2]) : this.state.viewCenter.e;
    const baseN = bounds ? 0.5 * (bounds[1] + bounds[3]) : this.state.viewCenter.n;

    // Match reference/provtryck/karta_1_500.png (crop x=60..2340, y=60..2490 of B2 150 dpi)
    const cropCenterXMm = 1200.0 / pxPerMm;
    const cropCenterYMm = 1275.0 / pxPerMm;
    const centerE = baseE + (cropCenterXMm - 203.0) * 0.5;
    const centerN = baseN - (cropCenterYMm - 217.0) * 0.5;

    const gkItems = buildGrundkartaItemsForSheet(
      this.state.grundkartaDoc,
      this.state.grundkartaLayers,
    );

    const painter = new CanvasBackend(ctx, pxPerMm);
    renderMapToPainter(
      painter,
      {
        planLayers,
        grundkartaLayers: gkItems,
        profileId: this.state.sheetConfig.profileId,
        showGrid: true,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: true,
      },
      {
        boxMm: [0, 0, widthPx / pxPerMm, heightPx / pxPerMm],
        centerE,
        centerN,
        scale: 500,
        originE: baseE,
        originN: baseN,
        fs: 1.0,
      },
    );
    return canvas.toDataURL('image/png');
  }

  public destroy(): void {
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
    }
    if (this.diskSaveTimer !== null) {
      window.clearTimeout(this.diskSaveTimer);
      this.diskSaveTimer = null;
    }
    if (this.cleanupActiveStep) {
      this.cleanupActiveStep();
      this.cleanupActiveStep = null;
    }
    if (this.unsavedConfirmState) {
      const pending = this.unsavedConfirmState;
      this.unsavedConfirmState = null;
      pending.resolve('cancel');
    }
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('pagehide', this.handlePageHideBound);
    window.removeEventListener('beforeunload', this.handleBeforeUnloadBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityChangeBound);
    window.removeEventListener('pointerdown', this.handleDocPointerDownBound, true);
    this.tooltipCtrl.destroy();
  }

  private feedbackForStep(step: StepId): { kind: 'ok' | 'err'; message: string } | null {
    const fb = this.state.feedback;
    if (!fb) return null;
    if (fb.step !== undefined && fb.step !== step) return null;
    return { kind: fb.kind, message: fb.message };
  }

  public showFatalError(message: string): void {
    this.state.feedback = { kind: 'err', message: `${I18N_SV.errorBoundaryTitle}: ${message}` };
    this.render();
  }

  private updateStatusCoords(n: number, e: number): void {
    this.state.cursorCoord = { n, e };
    if (this.coordNEl) {
      this.coordNEl.textContent = `${I18N_SV.status.northPrefix}${formatera(n, 1)}`;
    }
    if (this.coordEEl) {
      this.coordEEl.textContent = `${I18N_SV.status.eastPrefix}${formatera(e, 1)}`;
    }
  }

  private updateStatusScale(scaleDenominator: number): void {
    if (this.scaleEl) {
      this.scaleEl.textContent = `${I18N_SV.status.scalePrefix}${Math.round(scaleDenominator)}`;
    }
  }

  private renderPlaceholderStep(
    railEl: HTMLElement,
    stageEl: HTMLElement,
    panelEl: HTMLElement,
    stepNum: StepId,
  ): void {
    railEl.replaceChildren();
    stageEl.replaceChildren();
    panelEl.replaceChildren();

    const stepInfo = I18N_SV.steps.find((s) => s.id === stepNum);
    const card = document.createElement('section');
    card.className = 'pv-card';
    const title = document.createElement('h2');
    title.className = 'pv-card-title';
    title.textContent = stepInfo
      ? stepInfo.fullLabel
      : `${I18N_SV.placeholderStep.headingPrefix}${stepNum}`;
    const body = document.createElement('p');
    body.className = 'pv-muted';
    body.textContent = I18N_SV.placeholderStep.body;
    card.append(title, body);
    stageEl.appendChild(card);
  }

  /**
   * Dialog där användaren väljer kommun (och för en ny plan även koordinatsystem och kartstil).
   * Inget är förvalt: planen får ingen kommun förrän användaren valt en.
   */
  private renderKommunDialog(
    mode: 'new' | 'complete',
    preselectedTemplateId?: PlanTemplateId,
  ): HTMLElement {
    const isNew = mode === 'new';
    const backdrop = document.createElement('div');
    backdrop.className = 'pv-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'pv-kommun-title');
    backdrop.setAttribute('data-testid', 'kommun-dialog');

    const modal = document.createElement('div');
    modal.className = 'pv-modal';

    const header = document.createElement('div');
    header.className = 'pv-modal-header';
    const title = document.createElement('h2');
    title.id = 'pv-kommun-title';
    title.className = 'pv-modal-title';
    title.textContent = isNew ? 'Ny detaljplan' : 'Välj kommun för planen';
    header.appendChild(title);

    const body = document.createElement('div');
    body.className = 'pv-modal-body';
    const intro = document.createElement('p');
    intro.className = 'pv-muted pv-modal-intro';
    intro.textContent = isNew
      ? 'Välj kommun och koordinatsystem. Kartstilen föreslås utifrån kommunen och kan ändras senare under Blad.'
      : 'Planen saknar kommun. Välj vilken kommun planen gäller och kontrollera kartstilen.';
    body.appendChild(intro);

    const field = (labelText: string, control: HTMLElement, id: string): HTMLElement => {
      const wrap = document.createElement('div');
      wrap.className = 'pv-field';
      const lbl = document.createElement('label');
      lbl.htmlFor = id;
      lbl.textContent = labelText;
      control.id = id;
      wrap.append(lbl, control);
      return wrap;
    };

    const kommunSel = document.createElement('select');
    kommunSel.className = 'pv-select';
    kommunSel.setAttribute('data-testid', 'kommun-select');
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Välj kommun …';
    kommunSel.appendChild(placeholder);
    const byLan = new Map<string, Kommun[]>();
    for (const k of KOMMUNER) {
      const list = byLan.get(k.lan) ?? [];
      list.push(k);
      byLan.set(k.lan, list);
    }
    for (const [lan, list] of byLan) {
      const group = document.createElement('optgroup');
      group.label = lan;
      for (const k of [...list].sort((a, b) => a.namn.localeCompare(b.namn, 'sv'))) {
        const opt = document.createElement('option');
        opt.value = k.kod;
        opt.textContent = `${k.namn} (${k.kod})`;
        group.appendChild(opt);
      }
      kommunSel.appendChild(group);
    }
    body.appendChild(field('Kommun', kommunSel, 'pv-kommun-select'));

    let crsSel: HTMLSelectElement | null = null;
    let crsHintEl: HTMLDivElement | null = null;
    let crsTouched = false;
    let nameInp: HTMLInputElement | null = null;
    let selectedTemplateId: PlanTemplateId = preselectedTemplateId ?? 'tom';
    let selectedStartMode: 'underlag' | 'rita' = selectedTemplateId === 'tom' ? 'underlag' : 'rita';
    if (isNew) {
      nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'pv-input';
      nameInp.value = 'Ny detaljplan';
      nameInp.setAttribute('data-testid', 'new-plan-name');
      body.appendChild(field('Plannamn', nameInp, 'pv-new-plan-name'));

      crsSel = document.createElement('select');
      crsSel.className = 'pv-select';
      crsSel.setAttribute('data-testid', 'new-plan-crs-select');
      const crsPh = document.createElement('option');
      crsPh.value = '';
      crsPh.textContent = 'Välj koordinatsystem …';
      crsSel.appendChild(crsPh);
      for (const [code, name] of Object.entries(CRS_FRIENDLY_NAMES)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = `${name} (${code})`;
        crsSel.appendChild(opt);
      }
      const crsField = field('Koordinatsystem', crsSel, 'pv-new-plan-crs');
      crsHintEl = document.createElement('div');
      crsHintEl.className = 'pv-hint pv-kommun-crs-hint';
      crsHintEl.setAttribute('data-testid', 'new-plan-crs-hint');
      crsField.appendChild(crsHintEl);
      body.appendChild(crsField);

      const tplWrap = document.createElement('div');
      tplWrap.className = 'pv-field';
      const tplLbl = document.createElement('label');
      tplLbl.textContent = I18N_SV.step1.templateLabel;

      const tplGrid = document.createElement('div');
      tplGrid.className = 'pv-template-grid';
      tplGrid.setAttribute('role', 'radiogroup');
      tplGrid.setAttribute('aria-label', I18N_SV.step1.templatesHeading);
      tplGrid.setAttribute('data-testid', 'new-plan-template-grid');

      let startModeTouched = false;
      const startModeButtons: Array<{ id: 'underlag' | 'rita'; btn: HTMLButtonElement }> = [];
      const syncStartModeSelection = (): void => {
        for (const entry of startModeButtons) {
          const active = entry.id === selectedStartMode;
          entry.btn.className = active ? 'pv-template-card is-selected' : 'pv-template-card';
          entry.btn.setAttribute('aria-checked', String(active));
        }
      };

      const tplButtons: Array<{ id: PlanTemplateId; btn: HTMLButtonElement }> = [];
      const syncTemplateSelection = (): void => {
        for (const entry of tplButtons) {
          const active = entry.id === selectedTemplateId;
          entry.btn.className = active ? 'pv-template-card is-selected' : 'pv-template-card';
          entry.btn.setAttribute('aria-checked', String(active));
        }
      };

      for (const tpl of PLAN_TEMPLATES) {
        const cardBtn = document.createElement('button');
        cardBtn.type = 'button';
        cardBtn.className =
          tpl.id === selectedTemplateId ? 'pv-template-card is-selected' : 'pv-template-card';
        cardBtn.setAttribute('role', 'radio');
        cardBtn.setAttribute('aria-checked', String(tpl.id === selectedTemplateId));
        cardBtn.setAttribute('data-testid', `new-plan-template-${tpl.id}`);

        const cardTitle = document.createElement('span');
        cardTitle.className = 'pv-template-card-title';
        cardTitle.textContent = tpl.label;

        const cardDesc = document.createElement('span');
        cardDesc.className = 'pv-template-card-desc';
        cardDesc.textContent = tpl.description;

        cardBtn.append(cardTitle, cardDesc);
        cardBtn.addEventListener('click', () => {
          selectedTemplateId = tpl.id;
          syncTemplateSelection();
          if (!startModeTouched) {
            selectedStartMode = tpl.id === 'tom' ? 'underlag' : 'rita';
            syncStartModeSelection();
          }
        });

        tplButtons.push({ id: tpl.id, btn: cardBtn });
        tplGrid.appendChild(cardBtn);
      }

      tplWrap.append(tplLbl, tplGrid);
      body.appendChild(tplWrap);

      const startWrap = document.createElement('div');
      startWrap.className = 'pv-field';
      const startLbl = document.createElement('label');
      startLbl.textContent = 'Hur vill du börja?';

      const startGrid = document.createElement('div');
      startGrid.className = 'pv-template-grid';
      startGrid.setAttribute('role', 'radiogroup');
      startGrid.setAttribute('aria-label', 'Hur vill du börja?');
      startGrid.setAttribute('data-testid', 'new-plan-start-mode-grid');

      const startChoices: ReadonlyArray<{
        id: 'underlag' | 'rita';
        title: string;
        desc: string;
      }> = [
        {
          id: 'underlag',
          title: 'Lägg in underlagsfiler först',
          desc: 'Öppna Underlag för att ladda grundkarta (DWG/DXF/GPKG) och arkitektfiler.',
        },
        {
          id: 'rita',
          title: 'Börja rita / skissa direkt',
          desc: 'Öppna Rita plan direkt — du kan lägga till underlag och bestämmelser när som helst.',
        },
      ];

      for (const sc of startChoices) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          sc.id === selectedStartMode ? 'pv-template-card is-selected' : 'pv-template-card';
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(sc.id === selectedStartMode));
        btn.setAttribute('data-testid', `new-plan-start-${sc.id}`);

        const titleEl = document.createElement('span');
        titleEl.className = 'pv-template-card-title';
        titleEl.textContent = sc.title;

        const descEl = document.createElement('span');
        descEl.className = 'pv-template-card-desc';
        descEl.textContent = sc.desc;

        btn.append(titleEl, descEl);
        btn.addEventListener('click', () => {
          startModeTouched = true;
          selectedStartMode = sc.id;
          syncStartModeSelection();
        });

        startModeButtons.push({ id: sc.id, btn });
        startGrid.appendChild(btn);
      }

      startWrap.append(startLbl, startGrid);
      body.appendChild(startWrap);
    }

    const profileSel = document.createElement('select');
    profileSel.className = 'pv-select';
    profileSel.setAttribute('data-testid', 'kommun-profile-select');
    for (const id of listProfiles()) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = getProfile(id).displayName;
      profileSel.appendChild(opt);
    }
    profileSel.value = NEUTRAL_PROFILE_ID;
    let profileTouched = false;
    profileSel.addEventListener('change', () => {
      profileTouched = true;
    });
    body.appendChild(field('Kartstil', profileSel, 'pv-kommun-profile'));

    const footer = document.createElement('div');
    footer.className = 'pv-modal-footer';
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'pv-btn pv-btn-primary';
    okBtn.setAttribute('data-testid', 'kommun-confirm-btn');
    okBtn.textContent = isNew ? 'Skapa plan' : 'Spara kommun';

    const refresh = (): void => {
      okBtn.disabled = !kommunSel.value || (crsSel !== null && !crsSel.value);
      if (crsHintEl && crsSel) {
        const kommun = findKommun(kommunSel.value);
        if (!kommun) {
          crsHintEl.textContent =
            'Välj kommun ovan så föreslås kommunens SWEREF 99-zon automatiskt.';
        } else {
          const suggested = defaultCrsForKommun(kommun.kod);
          const suggestedName = CRS_FRIENDLY_NAMES[suggested] ?? suggested;
          if (!crsTouched || crsSel.value === suggested) {
            crsHintEl.textContent = `Förvalt för ${kommun.namn}: ${suggestedName} (${suggested}) — ändra fritt vid behov`;
          } else {
            const chosenName = CRS_FRIENDLY_NAMES[crsSel.value] ?? crsSel.value;
            crsHintEl.textContent = `Manuellt valt: ${chosenName} (${crsSel.value}) · Förvalt för ${kommun.namn}: ${suggestedName} (${suggested})`;
          }
        }
      }
    };
    kommunSel.addEventListener('change', () => {
      if (!profileTouched) profileSel.value = defaultProfileForKommun(kommunSel.value);
      if (!crsTouched && crsSel) {
        crsSel.value = kommunSel.value ? defaultCrsForKommun(kommunSel.value) : '';
      }
      refresh();
    });
    crsSel?.addEventListener('change', () => {
      crsTouched = Boolean(crsSel?.value);
      refresh();
    });
    refresh();

    okBtn.addEventListener('click', () => {
      const kommun = findKommun(kommunSel.value);
      if (!kommun) return;
      this.state.kommunDialog = null;
      if (isNew && crsSel) {
        if (!crsSel.value) return;
        this.createNewPlanFromTemplate({
          templateId: selectedTemplateId,
          kommun,
          crs: crsSel.value,
          profileId: profileSel.value,
          plannamn: nameInp?.value ?? '',
          startMode: selectedStartMode,
        });
        return;
      }
      this.applyMetadataPatch({ kommunkod: kommun.kod, kommunnamn: kommun.namn });
      this.state.sheetConfig = { ...this.state.sheetConfig, profileId: profileSel.value };
      this.syncControllerToPlanDoc();
      this.markUnsavedFileChanges();
      this.scheduleDraftSave();
      this.render();
    });

    if (isNew) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'pv-btn';
      cancelBtn.setAttribute('data-testid', 'kommun-cancel-btn');
      cancelBtn.textContent = 'Avbryt';
      cancelBtn.addEventListener('click', () => {
        this.state.kommunDialog = null;
        this.render();
      });
      footer.append(cancelBtn, okBtn);
    } else {
      footer.appendChild(okBtn);
    }

    modal.append(header, body, footer);
    backdrop.appendChild(modal);
    queueMicrotask(() => kommunSel.focus());
    return backdrop;
  }

  private renderPlanMetadataModal(): HTMLElement {
    const backdrop = document.createElement('div');
    backdrop.className = 'pv-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'pv-plan-meta-title');
    backdrop.setAttribute('data-testid', 'plan-meta-modal');

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        this.state.isPlanMetaModalOpen = false;
        this.render();
      }
    });

    const modal = document.createElement('div');
    modal.className = 'pv-modal';

    const header = document.createElement('div');
    header.className = 'pv-modal-header';
    const title = document.createElement('h2');
    title.id = 'pv-plan-meta-title';
    title.className = 'pv-modal-title';
    title.textContent = I18N_SV.step1.metadataModalTitle;
    const closeIconBtn = document.createElement('button');
    closeIconBtn.type = 'button';
    closeIconBtn.className = 'pv-btn pv-btn-sm';
    closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
    closeIconBtn.appendChild(makeIcon(X));
    closeIconBtn.addEventListener('click', () => {
      this.state.isPlanMetaModalOpen = false;
      this.render();
    });
    header.append(title, closeIconBtn);

    const body = document.createElement('div');
    body.className = 'pv-modal-body';
    const intro = document.createElement('p');
    intro.className = 'pv-muted pv-modal-intro';
    intro.textContent =
      'Ändra plannamn, diarienummer, kommun och koordinatsystem utan att börja om. Ritad geometri och teckenförklaring bevaras.';
    body.appendChild(intro);

    const field = (labelText: string, control: HTMLElement, id: string): HTMLElement => {
      const wrap = document.createElement('div');
      wrap.className = 'pv-field';
      const lbl = document.createElement('label');
      lbl.htmlFor = id;
      lbl.textContent = labelText;
      control.id = id;
      wrap.append(lbl, control);
      return wrap;
    };

    const meta = this.state.planMetadata;

    const nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'pv-input';
    nameInp.value = meta.plannamn ?? '';
    nameInp.placeholder = 'T.ex. Kvarteret Solen';
    nameInp.setAttribute('data-testid', 'plan-meta-modal-plannamn');

    const dnrInp = document.createElement('input');
    dnrInp.type = 'text';
    dnrInp.className = 'pv-input';
    dnrInp.value = meta.diarienummer ?? '';
    dnrInp.placeholder = 'T.ex. Dnr 2026-001';
    dnrInp.setAttribute('data-testid', 'plan-meta-modal-diarienummer');

    const aktInp = document.createElement('input');
    aktInp.type = 'text';
    aktInp.className = 'pv-input';
    aktInp.value = meta.aktbeteckning ?? '';
    aktInp.placeholder = 'Valfri aktbeteckning';
    aktInp.setAttribute('data-testid', 'plan-meta-modal-aktbeteckning');

    const kommunSel = document.createElement('select');
    kommunSel.className = 'pv-select';
    kommunSel.setAttribute('data-testid', 'plan-meta-modal-kommun');
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = 'Välj kommun …';
    kommunSel.appendChild(emptyOpt);
    const byLan = new Map<string, Kommun[]>();
    for (const k of KOMMUNER) {
      const list = byLan.get(k.lan) ?? [];
      list.push(k);
      byLan.set(k.lan, list);
    }
    for (const [lan, list] of byLan) {
      const group = document.createElement('optgroup');
      group.label = lan;
      for (const k of [...list].sort((a, b) => a.namn.localeCompare(b.namn, 'sv'))) {
        const opt = document.createElement('option');
        opt.value = k.kod;
        opt.textContent = `${k.namn} (${k.kod})`;
        group.appendChild(opt);
      }
      kommunSel.appendChild(group);
    }
    const existingKommun = findKommun(meta.kommunkod);
    if (existingKommun) {
      kommunSel.value = existingKommun.kod;
    }

    const crsSel = document.createElement('select');
    crsSel.className = 'pv-select';
    crsSel.setAttribute('data-testid', 'plan-meta-modal-crs');
    for (const [code, name] of Object.entries(CRS_FRIENDLY_NAMES)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = `${name} (${code})`;
      if (code === this.state.crs.toUpperCase()) opt.selected = true;
      crsSel.appendChild(opt);
    }

    const profileSel = document.createElement('select');
    profileSel.className = 'pv-select';
    profileSel.setAttribute('data-testid', 'plan-meta-modal-profile');
    for (const id of listProfiles()) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = getProfile(id).displayName;
      if (id === this.state.sheetConfig.profileId) opt.selected = true;
      profileSel.appendChild(opt);
    }

    const kommunSuggestionWrap = document.createElement('div');
    kommunSuggestionWrap.className = 'pv-mt-sm';
    kommunSuggestionWrap.setAttribute('data-testid', 'plan-meta-modal-kommun-hint');

    const reprojectRow = document.createElement('label');
    reprojectRow.className = 'pv-osnap-item';
    const reprojectCb = document.createElement('input');
    reprojectCb.type = 'checkbox';
    reprojectCb.setAttribute('data-testid', 'plan-meta-modal-reproject');
    const reprojectText = document.createElement('span');
    reprojectRow.append(reprojectCb, reprojectText);

    const hasGeom = this.hasControllerContent();
    const refreshModalHints = (): void => {
      kommunSuggestionWrap.replaceChildren();
      const k = findKommun(kommunSel.value);
      if (k) {
        const sugCrs = defaultCrsForKommun(k.kod);
        const sugProfile = defaultProfileForKommun(k.kod);
        const needCrs = sugCrs.toUpperCase() !== crsSel.value.toUpperCase();
        const needProf = sugProfile !== profileSel.value;
        if (needCrs || needProf) {
          kommunSuggestionWrap.hidden = false;
          const p = document.createElement('p');
          p.className = 'pv-muted';
          p.textContent = `Förvalt för ${k.namn}: ${CRS_FRIENDLY_NAMES[sugCrs] ?? sugCrs} (${sugCrs}) · ${getProfile(sugProfile).displayName}.`;
          const btnRow = document.createElement('div');
          btnRow.className = 'pv-btn-row pv-mt-sm';
          if (needCrs) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'pv-btn pv-btn-sm';
            b.setAttribute('data-testid', 'plan-meta-modal-apply-kommun-crs');
            b.textContent = `Byt CRS till ${sugCrs}`;
            b.addEventListener('click', () => {
              crsSel.value = sugCrs;
              refreshModalHints();
            });
            btnRow.appendChild(b);
          }
          if (needProf) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'pv-btn pv-btn-sm';
            b.setAttribute('data-testid', 'plan-meta-modal-apply-kommun-profile');
            b.textContent = `Byt kartstil (${getProfile(sugProfile).displayName})`;
            b.addEventListener('click', () => {
              profileSel.value = sugProfile;
              refreshModalHints();
            });
            btnRow.appendChild(b);
          }
          kommunSuggestionWrap.append(p, btnRow);
        } else {
          kommunSuggestionWrap.hidden = true;
        }
      } else {
        kommunSuggestionWrap.hidden = true;
      }

      const crsChanged = crsSel.value.toUpperCase() !== this.state.crs.toUpperCase();
      reprojectRow.hidden = !(hasGeom && crsChanged);
      if (!reprojectRow.hidden) {
        reprojectText.textContent = `Transformera ritade plankoordinater (${this.state.crs} → ${crsSel.value})`;
      } else {
        reprojectCb.checked = false;
      }
    };

    kommunSel.addEventListener('change', refreshModalHints);
    crsSel.addEventListener('change', refreshModalHints);
    profileSel.addEventListener('change', refreshModalHints);
    refreshModalHints();

    const skedeSel = document.createElement('select');
    skedeSel.className = 'pv-select';
    skedeSel.setAttribute('data-testid', 'plan-meta-modal-skede');
    const currentSkede = meta.skede || 'Samråd';
    const skedeChoices = ['Samråd', 'Granskning', 'Antagande', 'Laga kraft'];
    for (const s of skedeChoices.includes(currentSkede) ? skedeChoices : [currentSkede, ...skedeChoices]) {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === currentSkede) opt.selected = true;
      skedeSel.appendChild(opt);
    }

    const statusSel = document.createElement('select');
    statusSel.className = 'pv-select';
    statusSel.setAttribute('data-testid', 'plan-meta-modal-status');
    const currentStatus = meta.status || 'Påbörjad';
    const statusChoices = ['Påbörjad', 'Samråd', 'Granskning', 'Antagen', 'Laga kraft'];
    for (const s of statusChoices.includes(currentStatus) ? statusChoices : [currentStatus, ...statusChoices]) {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === currentStatus) opt.selected = true;
      statusSel.appendChild(opt);
    }

    const genInp = document.createElement('input');
    genInp.type = 'number';
    genInp.min = '5';
    genInp.max = '15';
    genInp.className = 'pv-input';
    genInp.value = String(meta.genomforandetid_ar ?? 10);
    genInp.setAttribute('data-testid', 'plan-meta-modal-genomforandetid');

    const huvSel = document.createElement('select');
    huvSel.className = 'pv-select';
    huvSel.setAttribute('data-testid', 'plan-meta-modal-huvudmannaskap');
    for (const val of ['Kommunalt', 'Enskilt'] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val;
      if ((meta.huvudmannaskap ?? 'Kommunalt').toLowerCase() === val.toLowerCase()) {
        opt.selected = true;
      }
      huvSel.appendChild(opt);
    }

    const kommunWrap = field('Kommun', kommunSel, 'pv-plan-meta-kommun');
    kommunWrap.appendChild(kommunSuggestionWrap);

    const crsWrap = field('Koordinatsystem', crsSel, 'pv-plan-meta-crs');
    crsWrap.appendChild(reprojectRow);

    body.append(
      field('Plannamn', nameInp, 'pv-plan-meta-name'),
      field('Diarienummer', dnrInp, 'pv-plan-meta-dnr'),
      field('Aktbeteckning', aktInp, 'pv-plan-meta-akt'),
      kommunWrap,
      crsWrap,
      field('Kartstil', profileSel, 'pv-plan-meta-profile'),
      field('Skede', skedeSel, 'pv-plan-meta-skede'),
      field('Status', statusSel, 'pv-plan-meta-status'),
      field('Genomförandetid (5–15 år)', genInp, 'pv-plan-meta-genomforandetid'),
      field('Huvudmannaskap', huvSel, 'pv-plan-meta-huvudmannaskap'),
    );

    const footer = document.createElement('div');
    footer.className = 'pv-modal-footer';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pv-btn';
    cancelBtn.setAttribute('data-testid', 'plan-meta-modal-cancel');
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.addEventListener('click', () => {
      this.state.isPlanMetaModalOpen = false;
      this.render();
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'pv-btn pv-btn-primary';
    saveBtn.setAttribute('data-testid', 'plan-meta-modal-save');
    saveBtn.textContent = 'Spara ändringar';
    saveBtn.addEventListener('click', () => {
      const kommun = findKommun(kommunSel.value);
      const genParsed = Math.trunc(Number(genInp.value));
      const genAr = Number.isFinite(genParsed) && genParsed >= 1 ? genParsed : meta.genomforandetid_ar;
      this.applyMetadataPatch({
        plannamn: nameInp.value.trim() || 'Ny detaljplan',
        diarienummer: dnrInp.value.trim() || null,
        aktbeteckning: aktInp.value.trim() || null,
        kommunkod: kommun ? kommun.kod : null,
        kommunnamn: kommun ? kommun.namn : null,
        skede: skedeSel.value,
        status: statusSel.value,
        genomforandetid_ar: genAr,
        huvudmannaskap: huvSel.value,
      });
      this.state.sheetConfig = { ...this.state.sheetConfig, profileId: profileSel.value };
      const nextCrs = crsSel.value || this.state.crs;
      this.applyCrsChange(nextCrs, { reprojectCoordinates: reprojectCb.checked });
      this.markUnsavedFileChanges();
      this.state.isPlanMetaModalOpen = false;
      this.state.feedback = {
        kind: 'ok',
        message: `Planuppgifter uppdaterade (${this.state.planMetadata.plannamn}, ${this.state.crs}).`,
        step: this.state.activeStep,
      };
      this.render();
    });

    footer.append(cancelBtn, saveBtn);
    modal.append(header, body, footer);
    backdrop.appendChild(modal);
    queueMicrotask(() => nameInp.focus());
    return backdrop;
  }

  private renderAboutModal(): HTMLElement {
    const backdrop = document.createElement('div');
    backdrop.className = 'pv-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'om-planverktyget-title');
    backdrop.setAttribute('data-testid', 'om-planverktyget-modal');

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        this.state.isOmModalOpen = false;
        this.render();
      }
    });

    const modal = document.createElement('div');
    modal.className = 'pv-modal';

    const header = document.createElement('div');
    header.className = 'pv-modal-header';

    const title = document.createElement('h2');
    title.id = 'om-planverktyget-title';
    title.className = 'pv-modal-title';
    title.textContent = I18N_SV.aboutModal.title;

    const closeIconBtn = document.createElement('button');
    closeIconBtn.type = 'button';
    closeIconBtn.className = 'pv-btn pv-btn-sm';
    closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
    closeIconBtn.appendChild(makeIcon(X));
    closeIconBtn.addEventListener('click', () => {
      this.state.isOmModalOpen = false;
      this.render();
    });

    header.append(title, closeIconBtn);

    const body = document.createElement('div');
    body.className = 'pv-modal-body pv-about-body';

    const desc = document.createElement('p');
    desc.className = 'pv-about-desc';
    desc.textContent = I18N_SV.aboutModal.description;

    const kv = document.createElement('div');
    kv.className = 'pv-kv-grid pv-about-kv';

    const addAboutRow = (label: string, valueEl: HTMLElement | string): void => {
      const kEl = document.createElement('div');
      kEl.className = 'pv-kv-key';
      kEl.textContent = label.replace(/:$/, '');
      const vEl = document.createElement('div');
      vEl.className = 'pv-kv-val';
      if (typeof valueEl === 'string') {
        vEl.textContent = valueEl;
      } else {
        vEl.appendChild(valueEl);
      }
      kv.append(kEl, vEl);
    };

    addAboutRow(I18N_SV.aboutModal.licenseLabel, I18N_SV.aboutModal.licenseValue);

    const srcWrap = document.createElement('span');
    const srcSpan = document.createElement('span');
    srcSpan.className = 'pv-link-text';
    srcSpan.textContent = I18N_SV.aboutModal.sourceUrl;
    srcWrap.append(
      srcSpan,
      document.createTextNode(
        ` (${I18N_SV.aboutModal.flodenLabel} ${I18N_SV.aboutModal.flodenUrl} ${I18N_SV.aboutModal.otidLabel} ${I18N_SV.aboutModal.otidUrl})`,
      ),
    );
    addAboutRow(I18N_SV.aboutModal.sourceLabel, srcWrap);

    const notes = document.createElement('div');
    notes.className = 'pv-about-notes';
    const catP = document.createElement('p');
    catP.className = 'pv-attrib';
    catP.textContent = I18N_SV.aboutModal.catalogAttribution;
    const fontP = document.createElement('p');
    fontP.className = 'pv-attrib';
    fontP.textContent = I18N_SV.aboutModal.fontNotice;
    notes.append(catP, fontP);

    body.append(desc, kv, notes);

    const footer = document.createElement('div');
    footer.className = 'pv-modal-footer';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pv-btn pv-btn-primary';
    closeBtn.setAttribute('data-testid', 'om-planverktyget-close');
    closeBtn.textContent = I18N_SV.aboutModal.close;
    closeBtn.addEventListener('click', () => {
      this.state.isOmModalOpen = false;
      this.render();
    });
    footer.appendChild(closeBtn);

    modal.append(header, body, footer);
    backdrop.appendChild(modal);
    return backdrop;
  }

  private openTaraIntro(): void {
    this.state.isHelpModalOpen = false;
    this.state.isOmModalOpen = false;
    this.taraModal = 'intro';
    this.render();
  }

  private captureTaraSnapshot(): TaraAppSnapshot {
    if (this.state.planDoc) {
      this.syncControllerToPlanDoc();
    }
    return {
      activeStep: this.state.activeStep,
      step4Tab: this.state.step4Tab,
      planDoc: this.state.planDoc,
      planFileName: this.state.planFileName,
      planMetadata: { ...this.state.planMetadata },
      grundkartaDoc: this.state.grundkartaDoc,
      grundkartaFileName: this.state.grundkartaFileName,
      cadUnderlays: [...this.state.cadUnderlays],
      grundkartaLayers: this.state.grundkartaLayers.map((l) => ({ ...l })),
      collapsedGkGroups: new Set(this.state.collapsedGkGroups),
      viewCenter: { ...this.state.viewCenter },
      viewOrigin: { ...this.state.viewOrigin },
      cursorCoord: this.state.cursorCoord ? { ...this.state.cursorCoord } : null,
      scaleDenominator: this.state.scaleDenominator,
      crs: this.state.crs,
      sheetConfig: { ...this.state.sheetConfig },
      sheetDisplayOptions: { ...this.state.sheetDisplayOptions },
      focusedIssue: this.state.focusedIssue,
      draftSavedAt: this.state.draftSavedAt,
      fileSavedAt: this.state.fileSavedAt,
      hasUnsavedFileChanges: this.state.hasUnsavedFileChanges,
      planLegend: [...this.state.planLegend],
      legendBrowserUi: {
        ...this.state.legendBrowserUi,
        openGroups: new Set(this.state.legendBrowserUi.openGroups),
      },
      extraLayerToggles: { ...this.state.extraLayerToggles },
      activeLegendItemId: this.state.activeLegendItemId,
      labelPositions: { ...this.state.labelPositions },
      solstudieMode: this.state.solstudieMode,
      solstudieSunHoursDate: this.state.solstudieSunHoursDate,
      physicalModelConfig: this.state.physicalModelConfig,
      planbeskrivningState: this.state.planbeskrivningState,
      pendingDraft: this.state.pendingDraft,
      feedback: this.state.feedback ? { ...this.state.feedback } : null,
    };
  }

  private stopTaraTimer(): void {
    if (this.taraTimerId !== null) {
      window.clearInterval(this.taraTimerId);
      this.taraTimerId = null;
    }
  }

  private startTaraChallenge(): void {
    if (!this.taraPreSnapshot) {
      this.taraPreSnapshot = this.captureTaraSnapshot();
    }
    this.stopTaraTimer();

    const gkDoc = createTaraGrundkartaDoc();
    const meta = createTaraPlanMetadata();
    const planDoc = createEmptyPlanGpkg(TARA_CRS);

    this.state.crs = TARA_CRS;
    this.state.planMetadata = meta;
    this.state.planDoc = planDoc;
    this.state.planFileName = 'kv_soluret_ovning.gpkg';
    this.state.grundkartaDoc = gkDoc;
    this.state.grundkartaFileName = 'kv_soluret_grundkarta.gpkg';
    this.state.cadUnderlays = [];
    this.state.grundkartaLayers = this.buildGrundkartaLayerStates(gkDoc);
    this.state.collapsedGkGroups = new Set<string>();
    this.state.planLegend = [];
    this.state.legendBrowserUi = createDefaultLegendBrowserUiState();
    this.state.extraLayerToggles = createDefaultExtraLayerToggles();
    this.state.activeLegendItemId = null;
    this.state.labelPositions = {};
    this.state.solstudieMode = 'matrix';
    this.state.solstudieSunHoursDate = '2027-06-21';
    this.state.physicalModelConfig = createDefaultPhysicalModelConfig();
    this.state.planbeskrivningState = null;
    this.state.focusedIssue = null;
    this.state.pendingDraft = null;
    this.state.viewCenter = { ...TARA_VIEW_CENTER };
    this.state.viewOrigin = { ...TARA_VIEW_CENTER };
    this.state.cursorCoord = { n: TARA_VIEW_CENTER.n, e: TARA_VIEW_CENTER.e };
    this.state.scaleDenominator = TARA_INITIAL_SCALE;
    this.state.sheetConfig = {
      ...this.state.sheetConfig,
      profileId: 'stockholm_stil',
      autoScale: true,
    };
    this.state.activeStep = 2;
    this.state.step4Tab = 'plankarta';
    this.state.feedback = null;
    this.autosaveFileHandle = null;
    this.gkSnapDirty = false;

    this.cadController = new DrawController(
      createTaraStarterGraph(),
      this.collectGrundkartaFeatures(),
    );
    this.syncControllerToPlanDoc();

    const showTip = this.taraSession?.showTip ?? true;
    this.taraSession = {
      startedAtMs: performance.now(),
      showTip,
      hasVisitedStep4Valid: false,
      finished: null,
    };
    this.taraModal = null;

    this.taraTimerId = window.setInterval(() => {
      if (!this.taraSession || this.taraSession.finished) return;
      this.taraHudHandle?.updateTimer(performance.now() - this.taraSession.startedAtMs);
    }, 100);

    this.render();
  }

  private evaluateTaraChallengeProgress(): TaraProgressState | null {
    const session = this.taraSession;
    if (!session) return null;

    const planLayers = this.state.planDoc
      ? gpkgLayersToEngineLayers(this.state.planDoc.layers)
      : emptyPlanLayersMap();
    const progress = evaluateTaraProgress({
      activeStep: this.state.activeStep,
      planLegend: this.state.planLegend,
      planLayers,
      crs: this.state.crs,
      prevHasVisitedStep4Valid: session.hasVisitedStep4Valid,
    });
    session.hasVisitedStep4Valid = progress.hasVisitedStep4Valid;

    if (progress.allDone && !session.finished) {
      this.stopTaraTimer();
      const playerTimeMs = Math.max(100, Math.round(performance.now() - session.startedAtMs));
      const existingBefore = loadTaraLeaderboard();
      const prevBest = getBestHumanTimeMs(existingBefore);
      const beatPreviousTara = didBeatPreviousTaraTarget(playerTimeMs, prevBest);
      const saved = saveTaraRun(playerTimeMs, 'Du');
      const bestAfter = getBestHumanTimeMs(saved.entries) ?? playerTimeMs;
      const taraTimeMs = computeTaraRecordMs(bestAfter);

      session.finished = {
        playerTimeMs,
        taraTimeMs,
        beatPreviousTara,
        latestRunId: saved.entry.id,
        entries: saved.entries,
      };
      this.taraModal = 'finish';
    }

    if (this.taraHudHandle) {
      this.taraHudHandle.updateProgress(progress, this.state.activeStep);
      const elapsed = session.finished
        ? session.finished.playerTimeMs
        : performance.now() - session.startedAtMs;
      this.taraHudHandle.updateTimer(elapsed);
    }

    return progress;
  }

  private exitTaraChallenge(keepPracticePlan: boolean): void {
    this.stopTaraTimer();
    const snap = this.taraPreSnapshot;
    this.taraSession = null;
    this.taraHudHandle = null;
    this.taraModal = null;
    this.taraPreSnapshot = null;

    if (keepPracticePlan) {
      this.autosaveFileHandle = null;
      this.state.activeStep = 5;
      this.render();
      return;
    }

    if (snap) {
      this.state.activeStep = snap.activeStep;
      this.state.step4Tab = snap.step4Tab;
      this.state.planDoc = snap.planDoc;
      this.state.planFileName = snap.planFileName;
      this.state.planMetadata = snap.planMetadata;
      this.state.grundkartaDoc = snap.grundkartaDoc;
      this.state.grundkartaFileName = snap.grundkartaFileName;
      this.state.cadUnderlays = snap.cadUnderlays;
      this.state.grundkartaLayers = snap.grundkartaLayers;
      this.state.collapsedGkGroups = snap.collapsedGkGroups;
      this.state.viewCenter = snap.viewCenter;
      this.state.viewOrigin = snap.viewOrigin;
      this.state.cursorCoord = snap.cursorCoord;
      this.state.scaleDenominator = snap.scaleDenominator;
      this.state.crs = snap.crs;
      this.state.sheetConfig = snap.sheetConfig;
      this.state.sheetDisplayOptions = snap.sheetDisplayOptions;
      this.state.focusedIssue = snap.focusedIssue;
      this.state.draftSavedAt = snap.draftSavedAt;
      this.state.fileSavedAt = snap.fileSavedAt;
      this.state.hasUnsavedFileChanges = snap.hasUnsavedFileChanges;
      this.state.planLegend = snap.planLegend;
      this.state.legendBrowserUi = snap.legendBrowserUi;
      this.state.extraLayerToggles = { ...snap.extraLayerToggles };
      this.state.activeLegendItemId = snap.activeLegendItemId;
      this.state.labelPositions = snap.labelPositions;
      this.state.solstudieMode = snap.solstudieMode;
      this.state.solstudieSunHoursDate = snap.solstudieSunHoursDate;
      this.state.physicalModelConfig = snap.physicalModelConfig;
      this.state.planbeskrivningState = snap.planbeskrivningState;
      this.state.pendingDraft = snap.pendingDraft;
      this.state.feedback = snap.feedback;
      this.gkSnapDirty = false;
      this.rebuildControllerFromPlanDoc(snap.planDoc);
      this.state.planMetadata = snap.planMetadata;
    }

    this.render();
  }

  public render(): void {
    this.tooltipCtrl.hide();
    if (this.cleanupActiveStep) {
      this.cleanupActiveStep();
      this.cleanupActiveStep = null;
    }
    this.taraHudHandle = null;

    if (this.taraSession && !this.taraSession.finished) {
      this.evaluateTaraChallengeProgress();
    }

    const isStartView =
      this.state.activeStep === 1 &&
      this.state.planDoc === null &&
      this.state.grundkartaDoc === null &&
      this.state.cadUnderlays.length === 0;
    const draftBanner = this.state.pendingDraft
      ? this.renderDraftRecoveryBanner(this.state.pendingDraft)
      : null;

    const shell = document.createElement('div');
    shell.className = 'pv-shell';
    if (isStartView) shell.classList.add('is-start-view');
    if (this.state.activeStep === 5) shell.classList.add('is-step-blad');
    if (this.state.isPanelCollapsed) shell.classList.add('is-panel-collapsed');
    if (this.taraSession) shell.classList.add('has-tara-hud');
    if (draftBanner) shell.classList.add('has-draft-banner');

    // Top 3-capsule floating header bar
    const header = document.createElement('header');
    header.className = 'pv-header';

    const brandCapsule = document.createElement('div');
    brandCapsule.className = 'pv-capsule pv-brand-capsule';
    const brandSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    brandSvg.setAttribute('viewBox', '0 0 24 24');
    brandSvg.setAttribute('width', '18');
    brandSvg.setAttribute('height', '18');
    brandSvg.setAttribute('aria-hidden', 'true');
    brandSvg.setAttribute('class', 'pv-brand-icon');
    const r1 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r1.setAttribute('x', '3');
    r1.setAttribute('y', '4');
    r1.setAttribute('width', '10');
    r1.setAttribute('height', '15');
    r1.setAttribute('rx', '1.5');
    r1.setAttribute('fill', '#DCE6DF');
    r1.setAttribute('stroke', '#1F2933');
    r1.setAttribute('stroke-width', '1.5');
    const r2 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r2.setAttribute('x', '11');
    r2.setAttribute('y', '9');
    r2.setAttribute('width', '10');
    r2.setAttribute('height', '10');
    r2.setAttribute('rx', '1.5');
    r2.setAttribute('fill', '#FFFFFF');
    r2.setAttribute('stroke', '#1F2933');
    r2.setAttribute('stroke-width', '1.5');
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M6 9h4M6 13h3');
    p1.setAttribute('stroke', '#2E6B55');
    p1.setAttribute('stroke-width', '1.5');
    p1.setAttribute('stroke-linecap', 'round');
    brandSvg.append(r1, r2, p1);

    const brandTitle = document.createElement('h1');
    brandTitle.className = 'pv-brand-title';
    brandTitle.textContent = I18N_SV.appName;

    const brandSep = document.createElement('span');
    brandSep.className = 'pv-brand-sep';
    brandSep.setAttribute('aria-hidden', 'true');
    brandSep.textContent = '·';

    const activeProjectName = this.state.planDoc
      ? (this.state.planMetadata.plannamn?.trim() || 'Ny detaljplan')
      : 'Nytt projekt';
    let brandProject: HTMLElement;
    if (this.state.planDoc) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pv-brand-project';
      btn.setAttribute('data-testid', 'header-plan-meta-btn');
      btn.textContent = activeProjectName;
      btn.title = `${activeProjectName} — ${I18N_SV.step1.editMetadataTooltip}`;
      btn.style.border = '0';
      btn.style.background = 'transparent';
      btn.style.padding = '0 2px';
      btn.style.margin = '0';
      btn.style.cursor = 'pointer';
      btn.style.font = 'inherit';
      btn.style.textAlign = 'left';
      btn.style.textDecoration = 'underline';
      btn.style.textDecorationColor = 'rgba(31, 41, 51, 0.25)';
      btn.style.textUnderlineOffset = '3px';
      setElementTooltip(btn, {
        title: activeProjectName,
        desc: I18N_SV.step1.editMetadataTooltip,
        side: 'bottom',
      });
      btn.addEventListener('click', () => {
        this.state.isPlanMetaModalOpen = true;
        this.state.isHelpModalOpen = false;
        this.state.isOmModalOpen = false;
        this.render();
      });
      brandProject = btn;
    } else {
      const span = document.createElement('span');
      span.className = 'pv-brand-project';
      span.textContent = activeProjectName;
      span.title = activeProjectName;
      brandProject = span;
    }
    this.brandProjectEl = brandProject;

    brandCapsule.append(brandSvg, brandTitle, brandSep, brandProject);

    const nav = document.createElement('nav');
    nav.className = 'pv-steps pv-capsule';
    nav.setAttribute('aria-label', 'Arbetssteg');

    I18N_SV.steps.forEach((step, idx) => {
      if (idx > 0) {
        const chev = document.createElement('span');
        chev.className = 'pv-step-chevron';
        chev.setAttribute('aria-hidden', 'true');
        const chevIcon = createElement(ChevronRight);
        chevIcon.setAttribute('width', '13');
        chevIcon.setAttribute('height', '13');
        chev.appendChild(chevIcon);
        nav.appendChild(chev);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        step.id === this.state.activeStep ? 'pv-step-btn is-active' : 'pv-step-btn';
      if (step.id === this.state.activeStep) {
        btn.setAttribute('aria-current', 'step');
      }
      btn.setAttribute('data-step', String(step.id));

      const numSpan = document.createElement('span');
      numSpan.className = 'pv-sr-inline';
      numSpan.textContent = `${step.num} `;

      const labelSpan = document.createElement('span');
      labelSpan.textContent = step.label;

      btn.append(numSpan, labelSpan);
      btn.addEventListener('click', () => {
        this.navigateToStep(step.id);
      });
      nav.appendChild(btn);
    });

    const headerActions = document.createElement('div');
    headerActions.className = 'pv-capsule pv-header-actions';

    const panelToggleBtn = document.createElement('button');
    panelToggleBtn.type = 'button';
    panelToggleBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost pv-panel-toggle-btn';
    panelToggleBtn.setAttribute('data-testid', 'panel-toggle-btn');
    const syncPanelToggleButton = (): void => {
      panelToggleBtn.setAttribute('aria-expanded', String(!this.state.isPanelCollapsed));
      panelToggleBtn.setAttribute(
        'aria-label',
        this.state.isPanelCollapsed ? 'Visa sidopanel' : 'Dölj sidopanel',
      );
      setElementTooltip(panelToggleBtn, {
        title: this.state.isPanelCollapsed ? 'Visa sidopanel' : 'Dölj sidopanel',
        side: 'bottom',
      });
      panelToggleBtn.replaceChildren(
        makeIcon(this.state.isPanelCollapsed ? PanelRightOpen : PanelRightClose),
        document.createTextNode(this.state.isPanelCollapsed ? 'Visa panel' : 'Dölj panel'),
      );
    };
    syncPanelToggleButton();

    const headerHelpBtn = document.createElement('button');
    headerHelpBtn.type = 'button';
    headerHelpBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost pv-help-trigger-btn';
    headerHelpBtn.setAttribute('data-testid', 'help-btn');
    headerHelpBtn.setAttribute('aria-label', I18N_SV.status.helpButtonAria);
    headerHelpBtn.append(makeIcon(HelpCircle));
    setElementTooltip(headerHelpBtn, {
      title: 'Hjälp & snabbtangenter',
      side: 'bottom',
    });
    headerHelpBtn.addEventListener('click', () => {
      this.state.isHelpModalOpen = true;
      this.state.isOmModalOpen = false;
      this.render();
    });

    header.append(brandCapsule, nav, headerActions);

    // Main workspace
    const workspace = document.createElement('main');
    workspace.className = this.state.isPanelCollapsed
      ? 'pv-workspace is-panel-collapsed'
      : 'pv-workspace';
    workspace.dataset.step = String(this.state.activeStep);

    panelToggleBtn.addEventListener('click', () => {
      this.state.isPanelCollapsed = !this.state.isPanelCollapsed;
      shell.classList.toggle('is-panel-collapsed', this.state.isPanelCollapsed);
      workspace.classList.toggle('is-panel-collapsed', this.state.isPanelCollapsed);
      syncPanelToggleButton();
    });

    const railEl = document.createElement('aside');
    railEl.className = 'pv-tool-rail';
    railEl.setAttribute('aria-label', 'Verktygslist');

    const stageEl = document.createElement('section');
    stageEl.className = 'pv-stage';
    stageEl.setAttribute('aria-label', 'Arbetsyta');

    const panelEl = document.createElement('aside');
    panelEl.className = 'pv-panel';
    panelEl.setAttribute('aria-label', 'Egenskaper');

    if (this.state.activeStep === 1) {
      const step1Callbacks: Parameters<typeof renderStep1Underlag>[4] & {
        onOpenAbout?: () => void;
      } = {
        onAutoFitApplied: () => {
          this.pendingAutoFitGrundkarta = false;
        },
        onToggleDetailCollapsed: (collapsed) => {
          this.state.isUnderlagDetailCollapsed = collapsed;
        },
        shouldConfirmUnsavedFileChanges: () =>
          this.state.planDoc !== null && this.state.hasUnsavedFileChanges,
        onConfirmUnsavedBeforeOpen: () =>
          this.ensureUnsavedChangesHandled('öppna en annan plan'),
        onCreateNewPlan: (templateId?: PlanTemplateId) => {
          this.requestCreateNewPlan(templateId);
        },
        onPlanLoaded: (doc, fileName, rawBytes, opts) => {
          this.state.planDoc = doc;
          this.state.planFileName = fileName;
          this.state.focusedIssue = null;
          this.state.isPlanMetaModalOpen = false;
          this.state.pendingDraft = null;
          const crs = getDocumentCrsString(doc);
          if (crs) this.state.crs = crs;

          const loadedLayers = gpkgLayersToEngineLayers(doc.layers);
          const bounds = computePlanBounds(loadedLayers);
          if (bounds) {
            const cx = 0.5 * (bounds[0] + bounds[2]);
            const cy = 0.5 * (bounds[1] + bounds[3]);
            this.state.viewCenter = { e: cx, n: cy };
            this.state.viewOrigin = { e: cx, n: cy };
            this.state.cursorCoord = { n: cy, e: cx };
            this.state.scaleDenominator = chooseMapFitScale(
              Math.max(40, bounds[2] - bounds[0]),
              Math.max(40, bounds[3] - bounds[1]),
              220,
              150,
            );
          } else if (this.state.grundkartaDoc) {
            const gkItems = buildGrundkartaItemsForSheet(
              this.state.grundkartaDoc,
              this.state.grundkartaLayers,
            );
            const robust = computeRobustGrundkartaBounds(gkItems);
            if (robust) {
              const [minX, minY, maxX, maxY] = robust.bounds;
              const cx = 0.5 * (minX + maxX);
              const cy = 0.5 * (minY + maxY);
              this.state.viewCenter = { e: cx, n: cy };
              this.state.viewOrigin = { e: cx, n: cy };
              this.state.cursorCoord = { n: cy, e: cx };
              this.state.scaleDenominator = chooseMapFitScale(maxX - minX, maxY - minY, 230, 140);
              this.pendingAutoFitGrundkarta = true;
            }
          }
          this.rebuildControllerFromPlanDoc(doc);
          this.state.planLegend = derivePlanLegendFromLayers(
            loadedLayers,
            BoverketCatalog.load(),
          );
          this.state.extraLayerToggles = createDefaultExtraLayerToggles();
          this.state.legendBrowserUi = createDefaultLegendBrowserUiState();
          this.state.activeLegendItemId = null;
          this.state.labelPositions = {};
          this.state.sectionLines = [];
          this.state.activeSectionId = null;
          this.state.planbeskrivningState = null;
          this.state.solstudieMode = 'matrix';
          this.state.solstudieSunHoursDate = '2027-06-21';
          this.state.physicalModelConfig = createDefaultPhysicalModelConfig();
          this.state.sheetDisplayOptions = {};
          this.state.illustrationStudio = createDefaultStudioDocument(
            this.state.planMetadata.plannamn,
          );
          this.state.illustrationStyleId = this.state.illustrationStudio.studioStyleId;
          this.autosaveFileHandle = null;
          const loadedKod = this.state.planMetadata?.kommunkod ?? null;
          this.state.sheetConfig = {
            ...this.state.sheetConfig,
            profileId: defaultProfileForKommun(loadedKod),
          };
          this.state.kommunDialog = findKommun(loadedKod) ? null : { mode: 'complete' };

          this.state.hasUnsavedFileChanges = Boolean(opts?.fromImport);
          this.state.fileSavedAt = null;
          this.state.draftSavedAt = null;
          this.state.feedback = {
            kind: 'ok',
            message: `${I18N_SV.step1.projectLoaded}: ${fileName}`,
            step: 1,
          };
          void savePlanDraft(this.buildDraftRecord(rawBytes, fileName)).then((ok) => {
            if (ok) {
              this.state.draftSavedAt = Date.now();
              this.updateStatusSaveState();
            }
          });
          this.render();
        },
        onPlanSaved: (fileName, savedBytes) => {
          this.state.planFileName = fileName;
          this.state.hasUnsavedFileChanges = false;
          this.state.fileSavedAt = Date.now();
          this.updateStatusSaveState();
          void savePlanDraft(this.buildDraftRecord(savedBytes, fileName)).then((ok) => {
            if (ok) {
              this.state.draftSavedAt = Date.now();
              this.updateStatusSaveState();
            }
          });
          this.render();
        },
        onGrundkartaLoaded: (doc, fileName, rawBytes) => {
          this.state.grundkartaDoc = doc;
          this.state.grundkartaFileName = fileName;
          const existingUnderlayStates = this.state.grundkartaLayers.filter((l) => l.isCadUnderlay);
          this.state.grundkartaLayers = [
            ...existingUnderlayStates,
            ...this.buildGrundkartaLayerStates(doc),
          ];
          this.gkSnapDirty = true;
          this.cadController.setGrundkartaFeatures(this.collectGrundkartaFeatures());

          this.state.solstudieOverrides = {
            defaultExistingHeightM: this.state.solstudieOverrides.defaultExistingHeightM,
            buildingHeightById: {},
            demolishedBuildingIds: [],
          };
          void saveSolstudieOverrides(this.state.solstudieOverrides).catch(() => {});
          this.state.physicalModelConfig = {
            ...this.state.physicalModelConfig,
            buildingOverrides: {},
            engraveLayers: {},
          };
          for (const key of Array.from(this.state.collapsedGkGroups)) {
            if (!key.startsWith('underlay:')) {
              this.state.collapsedGkGroups.delete(key);
            }
          }

          if (
            this.state.grundkartaLayers.filter((l) => !l.isCadUnderlay && l.tableName === 'gk_ovrigt')
              .length > 8
          ) {
            this.state.collapsedGkGroups.add('ovrigt');
          }

          const planLayers = this.state.planDoc
            ? gpkgLayersToEngineLayers(this.state.planDoc.layers)
            : null;
          const planBounds = planLayers ? this.computeAllPlanGeometryBounds(planLayers) : null;
          const gkItems = buildGrundkartaItemsForSheet(doc, this.state.grundkartaLayers);
          const robust = computeRobustGrundkartaBounds(gkItems);
          this.relocatePlanDialog = null;

          if (!planBounds) {
            this.state.focusedIssue = null;
            if (robust) {
              const [minX, minY, maxX, maxY] = robust.bounds;
              const cx = 0.5 * (minX + maxX);
              const cy = 0.5 * (minY + maxY);
              this.state.viewCenter = { e: cx, n: cy };
              this.state.viewOrigin = { e: cx, n: cy };
              this.state.cursorCoord = { n: cy, e: cx };
              this.state.scaleDenominator = chooseMapFitScale(maxX - minX, maxY - minY, 230, 140);
              this.pendingAutoFitGrundkarta = true;
            }
          } else if (robust) {
            const planE = 0.5 * (planBounds[0] + planBounds[2]);
            const planN = 0.5 * (planBounds[1] + planBounds[3]);
            const gkE = 0.5 * (robust.bounds[0] + robust.bounds[2]);
            const gkN = 0.5 * (robust.bounds[1] + robust.bounds[3]);
            const distM = Math.hypot(gkE - planE, gkN - planN);
            if (distM > 2000) {
              this.relocatePlanDialog = {
                planCenter: [planE, planN],
                gkCenter: [gkE, gkN],
                distM,
                gkBounds: robust.bounds,
              };
            }
          }

          this.state.feedback = {
            kind: 'ok',
            message: `${I18N_SV.step1.grundkartaLoaded}: ${fileName}`,
            step: 1,
          };
          void saveGrundkartaCache({
            grundkartaGpkgBytes: rawBytes,
            fileName,
            layerVisibility: Object.fromEntries(
              this.state.grundkartaLayers
                .filter((l) => !l.isCadUnderlay)
                .map((l) => [
                  l.sourceDxfLayer !== undefined
                    ? `${l.tableName}:${l.sourceDxfLayer}`
                    : l.tableName,
                  l.visible,
                ]),
            ),
            savedAt: new Date().toISOString(),
          });
          this.render();
        },
        onCadUnderlayAdded: (doc, fileName) => {
          this.addCadUnderlayDoc(doc, fileName);
        },
        onRemoveCadUnderlay: (fileName) => {
          this.removeCadUnderlay(fileName);
        },
        onFeedback: (feedback) => {
          this.state.feedback = feedback ? { ...feedback, step: 1 } : null;
          this.render();
        },
        onViewChanged: (centerE, centerN, scaleDenominator) => {
          this.state.viewCenter = { e: centerE, n: centerN };
          this.state.scaleDenominator = scaleDenominator;
          this.updateStatusScale(scaleDenominator);
        },
        onCrsChanged: (crs) => {
          this.applyCrsChange(crs);
          this.render();
        },
        onMetadataChanged: (patch) => {
          this.applyMetadataPatch(patch);
          this.markUnsavedFileChanges();
          this.scheduleDraftSave();
        },
        onProfileChanged: (profileId) => {
          this.state.sheetConfig = { ...this.state.sheetConfig, profileId };
          this.markUnsavedFileChanges();
          this.scheduleDraftSave();
          this.render();
        },
        onOpenPlanMetadataModal: () => {
          this.state.isPlanMetaModalOpen = true;
          this.state.isHelpModalOpen = false;
          this.state.isOmModalOpen = false;
          this.render();
        },
        onCursorMoved: (n, e) => {
          this.updateStatusCoords(n, e);
        },
        onGrundkartaLayersChanged: () => {
          this.gkSnapDirty = true;
          this.cadController.setGrundkartaFeatures(this.collectGrundkartaFeatures());
          if (this.state.cadUnderlays.length > 0) {
            void this.persistCadUnderlaysCache();
          }
        },
        onStartTaraChallenge: () => {
          this.openTaraIntro();
        },
        onOpenAbout: () => {
          this.state.isOmModalOpen = true;
          this.state.isHelpModalOpen = false;
          this.render();
        },
      };
      this.cleanupActiveStep = renderStep1Underlag(
        railEl,
        stageEl,
        panelEl,
        {
          planDoc: this.state.planDoc,
          planFileName: this.state.planFileName,
          grundkartaDoc: this.state.grundkartaDoc,
          grundkartaFileName: this.state.grundkartaFileName,
          cadUnderlays: this.state.cadUnderlays,
          grundkartaLayers: this.state.grundkartaLayers,
          collapsedGkGroups: this.state.collapsedGkGroups,
          viewCenter: this.state.viewCenter,
          viewOrigin: this.state.viewOrigin,
          scaleDenominator: this.state.scaleDenominator,
          crs: this.state.crs,
          catalog: BoverketCatalog.load(),
          profileId: this.state.sheetConfig.profileId,
          autoFitGrundkarta: this.pendingAutoFitGrundkarta,
          isDetailCollapsed: this.state.isUnderlagDetailCollapsed,
          collapsedPanelSections: this.state.collapsedPanelSections,
          planMetadata: this.state.planMetadata,
          feedback: this.feedbackForStep(1),
        },
        step1Callbacks,
      );
    } else if (this.state.activeStep === 2) {
      const planLayers = this.state.planDoc
        ? gpkgLayersToEngineLayers(this.state.planDoc.layers)
        : emptyPlanLayersMap();
      this.cleanupActiveStep = renderStep2Teckenforklaring(
        railEl,
        stageEl,
        panelEl,
        {
          planLegend: this.state.planLegend,
          planLayers,
          profileId: this.state.sheetConfig.profileId,
          hasPlan: this.state.planDoc !== null,
          extraLayerToggles: this.state.extraLayerToggles,
          feedback: this.feedbackForStep(2),
          uiState: this.state.legendBrowserUi,
        },
        {
          onExtraLayerTogglesChanged: (next) => {
            this.state.extraLayerToggles = { ...next };
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onAddLegendItem: (item) => {
            this.state.planLegend = [...this.state.planLegend, item];
            if (item.isPlanWide && item.targetLayer === 'administrativ_bestammelse') {
              const props = buildFeaturePropsFromLegendItem(item);
              this.cadController.recordMutation(`Lägg till ${item.beteckning || 'administrativ bestämmelse'}`, () => {
                this.cadController.graph.addAdminFeature(props, null);
                return true;
              });
              if (this.state.planDoc) {
                this.syncControllerToPlanDoc();
              }
            }
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
            this.render();
          },
          onUpdateLegendItem: (id, updated) => {
            this.updateLegendItemAndPropagate(id, updated);
          },
          onRemoveLegendItem: (id, opts) => {
            this.removeLegendItemAndCleanup(id, opts);
          },
          onAddStarterLegend: () => {
            const starters = createDefaultStarterLegend(BoverketCatalog.load());
            const existing = new Set(this.state.planLegend.map((i) => legendSignature(i)));
            const added = starters.filter((s) => !existing.has(legendSignature(s)));
            if (added.length > 0) {
              this.state.planLegend = [...this.state.planLegend, ...added];
              this.markUnsavedFileChanges();
              this.scheduleDraftSave();
            }
            this.render();
          },
          onGoToRita: () => {
            this.navigateToStep(3);
          },
          onCreateNewPlan: (templateId?: PlanTemplateId) => {
            this.requestCreateNewPlan(templateId);
          },
        },
      );
    } else if (this.state.activeStep === 3) {
      if (this.gkSnapDirty) {
        this.gkSnapDirty = false;
        this.cadController.setGrundkartaFeatures(this.collectGrundkartaFeatures());
      }
      const gkItems = this.buildCombinedCadRenderItems(true);
      this.cleanupActiveStep = renderStep2Rita(
        railEl,
        stageEl,
        panelEl,
        {
          controller: this.cadController,
          metadata: this.state.planMetadata,
          planFileName: this.state.planFileName,
          grundkartaLayers: gkItems,
          grundkartaLayerStates: this.state.grundkartaLayers,
          collapsedGkGroups: this.state.collapsedGkGroups,
          collapsedPanelSections: this.state.collapsedPanelSections,
          planLegend: this.state.planLegend,
          activeLegendItemId: this.state.activeLegendItemId,
          extraLayerToggles: this.state.extraLayerToggles,
          labelPositions: this.state.labelPositions,
          viewCenter: this.state.viewCenter,
          viewOrigin: this.state.viewOrigin,
          scaleDenominator: this.state.scaleDenominator,
          crs: this.state.crs,
          profileId: this.state.sheetConfig.profileId,
          highlightPoint:
            this.state.focusedIssue &&
            this.state.focusedIssue.x !== null &&
            this.state.focusedIssue.y !== null
              ? {
                  x: this.state.focusedIssue.x,
                  y: this.state.focusedIssue.y,
                  severity:
                    this.state.focusedIssue.severity === 'ERROR'
                      ? 'error'
                      : this.state.focusedIssue.severity === 'WARNING'
                        ? 'warning'
                        : 'info',
                }
              : null,
          hasFocusedIssue: this.state.focusedIssue !== null,
          feedback: this.feedbackForStep(3),
          isModalOpen: () =>
            this.state.isOmModalOpen ||
            this.state.isHelpModalOpen ||
            this.state.isPlanMetaModalOpen ||
            this.state.kommunDialog !== null ||
            this.unsavedConfirmState !== null ||
            this.relocatePlanDialog !== null ||
            this.taraModal !== null,
        },
        {
          onGraphMutated: () => {
            const curRev = this.cadController.getGraphRevision();
            const didMutate = curRev !== this.controllerSyncedRev;
            this.controllerSyncedRev = curRev;
            this.state.focusedIssue = null;
            const layers = this.syncControllerToPlanDoc();
            this.mergeDerivedLegendItems(layers);
            if (didMutate) {
              this.markUnsavedFileChanges();
            }
            this.scheduleDraftSave();
            this.evaluateTaraChallengeProgress();
            return layers;
          },
          onMetadataChanged: (patch) => {
            this.applyMetadataPatch(patch);
            this.syncControllerToPlanDoc();
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onNewPlan: () => {
            this.requestCreateNewPlan();
          },
          onSavePlan: async () => {
            await this.saveCurrentPlan();
          },
          onCrsChanged: (crs) => {
            this.applyCrsChange(crs);
            this.render();
          },
          onViewChanged: (centerE, centerN, scaleDenominator) => {
            this.state.viewCenter = { e: centerE, n: centerN };
            this.state.scaleDenominator = scaleDenominator;
            this.updateStatusScale(scaleDenominator);
          },
          onCursorMoved: (n, e) => {
            this.updateStatusCoords(n, e);
          },
          getLatestLayers: () =>
            this.state.planDoc
              ? gpkgLayersToEngineLayers(this.state.planDoc.layers)
              : emptyPlanLayersMap(),
          onGrundkartaLayersChanged: () => {
            this.gkSnapDirty = false;
            this.cadController.setGrundkartaFeatures(this.collectGrundkartaFeatures());
            if (this.state.cadUnderlays.length > 0) {
              void this.persistCadUnderlaysCache();
            }
          },
          onRemoveCadUnderlay: (fileName) => {
            this.removeCadUnderlay(fileName);
          },
          onAddCadUnderlay: () => this.promptAddCadUnderlay(),
          onSelectLegendItem: (id) => {
            this.state.activeLegendItemId = id;
          },
          onAddStarterLegend: () => {
            const starters = createDefaultStarterLegend(BoverketCatalog.load());
            const existing = new Set(this.state.planLegend.map((i) => legendSignature(i)));
            const added = starters.filter((s) => !existing.has(legendSignature(s)));
            if (added.length > 0) {
              this.state.planLegend = [...this.state.planLegend, ...added];
              this.markUnsavedFileChanges();
              this.scheduleDraftSave();
            }
            this.render();
          },
          onOpenTeckenforklaring: () => {
            this.navigateToStep(2);
          },
          onOpenUnderlag: () => {
            this.navigateToStep(1);
          },
          onLabelPositionsChanged: (next) => {
            this.state.labelPositions = { ...next };
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
        },
      );
    } else if (this.state.activeStep === 4) {
      const planLayers = this.state.planDoc
        ? gpkgLayersToEngineLayers(this.state.planDoc.layers)
        : emptyPlanLayersMap();
      const gkItems = buildGrundkartaItemsForSheet(
        this.state.grundkartaDoc,
        this.state.grundkartaLayers,
      );
      this.cleanupActiveStep = renderStep3Granska(
        railEl,
        stageEl,
        panelEl,
        {
          planLayers,
          grundkartaLayers: gkItems,
          grundkartaDoc: this.state.grundkartaDoc,
          planFileName: this.state.planFileName,
          planMetadata: this.state.planMetadata,
          crs: this.state.crs,
          profileId: this.state.sheetConfig.profileId,
          viewCenter: this.state.viewCenter,
          viewOrigin: this.state.viewOrigin,
          scaleDenominator: this.state.scaleDenominator,
          focusedIssue: this.state.focusedIssue,
          labelPositions: this.state.labelPositions,
          collapsedPanelSections: this.state.collapsedPanelSections,
          feedback: this.feedbackForStep(4),
        },
        {
          onFocusIssue: (issue) => {
            this.state.focusedIssue = issue;
            if (!isMetadataIssue(issue) && issue.x !== null && issue.y !== null) {
              this.state.viewCenter = { e: issue.x, n: issue.y };
              this.updateStatusCoords(issue.y, issue.x);
            }
          },
          onUpdateMetadata: (patch) => {
            this.applyMetadataPatch(patch);
            const hasPlanomradeFace = Array.from(this.cadController.graph.faces.values()).some(
              (f) => f.layer === 'planomrade',
            );
            if (hasPlanomradeFace) {
              this.syncControllerToPlanDoc();
            }
            if (this.state.focusedIssue && isMetadataIssue(this.state.focusedIssue)) {
              this.state.focusedIssue = null;
            }
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
            this.render();
          },
          onGoToTeckenforklaring: () => {
            this.navigateToStep(2);
          },
          onOpenInEditor: (issue) => {
            this.state.focusedIssue = issue;
            this.selectIssueObjectInController(issue);
            this.navigateToStep(3);
          },
          onGoToBlad: () => {
            this.navigateToStep(5);
          },
          onRevalidate: () => {
            this.render();
          },
          onFeedback: (feedback) => {
            this.state.feedback = feedback ? { ...feedback, step: 4 } : null;
          },
          onApplyRepairedProject: (project, result) => {
            this.cadController.recordMutation('Auto-laga topologi', () => {
              const rebuilt = PlanarGraph.buildFromPlanProject(project);
              this.cadController.graph.restoreSnapshot(rebuilt.snapshot());
              return true;
            });
            this.cadController.setSelection(null);
            this.state.focusedIssue = null;
            this.state.planDoc = syncEngineLayersToGpkgDoc(
              this.state.planDoc,
              project.layers,
              this.state.crs,
            );
            this.mergeDerivedLegendItems(project.layers);
            const totalChanges =
              result.snappedNodes +
              result.clippedOverlaps +
              result.filledGaps +
              result.removedSlivers;
            const summaryMsg =
              totalChanges > 0
                ? `${I18N_SV.step3.autoRepairSuccessPrefix}${result.snappedNodes} snappade noder, ${result.clippedOverlaps} klippta överlapp, ${result.filledGaps} fyllda luckor, ${result.removedSlivers} borttagna rester.`
                : I18N_SV.step3.autoRepairNoChanges;
            this.state.feedback = { kind: 'ok', message: summaryMsg, step: 4 };
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
            this.render();
          },
        },
      );
    } else if (this.state.activeStep === 5) {
      this.cleanupActiveStep = renderStep4Blad(
        railEl,
        stageEl,
        panelEl,
        {
          planDoc: this.state.planDoc,
          planFileName: this.state.planFileName,
          grundkartaDoc: this.state.grundkartaDoc,
          grundkartaLayers: this.state.grundkartaLayers,
          sheetConfig: this.state.sheetConfig,
          displayOptions: this.state.sheetDisplayOptions,
          extraLayerToggles: this.state.extraLayerToggles,
          collapsedPanelSections: this.state.collapsedPanelSections,
          labelPositions: this.state.labelPositions,
          feedback: this.feedbackForStep(5),
          activeTab: this.state.step4Tab,
          illustrationStyleId: this.state.illustrationStyleId,
          illustrationStudio: this.state.illustrationStudio,
          volumeStyleId: this.state.volumeStyleId,
          volumeCameraPreset: this.state.volumeCameraPreset,
          solstudieDates: this.state.solstudieDates,
          solstudieHours: this.state.solstudieHours,
          solstudieOverrides: this.state.solstudieOverrides,
          solstudieMode: this.state.solstudieMode,
          solstudieSunHoursDate: this.state.solstudieSunHoursDate,
          sectionLines: this.state.sectionLines,
          activeSectionId: this.state.activeSectionId,
          physicalModelConfig: this.state.physicalModelConfig,
        },
        {
          onPhysicalModelConfigChanged: (cfg) => {
            this.state.physicalModelConfig = cfg;
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onSectionLinesChanged: (lines, activeId) => {
            this.state.sectionLines = lines;
            this.state.activeSectionId = activeId;
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onSheetConfigChanged: (next) => {
            this.state.sheetConfig = next;
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onMetadataChanged: (patch) => {
            this.applyMetadataPatch(patch);
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onDisplayOptionsChanged: (patch) => {
            this.state.sheetDisplayOptions = {
              ...this.state.sheetDisplayOptions,
              ...patch,
            };
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onFeedback: (feedback) => {
            this.state.feedback = feedback ? { ...feedback, step: 5 } : null;
            this.render();
          },
          onTabChanged: (tab) => {
            this.state.step4Tab = tab;
          },
          onIllustrationStyleChanged: (sid) => {
            this.state.illustrationStyleId = sid;
            this.state.illustrationStudio = {
              ...this.state.illustrationStudio,
              studioStyleId: sid,
            };
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onIllustrationStudioChanged: (nextStudio) => {
            this.state.illustrationStudio = nextStudio;
            this.state.illustrationStyleId = nextStudio.studioStyleId;
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onVolumeStyleChanged: (sid) => {
            this.state.volumeStyleId = sid;
          },
          onVolumeCameraChanged: (preset) => {
            this.state.volumeCameraPreset = preset;
          },
          onSolstudieDatesChanged: (dates) => {
            this.state.solstudieDates = [...dates];
          },
          onSolstudieHoursChanged: (hours) => {
            this.state.solstudieHours = [...hours];
          },
          onSolstudieOverridesChanged: (overrides) => {
            this.state.solstudieOverrides = {
              defaultExistingHeightM: overrides.defaultExistingHeightM,
              buildingHeightById: { ...overrides.buildingHeightById },
              demolishedBuildingIds: [...overrides.demolishedBuildingIds],
            };
            void saveSolstudieOverrides(this.state.solstudieOverrides).catch(() => {});
          },
          onSolstudieModeChanged: (mode) => {
            this.state.solstudieMode = mode;
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
          onSolstudieSunHoursDateChanged: (dateIso) => {
            this.state.solstudieSunHoursDate = dateIso;
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
        },
      );
    } else if (this.state.activeStep === 6) {
      this.cleanupActiveStep = renderStep5Leverera(
        railEl,
        stageEl,
        panelEl,
        {
          planDoc: this.state.planDoc,
          planFileName: this.state.planFileName,
          crs: this.state.crs,
          grundkartaDoc: this.state.grundkartaDoc,
          grundkartaFileName: this.state.grundkartaFileName,
          grundkartaLayers: this.state.grundkartaLayers,
          sheetConfig: this.state.sheetConfig,
          displayOptions: this.state.sheetDisplayOptions,
          illustrationStyleId: this.legacyIllustrationStyleId(),
          illustrationStudio: this.state.illustrationStudio,
          volumeStyleId: this.state.volumeStyleId,
          solstudieDates: this.state.solstudieDates,
          solstudieHours: this.state.solstudieHours,
          solstudieOverrides: this.state.solstudieOverrides,
          labelPositions: this.state.labelPositions,
          sectionLines: this.state.sectionLines,
          activeSectionId: this.state.activeSectionId,
          planbeskrivningState: this.state.planbeskrivningState,
          feedback: this.feedbackForStep(6),
        },
        {
          onGoToGranska: () => {
            this.navigateToStep(4);
          },
          onFeedback: (feedback) => {
            this.state.feedback = feedback ? { ...feedback, step: 6 } : null;
            this.render();
          },
          onPlanSaved: (fileName, savedBytes) => {
            this.state.planFileName = fileName;
            this.state.hasUnsavedFileChanges = false;
            this.state.fileSavedAt = Date.now();
            this.updateStatusSaveState();
            void savePlanDraft(this.buildDraftRecord(savedBytes, fileName)).then((ok) => {
              if (ok) {
                this.state.draftSavedAt = Date.now();
                this.updateStatusSaveState();
              }
            });
          },
          onPlanbeskrivningChanged: (next) => {
            this.state.planbeskrivningState = next;
            this.markUnsavedFileChanges();
            this.scheduleDraftSave();
          },
        },
      );
    } else {
      this.renderPlaceholderStep(railEl, stageEl, panelEl, this.state.activeStep);
    }

    workspace.append(railEl, stageEl, panelEl);

    // Populate contextual right header capsule after step mounts (zero duplicate data-testids)
    headerActions.replaceChildren();
    if (this.state.activeStep === 1) {
      const openPlanTrigger = document.createElement('button');
      openPlanTrigger.type = 'button';
      openPlanTrigger.className = 'pv-btn pv-btn-sm pv-btn-ghost';
      openPlanTrigger.append(makeIcon(FolderOpen), document.createTextNode('Öppna plan'));
      openPlanTrigger.addEventListener('click', () => {
        workspace.querySelector<HTMLButtonElement>('[data-testid="open-gpkg-btn"]')?.click();
      });

      const openGkTrigger = document.createElement('button');
      openGkTrigger.type = 'button';
      openGkTrigger.className = 'pv-btn pv-btn-sm pv-btn-ghost';
      openGkTrigger.append(makeIcon(Download), document.createTextNode('Grundkarta'));
      openGkTrigger.addEventListener('click', () => {
        workspace.querySelector<HTMLButtonElement>('[data-testid="open-grundkarta-btn"]')?.click();
      });
      headerActions.append(openPlanTrigger, openGkTrigger);
    } else if (this.state.activeStep === 2 || this.state.activeStep === 3) {
      const quickSaveBtn = document.createElement('button');
      quickSaveBtn.type = 'button';
      quickSaveBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost';
      quickSaveBtn.disabled = !this.state.planDoc;
      quickSaveBtn.append(makeIcon(Save), document.createTextNode('Spara .gpkg'));
      quickSaveBtn.addEventListener('click', () => {
        void this.saveCurrentPlan();
      });
      headerActions.append(quickSaveBtn);
    } else if (this.state.activeStep === 4) {
      const recheckBtn = document.createElement('button');
      recheckBtn.type = 'button';
      recheckBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost';
      recheckBtn.append(makeIcon(RefreshCw), document.createTextNode('Granska igen'));
      recheckBtn.addEventListener('click', () => {
        this.render();
      });

      const goBladBtn = document.createElement('button');
      goBladBtn.type = 'button';
      goBladBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
      goBladBtn.append(document.createTextNode('Gå till Blad'), makeIcon(ArrowRight));
      goBladBtn.addEventListener('click', () => {
        this.navigateToStep(5);
      });
      headerActions.append(recheckBtn, goBladBtn);
    } else if (this.state.activeStep === 5) {
      const exportTrigger = document.createElement('button');
      exportTrigger.type = 'button';
      exportTrigger.className = 'pv-btn pv-btn-sm pv-btn-ghost';
      exportTrigger.disabled = !this.state.planDoc;
      exportTrigger.append(makeIcon(Download), document.createTextNode('Exportera PDF'));
      exportTrigger.addEventListener('click', () => {
        const selectorByTab: Record<Step4TabId, string> = {
          plankarta: '[data-testid="export-sheet-pdf-btn"]',
          illustrationsplan: '[data-testid="export-illustration-pdf-btn"]',
          volymstudie: '[data-testid="export-volume-pdf-btn"]',
          solstudie: '[data-testid="export-solstudie-pdf-btn"]',
          sektioner: '[data-testid="export-sektion-pdf-btn"]',
          fysisk_modell: '[data-testid="pm-export-assembly-pdf-btn"]',
        };
        const btn =
          workspace.querySelector<HTMLButtonElement>(selectorByTab[this.state.step4Tab]) ??
          workspace.querySelector<HTMLButtonElement>('[data-testid="export-sheet-pdf-btn"]');
        btn?.click();
      });
      headerActions.append(exportTrigger);
    } else if (this.state.activeStep === 6) {
      const badgeEl = stageEl.querySelector<HTMLElement>('[data-testid="step5-readiness-badge"]');
      const isOk = badgeEl ? badgeEl.classList.contains('pv-pill-ok') : false;
      const readinessPill = document.createElement('span');
      readinessPill.className = isOk
        ? 'pv-header-readiness-pill is-ok'
        : 'pv-header-readiness-pill is-warn';
      readinessPill.setAttribute('data-testid', 'header-readiness-pill');
      readinessPill.append(
        makeIcon(isOk ? CheckCircle2 : TriangleAlert),
        document.createTextNode(
          badgeEl
            ? isOk
              ? 'NGP_READY · 0 fel'
              : (badgeEl.textContent?.trim() || 'Kräver åtgärd')
            : 'Inget projekt',
        ),
      );
      headerActions.append(readinessPill);
    }

    if (panelEl.childElementCount > 0) {
      headerActions.append(panelToggleBtn);
    }
    headerActions.append(headerHelpBtn);

    // Floating bottom status pills
    const statusBar = document.createElement('footer');
    statusBar.className = 'pv-statusbar';

    const statusLeft = document.createElement('div');
    statusLeft.className = 'pv-capsule pv-status-left';
    statusLeft.style.minWidth = '0';
    statusLeft.style.overflow = 'hidden';

    const coordN = document.createElement('span');
    coordN.className = 'pv-status-item';
    coordN.setAttribute('data-testid', 'status-coord-n');
    coordN.textContent = this.state.cursorCoord
      ? `${I18N_SV.status.northPrefix}${formatera(this.state.cursorCoord.n, 1)}`
      : `${I18N_SV.status.northPrefix}—`;
    this.coordNEl = coordN;

    const coordE = document.createElement('span');
    coordE.className = 'pv-status-item';
    coordE.setAttribute('data-testid', 'status-coord-e');
    coordE.textContent = this.state.cursorCoord
      ? `${I18N_SV.status.eastPrefix}${formatera(this.state.cursorCoord.e, 1)}`
      : `${I18N_SV.status.eastPrefix}—`;
    this.coordEEl = coordE;

    const scaleEl = document.createElement('span');
    scaleEl.className = 'pv-status-item';
    scaleEl.setAttribute('data-testid', 'status-scale');
    scaleEl.textContent = `${I18N_SV.status.scalePrefix}${Math.round(this.state.scaleDenominator)}`;
    this.scaleEl = scaleEl;

    const crsEl = document.createElement('span');
    crsEl.className = 'pv-status-item';
    crsEl.setAttribute('data-testid', 'status-crs');
    crsEl.textContent = this.state.crs;

    statusLeft.append(coordN, coordE, scaleEl, crsEl);

    const statusRight = document.createElement('div');
    statusRight.className = 'pv-capsule pv-status-right';
    statusRight.style.minWidth = '0';

    const autosaveWrap = document.createElement('div');
    autosaveWrap.className = 'pv-autosave-wrap';

    const autosaveBtn = document.createElement('button');
    autosaveBtn.type = 'button';
    autosaveBtn.className = 'pv-btn pv-btn-sm pv-autosave-btn';
    autosaveBtn.setAttribute('data-testid', 'autosave-btn');
    autosaveBtn.setAttribute('aria-haspopup', 'true');
    autosaveBtn.setAttribute('aria-expanded', String(this.state.isAutosavePopoverOpen));
    this.autosaveBtnEl = autosaveBtn;
    this.syncAutosaveButtonLabel();

    const autosavePopover = document.createElement('div');
    autosavePopover.className = 'pv-autosave-popover';
    autosavePopover.setAttribute('role', 'region');
    autosavePopover.setAttribute('aria-label', 'Inställningar för autosparning');
    autosavePopover.setAttribute('data-testid', 'autosave-popover');
    autosavePopover.hidden = !this.state.isAutosavePopoverOpen;
    this.autosavePopoverEl = autosavePopover;

    const popTitle = document.createElement('div');
    popTitle.className = 'pv-autosave-pop-title';
    popTitle.textContent = 'Autosparning & säkerhetskopia';

    const toggleRow = document.createElement('label');
    toggleRow.className = 'pv-autosave-toggle';
    const toggleCb = document.createElement('input');
    toggleCb.type = 'checkbox';
    toggleCb.checked = this.state.autosaveEnabled;
    toggleCb.setAttribute('data-testid', 'autosave-toggle-checkbox');
    const toggleText = document.createElement('span');
    toggleText.textContent = 'Aktivera automatisk sparning i webbläsaren';
    toggleRow.append(toggleCb, toggleText);

    const statusInfo = document.createElement('div');
    statusInfo.className = 'pv-autosave-pop-info';
    const updatePopInfo = (): void => {
      if (!this.state.autosaveEnabled) {
        statusInfo.textContent =
          'Autosparning är avstängd. Spara manuellt med «Spara .gpkg» eller Ctrl/⌘+S.';
      } else if (this.autosaveFileHandle) {
        statusInfo.textContent =
          `Aktiv: ändringar sparas automatiskt i webbläsaren och till länkad fil (${this.autosaveFileHandle.name || this.state.planFileName || 'detaljplan.gpkg'}).`;
      } else {
        statusInfo.textContent =
          'Aktiv: utkast sparas automatiskt vid varje ändring i webbläsarens lokala lagring (IndexedDB).';
      }
    };
    updatePopInfo();

    toggleCb.addEventListener('change', () => {
      this.state.autosaveEnabled = toggleCb.checked;
      saveAutosavePref(this.state.autosaveEnabled);
      this.syncAutosaveButtonLabel();
      updatePopInfo();
      if (this.state.autosaveEnabled && this.state.planDoc) {
        this.scheduleDraftSave();
      }
    });

    const popActions = document.createElement('div');
    popActions.className = 'pv-autosave-pop-actions';

    const saveNowBtn = document.createElement('button');
    saveNowBtn.type = 'button';
    saveNowBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    saveNowBtn.setAttribute('data-testid', 'autosave-save-file-btn');
    saveNowBtn.textContent = 'Spara .gpkg nu (Ctrl+S)';
    saveNowBtn.disabled = !this.state.planDoc;
    saveNowBtn.addEventListener('click', () => {
      this.state.isAutosavePopoverOpen = false;
      autosavePopover.hidden = true;
      autosaveBtn.setAttribute('aria-expanded', 'false');
      void this.saveCurrentPlan();
    });
    popActions.appendChild(saveNowBtn);

    if (supportsDirectFileAutosave()) {
      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'pv-btn pv-btn-sm';
      linkBtn.setAttribute('data-testid', 'autosave-link-file-btn');
      linkBtn.textContent = this.autosaveFileHandle
        ? 'Byt länkad .gpkg-fil…'
        : 'Länka .gpkg-fil för direktsparning…';
      linkBtn.disabled = !this.state.planDoc;
      linkBtn.addEventListener('click', () => {
        this.state.isAutosavePopoverOpen = false;
        autosavePopover.hidden = true;
        autosaveBtn.setAttribute('aria-expanded', 'false');
        void this.saveCurrentPlan({ pickNewFile: true });
      });
      popActions.appendChild(linkBtn);
    }

    autosavePopover.append(popTitle, toggleRow, statusInfo, popActions);
    autosaveBtn.addEventListener('click', () => {
      this.state.isAutosavePopoverOpen = !this.state.isAutosavePopoverOpen;
      autosavePopover.hidden = !this.state.isAutosavePopoverOpen;
      autosaveBtn.setAttribute('aria-expanded', String(this.state.isAutosavePopoverOpen));
      updatePopInfo();
    });
    autosaveWrap.append(autosaveBtn, autosavePopover);

    const saveStateWrap = document.createElement('span');
    saveStateWrap.className = 'pv-status-save-state';
    saveStateWrap.setAttribute('data-testid', 'status-save-state');
    saveStateWrap.style.display = 'inline-flex';
    saveStateWrap.style.flexDirection = 'column';
    saveStateWrap.style.alignItems = 'flex-end';
    saveStateWrap.style.justifyContent = 'center';
    saveStateWrap.style.gap = '1px';
    saveStateWrap.style.minWidth = '0';
    saveStateWrap.style.overflow = 'hidden';

    const savedEl = document.createElement('span');
    savedEl.className = 'pv-status-item';
    savedEl.setAttribute('data-testid', 'status-saved');
    savedEl.style.fontSize = '10.5px';
    savedEl.style.lineHeight = '1.15';
    savedEl.textContent = this.formatDraftStatusText();
    this.savedEl = savedEl;

    const fileStateEl = document.createElement('span');
    fileStateEl.className = 'pv-status-item';
    fileStateEl.setAttribute('data-testid', 'status-file-state');
    fileStateEl.style.fontSize = '10px';
    fileStateEl.style.lineHeight = '1.15';
    fileStateEl.style.color = 'var(--text-secondary)';
    fileStateEl.textContent = this.formatFileStatusText();
    this.fileStateEl = fileStateEl;

    saveStateWrap.append(savedEl, fileStateEl);

    if (!isStartView) {
      const omBtn = document.createElement('button');
      omBtn.type = 'button';
      omBtn.className = 'pv-btn pv-btn-sm';
      omBtn.setAttribute('data-testid', 'om-planverktyget-btn');
      omBtn.textContent = I18N_SV.status.aboutButton;
      omBtn.addEventListener('click', () => {
        this.state.isOmModalOpen = true;
        this.state.isHelpModalOpen = false;
        this.render();
      });
      statusRight.append(autosaveWrap, saveStateWrap, omBtn);
    } else {
      statusRight.append(autosaveWrap, saveStateWrap);
    }
    statusBar.append(statusLeft, statusRight);

    if (this.taraSession) {
      const hud = createTaraHudBar({
        showTip: this.taraSession.showTip,
        onToggleTip: (nextShow) => {
          if (this.taraSession) {
            this.taraSession.showTip = nextShow;
          }
        },
        onJumpToStep: (targetStep) => {
          this.navigateToStep(targetStep);
        },
        onRestart: () => {
          this.startTaraChallenge();
        },
        onExit: () => {
          this.exitTaraChallenge(false);
        },
      });
      this.taraHudHandle = hud;
      this.evaluateTaraChallengeProgress();
      if (draftBanner) {
        shell.append(header, hud.el, draftBanner, workspace, statusBar);
      } else {
        shell.append(header, hud.el, workspace, statusBar);
      }
    } else if (draftBanner) {
      shell.append(header, draftBanner, workspace, statusBar);
    } else {
      shell.append(header, workspace, statusBar);
    }
    if (this.state.isOmModalOpen) {
      shell.appendChild(this.renderAboutModal());
    }
    if (this.state.isPlanMetaModalOpen) {
      shell.appendChild(this.renderPlanMetadataModal());
    }
    if (this.state.kommunDialog) {
      shell.appendChild(
        this.renderKommunDialog(
          this.state.kommunDialog.mode,
          this.state.kommunDialog.templateId,
        ),
      );
    }
    if (this.state.isHelpModalOpen) {
      shell.appendChild(
        renderHelpModal(
          this.state.activeStep,
          () => {
            this.state.isHelpModalOpen = false;
            this.render();
          },
          () => {
            this.state.isHelpModalOpen = false;
            this.state.isOmModalOpen = true;
            this.render();
          },
          () => {
            this.openTaraIntro();
          },
        ),
      );
    }
    if (this.taraModal === 'intro') {
      const hasExistingWork =
        this.taraSession !== null ||
        this.state.planDoc !== null ||
        this.state.grundkartaDoc !== null ||
        this.state.cadUnderlays.length > 0;
      shell.appendChild(
        renderTaraIntroModal({
          hasExistingWork,
          existingEntries: loadTaraLeaderboard(),
          onStart: () => {
            this.startTaraChallenge();
          },
          onCancel: () => {
            this.taraModal = null;
            this.render();
          },
        }),
      );
    } else if (this.taraModal === 'finish' && this.taraSession?.finished) {
      const fin = this.taraSession.finished;
      shell.appendChild(
        renderTaraFinishModal({
          playerTimeMs: fin.playerTimeMs,
          taraTimeMs: fin.taraTimeMs,
          beatPreviousTara: fin.beatPreviousTara,
          latestRunId: fin.latestRunId,
          entries: fin.entries,
          onRenameRun: (runId, newName) => {
            const updated = renameTaraLeaderboardEntry(runId, newName);
            if (this.taraSession?.finished) {
              this.taraSession.finished.entries = updated;
            }
            return updated;
          },
          onPlayAgain: () => {
            this.startTaraChallenge();
          },
          onExplorePlan: () => {
            this.exitTaraChallenge(true);
          },
          onExitAndRestore: () => {
            this.exitTaraChallenge(false);
          },
        }),
      );
    }

    if (this.unsavedConfirmState) {
      shell.appendChild(this.renderUnsavedConfirmModal(this.unsavedConfirmState));
    }
    if (this.relocatePlanDialog) {
      shell.appendChild(this.renderRelocatePlanModal(this.relocatePlanDialog));
    }

    this.root.replaceChildren(shell);
  }

  private renderRelocatePlanModal(dialog: {
    readonly planCenter: readonly [number, number];
    readonly gkCenter: readonly [number, number];
    readonly distM: number;
    readonly gkBounds: readonly [number, number, number, number];
  }): HTMLElement {
    const backdrop = document.createElement('div');
    backdrop.className = 'pv-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'pv-relocate-plan-title');
    backdrop.setAttribute('data-testid', 'relocate-plan-dialog');

    const closeKeep = (): void => {
      this.relocatePlanDialog = null;
      this.render();
    };

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        closeKeep();
      }
    });

    const modal = document.createElement('div');
    modal.className = 'pv-modal';

    const header = document.createElement('div');
    header.className = 'pv-modal-header';

    const title = document.createElement('h2');
    title.id = 'pv-relocate-plan-title';
    title.className = 'pv-modal-title';
    title.textContent = 'Grundkartan ligger långt från planen';

    const closeIconBtn = document.createElement('button');
    closeIconBtn.type = 'button';
    closeIconBtn.className = 'pv-btn pv-btn-sm';
    closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
    closeIconBtn.appendChild(makeIcon(X));
    closeIconBtn.addEventListener('click', closeKeep);
    header.append(title, closeIconBtn);

    const body = document.createElement('div');
    body.className = 'pv-modal-body';

    const distKmText = `${formatera(dialog.distM / 1000, 1)} km`;
    const msg = document.createElement('p');
    msg.className = 'pv-modal-intro';
    msg.textContent = `Den inlästa grundkartan ligger ${distKmText} från planens nuvarande geometri. Vill du flytta planen till grundkartans läge?`;

    const hint = document.createElement('p');
    hint.className = 'pv-muted';
    hint.textContent =
      'Om du flyttar planen behålls alla ritade ytor, linjer, punkter och bestämmelser med oförändrad form, men placeras centrerat över grundkartan.';

    body.append(msg, hint);

    const footer = document.createElement('div');
    footer.className = 'pv-modal-footer';

    const keepBtn = document.createElement('button');
    keepBtn.type = 'button';
    keepBtn.className = 'pv-btn';
    keepBtn.setAttribute('data-testid', 'relocate-plan-keep-btn');
    keepBtn.textContent = 'Behåll nuvarande läge';
    keepBtn.addEventListener('click', closeKeep);

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'pv-btn pv-btn-primary';
    confirmBtn.setAttribute('data-testid', 'relocate-plan-confirm-btn');
    confirmBtn.textContent = 'Flytta planen till grundkartan';
    confirmBtn.addEventListener('click', () => {
      this.relocatePlanDialog = null;
      const dx = dialog.gkCenter[0] - dialog.planCenter[0];
      const dy = dialog.gkCenter[1] - dialog.planCenter[1];
      this.relocatePlanToGrundkarta(dx, dy, dialog.gkCenter);
    });

    footer.append(keepBtn, confirmBtn);
    modal.append(header, body, footer);
    backdrop.appendChild(modal);
    queueMicrotask(() => confirmBtn.focus());
    return backdrop;
  }

  private renderUnsavedConfirmModal(pending: {
    readonly actionLabel: string;
    readonly resolve: (result: 'save' | 'discard' | 'cancel') => void;
  }): HTMLElement {
    const settle = (choice: 'save' | 'discard' | 'cancel'): void => {
      if (this.unsavedConfirmState === pending) {
        this.unsavedConfirmState = null;
        this.render();
      }
      pending.resolve(choice);
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'pv-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'pv-unsaved-confirm-title');
    backdrop.setAttribute('data-testid', 'unsaved-confirm-dialog');

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        settle('cancel');
      }
    });

    const modal = document.createElement('div');
    modal.className = 'pv-modal';

    const header = document.createElement('div');
    header.className = 'pv-modal-header';

    const title = document.createElement('h2');
    title.id = 'pv-unsaved-confirm-title';
    title.className = 'pv-modal-title';
    title.textContent = 'Osparade ändringar i fil';

    const closeIconBtn = document.createElement('button');
    closeIconBtn.type = 'button';
    closeIconBtn.className = 'pv-btn pv-btn-sm';
    closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
    closeIconBtn.appendChild(makeIcon(X));
    closeIconBtn.addEventListener('click', () => settle('cancel'));
    header.append(title, closeIconBtn);

    const body = document.createElement('div');
    body.className = 'pv-modal-body';

    const msg = document.createElement('p');
    msg.className = 'pv-modal-intro';
    msg.textContent = `Planen har ändringar som inte har sparats till en .gpkg-fil ännu. Vill du spara innan du fortsätter med att ${pending.actionLabel}?`;

    const hint = document.createElement('p');
    hint.className = 'pv-muted';
    hint.textContent =
      'Webbläsarutkast sparas tillfälligt i din webbläsare, men sparas inte permanent på datorn förrän du sparar en .gpkg-fil.';

    body.append(msg, hint);

    const footer = document.createElement('div');
    footer.className = 'pv-modal-footer';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pv-btn';
    cancelBtn.setAttribute('data-testid', 'unsaved-cancel-btn');
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.addEventListener('click', () => settle('cancel'));

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'pv-btn';
    discardBtn.setAttribute('data-testid', 'unsaved-discard-btn');
    discardBtn.textContent = 'Fortsätt utan att spara';
    discardBtn.addEventListener('click', () => settle('discard'));

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'pv-btn pv-btn-primary';
    saveBtn.setAttribute('data-testid', 'unsaved-save-btn');
    saveBtn.textContent = 'Spara först';
    saveBtn.addEventListener('click', () => settle('save'));

    footer.append(cancelBtn, discardBtn, saveBtn);
    modal.append(header, body, footer);
    backdrop.appendChild(modal);
    queueMicrotask(() => saveBtn.focus());
    return backdrop;
  }

  private renderDraftRecoveryBanner(draft: PlanDraftRecord): HTMLElement {
    const banner = document.createElement('div');
    banner.className = 'pv-draft-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', I18N_SV.draftRecovery.titlePrefix);
    banner.setAttribute('data-testid', 'draft-recovery-banner');

    const dt = new Date(draft.savedAt);
    const timeLabel = Number.isFinite(dt.getTime()) ? formatTimeHHMM(dt) : '';
    const nameLabel = draft.fileName || 'ny_detaljplan.gpkg';
    const text = document.createElement('span');
    text.textContent = `${I18N_SV.draftRecovery.titlePrefix}: ${nameLabel}${timeLabel ? ` (sparat ${timeLabel})` : ''}. Vill du återställa arbetet?`;

    const actions = document.createElement('div');
    actions.className = 'pv-draft-banner-actions';

    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    restoreBtn.setAttribute('data-testid', 'restore-draft-btn');
    restoreBtn.textContent = I18N_SV.draftRecovery.restoreBtn;
    restoreBtn.addEventListener('click', () => {
      void this.restorePendingDraft();
    });

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'pv-btn pv-btn-sm';
    discardBtn.setAttribute('data-testid', 'discard-draft-btn');
    discardBtn.textContent = I18N_SV.draftRecovery.discardBtn;
    discardBtn.addEventListener('click', () => {
      void this.discardPendingDraft();
    });

    actions.append(restoreBtn, discardBtn);
    banner.append(text, actions);
    return banner;
  }
}
