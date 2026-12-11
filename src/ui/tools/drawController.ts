/**
 * Browserless CAD state machine & grouped Undo/Redo history for Step 2 (Rita plan).
 *
 * Interaction model, grouped history, and keyboard bindings adapted from Floden
 * (`github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a`, GPL-3.0):
 * `webb/src/karta/ritverktyg.ts`, `linjeverktyg.ts`, `historik.ts`, and `tangenter.ts`.
 *
 * ZERO DOM dependencies — can be instantiated and tested directly in Node/Vitest.
 */

import {
  applyProvisionToCell,
  buildCircleFromCenterEdge,
  buildPlanBoundaryFromUseAreas,
  buildSnapIndex,
  buildThreeClickRectangle,
  buildThreePointArc,
  chamferEdges,
  commitMagicFill,
  computeMidBetweenTwoPoints,
  computeOtrackSnap,
  computePolarOrOrthoSnap,
  computeSmartGuideSnap,
  DEFAULT_MAGIC_FILL_GAP_TOL_M,
  deleteSelectionWithCleanup,
  dist2D,
  ensureClosedRing,
  extractPolylinesFromCadFeatures,
  filletEdges,
  fillOverArea,
  findBestSnap,
  findNearestCadFeature,
  followEdgePath,
  formatera,
  GEOM_TOL_M,
  getOverlappingFacesAtPoint,
  getOverlappingFacesForFace,
  inspectCellProvisions,
  measurePath,
  mergeAdjacentFaces,
  offsetEdgeChains,
  OSNAP_TOGGLE_MODES,
  parallelOffsetPolyline,
  parseCadNumericInput,
  parseDecimal,
  PlanarGraph,
  pointInFace2D,
  pointToSegmentDist,
  previewMagicFill,
  previewTransformedCoords,
  signedRingArea,
  splitAreaWithLine,
  splitEdgeAtPoint,
  stitchPolylinesForOffset,
  transformGraphTarget,
  trimOrExtendEdge,
  type ArcBuildSuccess,
  type BoundaryRole,
  type CadPickHit,
  type CellInspectionResult,
  type Coord2D,
  type EgenskapsBoundaryFilter,
  type EngineFeature,
  type FaceLayerName,
  type FeatureProperties,
  type GraphFace,
  type GraphSelectionTarget,
  type MagicFillCommitResult,
  type MagicFillPreviewResult,
  type MeasureResult,
  type OffsetSideOrDirection,
  type OtrackHit,
  type OtrackPoint,
  type PlanBoundaryFromUsesResult,
  type PlanarGraphSnapshot,
  type PointLayerName,
  type PolarOrthoResult,
  type PolarStepDeg,
  type SmartGuideSnap,
  type SnapHit,
  type SnapIndex,
  type SnapMode,
  type TransformSpec,
  type TransformTarget,
} from '../../engine';

export type CadTool =
  | 'select'
  | 'pipette'
  | 'planomradesgrans'
  | 'anvandningsgrans'
  | 'egenskapsgrans'
  | 'sekundar_egenskapsgrans'
  | 'administrativ_grans'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'illustration_linje'
  | 'illustration_text'
  | 'arc_3pt'
  | 'pick_cad'
  | 'magic_fill'
  | 'split_area'
  | 'fill_over'
  | 'merge_areas'
  | 'rect_3click'
  | 'move_vertex'
  | 'add_vertex'
  | 'remove_vertex'
  | 'parallel_offset'
  | 'trim_extend'
  | 'fillet'
  | 'chamfer'
  | 'split_edge'
  | 'transform'
  | 'move_label'
  | 'measure'
  | 'delete';

export type TransformSubMode = 'move' | 'copy' | 'rotate' | 'mirror';
export type ArcSubMode = 'arc' | 'circle';
export type LegendAreaMode = 'stamp' | 'polygon' | 'rect';
export type LegendLineMode = 'edge' | 'draw';
export type OffsetDirectionMode = 'outward' | 'inward' | 'click';

export interface CommitSelectionOffsetOptions {
  readonly distanceM?: number;
  readonly direction?: OffsetDirectionMode;
  readonly sidePt?: Coord2D;
  readonly role?: BoundaryRole;
}

export interface SelectGripTarget {
  readonly kind: 'node' | 'edge_vertex' | 'point';
  readonly id: string;
  readonly vertexIndex?: number;
  readonly coord: Coord2D;
}

export interface ActiveLegendMeta {
  readonly id: string;
  readonly title: string;
  readonly formulering: string;
  readonly targetLayer: 'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'egenskapspunkt';
  readonly anvandningsform: string | null;
}

export const CAD_TOOL_LABELS_SV: Readonly<Record<CadTool, string>> = {
  select: 'Markera',
  pipette: 'Pipett',
  planomradesgrans: 'Plangräns',
  anvandningsgrans: 'Användningsgräns',
  egenskapsgrans: 'Egenskapsgräns',
  sekundar_egenskapsgrans: 'Sekundär egenskapsgräns',
  administrativ_grans: 'Administrativ gräns',
  egenskapslinje: 'Egenskapslinje',
  egenskapspunkt: 'Egenskapspunkt',
  illustration_linje: 'Illustrationslinje',
  illustration_text: 'Illustrationstext',
  arc_3pt: '3-punktsbåge / Cirkel',
  pick_cad: 'Hämta från CAD',
  magic_fill: 'Fyll yta',
  split_area: 'Dela yta',
  fill_over: 'Fyll över',
  merge_areas: 'Slå ihop ytor',
  rect_3click: 'Rektangel (3 klick)',
  move_vertex: 'Flytta hörn',
  add_vertex: 'Lägg till punkt',
  remove_vertex: 'Ta bort punkt',
  parallel_offset: 'Parallellförskjutning',
  trim_extend: 'Trimma / Förläng',
  fillet: 'Avrunda / Hörnkoppla',
  chamfer: 'Avfasa',
  split_edge: 'Dela linje',
  transform: 'Flytta / Kopiera / Rotera / Spegla',
  move_label: 'Flytta text',
  measure: 'Mät',
  delete: 'Ta bort',
};

export const CAD_TOOL_HINTS_SV: Readonly<Record<CadTool, string>> = {
  select:
    'Markera: Klick/box (V→H blå hel inuti, H→V grön streckad korsande), Shift+klick, Backspace/Del raderar. Panorera med Space+dra / mittenknapp / högerdra.',
  pipette: 'Klicka på en yta, linje eller punkt för att hämta dess bestämmelse.',
  planomradesgrans: 'Plangräns: Klicka hörn runt planområdet — klicka på startpunkten eller tryck Enter för att sluta och skapa planområdet.',
  anvandningsgrans: 'Användningsgräns: Klicka hörn, slutför med Enter eller klicka startpunkten. Välj sedan en användning i teckenförklaringen och klicka i ytorna.',
  egenskapsgrans: 'Egenskapsgräns: Klicka hörn för att avgränsa prickmark/höjd/egenskap — slutför med Enter eller klicka startpunkten.',
  sekundar_egenskapsgrans: 'Sekundär egenskapsgräns (+): Klicka hörn och slutför med Enter eller dubbelklick.',
  administrativ_grans: 'Administrativ gräns (— ·· —): Klicka brytpunkter och slutför med Enter eller dubbelklick.',
  egenskapslinje: 'Egenskapslinje: Klicka brytpunkter och avsluta med Enter eller dubbelklick (kan staplas på samma linje).',
  egenskapspunkt: 'Egenskapspunkt: Klicka på kartan för att placera en punktbestämmelse (t.ex. markhöjd).',
  illustration_linje: 'Illustrationslinje (icke-juridisk): Klicka brytpunkter och avsluta med Enter eller dubbelklick. Exkluderas från NGP.',
  illustration_text: 'Illustrationstext (icke-juridisk): Klicka på kartan för att skriva och placera text. Exkluderas från NGP.',
  arc_3pt: '3-punktsbåge / Cirkel: Klicka startpunkt, mittpunkt på bågen och slutpunkt (eller centrum + radie för cirkel).',
  pick_cad: 'Hämta från CAD: Peka på en linje eller yta i grundkartan / CAD-underlaget och klicka för att hämta den till plankartan.',
  magic_fill: 'Fyll yta: Klicka inuti en sluten yta mellan gränslinjer — välj sedan bestämmelse till höger.',
  split_area: 'Dela yta: Rita en delningslinje tvärs över en yta och tryck Enter för att dela den i två.',
  fill_over: 'Fyll över: Rita en sluten yta (klicka startpunkten eller Enter) — överlapp klipps bort automatiskt.',
  merge_areas: 'Slå ihop ytor: Klicka på två angränsande ytor i samma lager för att förena dem.',
  rect_3click: 'Rektangel (3 klick): Klicka hörn 1, hörn 2 (baslinje) och sedan bredd (punkt 3).',
  move_vertex: 'Flytta hörn: Klicka och dra ett hörn eller en punkt — angränsande ytor följer med utan glipa.',
  add_vertex: 'Lägg till punkt: Klicka på en linje för att infoga en ny brytpunkt.',
  remove_vertex: 'Ta bort punkt: Klicka på en befintlig brytpunkt för att ta bort den.',
  parallel_offset: 'Parallellförskjutning: Klicka på en linje och sedan på den sida dit kopian ska förskjutas.',
  trim_extend: 'Trimma / Förläng: Klicka nära den linjeände du vill trimma eller förlänga till närmaste mållinje.',
  fillet: 'Avrunda / Hörnkoppla: Klicka två mötande kanter (R=0 m hörnkopplar skarpt, R>0 m skapar båge).',
  chamfer: 'Avfasa: Klicka två mötande kanter för att fasa av hörnet med valt avstånd D (m).',
  split_edge: 'Dela linje: Klicka på en kantlinje där den ska delas i två separata segment.',
  transform: 'Transformera: Klicka ett objekt, välj Flytta/Kopiera/Rotera/Spegla ovan och följ anvisningen.',
  move_label:
    'Flytta text: Dra en beteckning på kartan för att flytta den manuellt. Dubbelklicka på en flyttad text för att återställa.',
  measure: 'Mät (M): Klicka 2+ punkter för sträcka, total längd, bäring och sluten area (ändrar inte planen).',
  delete: 'Ta bort: Klicka på en yta, linje eller punkt som ska tas bort (Ångra med Ctrl+Z).',
};

const ROLE_BY_FACE_LAYER: Readonly<Record<FaceLayerName, BoundaryRole>> = {
  planomrade: 'planomradesgrans',
  anvandningsomrade: 'anvandningsgrans',
  egenskapsomrade: 'egenskapsgrans',
  illustration_yta: 'illustration',
};

const SYMBOL_TYP_LABELS_SV: Readonly<Record<string, string>> = {
  prickmark: 'Prickmark',
  korsmark: 'Korsmark',
  ringmark: 'Ringmark',
  undermark: 'Under mark',
  under_mark: 'Under mark',
  byggnadsverk_under_mark: 'Under mark',
  utfartsforbud: 'Utfartsförbud',
  stangsel: 'Stängsel',
  fasadliv: 'Fasadliv',
  hojd_rh2000: 'Markhöjd',
  lutning: 'Lutning',
};

export function formatSymbolTypLabelSv(symbolTyp: string): string {
  const trimmed = symbolTyp.trim();
  if (!trimmed) return '';
  return SYMBOL_TYP_LABELS_SV[trimmed.toLowerCase()] ?? trimmed;
}

export interface PointerModifiers {
  readonly pointerType?: 'mouse' | 'touch' | 'pen';
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
}

export interface KeyEventLike {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
}

export type CadSelection =
  | { readonly kind: 'face'; readonly id: string }
  | { readonly kind: 'edge'; readonly id: string }
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'point'; readonly id: string }
  | { readonly kind: 'admin'; readonly id: string }
  | { readonly kind: 'illustration_linje'; readonly id: string };

export interface HoveredDeleteTarget {
  readonly sel: CadSelection;
  readonly label: string;
  readonly rings?: readonly (readonly Coord2D[])[];
  readonly lines?: readonly (readonly Coord2D[])[];
  readonly points?: readonly Coord2D[];
}

export interface SelectionSummary {
  readonly count: number;
  readonly faces: number;
  readonly edges: number;
  readonly points: number;
  readonly lines: number;
  readonly admins: number;
  readonly text: string;
}

export interface IllustrationTextConfig {
  readonly text: string;
  readonly fontSizePt: number;
  readonly rotationDeg: number;
}

export interface VerticalBoundsRange {
  readonly min: number | null;
  readonly max: number | null;
}

export interface PickedProvisionResult {
  readonly targetLayer: 'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'egenskapspunkt';
  readonly sourceKind: 'face' | 'edge' | 'point';
  readonly sourceId: string;
  readonly katalog_uuid: string;
  readonly bestammelsekod: string;
  readonly beteckning: string;
  readonly formulering: string;
  readonly anvandningsform: string | null;
  readonly kategori: string | null;
  readonly symbol_typ: string | null;
  readonly farg_namn: string | null;
  readonly parameter_json: string | null;
  readonly varde_numeriskt: number | null;
  readonly sekundar_anvandning: string | null;
  readonly sekundar_katalog_uuid: string | null;
  readonly sekundar_grans: boolean;
  readonly vertikal_avgransning_min: number | null;
  readonly vertikal_avgransning_max: number | null;
  readonly properties: FeatureProperties;
}

export interface LegendMatchCriteria {
  readonly targetLayer:
    | 'anvandningsomrade'
    | 'egenskapsomrade'
    | 'egenskapslinje'
    | 'egenskapspunkt'
    | 'administrativ_bestammelse';
  readonly katalogUuid?: string | null;
  readonly beteckning?: string | null;
  readonly formulering?: string | null;
  readonly symbolTyp?: string | null;
  readonly title?: string | null;
}

export interface StackedVerticalFaceInfo {
  readonly id: string;
  readonly beteckning: string;
  readonly minZ: number | null;
  readonly maxZ: number | null;
  readonly hasVerticalBounds: boolean;
}

export interface HistoryEntry {
  readonly label: string;
  readonly before: PlanarGraphSnapshot;
  readonly after: PlanarGraphSnapshot;
  readonly group?: string;
}

const HISTORY_LIMIT = 200;

export interface LiveCursorHudInfo {
  readonly at: Coord2D;
  readonly lengthM: number | null;
  readonly angleDeg: number | null;
  readonly snapLabel: string | null;
  readonly extraLabel: string | null;
}

export interface DrawDraftState {
  readonly tool: CadTool;
  readonly targetFillLayer: FaceLayerName;
  readonly rectTargetLayer: FaceLayerName;
  readonly draftPoints: readonly Coord2D[];
  readonly cursorPoint: Coord2D | null;
  readonly snapHit: SnapHit | null;
  readonly smartGuide: SmartGuideSnap | null;
  readonly otrackPoints: readonly OtrackPoint[];
  readonly otrackHit: OtrackHit | null;
  readonly polarOrtho: PolarOrthoResult | null;
  readonly m2pState: {
    readonly active: boolean;
    readonly firstPoint: Coord2D | null;
    readonly previewMid: Coord2D | null;
  };
  readonly measureResult: MeasureResult | null;
  readonly arcPreview: ArcBuildSuccess | null;
  readonly filletFirstEdgeId: string | null;
  readonly chamferFirstEdgeId: string | null;
  readonly mergeFirstFaceId: string | null;
  readonly transformTarget: TransformTarget | null;
  readonly transformPreview: {
    readonly rings: Coord2D[][];
    readonly lines: Coord2D[][];
    readonly points: Coord2D[];
  } | null;
  readonly transformMirrorLine: readonly [Coord2D, Coord2D] | null;
  readonly liveHud: LiveCursorHudInfo | null;
  readonly magicFillPreview: MagicFillPreviewResult | null;
  readonly stampInspection: CellInspectionResult | null;
  readonly cadPickPreview: CadPickHit | null;
  readonly hoveredEdgeForLineAttach: readonly Coord2D[] | null;
  readonly hoveredDeleteTarget: HoveredDeleteTarget | null;
  readonly selectedIds: readonly string[];
  readonly selectedItems: readonly CadSelection[];
  readonly activeLegendMeta: ActiveLegendMeta | null;
  readonly legendAreaMode: LegendAreaMode;
  readonly legendLineMode: LegendLineMode;
  readonly rectPreview: readonly Coord2D[] | null;
  readonly offsetPreview: readonly Coord2D[] | null;
  readonly offsetPreviews: readonly (readonly Coord2D[])[];
  readonly selectionOffsetActive: boolean;
  readonly selectionOffsetDirection: OffsetDirectionMode;
  readonly selectionOffsetDistanceM: number;
  readonly selectionOffsetTargetRole: BoundaryRole;
  readonly hoveredSelectGrip: SelectGripTarget | null;
  readonly activeVertexDrag: {
    readonly kind: 'node' | 'edge_vertex' | 'point';
    readonly id: string;
    readonly vertexIndex?: number;
  } | null;
  readonly statusMessage: { readonly kind: 'info' | 'err'; readonly text: string } | null;
}

export class DrawController {
  public readonly graph: PlanarGraph;
  private grundkartaFeatures: readonly EngineFeature[];
  private snapIndex: SnapIndex | null = null;
  private snapDirty = true;

  private tool: CadTool = 'select';
  private snapEnabled = true;
  private enabledSnapModes = new Set<SnapMode>(OSNAP_TOGGLE_MODES);
  private orthoEnabled = false;
  private polarEnabled = true;
  private polarStepDeg: PolarStepDeg = 45;
  private otrackEnabled = true;
  private followEdge = false;
  private angleUnit: 'deg' | 'gon' = 'deg';
  private gridStepM = 1.0;
  private magicFillGapTolM = DEFAULT_MAGIC_FILL_GAP_TOL_M;
  private parallelDistanceM = 4.5;
  private filletRadiusM = 0.0;
  private chamferDistanceM = 2.0;
  private arcMode: ArcSubMode = 'arc';
  private arcTargetRole: BoundaryRole = 'anvandningsgrans';
  private transformMode: TransformSubMode = 'move';
  private transformAngleDeg = 90.0;
  private transformMirrorKeepCopy = false;

  private targetFillLayer: FaceLayerName = 'anvandningsomrade';
  private rectTargetLayer: FaceLayerName = 'anvandningsomrade';
  private targetPointLayer: PointLayerName = 'egenskapspunkt';

  private defaultFillProps: FeatureProperties = {};
  private defaultLineProps: FeatureProperties = {};
  private defaultPointProps: FeatureProperties = {};
  private defaultAdminLineProps: FeatureProperties = {};
  private illustrationTextConfig: IllustrationTextConfig = {
    text: 'Illustrationstext',
    fontSizePt: 11,
    rotationDeg: 0,
  };
  private fillOverClipsSameLayer = true;
  private activeLegendMeta: ActiveLegendMeta | null = null;
  private legendAreaMode: LegendAreaMode = 'stamp';
  private legendLineMode: LegendLineMode = 'edge';
  private combineUseMode = false;
  private egenskapsBoundaryFilter: EgenskapsBoundaryFilter = 'all';
  private pickCadTargetRole: BoundaryRole = 'planomradesgrans';
  private lastPickedCadLayer: string | null = null;
  private lastStampInspection: CellInspectionResult | null = null;
  private lastCadPickPreview: CadPickHit | null = null;
  private hoveredEdgeForLineAttach: Coord2D[] | null = null;
  private hoveredSelectSummary: string | null = null;
  private hoveredPipetteSummary: string | null = null;
  private hoveredDeleteTarget: HoveredDeleteTarget | null = null;
  private activeVerticalBounds: VerticalBoundsRange = { min: null, max: null };
  private lastSelectClickPt: Coord2D | null = null;
  private lastPickedProvision: PickedProvisionResult | null = null;
  private onProvisionPickedCallback: ((picked: PickedProvisionResult) => void) | null = null;

  private draftPoints: Coord2D[] = [];
  private cursorPoint: Coord2D | null = null;
  private lastSnapHit: SnapHit | null = null;
  private lastSmartGuide: SmartGuideSnap | null = null;
  private otrackPoints: OtrackPoint[] = [];
  private lastOtrackHit: OtrackHit | null = null;
  private lastPolarOrtho: PolarOrthoResult | null = null;
  private m2pActive = false;
  private m2pFirstPoint: Coord2D | null = null;
  private lastMeasureResult: MeasureResult | null = null;
  private measureLocked = false;
  private lastArcPreview: ArcBuildSuccess | null = null;
  private filletFirstEdge: { readonly id: string; readonly pick: Coord2D } | null = null;
  private chamferFirstEdge: { readonly id: string; readonly pick: Coord2D } | null = null;
  private mergeFirstFaceId: string | null = null;
  private transformTarget: TransformTarget | null = null;
  private transformPreview: {
    readonly rings: Coord2D[][];
    readonly lines: Coord2D[][];
    readonly points: Coord2D[];
  } | null = null;
  private transformMirrorLine: readonly [Coord2D, Coord2D] | null = null;
  private altCopyDrag: {
    readonly target: TransformTarget;
    readonly origin: Coord2D;
    current: Coord2D;
  } | null = null;
  private lastLiveHud: LiveCursorHudInfo | null = null;
  private lastMagicPreview: MagicFillPreviewResult | null = null;
  private lastRectPreview: Coord2D[] | null = null;
  private lastOffsetPreview: Coord2D[] | null = null;
  private lastOffsetPreviews: Coord2D[][] = [];
  private lastAngleRad = 0;

  private offsetSourceEdgeId: string | null = null;
  private selectionOffsetActive = false;
  private selectionOffsetDirection: OffsetDirectionMode = 'outward';
  private selectionOffsetTargetRole: BoundaryRole = 'egenskapsgrans';
  private rawCursorPoint: Coord2D | null = null;
  private splitAreaFaceId: string | null = null;
  private activeDrag: {
    readonly kind: 'node' | 'edge_vertex' | 'point';
    readonly id: string;
    readonly vertexIndex?: number;
    readonly beforeSnap: PlanarGraphSnapshot;
  } | null = null;
  private pendingSelectGripDrag: {
    readonly target: SelectGripTarget;
    readonly downRawPt: Coord2D;
    readonly meterPerPx: number;
  } | null = null;
  private hoveredSelectGrip: SelectGripTarget | null = null;

  private selectedItems: CadSelection[] = [];
  private statusMessage: { readonly kind: 'info' | 'err'; readonly text: string } | null = null;

  private get selection(): CadSelection | null {
    return this.selectedItems[this.selectedItems.length - 1] ?? null;
  }

  private set selection(sel: CadSelection | null) {
    this.selectedItems = sel ? [sel] : [];
  }

  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private graphRevision = 0;
  private readonly listeners = new Set<() => void>();

  constructor(
    graph: PlanarGraph = new PlanarGraph(),
    grundkartaFeatures: readonly EngineFeature[] = [],
  ) {
    this.graph = graph;
    this.grundkartaFeatures = grundkartaFeatures;
  }

