import type {
  EgenskapsBoundaryFilter,
  FaceLayerName,
  FeatureProperties,
} from '../../../engine';
import { cancel } from './draft';
import {
  refreshHoverPreviewAfterGraphChange,
  refreshMagicFillPreviewAt,
} from './hud';
import {
  cancelSelectionOffset,
  refreshSelectionOffsetPreview,
} from './selectionOffset';
import { getTopSelection, replaceSelection } from './state';
import type {
  ActiveLegendMeta,
  ArcSubMode,
  CadTool,
  DrawContext,
  IllustrationTextConfig,
  LegendAreaMode,
  LegendLineMode,
  OffsetDirectionMode,
  TransformSubMode,
} from './types';

export function setActiveVerticalBounds(
  ctx: DrawContext,
  min: number | null,
  max: number | null,
): boolean {
  const { state } = ctx;
  if (min !== null && max !== null && min >= max) {
    return false;
  }
  state.activeVerticalBounds = { min, max };
  if (min === null && max === null) {
    if (
      'vertikal_avgransning_min' in state.defaultFillProps ||
      'vertikal_avgransning_max' in state.defaultFillProps
    ) {
      state.defaultFillProps = {
        ...state.defaultFillProps,
        vertikal_avgransning_min: null,
        vertikal_avgransning_max: null,
      };
    }
  }
  if (state.tool === 'magic_fill' && state.cursorPoint) {
    refreshMagicFillPreviewAt(ctx, state.cursorPoint);
  }
  ctx.emit();
  return true;
}

export function setTool(
  ctx: DrawContext,
  tool: CadTool,
  opts?: { readonly keepLegend?: boolean },
): void {
  const { state, graph } = ctx;
  const keepLegend = Boolean(opts?.keepLegend);
  const clearedLegend = !keepLegend && Boolean(state.activeLegendMeta);
  if (clearedLegend) {
    state.activeLegendMeta = null;
    state.defaultFillProps = {};
    state.defaultLineProps = {};
    state.defaultPointProps = {};
    state.combineUseMode = false;
    state.lastStampInspection = null;
    state.hoveredEdgeForLineAttach = null;
  }
  if (state.tool === tool) {
    if (tool === 'fill_over' && !keepLegend) {
      state.fillOverClipsSameLayer = true;
    }
    if (state.selectionOffsetActive) {
      cancelSelectionOffset(ctx);
    }
    if (clearedLegend) {
      state.lastLiveHud = null;
      state.lastMagicPreview = null;
      state.statusMessage = null;
    }
    ctx.emit();
    return;
  }
  const prevSel = getTopSelection(state);
  cancel(ctx);
  state.tool = tool;
  if (tool === 'fill_over' && !keepLegend) {
    state.fillOverClipsSameLayer = true;
  }
  if (tool === 'pick_cad') {
    const hasPlan = Array.from(graph.faces.values()).some((f) => f.layer === 'planomrade');
    if (!hasPlan) {
      state.pickCadTargetRole = 'planomradesgrans';
    } else if (state.pickCadTargetRole === 'planomradesgrans') {
      state.pickCadTargetRole = 'egenskapsgrans';
    }
  }
  state.statusMessage = null;
  if (
    tool === 'transform' &&
    prevSel &&
    (prevSel.kind === 'face' || prevSel.kind === 'edge' || prevSel.kind === 'point')
  ) {
    state.transformTarget = prevSel;
    replaceSelection(state, prevSel);
  }
  ctx.emit();
}

export function setCombineUseMode(ctx: DrawContext, enabled: boolean): void {
  const { state } = ctx;
  state.combineUseMode = enabled;
  if (state.tool === 'magic_fill' && state.cursorPoint) {
    refreshMagicFillPreviewAt(ctx, state.cursorPoint);
  }
  ctx.emit();
}

export function setEgenskapsBoundaryFilter(
  ctx: DrawContext,
  filter: EgenskapsBoundaryFilter,
): void {
  const { state } = ctx;
  if (state.egenskapsBoundaryFilter === filter) return;
  state.egenskapsBoundaryFilter = filter;
  if (state.tool === 'magic_fill') {
    refreshHoverPreviewAfterGraphChange(ctx);
  }
  ctx.emit();
}

export function hasEnclosedCellsForLayer(
  ctx: DrawContext,
  layer: FaceLayerName,
): boolean {
  const { graph } = ctx;
  if (layer === 'planomrade') {
    return graph.edges.size >= 3;
  }
  for (const face of graph.faces.values()) {
    if (
      face.layer === 'planomrade' ||
      face.layer === 'anvandningsomrade' ||
      face.layer === 'egenskapsomrade'
    ) {
      return true;
    }
  }
  return graph.edges.size >= 3;
}

