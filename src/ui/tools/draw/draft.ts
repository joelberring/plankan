import {
  applyProvisionToCell,
  buildCircleFromCenterEdge,
  buildThreeClickRectangle,
  buildThreePointArc,
  commitMagicFill,
  ensureClosedRing,
  fillOverArea,
  followEdgePath,
  formatera,
  GEOM_TOL_M,
  measurePath,
  parseCadNumericInput,
  previewMagicFill,
  signedRingArea,
  splitAreaWithLine,
  transformGraphTarget,
  type BoundaryRole,
  type Coord2D,
  type FeatureProperties,
  type MagicFillCommitResult,
  type SnapHit,
  type TransformSpec,
} from '../../../engine';
import { recordMutation } from './history';
import { hitTestFace } from './hitTest';
import { addIllustrationTextAt } from './provisions';
import { commitDirectionalOffsetFromSelection } from './selectionOffset';
import { startM2p } from './snapResolve';
import {
  applyVerticalBoundsToProps,
  freshFeatureProps,
  getTopSelection,
  replaceSelection,
} from './state';
import {
  CAD_TOOL_LABELS_SV,
  ROLE_BY_FACE_LAYER,
  type DrawContext,
} from './types';

export function appendDraftPoint(ctx: DrawContext, pt: Coord2D, snap: SnapHit | null): void {
  const { state, graph } = ctx;
  if (state.followEdge && state.draftPoints.length > 0 && snap) {
    const prev = state.draftPoints[state.draftPoints.length - 1];
    if (snap.target.edgeId && snap.target.source === 'graph') {
      const edgePoly = graph.getEdgePolyline(snap.target.edgeId);
      const followed = followEdgePath(edgePoly, false, prev, pt, 0.25);
      if (followed && followed.length > 0) {
        for (const fp of followed) {
          state.draftPoints.push(fp);
        }
        ctx.emit();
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
          state.draftPoints.push(fp);
        }
        ctx.emit();
        return;
      }
    }
  }
  state.draftPoints.push(pt);
  ctx.emit();
}

