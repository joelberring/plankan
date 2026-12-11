import {
  buildSnapIndex,
  DEFAULT_MAGIC_FILL_GAP_TOL_M,
  formatera,
  GEOM_TOL_M,
  OSNAP_TOGGLE_MODES,
  parseDecimal,
  type Coord2D,
  type EngineFeature,
  type FaceLayerName,
  type FeatureProperties,
  type SnapIndex,
  type SnapMode,
} from '../../../engine';
import type {
  CadSelection,
  DrawContext,
  DrawMutableState,
  PointerModifiers,
} from './types';

export function createInitialDrawState(
  grundkartaFeatures: readonly EngineFeature[] = [],
): DrawMutableState {
  return {
    grundkartaFeatures,
    snapIndex: null,
    snapDirty: true,

    tool: 'select',
    snapEnabled: true,
    enabledSnapModes: new Set<SnapMode>(OSNAP_TOGGLE_MODES),
    orthoEnabled: false,
    polarEnabled: true,
    polarStepDeg: 45,
    otrackEnabled: true,
    followEdge: false,
    angleUnit: 'deg',
    gridStepM: 1.0,
    magicFillGapTolM: DEFAULT_MAGIC_FILL_GAP_TOL_M,
    parallelDistanceM: 4.5,
    filletRadiusM: 0.0,
    chamferDistanceM: 2.0,
    arcMode: 'arc',
    arcTargetRole: 'anvandningsgrans',
    transformMode: 'move',
    transformAngleDeg: 90.0,
    transformMirrorKeepCopy: false,

    targetFillLayer: 'anvandningsomrade',
    rectTargetLayer: 'anvandningsomrade',
    targetPointLayer: 'egenskapspunkt',

    defaultFillProps: {},
    defaultLineProps: {},
    defaultPointProps: {},
    defaultAdminLineProps: {},
    illustrationTextConfig: {
      text: 'Illustrationstext',
      fontSizePt: 11,
      rotationDeg: 0,
    },
    fillOverClipsSameLayer: true,
    activeLegendMeta: null,
    legendAreaMode: 'stamp',
    legendLineMode: 'edge',
    combineUseMode: false,
    egenskapsBoundaryFilter: 'all',
    pickCadTargetRole: 'planomradesgrans',
    lastPickedCadLayer: null,
    lastStampInspection: null,
    lastCadPickPreview: null,
    hoveredEdgeForLineAttach: null,
    hoveredSelectSummary: null,
    hoveredPipetteSummary: null,
    hoveredDeleteTarget: null,
    activeVerticalBounds: { min: null, max: null },
    lastSelectClickPt: null,
    lastPickedProvision: null,
    onProvisionPickedCallback: null,

    draftPoints: [],
    cursorPoint: null,
    lastSnapHit: null,
    lastSmartGuide: null,
    otrackPoints: [],
    lastOtrackHit: null,
    lastPolarOrtho: null,
    m2pActive: false,
    m2pFirstPoint: null,
    lastMeasureResult: null,
    measureLocked: false,
    lastArcPreview: null,
    filletFirstEdge: null,
    chamferFirstEdge: null,
    mergeFirstFaceId: null,
    transformTarget: null,
    transformPreview: null,
    transformMirrorLine: null,
    altCopyDrag: null,
    lastLiveHud: null,
    lastMagicPreview: null,
    lastRectPreview: null,
    lastOffsetPreview: null,
    lastOffsetPreviews: [],
    lastAngleRad: 0,

    offsetSourceEdgeId: null,
    selectionOffsetActive: false,
    selectionOffsetDirection: 'outward',
    selectionOffsetTargetRole: 'egenskapsgrans',
    rawCursorPoint: null,
    splitAreaFaceId: null,
    activeDrag: null,
    pendingSelectGripDrag: null,
    hoveredSelectGrip: null,

    selectedItems: [],
    statusMessage: null,

    undoStack: [],
    redoStack: [],
    graphRevision: 0,
  };
}

export function getTopSelection(state: DrawMutableState): CadSelection | null {
  return state.selectedItems[state.selectedItems.length - 1] ?? null;
}

export function replaceSelection(state: DrawMutableState, sel: CadSelection | null): void {
  state.selectedItems = sel ? [sel] : [];
}

export function ensureSnapIndex(ctx: DrawContext): SnapIndex {
  const { state, graph } = ctx;
  if (!state.snapIndex || state.snapDirty) {
    state.snapIndex = buildSnapIndex(graph, state.grundkartaFeatures);
    state.snapDirty = false;
  }
  return state.snapIndex;
}

export function pickToleranceM(meterPerPx: number, modifiers?: PointerModifiers): number {
  const px = modifiers?.pointerType === 'touch' || modifiers?.pointerType === 'pen' ? 22 : 10;
  return Math.max(GEOM_TOL_M, px * Math.max(1e-4, meterPerPx));
}

export function applyVerticalBoundsToProps(
  state: DrawMutableState,
  props: FeatureProperties,
  layer: FaceLayerName,
): FeatureProperties {
  if (layer !== 'anvandningsomrade' && layer !== 'egenskapsomrade') {
    return props;
  }
  if (state.activeVerticalBounds.min === null && state.activeVerticalBounds.max === null) {
    return props;
  }
  return {
    ...props,
    vertikal_avgransning_min: state.activeVerticalBounds.min,
    vertikal_avgransning_max: state.activeVerticalBounds.max,
  };
}

export function freshFeatureProps(template: FeatureProperties): FeatureProperties {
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

export function parseOptVerticalZ(val: unknown): number | null {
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

export function formatVerticalLayerSpan(minZ: number | null, maxZ: number | null): string {
  if (minZ === null && maxZ === null) return 'Markplan';
  const fmt = (n: number): string => (n > 0 ? `+${formatera(n, 1)}` : formatera(n, 1));
  if (minZ !== null && maxZ !== null) return `${fmt(minZ)}..${fmt(maxZ)} m`;
  if (minZ !== null) return `från ${fmt(minZ)} m`;
  return `till ${fmt(maxZ!)} m`;
}

export function segmentsIntersect2D(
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
