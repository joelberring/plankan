import {
  NEUTRAL_PROFILE_ID,
  type Coord2D,
  type PlanLayersMap,
} from '../../../engine';
import { CanvasBackend } from '../../../render/canvasBackend';
import { GrundkartaBitmapCache } from '../../../render/grundkartaCache';
import {
  chooseMapFitScale,
  computePlacedPlanLabels,
  computePlanBounds,
  computeRobustGrundkartaBounds,
  paperMmToWorld,
  renderMapToPainter,
  type CadOverlaySelectionBox,
  type GrundkartaLayerRenderItem,
  type MapViewport,
  type PlacedPlanLabel,
} from '../../../render/mapView';
import { syncScaleSelect } from '../../scaleSelect';
import { classifyWheelNav } from '../../tools/wheelNav';
import { drawCadEnhancements, drawPlacedLabelHandles } from './cadEnhancements';
import { buildOverlayFromController } from './overlayData';
import type { ToolbarHandle } from './toolbar';
import {
  CSS_PX_PER_MM,
  type RitaMutableState,
  type RitaViewportBridge,
  type Step2Callbacks,
  type Step2State,
} from './types';

export interface ViewportCanvasHandle extends RitaViewportBridge {
  readonly getCenter: () => { e: number; n: number };
  readonly getScale: () => number;
  readonly setCenter: (e: number, n: number) => void;
  readonly handleWheel: (ev: WheelEvent) => void;
  readonly cleanup: () => void;
}

