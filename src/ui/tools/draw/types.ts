import type {
  ArcBuildSuccess,
  BoundaryRole,
  CadPickHit,
  CellInspectionResult,
  Coord2D,
  EgenskapsBoundaryFilter,
  EngineFeature,
  FaceLayerName,
  FeatureProperties,
  MagicFillPreviewResult,
  MeasureResult,
  OtrackHit,
  OtrackPoint,
  PlanarGraph,
  PlanarGraphSnapshot,
  PointLayerName,
  PolarOrthoResult,
  PolarStepDeg,
  SmartGuideSnap,
  SnapHit,
  SnapIndex,
  SnapMode,
  TransformTarget,
} from '../../../engine';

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

export const ROLE_BY_FACE_LAYER: Readonly<Record<FaceLayerName, BoundaryRole>> = {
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

export const HISTORY_LIMIT = 200;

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

export interface DrawMutableState {
  grundkartaFeatures: readonly EngineFeature[];
  snapIndex: SnapIndex | null;
  snapDirty: boolean;

  tool: CadTool;
  snapEnabled: boolean;
  enabledSnapModes: Set<SnapMode>;
  orthoEnabled: boolean;
  polarEnabled: boolean;
  polarStepDeg: PolarStepDeg;
  otrackEnabled: boolean;
  followEdge: boolean;
  angleUnit: 'deg' | 'gon';
  gridStepM: number;
  magicFillGapTolM: number;
  parallelDistanceM: number;
  filletRadiusM: number;
  chamferDistanceM: number;
  arcMode: ArcSubMode;
  arcTargetRole: BoundaryRole;
  transformMode: TransformSubMode;
  transformAngleDeg: number;
  transformMirrorKeepCopy: boolean;

  targetFillLayer: FaceLayerName;
  rectTargetLayer: FaceLayerName;
  targetPointLayer: PointLayerName;

  defaultFillProps: FeatureProperties;
  defaultLineProps: FeatureProperties;
  defaultPointProps: FeatureProperties;
  defaultAdminLineProps: FeatureProperties;
  illustrationTextConfig: IllustrationTextConfig;
  fillOverClipsSameLayer: boolean;
  activeLegendMeta: ActiveLegendMeta | null;
  legendAreaMode: LegendAreaMode;
  legendLineMode: LegendLineMode;
  combineUseMode: boolean;
  egenskapsBoundaryFilter: EgenskapsBoundaryFilter;
  pickCadTargetRole: BoundaryRole;
  lastPickedCadLayer: string | null;
  lastStampInspection: CellInspectionResult | null;
  lastCadPickPreview: CadPickHit | null;
  hoveredEdgeForLineAttach: Coord2D[] | null;
  hoveredSelectSummary: string | null;
  hoveredPipetteSummary: string | null;
  hoveredDeleteTarget: HoveredDeleteTarget | null;
  activeVerticalBounds: VerticalBoundsRange;
  lastSelectClickPt: Coord2D | null;
  lastPickedProvision: PickedProvisionResult | null;
  onProvisionPickedCallback: ((picked: PickedProvisionResult) => void) | null;

  draftPoints: Coord2D[];
  cursorPoint: Coord2D | null;
  lastSnapHit: SnapHit | null;
  lastSmartGuide: SmartGuideSnap | null;
  otrackPoints: OtrackPoint[];
  lastOtrackHit: OtrackHit | null;
  lastPolarOrtho: PolarOrthoResult | null;
  m2pActive: boolean;
  m2pFirstPoint: Coord2D | null;
  lastMeasureResult: MeasureResult | null;
  measureLocked: boolean;
  lastArcPreview: ArcBuildSuccess | null;
  filletFirstEdge: { readonly id: string; readonly pick: Coord2D } | null;
  chamferFirstEdge: { readonly id: string; readonly pick: Coord2D } | null;
  mergeFirstFaceId: string | null;
  transformTarget: TransformTarget | null;
  transformPreview: {
    readonly rings: Coord2D[][];
    readonly lines: Coord2D[][];
    readonly points: Coord2D[];
  } | null;
  transformMirrorLine: readonly [Coord2D, Coord2D] | null;
  altCopyDrag: {
    readonly target: TransformTarget;
    readonly origin: Coord2D;
    current: Coord2D;
  } | null;
  lastLiveHud: LiveCursorHudInfo | null;
  lastMagicPreview: MagicFillPreviewResult | null;
  lastRectPreview: Coord2D[] | null;
  lastOffsetPreview: Coord2D[] | null;
  lastOffsetPreviews: Coord2D[][];
  lastAngleRad: number;

  offsetSourceEdgeId: string | null;
  selectionOffsetActive: boolean;
  selectionOffsetDirection: OffsetDirectionMode;
  selectionOffsetTargetRole: BoundaryRole;
  rawCursorPoint: Coord2D | null;
  splitAreaFaceId: string | null;
  activeDrag: {
    readonly kind: 'node' | 'edge_vertex' | 'point';
    readonly id: string;
    readonly vertexIndex?: number;
    readonly beforeSnap: PlanarGraphSnapshot;
  } | null;
  pendingSelectGripDrag: {
    readonly target: SelectGripTarget;
    readonly downRawPt: Coord2D;
    readonly meterPerPx: number;
  } | null;
  hoveredSelectGrip: SelectGripTarget | null;

  selectedItems: CadSelection[];
  statusMessage: { readonly kind: 'info' | 'err'; readonly text: string } | null;

  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  graphRevision: number;
}

export interface DrawContext {
  readonly graph: PlanarGraph;
  readonly state: DrawMutableState;
  readonly emit: () => void;
}