export function activateLegendPlacement(
  ctx: DrawContext,
  meta: ActiveLegendMeta,
  props: FeatureProperties,
  preferredAreaMode?: LegendAreaMode,
): void {
  const { state, graph } = ctx;
  state.activeLegendMeta = meta;
  cancel(ctx);
  state.statusMessage = null;

  if (meta.targetLayer === 'anvandningsomrade' || meta.targetLayer === 'egenskapsomrade') {
    if (meta.targetLayer !== 'anvandningsomrade') {
      state.combineUseMode = false;
    }
    state.targetFillLayer = meta.targetLayer;
    state.rectTargetLayer = meta.targetLayer;
    state.defaultFillProps = { ...props };
    state.fillOverClipsSameLayer = meta.targetLayer === 'anvandningsomrade';
    const hasCells = hasEnclosedCellsForLayer(ctx, meta.targetLayer);
    const mode: LegendAreaMode = preferredAreaMode ?? (hasCells ? 'stamp' : 'polygon');
    state.legendAreaMode = mode;
    state.tool = mode === 'stamp' ? 'magic_fill' : mode === 'rect' ? 'rect_3click' : 'fill_over';
  } else if (meta.targetLayer === 'egenskapslinje') {
    state.defaultLineProps = { ...props };
    state.legendLineMode = graph.edges.size > 0 ? 'edge' : 'draw';
    state.tool = 'egenskapslinje';
  } else {
    state.targetPointLayer = 'egenskapspunkt';
    state.defaultPointProps = { ...props };
    state.tool = 'egenskapspunkt';
  }
  ctx.emit();
}

export function setLegendAreaMode(ctx: DrawContext, mode: LegendAreaMode): void {
  const { state } = ctx;
  if (!state.activeLegendMeta) return;
  if (
    state.activeLegendMeta.targetLayer !== 'anvandningsomrade' &&
    state.activeLegendMeta.targetLayer !== 'egenskapsomrade'
  ) {
    return;
  }
  cancel(ctx);
  state.legendAreaMode = mode;
  state.fillOverClipsSameLayer = state.activeLegendMeta.targetLayer === 'anvandningsomrade';
  state.tool = mode === 'stamp' ? 'magic_fill' : mode === 'rect' ? 'rect_3click' : 'fill_over';
  state.statusMessage = null;
  ctx.emit();
}

export function setLegendLineMode(ctx: DrawContext, mode: LegendLineMode): void {
  const { state } = ctx;
  if (!state.activeLegendMeta || state.activeLegendMeta.targetLayer !== 'egenskapslinje') return;
  cancel(ctx);
  state.legendLineMode = mode;
  state.tool = 'egenskapslinje';
  state.statusMessage = null;
  ctx.emit();
}

export function clearActiveLegend(ctx: DrawContext): void {
  const { state } = ctx;
  state.activeLegendMeta = null;
  state.defaultFillProps = {};
  state.defaultLineProps = {};
  state.defaultPointProps = {};
  state.combineUseMode = false;
  state.lastStampInspection = null;
  state.hoveredEdgeForLineAttach = null;
  setTool(ctx, 'select');
}

export function setArcMode(ctx: DrawContext, mode: ArcSubMode): void {
  const { state } = ctx;
  if (state.arcMode === mode) return;
  state.arcMode = mode;
  state.draftPoints = [];
  state.lastArcPreview = null;
  ctx.emit();
}

export function setTransformMode(ctx: DrawContext, mode: TransformSubMode): void {
  const { state } = ctx;
  if (state.transformMode === mode) return;
  state.transformMode = mode;
  state.draftPoints = [];
  state.transformPreview = null;
  state.transformMirrorLine = null;
  ctx.emit();
}

export function setParallelDistanceM(ctx: DrawContext, distM: number): void {
  const { state } = ctx;
  if (Number.isFinite(distM) && distM > 0) {
    state.parallelDistanceM = distM;
    if (state.selectionOffsetActive) {
      refreshSelectionOffsetPreview(ctx);
    }
    ctx.emit();
  }
}

export function setSelectionOffsetDirection(ctx: DrawContext, dir: OffsetDirectionMode): void {
  const { state } = ctx;
  state.selectionOffsetDirection = dir;
  if (state.selectionOffsetActive) {
    refreshSelectionOffsetPreview(ctx);
  }
  ctx.emit();
}

export function setIllustrationTextConfig(
  ctx: DrawContext,
  patch: Partial<IllustrationTextConfig>,
): void {
  const cur = ctx.state.illustrationTextConfig;
  ctx.state.illustrationTextConfig = {
    text: patch.text !== undefined ? patch.text : cur.text,
    fontSizePt:
      patch.fontSizePt !== undefined && Number.isFinite(patch.fontSizePt) && patch.fontSizePt > 0
        ? patch.fontSizePt
        : cur.fontSizePt,
    rotationDeg:
      patch.rotationDeg !== undefined && Number.isFinite(patch.rotationDeg)
        ? patch.rotationDeg
        : cur.rotationDeg,
  };
  ctx.emit();
}
