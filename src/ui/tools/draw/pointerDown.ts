import {
  computeMidBetweenTwoPoints,
  dist2D,
  findNearestCadFeature,
  formatera,
  GEOM_TOL_M,
  transformGraphTarget,
  type Coord2D,
  type FeatureProperties,
} from '../../../engine';
import { appendDraftPoint, confirmDraft } from './draft';
import { pushHistory, recordMutation } from './history';
import {
  hitTestEdge,
  hitTestSelectedGrip,
  resolveSelectionTarget,
} from './hitTest';
import { handleAreaPointerDown } from './pointerDownArea';
import { handleEditToolPointerDown } from './pointerDownEdit';
import { addIllustrationTextAt, pickProvisionAt } from './provisions';
import { performSelectClick } from './selection';
import { commitDirectionalOffsetFromSelection } from './selectionOffset';
import { resolvePoint } from './snapResolve';
import {
  freshFeatureProps,
  pickToleranceM,
  replaceSelection,
} from './state';
import { activateLegendPlacement } from './toolConfig';
import {
  formatSymbolTypLabelSv,
  type DrawContext,
  type PointerModifiers,
} from './types';

export function handlePointerDown(
  ctx: DrawContext,
  rawPt: Coord2D,
  meterPerPx = 0.25,
  modifiers?: PointerModifiers,
): void {
  const { state, graph } = ctx;
  const pickTolM = pickToleranceM(meterPerPx, modifiers);
  const res = resolvePoint(ctx, rawPt, meterPerPx, modifiers);
  let pt = res.pt;
  state.cursorPoint = pt;
  state.lastSnapHit = res.snap;
  state.lastSmartGuide = res.guide;
  state.lastOtrackHit = res.otrack;
  state.lastPolarOrtho = res.polarOrtho;

  // 0. AutoCAD M2P one-shot midpoint-between-2-points capture
  if (state.m2pActive) {
    if (!state.m2pFirstPoint) {
      state.m2pFirstPoint = pt;
      state.statusMessage = {
        kind: 'info',
        text: 'Mittpunkt (2 pkt): klicka andra referenspunkten för exakt mittpunkt.',
      };
      ctx.emit();
      return;
    }
    const midHit = computeMidBetweenTwoPoints(state.m2pFirstPoint, pt);
    state.m2pActive = false;
    state.m2pFirstPoint = null;
    pt = midHit.at;
    state.cursorPoint = pt;
    state.lastSnapHit = midHit;
    state.statusMessage = {
      kind: 'info',
      text: `Mittpunkt (2 pkt): (${formatera(pt[0], 2)}, ${formatera(pt[1], 2)}).`,
    };
  }

  // 0b. Pipette tool: pick provision from existing face/edge/point
  if (state.tool === 'pipette') {
    const picked = pickProvisionAt(ctx, rawPt, pickTolM);
    if (!picked) {
      state.statusMessage = {
        kind: 'err',
        text: 'Ingen bestämmelse hittades på klickad plats.',
      };
      ctx.emit();
      return;
    }
    state.lastPickedProvision = picked;
    const displayLabel =
      picked.beteckning ||
      formatSymbolTypLabelSv(picked.symbol_typ ?? '') ||
      picked.formulering;
    if (state.onProvisionPickedCallback) {
      state.onProvisionPickedCallback(picked);
      if (!state.statusMessage || state.statusMessage.kind !== 'info') {
        state.statusMessage = {
          kind: 'info',
          text: `Hämtade bestämmelse med pipett: ${displayLabel}`,
        };
        ctx.emit();
      }
    } else {
      activateLegendPlacement(
        ctx,
        {
          id: picked.katalog_uuid || picked.beteckning || picked.sourceId,
          title: displayLabel,
          formulering: picked.formulering,
          targetLayer: picked.targetLayer,
          anvandningsform: picked.anvandningsform,
        },
        freshFeatureProps(picked.properties),
      );
      if (picked.vertikal_avgransning_min !== null || picked.vertikal_avgransning_max !== null) {
        state.activeVerticalBounds = {
          min: picked.vertikal_avgransning_min,
          max: picked.vertikal_avgransning_max,
        };
      }
      state.statusMessage = {
        kind: 'info',
        text: `Hämtade bestämmelse med pipett: ${displayLabel}`,
      };
      ctx.emit();
    }
    return;
  }

  // 1. Select / Ctrl+click point edit / Alt+drag copy / direct grip drag
  if (state.tool === 'select') {
    state.rawCursorPoint = [rawPt[0], rawPt[1]];
    if (
      state.selectionOffsetActive &&
      state.selectionOffsetDirection === 'click' &&
      !modifiers?.alt &&
      !modifiers?.ctrl
    ) {
      commitDirectionalOffsetFromSelection(ctx, { sidePt: rawPt });
      return;
    }

    if (modifiers?.alt) {
      const target = resolveSelectionTarget(ctx, rawPt, pickTolM);
      if (target) {
        replaceSelection(state, target);
        state.altCopyDrag = { target, origin: pt, current: pt };
        state.statusMessage = {
          kind: 'info',
          text: 'Alt-dra kopia: släpp på målposition.',
        };
        ctx.emit();
        return;
      }
    }

    if (modifiers?.ctrl) {
      const edgeHit = hitTestEdge(ctx, rawPt, pickTolM);
      if (edgeHit) {
        if (edgeHit.vertexIndex !== null) {
          recordMutation(ctx, 'Ta bort hörn', () =>
            graph.removeVertexFromEdge(edgeHit.edgeId, edgeHit.vertexIndex!),
          );
        } else {
          recordMutation(
            ctx,
            'Lägg till punkt',
            () => graph.insertVertexOnEdge(edgeHit.edgeId, pt) !== null,
          );
        }
        return;
      }
    }

    if (!modifiers?.shift && !state.selectionOffsetActive) {
      const grip = hitTestSelectedGrip(ctx, rawPt, pickTolM);
      if (grip) {
        state.pendingSelectGripDrag = {
          target: grip,
          downRawPt: [rawPt[0], rawPt[1]],
          meterPerPx,
        };
        state.hoveredSelectGrip = grip;
        ctx.emit();
        return;
      }
    }

    performSelectClick(ctx, rawPt, pickTolM, modifiers);
    return;
  }

  // 1b. Pick geometry directly from visible Grundkarta / CAD underlay
  if (state.tool === 'pick_cad') {
    state.cursorPoint = rawPt;
    state.lastSnapHit = null;
    state.lastSmartGuide = null;
    state.lastOtrackHit = null;
    state.lastPolarOrtho = null;
    const hit = findNearestCadFeature(state.grundkartaFeatures, rawPt, pickTolM * 1.4);
    if (!hit) {
      state.statusMessage = {
        kind: 'err',
        text:
          state.grundkartaFeatures.length === 0
            ? 'Ingen synlig grundkarta eller CAD-ritning att hämta från. Öppna en DWG/DXF under Steg 1 Underlag eller tänd lager under fliken Lager.'
            : 'Ingen CAD-linje eller yta nära klickpunkten — peka på en kant eller inuti en sluten CAD-yta.',
      };
      ctx.emit();
      return;
    }
    state.lastPickedCadLayer = hit.dxfLayer;
    const role = state.pickCadTargetRole;
    const roleLabel =
      role === 'planomradesgrans'
        ? 'Plangräns / planområde'
        : role === 'anvandningsgrans'
          ? 'Användningsgräns'
          : role === 'egenskapsgrans'
            ? 'Egenskapsgräns'
            : 'Egenskapslinje';

    recordMutation(ctx, `Hämta från CAD (${hit.dxfLayer})`, () => {
      if (role === 'planomradesgrans' && hit.kind === 'polygon' && hit.areaM2 !== null && hit.areaM2 > 0.01) {
        const existingPlans = Array.from(graph.faces.values()).filter((f) => f.layer === 'planomrade');
        const preserved: FeatureProperties = existingPlans.length > 0 ? { ...existingPlans[0].properties } : {};
        for (const old of existingPlans) graph.deleteFace(old.id);
        const fid = graph.addFace('planomrade', hit.coords, [...hit.holes], preserved, 'planomradesgrans');
        replaceSelection(state, { kind: 'face', id: fid });
        state.statusMessage = {
          kind: 'info',
          text: `Hämtade planområde (${formatera(hit.areaM2, 1)} m²) från CAD-lagret «${hit.dxfLayer}».`,
        };
        return true;
      }
      const ids = graph.addEdge(hit.coords, [role], {}, {
        snapTolM: GEOM_TOL_M,
        autoNodeIntersections: true,
      });
      for (const hole of hit.holes) {
        graph.addEdge(hole, [role], {}, {
          snapTolM: GEOM_TOL_M,
          autoNodeIntersections: true,
        });
      }
      if (ids.length > 0) {
        replaceSelection(state, { kind: 'edge', id: ids[0] });
        state.statusMessage = {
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
    state.tool === 'egenskapslinje' &&
    state.activeLegendMeta &&
    state.legendLineMode === 'edge'
  ) {
    const edgeHit = hitTestEdge(ctx, rawPt, pickTolM * 1.3);
    if (!edgeHit) {
      state.statusMessage = {
        kind: 'err',
        text: 'Klicka på en befintlig gränslinje (eller byt till «Rita ny linje» ovan).',
      };
      ctx.emit();
      return;
    }
    const edge = graph.edges.get(edgeHit.edgeId);
    if (edge) {
      const meta = state.activeLegendMeta;
      const fresh = freshFeatureProps(state.defaultLineProps);
      recordMutation(ctx, `Uppdatera ${meta.title} på linje`, () => {
        const resToggle = graph.toggleEdgeLineProvision(edge.id, fresh);
        if (resToggle.edgeDeleted) {
          state.selectedItems = state.selectedItems.filter(
            (s) => !(s.kind === 'edge' && s.id === edge.id),
          );
          state.statusMessage = {
            kind: 'info',
            text: `Tog bort ${meta.title} från gränslinjen.`,
          };
        } else if (resToggle.action === 'removed') {
          state.statusMessage = {
            kind: 'info',
            text:
              resToggle.remainingCount > 0
                ? `Tog bort ${meta.title} (${resToggle.remainingCount} kvar på linjen).`
                : `Tog bort ${meta.title} från gränslinjen.`,
          };
        } else {
          replaceSelection(state, { kind: 'edge', id: edge.id });
          state.statusMessage = {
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
    state.tool === 'planomradesgrans' ||
    state.tool === 'anvandningsgrans' ||
    state.tool === 'egenskapsgrans' ||
    state.tool === 'sekundar_egenskapsgrans' ||
    state.tool === 'administrativ_grans' ||
    state.tool === 'egenskapslinje' ||
    state.tool === 'illustration_linje'
  ) {
    const canCloseLoop =
      state.tool !== 'egenskapslinje' &&
      state.tool !== 'illustration_linje' &&
      state.draftPoints.length >= 3 &&
      dist2D(pt[0], pt[1], state.draftPoints[0][0], state.draftPoints[0][1]) <= pickTolM;
    if (canCloseLoop) {
      state.draftPoints.push([state.draftPoints[0][0], state.draftPoints[0][1]]);
      confirmDraft(ctx);
      return;
    }
    appendDraftPoint(ctx, pt, res.snap);
    return;
  }

  // 3. Point placement & illustration text
  if (state.tool === 'egenskapspunkt') {
    recordMutation(ctx, 'Lägg till punktbestämmelse', () => {
      const id = graph.addPointFeature(
        state.targetPointLayer,
        pt[0],
        pt[1],
        freshFeatureProps(state.defaultPointProps),
      );
      replaceSelection(state, { kind: 'point', id });
      state.statusMessage = { kind: 'info', text: 'Egenskapspunkt placerad.' };
      return true;
    });
    return;
  }

  if (state.tool === 'illustration_text') {
    addIllustrationTextAt(ctx, pt);
    return;
  }

  if (handleAreaPointerDown(ctx, rawPt, pt, res.snap, pickTolM, modifiers)) {
    return;
  }

  handleEditToolPointerDown(ctx, rawPt, pt, pickTolM);
}

export function handlePointerUp(
  ctx: DrawContext,
  rawPt: Coord2D,
  meterPerPx = 0.25,
  modifiers?: PointerModifiers,
): void {
  const { state, graph } = ctx;

  if (state.altCopyDrag) {
    const drag = state.altCopyDrag;
    state.altCopyDrag = null;
    state.transformPreview = null;
    const res = resolvePoint(ctx, rawPt, meterPerPx, modifiers);
    const dx = res.pt[0] - drag.origin[0];
    const dy = res.pt[1] - drag.origin[1];
    if (Math.hypot(dx, dy) > 1e-4) {
      recordMutation(ctx, 'Kopiera (Alt-dra)', () => {
        const tr = transformGraphTarget(graph, drag.target, {
          kind: 'translate',
          dx,
          dy,
          copy: true,
        });
        if (tr.ok && tr.newTarget) {
          replaceSelection(state, tr.newTarget);
        }
        return tr.ok;
      });
    }
    ctx.emit();
    return;
  }

  if (state.pendingSelectGripDrag) {
    const pending = state.pendingSelectGripDrag;
    state.pendingSelectGripDrag = null;
    state.hoveredSelectGrip = null;
    const pickTolM = pickToleranceM(pending.meterPerPx, modifiers);
    performSelectClick(ctx, pending.downRawPt, pickTolM, modifiers);
    return;
  }

  if (!state.activeDrag) return;
  const before = state.activeDrag.beforeSnap;
  const after = graph.snapshot();
  state.activeDrag = null;
  const changed = JSON.stringify(before) !== JSON.stringify(after);
  if (changed) {
    pushHistory(ctx, { label: 'Flytta hörn', before, after });
    state.statusMessage = { kind: 'info', text: 'Hörn flyttat.' };
  }
  ctx.emit();
}
