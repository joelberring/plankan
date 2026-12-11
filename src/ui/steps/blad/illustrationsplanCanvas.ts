import {
  generateAlleyTrees,
  hitTestStudioItem,
  STUDIO_AREA_MATERIALS,
  type Coord2D,
  type IllustrationStudioDocument,
  type StudioAreaItem,
  type StudioDetailItem,
  type StudioItemCategory,
  type StudioLineItem,
  type StudioLineKind,
  type StudioTextItem,
  type StudioTreeItem,
} from '../../../engine';
import { paperMmToWorld } from '../../../render/mapView';
import type { StudioInteractiveOverlay } from '../../../render/illustrationStudioRenderer';
import { computeIllustrationSheetMapViewport } from '../../../sheet/illustrationSheet';
import {
  cloneStudioDoc,
  nextStudioId,
  removeStudioItem,
  translateStudioItem,
} from './illustrationsplanHelpers';
import { buildPlanProjectForSheet } from './shared';
import type { BladSessionState, IllStudioTool, Step4Callbacks, Step4State } from './types';

export interface IllustrationCanvasControllerDeps {
  illCanvas: HTMLCanvasElement;
  canvasWrap: HTMLDivElement;
  signal: AbortSignal;
  state: Step4State;
  callbacks: Step4Callbacks;
  session: BladSessionState;
  isDisposed: () => boolean;
  redrawIllustration: (resyncPanel?: boolean) => void;
  commitStudio: (
    next: IllustrationStudioDocument,
    recordUndo?: boolean,
    resyncPanel?: boolean,
  ) => void;
  performUndo: () => void;
  performRedo: () => void;
  deleteSelectedItem: () => void;
  setIllTool: (tool: IllStudioTool) => void;
}

export interface IllustrationCanvasController {
  closeInlineTextBox: () => void;
  resetDraft: () => void;
  isDragging: () => boolean;
  getDraftPointsCount: () => number;
  buildInteractiveOverlay: () => StudioInteractiveOverlay;
}