  public getGraphRevision(): number {
    return this.graphRevision;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  public invalidateSnapIndex(): void {
    this.snapDirty = true;
    this.graphRevision += 1;
  }

  public setGrundkartaFeatures(features: readonly EngineFeature[]): void {
    this.grundkartaFeatures = features;
    this.snapDirty = true;
  }

  private ensureSnapIndex(): SnapIndex {
    if (!this.snapIndex || this.snapDirty) {
      this.snapIndex = buildSnapIndex(this.graph, this.grundkartaFeatures);
      this.snapDirty = false;
    }
    return this.snapIndex;
  }

  // ---------------------------------------------------------------------------
  // Configuration setters / getters
  // ---------------------------------------------------------------------------

  public setSelection(selection: CadSelection | null): void {
    this.selectedItems = selection ? [selection] : [];
    this.lastSelectClickPt = null;
    this.syncSelectionOffsetAfterSelectionChange();
    this.emit();
  }

  public setStatusMessage(kind: 'info' | 'err', text: string): void {
    this.statusMessage = { kind, text };
    this.emit();
  }

  public setOnProvisionPicked(cb: ((picked: PickedProvisionResult) => void) | null): void {
    this.onProvisionPickedCallback = cb;
  }

  public getLastPickedProvision(): PickedProvisionResult | null {
    return this.lastPickedProvision;
  }

  public getActiveVerticalBounds(): VerticalBoundsRange {
    return { ...this.activeVerticalBounds };
  }

  public setActiveVerticalBounds(min: number | null, max: number | null): boolean {
    if (min !== null && max !== null && min >= max) {
      return false;
    }
    this.activeVerticalBounds = { min, max };
    if (min === null && max === null) {
      if (
        'vertikal_avgransning_min' in this.defaultFillProps ||
        'vertikal_avgransning_max' in this.defaultFillProps
      ) {
        this.defaultFillProps = {
          ...this.defaultFillProps,
          vertikal_avgransning_min: null,
          vertikal_avgransning_max: null,
        };
      }
    }
    if (this.tool === 'magic_fill' && this.cursorPoint) {
      this.refreshMagicFillPreviewAt(this.cursorPoint);
    }
    this.emit();
    return true;
  }

  private applyVerticalBoundsToProps(
    props: FeatureProperties,
    layer: FaceLayerName,
  ): FeatureProperties {
    if (layer !== 'anvandningsomrade' && layer !== 'egenskapsomrade') {
      return props;
    }
    if (this.activeVerticalBounds.min === null && this.activeVerticalBounds.max === null) {
      return props;
    }
    return {
      ...props,
      vertikal_avgransning_min: this.activeVerticalBounds.min,
      vertikal_avgransning_max: this.activeVerticalBounds.max,
    };
  }

  public selectFeaturesForLegendItem(spec: LegendMatchCriteria): {
    readonly matched: readonly CadSelection[];
    readonly bbox: readonly [number, number, number, number] | null;
  } {
    const cleanStr = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
    const targetKat = cleanStr(spec.katalogUuid);
    const targetBet = cleanStr(spec.beteckning);
    const targetForm = cleanStr(spec.formulering);
    const targetSym = cleanStr(spec.symbolTyp).toLowerCase();

    const matchesProps = (props: FeatureProperties, isAnv: boolean): boolean => {
      const kat = cleanStr(props['katalog_uuid']);
      const bet = isAnv
        ? cleanStr(props['primar_beteckning']) || cleanStr(props['kombinerad_beteckning'])
        : cleanStr(props['beteckning']);
      const komb = isAnv ? cleanStr(props['kombinerad_beteckning']) : '';
      const form = cleanStr(props['formulering']);
      const sym = cleanStr(props['symbol_typ']).toLowerCase();

      if (isAnv) {
        const secBet = cleanStr(props['sekundar_anvandning']);
        const secKat = cleanStr(props['sekundar_katalog_uuid']);
        const matchesSec =
          Boolean(secBet) &&
          Boolean(targetBet) &&
          secBet === targetBet &&
          (!secKat || !targetKat || secKat === targetKat);
        if (matchesSec) return true;
      }

      if (targetKat && kat === targetKat) {
        if (targetBet && targetForm) {
          return (bet === targetBet || komb === targetBet) && (!form || form === targetForm);
        }
        if (targetForm) return !form || form === targetForm;
        if (targetBet) return bet === targetBet || komb === targetBet;
        return true;
      }

      if (targetBet && targetForm) {
        return (bet === targetBet || komb === targetBet) && form === targetForm;
      }
      if (targetSym && sym === targetSym) {
        if (targetForm && form && form !== targetForm) return false;
        if (targetBet && bet && bet !== targetBet) return false;
        return true;
      }
      if (targetBet && (bet === targetBet || komb === targetBet)) {
        return !targetForm || !form || form === targetForm;
      }
      if (targetForm && form === targetForm) {
        return true;
      }
      return false;
    };

    const matched: CadSelection[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const expandCoord = (x: number, y: number): void => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    const expandRing = (ring: readonly Coord2D[]): void => {
      for (const [x, y] of ring) expandCoord(x, y);
    };

    if (spec.targetLayer === 'anvandningsomrade' || spec.targetLayer === 'egenskapsomrade') {
      for (const face of this.graph.faces.values()) {
        if (face.layer !== spec.targetLayer) continue;
        if (!matchesProps(face.properties, spec.targetLayer === 'anvandningsomrade')) continue;
        matched.push({ kind: 'face', id: face.id });
        expandRing(face.outer);
        for (const h of face.holes) expandRing(h);
      }
    } else if (spec.targetLayer === 'egenskapslinje') {
      for (const edge of this.graph.edges.values()) {
        if (!edge.roles.includes('egenskapslinje')) continue;
        const provs = this.graph.getEdgeLineProvisions(edge.id);
        if (!provs.some((pr) => matchesProps(pr, false))) continue;
        matched.push({ kind: 'edge', id: edge.id });
        expandRing(this.graph.getEdgePolyline(edge.id));
      }
    } else if (spec.targetLayer === 'egenskapspunkt') {
      for (const pt of this.graph.points.values()) {
        if (pt.layer !== 'egenskapspunkt') continue;
        if (!matchesProps(pt.properties, false)) continue;
        matched.push({ kind: 'point', id: pt.id });
        expandCoord(pt.x, pt.y);
      }
    } else if (spec.targetLayer === 'administrativ_bestammelse') {
      for (const af of this.graph.adminFeatures.values()) {
        if (!matchesProps(af.properties, false)) continue;
        matched.push({ kind: 'admin', id: af.id });
        if (af.geometry?.type === 'MultiPolygon') {
          for (const poly of af.geometry.coordinates) {
            for (const ring of poly) {
              for (const [x, y] of ring) expandCoord(x, y);
            }
          }
        }
      }
    }

    const bbox: readonly [number, number, number, number] | null =
      Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY)
        ? [minX, minY, maxX, maxY]
        : null;
    return { matched, bbox };
  }

  public setSelectedItems(items: readonly CadSelection[]): void {
    const deduped: CadSelection[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const key = `${item.kind}:${item.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(item);
      }
    }
    this.selectedItems = deduped;
    this.syncSelectionOffsetAfterSelectionChange();
    this.emit();
  }

  public toggleSelectionItem(item: CadSelection): void {
    const key = `${item.kind}:${item.id}`;
    const exists = this.selectedItems.some((s) => `${s.kind}:${s.id}` === key);
    if (exists) {
      this.selectedItems = this.selectedItems.filter((s) => `${s.kind}:${s.id}` !== key);
    } else {
      this.selectedItems = [...this.selectedItems, item];
    }
    this.syncSelectionOffsetAfterSelectionChange();
    this.emit();
  }

  public getSelectedItems(): readonly CadSelection[] {
    return this.selectedItems;
  }

  public getSelectedIds(): readonly string[] {
    return this.selectedItems.map((s) => s.id);
  }

  public getSelectionSummary(): SelectionSummary {
    let faces = 0;
    let edges = 0;
    let points = 0;
    let lines = 0;
    let admins = 0;
    for (const item of this.selectedItems) {
      if (item.kind === 'face') {
        if (this.graph.faces.has(item.id)) faces += 1;
      } else if (item.kind === 'edge') {
        if (this.graph.edges.has(item.id)) edges += 1;
      } else if (item.kind === 'point') {
        if (this.graph.points.has(item.id)) points += 1;
      } else if (item.kind === 'illustration_linje') {
        if (this.graph.getIllustrationLines().some((l) => l.id === item.id)) lines += 1;
      } else if (item.kind === 'admin') {
        if (this.graph.adminFeatures.has(item.id)) admins += 1;
      }
    }
    const count = faces + edges + points + lines + admins;
    const parts: string[] = [];
    if (faces > 0) parts.push(`${faces} ${faces === 1 ? 'yta' : 'ytor'}`);
    const totalLines = edges + lines;
    if (totalLines > 0) parts.push(`${totalLines} ${totalLines === 1 ? 'linje' : 'linjer'}`);
    if (points > 0) parts.push(`${points} ${points === 1 ? 'punkt' : 'punkter'}`);
    if (admins > 0) parts.push(`${admins} admin`);
    return {
      count,
      faces,
      edges,
      points,
      lines,
      admins,
      text: parts.join(', '),
    };
  }

  public selectAll(): number {
    const all: CadSelection[] = [];
    for (const f of this.graph.faces.values()) {
      all.push({ kind: 'face', id: f.id });
    }
    for (const e of this.graph.edges.values()) {
      all.push({ kind: 'edge', id: e.id });
    }
    for (const pt of this.graph.points.values()) {
      all.push({ kind: 'point', id: pt.id });
    }
    for (const il of this.graph.getIllustrationLines()) {
      all.push({ kind: 'illustration_linje', id: il.id });
    }
    for (const af of this.graph.adminFeatures.values()) {
      if (af.geometry) {
        all.push({ kind: 'admin', id: af.id });
      }
    }
    this.selectedItems = all;
    if (all.length > 0) {
      const sum = this.getSelectionSummary();
      this.statusMessage = {
        kind: 'info',
        text: `Markerade alla objekt (${sum.text || `${all.length} st`}).`,
      };
    }
    this.emit();
    return all.length;
  }

  public getTool(): CadTool {
    return this.tool;
  }

  public setTool(tool: CadTool, opts?: { readonly keepLegend?: boolean }): void {
    const keepLegend = Boolean(opts?.keepLegend);
    const clearedLegend = !keepLegend && Boolean(this.activeLegendMeta);
    if (clearedLegend) {
      this.activeLegendMeta = null;
      this.defaultFillProps = {};
      this.defaultLineProps = {};
      this.defaultPointProps = {};
      this.combineUseMode = false;
      this.lastStampInspection = null;
      this.hoveredEdgeForLineAttach = null;
    }
    if (this.tool === tool) {
      if (tool === 'fill_over' && !keepLegend) {
        this.fillOverClipsSameLayer = true;
      }
      if (this.selectionOffsetActive) {
        this.cancelSelectionOffset();
      }
      if (clearedLegend) {
        this.lastLiveHud = null;
        this.lastMagicPreview = null;
        this.statusMessage = null;
      }
      this.emit();
      return;
    }
    const prevSel = this.selection;
    this.cancel();
    this.tool = tool;
    if (tool === 'fill_over' && !keepLegend) {
      this.fillOverClipsSameLayer = true;
    }
    if (tool === 'pick_cad') {
      const hasPlan = Array.from(this.graph.faces.values()).some((f) => f.layer === 'planomrade');
      if (!hasPlan) {
        this.pickCadTargetRole = 'planomradesgrans';
      } else if (this.pickCadTargetRole === 'planomradesgrans') {
        this.pickCadTargetRole = 'egenskapsgrans';
      }
    }
    this.statusMessage = null;
    if (
      tool === 'transform' &&
      prevSel &&
      (prevSel.kind === 'face' || prevSel.kind === 'edge' || prevSel.kind === 'point')
    ) {
      this.transformTarget = prevSel;
      this.selection = prevSel;
    }
    this.emit();
  }

  public getActiveLegendMeta(): ActiveLegendMeta | null {
    return this.activeLegendMeta;
  }

  public getLegendAreaMode(): LegendAreaMode {
    return this.legendAreaMode;
  }

  public getLegendLineMode(): LegendLineMode {
    return this.legendLineMode;
  }

  public getCombineUseMode(): boolean {
    return this.combineUseMode;
  }

  public setCombineUseMode(enabled: boolean): void {
    this.combineUseMode = enabled;
    if (this.tool === 'magic_fill' && this.cursorPoint) {
      this.refreshMagicFillPreviewAt(this.cursorPoint);
    }
    this.emit();
  }

  public getEgenskapsBoundaryFilter(): EgenskapsBoundaryFilter {
    return this.egenskapsBoundaryFilter;
  }

  public setEgenskapsBoundaryFilter(filter: EgenskapsBoundaryFilter): void {
    if (this.egenskapsBoundaryFilter === filter) return;
    this.egenskapsBoundaryFilter = filter;
    if (this.tool === 'magic_fill') {
      this.refreshHoverPreviewAfterGraphChange();
    }
    this.emit();
  }

  public hasEnclosedCellsForLayer(layer: FaceLayerName): boolean {
    if (layer === 'planomrade') {
      return this.graph.edges.size >= 3;
    }
    for (const face of this.graph.faces.values()) {
      if (face.layer === 'planomrade' || face.layer === 'anvandningsomrade' || face.layer === 'egenskapsomrade') {
        return true;
      }
    }
    return this.graph.edges.size >= 3;
  }

  public activateLegendPlacement(
    meta: ActiveLegendMeta,
    props: FeatureProperties,
    preferredAreaMode?: LegendAreaMode,
  ): void {
    this.activeLegendMeta = meta;
    this.cancel();
    this.statusMessage = null;

    if (meta.targetLayer === 'anvandningsomrade' || meta.targetLayer === 'egenskapsomrade') {
      if (meta.targetLayer !== 'anvandningsomrade') {
        this.combineUseMode = false;
      }
      this.targetFillLayer = meta.targetLayer;
      this.rectTargetLayer = meta.targetLayer;
      this.defaultFillProps = { ...props };
      this.fillOverClipsSameLayer = meta.targetLayer === 'anvandningsomrade';
      const hasCells = this.hasEnclosedCellsForLayer(meta.targetLayer);
      const mode: LegendAreaMode = preferredAreaMode ?? (hasCells ? 'stamp' : 'polygon');
      this.legendAreaMode = mode;
      this.tool = mode === 'stamp' ? 'magic_fill' : mode === 'rect' ? 'rect_3click' : 'fill_over';
    } else if (meta.targetLayer === 'egenskapslinje') {
      this.defaultLineProps = { ...props };
      this.legendLineMode = this.graph.edges.size > 0 ? 'edge' : 'draw';
      this.tool = 'egenskapslinje';
    } else {
      this.targetPointLayer = 'egenskapspunkt';
      this.defaultPointProps = { ...props };
      this.tool = 'egenskapspunkt';
    }
    this.emit();
  }

  public setLegendAreaMode(mode: LegendAreaMode): void {
    if (!this.activeLegendMeta) return;
    if (
      this.activeLegendMeta.targetLayer !== 'anvandningsomrade' &&
      this.activeLegendMeta.targetLayer !== 'egenskapsomrade'
    ) {
      return;
    }
    this.cancel();
    this.legendAreaMode = mode;
    this.fillOverClipsSameLayer = this.activeLegendMeta.targetLayer === 'anvandningsomrade';
    this.tool = mode === 'stamp' ? 'magic_fill' : mode === 'rect' ? 'rect_3click' : 'fill_over';
    this.statusMessage = null;
    this.emit();
  }

  public setLegendLineMode(mode: LegendLineMode): void {
    if (!this.activeLegendMeta || this.activeLegendMeta.targetLayer !== 'egenskapslinje') return;
    this.cancel();
    this.legendLineMode = mode;
    this.tool = 'egenskapslinje';
    this.statusMessage = null;
    this.emit();
  }

  public clearActiveLegend(): void {
    this.activeLegendMeta = null;
    this.defaultFillProps = {};
    this.defaultLineProps = {};
    this.defaultPointProps = {};
    this.combineUseMode = false;
    this.lastStampInspection = null;
    this.hoveredEdgeForLineAttach = null;
    this.setTool('select');
  }

  public getPickCadTargetRole(): BoundaryRole {
    return this.pickCadTargetRole;
  }

  public setPickCadTargetRole(role: BoundaryRole): void {
    this.pickCadTargetRole = role;
    this.emit();
  }

  public getLastPickedCadLayer(): string | null {
    return this.lastPickedCadLayer;
  }

  public hasVisibleCadFeatures(): boolean {
    return this.grundkartaFeatures.length > 0;
  }

  public importCadFeatures(
    features: readonly EngineFeature[],
    layerLabel: string,
    targetRole: BoundaryRole = this.pickCadTargetRole,
  ): { readonly ok: boolean; readonly count: number; readonly truncated: boolean; readonly message: string } {
    const extracted = extractPolylinesFromCadFeatures(features, 400);
    if (extracted.pieces.length === 0) {
      this.statusMessage = {
        kind: 'err',
        text: `Hittade inga linjer eller ytor i CAD-lagret «${layerLabel}».`,
      };
      this.emit();
      return { ok: false, count: 0, truncated: false, message: this.statusMessage.text };
    }
    let imported = 0;
    this.recordMutation(`Hämta CAD-lager «${layerLabel}»`, () => {
      for (const p of extracted.pieces) {
        if (targetRole === 'planomradesgrans' && p.isPolygon && extracted.pieces.length === 1) {
          const closed = ensureClosedRing(p.coords);
          if (Math.abs(signedRingArea(closed)) > 0.01) {
            const existing = Array.from(this.graph.faces.values()).filter((f) => f.layer === 'planomrade');
            const preserved: FeatureProperties = existing.length > 0 ? { ...existing[0].properties } : {};
            for (const old of existing) this.graph.deleteFace(old.id);
            const fid = this.graph.addFace('planomrade', closed, [...p.holes], preserved, 'planomradesgrans');
            this.selection = { kind: 'face', id: fid };
            imported += 1;
            continue;
          }
        }
        const ids = this.graph.addEdge(p.coords, [targetRole], {}, {
          snapTolM: GEOM_TOL_M,
          autoNodeIntersections: true,
        });
        if (ids.length > 0) imported += 1;
        for (const hole of p.holes) {
          this.graph.addEdge(hole, [targetRole], {}, {
            snapTolM: GEOM_TOL_M,
            autoNodeIntersections: true,
          });
        }
      }
      const roleLbl =
        targetRole === 'illustration'
          ? CAD_TOOL_LABELS_SV.egenskapsgrans
          : CAD_TOOL_LABELS_SV[targetRole];
      const truncNote = extracted.truncated
        ? ` (begränsat från ${extracted.totalFound} objekt för prestanda)`
        : '';
      this.statusMessage = {
        kind: 'info',
        text: `Hämtade ${imported} objekt från CAD-lagret «${layerLabel}» som ${roleLbl}${truncNote}.`,
      };
      return imported > 0;
    });
    return {
      ok: imported > 0,
      count: imported,
      truncated: extracted.truncated,
      message: this.statusMessage?.text ?? '',
    };
  }

  public importCadLayer(
    dxfLayer: string,
    targetRole: BoundaryRole = this.pickCadTargetRole,
  ): { readonly ok: boolean; readonly count: number; readonly truncated: boolean; readonly message: string } {
    const target = dxfLayer.trim().toLowerCase();
    const matching = this.grundkartaFeatures.filter(
      (f) => String(f.properties['dxf_layer'] ?? '').trim().toLowerCase() === target,
    );
    return this.importCadFeatures(matching, dxfLayer, targetRole);
  }

  public createPlanBoundaryFromUseAreas(): PlanBoundaryFromUsesResult {
    let result: PlanBoundaryFromUsesResult = {
      ok: false,
      faceIds: [],
      totalAreaM2: 0,
      message: 'Kunde inte skapa plangräns.',
    };
    this.recordMutation('Skapa plangräns runt ritade ytor', () => {
      result = buildPlanBoundaryFromUseAreas(this.graph);
      if (!result.ok) {
        this.statusMessage = { kind: 'err', text: result.message };
        return false;
      }
      if (result.faceIds.length > 0) {
        this.selection = { kind: 'face', id: result.faceIds[0] };
      }
      this.statusMessage = {
        kind: 'info',
        text: result.message,
      };
      return true;
    });
    if (!result.ok) this.emit();
    return result;
  }

  public isSnapEnabled(): boolean {
    return this.snapEnabled;
  }

  public setSnapEnabled(enabled: boolean): void {
    this.snapEnabled = enabled;
    if (!enabled) this.lastSnapHit = null;
    this.emit();
  }

  public getEnabledSnapModes(): ReadonlySet<SnapMode> {
    return this.enabledSnapModes;
  }

  public isSnapModeEnabled(mode: SnapMode): boolean {
    return this.enabledSnapModes.has(mode);
  }

  public toggleSnapMode(mode: SnapMode): void {
    const next = new Set(this.enabledSnapModes);
    if (next.has(mode)) next.delete(mode);
    else next.add(mode);
    this.enabledSnapModes = next;
    this.emit();
  }

  public setSnapModes(modes: Iterable<SnapMode>): void {
    this.enabledSnapModes = new Set(modes);
    this.emit();
  }

  public isOrthoEnabled(): boolean {
    return this.orthoEnabled;
  }

  public setOrthoEnabled(enabled: boolean): void {
    this.orthoEnabled = enabled;
    if (enabled) this.polarEnabled = false;
    this.emit();
  }

  public isAngleLock(): boolean {
    return this.orthoEnabled;
  }

  public setAngleLock(enabled: boolean): void {
    this.setOrthoEnabled(enabled);
  }

  public isPolarEnabled(): boolean {
    return this.polarEnabled;
  }

  public setPolarEnabled(enabled: boolean): void {
    this.polarEnabled = enabled;
    if (enabled) this.orthoEnabled = false;
    this.emit();
  }

  public getPolarStepDeg(): PolarStepDeg {
    return this.polarStepDeg;
  }

  public setPolarStepDeg(step: PolarStepDeg): void {
    this.polarStepDeg = step;
    this.emit();
  }

  public isOtrackEnabled(): boolean {
    return this.otrackEnabled;
  }

  public setOtrackEnabled(enabled: boolean): void {
    this.otrackEnabled = enabled;
    if (!enabled) {
      this.otrackPoints = [];
      this.lastOtrackHit = null;
    }
    this.emit();
  }

  public getOtrackPoints(): readonly OtrackPoint[] {
    return this.otrackPoints;
  }

  public acquireOtrackPoint(pt: Coord2D, tangentAngleRad?: number): void {
    if (!this.otrackEnabled) return;
    const existingIdx = this.otrackPoints.findIndex(
      (tp) => dist2D(tp.pt[0], tp.pt[1], pt[0], pt[1]) <= 0.01,
    );
    if (existingIdx >= 0) {
      this.otrackPoints = this.otrackPoints.filter((_, idx) => idx !== existingIdx);
    } else {
      const next = [...this.otrackPoints, { pt: [pt[0], pt[1]] as Coord2D, tangentAngleRad }];
      this.otrackPoints = next.length > 3 ? next.slice(next.length - 3) : next;
    }
    this.emit();
  }

  public clearOtrackPoints(): void {
    if (this.otrackPoints.length === 0) return;
    this.otrackPoints = [];
    this.lastOtrackHit = null;
    this.emit();
  }

  public isM2pActive(): boolean {
    return this.m2pActive;
  }

  public startM2p(): void {
    this.m2pActive = true;
    this.m2pFirstPoint = null;
    this.statusMessage = {
      kind: 'info',
      text: 'M2P (Mitt mellan 2 punkter): klicka första referenspunkten.',
    };
    this.emit();
  }

  public cancelM2p(): void {
    if (!this.m2pActive) return;
    this.m2pActive = false;
    this.m2pFirstPoint = null;
    this.emit();
  }

  public getFilletRadiusM(): number {
    return this.filletRadiusM;
  }

  public setFilletRadiusM(radiusM: number): void {
    if (Number.isFinite(radiusM) && radiusM >= 0) {
      this.filletRadiusM = radiusM;
      this.emit();
    }
  }

  public getChamferDistanceM(): number {
    return this.chamferDistanceM;
  }

  public setChamferDistanceM(distM: number): void {
    if (Number.isFinite(distM) && distM > 0) {
      this.chamferDistanceM = distM;
      this.emit();
    }
  }

  public getArcMode(): ArcSubMode {
    return this.arcMode;
  }

  public setArcMode(mode: ArcSubMode): void {
    if (this.arcMode === mode) return;
    this.arcMode = mode;
    this.draftPoints = [];
    this.lastArcPreview = null;
    this.emit();
  }

  public getArcTargetRole(): BoundaryRole {
    return this.arcTargetRole;
  }

  public setArcTargetRole(role: BoundaryRole): void {
    this.arcTargetRole = role;
    this.emit();
  }

  public getTransformMode(): TransformSubMode {
    return this.transformMode;
  }

  public setTransformMode(mode: TransformSubMode): void {
    if (this.transformMode === mode) return;
    this.transformMode = mode;
    this.draftPoints = [];
    this.transformPreview = null;
    this.transformMirrorLine = null;
    this.emit();
  }

  public getTransformAngleDeg(): number {
    return this.transformAngleDeg;
  }

  public setTransformAngleDeg(angleDeg: number): void {
    if (Number.isFinite(angleDeg)) {
      this.transformAngleDeg = angleDeg;
      this.emit();
    }
  }

  public isTransformMirrorKeepCopy(): boolean {
    return this.transformMirrorKeepCopy;
  }

  public setTransformMirrorKeepCopy(keep: boolean): void {
    this.transformMirrorKeepCopy = keep;
    this.emit();
  }

  public isFollowEdge(): boolean {
    return this.followEdge;
  }

  public setFollowEdge(enabled: boolean): void {
    this.followEdge = enabled;
    this.emit();
  }

  public getAngleUnit(): 'deg' | 'gon' {
    return this.angleUnit;
  }

  public setAngleUnit(unit: 'deg' | 'gon'): void {
    this.angleUnit = unit;
    this.emit();
  }

  public getGridStepM(): number {
    return this.gridStepM;
  }

  public setGridStepM(stepM: number): void {
    if (Number.isFinite(stepM) && stepM > 0) {
      this.gridStepM = stepM;
      this.emit();
    }
  }

  public setMagicFillGapToleranceM(tolM: number): void {
    if (Number.isFinite(tolM) && tolM >= 0) {
      this.magicFillGapTolM = tolM;
      this.emit();
    }
  }

  public getMagicFillGapToleranceM(): number {
    return this.magicFillGapTolM;
  }

  public setParallelDistanceM(distM: number): void {
    if (Number.isFinite(distM) && distM > 0) {
      this.parallelDistanceM = distM;
      if (this.selectionOffsetActive) {
        this.refreshSelectionOffsetPreview();
      }
      this.emit();
    }
  }

  public getParallelDistanceM(): number {
    return this.parallelDistanceM;
  }

  public hasOffsettableSelection(): boolean {
    for (const item of this.selectedItems) {
      if (item.kind === 'edge' && this.graph.edges.has(item.id)) return true;
      if (item.kind === 'face' && this.graph.faces.has(item.id)) return true;
      if (
        item.kind === 'illustration_linje' &&
        this.graph.getIllustrationLines().some((l) => l.id === item.id)
      ) {
        return true;
      }
    }
    return false;
  }

  public isSelectionOffsetActive(): boolean {
    return this.selectionOffsetActive;
  }

  public getSelectionOffsetDirection(): OffsetDirectionMode {
    return this.selectionOffsetDirection;
  }

  public setSelectionOffsetDirection(dir: OffsetDirectionMode): void {
    this.selectionOffsetDirection = dir;
    if (this.selectionOffsetActive) {
      this.refreshSelectionOffsetPreview();
    }
    this.emit();
  }

  public getSelectionOffsetTargetRole(): BoundaryRole {
    return this.selectionOffsetTargetRole;
  }

  public setSelectionOffsetTargetRole(role: BoundaryRole): void {
    this.selectionOffsetTargetRole = role;
    this.emit();
  }

  public cancelSelectionOffset(): void {
    const hadOffset =
      this.selectionOffsetActive ||
      this.lastOffsetPreviews.length > 0 ||
      this.lastOffsetPreview !== null;
    if (!hadOffset) return;
    this.selectionOffsetActive = false;
    this.lastOffsetPreviews = [];
    this.lastOffsetPreview = null;
    if (this.statusMessage?.text.startsWith('Förskjutning')) {
      this.statusMessage = null;
    }
    this.emit();
  }

  private collectSelectionOffsetGeometry(): {
    edgePolylines: Coord2D[][];
    faces: GraphFace[];
    onlyIllustration: boolean;
  } {
    const edgePolylines: Coord2D[][] = [];
    const selectedEdgeIds = new Set<string>();
    const rawFaces: GraphFace[] = [];
    let hasNonIll = false;
    let hasIll = false;

    const illById = new Map(this.graph.getIllustrationLines().map((l) => [l.id, l]));
    for (const item of this.selectedItems) {
      if (item.kind === 'edge') {
        const poly = this.graph.getEdgePolyline(item.id);
        if (poly.length >= 2) {
          edgePolylines.push(poly);
          selectedEdgeIds.add(item.id);
          hasNonIll = true;
        }
      } else if (item.kind === 'illustration_linje') {
        const il = illById.get(item.id);
        if (il && il.coords.length >= 2) {
          edgePolylines.push(il.coords.map(([x, y]): Coord2D => [x, y]));
          hasIll = true;
        }
      } else if (item.kind === 'face') {
        const face = this.graph.faces.get(item.id);
        if (face) {
          rawFaces.push(face);
          hasNonIll = true;
        }
      }
    }

    const faces = rawFaces.filter((face) => {
      if (face.outerEdgeIds.length === 0) return true;
      return !face.outerEdgeIds.every((eid) => selectedEdgeIds.has(eid));
    });

    return {
      edgePolylines,
      faces,
      onlyIllustration: hasIll && !hasNonIll,
    };
  }

  private computeSelectionOffsetPolylines(
    distM: number,
    sidePtOrDir: OffsetSideOrDirection,
  ): { polys: Coord2D[][]; onlyIllustration: boolean } {
    if (!Number.isFinite(distM) || distM <= 0) {
      return { polys: [], onlyIllustration: false };
    }
    const { edgePolylines, faces, onlyIllustration } = this.collectSelectionOffsetGeometry();
    const outPolys: Coord2D[][] = [];

    if (edgePolylines.length > 0) {
      const chains = stitchPolylinesForOffset(edgePolylines, 1e-4);
      const offsetChains = offsetEdgeChains(chains, distM, sidePtOrDir, 5.0);
      outPolys.push(...offsetChains);
    }

    for (const face of faces) {
      let faceDir: 'outward' | 'inward';
      if (Array.isArray(sidePtOrDir)) {
        faceDir = pointInFace2D(sidePtOrDir[0], sidePtOrDir[1], face.outer, face.holes)
          ? 'inward'
          : 'outward';
      } else if (sidePtOrDir === 'inward' || sidePtOrDir === 'left') {
        faceDir = 'inward';
      } else {
        faceDir = 'outward';
      }
      outPolys.push(...offsetEdgeChains([face.outer], distM, faceDir, 5.0));
      if (face.holes.length > 0) {
        const holeDir: 'outward' | 'inward' = faceDir === 'outward' ? 'inward' : 'outward';
        outPolys.push(...offsetEdgeChains(face.holes, distM, holeDir, 5.0));
      }
    }

    return { polys: outPolys, onlyIllustration };
  }

  private syncSelectionOffsetAfterSelectionChange(): void {
    if (!this.selectionOffsetActive) return;
    if (!this.hasOffsettableSelection()) {
      this.selectionOffsetActive = false;
      this.lastOffsetPreviews = [];
      this.lastOffsetPreview = null;
      return;
    }
    this.refreshSelectionOffsetPreview();
  }

  private refreshSelectionOffsetPreview(sidePt?: Coord2D): void {
    if (!this.selectionOffsetActive || !this.hasOffsettableSelection()) {
      this.lastOffsetPreviews = [];
      this.lastOffsetPreview = null;
      return;
    }
    let sideArg: OffsetSideOrDirection;
    if (this.selectionOffsetDirection === 'click') {
      sideArg = sidePt ?? this.rawCursorPoint ?? this.cursorPoint ?? 'outward';
    } else {
      sideArg = this.selectionOffsetDirection;
    }
    const { polys } = this.computeSelectionOffsetPolylines(this.parallelDistanceM, sideArg);
    this.lastOffsetPreviews = polys;
    this.lastOffsetPreview = polys[0] ?? null;
  }

  public startOffsetFromSelection(opts?: {
    readonly distanceM?: number;
    readonly direction?: OffsetDirectionMode;
    readonly role?: BoundaryRole;
  }): boolean {
    if (!this.hasOffsettableSelection()) {
      this.statusMessage = { kind: 'err', text: 'Markera minst en linje eller yta först.' };
      this.emit();
      return false;
    }
    if (opts?.distanceM !== undefined && Number.isFinite(opts.distanceM) && opts.distanceM > 0) {
      this.parallelDistanceM = opts.distanceM;
    }
    const { edgePolylines, faces, onlyIllustration } = this.collectSelectionOffsetGeometry();
    const stitched = edgePolylines.length > 0 ? stitchPolylinesForOffset(edgePolylines, 1e-4) : [];
    const hasClosedChain = stitched.some(
      (c) =>
        c.length >= 4 &&
        dist2D(c[0][0], c[0][1], c[c.length - 1][0], c[c.length - 1][1]) <= 1e-4,
    );

    this.selectionOffsetDirection =
      opts?.direction ?? (faces.length > 0 || hasClosedChain ? 'outward' : 'click');
    if (opts?.role) {
      this.selectionOffsetTargetRole = opts.role;
    } else if (onlyIllustration) {
      this.selectionOffsetTargetRole = 'illustration';
    }
    this.selectionOffsetActive = true;
    this.refreshSelectionOffsetPreview();
    this.statusMessage = {
      kind: 'info',
      text:
        this.selectionOffsetDirection === 'click'
          ? `Förskjutning (${formatera(this.parallelDistanceM, 2)} m): peka och klicka på mål-sidan, eller välj Utåt/Inåt.`
          : `Förskjutning (${formatera(this.parallelDistanceM, 2)} m): tryck Verkställ eller Enter.`,
    };
    this.emit();
    return true;
  }

  public commitDirectionalOffsetFromSelection(
    optsOrSide?: CommitSelectionOffsetOptions | OffsetSideOrDirection,
    distanceOverrideM?: number,
    roleOverride?: BoundaryRole,
  ): boolean {
    if (!this.hasOffsettableSelection()) {
      this.statusMessage = { kind: 'err', text: 'Markera minst en linje eller yta först.' };
      this.emit();
      return false;
    }

    let distM = this.parallelDistanceM;
    let role: BoundaryRole = this.selectionOffsetTargetRole;
    let sideArg: OffsetSideOrDirection | undefined;

    if (Array.isArray(optsOrSide)) {
      sideArg = optsOrSide as Coord2D;
    } else if (typeof optsOrSide === 'string') {
      sideArg = optsOrSide;
    } else if (optsOrSide && typeof optsOrSide === 'object') {
      const opts = optsOrSide as CommitSelectionOffsetOptions;
      if (opts.distanceM !== undefined) distM = opts.distanceM;
      if (opts.role) role = opts.role;
      if (opts.sidePt) {
        sideArg = opts.sidePt;
      } else if (opts.direction === 'outward' || opts.direction === 'inward') {
        sideArg = opts.direction;
      } else if (opts.direction === 'click') {
        sideArg = this.rawCursorPoint ?? this.cursorPoint ?? 'outward';
      }
    }

    if (distanceOverrideM !== undefined) distM = distanceOverrideM;
    if (roleOverride) role = roleOverride;

    if (!Number.isFinite(distM) || distM <= 0) {
      this.statusMessage = { kind: 'err', text: 'Förskjutningsmåttet måste vara större än 0 m.' };
      this.emit();
      return false;
    }

    if (!sideArg) {
      sideArg =
        this.selectionOffsetDirection === 'click'
          ? (this.rawCursorPoint ?? this.cursorPoint ?? 'outward')
          : this.selectionOffsetDirection;
    }

    this.parallelDistanceM = distM;
    const { polys, onlyIllustration } = this.computeSelectionOffsetPolylines(distM, sideArg);
    if (polys.length === 0) {
      this.statusMessage = {
        kind: 'err',
        text: 'Kunde inte skapa förskjutning (degenererad eller kollapsad geometri).',
      };
      this.emit();
      return false;
    }

    return this.recordMutation(`Parallellförskjutning (${formatera(distM, 2)} m)`, () => {
      const created: CadSelection[] = [];
      for (const poly of polys) {
        if (poly.length < 2) continue;
        if (role === 'illustration' && onlyIllustration) {
          const id = this.graph.addIllustrationLine(poly);
          if (id) created.push({ kind: 'illustration_linje', id });
        } else {
          const ids = this.graph.addEdge(poly, [role], {});
          for (const id of ids) {
            created.push({ kind: 'edge', id });
          }
        }
      }
      if (created.length === 0) return false;
      this.selectedItems = created;
      this.selectionOffsetActive = false;
      this.lastOffsetPreviews = [];
      this.lastOffsetPreview = null;
      this.statusMessage = {
        kind: 'info',
        text: `Skapade ${created.length} ${created.length === 1 ? 'förskjuten linje' : 'förskjutna linjer'} (${formatera(distM, 2)} m).`,
      };
      return true;
    });
  }

  public setTargetFillLayer(layer: FaceLayerName): void {
    this.targetFillLayer = layer;
    this.emit();
  }

  public setRectTargetLayer(layer: FaceLayerName): void {
    this.rectTargetLayer = layer;
    this.emit();
  }

  public setTargetPointLayer(layer: PointLayerName): void {
    this.targetPointLayer = layer;
    this.emit();
  }

  public setFillProperties(props: FeatureProperties): void {
    this.defaultFillProps = { ...props };
  }

  public setFillOverClipsSameLayer(clips: boolean): void {
    this.fillOverClipsSameLayer = clips;
  }

  public setLineProperties(props: FeatureProperties): void {
    this.defaultLineProps = { ...props };
  }

  public setPointProperties(props: FeatureProperties): void {
    this.defaultPointProps = { ...props };
  }

  public getDefaultAdminLineProps(): FeatureProperties {
    return { ...this.defaultAdminLineProps };
  }

  public setDefaultAdminLineProps(props: FeatureProperties): void {
    this.defaultAdminLineProps = { ...props };
    this.emit();
  }

  public setEdgeAdminProps(edgeId: string, props: FeatureProperties): boolean {
    const edge = this.graph.edges.get(edgeId);
    if (!edge) return false;
    return this.recordMutation('Koppla administrativ gräns', () => {
      if (!edge.roles.includes('administrativ_grans')) {
        edge.roles.push('administrativ_grans');
      }
      edge.properties = { ...edge.properties, ...props };
      this.statusMessage = {
        kind: 'info',
        text: 'Administrativ gräns uppdaterad.',
      };
      return true;
    });
  }

  public getIllustrationTextConfig(): IllustrationTextConfig {
    return { ...this.illustrationTextConfig };
  }

  public setIllustrationTextConfig(patch: Partial<IllustrationTextConfig>): void {
    this.illustrationTextConfig = {
      text: patch.text !== undefined ? patch.text : this.illustrationTextConfig.text,
      fontSizePt:
        patch.fontSizePt !== undefined && Number.isFinite(patch.fontSizePt) && patch.fontSizePt > 0
          ? patch.fontSizePt
          : this.illustrationTextConfig.fontSizePt,
      rotationDeg:
        patch.rotationDeg !== undefined && Number.isFinite(patch.rotationDeg)
          ? patch.rotationDeg
          : this.illustrationTextConfig.rotationDeg,
    };
    this.emit();
  }

  public addIllustrationTextAt(
    pt: Coord2D,
    text = this.illustrationTextConfig.text,
    fontSizePt = this.illustrationTextConfig.fontSizePt,
    rotationDeg = this.illustrationTextConfig.rotationDeg,
  ): string {
    const cleanText = text.trim() || 'Text';
    let createdId = '';
    this.recordMutation('Lägg till illustrationstext', () => {
      createdId = this.graph.addPointFeature('illustration_punkt', pt[0], pt[1], {
        objekt_uuid: this.freshFeatureProps({ seed: 1 })['objekt_uuid'] ?? null,
        typ: 'illustration_text',
        label: cleanText,
        radius_m: fontSizePt,
        font_size_pt: fontSizePt,
        rotation_deg: rotationDeg,
      });
      this.selection = { kind: 'point', id: createdId };
      this.statusMessage = { kind: 'info', text: `Illustrationstext «${cleanText}» placerad.` };
      return Boolean(createdId);
    });
    return createdId;
  }

  public updateIllustrationTextPoint(
    pointId: string,
    patch: Partial<IllustrationTextConfig>,
  ): boolean {
    const pt = this.graph.points.get(pointId);
    if (!pt || pt.layer !== 'illustration_punkt') return false;
    return this.recordMutation('Uppdatera illustrationstext', () => {
      if (patch.text !== undefined) {
        pt.properties['label'] = patch.text.trim() || 'Text';
      }
      if (patch.fontSizePt !== undefined && Number.isFinite(patch.fontSizePt) && patch.fontSizePt > 0) {
        pt.properties['font_size_pt'] = patch.fontSizePt;
        pt.properties['radius_m'] = patch.fontSizePt;
      }
      if (patch.rotationDeg !== undefined && Number.isFinite(patch.rotationDeg)) {
        pt.properties['rotation_deg'] = patch.rotationDeg;
      }
      this.statusMessage = { kind: 'info', text: 'Illustrationstext uppdaterad.' };
      return true;
    });
  }

  public movePointInHistory(pointId: string, newX: number, newY: number, label = 'Flytta punkt'): boolean {
    const pt = this.graph.points.get(pointId);
    if (!pt) return false;
    return this.recordMutation(label, () => this.graph.movePointFeature(pointId, newX, newY));
  }

  public hitTestIllustrationText(rawPt: Coord2D, tolM: number): string | null {
    let bestId: string | null = null;
    let bestD = tolM * 1.6;
    for (const p of this.graph.points.values()) {
      if (p.layer !== 'illustration_punkt') continue;
      if (String(p.properties['typ'] ?? '').toLowerCase() !== 'illustration_text') continue;
      const d = dist2D(rawPt[0], rawPt[1], p.x, p.y);
      if (d <= bestD) {
        bestD = d;
        bestId = p.id;
      }
    }
    return bestId;
  }

  public removeEdgeLineProvisionAt(edgeId: string, index: number): boolean {
    const edge = this.graph.edges.get(edgeId);
    if (!edge) return false;
    const list = this.graph.getEdgeLineProvisions(edgeId);
    if (index < 0 || index >= list.length) return false;
    const targetProps = list[index];
    const tag =
      String(targetProps['beteckning'] ?? '').trim() ||
      formatSymbolTypLabelSv(String(targetProps['symbol_typ'] ?? '')) ||
      'linjebestämmelse';
    return this.recordMutation(`Ta bort ${tag}`, () => {
      if (edge.lineProvisions && edge.lineProvisions.length > 0) {
        const next = edge.lineProvisions.filter((_, i) => i !== index);
        if (next.length === 0) {
          edge.roles = edge.roles.filter((r) => r !== 'egenskapslinje');
          edge.lineProvisions = undefined;
          edge.properties = {};
          if (edge.roles.length === 0 && !this.graph.isEdgeUsedByAnyFace(edge.id)) {
            this.graph.deleteEdge(edge.id);
            this.selectedItems = this.selectedItems.filter(
              (s) => !(s.kind === 'edge' && s.id === edgeId),
            );
          }
        } else {
          edge.lineProvisions = next;
          edge.properties = { ...next[0] };
        }
        this.statusMessage = {
          kind: 'info',
          text:
            next.length > 0
              ? `Tog bort ${tag} (${next.length} kvar på linjen).`
              : `Tog bort ${tag} från linjen.`,
        };
        return true;
      }
      const res = this.graph.toggleEdgeLineProvision(edgeId, targetProps);
      if (res.edgeDeleted) {
        this.selectedItems = this.selectedItems.filter(
          (s) => !(s.kind === 'edge' && s.id === edgeId),
        );
      }
      this.statusMessage = {
        kind: 'info',
        text: `Tog bort ${tag} från linjen.`,
      };
      return true;
    });
  }

  public addEdgeLineProvisionFromInspector(
    edgeId: string,
    props: FeatureProperties,
    label?: string,
  ): boolean {
    const edge = this.graph.edges.get(edgeId);
    if (!edge) return false;
    const tag =
      label ||
      String(props['beteckning'] ?? '').trim() ||
      formatSymbolTypLabelSv(String(props['symbol_typ'] ?? '')) ||
      'linjebestämmelse';
    return this.recordMutation(`Lägg till ${tag}`, () => {
      const ok = this.graph.addEdgeLineProvision(edgeId, this.freshFeatureProps(props));
      if (ok) {
        this.statusMessage = {
          kind: 'info',
          text: `Lade till ${tag} längs linjen.`,
        };
      }
      return ok;
    });
  }

  public removeSecondaryUseFromFace(faceId: string): boolean {
    const face = this.graph.faces.get(faceId);
    if (!face || face.layer !== 'anvandningsomrade') return false;
    const secBet = String(face.properties['sekundar_anvandning'] ?? '').trim();
    if (!secBet) return false;
    const primBet = String(face.properties['primar_beteckning'] ?? '').trim();
    return this.recordMutation(`Ta bort sekundär användning ${secBet}`, () => {
      const ok = this.graph.updateFaceProperties(face.id, {
        sekundar_anvandning: null,
        sekundar_katalog_uuid: null,
        kombinerad_beteckning: primBet || null,
      });
      if (ok) {
        this.statusMessage = {
          kind: 'info',
          text: `Tog bort sekundär användning ${secBet} från ${primBet || 'ytan'}.`,
        };
      }
      return ok;
    });
  }

  public removeFaceProvision(faceId: string): boolean {
    const face = this.graph.faces.get(faceId);
    if (!face) return false;
    const bet =
      face.layer === 'anvandningsomrade'
        ? String(face.properties['kombinerad_beteckning'] ?? '').trim() ||
          String(face.properties['primar_beteckning'] ?? '').trim()
        : String(face.properties['beteckning'] ?? '').trim();
    const sym = formatSymbolTypLabelSv(String(face.properties['symbol_typ'] ?? ''));
    const label =
      bet ||
      sym ||
      (face.layer === 'anvandningsomrade'
        ? 'användning'
        : face.layer === 'egenskapsomrade'
          ? 'egenskapsbestämmelse'
          : 'yta');
    const remaining = getOverlappingFacesForFace(this.graph, faceId).filter(
      (o) => o.id !== faceId,
    );
    return this.recordMutation(`Ta bort ${label}`, () => {
      const deleted = this.graph.deleteFace(faceId);
      if (!deleted) return false;
      const wasSelected = this.selectedItems.some((s) => s.kind === 'face' && s.id === faceId);
      if (wasSelected) {
        const filtered = this.selectedItems.filter(
          (s) => !(s.kind === 'face' && s.id === faceId),
        );
        if (filtered.length === 0 && remaining.length > 0) {
          this.selectedItems = [{ kind: 'face', id: remaining[0].id }];
        } else {
          this.selectedItems = filtered;
        }
      }
      this.statusMessage = {
        kind: 'info',
        text: `Tog bort ${label} från ytan (gränslinjer behålls).`,
      };
      return true;
    });
  }

  public resolveTargetUseFaceIdForSelection(selectedFaceId: string): string | null {
    const face = this.graph.faces.get(selectedFaceId);
    if (!face) return null;
    if (face.layer === 'anvandningsomrade') return face.id;

    const overlappingUse = getOverlappingFacesForFace(this.graph, selectedFaceId).filter(
      (o) => o.layer === 'anvandningsomrade',
    );
    if (overlappingUse.length === 0) return null;

    if (this.lastSelectClickPt) {
      const stackedAtClick = this.getStackedUseFacesAt(this.lastSelectClickPt);
      const matchingClick = stackedAtClick.find((s) =>
        overlappingUse.some((o) => o.id === s.id),
      );
      if (matchingClick) return matchingClick.id;
    }
    return overlappingUse[0].id;
  }

  public applyProvisionToSelectedFace(
    faceId: string,
    targetLayer: 'anvandningsomrade' | 'egenskapsomrade',
    props: FeatureProperties,
    opts?: { readonly combineUse?: boolean; readonly label?: string },
  ): boolean {
    const effectiveFaceId =
      targetLayer === 'anvandningsomrade'
        ? (this.resolveTargetUseFaceIdForSelection(faceId) ?? faceId)
        : faceId;
    const face = this.graph.faces.get(effectiveFaceId);
    if (!face) return false;
    const combineUse = Boolean(opts?.combineUse) && targetLayer === 'anvandningsomrade';
    const title =
      opts?.label ||
      (targetLayer === 'anvandningsomrade'
        ? String(props['primar_beteckning'] ?? props['kombinerad_beteckning'] ?? '').trim()
        : String(props['beteckning'] ?? '').trim() ||
          formatSymbolTypLabelSv(String(props['symbol_typ'] ?? ''))) ||
      'bestämmelse';
    const mutationLabel = combineUse
      ? `Kombinera med ${title}`
      : targetLayer === 'anvandningsomrade'
        ? `Byt användning till ${title}`
        : `Lägg till ${title} på yta`;

    return this.recordMutation(mutationLabel, () => {
      const applied = applyProvisionToCell(
        this.graph,
        targetLayer,
        face.outer,
        face.holes,
        this.applyVerticalBoundsToProps(this.freshFeatureProps(props), targetLayer),
        { toggleIfSame: false, combineUse },
      );
      if (!applied.ok) {
        this.statusMessage = {
          kind: 'err',
          text: applied.warning ?? `Kunde inte uppdatera ${title} på ytan.`,
        };
        return false;
      }
      if (applied.faceId) {
        this.selection = { kind: 'face', id: applied.faceId };
      }
      const actionMsg =
        applied.action === 'combine'
          ? `Kombinerade ytan med ${title}.`
          : applied.action === 'replace'
            ? `Bytte ytans användning till ${title}.`
            : `Lade till ${title} på ytan.`;
      this.statusMessage = {
        kind: 'info',
        text: applied.warning ? `${actionMsg} ${applied.warning}` : actionMsg,
      };
      return true;
    });
  }

  private freshFeatureProps(template: FeatureProperties): FeatureProperties {
    if (Object.keys(template).length === 0) return {};
    const out: FeatureProperties = { ...template };
    if ('objekt_uuid' in out || Object.keys(out).length > 0) {
      const uid =
        typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
          ? globalThis.crypto.randomUUID()
          : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
      (out as Record<string, unknown>).objekt_uuid = uid;
    }
    return out;
  }

  public getSelection(): CadSelection | null {
    return this.selection;
  }

  public select(sel: CadSelection | null): void {
    this.selection = sel;
    this.emit();
  }

  public getDraftState(): DrawDraftState {
    const m2pPreviewMid: Coord2D | null =
      this.m2pActive && this.m2pFirstPoint && this.cursorPoint
        ? computeMidBetweenTwoPoints(this.m2pFirstPoint, this.cursorPoint).at
        : null;
    return {
      tool: this.tool,
      targetFillLayer: this.targetFillLayer,
      rectTargetLayer: this.rectTargetLayer,
      draftPoints: this.draftPoints,
      cursorPoint: this.cursorPoint,
      snapHit: this.lastSnapHit,
      smartGuide: this.lastSmartGuide,
      otrackPoints: this.otrackPoints,
      otrackHit: this.lastOtrackHit,
      polarOrtho: this.lastPolarOrtho,
      m2pState: {
        active: this.m2pActive,
        firstPoint: this.m2pFirstPoint,
        previewMid: m2pPreviewMid,
      },
      measureResult: this.lastMeasureResult,
      arcPreview: this.lastArcPreview,
      filletFirstEdgeId: this.filletFirstEdge?.id ?? null,
      chamferFirstEdgeId: this.chamferFirstEdge?.id ?? null,
      mergeFirstFaceId: this.mergeFirstFaceId,
      transformTarget: this.transformTarget,
      transformPreview: this.transformPreview,
      transformMirrorLine: this.transformMirrorLine,
      liveHud: this.lastLiveHud,
      magicFillPreview: this.lastMagicPreview,
      stampInspection: this.lastStampInspection,
      cadPickPreview: this.lastCadPickPreview,
      hoveredEdgeForLineAttach: this.hoveredEdgeForLineAttach,
      hoveredDeleteTarget: this.hoveredDeleteTarget,
      selectedIds: this.selectedItems.map((s) => s.id),
      selectedItems: this.selectedItems,
      activeLegendMeta: this.activeLegendMeta,
      legendAreaMode: this.legendAreaMode,
      legendLineMode: this.legendLineMode,
      rectPreview: this.lastRectPreview,
      offsetPreview: this.lastOffsetPreview,
      offsetPreviews: this.lastOffsetPreviews,
      selectionOffsetActive: this.selectionOffsetActive,
      selectionOffsetDirection: this.selectionOffsetDirection,
      selectionOffsetDistanceM: this.parallelDistanceM,
      selectionOffsetTargetRole: this.selectionOffsetTargetRole,
      hoveredSelectGrip: this.hoveredSelectGrip,
      activeVertexDrag: this.activeDrag
        ? {
            kind: this.activeDrag.kind,
            id: this.activeDrag.id,
            vertexIndex: this.activeDrag.vertexIndex,
          }
        : null,
      statusMessage: this.statusMessage,
    };
  }

  // ---------------------------------------------------------------------------
  // Grouped Undo / Redo (adapted from Floden webb/src/karta/historik.ts)
  // ---------------------------------------------------------------------------

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private pushHistory(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    this.redoStack = [];
    // Trim oldest grouped unit beyond HISTORY_LIMIT
    while (this.countHistoryUnits(this.undoStack) > HISTORY_LIMIT) {
      const firstGroup = this.undoStack[0]?.group;
      if (!firstGroup) {
        this.undoStack.shift();
      } else {
        while (this.undoStack[0]?.group === firstGroup) {
          this.undoStack.shift();
        }
      }
    }
    this.snapDirty = true;
    this.graphRevision += 1;
  }

  private countHistoryUnits(stack: readonly HistoryEntry[]): number {
    let units = 0;
    let i = 0;
    while (i < stack.length) {
      const grp = stack[i].group;
      units += 1;
      if (grp) {
        while (i < stack.length && stack[i].group === grp) i++;
      } else {
        i++;
      }
    }
    return units;
  }

  private isSelectionAlive(item: CadSelection): boolean {
    if (item.kind === 'face') return this.graph.faces.has(item.id);
    if (item.kind === 'edge') return this.graph.edges.has(item.id);
    if (item.kind === 'node') return this.graph.nodes.has(item.id);
    if (item.kind === 'point') return this.graph.points.has(item.id);
    if (item.kind === 'admin') return this.graph.adminFeatures.has(item.id);
    return this.graph.getIllustrationLines().some((l) => l.id === item.id);
  }

  private clearTransientToolStateAfterHistory(): void {
    this.activeDrag = null;
    this.pendingSelectGripDrag = null;
    this.hoveredSelectGrip = null;
    this.altCopyDrag = null;
    this.draftPoints = [];
    this.filletFirstEdge = null;
    this.chamferFirstEdge = null;
    this.mergeFirstFaceId = null;
    this.offsetSourceEdgeId = null;
    this.splitAreaFaceId = null;
    this.transformPreview = null;
    this.transformMirrorLine = null;
    this.lastRectPreview = null;
    this.lastArcPreview = null;
    this.selectionOffsetActive = false;
    this.lastOffsetPreviews = [];
    this.lastOffsetPreview = null;
    this.selectedItems = this.selectedItems.filter((s) => this.isSelectionAlive(s));
    if (this.transformTarget && !this.isSelectionAlive(this.transformTarget)) {
      this.transformTarget = null;
    }
  }

  public recordMutation(label: string, fn: () => boolean, group?: string): boolean {
    const before = this.graph.snapshot();
    const ok = fn();
    if (!ok) {
      this.graph.restoreSnapshot(before);
      this.emit();
      return false;
    }
    const after = this.graph.snapshot();
    this.pushHistory({ label, before, after, group });
    this.emit();
    return true;
  }

  public undo(): boolean {
    const last = this.undoStack[this.undoStack.length - 1];
    if (!last) return false;
    const group = last.group;
    const popped: HistoryEntry[] = [];
    while (this.undoStack.length > 0) {
      const top = this.undoStack[this.undoStack.length - 1];
      if (group && top.group !== group) break;
      popped.push(this.undoStack.pop()!);
      if (!group) break;
    }
    const earliest = popped[popped.length - 1];
    this.graph.restoreSnapshot(earliest.before);
    this.redoStack.push(...popped);
    this.snapDirty = true;
    this.graphRevision += 1;
    this.selection = null;
    this.clearTransientToolStateAfterHistory();
    this.refreshHoverPreviewAfterGraphChange();
    this.statusMessage = { kind: 'info', text: `Ångrade: ${earliest.label}` };
    this.emit();
    return true;
  }

  public redo(): boolean {
    const last = this.redoStack[this.redoStack.length - 1];
    if (!last) return false;
    const group = last.group;
    const popped: HistoryEntry[] = [];
    while (this.redoStack.length > 0) {
      const top = this.redoStack[this.redoStack.length - 1];
      if (group && top.group !== group) break;
      popped.push(this.redoStack.pop()!);
      if (!group) break;
    }
    const latest = popped[popped.length - 1];
    this.graph.restoreSnapshot(latest.after);
    this.undoStack.push(...popped);
    this.snapDirty = true;
    this.graphRevision += 1;
    this.clearTransientToolStateAfterHistory();
    this.refreshHoverPreviewAfterGraphChange();
    this.statusMessage = { kind: 'info', text: `Gjorde om: ${latest.label}` };
    this.emit();
    return true;
  }

  private refreshMagicFillPreviewAt(pt: Coord2D, shiftKey = false): void {
    const nextPreview = previewMagicFill(
      this.graph,
      pt,
      this.targetFillLayer,
      this.magicFillGapTolM,
      { boundaryFilter: this.egenskapsBoundaryFilter },
    );
    this.lastMagicPreview = nextPreview;
    this.lastStampInspection =
      this.activeLegendMeta && nextPreview.ok
        ? inspectCellProvisions(
            this.graph,
            nextPreview.outer,
            nextPreview.holes,
            this.targetFillLayer,
            this.applyVerticalBoundsToProps(this.defaultFillProps, this.targetFillLayer),
            {
              combineUse:
                this.targetFillLayer === 'anvandningsomrade' && (this.combineUseMode || shiftKey),
            },
          )
        : null;
    this.lastLiveHud = this.buildLiveHud(pt, null, null, null, null);
  }

  private refreshHoverPreviewAfterGraphChange(): void {
    if (this.tool === 'magic_fill' && this.cursorPoint) {
      this.refreshMagicFillPreviewAt(this.cursorPoint);
      return;
    }
    this.lastMagicPreview = null;
    this.lastStampInspection = null;
    this.lastLiveHud = null;
  }

  // ---------------------------------------------------------------------------
  // Coordinate resolution (Snap + Smart Guides + Angle Lock)
  // ---------------------------------------------------------------------------

  private pickToleranceM(meterPerPx: number, modifiers?: PointerModifiers): number {
    const px = modifiers?.pointerType === 'touch' || modifiers?.pointerType === 'pen' ? 22 : 10;
    return Math.max(GEOM_TOL_M, px * Math.max(1e-4, meterPerPx));
  }

  private resolvePoint(
    rawPt: Coord2D,
    meterPerPx: number,
    modifiers?: PointerModifiers,
    excludeEdgeIds?: ReadonlySet<string>,
    excludeNodeIds?: ReadonlySet<string>,
  ): {
    readonly pt: Coord2D;
    readonly snap: SnapHit | null;
    readonly guide: SmartGuideSnap | null;
    readonly otrack: OtrackHit | null;
    readonly polarOrtho: PolarOrthoResult | null;
  } {
    const pickTolM = this.pickToleranceM(meterPerPx, modifiers);
    const anchor =
      this.draftPoints.length > 0 ? this.draftPoints[this.draftPoints.length - 1] : null;
    const prev =
      this.draftPoints.length > 1 ? this.draftPoints[this.draftPoints.length - 2] : null;

    let snapHit: SnapHit | null = null;
    if (this.snapEnabled) {
      const idx = this.ensureSnapIndex();
      snapHit = findBestSnap(idx, {
        cursor: rawPt,
        pickToleranceM: pickTolM,
        enabledModes: this.enabledSnapModes,
        anchor,
        gridStepM: this.gridStepM,
        draftPoints: this.draftPoints,
        excludeEdgeIds,
        excludeNodeIds,
      });
    }

    const hardAxisLock = Boolean(this.orthoEnabled || modifiers?.shift);

    // 1. Point-exact OSNAP modes (and all geometric OSNAPs when hard axis lock isn't held)
    if (
      snapHit &&
      (snapHit.mode === 'endpoint' ||
        snapHit.mode === 'vertex' ||
        snapHit.mode === 'intersection' ||
        snapHit.mode === 'apparent_intersection' ||
        snapHit.mode === 'midpoint' ||
        snapHit.mode === 'quadrant' ||
        snapHit.mode === 'center' ||
        (!hardAxisLock &&
          (snapHit.mode === 'perpendicular' ||
            snapHit.mode === 'nearest' ||
            snapHit.mode === 'extension' ||
            snapHit.mode === 'parallel')))
    ) {
      if (anchor) {
        this.lastAngleRad = Math.atan2(snapHit.at[1] - anchor[1], snapHit.at[0] - anchor[0]);
      }
      return { pt: snapHit.at, snap: snapHit, guide: null, otrack: null, polarOrtho: null };
    }

    // 2. OTRACK (Object Snap Tracking from acquired reference points)
    let otrackHit: OtrackHit | null = null;
    if (this.otrackEnabled && this.otrackPoints.length > 0) {
      otrackHit = computeOtrackSnap({
        cursor: rawPt,
        trackPoints: this.otrackPoints,
        pickToleranceM: pickTolM,
        polarStepDeg: this.polarEnabled ? this.polarStepDeg : 90,
      });
      if (otrackHit && otrackHit.isIntersection) {
        if (anchor) {
          this.lastAngleRad = Math.atan2(otrackHit.at[1] - anchor[1], otrackHit.at[0] - anchor[0]);
        }
        return { pt: otrackHit.at, snap: null, guide: null, otrack: otrackHit, polarOrtho: null };
      }
    }

    const basePt = otrackHit ? otrackHit.at : snapHit ? snapHit.at : rawPt;
    if (anchor) {
      const polarOrtho = computePolarOrOrthoSnap({
        anchor,
        cursor: basePt,
        orthoEnabled: this.orthoEnabled,
        polarEnabled: this.polarEnabled,
        polarStepDeg: this.polarStepDeg,
        shiftPressed: Boolean(modifiers?.shift),
      });

      if (polarOrtho.kind === 'ortho' || polarOrtho.kind === 'shift_lock') {
        this.lastAngleRad = (polarOrtho.angleDeg * Math.PI) / 180.0;
        const keepSnap =
          snapHit &&
          dist2D(snapHit.at[0], snapHit.at[1], polarOrtho.snappedXy[0], polarOrtho.snappedXy[1]) <=
            1e-6
            ? snapHit
            : null;
        return {
          pt: polarOrtho.snappedXy,
          snap: keepSnap,
          guide: null,
          otrack: otrackHit,
          polarOrtho,
        };
      }

      if (otrackHit) {
        this.lastAngleRad = Math.atan2(otrackHit.at[1] - anchor[1], otrackHit.at[0] - anchor[0]);
        return {
          pt: otrackHit.at,
          snap: null,
          guide: null,
          otrack: otrackHit,
          polarOrtho: polarOrtho.kind === 'polar' ? polarOrtho : null,
        };
      }

      if (snapHit && snapHit.mode === 'grid') {
        this.lastAngleRad = Math.atan2(snapHit.at[1] - anchor[1], snapHit.at[0] - anchor[0]);
        return { pt: snapHit.at, snap: snapHit, guide: null, otrack: null, polarOrtho: null };
      }

      if (polarOrtho.kind === 'polar') {
        this.lastAngleRad = (polarOrtho.angleDeg * Math.PI) / 180.0;
        return {
          pt: polarOrtho.snappedXy,
          snap: null,
          guide: null,
          otrack: null,
          polarOrtho,
        };
      }

      const idx = this.ensureSnapIndex();
      const searchPad = Math.max(pickTolM * 60, 50);
      const guideBox = {
        minX: Math.min(anchor[0], rawPt[0]) - searchPad,
        minY: Math.min(anchor[1], rawPt[1]) - searchPad,
        maxX: Math.max(anchor[0], rawPt[0]) + searchPad,
        maxY: Math.max(anchor[1], rawPt[1]) + searchPad,
      };
      const localSegs = idx.segmentTree
        .search(guideBox)
        .filter((s) => !s.edgeId || !excludeEdgeIds?.has(s.edgeId));
      localSegs.sort(
        (a, b) =>
          pointToSegmentDist(rawPt[0], rawPt[1], a.ax, a.ay, a.bx, a.by).dist -
          pointToSegmentDist(rawPt[0], rawPt[1], b.ax, b.ay, b.bx, b.by).dist,
      );
      const refSegs = localSegs
        .slice(0, 120)
        .map((s): readonly [Coord2D, Coord2D] => [[s.ax, s.ay], [s.bx, s.by]]);

      const localVerts = idx.vertexTree
        .search(guideBox)
        .filter(
          (v) =>
            (!v.nodeId || !excludeNodeIds?.has(v.nodeId)) &&
            (!v.edgeId || !excludeEdgeIds?.has(v.edgeId)),
        );
      localVerts.sort(
        (a, b) =>
          dist2D(rawPt[0], rawPt[1], a.x, a.y) - dist2D(rawPt[0], rawPt[1], b.x, b.y),
      );
      const refVerts = localVerts.slice(0, 200).map((v): Coord2D => [v.x, v.y]);
      const guide = computeSmartGuideSnap({
        anchorXy: anchor,
        cursorXy: basePt,
        prevXy: prev,
        referenceSegments: refSegs,
        referenceVertices: refVerts,
        vertexToleranceM: pickTolM,
        alignToleranceM: pickTolM,
        forceOrtho45: false,
      });
      if (guide.kind !== 'free') {
        this.lastAngleRad = (guide.angleDeg * Math.PI) / 180.0;
        return { pt: guide.snappedXy, snap: null, guide, otrack: null, polarOrtho: null };
      }
      this.lastAngleRad = Math.atan2(basePt[1] - anchor[1], basePt[0] - anchor[0]);
      return { pt: basePt, snap: snapHit, guide, otrack: null, polarOrtho: null };
    }

    return { pt: basePt, snap: snapHit, guide: null, otrack: otrackHit, polarOrtho: null };
  }

  private buildLiveHud(
    pt: Coord2D,
    snap: SnapHit | null,
    otrack: OtrackHit | null,
    polarOrtho: PolarOrthoResult | null,
    guide: SmartGuideSnap | null,
  ): LiveCursorHudInfo | null {
    const anchor =
      this.draftPoints.length > 0 ? this.draftPoints[this.draftPoints.length - 1] : null;
    const lengthM = anchor ? dist2D(anchor[0], anchor[1], pt[0], pt[1]) : null;
    const angleDeg =
      anchor && lengthM !== null && lengthM > 1e-9
        ? (((Math.atan2(pt[1] - anchor[1], pt[0] - anchor[0]) * 180) / Math.PI) + 360) % 360
        : null;

    let snapLabel: string | null = null;
    if (this.m2pActive) {
      snapLabel = this.m2pFirstPoint ? 'M2P (punkt 2)' : 'M2P (punkt 1)';
    } else if (snap) {
      snapLabel = snap.labelSv;
    } else if (otrack) {
      snapLabel = otrack.labelSv;
    } else if (polarOrtho && polarOrtho.labelSv) {
      snapLabel = polarOrtho.labelSv;
    } else if (guide && guide.kind !== 'free') {
      snapLabel = guide.label.split(' · ').pop() ?? null;
    }

    let extraLabel: string | null = null;
    if (this.tool === 'measure' && this.lastMeasureResult) {
      const mr = this.lastMeasureResult;
      extraLabel =
        mr.closedAreaM2 > 1e-4
          ? `Tot: ${formatera(mr.totalLengthM, 2)} m · Area: ${formatera(mr.closedAreaM2, 1)} m²`
          : `Tot: ${formatera(mr.totalLengthM, 2)} m`;
    } else if (this.tool === 'arc_3pt' && this.lastArcPreview) {
      extraLabel = `R=${formatera(this.lastArcPreview.radiusM, 2)} m`;
    } else if (this.tool === 'pick_cad') {
      if (this.lastCadPickPreview) {
        const hit = this.lastCadPickPreview;
        const sizeTxt =
          hit.areaM2 !== null
            ? `yta ${formatera(hit.areaM2, 1)} m²`
            : `linje ${formatera(hit.lengthM, 1)} m`;
        extraLabel = `CAD: ${hit.dxfLayer} (${sizeTxt}) — klicka för att hämta`;
      } else if (this.grundkartaFeatures.length === 0) {
        extraLabel = 'Ingen synlig grundkarta / CAD-ritning';
      }
    } else if (this.tool === 'magic_fill' && this.activeLegendMeta) {
      const title = this.activeLegendMeta.title;
      if (this.lastMagicPreview?.ok && this.lastStampInspection) {
        const insp = this.lastStampInspection;
        const areaTxt = `${formatera(insp.cellAreaM2, 1)} m²`;
        const verb =
          insp.predictedAction === 'remove'
            ? `Ta bort ${title}`
            : insp.predictedAction === 'punch_out'
              ? `Ta bort ${title} här`
              : insp.predictedAction === 'combine'
                ? `Kombinera ${insp.underlyingUse?.beteckning ?? ''} + ${title}`
                : insp.predictedAction === 'uncombine'
                  ? `Ta bort ${title} från ${insp.underlyingUse?.beteckning ?? 'ytan'}`
                  : insp.predictedAction === 'replace'
                    ? `Byt till ${title}`
                    : `Lägg till ${title}`;
        const existingCodes = insp.existingEgenskaper
          .map((e) => e.beteckning || formatSymbolTypLabelSv(e.symbolTyp))
          .filter(Boolean);
        const alreadyTxt =
          this.activeLegendMeta.targetLayer === 'egenskapsomrade' && existingCodes.length > 0
            ? ` · har: ${Array.from(new Set(existingCodes)).join(', ')}`
            : insp.underlyingUse?.beteckning
              ? ` · på ${insp.underlyingUse.beteckning}`
              : '';
        const looseTxt =
          this.lastMagicPreview.interiorLooseEnds &&
          this.lastMagicPreview.interiorLooseEnds.length > 0
            ? ' · öppen inre gräns'
            : '';
        extraLabel = insp.formMismatchWarning
          ? `${verb} (${areaTxt}) · ${insp.formMismatchWarning}${looseTxt}`
          : `${verb} (${areaTxt})${alreadyTxt}${looseTxt}`;
      } else {
        extraLabel = 'Ingen avgränsad yta här — rita gräns eller byt till «Rita ny yta»';
      }
    } else if (
      this.tool === 'egenskapslinje' &&
      this.activeLegendMeta &&
      this.legendLineMode === 'edge' &&
      this.hoveredEdgeForLineAttach
    ) {
      extraLabel = `Klicka på gränslinjen för ${this.activeLegendMeta.title}`;
    } else if (this.tool === 'delete' && this.hoveredDeleteTarget) {
      extraLabel = this.hoveredDeleteTarget.label;
    } else if (this.tool === 'pipette') {
      extraLabel = this.hoveredPipetteSummary ?? 'Pipett: klicka på en bestämmelse';
    } else if (this.tool === 'select' && this.hoveredSelectGrip) {
      extraLabel = 'Dra punkt för att flytta — snäpper mot grundkartan';
    } else if (this.tool === 'select' && this.hoveredSelectSummary) {
      extraLabel = this.hoveredSelectSummary;
    }

    if (lengthM === null && !snapLabel && !extraLabel) return null;
    return {
      at: pt,
      lengthM,
      angleDeg,
      snapLabel,
      extraLabel,
    };
  }

  private inspectHoveredObjectsForSelect(rawPt: Coord2D, pickTolM: number): string | null {
    const shorten = (s: string, maxLen: number): string =>
      s.length > maxLen ? `${s.slice(0, maxLen - 1).trimEnd()}…` : s;

    const formatPart = (bet: string, sym: string, form: string, maxFormLen: number): string => {
      const b = bet.replace(/#/g, '').trim();
      const s = formatSymbolTypLabelSv(sym);
      const label = b || s;
      const f = form.trim();
      if (label && f) {
        if (label.toLowerCase() === f.toLowerCase()) return label;
        return `${label} — ${shorten(f, maxFormLen)}`;
      }
      return label || (f ? shorten(f, maxFormLen) : '');
    };

    const parts: string[] = [];
    const seen = new Set<string>();
    const pushPart = (txt: string): void => {
      if (!txt || seen.has(txt)) return;
      seen.add(txt);
      parts.push(txt);
    };

    const faces = getOverlappingFacesAtPoint(this.graph, rawPt);
    const useFaces = faces.filter((f) => f.layer === 'anvandningsomrade');
    const egFaces = faces.filter((f) => f.layer === 'egenskapsomrade');
    const planFaces = faces.filter((f) => f.layer === 'planomrade');
    const stackedCount = useFaces.length + egFaces.length;
    const maxFormLen = stackedCount <= 1 ? 52 : 28;

    for (const f of useFaces) {
      pushPart(formatPart(f.beteckning, f.symbolTyp, f.formulering, maxFormLen));
    }
    for (const f of egFaces) {
      pushPart(formatPart(f.beteckning, f.symbolTyp, f.formulering, maxFormLen));
    }

    const ptId = this.hitTestPoint(rawPt, pickTolM);
    if (ptId) {
      const pt = this.graph.points.get(ptId);
      if (pt) {
        pushPart(
          formatPart(
            String(pt.properties['beteckning'] ?? ''),
            String(pt.properties['symbol_typ'] ?? ''),
            String(pt.properties['formulering'] ?? ''),
            maxFormLen,
          ),
        );
      }
    } else {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (edgeHit) {
        const edge = this.graph.edges.get(edgeHit.edgeId);
        if (edge && edge.roles.includes('egenskapslinje')) {
          const provs = this.graph.getEdgeLineProvisions(edge.id);
          for (const pr of provs) {
            pushPart(
              formatPart(
                String(pr['beteckning'] ?? ''),
                String(pr['symbol_typ'] ?? ''),
                String(pr['formulering'] ?? ''),
                maxFormLen,
              ),
            );
          }
        } else if (edge && edge.roles.includes('administrativ_grans')) {
          pushPart(
            formatPart(
              String(edge.properties['beteckning'] ?? ''),
              '',
              String(edge.properties['anteckning'] ?? edge.properties['formulering'] ?? 'Administrativ gräns'),
              maxFormLen,
            ),
          );
        }
      }
    }

    if (parts.length === 0 && planFaces.length > 0) {
      pushPart('Planområde (utan användning)');
    }
    if (parts.length === 0) return null;
    return shorten(parts.join(' · '), 120);
  }

  private resolveSelectionTarget(rawPt: Coord2D, pickTolM: number): TransformTarget | null {
    const ptId = this.hitTestPoint(rawPt, pickTolM);
    if (ptId) return { kind: 'point', id: ptId };
    const edgeHit = this.hitTestEdge(rawPt, pickTolM);
    if (edgeHit) return { kind: 'edge', id: edgeHit.edgeId };
    const faceId = this.hitTestFace(rawPt, undefined, true);
    if (faceId) return { kind: 'face', id: faceId };
    return null;
  }

  private parseOptVerticalZ(val: unknown): number | null {
    if (val === null || val === undefined || typeof val === 'boolean') return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    if (typeof val === 'string') {
      const t = val.trim();
      if (!t) return null;
      try {
        const n = parseDecimal(t);
        return Number.isFinite(n) ? n : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  public getStackedUseFacesAt(pt: Coord2D): StackedVerticalFaceInfo[] {
    const out: StackedVerticalFaceInfo[] = [];
    for (const face of this.graph.faces.values()) {
      if (face.layer !== 'anvandningsomrade') continue;
      if (!pointInFace2D(pt[0], pt[1], face.outer, face.holes)) continue;
      const minZ = this.parseOptVerticalZ(face.properties['vertikal_avgransning_min']);
      const maxZ = this.parseOptVerticalZ(face.properties['vertikal_avgransning_max']);
      const beteckning =
        String(face.properties['kombinerad_beteckning'] ?? '').trim() ||
        String(face.properties['primar_beteckning'] ?? '').trim();
      out.push({
        id: face.id,
        beteckning,
        minZ,
        maxZ,
        hasVerticalBounds: minZ !== null || maxZ !== null,
      });
    }
    return out.sort((a, b) => {
      const aMax = a.maxZ ?? Infinity;
      const bMax = b.maxZ ?? Infinity;
      if (aMax !== bMax) return bMax - aMax;
      const aMin = a.minZ ?? -Infinity;
      const bMin = b.minZ ?? -Infinity;
      if (aMin !== bMin) return bMin - aMin;
      return a.id.localeCompare(b.id);
    });
  }

  public getOverlappingVerticalUseFacesAtSelection(): readonly StackedVerticalFaceInfo[] {
    if (this.selection?.kind !== 'face') return [];
    const face = this.graph.faces.get(this.selection.id);
    if (!face) return [];
    if (
      this.lastSelectClickPt &&
      pointInFace2D(this.lastSelectClickPt[0], this.lastSelectClickPt[1], face.outer, face.holes)
    ) {
      const atPt = this.getStackedUseFacesAt(this.lastSelectClickPt);
      if (atPt.length > 1) return atPt;
    }
    const overlapping = getOverlappingFacesForFace(this.graph, face.id).filter(
      (s) => s.layer === 'anvandningsomrade',
    );
    if (overlapping.length <= 1) return [];
    const infos: StackedVerticalFaceInfo[] = [];
    for (const ov of overlapping) {
      const f = this.graph.faces.get(ov.id);
      if (!f) continue;
      const minZ = this.parseOptVerticalZ(f.properties['vertikal_avgransning_min']);
      const maxZ = this.parseOptVerticalZ(f.properties['vertikal_avgransning_max']);
      infos.push({
        id: f.id,
        beteckning: ov.beteckning,
        minZ,
        maxZ,
        hasVerticalBounds: minZ !== null || maxZ !== null,
      });
    }
    return infos.sort((a, b) => {
      const aMax = a.maxZ ?? Infinity;
      const bMax = b.maxZ ?? Infinity;
      if (aMax !== bMax) return bMax - aMax;
      const aMin = a.minZ ?? -Infinity;
      const bMin = b.minZ ?? -Infinity;
      if (aMin !== bMin) return bMin - aMin;
      return a.id.localeCompare(b.id);
    });
  }

  private formatVerticalLayerSpan(minZ: number | null, maxZ: number | null): string {
    if (minZ === null && maxZ === null) return 'Markplan';
    const fmt = (n: number): string => (n > 0 ? `+${formatera(n, 1)}` : formatera(n, 1));
    if (minZ !== null && maxZ !== null) return `${fmt(minZ)}..${fmt(maxZ)} m`;
    if (minZ !== null) return `från ${fmt(minZ)} m`;
    return `till ${fmt(maxZ!)} m`;
  }

  public cycleSelectedVerticalLayer(): {
    readonly id: string;
    readonly beteckning: string;
    readonly minZ: number | null;
    readonly maxZ: number | null;
    readonly index: number;
    readonly total: number;
  } | null {
    const stack = this.getOverlappingVerticalUseFacesAtSelection();
    if (stack.length <= 1) return null;
    const curId = this.selection?.kind === 'face' ? this.selection.id : null;
    const curIdx = curId ? stack.findIndex((s) => s.id === curId) : -1;
    const nextIdx = (curIdx + 1) % stack.length;
    const next = stack[nextIdx];
    this.selectedItems = [{ kind: 'face', id: next.id }];
    this.statusMessage = {
      kind: 'info',
      text: `Skikt ${nextIdx + 1}/${stack.length}: ${next.beteckning || 'Användning'} (${this.formatVerticalLayerSpan(next.minZ, next.maxZ)})`,
    };
    this.emit();
    return {
      id: next.id,
      beteckning: next.beteckning,
      minZ: next.minZ,
      maxZ: next.maxZ,
      index: nextIdx,
      total: stack.length,
    };
  }

  private hasProvisionProps(
    layer: 'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'egenskapspunkt',
    props: FeatureProperties,
  ): boolean {
    const hasStr = (k: string): boolean => String(props[k] ?? '').trim().length > 0;
    if (layer === 'anvandningsomrade') {
      return (
        hasStr('katalog_uuid') ||
        hasStr('primar_beteckning') ||
        hasStr('kombinerad_beteckning') ||
        hasStr('formulering')
      );
    }
    return hasStr('katalog_uuid') || hasStr('beteckning') || hasStr('formulering') || hasStr('symbol_typ');
  }

  private extractPickedFromProps(
    targetLayer: 'anvandningsomrade' | 'egenskapsomrade' | 'egenskapslinje' | 'egenskapspunkt',
    sourceKind: 'face' | 'edge' | 'point',
    sourceId: string,
    props: FeatureProperties,
  ): PickedProvisionResult {
    const s = (k: string): string => {
      const v = props[k];
      return v === null || v === undefined ? '' : String(v).trim();
    };
    const sOpt = (k: string): string | null => {
      const t = s(k);
      return t ? t : null;
    };
    const beteckning =
      targetLayer === 'anvandningsomrade'
        ? s('primar_beteckning') || s('kombinerad_beteckning')
        : s('beteckning');
    return {
      targetLayer,
      sourceKind,
      sourceId,
      katalog_uuid: s('katalog_uuid'),
      bestammelsekod: s('bestammelsekod'),
      beteckning,
      formulering: s('formulering'),
      anvandningsform: sOpt('anvandningsform'),
      kategori: sOpt('kategori'),
      symbol_typ: sOpt('symbol_typ'),
      farg_namn: sOpt('farg_namn'),
      parameter_json: sOpt('parameter_json'),
      varde_numeriskt: this.parseOptVerticalZ(props['varde_numeriskt']),
      sekundar_anvandning: sOpt('sekundar_anvandning'),
      sekundar_katalog_uuid: sOpt('sekundar_katalog_uuid'),
      sekundar_grans: Number(props['sekundar_grans'] ?? 0) === 1,
      vertikal_avgransning_min: this.parseOptVerticalZ(props['vertikal_avgransning_min']),
      vertikal_avgransning_max: this.parseOptVerticalZ(props['vertikal_avgransning_max']),
      properties: { ...props },
    };
  }

  public pickProvisionAt(rawPt: Coord2D, pickTolM = 2.5): PickedProvisionResult | null {
    const ptId = this.hitTestPoint(rawPt, pickTolM);
    if (ptId) {
      const pt = this.graph.points.get(ptId);
      if (pt && pt.layer === 'egenskapspunkt' && this.hasProvisionProps('egenskapspunkt', pt.properties)) {
        return this.extractPickedFromProps('egenskapspunkt', 'point', pt.id, pt.properties);
      }
    }

    const edgeHit = this.hitTestEdge(rawPt, pickTolM);
    if (edgeHit) {
      const edge = this.graph.edges.get(edgeHit.edgeId);
      if (edge && edge.roles.includes('egenskapslinje')) {
        const provs = this.graph.getEdgeLineProvisions(edge.id);
        for (const pr of provs) {
          if (this.hasProvisionProps('egenskapslinje', pr)) {
            return this.extractPickedFromProps('egenskapslinje', 'edge', edge.id, pr);
          }
        }
      }
    }

    for (const face of this.graph.faces.values()) {
      if (face.layer !== 'egenskapsomrade') continue;
      if (!pointInFace2D(rawPt[0], rawPt[1], face.outer, face.holes)) continue;
      if (this.hasProvisionProps('egenskapsomrade', face.properties)) {
        return this.extractPickedFromProps('egenskapsomrade', 'face', face.id, face.properties);
      }
    }

    const stackedUse = this.getStackedUseFacesAt(rawPt);
    if (stackedUse.length > 0) {
      const preferredId =
        this.selection?.kind === 'face' && stackedUse.some((s) => s.id === this.selection!.id)
          ? this.selection.id
          : stackedUse[0].id;
      const orderedIds = [
        preferredId,
        ...stackedUse.map((s) => s.id).filter((id) => id !== preferredId),
      ];
      for (const fid of orderedIds) {
        const face = this.graph.faces.get(fid);
        if (face && this.hasProvisionProps('anvandningsomrade', face.properties)) {
          return this.extractPickedFromProps('anvandningsomrade', 'face', face.id, face.properties);
        }
      }
    }

    return null;
  }

  public applySelectedRotation(
    origin: Coord2D,
    angleDeg = this.transformAngleDeg,
    copy = false,
  ): boolean {
    const target =
      this.transformTarget ??
      (this.selection &&
      (this.selection.kind === 'face' ||
        this.selection.kind === 'edge' ||
        this.selection.kind === 'point')
        ? this.selection
        : null);
    if (!target) {
      this.statusMessage = { kind: 'err', text: 'Markera ett objekt att rotera först.' };
      this.emit();
      return false;
    }
    const spec: TransformSpec = { kind: 'rotate', origin, angleDeg, copy };
    return this.recordMutation(`Rotera ${formatera(angleDeg, 1)}°`, () => {
      const tr = transformGraphTarget(this.graph, target, spec);
      if (!tr.ok) {
        this.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte rotera objektet.' };
        return false;
      }
      if (tr.newTarget) {
        this.transformTarget = tr.newTarget;
        this.selection = tr.newTarget;
      }
      this.draftPoints = [];
      this.transformPreview = null;
      this.statusMessage = {
        kind: 'info',
        text: `Roterade objektet ${formatera(angleDeg, 1)}°.`,
      };
      return true;
    });
  }

  // ---------------------------------------------------------------------------
  // Hit testing in graph
  // ---------------------------------------------------------------------------

  private performSelectClick(
    rawPt: Coord2D,
    pickTolM: number,
    modifiers?: PointerModifiers,
  ): void {
    this.statusMessage = null;
    let hit: CadSelection | null = null;
    const ptHit = this.hitTestPoint(rawPt, pickTolM);
    if (ptHit) {
      hit = { kind: 'point', id: ptHit };
    } else {
      const nodeHit = this.hitTestNode(rawPt, pickTolM);
      if (nodeHit) {
        hit = { kind: 'node', id: nodeHit };
      } else {
        const edgeHit = this.hitTestEdge(rawPt, pickTolM);
        if (edgeHit) {
          hit = { kind: 'edge', id: edgeHit.edgeId };
        } else {
          const illLineHit = this.hitTestIllustrationLine(rawPt, pickTolM);
          if (illLineHit) {
            hit = { kind: 'illustration_linje', id: illLineHit };
          } else {
            const faceHit = this.hitTestFace(rawPt, undefined, !modifiers?.shift);
            if (faceHit) hit = { kind: 'face', id: faceHit };
          }
        }
      }
    }
    if (hit?.kind === 'face') {
      this.lastSelectClickPt = [rawPt[0], rawPt[1]];
    } else {
      this.lastSelectClickPt = null;
    }
    if (modifiers?.shift) {
      if (hit) {
        this.toggleSelectionItem(hit);
      } else {
        this.emit();
      }
    } else {
      this.selectedItems = hit ? [hit] : [];
      this.syncSelectionOffsetAfterSelectionChange();
      if (hit?.kind === 'face') {
        const stack = this.getStackedUseFacesAt(rawPt);
        const hitIdx = stack.findIndex((s) => s.id === hit!.id);
        if (stack.length > 1 && hitIdx >= 0) {
          const cur = stack[hitIdx];
          this.statusMessage = {
            kind: 'info',
            text: `Skikt ${hitIdx + 1}/${stack.length}: ${cur.beteckning || 'Användning'} (${this.formatVerticalLayerSpan(cur.minZ, cur.maxZ)})`,
          };
        }
      }
      this.emit();
    }
  }

  public hitTestSelectedGripAt(
    rawPt: Coord2D,
    meterPerPx = 0.25,
    modifiers?: PointerModifiers,
  ): SelectGripTarget | null {
    return this.hitTestSelectedGrip(rawPt, this.pickToleranceM(meterPerPx, modifiers));
  }

  private hitTestSelectedGrip(pt: Coord2D, tolM: number): SelectGripTarget | null {
    if (this.selectedItems.length === 0) return null;
    let best: { target: SelectGripTarget; dist: number; prio: number } | null = null;
    const consider = (target: SelectGripTarget, prio: number): void => {
      const d = dist2D(pt[0], pt[1], target.coord[0], target.coord[1]);
      if (d > tolM) return;
      if (
        !best ||
        d < best.dist - 1e-6 ||
        (Math.abs(d - best.dist) <= 1e-6 && prio < best.prio)
      ) {
        best = { target, dist: d, prio };
      }
    };

    const considerEdgeGrips = (edgeId: string): void => {
      const edge = this.graph.edges.get(edgeId);
      if (!edge) return;
      const poly = this.graph.getEdgePolyline(edgeId);
      if (poly.length < 2) return;
      const fromNode = this.graph.nodes.get(edge.from);
      if (fromNode) {
        consider({ kind: 'node', id: fromNode.id, coord: [fromNode.x, fromNode.y] }, 1);
      }
      const toNode = this.graph.nodes.get(edge.to);
      if (toNode) {
        consider({ kind: 'node', id: toNode.id, coord: [toNode.x, toNode.y] }, 1);
      }
      for (let i = 1; i < poly.length - 1; i++) {
        consider(
          {
            kind: 'edge_vertex',
            id: edge.id,
            vertexIndex: i,
            coord: [poly[i][0], poly[i][1]],
          },
          2,
        );
      }
    };

    for (const item of this.selectedItems) {
      if (item.kind === 'point') {
        const p = this.graph.points.get(item.id);
        if (p) {
          consider({ kind: 'point', id: p.id, coord: [p.x, p.y] }, 0);
        }
      } else if (item.kind === 'node') {
        const n = this.graph.nodes.get(item.id);
        if (n) {
          consider({ kind: 'node', id: n.id, coord: [n.x, n.y] }, 1);
        }
      } else if (item.kind === 'edge') {
        considerEdgeGrips(item.id);
      } else if (item.kind === 'face') {
        const face = this.graph.faces.get(item.id);
        if (face) {
          for (const eid of face.edgeIds) {
            considerEdgeGrips(eid);
          }
        }
      }
    }

    return best ? (best as { target: SelectGripTarget }).target : null;
  }

  private hitTestNode(pt: Coord2D, tolM: number): string | null {
    let bestId: string | null = null;
    let bestD = tolM;
    for (const node of this.graph.nodes.values()) {
      const d = dist2D(pt[0], pt[1], node.x, node.y);
      if (d <= bestD) {
        bestD = d;
        bestId = node.id;
      }
    }
    return bestId;
  }

  private hitTestPoint(pt: Coord2D, tolM: number): string | null {
    let bestId: string | null = null;
    let bestD = tolM;
    for (const p of this.graph.points.values()) {
      const d = dist2D(pt[0], pt[1], p.x, p.y);
      if (d <= bestD) {
        bestD = d;
        bestId = p.id;
      }
    }
    return bestId;
  }

  private hitTestEdge(
    pt: Coord2D,
    tolM: number,
  ): { readonly edgeId: string; readonly segmentIndex: number; readonly vertexIndex: number | null; readonly proj: Coord2D } | null {
    let best: {
      edgeId: string;
      segmentIndex: number;
      vertexIndex: number | null;
      proj: Coord2D;
      dist: number;
    } | null = null;

    for (const edge of this.graph.edges.values()) {
      const poly = this.graph.getEdgePolyline(edge.id);
      let vHit: number | null = null;
      let vDist = tolM;
      for (let i = 0; i < poly.length; i++) {
        const d = dist2D(pt[0], pt[1], poly[i][0], poly[i][1]);
        if (d <= vDist) {
          vDist = d;
          vHit = i;
        }
      }

      for (let i = 0; i < poly.length - 1; i++) {
        const p = pointToSegmentDist(
          pt[0],
          pt[1],
          poly[i][0],
          poly[i][1],
          poly[i + 1][0],
          poly[i + 1][1],
        );
        if (p.dist <= tolM && (!best || p.dist < best.dist)) {
          best = {
            edgeId: edge.id,
            segmentIndex: i,
            vertexIndex: vHit,
            proj: [p.x, p.y],
            dist: p.dist,
          };
        }
      }
    }
    if (!best) return null;
    return {
      edgeId: best.edgeId,
      segmentIndex: best.segmentIndex,
      vertexIndex: best.vertexIndex,
      proj: best.proj,
    };
  }

  private hitTestIllustrationLine(pt: Coord2D, tolM: number): string | null {
    let bestId: string | null = null;
    let bestD = tolM;
    for (const il of this.graph.getIllustrationLines()) {
      for (let i = 0; i < il.coords.length - 1; i++) {
        const p = pointToSegmentDist(
          pt[0],
          pt[1],
          il.coords[i][0],
          il.coords[i][1],
          il.coords[i + 1][0],
          il.coords[i + 1][1],
        );
        if (p.dist <= bestD) {
          bestD = p.dist;
          bestId = il.id;
        }
      }
    }
    return bestId;
  }

  private resolveDeleteTargetAt(rawPt: Coord2D, pickTolM: number): HoveredDeleteTarget | null {
    const ptId = this.hitTestPoint(rawPt, pickTolM);
    if (ptId) {
      const pt = this.graph.points.get(ptId);
      if (pt) {
        const isIllText =
          pt.layer === 'illustration_punkt' &&
          String(pt.properties['typ'] ?? '').toLowerCase() === 'illustration_text';
        const ptName = isIllText
          ? `Illustrationstext «${String(pt.properties['label'] ?? '')}»`
          : String(pt.properties['beteckning'] ?? '').trim() ||
            formatSymbolTypLabelSv(String(pt.properties['symbol_typ'] ?? '')) ||
            'Egenskapspunkt';
        return {
          sel: { kind: 'point', id: ptId },
          label: `Ta bort: ${ptName}`,
          points: [[pt.x, pt.y]],
        };
      }
    }

    const illLineId = this.hitTestIllustrationLine(rawPt, pickTolM);
    if (illLineId) {
      const line = this.graph.getIllustrationLines().find((l) => l.id === illLineId);
      if (line) {
        return {
          sel: { kind: 'illustration_linje', id: illLineId },
          label: 'Ta bort: Illustrationslinje',
          lines: [line.coords],
        };
      }
    }

    const edgeHit = this.hitTestEdge(rawPt, pickTolM);
    if (edgeHit) {
      const edge = this.graph.edges.get(edgeHit.edgeId);
      const poly = this.graph.getEdgePolyline(edgeHit.edgeId);
      if (edge && poly.length >= 2) {
        let edgeName = 'Egenskapsgräns';
        if (edge.roles.includes('egenskapslinje')) {
          const provs = this.graph.getEdgeLineProvisions(edge.id);
          const names = provs
            .map(
              (pr) =>
                String(pr['beteckning'] ?? '').trim() ||
                formatSymbolTypLabelSv(String(pr['symbol_typ'] ?? '')),
            )
            .filter(Boolean);
          edgeName = names.length > 0 ? names.join(' + ') : 'Egenskapslinje';
        } else if (edge.roles.includes('administrativ_grans')) {
          edgeName = 'Administrativ gräns';
        } else if (edge.roles.includes('sekundar_egenskapsgrans')) {
          edgeName = 'Sekundär egenskapsgräns';
        } else if (edge.roles.includes('planomradesgrans')) {
          edgeName = 'Plangräns';
        } else if (edge.roles.includes('anvandningsgrans')) {
          edgeName = 'Användningsgräns';
        }
        return {
          sel: { kind: 'edge', id: edge.id },
          label: `Ta bort: ${edgeName}`,
          lines: [poly],
        };
      }
    }

    const faceId = this.hitTestFace(rawPt);
    if (faceId) {
      const face = this.graph.faces.get(faceId);
      if (face) {
        let faceName = 'Yta';
        if (face.layer === 'anvandningsomrade') {
          const bet =
            String(face.properties['kombinerad_beteckning'] ?? '').trim() ||
            String(face.properties['primar_beteckning'] ?? '').trim();
          faceName = bet ? `Yta ${bet}` : 'Användningsyta';
        } else if (face.layer === 'egenskapsomrade') {
          const sym = formatSymbolTypLabelSv(String(face.properties['symbol_typ'] ?? ''));
          const bet = String(face.properties['beteckning'] ?? '').trim();
          faceName = sym || bet || 'Egenskapsyta';
        } else if (face.layer === 'planomrade') {
          faceName = 'Planområde';
        } else if (face.layer === 'illustration_yta') {
          faceName = 'Illustrationsyta';
        }
        return {
          sel: { kind: 'face', id: face.id },
          label: `Ta bort: ${faceName}`,
          rings: [face.outer, ...face.holes],
        };
      }
    }

    return null;
  }

  private hitTestFace(
    pt: Coord2D,
    preferredLayer?: FaceLayerName,
    cycleIfSelected = false,
  ): string | null {
    if (cycleIfSelected) {
      const anvStack = this.getStackedUseFacesAt(pt);
      const egAtPt = Array.from(this.graph.faces.values()).filter(
        (f) => f.layer === 'egenskapsomrade' && pointInFace2D(pt[0], pt[1], f.outer, f.holes),
      );
      if (preferredLayer === 'anvandningsomrade' && anvStack.length > 0) {
        if (this.selection?.kind === 'face') {
          const curIdx = anvStack.findIndex((s) => s.id === this.selection!.id);
          if (curIdx >= 0 && anvStack.length > 1) {
            return anvStack[(curIdx + 1) % anvStack.length].id;
          }
        }
        return anvStack[0].id;
      }
      if (!preferredLayer && egAtPt.length + anvStack.length > 1) {
        const cycleIds = [...egAtPt.map((f) => f.id), ...anvStack.map((s) => s.id)];
        if (this.selection?.kind === 'face') {
          const curIdx = cycleIds.indexOf(this.selection.id);
          if (curIdx >= 0) {
            return cycleIds[(curIdx + 1) % cycleIds.length];
          }
        }
        return cycleIds[0];
      }
    }

    const order: FaceLayerName[] = preferredLayer
      ? [preferredLayer, 'egenskapsomrade', 'anvandningsomrade', 'planomrade', 'illustration_yta']
      : ['egenskapsomrade', 'anvandningsomrade', 'planomrade', 'illustration_yta'];

    for (const layer of order) {
      for (const face of this.graph.faces.values()) {
        if (face.layer !== layer) continue;
        if (pointInFace2D(pt[0], pt[1], face.outer, face.holes)) {
          return face.id;
        }
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Pointer interaction
  // ---------------------------------------------------------------------------

  public pointerMove(
    rawPt: Coord2D,
    meterPerPx = 0.25,
    modifiers?: PointerModifiers,
  ): void {
    // Area-stamping (magic_fill) and CAD-picking must test the exact cursor position (rawPt),
    // never OSNAP-snapped boundary vertices that could pull the pointer out of narrow cells or CAD lines.
    if (this.tool === 'magic_fill' && !this.activeDrag && !this.altCopyDrag) {
      this.cursorPoint = rawPt;
      this.lastSnapHit = null;
      this.lastSmartGuide = null;
      this.lastOtrackHit = null;
      this.lastPolarOrtho = null;
      this.lastCadPickPreview = null;
      this.hoveredEdgeForLineAttach = null;
      this.lastMagicPreview = previewMagicFill(
        this.graph,
        rawPt,
        this.targetFillLayer,
        this.magicFillGapTolM,
        { boundaryFilter: this.egenskapsBoundaryFilter },
      );
      if (this.activeLegendMeta && this.lastMagicPreview.ok) {
        this.lastStampInspection = inspectCellProvisions(
          this.graph,
          this.lastMagicPreview.outer,
          this.lastMagicPreview.holes,
          this.targetFillLayer,
          this.applyVerticalBoundsToProps(this.defaultFillProps, this.targetFillLayer),
          {
            combineUse:
              this.targetFillLayer === 'anvandningsomrade' &&
              (this.combineUseMode || Boolean(modifiers?.shift)),
          },
        );
      } else {
        this.lastStampInspection = null;
      }
      this.lastLiveHud = this.buildLiveHud(rawPt, null, null, null, null);
      this.emit();
      return;
    }

    if (this.tool === 'pick_cad' && !this.activeDrag && !this.altCopyDrag) {
      this.cursorPoint = rawPt;
      this.lastSnapHit = null;
      this.lastSmartGuide = null;
      this.lastOtrackHit = null;
      this.lastPolarOrtho = null;
      this.lastMagicPreview = null;
      this.lastStampInspection = null;
      this.hoveredEdgeForLineAttach = null;
      const pickTolM = this.pickToleranceM(meterPerPx, modifiers) * 1.4;
      this.lastCadPickPreview = findNearestCadFeature(this.grundkartaFeatures, rawPt, pickTolM);
      if (this.lastCadPickPreview) {
        this.lastPickedCadLayer = this.lastCadPickPreview.dxfLayer;
      }
      this.lastLiveHud = this.buildLiveHud(rawPt, null, null, null, null);
      this.emit();
      return;
    }

    if (this.tool === 'select' && this.pendingSelectGripDrag) {
      const distPx =
        dist2D(
          rawPt[0],
          rawPt[1],
          this.pendingSelectGripDrag.downRawPt[0],
          this.pendingSelectGripDrag.downRawPt[1],
        ) / Math.max(this.pendingSelectGripDrag.meterPerPx, 1e-6);
      if (distPx >= 4) {
        const pending = this.pendingSelectGripDrag;
        this.pendingSelectGripDrag = null;
        this.hoveredSelectGrip = null;
        this.activeDrag = {
          kind: pending.target.kind,
          id: pending.target.id,
          vertexIndex: pending.target.vertexIndex,
          beforeSnap: this.graph.snapshot(),
        };
      }
    }

    const excludeNodes =
      this.activeDrag?.kind === 'node' ? new Set([this.activeDrag.id]) : undefined;
    let excludeEdges: Set<string> | undefined;
    if (this.activeDrag?.kind === 'node') {
      excludeEdges = new Set(
        this.graph.edgesConnectedToNode(this.activeDrag.id).map((e) => e.id),
      );
    } else if (this.activeDrag?.kind === 'edge_vertex') {
      excludeEdges = new Set([this.activeDrag.id]);
    }
    const res = this.resolvePoint(rawPt, meterPerPx, modifiers, excludeEdges, excludeNodes);
    this.rawCursorPoint = [rawPt[0], rawPt[1]];
    this.cursorPoint = res.pt;
    this.lastSnapHit = res.snap;
    this.lastSmartGuide = res.guide;
    this.lastOtrackHit = res.otrack;
    this.lastPolarOrtho = res.polarOrtho;

    if (this.altCopyDrag) {
      this.altCopyDrag.current = res.pt;
      const dx = res.pt[0] - this.altCopyDrag.origin[0];
      const dy = res.pt[1] - this.altCopyDrag.origin[1];
      this.transformPreview = previewTransformedCoords(this.graph, this.altCopyDrag.target, {
        kind: 'translate',
        dx,
        dy,
        copy: true,
      });
      this.lastLiveHud = this.buildLiveHud(res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
      this.emit();
      return;
    }

    if (this.activeDrag) {
      if (this.activeDrag.kind === 'node') {
        this.graph.moveNode(this.activeDrag.id, res.pt[0], res.pt[1]);
      } else if (
        this.activeDrag.kind === 'edge_vertex' &&
        this.activeDrag.vertexIndex !== undefined
      ) {
        this.graph.moveEdgeVertex(
          this.activeDrag.id,
          this.activeDrag.vertexIndex,
          res.pt[0],
          res.pt[1],
        );
      } else if (this.activeDrag.kind === 'point') {
        this.graph.movePointFeature(this.activeDrag.id, res.pt[0], res.pt[1]);
      }
      this.lastLiveHud = this.buildLiveHud(res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
      this.emit();
      return;
    }

    if (this.tool === 'select' && this.pendingSelectGripDrag && !this.activeDrag) {
      this.lastLiveHud = this.buildLiveHud(res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
      this.emit();
      return;
    }

    this.lastCadPickPreview = null;
    this.hoveredEdgeForLineAttach = null;
    this.hoveredSelectSummary = null;
    this.hoveredSelectGrip = null;
    this.hoveredPipetteSummary = null;
    this.hoveredDeleteTarget = null;
    if (this.tool === 'select') {
      if (this.selectionOffsetActive && this.selectionOffsetDirection === 'click') {
        this.refreshSelectionOffsetPreview(rawPt);
      }
      const pickTolM = this.pickToleranceM(meterPerPx, modifiers);
      if (!this.selectionOffsetActive) {
        this.hoveredSelectGrip = this.hitTestSelectedGrip(rawPt, pickTolM);
      }
      this.hoveredSelectSummary = this.hoveredSelectGrip
        ? 'Dra punkt för att flytta — snäpper mot grundkartan'
        : this.inspectHoveredObjectsForSelect(rawPt, pickTolM);
    } else if (this.tool === 'pipette') {
      const pickTolM = this.pickToleranceM(meterPerPx, modifiers);
      const hoveredPick = this.pickProvisionAt(rawPt, pickTolM);
      if (hoveredPick) {
        const lbl =
          hoveredPick.beteckning ||
          formatSymbolTypLabelSv(hoveredPick.symbol_typ ?? '') ||
          hoveredPick.formulering;
        this.hoveredPipetteSummary =
          hoveredPick.formulering && hoveredPick.formulering !== lbl
            ? `Pipett: ${lbl} — ${hoveredPick.formulering}`
            : `Pipett: ${lbl}`;
      }
    } else if (this.tool === 'delete') {
      const pickTolM = this.pickToleranceM(meterPerPx, modifiers);
      this.hoveredDeleteTarget = this.resolveDeleteTargetAt(rawPt, pickTolM);
    } else if (this.tool === 'pick_cad') {
      const pickTolM = this.pickToleranceM(meterPerPx, modifiers) * 1.4;
      this.lastCadPickPreview = findNearestCadFeature(this.grundkartaFeatures, rawPt, pickTolM);
      if (this.lastCadPickPreview) {
        this.lastPickedCadLayer = this.lastCadPickPreview.dxfLayer;
      }
    } else if (this.tool === 'magic_fill') {
      this.lastMagicPreview = previewMagicFill(
        this.graph,
        res.pt,
        this.targetFillLayer,
        this.magicFillGapTolM,
        { boundaryFilter: this.egenskapsBoundaryFilter },
      );
      if (this.activeLegendMeta && this.lastMagicPreview.ok) {
        this.lastStampInspection = inspectCellProvisions(
          this.graph,
          this.lastMagicPreview.outer,
          this.lastMagicPreview.holes,
          this.targetFillLayer,
          this.applyVerticalBoundsToProps(this.defaultFillProps, this.targetFillLayer),
          {
            combineUse:
              this.targetFillLayer === 'anvandningsomrade' &&
              (this.combineUseMode || Boolean(modifiers?.shift)),
          },
        );
      } else {
        this.lastStampInspection = null;
      }
    } else if (
      this.tool === 'egenskapslinje' &&
      this.activeLegendMeta &&
      this.legendLineMode === 'edge'
    ) {
      const pickTolM = this.pickToleranceM(meterPerPx, modifiers) * 1.3;
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      this.hoveredEdgeForLineAttach = edgeHit ? this.graph.getEdgePolyline(edgeHit.edgeId) : null;
    } else if (this.tool === 'rect_3click' && this.draftPoints.length === 2) {
      this.lastRectPreview = buildThreeClickRectangle(
        this.draftPoints[0],
        this.draftPoints[1],
        res.pt,
      );
    } else if (this.tool === 'parallel_offset' && this.offsetSourceEdgeId) {
      const edgePoly = this.graph.getEdgePolyline(this.offsetSourceEdgeId);
      if (edgePoly.length >= 2) {
        try {
          const preview = parallelOffsetPolyline(
            edgePoly,
            this.parallelDistanceM,
            rawPt,
          );
          this.lastOffsetPreview = preview;
          this.lastOffsetPreviews = preview.length >= 2 ? [preview] : [];
        } catch {
          this.lastOffsetPreview = null;
          this.lastOffsetPreviews = [];
        }
      }
    } else if (this.tool === 'measure' && this.draftPoints.length >= 1 && !this.measureLocked) {
      this.lastMeasureResult = measurePath([...this.draftPoints, res.pt]);
    } else if (this.tool === 'arc_3pt') {
      if (this.arcMode === 'arc' && this.draftPoints.length === 2) {
        const arc = buildThreePointArc(this.draftPoints[0], this.draftPoints[1], res.pt);
        this.lastArcPreview = arc.ok ? arc : null;
      } else if (this.arcMode === 'circle' && this.draftPoints.length === 1) {
        const circ = buildCircleFromCenterEdge(this.draftPoints[0], res.pt);
        this.lastArcPreview = circ.ok ? circ : null;
      } else {
        this.lastArcPreview = null;
      }
    } else if (this.tool === 'transform' && this.transformTarget && this.draftPoints.length >= 1) {
      if (this.transformMode === 'move' || this.transformMode === 'copy') {
        const base = this.draftPoints[0];
        this.transformPreview = previewTransformedCoords(this.graph, this.transformTarget, {
          kind: 'translate',
          dx: res.pt[0] - base[0],
          dy: res.pt[1] - base[1],
          copy: this.transformMode === 'copy',
        });
        this.transformMirrorLine = null;
      } else if (this.transformMode === 'mirror') {
        this.transformMirrorLine = [this.draftPoints[0], res.pt];
        this.transformPreview = previewTransformedCoords(this.graph, this.transformTarget, {
          kind: 'mirror',
          lineA: this.draftPoints[0],
          lineB: res.pt,
          copy: this.transformMirrorKeepCopy,
        });
      } else if (this.transformMode === 'rotate') {
        const pivot = this.draftPoints[0];
        const angDeg =
          this.draftPoints.length >= 2
            ? (((Math.atan2(res.pt[1] - pivot[1], res.pt[0] - pivot[0]) -
                Math.atan2(
                  this.draftPoints[1][1] - pivot[1],
                  this.draftPoints[1][0] - pivot[0],
                )) *
                180) /
                Math.PI +
                360) %
              360
            : this.transformAngleDeg;
        this.transformPreview = previewTransformedCoords(this.graph, this.transformTarget, {
          kind: 'rotate',
          origin: pivot,
          angleDeg: angDeg,
        });
        this.transformMirrorLine = null;
      }
    }

    this.lastLiveHud = this.buildLiveHud(res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
    this.emit();
  }

  public pointerDown(
    rawPt: Coord2D,
    meterPerPx = 0.25,
    modifiers?: PointerModifiers,
  ): void {
    const pickTolM = this.pickToleranceM(meterPerPx, modifiers);
    const res = this.resolvePoint(rawPt, meterPerPx, modifiers);
    let pt = res.pt;
    this.cursorPoint = pt;
    this.lastSnapHit = res.snap;
    this.lastSmartGuide = res.guide;
    this.lastOtrackHit = res.otrack;
    this.lastPolarOrtho = res.polarOrtho;

    // 0. AutoCAD M2P one-shot midpoint-between-2-points capture
    if (this.m2pActive) {
      if (!this.m2pFirstPoint) {
        this.m2pFirstPoint = pt;
        this.statusMessage = {
          kind: 'info',
          text: 'M2P: klicka andra referenspunkten för exakt mittpunkt.',
        };
        this.emit();
        return;
      }
      const midHit = computeMidBetweenTwoPoints(this.m2pFirstPoint, pt);
      this.m2pActive = false;
      this.m2pFirstPoint = null;
      pt = midHit.at;
      this.cursorPoint = pt;
      this.lastSnapHit = midHit;
      this.statusMessage = {
        kind: 'info',
        text: `M2P: mittpunkt (${formatera(pt[0], 2)}, ${formatera(pt[1], 2)}).`,
      };
    }

    // 0b. Pipette tool: pick provision from existing face/edge/point
    if (this.tool === 'pipette') {
      const picked = this.pickProvisionAt(rawPt, pickTolM);
      if (!picked) {
        this.statusMessage = {
          kind: 'err',
          text: 'Ingen bestämmelse hittades på klickad plats.',
        };
        this.emit();
        return;
      }
      this.lastPickedProvision = picked;
      const displayLabel =
        picked.beteckning ||
        formatSymbolTypLabelSv(picked.symbol_typ ?? '') ||
        picked.formulering;
      if (this.onProvisionPickedCallback) {
        this.onProvisionPickedCallback(picked);
        if (!this.statusMessage || this.statusMessage.kind !== 'info') {
          this.statusMessage = {
            kind: 'info',
            text: `Hämtade bestämmelse med pipett: ${displayLabel}`,
          };
          this.emit();
        }
      } else {
        this.activateLegendPlacement(
          {
            id: picked.katalog_uuid || picked.beteckning || picked.sourceId,
            title: displayLabel,
            formulering: picked.formulering,
            targetLayer: picked.targetLayer,
            anvandningsform: picked.anvandningsform,
          },
          this.freshFeatureProps(picked.properties),
        );
        if (picked.vertikal_avgransning_min !== null || picked.vertikal_avgransning_max !== null) {
          this.activeVerticalBounds = {
            min: picked.vertikal_avgransning_min,
            max: picked.vertikal_avgransning_max,
          };
        }
        this.statusMessage = {
          kind: 'info',
          text: `Hämtade bestämmelse med pipett: ${displayLabel}`,
        };
        this.emit();
      }
      return;
    }

    // 1. Select / Ctrl+click point edit / Alt+drag copy / direct grip drag
    if (this.tool === 'select') {
      this.rawCursorPoint = [rawPt[0], rawPt[1]];
      if (
        this.selectionOffsetActive &&
        this.selectionOffsetDirection === 'click' &&
        !modifiers?.alt &&
        !modifiers?.ctrl
      ) {
        this.commitDirectionalOffsetFromSelection({ sidePt: rawPt });
        return;
      }

      if (modifiers?.alt) {
        const target = this.resolveSelectionTarget(rawPt, pickTolM);
        if (target) {
          this.selection = target;
          this.altCopyDrag = { target, origin: pt, current: pt };
          this.statusMessage = {
            kind: 'info',
            text: 'Alt-dra kopia: släpp på målposition.',
          };
          this.emit();
          return;
        }
      }

      if (modifiers?.ctrl) {
        const edgeHit = this.hitTestEdge(rawPt, pickTolM);
        if (edgeHit) {
          if (edgeHit.vertexIndex !== null) {
            this.recordMutation('Ta bort hörn', () =>
              this.graph.removeVertexFromEdge(edgeHit.edgeId, edgeHit.vertexIndex!),
            );
          } else {
            this.recordMutation(
              'Lägg till punkt',
              () => this.graph.insertVertexOnEdge(edgeHit.edgeId, pt) !== null,
            );
          }
          return;
        }
      }

      if (!modifiers?.shift && !this.selectionOffsetActive) {
        const grip = this.hitTestSelectedGrip(rawPt, pickTolM);
        if (grip) {
          this.pendingSelectGripDrag = {
            target: grip,
            downRawPt: [rawPt[0], rawPt[1]],
            meterPerPx,
          };
          this.hoveredSelectGrip = grip;
          this.emit();
          return;
        }
      }

      this.performSelectClick(rawPt, pickTolM, modifiers);
      return;
    }

    // 1b. Pick geometry directly from visible Grundkarta / CAD underlay
    if (this.tool === 'pick_cad') {
      this.cursorPoint = rawPt;
      this.lastSnapHit = null;
      this.lastSmartGuide = null;
      this.lastOtrackHit = null;
      this.lastPolarOrtho = null;
      const hit = findNearestCadFeature(this.grundkartaFeatures, rawPt, pickTolM * 1.4);
      if (!hit) {
        this.statusMessage = {
          kind: 'err',
          text:
            this.grundkartaFeatures.length === 0
              ? 'Ingen synlig grundkarta eller CAD-ritning att hämta från. Öppna en DWG/DXF under Steg 1 Underlag eller tänd lager under fliken Lager.'
              : 'Ingen CAD-linje eller yta nära klickpunkten — peka på en kant eller inuti en sluten CAD-yta.',
        };
        this.emit();
        return;
      }
      this.lastPickedCadLayer = hit.dxfLayer;
      const role = this.pickCadTargetRole;
      const roleLabel =
        role === 'planomradesgrans'
          ? 'Plangräns / planområde'
          : role === 'anvandningsgrans'
            ? 'Användningsgräns'
            : role === 'egenskapsgrans'
              ? 'Egenskapsgräns'
              : 'Egenskapslinje';

      this.recordMutation(`Hämta från CAD (${hit.dxfLayer})`, () => {
        if (role === 'planomradesgrans' && hit.kind === 'polygon' && hit.areaM2 !== null && hit.areaM2 > 0.01) {
          const existingPlans = Array.from(this.graph.faces.values()).filter((f) => f.layer === 'planomrade');
          const preserved: FeatureProperties = existingPlans.length > 0 ? { ...existingPlans[0].properties } : {};
          for (const old of existingPlans) this.graph.deleteFace(old.id);
          const fid = this.graph.addFace('planomrade', hit.coords, [...hit.holes], preserved, 'planomradesgrans');
          this.selection = { kind: 'face', id: fid };
          this.statusMessage = {
            kind: 'info',
            text: `Hämtade planområde (${formatera(hit.areaM2, 1)} m²) från CAD-lagret «${hit.dxfLayer}».`,
          };
          return true;
        }
        const ids = this.graph.addEdge(hit.coords, [role], {}, {
          snapTolM: GEOM_TOL_M,
          autoNodeIntersections: true,
        });
        for (const hole of hit.holes) {
          this.graph.addEdge(hole, [role], {}, {
            snapTolM: GEOM_TOL_M,
            autoNodeIntersections: true,
          });
        }
        if (ids.length > 0) {
          this.selection = { kind: 'edge', id: ids[0] };
          this.statusMessage = {
            kind: 'info',
            text: `Hämtade ${roleLabel.toLowerCase()} från CAD-lagret «${hit.dxfLayer}».`,
          };
          return true;
        }
        return false;
      });
      return;
    }

    // 2. Boundary / line drawing tools (plus 1-click edge attach for egenskapslinje)
    if (
      this.tool === 'egenskapslinje' &&
      this.activeLegendMeta &&
      this.legendLineMode === 'edge'
    ) {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM * 1.3);
      if (!edgeHit) {
        this.statusMessage = {
          kind: 'err',
          text: 'Klicka på en befintlig gränslinje (eller byt till «Rita ny linje» ovan).',
        };
        this.emit();
        return;
      }
      const edge = this.graph.edges.get(edgeHit.edgeId);
      if (edge) {
        const meta = this.activeLegendMeta;
        const fresh = this.freshFeatureProps(this.defaultLineProps);
        this.recordMutation(`Uppdatera ${meta.title} på linje`, () => {
          const resToggle = this.graph.toggleEdgeLineProvision(edge.id, fresh);
          if (resToggle.edgeDeleted) {
            this.selectedItems = this.selectedItems.filter(
              (s) => !(s.kind === 'edge' && s.id === edge.id),
            );
            this.statusMessage = {
              kind: 'info',
              text: `Tog bort ${meta.title} från gränslinjen.`,
            };
          } else if (resToggle.action === 'removed') {
            this.statusMessage = {
              kind: 'info',
              text:
                resToggle.remainingCount > 0
                  ? `Tog bort ${meta.title} (${resToggle.remainingCount} kvar på linjen).`
                  : `Tog bort ${meta.title} från gränslinjen.`,
            };
          } else {
            this.selection = { kind: 'edge', id: edge.id };
            this.statusMessage = {
              kind: 'info',
              text:
                resToggle.remainingCount > 1
                  ? `Lade till ${meta.title} längs gränslinjen (${resToggle.remainingCount} st kombinerade).`
                  : `Satte ${meta.title} längs gränslinjen.`,
            };
          }
          return true;
        });
      }
      return;
    }

    if (
      this.tool === 'planomradesgrans' ||
      this.tool === 'anvandningsgrans' ||
      this.tool === 'egenskapsgrans' ||
      this.tool === 'sekundar_egenskapsgrans' ||
      this.tool === 'administrativ_grans' ||
      this.tool === 'egenskapslinje' ||
      this.tool === 'illustration_linje'
    ) {
      const canCloseLoop =
        this.tool !== 'egenskapslinje' &&
        this.tool !== 'illustration_linje' &&
        this.draftPoints.length >= 3 &&
        dist2D(pt[0], pt[1], this.draftPoints[0][0], this.draftPoints[0][1]) <= pickTolM;
      if (canCloseLoop) {
        this.draftPoints.push([this.draftPoints[0][0], this.draftPoints[0][1]]);
        this.confirmDraft();
        return;
      }
      this.appendDraftPoint(pt, res.snap);
      return;
    }

    // 3. Point placement & illustration text
    if (this.tool === 'egenskapspunkt') {
      this.recordMutation('Lägg till punktbestämmelse', () => {
        const id = this.graph.addPointFeature(
          this.targetPointLayer,
          pt[0],
          pt[1],
          this.freshFeatureProps(this.defaultPointProps),
        );
        this.selection = { kind: 'point', id };
        this.statusMessage = { kind: 'info', text: 'Egenskapspunkt placerad.' };
        return true;
      });
      return;
    }

    if (this.tool === 'illustration_text') {
      this.addIllustrationTextAt(pt);
      return;
    }

    // 4. Magic fill / Stamp active provision onto enclosed cell (always uses rawPt, never snapped!)
    if (this.tool === 'magic_fill') {
      const clickPt = rawPt;
      this.cursorPoint = clickPt;
      this.lastSnapHit = null;
      if (this.activeLegendMeta) {
        const meta = this.activeLegendMeta;
        const preview = previewMagicFill(
          this.graph,
          clickPt,
          this.targetFillLayer,
          this.magicFillGapTolM,
          { boundaryFilter: this.egenskapsBoundaryFilter },
        );
        if (!preview.ok) {
          this.lastMagicPreview = preview;
          this.lastStampInspection = null;
          this.lastLiveHud = this.buildLiveHud(clickPt, null, null, null, null);
          this.statusMessage = {
            kind: 'err',
            text:
              preview.openGaps.length > 0
                ? preview.reason
                : 'Ingen sluten yta här — rita gränslinjer först eller byt till «Rita ny yta» ovan.',
          };
          this.emit();
          return;
        }
        this.recordMutation(`Sätt ${meta.title} på yta`, () => {
          const role: BoundaryRole =
            this.targetFillLayer === 'egenskapsomrade' &&
            this.egenskapsBoundaryFilter === 'secondary'
              ? 'sekundar_egenskapsgrans'
              : ROLE_BY_FACE_LAYER[this.targetFillLayer];
          for (const gap of preview.bridgedGaps) {
            this.graph.addEdge([[gap.ax, gap.ay], [gap.bx, gap.by]], [role], {}, {
              snapTolM: GEOM_TOL_M,
              autoNodeIntersections: true,
            });
          }
          const combineUse =
            this.targetFillLayer === 'anvandningsomrade' &&
            (this.combineUseMode || Boolean(modifiers?.shift));
          const applied = applyProvisionToCell(
            this.graph,
            this.targetFillLayer,
            preview.outer,
            preview.holes,
            this.applyVerticalBoundsToProps(
              this.freshFeatureProps(this.defaultFillProps),
              this.targetFillLayer,
            ),
            { toggleIfSame: true, combineUse },
          );
          if (!applied.ok) {
            this.statusMessage = {
              kind: 'err',
              text: applied.warning ?? `Kunde inte uppdatera ${meta.title} på ytan.`,
            };
            return false;
          }
          if (applied.faceId) {
            this.selection = { kind: 'face', id: applied.faceId };
          } else if (this.selection?.kind === 'face' && !this.graph.faces.has(this.selection.id)) {
            this.selection = null;
          }
          const actionText =
            applied.action === 'remove'
              ? `Tog bort ${meta.title} från ytan.`
              : applied.action === 'punch_out'
                ? `Tog bort ${meta.title} från delområdet.`
                : applied.action === 'combine'
                  ? `Kombinerade ytan med ${meta.title}.`
                  : applied.action === 'uncombine'
                    ? `Tog bort ${meta.title} som sekundär användning.`
                    : applied.action === 'replace'
                      ? `Uppdaterade ytan till ${meta.title}.`
                      : `Lade till ${meta.title} på ytan (${formatera(preview.areaM2, 1)} m²).`;
          this.statusMessage = {
            kind: 'info',
            text: applied.warning ? `${actionText} ${applied.warning}` : actionText,
          };
          this.refreshMagicFillPreviewAt(clickPt, Boolean(modifiers?.shift));
          return applied.ok;
        });
        return;
      }

      const resFill = this.commitMagicFillAt(clickPt);
      if (!resFill.ok) {
        this.lastMagicPreview = resFill;
        this.statusMessage = { kind: 'err', text: resFill.reason };
        this.emit();
      } else {
        this.lastMagicPreview = null;
        this.statusMessage = {
          kind: 'info',
          text:
            resFill.bridgedGaps.length > 0
              ? `Fyllde yta (${resFill.bridgedGaps.length} glapp slutna).`
              : 'Yta fylld.',
        };
        this.emit();
      }
      return;
    }

    // 5. Split area with line (forgiving: auto-detects crossed face even if line starts outside)
    if (this.tool === 'split_area') {
      if (this.draftPoints.length === 0) {
        const fid = this.hitTestFace(pt);
        if (fid) {
          this.splitAreaFaceId = fid;
        } else if (this.selection?.kind === 'face') {
          this.splitAreaFaceId = this.selection.id;
        } else {
          this.splitAreaFaceId = null;
        }
      }
      this.draftPoints.push(pt);
      this.statusMessage = {
        kind: 'info',
        text:
          this.draftPoints.length === 1
            ? 'Dela yta: klicka nästa punkt tvärs över ytan och tryck Enter.'
            : 'Dela yta: tryck Enter eller dubbelklicka för att dela ytan.',
      };
      this.emit();
      return;
    }

    // 6. Fill over / Draw new polygon area (supports Följ kant!)
    if (this.tool === 'fill_over') {
      if (
        this.draftPoints.length >= 3 &&
        dist2D(
          pt[0],
          pt[1],
          this.draftPoints[0][0],
          this.draftPoints[0][1],
        ) <= pickTolM
      ) {
        this.draftPoints.push([this.draftPoints[0][0], this.draftPoints[0][1]]);
        this.confirmDraft();
        return;
      }
      this.appendDraftPoint(pt, res.snap);
      return;
    }

    // 7. 3-click rectangle
    if (this.tool === 'rect_3click') {
      this.draftPoints.push(pt);
      if (this.draftPoints.length === 3) {
        const rect = buildThreeClickRectangle(
          this.draftPoints[0],
          this.draftPoints[1],
          this.draftPoints[2],
        );
        this.draftPoints = [];
        this.lastRectPreview = null;
        if (!rect) {
          this.statusMessage = { kind: 'err', text: 'Rektangeln är för smal.' };
          this.emit();
          return;
        }
        const activeTitle = this.activeLegendMeta?.title;
        this.recordMutation(activeTitle ? `Rita ${activeTitle} (rektangel)` : 'Rita rektangel (3 klick)', () => {
          const applied = applyProvisionToCell(
            this.graph,
            this.rectTargetLayer,
            rect,
            [],
            this.applyVerticalBoundsToProps(
              this.freshFeatureProps(this.defaultFillProps),
              this.rectTargetLayer,
            ),
            { toggleIfSame: false },
          );
          if (applied.faceId) {
            this.selection = { kind: 'face', id: applied.faceId };
          }
          const baseText = activeTitle
            ? this.rectTargetLayer === 'anvandningsomrade'
              ? `${activeTitle} ritad som rektangel (eventuella överlapp klippta).`
              : `${activeTitle} ritad som rektangel.`
            : 'Rektangel ritad.';
          this.statusMessage = {
            kind: 'info',
            text: applied.warning ? `${baseText} ${applied.warning}` : baseText,
          };
          return applied.ok;
        });
      } else {
        this.statusMessage = {
          kind: 'info',
          text:
            this.draftPoints.length === 1
              ? 'Rektangel (2/3): klicka andra hörnet längs baslinjen.'
              : 'Rektangel (3/3): klicka bredden för rektangeln.',
        };
        this.emit();
      }
      return;
    }

    // 8. Move vertex
    if (this.tool === 'move_vertex') {
      const ptId = this.hitTestPoint(rawPt, pickTolM);
      if (ptId) {
        this.activeDrag = {
          kind: 'point',
          id: ptId,
          beforeSnap: this.graph.snapshot(),
        };
        this.emit();
        return;
      }
      const nodeId = this.hitTestNode(rawPt, pickTolM);
      if (nodeId) {
        this.activeDrag = {
          kind: 'node',
          id: nodeId,
          beforeSnap: this.graph.snapshot(),
        };
        this.emit();
        return;
      }
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (edgeHit && edgeHit.vertexIndex !== null) {
        this.activeDrag = {
          kind: 'edge_vertex',
          id: edgeHit.edgeId,
          vertexIndex: edgeHit.vertexIndex,
          beforeSnap: this.graph.snapshot(),
        };
        this.emit();
        return;
      }
      this.statusMessage = {
        kind: 'err',
        text: 'Ingen hörnpunkt inom träffavstånd — klicka och dra ett hörn.',
      };
      this.emit();
      return;
    }

    // 9. Add vertex on edge
    if (this.tool === 'add_vertex') {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (edgeHit) {
        this.recordMutation('Lägg till punkt', () => {
          const ok = this.graph.insertVertexOnEdge(edgeHit.edgeId, edgeHit.proj) !== null;
          if (ok) this.statusMessage = { kind: 'info', text: 'Brytpunkt tillagd.' };
          return ok;
        });
      } else {
        this.statusMessage = { kind: 'err', text: 'Ingen kant inom träffavstånd.' };
        this.emit();
      }
      return;
    }

    // 10. Remove vertex
    if (this.tool === 'remove_vertex') {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (edgeHit && edgeHit.vertexIndex !== null) {
        this.recordMutation('Ta bort punkt', () => {
          const ok = this.graph.removeVertexFromEdge(edgeHit.edgeId, edgeHit.vertexIndex!);
          if (ok) this.statusMessage = { kind: 'info', text: 'Brytpunkt borttagen.' };
          return ok;
        });
      } else {
        this.statusMessage = { kind: 'err', text: 'Ingen hörnpunkt inom träffavstånd.' };
        this.emit();
      }
      return;
    }

    // 11. Parallel offset (1st click selects source edge, 2nd click picks side)
    if (this.tool === 'parallel_offset') {
      if (!this.offsetSourceEdgeId) {
        const edgeHit = this.hitTestEdge(rawPt, pickTolM);
        if (!edgeHit) {
          this.statusMessage = { kind: 'err', text: 'Välj en linje att parallellförskjuta.' };
          this.emit();
          return;
        }
        this.offsetSourceEdgeId = edgeHit.edgeId;
        this.statusMessage = {
          kind: 'info',
          text: `Klicka på den sida dit linjen ska förskjutas (${formatera(this.parallelDistanceM, 2)} m).`,
        };
        this.emit();
      } else {
        const srcId = this.offsetSourceEdgeId;
        const srcEdge = this.graph.edges.get(srcId);
        const poly = this.graph.getEdgePolyline(srcId);
        this.offsetSourceEdgeId = null;
        this.lastOffsetPreview = null;
        this.lastOffsetPreviews = [];
        if (!srcEdge || poly.length < 2) return;
        let offsetVerts: Coord2D[] = [];
        try {
          offsetVerts = parallelOffsetPolyline(poly, this.parallelDistanceM, rawPt);
        } catch {
          offsetVerts = [];
        }
        if (offsetVerts.length < 2) {
          this.statusMessage = {
            kind: 'err',
            text: 'Kunde inte parallellförskjuta linjen med valt avstånd.',
          };
          this.emit();
          return;
        }
        this.recordMutation('Parallellförskjutning', () => {
          const ids = this.graph.addEdge(offsetVerts, srcEdge.roles, srcEdge.properties);
          if (ids.length > 0) {
            this.selection = { kind: 'edge', id: ids[0] };
            this.statusMessage = {
              kind: 'info',
              text: `Linje parallellförskjuten ${formatera(this.parallelDistanceM, 2)} m.`,
            };
          }
          return ids.length > 0;
        });
      }
      return;
    }

    // 12. Trim / Extend edge end
    if (this.tool === 'trim_extend') {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (!edgeHit) {
        this.statusMessage = { kind: 'err', text: 'Ingen linje nära klickpunkten.' };
        this.emit();
        return;
      }
      const poly = this.graph.getEdgePolyline(edgeHit.edgeId);
      const dStart = dist2D(rawPt[0], rawPt[1], poly[0][0], poly[0][1]);
      const dEnd = dist2D(
        rawPt[0],
        rawPt[1],
        poly[poly.length - 1][0],
        poly[poly.length - 1][1],
      );
      const end: 'start' | 'end' = dStart <= dEnd ? 'start' : 'end';
      const ok = this.recordMutation('Trimma / Förläng', () => {
        const tr = trimOrExtendEdge(this.graph, edgeHit.edgeId, end);
        if (!tr.ok) {
          this.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte trimma/förlänga.' };
          return false;
        }
        this.statusMessage = { kind: 'info', text: 'Linje trimmad/förlängd.' };
        return true;
      });
      if (!ok) this.emit();
      return;
    }

    // 13. Split edge at point
    if (this.tool === 'split_edge') {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (!edgeHit) {
        this.statusMessage = { kind: 'err', text: 'Ingen linje att dela här.' };
        this.emit();
        return;
      }
      this.recordMutation('Dela linje', () => {
        const sp = splitEdgeAtPoint(this.graph, edgeHit.edgeId, pt, pickTolM);
        return sp !== null && sp.edgeIds.length >= 2;
      });
      return;
    }

    // 14. Measure tool (non-mutating length, bearing, closed area)
    if (this.tool === 'measure') {
      if (this.measureLocked) {
        this.draftPoints = [];
        this.measureLocked = false;
      }
      this.draftPoints.push(pt);
      const mr = measurePath(this.draftPoints);
      this.lastMeasureResult = mr;
      if (this.draftPoints.length === 1) {
        this.statusMessage = {
          kind: 'info',
          text: 'Mät: klicka nästa punkt (Enter avslutar mätning, Esc rensar).',
        };
      } else {
        const areaText =
          mr.closedAreaM2 > 1e-4 ? ` · Sluten area: ${formatera(mr.closedAreaM2, 1)} m²` : '';
        this.statusMessage = {
          kind: 'info',
          text: `Sträcka: ${formatera(mr.lastSegmentLengthM, 2)} m · Totalt: ${formatera(mr.totalLengthM, 2)} m · Bäring: ${formatera(mr.lastBearingDeg, 1)}°${areaText}`,
        };
      }
      this.emit();
      return;
    }

    // 15. 3-Point Arc / Circle tool
    if (this.tool === 'arc_3pt') {
      this.draftPoints.push(pt);
      if (this.arcMode === 'circle') {
        if (this.draftPoints.length === 1) {
          this.statusMessage = {
            kind: 'info',
            text: 'Cirkel: klicka punkt på periferin (radie).',
          };
          this.emit();
        } else if (this.draftPoints.length >= 2) {
          const circ = buildCircleFromCenterEdge(this.draftPoints[0], this.draftPoints[1]);
          this.draftPoints = [];
          this.lastArcPreview = null;
          if (!circ.ok) {
            this.statusMessage = { kind: 'err', text: circ.error };
            this.emit();
            return;
          }
          this.recordMutation('Rita cirkel', () => {
            const ids = this.graph.addEdge(circ.points, [this.arcTargetRole], circ.metadata, {
              snapTolM: GEOM_TOL_M,
              autoNodeIntersections: true,
            });
            if (ids.length > 0) this.selection = { kind: 'edge', id: ids[0] };
            this.statusMessage = {
              kind: 'info',
              text: `Cirkel ritad (R=${formatera(circ.radiusM, 2)} m, pilhöjd ${formatera(circ.maxSagittaM * 1000, 1)} mm).`,
            };
            return ids.length > 0;
          });
        }
      } else {
        if (this.draftPoints.length === 1) {
          this.statusMessage = {
            kind: 'info',
            text: '3-punktsbåge: klicka mellankurvpunkt (punkt 2 av 3).',
          };
          this.emit();
        } else if (this.draftPoints.length === 2) {
          this.statusMessage = {
            kind: 'info',
            text: '3-punktsbåge: klicka slutpunkt (punkt 3 av 3).',
          };
          this.emit();
        } else if (this.draftPoints.length >= 3) {
          const arc = buildThreePointArc(
            this.draftPoints[0],
            this.draftPoints[1],
            this.draftPoints[2],
          );
          this.draftPoints = [];
          this.lastArcPreview = null;
          if (!arc.ok) {
            this.statusMessage = { kind: 'err', text: arc.error };
            this.emit();
            return;
          }
          this.recordMutation('Rita 3-punktsbåge', () => {
            const ids = this.graph.addEdge(arc.points, [this.arcTargetRole], arc.metadata, {
              snapTolM: GEOM_TOL_M,
              autoNodeIntersections: true,
            });
            if (ids.length > 0) this.selection = { kind: 'edge', id: ids[0] };
            this.statusMessage = {
              kind: 'info',
              text: `Båge ritad (R=${formatera(arc.radiusM, 2)} m, pilhöjd ${formatera(arc.maxSagittaM * 1000, 1)} mm).`,
            };
            return ids.length > 0;
          });
        }
      }
      return;
    }

    // 16. Fillet (R = 0 sharp join or R > 0 circular arc)
    if (this.tool === 'fillet') {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (!edgeHit) {
        this.statusMessage = { kind: 'err', text: 'Välj en kantlinje att avrunda/hörnkoppla.' };
        this.emit();
        return;
      }
      if (!this.filletFirstEdge) {
        this.filletFirstEdge = { id: edgeHit.edgeId, pick: rawPt };
        this.selection = { kind: 'edge', id: edgeHit.edgeId };
        this.statusMessage = {
          kind: 'info',
          text:
            this.filletRadiusM <= 1e-9
              ? 'Hörnkoppla (R=0 m): välj andra kanten.'
              : `Avrunda (R=${formatera(this.filletRadiusM, 2)} m): välj andra kanten.`,
        };
        this.emit();
      } else {
        const first = this.filletFirstEdge;
        this.filletFirstEdge = null;
        const r = this.filletRadiusM;
        const ok = this.recordMutation(
          r <= 1e-9 ? 'Hörnkoppla (R=0)' : `Avrunda (R=${formatera(r, 2)} m)`,
          () => {
            const resF = filletEdges(this.graph, first.id, edgeHit.edgeId, r, {
              pickA: first.pick,
              pickB: rawPt,
            });
            if (!resF.ok) {
              this.statusMessage = { kind: 'err', text: resF.message ?? 'Kunde inte avrunda.' };
              return false;
            }
            this.statusMessage = {
              kind: 'info',
              text:
                r <= 1e-9
                  ? 'Kanterna hörnkopplades skarpt (R=0 m).'
                  : `Hörn avrundat med R=${formatera(r, 2)} m.`,
            };
            return true;
          },
        );
        if (!ok) this.emit();
      }
      return;
    }

    // 17. Chamfer (D bevel)
    if (this.tool === 'chamfer') {
      const edgeHit = this.hitTestEdge(rawPt, pickTolM);
      if (!edgeHit) {
        this.statusMessage = { kind: 'err', text: 'Välj en kantlinje att avfasa.' };
        this.emit();
        return;
      }
      if (!this.chamferFirstEdge) {
        this.chamferFirstEdge = { id: edgeHit.edgeId, pick: rawPt };
        this.selection = { kind: 'edge', id: edgeHit.edgeId };
        this.statusMessage = {
          kind: 'info',
          text: `Avfasa (D=${formatera(this.chamferDistanceM, 2)} m): välj andra kanten.`,
        };
        this.emit();
      } else {
        const first = this.chamferFirstEdge;
        this.chamferFirstEdge = null;
        const d = this.chamferDistanceM;
        const ok = this.recordMutation(`Avfasa (D=${formatera(d, 2)} m)`, () => {
          const resC = chamferEdges(this.graph, first.id, edgeHit.edgeId, d, d, {
            pickA: first.pick,
            pickB: rawPt,
          });
          if (!resC.ok) {
            this.statusMessage = { kind: 'err', text: resC.message ?? 'Kunde inte avfasa.' };
            return false;
          }
          this.statusMessage = {
            kind: 'info',
            text: `Hörn avfasat med D=${formatera(d, 2)} m.`,
          };
          return true;
        });
        if (!ok) this.emit();
      }
      return;
    }

    // 18. Merge adjacent areas (Illustrator Pathfinder / Shape Builder)
    if (this.tool === 'merge_areas') {
      const faceId = this.hitTestFace(rawPt);
      if (!faceId) {
        this.statusMessage = { kind: 'err', text: 'Klicka inuti en yta att slå ihop.' };
        this.emit();
        return;
      }
      if (!this.mergeFirstFaceId) {
        this.mergeFirstFaceId = faceId;
        this.selection = { kind: 'face', id: faceId };
        this.statusMessage = {
          kind: 'info',
          text: 'Slå ihop ytor: klicka på angränsande yta i samma lager.',
        };
        this.emit();
      } else {
        const firstId = this.mergeFirstFaceId;
        this.mergeFirstFaceId = null;
        const ok = this.recordMutation('Slå ihop ytor', () => {
          const resM = mergeAdjacentFaces(this.graph, firstId, faceId);
          if (!resM.ok) {
            this.statusMessage = { kind: 'err', text: resM.message ?? 'Kunde inte slå ihop ytor.' };
            return false;
          }
          if (resM.mergedFaceId) {
            this.selection = { kind: 'face', id: resM.mergedFaceId };
          }
          this.statusMessage = {
            kind: 'info',
            text: `Ytor ihopslagna (${formatera(resM.areaM2 ?? 0, 1)} m²).`,
          };
          return true;
        });
        if (!ok) this.emit();
      }
      return;
    }

    // 19. Transform (Move / Copy / Rotate / Mirror)
    if (this.tool === 'transform') {
      if (!this.transformTarget) {
        const picked = this.resolveSelectionTarget(rawPt, pickTolM);
        if (!picked) {
          this.statusMessage = {
            kind: 'err',
            text: 'Klicka på en yta, linje eller punkt att transformera.',
          };
          this.emit();
          return;
        }
        this.transformTarget = picked;
        this.selection = picked;
        this.draftPoints = [];
        this.statusMessage = {
          kind: 'info',
          text:
            this.transformMode === 'rotate'
              ? `Rotera (${formatera(this.transformAngleDeg, 1)}°): klicka rotationscentrum.`
              : this.transformMode === 'mirror'
                ? 'Spegla: klicka första punkten på speglingslinjen.'
                : `${this.transformMode === 'copy' ? 'Kopiera' : 'Flytta'}: klicka baspunkt.`,
        };
        this.emit();
        return;
      }

      if (this.transformMode === 'move' || this.transformMode === 'copy') {
        this.draftPoints.push(pt);
        if (this.draftPoints.length === 1) {
          this.statusMessage = {
            kind: 'info',
            text: `${this.transformMode === 'copy' ? 'Kopiera' : 'Flytta'}: klicka målposition.`,
          };
          this.emit();
        } else {
          const target = this.transformTarget;
          const base = this.draftPoints[0];
          const dest = this.draftPoints[1];
          const isCopy = this.transformMode === 'copy';
          this.draftPoints = [];
          this.transformPreview = null;
          const ok = this.recordMutation(isCopy ? 'Kopiera objekt' : 'Flytta objekt', () => {
            const tr = transformGraphTarget(this.graph, target, {
              kind: 'translate',
              dx: dest[0] - base[0],
              dy: dest[1] - base[1],
              copy: isCopy,
            });
            if (!tr.ok) {
              this.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte flytta objekt.' };
              return false;
            }
            if (tr.newTarget) {
              this.transformTarget = tr.newTarget;
              this.selection = tr.newTarget;
            }
            this.statusMessage = {
              kind: 'info',
              text: isCopy ? 'Objekt kopierat.' : 'Objekt flyttat.',
            };
            return true;
          });
          if (!ok) this.emit();
        }
        return;
      }

      if (this.transformMode === 'rotate') {
        // Click pivot -> immediately rotate by exact transformAngleDeg
        this.applySelectedRotation(pt, this.transformAngleDeg, false);
        return;
      }

      if (this.transformMode === 'mirror') {
        this.draftPoints.push(pt);
        if (this.draftPoints.length === 1) {
          this.statusMessage = {
            kind: 'info',
            text: 'Spegla: klicka andra punkten på speglingslinjen.',
          };
          this.emit();
        } else {
          const target = this.transformTarget;
          const lineA = this.draftPoints[0];
          const lineB = this.draftPoints[1];
          const keepCopy = this.transformMirrorKeepCopy;
          this.draftPoints = [];
          this.transformPreview = null;
          this.transformMirrorLine = null;
          const ok = this.recordMutation(keepCopy ? 'Spegla (kopia)' : 'Spegla objekt', () => {
            const tr = transformGraphTarget(this.graph, target, {
              kind: 'mirror',
              lineA,
              lineB,
              copy: keepCopy,
            });
            if (!tr.ok) {
              this.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte spegla objekt.' };
              return false;
            }
            if (tr.newTarget) {
              this.transformTarget = tr.newTarget;
              this.selection = tr.newTarget;
            }
            this.statusMessage = { kind: 'info', text: 'Objekt speglat.' };
            return true;
          });
          if (!ok) this.emit();
        }
        return;
      }
    }

    // 20. Delete (uses deleteSelectionWithCleanup for orphan edge cleanup)
    if (this.tool === 'delete') {
      const target = this.resolveDeleteTargetAt(rawPt, pickTolM);
      if (target) {
        this.hoveredDeleteTarget = null;
        this.recordMutation(target.label, () => {
          const resDel = deleteSelectionWithCleanup(this.graph, [target.sel as GraphSelectionTarget]);
          if (resDel.deletedCount > 0) {
            this.selectedItems = this.selectedItems.filter(
              (s) => !(s.kind === target.sel.kind && s.id === target.sel.id),
            );
            this.statusMessage = {
              kind: 'info',
              text:
                resDel.removedEdgeIds.length > 0
                  ? `${target.label.replace(/^Ta bort:\s*/, '')} borttagen (${resDel.removedEdgeIds.length} överblivna gränser städade).`
                  : `${target.label.replace(/^Ta bort:\s*/, '')} borttagen.`,
            };
          }
          return resDel.deletedCount > 0;
        });
        return;
      }
      this.statusMessage = { kind: 'err', text: 'Inget objekt inom träffavstånd att ta bort.' };
      this.emit();
    }
  }

  public pointerUp(
    rawPt: Coord2D,
    meterPerPx = 0.25,
    modifiers?: PointerModifiers,
  ): void {
    if (this.altCopyDrag) {
      const drag = this.altCopyDrag;
      this.altCopyDrag = null;
      this.transformPreview = null;
      const res = this.resolvePoint(rawPt, meterPerPx, modifiers);
      const dx = res.pt[0] - drag.origin[0];
      const dy = res.pt[1] - drag.origin[1];
      if (Math.hypot(dx, dy) > 1e-4) {
        this.recordMutation('Kopiera (Alt-dra)', () => {
          const tr = transformGraphTarget(this.graph, drag.target, {
            kind: 'translate',
            dx,
            dy,
            copy: true,
          });
          if (tr.ok && tr.newTarget) {
            this.selection = tr.newTarget;
          }
          return tr.ok;
        });
      }
      this.emit();
      return;
    }

    if (this.pendingSelectGripDrag) {
      const pending = this.pendingSelectGripDrag;
      this.pendingSelectGripDrag = null;
      this.hoveredSelectGrip = null;
      const pickTolM = this.pickToleranceM(pending.meterPerPx, modifiers);
      this.performSelectClick(pending.downRawPt, pickTolM, modifiers);
      return;
    }

    if (!this.activeDrag) return;
    const before = this.activeDrag.beforeSnap;
    const after = this.graph.snapshot();
    this.activeDrag = null;
    const changed = JSON.stringify(before) !== JSON.stringify(after);
    if (changed) {
      this.pushHistory({ label: 'Flytta hörn', before, after });
      this.statusMessage = { kind: 'info', text: 'Hörn flyttat.' };
    }
    this.emit();
  }

  private appendDraftPoint(pt: Coord2D, snap: SnapHit | null): void {
    if (this.followEdge && this.draftPoints.length > 0 && snap) {
      const prev = this.draftPoints[this.draftPoints.length - 1];
      if (snap.target.edgeId && snap.target.source === 'graph') {
        const edgePoly = this.graph.getEdgePolyline(snap.target.edgeId);
        const followed = followEdgePath(edgePoly, false, prev, pt, 0.25);
        if (followed && followed.length > 0) {
          for (const fp of followed) {
            this.draftPoints.push(fp);
          }
          this.emit();
          return;
        }
      } else if (snap.target.source === 'grundkarta' && snap.target.sourcePolyline) {
        const followed = followEdgePath(
          snap.target.sourcePolyline,
          Boolean(snap.target.sourceClosed),
          prev,
          pt,
          0.25,
        );
        if (followed && followed.length > 0) {
          for (const fp of followed) {
            this.draftPoints.push(fp);
          }
          this.emit();
          return;
        }
      }
    }
    this.draftPoints.push(pt);
    this.emit();
  }

  public commitMagicFillAt(
    pt: Coord2D,
    properties: FeatureProperties = this.defaultFillProps,
    gapTolOverrideM?: number,
  ): MagicFillCommitResult {
    let result: MagicFillCommitResult = {
      ok: false,
      targetLayer: this.targetFillLayer,
      reason: 'Kunde inte fylla yta.',
      openGaps: [],
      looseEnds: [],
    };
    const tol = gapTolOverrideM ?? this.magicFillGapTolM;
    const useSmartApply =
      Boolean(this.activeLegendMeta) || this.targetFillLayer === 'anvandningsomrade';
    this.recordMutation(
      this.activeLegendMeta
        ? `Sätt ${this.activeLegendMeta.title} på yta`
        : `Fyll yta (${this.targetFillLayer})`,
      () => {
        if (useSmartApply) {
          const preview = previewMagicFill(this.graph, pt, this.targetFillLayer, tol, {
            boundaryFilter: this.egenskapsBoundaryFilter,
          });
          if (!preview.ok) {
            result = preview;
            return false;
          }
          const role: BoundaryRole =
            this.targetFillLayer === 'egenskapsomrade' &&
            this.egenskapsBoundaryFilter === 'secondary'
              ? 'sekundar_egenskapsgrans'
              : ROLE_BY_FACE_LAYER[this.targetFillLayer];
          for (const gap of preview.bridgedGaps) {
            this.graph.addEdge([[gap.ax, gap.ay], [gap.bx, gap.by]], [role], {}, {
              snapTolM: GEOM_TOL_M,
              autoNodeIntersections: true,
            });
          }
          const applied = applyProvisionToCell(
            this.graph,
            this.targetFillLayer,
            preview.outer,
            preview.holes,
            this.applyVerticalBoundsToProps(
              this.freshFeatureProps(properties),
              this.targetFillLayer,
            ),
            { toggleIfSame: Boolean(this.activeLegendMeta) },
          );
          if (!applied.ok) return false;
          if (applied.faceId) {
            this.selection = { kind: 'face', id: applied.faceId };
          }
          result = {
            ok: true,
            faceId: applied.faceId ?? '',
            bridgedGaps: preview.bridgedGaps,
            areaM2: preview.areaM2,
          };
          return true;
        }
        const committed = commitMagicFill(
          this.graph,
          pt,
          this.targetFillLayer,
          this.applyVerticalBoundsToProps(
            this.freshFeatureProps(properties),
            this.targetFillLayer,
          ),
          tol,
          true,
          { boundaryFilter: this.egenskapsBoundaryFilter },
        );
        result = committed;
        if (!committed.ok) return false;
        this.selection = { kind: 'face', id: committed.faceId };
        return true;
      },
    );
    return result;
  }

  public submitNumericInput(
    rawInput: string,
    _meterPerPx = 0.25,
  ): { readonly ok: boolean; readonly message?: string } {
    if (rawInput.trim().toLowerCase() === 'm2p') {
      this.startM2p();
      return { ok: true, message: 'M2P aktiverat: klicka två referenspunkter.' };
    }
    const anchor =
      this.draftPoints.length > 0 ? this.draftPoints[this.draftPoints.length - 1] : null;
    const parsed = parseCadNumericInput(rawInput, anchor, this.lastAngleRad, this.angleUnit);
    if (!parsed.ok) {
      this.statusMessage = { kind: 'err', text: parsed.error };
      this.emit();
      return { ok: false, message: parsed.error };
    }

    if (this.tool === 'magic_fill' && this.activeLegendMeta) {
      // Typing coordinates while an area provision is active smoothly switches to polygon drawing
      this.legendAreaMode = 'polygon';
      this.fillOverClipsSameLayer = this.activeLegendMeta.targetLayer === 'anvandningsomrade';
      this.tool = 'fill_over';
      this.lastMagicPreview = null;
      this.lastStampInspection = null;
    }

    if (
      this.tool === 'planomradesgrans' ||
      this.tool === 'anvandningsgrans' ||
      this.tool === 'egenskapsgrans' ||
      this.tool === 'sekundar_egenskapsgrans' ||
      this.tool === 'administrativ_grans' ||
      this.tool === 'egenskapslinje' ||
      this.tool === 'illustration_linje' ||
      this.tool === 'split_area' ||
      this.tool === 'fill_over' ||
      this.tool === 'rect_3click' ||
      this.tool === 'measure' ||
      this.tool === 'arc_3pt'
    ) {
      if (anchor) {
        this.lastAngleRad = Math.atan2(
          parsed.point[1] - anchor[1],
          parsed.point[0] - anchor[0],
        );
      }
      this.draftPoints.push(parsed.point);
      if (this.tool === 'measure') {
        this.lastMeasureResult = measurePath(this.draftPoints);
      } else if (this.tool === 'arc_3pt') {
        if (this.arcMode === 'circle' && this.draftPoints.length === 2) {
          const circ = buildCircleFromCenterEdge(this.draftPoints[0], this.draftPoints[1]);
          this.draftPoints = [];
          this.lastArcPreview = null;
          if (circ.ok) {
            this.recordMutation('Rita cirkel (numeriskt)', () => {
              const ids = this.graph.addEdge(circ.points, [this.arcTargetRole], circ.metadata);
              if (ids.length > 0) this.selection = { kind: 'edge', id: ids[0] };
              this.statusMessage = {
                kind: 'info',
                text: `Cirkel ritad (R=${formatera(circ.radiusM, 2)} m, pilhöjd ${formatera(circ.maxSagittaM * 1000, 1)} mm).`,
              };
              return ids.length > 0;
            });
            return { ok: true, message: this.statusMessage?.text };
          }
        } else if (this.arcMode === 'arc' && this.draftPoints.length === 3) {
          const arc = buildThreePointArc(
            this.draftPoints[0],
            this.draftPoints[1],
            this.draftPoints[2],
          );
          this.draftPoints = [];
          this.lastArcPreview = null;
          if (arc.ok) {
            this.recordMutation('Rita 3-punktsbåge (numeriskt)', () => {
              const ids = this.graph.addEdge(arc.points, [this.arcTargetRole], arc.metadata);
              if (ids.length > 0) this.selection = { kind: 'edge', id: ids[0] };
              this.statusMessage = {
                kind: 'info',
                text: `Båge ritad (R=${formatera(arc.radiusM, 2)} m, pilhöjd ${formatera(arc.maxSagittaM * 1000, 1)} mm).`,
              };
              return ids.length > 0;
            });
            return { ok: true, message: this.statusMessage?.text };
          }
        }
      } else if (this.tool === 'rect_3click' && this.draftPoints.length === 3) {
        const rect = buildThreeClickRectangle(
          this.draftPoints[0],
          this.draftPoints[1],
          this.draftPoints[2],
        );
        this.draftPoints = [];
        this.lastRectPreview = null;
        if (rect) {
          const activeTitle = this.activeLegendMeta?.title;
          this.recordMutation(
            activeTitle ? `Rita ${activeTitle} (rektangel)` : 'Rita rektangel (numeriskt)',
            () => {
              const applied = applyProvisionToCell(
                this.graph,
                this.rectTargetLayer,
                rect,
                [],
                this.applyVerticalBoundsToProps(
                  this.freshFeatureProps(this.defaultFillProps),
                  this.rectTargetLayer,
                ),
                { toggleIfSame: false },
              );
              if (applied.faceId) {
                this.selection = { kind: 'face', id: applied.faceId };
              }
              return applied.ok;
            },
          );
        }
      }
      this.statusMessage = { kind: 'info', text: parsed.description };
      this.emit();
      return { ok: true, message: parsed.description };
    }

    if (this.tool === 'egenskapspunkt') {
      this.recordMutation('Lägg till punkt (numeriskt)', () => {
        const id = this.graph.addPointFeature(
          this.targetPointLayer,
          parsed.point[0],
          parsed.point[1],
          this.freshFeatureProps(this.defaultPointProps),
        );
        this.selection = { kind: 'point', id };
        return true;
      });
      return { ok: true, message: parsed.description };
    }

    if (this.tool === 'illustration_text') {
      this.addIllustrationTextAt(parsed.point);
      return { ok: true, message: parsed.description };
    }

    this.statusMessage = { kind: 'info', text: parsed.description };
    this.emit();
    return { ok: true, message: parsed.description };
  }

  public confirmDraft(): boolean {
    if (this.tool === 'planomradesgrans' && this.draftPoints.length >= 2) {
      const pts = [...this.draftPoints];
      this.draftPoints = [];
      const closed = pts.length >= 3 ? ensureClosedRing(pts) : pts;
      const areaM2 = closed.length >= 4 ? Math.abs(signedRingArea(closed)) : 0;

      if (closed.length >= 4 && areaM2 > 0.01) {
        return this.recordMutation('Rita plangräns (planområde)', () => {
          // Preserve existing planomrade metadata properties if replacing an existing planomrade
          const existingPlanFaces = Array.from(this.graph.faces.values()).filter(
            (f) => f.layer === 'planomrade',
          );
          const preservedProps: FeatureProperties =
            existingPlanFaces.length > 0
              ? { ...existingPlanFaces[0].properties }
              : { ...this.defaultFillProps };
          for (const oldPlan of existingPlanFaces) {
            this.graph.deleteFace(oldPlan.id);
          }
          const fid = this.graph.addFace(
            'planomrade',
            closed,
            [],
            preservedProps,
            'planomradesgrans',
          );
          this.selection = { kind: 'face', id: fid };
          this.statusMessage = {
            kind: 'info',
            text: `Plangräns / planområde ritad (${formatera(areaM2, 1)} m²).`,
          };
          return true;
        });
      }

      return this.recordMutation('Rita Plangräns', () => {
        const ids = this.graph.addEdge(pts, ['planomradesgrans'], {}, {
          snapTolM: GEOM_TOL_M,
          autoNodeIntersections: true,
        });
        if (ids.length > 0) {
          this.selection = { kind: 'edge', id: ids[0] };
          this.statusMessage = { kind: 'info', text: 'Plangränslinje ritad.' };
        }
        return ids.length > 0;
      });
    }

    if (
      (this.tool === 'anvandningsgrans' ||
        this.tool === 'egenskapsgrans' ||
        this.tool === 'sekundar_egenskapsgrans' ||
        this.tool === 'administrativ_grans' ||
        this.tool === 'egenskapslinje') &&
      this.draftPoints.length >= 2
    ) {
      const pts = [...this.draftPoints];
      this.draftPoints = [];
      const role: BoundaryRole = this.tool;
      const props =
        this.tool === 'egenskapslinje'
          ? this.freshFeatureProps(this.defaultLineProps)
          : this.tool === 'administrativ_grans'
            ? this.freshFeatureProps(this.defaultAdminLineProps)
            : {};
      const toolLabel = CAD_TOOL_LABELS_SV[this.tool];
      return this.recordMutation(`Rita ${toolLabel}`, () => {
        const ids = this.graph.addEdge(pts, [role], props, {
          snapTolM: GEOM_TOL_M,
          autoNodeIntersections: true,
        });
        if (ids.length > 0) {
          this.selection = { kind: 'edge', id: ids[0] };
          this.statusMessage = {
            kind: 'info',
            text:
              this.tool === 'egenskapslinje'
                ? 'Egenskapslinje ritad.'
                : this.tool === 'administrativ_grans'
                  ? 'Administrativ gräns ritad.'
                  : `${toolLabel} ritad — använd «Fyll yta» för att fylla slutna områden.`,
          };
        }
        return ids.length > 0;
      });
    }

    if (this.tool === 'illustration_linje' && this.draftPoints.length >= 2) {
      const pts = [...this.draftPoints];
      this.draftPoints = [];
      return this.recordMutation('Rita illustrationslinje', () => {
        const id = this.graph.addIllustrationLine(pts);
        if (id) {
          this.selection = { kind: 'illustration_linje', id };
          this.statusMessage = {
            kind: 'info',
            text: 'Illustrationslinje ritad (exkluderas från NGP).',
          };
        }
        return Boolean(id);
      });
    }

    if (this.tool === 'split_area' && this.draftPoints.length >= 2) {
      let faceId = this.splitAreaFaceId;
      const pts = [...this.draftPoints];
      if (!faceId) {
        // Auto-detect face crossed by any segment midpoint or sample point of cut line
        for (let i = 0; i < pts.length - 1 && !faceId; i++) {
          for (const t of [0.5, 0.25, 0.75]) {
            const sx = pts[i][0] + t * (pts[i + 1][0] - pts[i][0]);
            const sy = pts[i][1] + t * (pts[i + 1][1] - pts[i][1]);
            faceId = this.hitTestFace([sx, sy]);
            if (faceId) break;
          }
        }
      }
      this.draftPoints = [];
      this.splitAreaFaceId = null;
      if (!faceId) {
        this.statusMessage = {
          kind: 'err',
          text: 'Delningslinjen träffar ingen yta att dela.',
        };
        this.emit();
        return false;
      }
      const targetFaceId = faceId;
      return this.recordMutation('Dela yta med linje', () => {
        const sp = splitAreaWithLine(this.graph, targetFaceId, pts);
        if (!sp.ok) {
          this.statusMessage = { kind: 'err', text: sp.message ?? 'Kunde inte dela yta.' };
          return false;
        }
        if (sp.newFaceIds && sp.newFaceIds.length > 0) {
          this.selection = { kind: 'face', id: sp.newFaceIds[0] };
          this.statusMessage = {
            kind: 'info',
            text: `Ytan delades i ${sp.newFaceIds.length} delar.`,
          };
        }
        return true;
      });
    }

    if (this.tool === 'fill_over' && this.draftPoints.length >= 3) {
      const pts = [...this.draftPoints];
      this.draftPoints = [];
      const closed = ensureClosedRing(pts);
      const areaM2 = closed.length >= 4 ? Math.abs(signedRingArea(closed)) : 0;
      if (closed.length < 4 || areaM2 <= 0.01) {
        this.statusMessage = {
          kind: 'err',
          text: 'Ytan är för liten eller saknar area — klicka minst 3 hörn som inte ligger på linje.',
        };
        this.emit();
        return false;
      }
      const activeTitle = this.activeLegendMeta?.title;
      return this.recordMutation(activeTitle ? `Rita ${activeTitle}` : 'Fyll över', () => {
        const props = this.applyVerticalBoundsToProps(
          this.freshFeatureProps(this.defaultFillProps),
          this.targetFillLayer,
        );
        if (!this.fillOverClipsSameLayer || this.targetFillLayer === 'egenskapsomrade') {
          const applied = applyProvisionToCell(
            this.graph,
            this.targetFillLayer,
            closed,
            [],
            props,
            { toggleIfSame: false },
          );
          if (applied.faceId) {
            this.selection = { kind: 'face', id: applied.faceId };
          }
          const baseText = activeTitle ? `${activeTitle} ritad.` : 'Egenskapsyta ritad.';
          this.statusMessage = {
            kind: 'info',
            text: applied.warning ? `${baseText} ${applied.warning}` : baseText,
          };
          return applied.ok;
        }
        const fo = fillOverArea(
          this.graph,
          this.targetFillLayer,
          closed,
          [],
          props,
        );
        this.selection = { kind: 'face', id: fo.createdFaceId };
        this.statusMessage = {
          kind: 'info',
          text: activeTitle
            ? `${activeTitle} ritad (eventuella överlapp klippta).`
            : 'Yta ritad (eventuella överlapp klippta).',
        };
        return true;
      });
    }

    if (this.tool === 'select' && this.selectionOffsetActive) {
      return this.commitDirectionalOffsetFromSelection();
    }

    if (this.tool === 'measure' && this.draftPoints.length >= 2) {
      this.lastMeasureResult = measurePath(this.draftPoints);
      this.measureLocked = true;
      this.emit();
      return true;
    }

    return false;
  }

  public backspace(): boolean {
    if (this.draftPoints.length === 0) return false;
    this.draftPoints = this.draftPoints.slice(0, -1);
    this.lastRectPreview = null;
    this.lastArcPreview = null;
    if (this.draftPoints.length === 0) {
      this.splitAreaFaceId = null;
    }
    if (this.tool === 'measure') {
      this.lastMeasureResult = this.draftPoints.length >= 2 ? measurePath(this.draftPoints) : null;
    }
    this.emit();
    return true;
  }

  public clearHoverPreview(): void {
    const hadAny =
      this.cursorPoint !== null ||
      this.lastLiveHud !== null ||
      this.lastSnapHit !== null ||
      this.lastSmartGuide !== null ||
      this.lastOtrackHit !== null ||
      this.lastPolarOrtho !== null ||
      this.lastMagicPreview !== null ||
      this.lastStampInspection !== null ||
      this.lastCadPickPreview !== null ||
      this.hoveredEdgeForLineAttach !== null ||
      this.hoveredSelectSummary !== null ||
      this.hoveredSelectGrip !== null ||
      this.hoveredPipetteSummary !== null ||
      this.hoveredDeleteTarget !== null ||
      this.lastRectPreview !== null ||
      this.lastOffsetPreview !== null ||
      this.lastOffsetPreviews.length > 0 ||
      this.lastArcPreview !== null;
    if (!hadAny) return;
    this.cursorPoint = null;
    this.rawCursorPoint = null;
    this.lastLiveHud = null;
    this.lastSnapHit = null;
    this.lastSmartGuide = null;
    this.lastOtrackHit = null;
    this.lastPolarOrtho = null;
    this.lastMagicPreview = null;
    this.lastStampInspection = null;
    this.lastCadPickPreview = null;
    this.hoveredEdgeForLineAttach = null;
    this.hoveredSelectSummary = null;
    this.hoveredPipetteSummary = null;
    this.hoveredDeleteTarget = null;
    this.lastRectPreview = null;
    if (!this.selectionOffsetActive) {
      this.lastOffsetPreview = null;
      this.lastOffsetPreviews = [];
    }
    this.lastArcPreview = null;
    this.emit();
  }

  public cancel(): void {
    if (this.activeDrag) {
      this.graph.restoreSnapshot(this.activeDrag.beforeSnap);
      this.activeDrag = null;
    }
    this.pendingSelectGripDrag = null;
    this.hoveredSelectGrip = null;
    this.altCopyDrag = null;
    this.draftPoints = [];
    this.lastSnapHit = null;
    this.lastSmartGuide = null;
    this.lastOtrackHit = null;
    this.lastPolarOrtho = null;
    this.otrackPoints = [];
    this.m2pActive = false;
    this.m2pFirstPoint = null;
    this.lastMeasureResult = null;
    this.measureLocked = false;
    this.lastArcPreview = null;
    this.filletFirstEdge = null;
    this.chamferFirstEdge = null;
    this.mergeFirstFaceId = null;
    this.transformTarget = null;
    this.transformPreview = null;
    this.transformMirrorLine = null;
    this.lastLiveHud = null;
    this.lastMagicPreview = null;
    this.lastStampInspection = null;
    this.lastCadPickPreview = null;
    this.hoveredEdgeForLineAttach = null;
    this.hoveredSelectSummary = null;
    this.hoveredPipetteSummary = null;
    this.hoveredDeleteTarget = null;
    this.lastRectPreview = null;
    this.lastOffsetPreview = null;
    this.lastOffsetPreviews = [];
    this.selectionOffsetActive = false;
    this.offsetSourceEdgeId = null;
    this.splitAreaFaceId = null;
    this.statusMessage = null;
    this.emit();
  }

  private collectTargetsInBox(
    cornerA: Coord2D,
    cornerB: Coord2D,
    mode: 'window' | 'crossing',
    forDelete: boolean,
  ): CadSelection[] {
    const minX = Math.min(cornerA[0], cornerB[0]);
    const minY = Math.min(cornerA[1], cornerB[1]);
    const maxX = Math.max(cornerA[0], cornerB[0]);
    const maxY = Math.max(cornerA[1], cornerB[1]);
    const ptInBox = (p: Coord2D): boolean =>
      p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY;
    const segCrosses = (a: Coord2D, b: Coord2D): boolean => {
      if (ptInBox(a) || ptInBox(b)) return true;
      const segs: ReadonlyArray<readonly [Coord2D, Coord2D]> = [
        [[minX, minY], [maxX, minY]],
        [[maxX, minY], [maxX, maxY]],
        [[maxX, maxY], [minX, maxY]],
        [[minX, maxY], [minX, minY]],
      ];
      for (const [c, d] of segs) {
        if (segmentsIntersect2D(a, b, c, d)) return true;
      }
      return false;
    };
    const polyMatches = (pts: readonly Coord2D[]): boolean => {
      if (pts.length === 0) return false;
      if (mode === 'window') return pts.every(ptInBox);
      for (let i = 0; i < pts.length; i++) {
        if (ptInBox(pts[i])) return true;
        if (i < pts.length - 1 && segCrosses(pts[i], pts[i + 1])) return true;
      }
      return false;
    };

    const hits: CadSelection[] = [];
    for (const pt of this.graph.points.values()) {
      if (ptInBox([pt.x, pt.y])) {
        hits.push({ kind: 'point', id: pt.id });
      }
    }
    for (const il of this.graph.getIllustrationLines()) {
      if (polyMatches(il.coords)) {
        hits.push({ kind: 'illustration_linje', id: il.id });
      }
    }
    for (const edge of this.graph.edges.values()) {
      const poly = this.graph.getEdgePolyline(edge.id);
      if (polyMatches(poly)) {
        hits.push({ kind: 'edge', id: edge.id });
      }
    }

    const boxCenter: Coord2D = [0.5 * (minX + maxX), 0.5 * (minY + maxY)];
    const hadNonFaceHits = hits.length > 0;
    for (const face of this.graph.faces.values()) {
      if (mode === 'window') {
        if (face.outer.length > 0 && face.outer.every(ptInBox)) {
          hits.push({ kind: 'face', id: face.id });
        }
        continue;
      }
      const borderTouched =
        polyMatches(face.outer) || face.holes.some((h) => polyMatches(h));
      if (borderTouched) {
        hits.push({ kind: 'face', id: face.id });
      } else if (
        face.layer !== 'planomrade' &&
        (!forDelete || !hadNonFaceHits) &&
        pointInFace2D(boxCenter[0], boxCenter[1], face.outer, face.holes)
      ) {
        hits.push({ kind: 'face', id: face.id });
      }
    }
    return hits;
  }

  public selectInBox(
    cornerA: Coord2D,
    cornerB: Coord2D,
    mode: 'window' | 'crossing',
    additive = false,
  ): number {
    const found = this.collectTargetsInBox(cornerA, cornerB, mode, false);
    if (additive) {
      this.setSelectedItems([...this.selectedItems, ...found]);
    } else {
      this.setSelectedItems(found);
    }
    const sum = this.getSelectionSummary();
    this.statusMessage =
      sum.count > 0
        ? {
            kind: 'info',
            text: `Markerat (${mode === 'window' ? 'inom ram' : 'korsande'}): ${sum.text || `${sum.count} st`}.`,
          }
        : null;
    this.emit();
    return found.length;
  }

  public deleteInBox(cornerA: Coord2D, cornerB: Coord2D): number {
    const targets = this.collectTargetsInBox(cornerA, cornerB, 'crossing', true);
    if (targets.length === 0) return 0;
    let deleted = 0;
    this.recordMutation('Ta bort markerade objekt (svep)', () => {
      const resDel = deleteSelectionWithCleanup(
        this.graph,
        targets as readonly GraphSelectionTarget[],
      );
      deleted = resDel.deletedCount;
      if (deleted > 0) {
        const removedSet = new Set(targets.map((t) => `${t.kind}:${t.id}`));
        this.selectedItems = this.selectedItems.filter(
          (s) => !removedSet.has(`${s.kind}:${s.id}`),
        );
        this.statusMessage = {
          kind: 'info',
          text:
            resDel.removedEdgeIds.length > 0
              ? `Tog bort ${deleted} objekt (${resDel.removedEdgeIds.length} överblivna gränser städade).`
              : `Tog bort ${deleted} objekt.`,
        };
      }
      return deleted > 0;
    });
    return deleted;
  }

  public deleteCurrentSelection(): boolean {
    if (this.selectedItems.length === 0) return false;
    const targets = [...this.selectedItems] as readonly GraphSelectionTarget[];
    const summary = this.getSelectionSummary();
    const label =
      summary.count === 1
        ? 'Ta bort objekt'
        : `Ta bort ${summary.count} objekt`;
    return this.recordMutation(label, () => {
      const resDel = deleteSelectionWithCleanup(this.graph, targets);
      this.selectedItems = [];
      this.selectionOffsetActive = false;
      this.lastOffsetPreviews = [];
      this.lastOffsetPreview = null;
      if (resDel.deletedCount > 0) {
        this.statusMessage = {
          kind: 'info',
          text:
            resDel.removedEdgeIds.length > 0
              ? `Tog bort ${summary.text || `${resDel.deletedCount} st`} (${resDel.removedEdgeIds.length} överblivna gränser städade).`
              : `Tog bort ${summary.text || `${resDel.deletedCount} st`}.`,
        };
      }
      return resDel.deletedCount > 0;
    });
  }

  public deleteSelected(): boolean {
    return this.deleteCurrentSelection();
  }

  public handleKey(ev: KeyEventLike): boolean {
    const key = ev.key;
    const lower = key.toLowerCase();
    const mod = Boolean(ev.ctrlKey || ev.metaKey);

    if (mod && !ev.altKey && lower === 'a') {
      this.selectAll();
      return true;
    }
    if (mod && lower === 'z') {
      return ev.shiftKey ? this.redo() : this.undo();
    }
    if (mod && lower === 'y') {
      return this.redo();
    }
    if (key === 'Escape') {
      const hadActiveDraft =
        this.draftPoints.length > 0 ||
        this.m2pActive ||
        this.otrackPoints.length > 0 ||
        this.offsetSourceEdgeId !== null ||
        this.selectionOffsetActive ||
        this.filletFirstEdge !== null ||
        this.chamferFirstEdge !== null ||
        this.mergeFirstFaceId !== null ||
        this.activeDrag !== null ||
        this.pendingSelectGripDrag !== null ||
        this.altCopyDrag !== null;
      if (hadActiveDraft) {
        this.cancel();
      } else if (this.activeLegendMeta || this.tool !== 'select') {
        this.clearActiveLegend();
      } else {
        this.cancel();
      }
      return true;
    }
    if (key === 'Enter') {
      return this.confirmDraft();
    }
    if (key === 'Backspace') {
      if (this.draftPoints.length > 0) {
        return this.backspace();
      }
      return this.deleteCurrentSelection();
    }
    if (key === 'Delete') {
      if (this.draftPoints.length > 0) {
        return this.backspace();
      }
      return this.deleteCurrentSelection();
    }
    if (key === 'F3') {
      this.setSnapEnabled(!this.snapEnabled);
      return true;
    }
    if (key === 'F8') {
      this.setOrthoEnabled(!this.orthoEnabled);
      return true;
    }
    if (key === 'F10') {
      this.setPolarEnabled(!this.polarEnabled);
      return true;
    }
    if (key === 'F11') {
      this.setOtrackEnabled(!this.otrackEnabled);
      return true;
    }

    if (mod || ev.altKey) return false;
    switch (lower) {
      case 'q':
        this.setTool('select');
        return true;
      case 'i':
        this.setTool('pipette');
        return true;
      case 'w':
        this.setTool('anvandningsgrans');
        return true;
      case 'e':
        this.setTool('egenskapslinje');
        return true;
      case 'a':
        this.setTool('add_vertex');
        return true;
      case 's':
        this.setTool('remove_vertex');
        return true;
      case 'm':
        if (ev.shiftKey) {
          this.startM2p();
        } else {
          this.setTool('measure');
        }
        return true;
      case 't': {
        const pt = this.lastSnapHit?.at ?? this.cursorPoint;
        if (pt && this.otrackEnabled) {
          let tangRad: number | undefined;
          if (this.lastSnapHit?.target.from && this.lastSnapHit?.target.to) {
            tangRad = Math.atan2(
              this.lastSnapHit.target.to[1] - this.lastSnapHit.target.from[1],
              this.lastSnapHit.target.to[0] - this.lastSnapHit.target.from[0],
            );
          }
          this.acquireOtrackPoint(pt, tangRad);
          this.statusMessage = {
            kind: 'info',
            text: `OTRACK: ${this.otrackPoints.length} spårpunkt${this.otrackPoints.length === 1 ? '' : 'er'} aktiv.`,
          };
          this.emit();
        } else {
          this.setOtrackEnabled(!this.otrackEnabled);
        }
        return true;
      }
      case 'r':
        this.setOrthoEnabled(!this.orthoEnabled);
        return true;
      case 'f':
        this.setFollowEdge(!this.followEdge);
        return true;
      case 'z':
        return ev.shiftKey ? this.redo() : this.undo();
      default:
        return false;
    }
  }
}

function segmentsIntersect2D(
  a: Coord2D,
  b: Coord2D,
  c: Coord2D,
  d: Coord2D,
): boolean {
  const ccw = (p1: Coord2D, p2: Coord2D, p3: Coord2D): number =>
    (p2[0] - p1[0]) * (p3[1] - p1[1]) - (p2[1] - p1[1]) * (p3[0] - p1[0]);
  const d1 = ccw(c, d, a);
  const d2 = ccw(c, d, b);
  const d3 = ccw(a, b, c);
  const d4 = ccw(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  const onSeg = (p: Coord2D, q: Coord2D, r: Coord2D): boolean =>
    Math.min(p[0], q[0]) - 1e-9 <= r[0] &&
    r[0] <= Math.max(p[0], q[0]) + 1e-9 &&
    Math.min(p[1], q[1]) - 1e-9 <= r[1] &&
    r[1] <= Math.max(p[1], q[1]) + 1e-9;
  if (Math.abs(d1) <= 1e-9 && onSeg(c, d, a)) return true;
  if (Math.abs(d2) <= 1e-9 && onSeg(c, d, b)) return true;
  if (Math.abs(d3) <= 1e-9 && onSeg(a, b, c)) return true;
  if (Math.abs(d4) <= 1e-9 && onSeg(a, b, d)) return true;
  return false;
}
