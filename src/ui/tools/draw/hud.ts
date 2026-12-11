import {
  computeMidBetweenTwoPoints,
  dist2D,
  formatera,
  inspectCellProvisions,
  previewMagicFill,
  type Coord2D,
  type OtrackHit,
  type PolarOrthoResult,
  type SmartGuideSnap,
  type SnapHit,
} from '../../../engine';
import { applyVerticalBoundsToProps } from './state';
import {
  formatSymbolTypLabelSv,
  type DrawContext,
  type DrawDraftState,
  type LiveCursorHudInfo,
} from './types';

export function buildLiveHud(
  ctx: DrawContext,
  pt: Coord2D,
  snap: SnapHit | null,
  otrack: OtrackHit | null,
  polarOrtho: PolarOrthoResult | null,
  guide: SmartGuideSnap | null,
): LiveCursorHudInfo | null {
  const { state } = ctx;
  const anchor =
    state.draftPoints.length > 0 ? state.draftPoints[state.draftPoints.length - 1] : null;
  const lengthM = anchor ? dist2D(anchor[0], anchor[1], pt[0], pt[1]) : null;
  const angleDeg =
    anchor && lengthM !== null && lengthM > 1e-9
      ? (((Math.atan2(pt[1] - anchor[1], pt[0] - anchor[0]) * 180) / Math.PI) + 360) % 360
      : null;

  let snapLabel: string | null = null;
  if (state.m2pActive) {
    snapLabel = state.m2pFirstPoint ? 'Mittpunkt (punkt 2)' : 'Mittpunkt (punkt 1)';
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
  if (state.tool === 'measure' && state.lastMeasureResult) {
    const mr = state.lastMeasureResult;
    extraLabel =
      mr.closedAreaM2 > 1e-4
        ? `Tot: ${formatera(mr.totalLengthM, 2)} m · Area: ${formatera(mr.closedAreaM2, 1)} m²`
        : `Tot: ${formatera(mr.totalLengthM, 2)} m`;
  } else if (state.tool === 'arc_3pt' && state.lastArcPreview) {
    extraLabel = `R=${formatera(state.lastArcPreview.radiusM, 2)} m`;
  } else if (state.tool === 'pick_cad') {
    if (state.lastCadPickPreview) {
      const hit = state.lastCadPickPreview;
      const sizeTxt =
        hit.areaM2 !== null
          ? `yta ${formatera(hit.areaM2, 1)} m²`
          : `linje ${formatera(hit.lengthM, 1)} m`;
      extraLabel = `CAD: ${hit.dxfLayer} (${sizeTxt}) — klicka för att hämta`;
    } else if (state.grundkartaFeatures.length === 0) {
      extraLabel = 'Ingen synlig grundkarta / CAD-ritning';
    }
  } else if (state.tool === 'magic_fill' && state.activeLegendMeta) {
    const title = state.activeLegendMeta.title;
    if (state.lastMagicPreview?.ok && state.lastStampInspection) {
      const insp = state.lastStampInspection;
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
        state.activeLegendMeta.targetLayer === 'egenskapsomrade' && existingCodes.length > 0
          ? ` · har: ${Array.from(new Set(existingCodes)).join(', ')}`
          : insp.underlyingUse?.beteckning
            ? ` · på ${insp.underlyingUse.beteckning}`
            : '';
      const looseTxt =
        state.lastMagicPreview.interiorLooseEnds &&
        state.lastMagicPreview.interiorLooseEnds.length > 0
          ? ' · öppen inre gräns'
          : '';
      extraLabel = insp.formMismatchWarning
        ? `${verb} (${areaTxt}) · ${insp.formMismatchWarning}${looseTxt}`
        : `${verb} (${areaTxt})${alreadyTxt}${looseTxt}`;
    } else {
      extraLabel = 'Ingen avgränsad yta här — rita gräns eller byt till «Rita ny yta»';
    }
  } else if (
    state.tool === 'egenskapslinje' &&
    state.activeLegendMeta &&
    state.legendLineMode === 'edge' &&
    state.hoveredEdgeForLineAttach
  ) {
    extraLabel = `Klicka på gränslinjen för ${state.activeLegendMeta.title}`;
  } else if (state.tool === 'delete' && state.hoveredDeleteTarget) {
    extraLabel = state.hoveredDeleteTarget.label;
  } else if (state.tool === 'pipette') {
    extraLabel = state.hoveredPipetteSummary ?? 'Pipett: klicka på en bestämmelse';
  } else if (state.tool === 'select' && state.hoveredSelectGrip) {
    extraLabel = 'Dra punkt för att flytta — snäpper mot grundkartan';
  } else if (state.tool === 'select' && state.hoveredSelectSummary) {
    extraLabel = state.hoveredSelectSummary;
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

export function refreshMagicFillPreviewAt(
  ctx: DrawContext,
  pt: Coord2D,
  shiftKey = false,
): void {
  const { state, graph } = ctx;
  const nextPreview = previewMagicFill(
    graph,
    pt,
    state.targetFillLayer,
    state.magicFillGapTolM,
    { boundaryFilter: state.egenskapsBoundaryFilter },
  );
  state.lastMagicPreview = nextPreview;
  state.lastStampInspection =
    state.activeLegendMeta && nextPreview.ok
      ? inspectCellProvisions(
          graph,
          nextPreview.outer,
          nextPreview.holes,
          state.targetFillLayer,
          applyVerticalBoundsToProps(state, state.defaultFillProps, state.targetFillLayer),
          {
            combineUse:
              state.targetFillLayer === 'anvandningsomrade' && (state.combineUseMode || shiftKey),
          },
        )
      : null;
  state.lastLiveHud = buildLiveHud(ctx, pt, null, null, null, null);
}

export function refreshHoverPreviewAfterGraphChange(ctx: DrawContext): void {
  const { state } = ctx;
  if (state.tool === 'magic_fill' && state.cursorPoint) {
    refreshMagicFillPreviewAt(ctx, state.cursorPoint);
    return;
  }
  state.lastMagicPreview = null;
  state.lastStampInspection = null;
  state.lastLiveHud = null;
}

export function getDraftState(ctx: DrawContext): DrawDraftState {
  const { state } = ctx;
  const m2pPreviewMid: Coord2D | null =
    state.m2pActive && state.m2pFirstPoint && state.cursorPoint
      ? computeMidBetweenTwoPoints(state.m2pFirstPoint, state.cursorPoint).at
      : null;
  return {
    tool: state.tool,
    targetFillLayer: state.targetFillLayer,
    rectTargetLayer: state.rectTargetLayer,
    draftPoints: state.draftPoints,
    cursorPoint: state.cursorPoint,
    snapHit: state.lastSnapHit,
    smartGuide: state.lastSmartGuide,
    otrackPoints: state.otrackPoints,
    otrackHit: state.lastOtrackHit,
    polarOrtho: state.lastPolarOrtho,
    m2pState: {
      active: state.m2pActive,
      firstPoint: state.m2pFirstPoint,
      previewMid: m2pPreviewMid,
    },
    measureResult: state.lastMeasureResult,
    arcPreview: state.lastArcPreview,
    filletFirstEdgeId: state.filletFirstEdge?.id ?? null,
    chamferFirstEdgeId: state.chamferFirstEdge?.id ?? null,
    mergeFirstFaceId: state.mergeFirstFaceId,
    transformTarget: state.transformTarget,
    transformPreview: state.transformPreview,
    transformMirrorLine: state.transformMirrorLine,
    liveHud: state.lastLiveHud,
    magicFillPreview: state.lastMagicPreview,
    stampInspection: state.lastStampInspection,
    cadPickPreview: state.lastCadPickPreview,
    hoveredEdgeForLineAttach: state.hoveredEdgeForLineAttach,
    hoveredDeleteTarget: state.hoveredDeleteTarget,
    selectedIds: state.selectedItems.map((s) => s.id),
    selectedItems: state.selectedItems,
    activeLegendMeta: state.activeLegendMeta,
    legendAreaMode: state.legendAreaMode,
    legendLineMode: state.legendLineMode,
    rectPreview: state.lastRectPreview,
    offsetPreview: state.lastOffsetPreview,
    offsetPreviews: state.lastOffsetPreviews,
    selectionOffsetActive: state.selectionOffsetActive,
    selectionOffsetDirection: state.selectionOffsetDirection,
    selectionOffsetDistanceM: state.parallelDistanceM,
    selectionOffsetTargetRole: state.selectionOffsetTargetRole,
    hoveredSelectGrip: state.hoveredSelectGrip,
    activeVertexDrag: state.activeDrag
      ? {
          kind: state.activeDrag.kind,
          id: state.activeDrag.id,
          vertexIndex: state.activeDrag.vertexIndex,
        }
      : null,
    statusMessage: state.statusMessage,
  };
}

export function clearHoverPreview(ctx: DrawContext): void {
  const { state } = ctx;
  const hadAny =
    state.cursorPoint !== null ||
    state.lastLiveHud !== null ||
    state.lastSnapHit !== null ||
    state.lastSmartGuide !== null ||
    state.lastOtrackHit !== null ||
    state.lastPolarOrtho !== null ||
    state.lastMagicPreview !== null ||
    state.lastStampInspection !== null ||
    state.lastCadPickPreview !== null ||
    state.hoveredEdgeForLineAttach !== null ||
    state.hoveredSelectSummary !== null ||
    state.hoveredSelectGrip !== null ||
    state.hoveredPipetteSummary !== null ||
    state.hoveredDeleteTarget !== null ||
    state.lastRectPreview !== null ||
    state.lastOffsetPreview !== null ||
    state.lastOffsetPreviews.length > 0 ||
    state.lastArcPreview !== null;
  if (!hadAny) return;
  state.cursorPoint = null;
  state.rawCursorPoint = null;
  state.lastLiveHud = null;
  state.lastSnapHit = null;
  state.lastSmartGuide = null;
  state.lastOtrackHit = null;
  state.lastPolarOrtho = null;
  state.lastMagicPreview = null;
  state.lastStampInspection = null;
  state.lastCadPickPreview = null;
  state.hoveredEdgeForLineAttach = null;
  state.hoveredSelectSummary = null;
  state.hoveredPipetteSummary = null;
  state.hoveredDeleteTarget = null;
  state.lastRectPreview = null;
  if (!state.selectionOffsetActive) {
    state.lastOffsetPreview = null;
    state.lastOffsetPreviews = [];
  }
  state.lastArcPreview = null;
  ctx.emit();
}