export function attachIllustrationCanvasController(
  deps: IllustrationCanvasControllerDeps,
): IllustrationCanvasController {
  const {
    illCanvas,
    canvasWrap,
    signal,
    state,
    callbacks,
    session,
    isDisposed,
    redrawIllustration,
    commitStudio,
    performUndo,
    performRedo,
    deleteSelectedItem,
    setIllTool,
  } = deps;

  let draftPoints: Coord2D[] = [];
  let hoverWorld: Coord2D | null = null;
  let hoverIllItem: { kind: StudioItemCategory; id: string } | null = null;
  let dragState: {
    kind: StudioItemCategory;
    id: string;
    startWorld: Coord2D;
    beforeDoc: IllustrationStudioDocument;
    moved: boolean;
  } | null = null;
  let inlineTextBoxEl: HTMLDivElement | null = null;
  let seedCounter = 100;
  const nextSeed = (): number => {
    seedCounter += 37;
    return seedCounter;
  };

  const closeInlineTextBox = (): void => {
    if (inlineTextBoxEl) {
      inlineTextBoxEl.remove();
      inlineTextBoxEl = null;
    }
  };
  signal.addEventListener('abort', closeInlineTextBox);

  const finishPolyTool = (): void => {
    const defaults = session.studioToolDefaults;
    if (session.activeIllTool === 'area') {
      if (draftPoints.length < 3) return;
      const spec = STUDIO_AREA_MATERIALS[defaults.areaMaterial];
      const newArea: StudioAreaItem = {
        id: nextStudioId('area'),
        material: defaults.areaMaterial,
        ring: draftPoints.map((p) => [p[0], p[1]] as Coord2D),
        hatch: defaults.areaHatch,
        fillHex: spec.fillHex,
        strokeHex: spec.strokeHex,
        opacity: defaults.areaOpacity,
        hatchSpacingMm: spec.hatchSpacingMm,
      };
      draftPoints = [];
      hoverWorld = null;
      session.selectedIllItem = { kind: 'area', id: newArea.id };
      commitStudio(
        { ...session.currentStudio, areas: [...session.currentStudio.areas, newArea] },
        true,
        true,
      );
      return;
    }
    if (session.activeIllTool === 'line' || session.activeIllTool === 'hedge') {
      if (draftPoints.length < 2) return;
      const kind: StudioLineKind =
        session.activeIllTool === 'hedge' ? 'hack' : defaults.lineKind;
      const newLine: StudioLineItem = {
        id: nextStudioId('line'),
        kind,
        points: draftPoints.map((p) => [p[0], p[1]] as Coord2D),
        widthM: defaults.lineWidthM,
      };
      draftPoints = [];
      hoverWorld = null;
      session.selectedIllItem = { kind: 'line', id: newLine.id };
      commitStudio(
        { ...session.currentStudio, lines: [...session.currentStudio.lines, newLine] },
        true,
        true,
      );
    }
  };

  const canvasEventToMap = (ev: MouseEvent) => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const vpInfo = computeIllustrationSheetMapViewport(
      latest.project,
      session.currentConfig,
      session.currentStudio,
    );
    const rect = illCanvas.getBoundingClientRect();
    const xMm = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * vpInfo.pageW;
    const yMm = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * vpInfo.pageH;
    const [mx, my, mw, mh] = vpInfo.mapBox;
    const insideMap = xMm >= mx && xMm <= mx + mw && yMm >= my && yMm <= my + mh;
    const [worldX, worldY] = paperMmToWorld(xMm, yMm, vpInfo.mapVp);
    const mmPerPx = vpInfo.pageW / Math.max(1, rect.width);
    const tolM = Math.max(1.5, (6 * mmPerPx * vpInfo.effectiveScale) / 1000.0);
    return { insideMap, worldX, worldY, tolM };
  };

  const openInlineTextEditor = (ev: PointerEvent, worldX: number, worldY: number): void => {
    closeInlineTextBox();
    const defaults = session.studioToolDefaults;
    const wrapRect = canvasWrap.getBoundingClientRect();
    const box = document.createElement('div');
    box.className = 'pv-ill-inline-text-box';
    const leftPx = Math.max(4, Math.min(wrapRect.width - 260, ev.clientX - wrapRect.left));
    const topPx = Math.max(4, Math.min(wrapRect.height - 44, ev.clientY - wrapRect.top));
    box.style.left = `${Math.round(leftPx)}px`;
    box.style.top = `${Math.round(topPx)}px`;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'pv-input';
    inp.setAttribute('data-testid', 'ill-inline-text-input');
    inp.placeholder = 'Skriv text…';
    inp.value = defaults.textDefault;

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    okBtn.setAttribute('data-testid', 'ill-inline-text-ok');
    okBtn.textContent = 'OK';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pv-btn pv-btn-sm';
    cancelBtn.textContent = 'Avbryt';

    const submitText = (): void => {
      const val = inp.value.trim();
      closeInlineTextBox();
      if (!val) return;
      defaults.textDefault = val;
      const item: StudioTextItem = {
        id: nextStudioId('text'),
        x: worldX,
        y: worldY,
        text: val,
        style: defaults.textStyle,
        fontSizePt: defaults.textSizePt,
        rotationDeg: defaults.textRotationDeg,
      };
      session.selectedIllItem = { kind: 'text', id: item.id };
      commitStudio(
        { ...session.currentStudio, texts: [...session.currentStudio.texts, item] },
        true,
        true,
      );
    };

    okBtn.addEventListener('click', submitText);
    cancelBtn.addEventListener('click', () => closeInlineTextBox());
    inp.addEventListener('keydown', (kev) => {
      if (kev.key === 'Enter') {
        kev.preventDefault();
        submitText();
      } else if (kev.key === 'Escape') {
        kev.preventDefault();
        closeInlineTextBox();
      }
    });

    box.append(inp, okBtn, cancelBtn);
    canvasWrap.appendChild(box);
    inlineTextBoxEl = box;
    queueMicrotask(() => {
      inp.focus();
      inp.select();
    });
  };

  illCanvas.addEventListener(
    'pointerdown',
    (ev) => {
      if (ev.button !== 0) return;
      const { insideMap, worldX, worldY, tolM } = canvasEventToMap(ev);
      if (!insideMap) return;
      const defaults = session.studioToolDefaults;

      if (session.activeIllTool === 'select') {
        const hit = hitTestStudioItem(session.currentStudio, worldX, worldY, tolM);
        if (hit) {
          session.selectedIllItem = { kind: hit.kind, id: hit.id };
          dragState = {
            kind: hit.kind,
            id: hit.id,
            startWorld: [worldX, worldY],
            beforeDoc: cloneStudioDoc(session.currentStudio),
            moved: false,
          };
          illCanvas.setPointerCapture(ev.pointerId);
          redrawIllustration(true);
        } else {
          session.selectedIllItem = null;
          redrawIllustration(true);
        }
        return;
      }

      if (session.activeIllTool === 'delete') {
        const hit = hitTestStudioItem(session.currentStudio, worldX, worldY, tolM);
        if (hit) {
          const next = removeStudioItem(session.currentStudio, hit.kind, hit.id);
          if (session.selectedIllItem?.id === hit.id) session.selectedIllItem = null;
          hoverIllItem = null;
          commitStudio(next, true, true);
        }
        return;
      }

      if (session.activeIllTool === 'tree' || session.activeIllTool === 'shrub') {
        const isShrub = session.activeIllTool === 'shrub';
        const item: StudioTreeItem = {
          id: nextStudioId(isShrub ? 'shrub' : 'tree'),
          kind: isShrub ? 'buske' : defaults.treeKind,
          x: worldX,
          y: worldY,
          radiusM: isShrub ? 1.45 : defaults.treeRadiusM,
          seed: nextSeed(),
        };
        session.selectedIllItem = { kind: 'tree', id: item.id };
        commitStudio(
          { ...session.currentStudio, trees: [...session.currentStudio.trees, item] },
          true,
          true,
        );
        return;
      }

      if (session.activeIllTool === 'alley') {
        if (draftPoints.length === 0) {
          draftPoints = [[worldX, worldY]];
          hoverWorld = [worldX, worldY];
          redrawIllustration(false);
        } else {
          const a = draftPoints[0];
          const b: Coord2D = [worldX, worldY];
          if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 1.5) {
            const alleyTrees = generateAlleyTrees(
              a,
              b,
              defaults.alleySpacingM,
              defaults.treeKind,
              defaults.treeRadiusM,
              nextSeed(),
            );
            draftPoints = [];
            hoverWorld = null;
            session.selectedIllItem =
              alleyTrees.length > 0
                ? { kind: 'tree', id: alleyTrees[alleyTrees.length - 1].id }
                : null;
            commitStudio(
              { ...session.currentStudio, trees: [...session.currentStudio.trees, ...alleyTrees] },
              true,
              true,
            );
          }
        }
        return;
      }

      if (
        session.activeIllTool === 'area' ||
        session.activeIllTool === 'line' ||
        session.activeIllTool === 'hedge'
      ) {
        const last = draftPoints[draftPoints.length - 1];
        if (!last || Math.hypot(worldX - last[0], worldY - last[1]) >= 0.15) {
          draftPoints = [...draftPoints, [worldX, worldY]];
        }
        hoverWorld = [worldX, worldY];
        redrawIllustration(false);
        return;
      }

      if (session.activeIllTool === 'text') {
        openInlineTextEditor(ev, worldX, worldY);
        return;
      }

      if (session.activeIllTool === 'detail') {
        const item: StudioDetailItem = {
          id: nextStudioId('detail'),
          kind: defaults.detailKind,
          x: worldX,
          y: worldY,
          rotationDeg: 0,
          scale: 1.0,
        };
        session.selectedIllItem = { kind: 'detail', id: item.id };
        commitStudio(
          { ...session.currentStudio, details: [...session.currentStudio.details, item] },
          true,
          true,
        );
      }
    },
    { signal },
  );

  illCanvas.addEventListener(
    'pointermove',
    (ev) => {
      const { insideMap, worldX, worldY, tolM } = canvasEventToMap(ev);
      if (dragState) {
        const dx = worldX - dragState.startWorld[0];
        const dy = worldY - dragState.startWorld[1];
        if (Math.hypot(dx, dy) > 0.05) dragState.moved = true;
        session.currentStudio = translateStudioItem(
          dragState.beforeDoc,
          dragState.kind,
          dragState.id,
          dx,
          dy,
        );
        redrawIllustration(false);
        return;
      }
      if (draftPoints.length > 0 && insideMap) {
        hoverWorld = [worldX, worldY];
        redrawIllustration(false);
        return;
      }
      if ((session.activeIllTool === 'select' || session.activeIllTool === 'delete') && insideMap) {
        const hit = hitTestStudioItem(session.currentStudio, worldX, worldY, tolM);
        const nextHover = hit ? { kind: hit.kind, id: hit.id } : null;
        if (nextHover?.id !== hoverIllItem?.id || nextHover?.kind !== hoverIllItem?.kind) {
          hoverIllItem = nextHover;
          redrawIllustration(false);
        }
      }
    },
    { signal },
  );

  const endCanvasDrag = (ev: PointerEvent): void => {
    if (!dragState) return;
    if (illCanvas.hasPointerCapture(ev.pointerId)) {
      illCanvas.releasePointerCapture(ev.pointerId);
    }
    if (dragState.moved) {
      session.illUndoStack.push(dragState.beforeDoc);
      if (session.illUndoStack.length > 50) session.illUndoStack.shift();
      session.illRedoStack.length = 0;
      callbacks.onIllustrationStudioChanged?.(session.currentStudio);
    }
    dragState = null;
    redrawIllustration(true);
  };
  illCanvas.addEventListener('pointerup', endCanvasDrag, { signal });
  illCanvas.addEventListener('pointercancel', endCanvasDrag, { signal });
  illCanvas.addEventListener(
    'dblclick',
    (ev) => {
      if (
        session.activeIllTool === 'area' ||
        session.activeIllTool === 'line' ||
        session.activeIllTool === 'hedge'
      ) {
        ev.preventDefault();
        finishPolyTool();
      }
    },
    { signal },
  );

  window.addEventListener(
    'keydown',
    (ev) => {
      if (isDisposed() || session.activeTab !== 'illustrationsplan') return;
      const target = ev.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('.pv-modal-backdrop') !== null) return;

      const keyLower = ev.key.toLowerCase();
      if ((ev.metaKey || ev.ctrlKey) && keyLower === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) performRedo();
        else performUndo();
        return;
      }
      if ((ev.metaKey || ev.ctrlKey) && keyLower === 'y') {
        ev.preventDefault();
        performRedo();
        return;
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

      const shortcutMap: Record<string, IllStudioTool> = {
        v: 'select',
        t: 'tree',
        a: 'alley',
        b: 'shrub',
        h: 'hedge',
        y: 'area',
        l: 'line',
        x: 'text',
        d: 'detail',
      };
      if (keyLower in shortcutMap) {
        ev.preventDefault();
        setIllTool(shortcutMap[keyLower]);
        return;
      }
      if (ev.key === 'Enter' && draftPoints.length > 0) {
        ev.preventDefault();
        finishPolyTool();
        return;
      }
      if (ev.key === 'Escape') {
        if (inlineTextBoxEl) {
          closeInlineTextBox();
          return;
        }
        if (draftPoints.length > 0) {
          draftPoints = [];
          hoverWorld = null;
          redrawIllustration(false);
          return;
        }
        if (session.selectedIllItem) {
          session.selectedIllItem = null;
          redrawIllustration(true);
        }
        return;
      }
      if ((ev.key === 'Backspace' || ev.key === 'Delete') && session.selectedIllItem) {
        ev.preventDefault();
        deleteSelectedItem();
      }
    },
    { signal },
  );

  return {
    closeInlineTextBox,
    resetDraft: () => {
      draftPoints = [];
      hoverWorld = null;
    },
    isDragging: () => dragState !== null,
    getDraftPointsCount: () => draftPoints.length,
    buildInteractiveOverlay: (): StudioInteractiveOverlay => {
      const previewPts: (readonly [number, number])[] =
        draftPoints.length > 0
          ? [
              ...draftPoints.map((p) => [p[0], p[1]] as const),
              ...(hoverWorld ? [[hoverWorld[0], hoverWorld[1]] as const] : []),
            ]
          : [];
      return {
        selectedItem: session.selectedIllItem
          ? { kind: session.selectedIllItem.kind, id: session.selectedIllItem.id }
          : null,
        hoverItem: hoverIllItem
          ? { kind: hoverIllItem.kind, id: hoverIllItem.id }
          : null,
        previewPoints: previewPts.length > 0 ? previewPts : undefined,
        previewKind:
          session.activeIllTool === 'area'
            ? 'area'
            : session.activeIllTool === 'alley'
              ? 'alley'
              : 'line',
        previewRadiusM: session.studioToolDefaults.treeRadiusM,
      };
    },
  };
}