export function commitMagicFillAt(
  ctx: DrawContext,
  pt: Coord2D,
  properties: FeatureProperties = ctx.state.defaultFillProps,
  gapTolOverrideM?: number,
): MagicFillCommitResult {
  const { state, graph } = ctx;
  let result: MagicFillCommitResult = {
    ok: false,
    targetLayer: state.targetFillLayer,
    reason: 'Kunde inte fylla yta.',
    openGaps: [],
    looseEnds: [],
  };
  const tol = gapTolOverrideM ?? state.magicFillGapTolM;
  const useSmartApply =
    Boolean(state.activeLegendMeta) || state.targetFillLayer === 'anvandningsomrade';
  recordMutation(
    ctx,
    state.activeLegendMeta
      ? `Sätt ${state.activeLegendMeta.title} på yta`
      : `Fyll yta (${state.targetFillLayer})`,
    () => {
      if (useSmartApply) {
        const preview = previewMagicFill(graph, pt, state.targetFillLayer, tol, {
          boundaryFilter: state.egenskapsBoundaryFilter,
        });
        if (!preview.ok) {
          result = preview;
          return false;
        }
        const role: BoundaryRole =
          state.targetFillLayer === 'egenskapsomrade' &&
          state.egenskapsBoundaryFilter === 'secondary'
            ? 'sekundar_egenskapsgrans'
            : ROLE_BY_FACE_LAYER[state.targetFillLayer];
        for (const gap of preview.bridgedGaps) {
          graph.addEdge([[gap.ax, gap.ay], [gap.bx, gap.by]], [role], {}, {
            snapTolM: GEOM_TOL_M,
            autoNodeIntersections: true,
          });
        }
        const applied = applyProvisionToCell(
          graph,
          state.targetFillLayer,
          preview.outer,
          preview.holes,
          applyVerticalBoundsToProps(
            state,
            freshFeatureProps(properties),
            state.targetFillLayer,
          ),
          { toggleIfSame: Boolean(state.activeLegendMeta) },
        );
        if (!applied.ok) return false;
        if (applied.faceId) {
          replaceSelection(state, { kind: 'face', id: applied.faceId });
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
        graph,
        pt,
        state.targetFillLayer,
        applyVerticalBoundsToProps(
          state,
          freshFeatureProps(properties),
          state.targetFillLayer,
        ),
        tol,
        true,
        { boundaryFilter: state.egenskapsBoundaryFilter },
      );
      result = committed;
      if (!committed.ok) return false;
      replaceSelection(state, { kind: 'face', id: committed.faceId });
      return true;
    },
  );
  return result;
}

export function applySelectedRotation(
  ctx: DrawContext,
  origin: Coord2D,
  angleDeg = ctx.state.transformAngleDeg,
  copy = false,
): boolean {
  const { state, graph } = ctx;
  const sel = getTopSelection(state);
  const target =
    state.transformTarget ??
    (sel &&
    (sel.kind === 'face' ||
      sel.kind === 'edge' ||
      sel.kind === 'point')
      ? sel
      : null);
  if (!target) {
    state.statusMessage = { kind: 'err', text: 'Markera ett objekt att rotera först.' };
    ctx.emit();
    return false;
  }
  const spec: TransformSpec = { kind: 'rotate', origin, angleDeg, copy };
  return recordMutation(ctx, `Rotera ${formatera(angleDeg, 1)}°`, () => {
    const tr = transformGraphTarget(graph, target, spec);
    if (!tr.ok) {
      state.statusMessage = { kind: 'err', text: tr.message ?? 'Kunde inte rotera objektet.' };
      return false;
    }
    if (tr.newTarget) {
      state.transformTarget = tr.newTarget;
      replaceSelection(state, tr.newTarget);
    }
    state.draftPoints = [];
    state.transformPreview = null;
    state.statusMessage = {
      kind: 'info',
      text: `Roterade objektet ${formatera(angleDeg, 1)}°.`,
    };
    return true;
  });
}

export function submitNumericInput(
  ctx: DrawContext,
  rawInput: string,
  _meterPerPx = 0.25,
): { readonly ok: boolean; readonly message?: string } {
  const { state, graph } = ctx;
  if (rawInput.trim().toLowerCase() === 'm2p') {
    startM2p(ctx);
    return { ok: true, message: 'Mittpunkt (2 pkt) aktiverat: klicka två referenspunkter.' };
  }
  const anchor =
    state.draftPoints.length > 0 ? state.draftPoints[state.draftPoints.length - 1] : null;
  const parsed = parseCadNumericInput(rawInput, anchor, state.lastAngleRad, state.angleUnit);
  if (!parsed.ok) {
    state.statusMessage = { kind: 'err', text: parsed.error };
    ctx.emit();
    return { ok: false, message: parsed.error };
  }

  if (state.tool === 'magic_fill' && state.activeLegendMeta) {
    // Typing coordinates while an area provision is active smoothly switches to polygon drawing
    state.legendAreaMode = 'polygon';
    state.fillOverClipsSameLayer = state.activeLegendMeta.targetLayer === 'anvandningsomrade';
    state.tool = 'fill_over';
    state.lastMagicPreview = null;
    state.lastStampInspection = null;
  }

  if (
    state.tool === 'planomradesgrans' ||
    state.tool === 'anvandningsgrans' ||
    state.tool === 'egenskapsgrans' ||
    state.tool === 'sekundar_egenskapsgrans' ||
    state.tool === 'administrativ_grans' ||
    state.tool === 'egenskapslinje' ||
    state.tool === 'illustration_linje' ||
    state.tool === 'split_area' ||
    state.tool === 'fill_over' ||
    state.tool === 'rect_3click' ||
    state.tool === 'measure' ||
    state.tool === 'arc_3pt'
  ) {
    if (anchor) {
      state.lastAngleRad = Math.atan2(
        parsed.point[1] - anchor[1],
        parsed.point[0] - anchor[0],
      );
    }
    state.draftPoints.push(parsed.point);
    if (state.tool === 'measure') {
      state.lastMeasureResult = measurePath(state.draftPoints);
    } else if (state.tool === 'arc_3pt') {
      if (state.arcMode === 'circle' && state.draftPoints.length === 2) {
        const circ = buildCircleFromCenterEdge(state.draftPoints[0], state.draftPoints[1]);
        state.draftPoints = [];
        state.lastArcPreview = null;
        if (circ.ok) {
          recordMutation(ctx, 'Rita cirkel (numeriskt)', () => {
            const ids = graph.addEdge(circ.points, [state.arcTargetRole], circ.metadata);
            if (ids.length > 0) replaceSelection(state, { kind: 'edge', id: ids[0] });
            state.statusMessage = {
              kind: 'info',
              text: `Cirkel ritad (R=${formatera(circ.radiusM, 2)} m, pilhöjd ${formatera(circ.maxSagittaM * 1000, 1)} mm).`,
            };
            return ids.length > 0;
          });
          return { ok: true, message: state.statusMessage?.text };
        }
      } else if (state.arcMode === 'arc' && state.draftPoints.length === 3) {
        const arc = buildThreePointArc(
          state.draftPoints[0],
          state.draftPoints[1],
          state.draftPoints[2],
        );
        state.draftPoints = [];
        state.lastArcPreview = null;
        if (arc.ok) {
          recordMutation(ctx, 'Rita 3-punktsbåge (numeriskt)', () => {
            const ids = graph.addEdge(arc.points, [state.arcTargetRole], arc.metadata);
            if (ids.length > 0) replaceSelection(state, { kind: 'edge', id: ids[0] });
            state.statusMessage = {
              kind: 'info',
              text: `Båge ritad (R=${formatera(arc.radiusM, 2)} m, pilhöjd ${formatera(arc.maxSagittaM * 1000, 1)} mm).`,
            };
            return ids.length > 0;
          });
          return { ok: true, message: state.statusMessage?.text };
        }
      }
    } else if (state.tool === 'rect_3click' && state.draftPoints.length === 3) {
      const rect = buildThreeClickRectangle(
        state.draftPoints[0],
        state.draftPoints[1],
        state.draftPoints[2],
      );
      state.draftPoints = [];
      state.lastRectPreview = null;
      if (rect) {
        const activeTitle = state.activeLegendMeta?.title;
        recordMutation(
          ctx,
          activeTitle ? `Rita ${activeTitle} (rektangel)` : 'Rita rektangel (numeriskt)',
          () => {
            const applied = applyProvisionToCell(
              graph,
              state.rectTargetLayer,
              rect,
              [],
              applyVerticalBoundsToProps(
                state,
                freshFeatureProps(state.defaultFillProps),
                state.rectTargetLayer,
              ),
              { toggleIfSame: false },
            );
            if (applied.faceId) {
              replaceSelection(state, { kind: 'face', id: applied.faceId });
            }
            return applied.ok;
          },
        );
      }
    }
    state.statusMessage = { kind: 'info', text: parsed.description };
    ctx.emit();
    return { ok: true, message: parsed.description };
  }

  if (state.tool === 'egenskapspunkt') {
    recordMutation(ctx, 'Lägg till punkt (numeriskt)', () => {
      const id = graph.addPointFeature(
        state.targetPointLayer,
        parsed.point[0],
        parsed.point[1],
        freshFeatureProps(state.defaultPointProps),
      );
      replaceSelection(state, { kind: 'point', id });
      return true;
    });
    return { ok: true, message: parsed.description };
  }

  if (state.tool === 'illustration_text') {
    addIllustrationTextAt(ctx, parsed.point);
    return { ok: true, message: parsed.description };
  }

  state.statusMessage = { kind: 'info', text: parsed.description };
  ctx.emit();
  return { ok: true, message: parsed.description };
}

export function confirmDraft(ctx: DrawContext): boolean {
  const { state, graph } = ctx;
  if (state.tool === 'planomradesgrans' && state.draftPoints.length >= 2) {
    const pts = [...state.draftPoints];
    state.draftPoints = [];
    const closed = pts.length >= 3 ? ensureClosedRing(pts) : pts;
    const areaM2 = closed.length >= 4 ? Math.abs(signedRingArea(closed)) : 0;

    if (closed.length >= 4 && areaM2 > 0.01) {
      return recordMutation(ctx, 'Rita plangräns (planområde)', () => {
        const existingPlanFaces = Array.from(graph.faces.values()).filter(
          (f) => f.layer === 'planomrade',
        );
        const preservedProps: FeatureProperties =
          existingPlanFaces.length > 0
            ? { ...existingPlanFaces[0].properties }
            : { ...state.defaultFillProps };
        for (const oldPlan of existingPlanFaces) {
          graph.deleteFace(oldPlan.id);
        }
        const fid = graph.addFace(
          'planomrade',
          closed,
          [],
          preservedProps,
          'planomradesgrans',
        );
        replaceSelection(state, { kind: 'face', id: fid });
        state.statusMessage = {
          kind: 'info',
          text: `Plangräns / planområde ritad (${formatera(areaM2, 1)} m²).`,
        };
        return true;
      });
    }

    return recordMutation(ctx, 'Rita Plangräns', () => {
      const ids = graph.addEdge(pts, ['planomradesgrans'], {}, {
        snapTolM: GEOM_TOL_M,
        autoNodeIntersections: true,
      });
      if (ids.length > 0) {
        replaceSelection(state, { kind: 'edge', id: ids[0] });
        state.statusMessage = { kind: 'info', text: 'Plangränslinje ritad.' };
      }
      return ids.length > 0;
    });
  }

  if (
    (state.tool === 'anvandningsgrans' ||
      state.tool === 'egenskapsgrans' ||
      state.tool === 'sekundar_egenskapsgrans' ||
      state.tool === 'administrativ_grans' ||
      state.tool === 'egenskapslinje') &&
    state.draftPoints.length >= 2
  ) {
    const pts = [...state.draftPoints];
    state.draftPoints = [];
    const role: BoundaryRole = state.tool;
    const props =
      state.tool === 'egenskapslinje'
        ? freshFeatureProps(state.defaultLineProps)
        : state.tool === 'administrativ_grans'
          ? freshFeatureProps(state.defaultAdminLineProps)
          : {};
    const toolLabel = CAD_TOOL_LABELS_SV[state.tool];
    return recordMutation(ctx, `Rita ${toolLabel}`, () => {
      const ids = graph.addEdge(pts, [role], props, {
        snapTolM: GEOM_TOL_M,
        autoNodeIntersections: true,
      });
      if (ids.length > 0) {
        replaceSelection(state, { kind: 'edge', id: ids[0] });
        state.statusMessage = {
          kind: 'info',
          text:
            state.tool === 'egenskapslinje'
              ? 'Egenskapslinje ritad.'
              : state.tool === 'administrativ_grans'
                ? 'Administrativ gräns ritad.'
                : `${toolLabel} ritad — använd «Fyll yta» för att fylla slutna områden.`,
        };
      }
      return ids.length > 0;
    });
  }

  if (state.tool === 'illustration_linje' && state.draftPoints.length >= 2) {
    const pts = [...state.draftPoints];
    state.draftPoints = [];
    return recordMutation(ctx, 'Rita illustrationslinje', () => {
      const id = graph.addIllustrationLine(pts);
      if (id) {
        replaceSelection(state, { kind: 'illustration_linje', id });
        state.statusMessage = {
          kind: 'info',
          text: 'Illustrationslinje ritad (exkluderas från NGP).',
        };
      }
      return Boolean(id);
    });
  }

  if (state.tool === 'split_area' && state.draftPoints.length >= 2) {
    let faceId = state.splitAreaFaceId;
    const pts = [...state.draftPoints];
    if (!faceId) {
      for (let i = 0; i < pts.length - 1 && !faceId; i++) {
        for (const t of [0.5, 0.25, 0.75]) {
          const sx = pts[i][0] + t * (pts[i + 1][0] - pts[i][0]);
          const sy = pts[i][1] + t * (pts[i + 1][1] - pts[i][1]);
          faceId = hitTestFace(ctx, [sx, sy]);
          if (faceId) break;
        }
      }
    }
    state.draftPoints = [];
    state.splitAreaFaceId = null;
    if (!faceId) {
      state.statusMessage = {
        kind: 'err',
        text: 'Delningslinjen träffar ingen yta att dela.',
      };
      ctx.emit();
      return false;
    }
    const targetFaceId = faceId;
    return recordMutation(ctx, 'Dela yta med linje', () => {
      const sp = splitAreaWithLine(graph, targetFaceId, pts);
      if (!sp.ok) {
        state.statusMessage = { kind: 'err', text: sp.message ?? 'Kunde inte dela yta.' };
        return false;
      }
      if (sp.newFaceIds && sp.newFaceIds.length > 0) {
        replaceSelection(state, { kind: 'face', id: sp.newFaceIds[0] });
        state.statusMessage = {
          kind: 'info',
          text: `Ytan delades i ${sp.newFaceIds.length} delar.`,
        };
      }
      return true;
    });
  }

  if (state.tool === 'fill_over' && state.draftPoints.length >= 3) {
    const pts = [...state.draftPoints];
    state.draftPoints = [];
    const closed = ensureClosedRing(pts);
    const areaM2 = closed.length >= 4 ? Math.abs(signedRingArea(closed)) : 0;
    if (closed.length < 4 || areaM2 <= 0.01) {
      state.statusMessage = {
        kind: 'err',
        text: 'Ytan är för liten eller saknar area — klicka minst 3 hörn som inte ligger på linje.',
      };
      ctx.emit();
      return false;
    }
    const activeTitle = state.activeLegendMeta?.title;
    return recordMutation(ctx, activeTitle ? `Rita ${activeTitle}` : 'Fyll över', () => {
      const props = applyVerticalBoundsToProps(
        state,
        freshFeatureProps(state.defaultFillProps),
        state.targetFillLayer,
      );
      if (!state.fillOverClipsSameLayer || state.targetFillLayer === 'egenskapsomrade') {
        const applied = applyProvisionToCell(
          graph,
          state.targetFillLayer,
          closed,
          [],
          props,
          { toggleIfSame: false },
        );
        if (applied.faceId) {
          replaceSelection(state, { kind: 'face', id: applied.faceId });
        }
        const baseText = activeTitle ? `${activeTitle} ritad.` : 'Egenskapsyta ritad.';
        state.statusMessage = {
          kind: 'info',
          text: applied.warning ? `${baseText} ${applied.warning}` : baseText,
        };
        return applied.ok;
      }
      const fo = fillOverArea(
        graph,
        state.targetFillLayer,
        closed,
        [],
        props,
      );
      replaceSelection(state, { kind: 'face', id: fo.createdFaceId });
      state.statusMessage = {
        kind: 'info',
        text: activeTitle
          ? `${activeTitle} ritad (eventuella överlapp klippta).`
          : 'Yta ritad (eventuella överlapp klippta).',
      };
      return true;
    });
  }

  if (state.tool === 'select' && state.selectionOffsetActive) {
    return commitDirectionalOffsetFromSelection(ctx);
  }

  if (state.tool === 'measure' && state.draftPoints.length >= 2) {
    state.lastMeasureResult = measurePath(state.draftPoints);
    state.measureLocked = true;
    ctx.emit();
    return true;
  }

  return false;
}

export function backspace(ctx: DrawContext): boolean {
  const { state } = ctx;
  if (state.draftPoints.length === 0) return false;
  state.draftPoints = state.draftPoints.slice(0, -1);
  state.lastRectPreview = null;
  state.lastArcPreview = null;
  if (state.draftPoints.length === 0) {
    state.splitAreaFaceId = null;
  }
  if (state.tool === 'measure') {
    state.lastMeasureResult = state.draftPoints.length >= 2 ? measurePath(state.draftPoints) : null;
  }
  ctx.emit();
  return true;
}

export function cancel(ctx: DrawContext): void {
  const { state, graph } = ctx;
  if (state.activeDrag) {
    graph.restoreSnapshot(state.activeDrag.beforeSnap);
    state.activeDrag = null;
  }
  state.pendingSelectGripDrag = null;
  state.hoveredSelectGrip = null;
  state.altCopyDrag = null;
  state.draftPoints = [];
  state.lastSnapHit = null;
  state.lastSmartGuide = null;
  state.lastOtrackHit = null;
  state.lastPolarOrtho = null;
  state.otrackPoints = [];
  state.m2pActive = false;
  state.m2pFirstPoint = null;
  state.lastMeasureResult = null;
  state.measureLocked = false;
  state.lastArcPreview = null;
  state.filletFirstEdge = null;
  state.chamferFirstEdge = null;
  state.mergeFirstFaceId = null;
  state.transformTarget = null;
  state.transformPreview = null;
  state.transformMirrorLine = null;
  state.lastLiveHud = null;
  state.lastMagicPreview = null;
  state.lastStampInspection = null;
  state.lastCadPickPreview = null;
  state.hoveredEdgeForLineAttach = null;
  state.hoveredSelectSummary = null;
  state.hoveredPipetteSummary = null;
  state.hoveredDeleteTarget = null;
  state.lastRectPreview = null;
  state.lastOffsetPreview = null;
  state.lastOffsetPreviews = [];
  state.selectionOffsetActive = false;
  state.offsetSourceEdgeId = null;
  state.splitAreaFaceId = null;
  state.statusMessage = null;
  ctx.emit();
}