export function createViewportCanvas(
  elements: {
    readonly railEl: HTMLElement;
    readonly panelEl: HTMLElement;
    readonly viewportEl: HTMLElement;
    readonly canvas: HTMLCanvasElement;
    readonly bottomStack: HTMLElement;
    readonly toolbarHandle: ToolbarHandle;
  },
  state: Step2State,
  callbacks: Step2Callbacks,
  mutable: RitaMutableState,
): ViewportCanvasHandle {
  const { railEl, panelEl, viewportEl, canvas, bottomStack, toolbarHandle } = elements;
  const { controller } = state;

  let localCenterE = state.viewCenter.e;
  let localCenterN = state.viewCenter.n;
  let localScale = state.scaleDenominator;
  let rafId = 0;
  let isZooming = false;
  let zoomDebounceTimer: number | null = null;
  const gkCache = new GrundkartaBitmapCache();
  let lastPlacedLabels: PlacedPlanLabel[] = [];
  let inlineTextInputWrap: HTMLElement | null = null;

  const closeInlineTextInput = (): void => {
    if (inlineTextInputWrap) {
      inlineTextInputWrap.remove();
      inlineTextInputWrap = null;
    }
  };

  const openInlineTextInput = (clientX: number, clientY: number, worldPt: Coord2D): void => {
    closeInlineTextInput();
    const vpRect = viewportEl.getBoundingClientRect();
    const leftPx = Math.max(8, Math.min(Math.max(8, vpRect.width - 210), clientX - vpRect.left));
    const topPx = Math.max(8, Math.min(Math.max(8, vpRect.height - 44), clientY - vpRect.top - 16));
    const wrap = document.createElement('div');
    wrap.style.position = 'absolute';
    wrap.style.left = `${leftPx}px`;
    wrap.style.top = `${topPx}px`;
    wrap.style.zIndex = '40';
    wrap.style.display = 'flex';
    wrap.style.gap = '4px';
    wrap.style.padding = '6px';
    wrap.style.background = 'var(--glass-bg-strong)';
    wrap.style.border = 'var(--glass-border)';
    wrap.style.borderRadius = 'var(--radius-control)';
    wrap.style.boxShadow = 'var(--glass-shadow)';

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'pv-input pv-input-sm';
    inp.setAttribute('data-testid', 'cad-inline-text-input');
    inp.placeholder = 'Skriv text (Enter)…';
    inp.value = controller.getIllustrationTextConfig().text;
    inp.style.width = '150px';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    okBtn.textContent = 'OK';

    let settled = false;
    const commit = (): void => {
      if (settled) return;
      settled = true;
      const val = inp.value.trim();
      closeInlineTextInput();
      if (val) {
        const cfg = controller.getIllustrationTextConfig();
        controller.setIllustrationTextConfig({ text: val });
        controller.addIllustrationTextAt(worldPt, val, cfg.fontSizePt, cfg.rotationDeg);
      }
    };
    const abort = (): void => {
      if (settled) return;
      settled = true;
      closeInlineTextInput();
    };
    okBtn.addEventListener('click', commit);
    inp.addEventListener('keydown', (kev) => {
      if (kev.key === 'Enter') {
        kev.preventDefault();
        kev.stopPropagation();
        commit();
      } else if (kev.key === 'Escape') {
        kev.preventDefault();
        kev.stopPropagation();
        abort();
      }
    });
    wrap.append(inp, okBtn);
    viewportEl.appendChild(wrap);
    inlineTextInputWrap = wrap;
    inp.focus();
    inp.select();
  };

  const currentViewport = (): MapViewport => {
    const rect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, rect.width || 900);
    const cssH = Math.max(240, rect.height || 500);
    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;
    return {
      boxMm: [0, 0, wMm, hMm],
      centerE: localCenterE,
      centerN: localCenterN,
      scale: localScale,
      originE: state.viewOrigin.e,
      originN: state.viewOrigin.n,
      fs: 1.0,
    };
  };

  const meterPerPx = (): number => localScale / (1000.0 * CSS_PX_PER_MM);

  const clientToWorld = (clientX: number, clientY: number): Coord2D => {
    const rect = canvas.getBoundingClientRect();
    const xMm = (clientX - rect.left) / CSS_PX_PER_MM;
    const yMm = (clientY - rect.top) / CSS_PX_PER_MM;
    return paperMmToWorld(xMm, yMm, currentViewport());
  };

  const getEffectiveGkLayers = (): GrundkartaLayerRenderItem[] => {
    const stateByKey = new Map(
      (state.grundkartaLayerStates ?? []).map((ls) => [
        `${ls.sourceFileName ?? ''}\0${ls.tableName}\0${ls.sourceDxfLayer ?? ''}`,
        ls,
      ]),
    );
    return state.grundkartaLayers.map((item, idx) => {
      const idxState = state.grundkartaLayerStates?.[idx];
      const stateMatch =
        idxState &&
        (idxState.sourceFileName ?? '') === (item.sourceFileName ?? '') &&
        idxState.tableName === item.tableName &&
        idxState.sourceDxfLayer === item.sourceDxfLayer
          ? idxState
          : stateByKey.get(
              `${item.sourceFileName ?? ''}\0${item.tableName}\0${item.sourceDxfLayer ?? ''}`,
            );
      return stateMatch
        ? {
            ...item,
            visible: stateMatch.visible,
            opacity: stateMatch.opacity,
            colorOverride: stateMatch.colorOverride ?? item.colorOverride,
          }
        : item;
    });
  };

  const drawNow = (): void => {
    if (mutable.destroyed) return;
    const rect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || 900));
    const cssH = Math.max(240, Math.round(rect.height || 500));
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const vp = currentViewport();
    canvas.dataset.scale = String(Math.round(localScale));
    canvas.dataset.centerE = String(localCenterE);
    canvas.dataset.centerN = String(localCenterN);

    const effectiveGkLayers = getEffectiveGkLayers();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const pxPerMm = CSS_PX_PER_MM * dpr;
    gkCache.drawToContext(ctx, {
      layers: effectiveGkLayers,
      vp,
      viewPxW: targetW,
      viewPxH: targetH,
      dpr,
      pxPerMm,
      showLabels: true,
      isZooming,
    });

    const painter = new CanvasBackend(ctx, pxPerMm);
    const effectivePlanLayers: PlanLayersMap = {
      ...mutable.planLayers,
      planomrade: mutable.planLayerVis.planomrade ? mutable.planLayers.planomrade : [],
      anvandningsomrade: mutable.planLayerVis.anvandningsomrade ? mutable.planLayers.anvandningsomrade : [],
      egenskapsomrade: mutable.planLayerVis.egenskapsomrade ? mutable.planLayers.egenskapsomrade : [],
      egenskapslinje: mutable.planLayerVis.egenskapslinje ? mutable.planLayers.egenskapslinje : [],
      egenskapspunkt: mutable.planLayerVis.egenskapspunkt ? mutable.planLayers.egenskapspunkt : [],
    };
    const boxDragState = mutable.getBoxDragState();
    const activeSelectionBox: CadOverlaySelectionBox | null =
      boxDragState && boxDragState.moved
        ? {
            a: boxDragState.startWorld,
            b: boxDragState.currentWorld,
            mode:
              boxDragState.mode === 'delete'
                ? 'delete'
                : boxDragState.currentX >= boxDragState.startX
                  ? 'window'
                  : 'crossing',
          }
        : null;
    canvas.dataset.selectionBoxMode = activeSelectionBox?.mode ?? '';
    canvas.dataset.selectedCount = String(controller.getSelectedItems().length);
    canvas.dataset.deleteHoverLabel = controller.getDraftState().hoveredDeleteTarget?.label ?? '';

    renderMapToPainter(
      painter,
      {
        planLayers: effectivePlanLayers,
        grundkartaLayers: effectiveGkLayers,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: true,
        showGridLabels: true,
        showPlanLabels: mutable.planLayerVis.plan_labels,
        showGrundkartaLabels: true,
        skipBackground: true,
        skipGrundkarta: true,
        labelPositions: mutable.localLabelPositions,
        cadOverlay: buildOverlayFromController(
          controller,
          state.highlightPoint,
          mutable.planLayerVis.unbound_boundaries,
          activeSelectionBox,
        ),
      },
      vp,
    );
    lastPlacedLabels = mutable.planLayerVis.plan_labels
      ? computePlacedPlanLabels(
          {
            planLayers: effectivePlanLayers,
            profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
            labelPositions: mutable.localLabelPositions,
          },
          vp,
        )
      : [];
    canvas.dataset.customLabelsCount = String(Object.keys(mutable.localLabelPositions).length);
    canvas.dataset.placedLabels = JSON.stringify(
      lastPlacedLabels.map((l) => ({
        key: l.key,
        text: l.text,
        worldE: Math.round(l.worldE * 100) / 100,
        worldN: Math.round(l.worldN * 100) / 100,
        isCustom: l.isCustom,
      })),
    );
    drawCadEnhancements(ctx, canvas, vp, dpr, controller);
    drawPlacedLabelHandles(
      ctx,
      dpr,
      lastPlacedLabels,
      controller.getTool() === 'move_label',
      mutable.hoveredLabelKey,
      mutable.isLabelDragActive() ? mutable.hoveredLabelKey : null,
    );
  };

  const scheduleDraw = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      drawNow();
    });
  };

  const fitBoundsInSafeViewport = (
    bounds: readonly [number, number, number, number],
    padFactor = 1.0,
  ): void => {
    const vpRect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, vpRect.width || 1440);
    const cssH = Math.max(240, vpRect.height || 900);

    const railRect = railEl.getBoundingClientRect();
    const padLeft =
      railRect.width > 0 && railRect.height > 0
        ? Math.max(16, railRect.right - vpRect.left + 12)
        : 16;

    const panelRect = panelEl.getBoundingClientRect();
    const padRight =
      panelRect.width > 0 && panelRect.height > 0
        ? Math.max(16, vpRect.right - panelRect.left + 12)
        : 16;

    const tbRect = toolbarHandle.toolbar.getBoundingClientRect();
    const padTop =
      tbRect.height > 0 ? Math.max(72, tbRect.bottom - vpRect.top + 12) : 132;

    const stackRect = bottomStack.getBoundingClientRect();
    const sbEl = document.querySelector<HTMLElement>('.pv-statusbar');
    const sbRect = sbEl?.getBoundingClientRect();
    let measuredBottom = 56;
    if (stackRect.height > 0) {
      measuredBottom = Math.max(measuredBottom, vpRect.bottom - stackRect.top + 14);
    }
    if (sbRect && sbRect.height > 0) {
      measuredBottom = Math.max(measuredBottom, vpRect.bottom - sbRect.top + 12);
    }
    const padBottom = Math.max(210, measuredBottom);

    const safeW = Math.max(200, cssW - padLeft - padRight);
    const safeH = Math.max(180, cssH - padTop - padBottom);
    const spanE = Math.max(10, (bounds[2] - bounds[0]) * padFactor);
    const spanN = Math.max(10, (bounds[3] - bounds[1]) * padFactor);

    isZooming = false;
    gkCache.invalidate();
    localScale = chooseMapFitScale(
      spanE,
      spanN,
      safeW / CSS_PX_PER_MM,
      safeH / CSS_PX_PER_MM,
    );

    const bCenterE = 0.5 * (bounds[0] + bounds[2]);
    const bCenterN = 0.5 * (bounds[1] + bounds[3]);
    const safeCenterXPx = padLeft + safeW * 0.5;
    const safeCenterYPx = padTop + safeH * 0.5;
    const offsetXMm = (safeCenterXPx - cssW * 0.5) / CSS_PX_PER_MM;
    const offsetYMm = (safeCenterYPx - cssH * 0.5) / CSS_PX_PER_MM;
    const mmPerM = 1000.0 / localScale;
    localCenterE = bCenterE - offsetXMm / mmPerM;
    localCenterN = bCenterN + offsetYMm / mmPerM;

    syncScaleSelect(toolbarHandle.scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
  };

  const hitTestPlacedLabel = (clientX: number, clientY: number): PlacedPlanLabel | null => {
    if (!mutable.planLayerVis.plan_labels || lastPlacedLabels.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    const xMm = (clientX - rect.left) / CSS_PX_PER_MM;
    const yMm = (clientY - rect.top) / CSS_PX_PER_MM;
    const padMm = 1.8;
    for (let i = lastPlacedLabels.length - 1; i >= 0; i--) {
      const lbl = lastPlacedLabels[i];
      if (
        xMm >= lbl.box.minX - padMm &&
        xMm <= lbl.box.maxX + padMm &&
        yMm >= lbl.box.minY - padMm &&
        yMm <= lbl.box.maxY + padMm
      ) {
        return lbl;
      }
    }
    return null;
  };

  toolbarHandle.scaleSelect.addEventListener('change', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Number(toolbarHandle.scaleSelect.value) || 500;
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  toolbarHandle.zoomInBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.max(20, localScale / 1.25);
    syncScaleSelect(toolbarHandle.scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  toolbarHandle.zoomOutBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.min(20000, localScale * 1.25);
    syncScaleSelect(toolbarHandle.scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  toolbarHandle.fitBtn.addEventListener('click', () => {
    const latest = callbacks.getLatestLayers();
    let bounds = computePlanBounds(latest);
    if (!bounds) {
      const gkLayers = getEffectiveGkLayers();
      if (gkLayers.length > 0) {
        bounds = computeRobustGrundkartaBounds(gkLayers)?.bounds ?? null;
      }
    }
    if (bounds) {
      fitBoundsInSafeViewport(bounds);
      scheduleDraw();
    }
  });

  const handleWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const action = classifyWheelNav(ev);
    if (action.kind === 'pan') {
      const mPerMm = localScale / 1000.0;
      localCenterE += (action.deltaXPx / CSS_PX_PER_MM) * mPerMm;
      localCenterN -= (action.deltaYPx / CSS_PX_PER_MM) * mPerMm;
      callbacks.onViewChanged(localCenterE, localCenterN, localScale);
      scheduleDraw();
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const xMm = (ev.clientX - rect.left) / CSS_PX_PER_MM;
    const yMm = (ev.clientY - rect.top) / CSS_PX_PER_MM;
    const vpBefore = currentViewport();
    const [cursorE, cursorN] = paperMmToWorld(xMm, yMm, vpBefore);

    localScale = Math.max(20, Math.min(20000, localScale * action.scaleFactor));

    const [, , wMm, hMm] = vpBefore.boxMm;
    const mmPerM = 1000.0 / localScale;
    localCenterE = cursorE - (xMm - wMm * 0.5) / mmPerM;
    localCenterN = cursorN + (yMm - hMm * 0.5) / mmPerM;

    isZooming = true;
    if (zoomDebounceTimer !== null) {
      window.clearTimeout(zoomDebounceTimer);
    }
    zoomDebounceTimer = window.setTimeout(() => {
      zoomDebounceTimer = null;
      isZooming = false;
      gkCache.invalidate();
      scheduleDraw();
    }, 140);

    syncScaleSelect(toolbarHandle.scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  };

  const resizeObserver = new ResizeObserver(() => {
    scheduleDraw();
  });
  resizeObserver.observe(viewportEl);
  scheduleDraw();

  return {
    currentViewport,
    meterPerPx,
    clientToWorld,
    getEffectiveGkLayers,
    scheduleDraw,
    fitBoundsInSafeViewport,
    hitTestPlacedLabel,
    invalidateGkCacheAndStopZoom: () => {
      isZooming = false;
      gkCache.invalidate();
    },
    openInlineTextInput,
    closeInlineTextInput,
    getCenter: () => ({ e: localCenterE, n: localCenterN }),
    getScale: () => localScale,
    setCenter: (e: number, n: number) => {
      localCenterE = e;
      localCenterN = n;
    },
    handleWheel,
    cleanup: () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      if (zoomDebounceTimer !== null) {
        window.clearTimeout(zoomDebounceTimer);
        zoomDebounceTimer = null;
      }
      gkCache.dispose();
      closeInlineTextInput();
      resizeObserver.disconnect();
    },
  };
}
