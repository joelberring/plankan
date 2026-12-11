import type {
  Coord2D,
  IllustrationStudioDocument,
  PhysicalModelConfig,
  PlanMetadata,
  PlanProject,
  SectionLineDef,
  SheetDisplayOptions,
  SheetLayoutConfig,
  StudioAreaMaterial,
  StudioDetailKind,
  StudioHatchPattern,
  StudioItemCategory,
  StudioLineKind,
  StudioTextStyle,
  StudioTreeKind,
} from '../../../engine';
import type { ExtraLayerToggles, SolstudieOverridesRecord } from '../../../io/draftStore';
import type { GpkgDocument } from '../../../io/gpkg';
import type { GrundkartaLayerRenderItem, LabelPositionOverrides } from '../../../render/mapView';
import type { CameraPresetId, VolumeSceneController } from '../../../three/volumeScene';
import type { GrundkartaLayerState } from '../../panels/layerPanel';

export type Step4TabId =
  | 'plankarta'
  | 'illustrationsplan'
  | 'volymstudie'
  | 'solstudie'
  | 'sektioner'
  | 'fysisk_modell';

export type SolstudieMode = 'matrix' | 'sunhours';

export interface Step4State {
  readonly planDoc: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly grundkartaDoc: GpkgDocument | null;
  readonly grundkartaLayers: readonly GrundkartaLayerState[];
  readonly sheetConfig: SheetLayoutConfig;
  readonly displayOptions: SheetDisplayOptions;
  readonly extraLayerToggles?: ExtraLayerToggles;
  readonly collapsedPanelSections?: Set<string>;
  readonly labelPositions?: LabelPositionOverrides;
  readonly feedback: { kind: 'ok' | 'err'; message: string } | null;
  readonly activeTab?: Step4TabId;
  readonly illustrationStyleId?: string;
  readonly illustrationStudio?: IllustrationStudioDocument;
  readonly volumeStyleId?: string;
  readonly volumeCameraPreset?: CameraPresetId;
  readonly solstudieDates?: readonly string[];
  readonly solstudieHours?: readonly (number | string)[];
  readonly solstudieOverrides?: SolstudieOverridesRecord;
  readonly solstudieMode?: SolstudieMode;
  readonly solstudieSunHoursDate?: string;
  readonly sectionLines?: readonly SectionLineDef[];
  readonly activeSectionId?: string | null;
  readonly physicalModelConfig?: PhysicalModelConfig;
}

export interface Step4Callbacks {
  onSheetConfigChanged: (next: SheetLayoutConfig) => void;
  onMetadataChanged: (patch: Partial<PlanMetadata>) => void;
  onDisplayOptionsChanged: (patch: Partial<SheetDisplayOptions>) => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onTabChanged?: (tab: Step4TabId) => void;
  onIllustrationStyleChanged?: (styleId: string) => void;
  onIllustrationStudioChanged?: (studio: IllustrationStudioDocument) => void;
  onVolumeStyleChanged?: (styleId: string) => void;
  onVolumeCameraChanged?: (preset: CameraPresetId) => void;
  onSolstudieDatesChanged?: (dates: string[]) => void;
  onSolstudieHoursChanged?: (hours: Array<number | string>) => void;
  onSolstudieOverridesChanged?: (overrides: SolstudieOverridesRecord) => void;
  onSolstudieModeChanged?: (mode: SolstudieMode) => void;
  onSolstudieSunHoursDateChanged?: (dateIso: string) => void;
  onSectionLinesChanged?: (lines: SectionLineDef[], activeId: string | null) => void;
  onPhysicalModelConfigChanged?: (cfg: PhysicalModelConfig) => void;
  onNavigateStep?: (step: 1 | 2 | 3) => void;
}

export type IllStudioTool =
  | 'select'
  | 'tree'
  | 'alley'
  | 'shrub'
  | 'hedge'
  | 'area'
  | 'line'
  | 'text'
  | 'detail'
  | 'delete';

export interface StudioToolDefaults {
  treeKind: StudioTreeKind;
  treeRadiusM: number;
  alleySpacingM: number;
  areaMaterial: StudioAreaMaterial;
  areaHatch: StudioHatchPattern;
  areaOpacity: number;
  lineKind: StudioLineKind;
  lineWidthM: number;
  textStyle: StudioTextStyle;
  textSizePt: number;
  textRotationDeg: number;
  textDefault: string;
  detailKind: StudioDetailKind;
}

export interface BladSessionState {
  activeTab: Step4TabId;
  currentSolMode: SolstudieMode;
  currentSunHoursDate: string;
  currentConfig: SheetLayoutConfig;
  currentDisplay: SheetDisplayOptions;
  currentStudio: IllustrationStudioDocument;
  currentIllStyle: string;
  readonly illUndoStack: IllustrationStudioDocument[];
  readonly illRedoStack: IllustrationStudioDocument[];
  activeIllTool: IllStudioTool;
  selectedIllItem: { kind: StudioItemCategory; id: string } | null;
  readonly studioToolDefaults: StudioToolDefaults;
  currentVolStyle: string;
  currentCamPreset: CameraPresetId;
  currentSolDates: string[];
  currentSolHours: Array<number | string>;
  currentSolOverrides: SolstudieOverridesRecord;
  currentSectionLines: SectionLineDef[];
  currentActiveSectionId: string | null;
  currentPhysicalModelConfig: PhysicalModelConfig;
}

export interface BladTabContext {
  readonly railEl: HTMLElement;
  readonly stageEl: HTMLElement;
  readonly panelEl: HTMLElement;
  readonly state: Step4State;
  readonly callbacks: Step4Callbacks;
  readonly session: BladSessionState;
  readonly project: PlanProject;
  readonly metadata: PlanMetadata | null;
  readonly gkItems: readonly GrundkartaLayerRenderItem[];
  readonly baseName: string;
  readonly stageNodes: HTMLElement[];
  readonly guidanceBanner: HTMLElement | null;
  readonly signal: AbortSignal;
  readonly isDisposed: () => boolean;
  readonly bindCardClearance: (card: HTMLElement, onPanelToggled?: () => void) => void;
  readonly scheduleRaf: (cb: () => void) => void;
  readonly setResizeHandler: (handler: () => void) => void;
  readonly setVolumeController: (ctl: VolumeSceneController) => void;
  readonly resolveSectionLinesForProject: (project: PlanProject) => SectionLineDef[];
}

export type { Coord2D };
