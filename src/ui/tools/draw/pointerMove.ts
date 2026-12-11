import {
  buildCircleFromCenterEdge,
  buildThreeClickRectangle,
  buildThreePointArc,
  dist2D,
  findNearestCadFeature,
  inspectCellProvisions,
  measurePath,
  parallelOffsetPolyline,
  previewMagicFill,
  previewTransformedCoords,
  type Coord2D,
} from '../../../engine';
import {
  hitTestEdge,
  hitTestSelectedGrip,
  resolveDeleteTargetAt,
} from './hitTest';
import { buildLiveHud } from './hud';
import { pickProvisionAt } from './provisions';
import { inspectHoveredObjectsForSelect } from './selection';
import { refreshSelectionOffsetPreview } from './selectionOffset';
import { resolvePoint } from './snapResolve';
import { applyVerticalBoundsToProps, pickToleranceM } from './state';
import {
  formatSymbolTypLabelSv,
  type DrawContext,
  type PointerModifiers,
} from './types';

export function handlePointerMove(
  ctx: DrawContext,
  rawPt: Coord2D,
  meterPerPx = 0.25,
  modifiers?: PointerModifiers,
): void {
  const { state, graph } = ctx;

  // Area-stamping (magic_fill) and CAD-picking must test the exact cursor position (rawPt),
  // never OSNAP-snapped boundary vertices that could pull the pointer out of narrow cells or CAD lines.
  if (state.tool === 'magic_fill' && !state.activeDrag && !state.altCopyDrag) {
    state.cursorPoint = rawPt;
    state.lastSnapHit = null;
    state.lastSmartGuide = null;
    state.lastOtrackHit = null;
    state.lastPolarOrtho = null;
    state.lastCadPickPreview = null;
    state.hoveredEdgeForLineAttach = null;
    state.lastMagicPreview = previewMagicFill(
      graph,
      rawPt,
      state.targetFillLayer,
      state.magicFillGapTolM,
      { boundaryFilter: state.egenskapsBoundaryFilter },
    );
    if (state.activeLegendMeta && state.lastMagicPreview.ok) {
      state.lastStampInspection = inspectCellProvisions(
        graph,
        state.lastMagicPreview.outer,
        state.lastMagicPreview.holes,
        state.targetFillLayer,
        applyVerticalBoundsToProps(state, state.defaultFillProps, state.targetFillLayer),
        {
          combineUse:
            state.targetFillLayer === 'anvandningsomrade' &&
            (state.combineUseMode || Boolean(modifiers?.shift)),
        },
      );
    } else {
      state.lastStampInspection = null;
    }
    state.lastLiveHud = buildLiveHud(ctx, rawPt, null, null, null, null);
    ctx.emit();
    return;
  }

  if (state.tool === 'pick_cad' && !state.activeDrag && !state.altCopyDrag) {
    state.cursorPoint = rawPt;
    state.lastSnapHit = null;
    state.lastSmartGuide = null;
    state.lastOtrackHit = null;
    state.lastPolarOrtho = null;
    state.lastMagicPreview = null;
    state.lastStampInspection = null;
    state.hoveredEdgeForLineAttach = null;
    const pickTolM = pickToleranceM(meterPerPx, modifiers) * 1.4;
    state.lastCadPickPreview = findNearestCadFeature(state.grundkartaFeatures, rawPt, pickTolM);
    if (state.lastCadPickPreview) {
      state.lastPickedCadLayer = state.lastCadPickPreview.dxfLayer;
    }
    state.lastLiveHud = buildLiveHud(ctx, rawPt, null, null, null, null);
    ctx.emit();
    return;
  }

  if (state.tool === 'select' && state.pendingSelectGripDrag) {
    const distPx =
      dist2D(
        rawPt[0],
        rawPt[1],
        state.pendingSelectGripDrag.downRawPt[0],
        state.pendingSelectGripDrag.downRawPt[1],
      ) / Math.max(state.pendingSelectGripDrag.meterPerPx, 1e-6);
    if (distPx >= 4) {
      const pending = state.pendingSelectGripDrag;
      state.pendingSelectGripDrag = null;
      state.hoveredSelectGrip = null;
      state.activeDrag = {
        kind: pending.target.kind,
        id: pending.target.id,
        vertexIndex: pending.target.vertexIndex,
        beforeSnap: graph.snapshot(),
      };
    }
  }

  const excludeNodes =
    state.activeDrag?.kind === 'node' ? new Set([state.activeDrag.id]) : undefined;
  let excludeEdges: Set<string> | undefined;
  if (state.activeDrag?.kind === 'node') {
    excludeEdges = new Set(
      graph.edgesConnectedToNode(state.activeDrag.id).map((e) => e.id),
    );
  } else if (state.activeDrag?.kind === 'edge_vertex') {
    excludeEdges = new Set([state.activeDrag.id]);
  }
  const res = resolvePoint(ctx, rawPt, meterPerPx, modifiers, excludeEdges, excludeNodes);
  state.rawCursorPoint = [rawPt[0], rawPt[1]];
  state.cursorPoint = res.pt;
  state.lastSnapHit = res.snap;
  state.lastSmartGuide = res.guide;
  state.lastOtrackHit = res.otrack;
  state.lastPolarOrtho = res.polarOrtho;

  if (state.altCopyDrag) {
    state.altCopyDrag.current = res.pt;
    const dx = res.pt[0] - state.altCopyDrag.origin[0];
    const dy = res.pt[1] - state.altCopyDrag.origin[1];
    state.transformPreview = previewTransformedCoords(graph, state.altCopyDrag.target, {
      kind: 'translate',
      dx,
      dy,
      copy: true,
    });
    state.lastLiveHud = buildLiveHud(ctx, res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
    ctx.emit();
    return;
  }

  if (state.activeDrag) {
    if (state.activeDrag.kind === 'node') {
      graph.moveNode(state.activeDrag.id, res.pt[0], res.pt[1]);
    } else if (
      state.activeDrag.kind === 'edge_vertex' &&
      state.activeDrag.vertexIndex !== undefined
    ) {
      graph.moveEdgeVertex(
        state.activeDrag.id,
        state.activeDrag.vertexIndex,
        res.pt[0],
        res.pt[1],
      );
    } else if (state.activeDrag.kind === 'point') {
      graph.movePointFeature(state.activeDrag.id, res.pt[0], res.pt[1]);
    }
    state.lastLiveHud = buildLiveHud(ctx, res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
    ctx.emit();
    return;
  }

  if (state.tool === 'select' && state.pendingSelectGripDrag && !state.activeDrag) {
    state.lastLiveHud = buildLiveHud(ctx, res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
    ctx.emit();
    return;
  }

  state.lastCadPickPreview = null;
  state.hoveredEdgeForLineAttach = null;
  state.hoveredSelectSummary = null;
  state.hoveredSelectGrip = null;
  state.hoveredPipetteSummary = null;
  state.hoveredDeleteTarget = null;
  if (state.tool === 'select') {
    if (state.selectionOffsetActive && state.selectionOffsetDirection === 'click') {
      refreshSelectionOffsetPreview(ctx, rawPt);
    }
    const pickTolM = pickToleranceM(meterPerPx, modifiers);
    if (!state.selectionOffsetActive) {
      state.hoveredSelectGrip = hitTestSelectedGrip(ctx, rawPt, pickTolM);
    }
    state.hoveredSelectSummary = state.hoveredSelectGrip
      ? 'Dra punkt för att flytta — snäpper mot grundkartan'
      : inspectHoveredObjectsForSelect(ctx, rawPt, pickTolM);
  } else if (state.tool === 'pipette') {
    const pickTolM = pickToleranceM(meterPerPx, modifiers);
    const hoveredPick = pickProvisionAt(ctx, rawPt, pickTolM);
    if (hoveredPick) {
      const lbl =
        hoveredPick.beteckning ||
        formatSymbolTypLabelSv(hoveredPick.symbol_typ ?? '') ||
        hoveredPick.formulering;
      state.hoveredPipetteSummary =
        hoveredPick.formulering && hoveredPick.formulering !== lbl
          ? `Pipett: ${lbl} — ${hoveredPick.formulering}`
          : `Pipett: ${lbl}`;
    }
  } else if (state.tool === 'delete') {
    const pickTolM = pickToleranceM(meterPerPx, modifiers);
    state.hoveredDeleteTarget = resolveDeleteTargetAt(ctx, rawPt, pickTolM);
  } else if (state.tool === 'pick_cad') {
    const pickTolM = pickToleranceM(meterPerPx, modifiers) * 1.4;
    state.lastCadPickPreview = findNearestCadFeature(state.grundkartaFeatures, rawPt, pickTolM);
    if (state.lastCadPickPreview) {
      state.lastPickedCadLayer = state.lastCadPickPreview.dxfLayer;
    }
  } else if (state.tool === 'magic_fill') {
    state.lastMagicPreview = previewMagicFill(
      graph,
      res.pt,
      state.targetFillLayer,
      state.magicFillGapTolM,
      { boundaryFilter: state.egenskapsBoundaryFilter },
    );
    if (state.activeLegendMeta && state.lastMagicPreview.ok) {
      state.lastStampInspection = inspectCellProvisions(
        graph,
        state.lastMagicPreview.outer,
        state.lastMagicPreview.holes,
        state.targetFillLayer,
        applyVerticalBoundsToProps(state, state.defaultFillProps, state.targetFillLayer),
        {
          combineUse:
            state.targetFillLayer === 'anvandningsomrade' &&
            (state.combineUseMode || Boolean(modifiers?.shift)),
        },
      );
    } else {
      state.lastStampInspection = null;
    }
  } else if (
    state.tool === 'egenskapslinje' &&
    state.activeLegendMeta &&
    state.legendLineMode === 'edge'
  ) {
    const pickTolM = pickToleranceM(meterPerPx, modifiers) * 1.3;
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
    state.hoveredEdgeForLineAttach = edgeHit ? graph.getEdgePolyline(edgeHit.edgeId) : null;
  } else if (state.tool === 'rect_3click' && state.draftPoints.length === 2) {
    state.lastRectPreview = buildThreeClickRectangle(
      state.draftPoints[0],
      state.draftPoints[1],
      res.pt,
    );
  } else if (state.tool === 'parallel_offset' && state.offsetSourceEdgeId) {
    const edgePoly = graph.getEdgePolyline(state.offsetSourceEdgeId);
    if (edgePoly.length >= 2) {
      try {
        const preview = parallelOffsetPolyline(
          edgePoly,
          state.parallelDistanceM,
          rawPt,
        );
        state.lastOffsetPreview = preview;
        state.lastOffsetPreviews = preview.length >= 2 ? [preview] : [];
      } catch {
        state.lastOffsetPreview = null;
        state.lastOffsetPreviews = [];
      }
    }
  } else if (state.tool === 'measure' && state.draftPoints.length >= 1 && !state.measureLocked) {
    state.lastMeasureResult = measurePath([...state.draftPoints, res.pt]);
  } else if (state.tool === 'arc_3pt') {
    if (state.arcMode === 'arc' && state.draftPoints.length === 2) {
      const arc = buildThreePointArc(state.draftPoints[0], state.draftPoints[1], res.pt);
      state.lastArcPreview = arc.ok ? arc : null;
    } else if (state.arcMode === 'circle' && state.draftPoints.length === 1) {
      const circ = buildCircleFromCenterEdge(state.draftPoints[0], res.pt);
      state.lastArcPreview = circ.ok ? circ : null;
    } else {
      state.lastArcPreview = null;
    }
  } else if (state.tool === 'transform' && state.transformTarget && state.draftPoints.length >= 1) {
    if (state.transformMode === 'move' || state.transformMode === 'copy') {
      const base = state.draftPoints[0];
      state.transformPreview = previewTransformedCoords(graph, state.transformTarget, {
        kind: 'translate',
        dx: res.pt[0] - base[0],
        dy: res.pt[1] - base[1],
        copy: state.transformMode === 'copy',
      });
      state.transformMirrorLine = null;
    } else if (state.transformMode === 'mirror') {
      state.transformMirrorLine = [state.draftPoints[0], res.pt];
      state.transformPreview = previewTransformedCoords(graph, state.transformTarget, {
        kind: 'mirror',
        lineA: state.draftPoints[0],
        lineB: res.pt,
        copy: state.transformMirrorKeepCopy,
      });
    } else if (state.transformMode === 'rotate') {
      const pivot = state.draftPoints[0];
      const angDeg =
        state.draftPoints.length >= 2
          ? (((Math.atan2(res.pt[1] - pivot[1], res.pt[0] - pivot[0]) -
              Math.atan2(
                state.draftPoints[1][1] - pivot[1],
                state.draftPoints[1][0] - pivot[0],
              )) *
              180) /
              Math.PI +
              360) %
            360
          : state.transformAngleDeg;
      state.transformPreview = previewTransformedCoords(graph, state.transformTarget, {
        kind: 'rotate',
        origin: pivot,
        angleDeg: angDeg,
      });
      state.transformMirrorLine = null;
    }
  }

  state.lastLiveHud = buildLiveHud(ctx, res.pt, res.snap, res.otrack, res.polarOrtho, res.guide);
  ctx.emit();
}
