import {
  applyProvisionToCell,
  buildThreeClickRectangle,
  dist2D,
  formatera,
  GEOM_TOL_M,
  measurePath,
  previewMagicFill,
  type BoundaryRole,
  type Coord2D,
  type SnapHit,
} from '../../../engine';
import { appendDraftPoint, commitMagicFillAt, confirmDraft } from './draft';
import { recordMutation } from './history';
import { hitTestFace } from './hitTest';
import { buildLiveHud, refreshMagicFillPreviewAt } from './hud';
import {
  applyVerticalBoundsToProps,
  freshFeatureProps,
  getTopSelection,
  replaceSelection,
} from './state';
import {
  ROLE_BY_FACE_LAYER,
  type DrawContext,
  type PointerModifiers,
} from './types';

export function handleAreaPointerDown(
  ctx: DrawContext,
  rawPt: Coord2D,
  pt: Coord2D,
  snapHit: SnapHit | null,
  pickTolM: number,
  modifiers?: PointerModifiers,
): boolean {
  const { state, graph } = ctx;

  // 4. Magic fill / Stamp active provision onto enclosed cell (always uses rawPt, never snapped!)
  if (state.tool === 'magic_fill') {
    const clickPt = rawPt;
    state.cursorPoint = clickPt;
    state.lastSnapHit = null;
    if (state.activeLegendMeta) {
      const meta = state.activeLegendMeta;
      const preview = previewMagicFill(
        graph,
        clickPt,
        state.targetFillLayer,
        state.magicFillGapTolM,
        { boundaryFilter: state.egenskapsBoundaryFilter },
      );
      if (!preview.ok) {
        state.lastMagicPreview = preview;
        state.lastStampInspection = null;
        state.lastLiveHud = buildLiveHud(ctx, clickPt, null, null, null, null);
        state.statusMessage = {
          kind: 'err',
          text:
            preview.openGaps.length > 0
              ? preview.reason
              : 'Ingen sluten yta här — rita gränslinjer först eller byt till «Rita ny yta» ovan.',
        };
        ctx.emit();
        return true;
      }
      recordMutation(ctx, `Sätt ${meta.title} på yta`, () => {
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
        const combineUse =
          state.targetFillLayer === 'anvandningsomrade' &&
          (state.combineUseMode || Boolean(modifiers?.shift));
        const applied = applyProvisionToCell(
          graph,
          state.targetFillLayer,
          preview.outer,
          preview.holes,
          applyVerticalBoundsToProps(
            state,
            freshFeatureProps(state.defaultFillProps),
            state.targetFillLayer,
          ),
          { toggleIfSame: true, combineUse },
        );
        if (!applied.ok) {
          state.statusMessage = {
            kind: 'err',
            text: applied.warning ?? `Kunde inte uppdatera ${meta.title} på ytan.`,
          };
          return false;
        }
        const sel = getTopSelection(state);
        if (applied.faceId) {
          replaceSelection(state, { kind: 'face', id: applied.faceId });
        } else if (sel?.kind === 'face' && !graph.faces.has(sel.id)) {
          replaceSelection(state, null);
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
        state.statusMessage = {
          kind: 'info',
          text: applied.warning ? `${actionText} ${applied.warning}` : actionText,
        };
        refreshMagicFillPreviewAt(ctx, clickPt, Boolean(modifiers?.shift));
        return applied.ok;
      });
      return true;
    }

    const resFill = commitMagicFillAt(ctx, clickPt);
    if (!resFill.ok) {
      state.lastMagicPreview = resFill;
      state.statusMessage = { kind: 'err', text: resFill.reason };
      ctx.emit();
    } else {
      state.lastMagicPreview = null;
      state.statusMessage = {
        kind: 'info',
        text:
          resFill.bridgedGaps.length > 0
            ? `Fyllde yta (${resFill.bridgedGaps.length} glapp slutna).`
            : 'Yta fylld.',
      };
      ctx.emit();
    }
    return true;
  }

  // 5. Split area with line (forgiving: auto-detects crossed face even if line starts outside)
  if (state.tool === 'split_area') {
    if (state.draftPoints.length === 0) {
      const fid = hitTestFace(ctx, pt);
      const sel = getTopSelection(state);
      if (fid) {
        state.splitAreaFaceId = fid;
      } else if (sel?.kind === 'face') {
        state.splitAreaFaceId = sel.id;
      } else {
        state.splitAreaFaceId = null;
      }
    }
    state.draftPoints.push(pt);
    state.statusMessage = {
      kind: 'info',
      text:
        state.draftPoints.length === 1
          ? 'Dela yta: klicka nästa punkt tvärs över ytan och tryck Enter.'
          : 'Dela yta: tryck Enter eller dubbelklicka för att dela ytan.',
    };
    ctx.emit();
    return true;
  }

  // 6. Fill over / Draw new polygon area (supports Följ kant!)
  if (state.tool === 'fill_over') {
    if (
      state.draftPoints.length >= 3 &&
      dist2D(
        pt[0],
        pt[1],
        state.draftPoints[0][0],
        state.draftPoints[0][1],
      ) <= pickTolM
    ) {
      state.draftPoints.push([state.draftPoints[0][0], state.draftPoints[0][1]]);
      confirmDraft(ctx);
      return true;
    }
    appendDraftPoint(ctx, pt, snapHit);
    return true;
  }

  // 7. 3-click rectangle
  if (state.tool === 'rect_3click') {
    state.draftPoints.push(pt);
    if (state.draftPoints.length === 3) {
      const rect = buildThreeClickRectangle(
        state.draftPoints[0],
        state.draftPoints[1],
        state.draftPoints[2],
      );
      state.draftPoints = [];
      state.lastRectPreview = null;
      if (!rect) {
        state.statusMessage = { kind: 'err', text: 'Rektangeln är för smal.' };
        ctx.emit();
        return true;
      }
      const activeTitle = state.activeLegendMeta?.title;
      recordMutation(
        ctx,
        activeTitle ? `Rita ${activeTitle} (rektangel)` : 'Rita rektangel (3 klick)',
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
          const baseText = activeTitle
            ? state.rectTargetLayer === 'anvandningsomrade'
              ? `${activeTitle} ritad som rektangel (eventuella överlapp klippta).`
              : `${activeTitle} ritad som rektangel.`
            : 'Rektangel ritad.';
          state.statusMessage = {
            kind: 'info',
            text: applied.warning ? `${baseText} ${applied.warning}` : baseText,
          };
          return applied.ok;
        },
      );
    } else {
      state.statusMessage = {
        kind: 'info',
        text:
          state.draftPoints.length === 1
            ? 'Rektangel (2/3): klicka andra hörnet längs baslinjen.'
            : 'Rektangel (3/3): klicka bredden för rektangeln.',
      };
      ctx.emit();
    }
    return true;
  }

  // 14. Measure tool (non-mutating length, bearing, closed area)
  if (state.tool === 'measure') {
    if (state.measureLocked) {
      state.draftPoints = [];
      state.measureLocked = false;
    }
    state.draftPoints.push(pt);
    const mr = measurePath(state.draftPoints);
    state.lastMeasureResult = mr;
    if (state.draftPoints.length === 1) {
      state.statusMessage = {
        kind: 'info',
        text: 'Mät: klicka nästa punkt (Enter avslutar mätning, Esc rensar).',
      };
    } else {
      const areaText =
        mr.closedAreaM2 > 1e-4 ? ` · Sluten area: ${formatera(mr.closedAreaM2, 1)} m²` : '';
      state.statusMessage = {
        kind: 'info',
        text: `Sträcka: ${formatera(mr.lastSegmentLengthM, 2)} m · Totalt: ${formatera(mr.totalLengthM, 2)} m · Bäring: ${formatera(mr.lastBearingDeg, 1)}°${areaText}`,
      };
    }
    ctx.emit();
    return true;
  }

  return false;
}
