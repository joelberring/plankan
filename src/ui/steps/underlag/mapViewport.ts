import { Maximize2, ZoomIn, ZoomOut } from 'lucide';
import {
  NEUTRAL_PROFILE_ID,
  SWEREF99_ZONER,
  type PlanLayersMap,
} from '../../../engine';
import { CanvasBackend } from '../../../render/canvasBackend';
import { GrundkartaBitmapCache } from '../../../render/grundkartaCache';
import {
  chooseMapFitScale,
  computePlanBounds,
  computeRobustGrundkartaBounds,
  MAP_SCALE_CHOICES,
  paperMmToWorld,
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type MapViewport,
} from '../../../render/mapView';
import { I18N_SV } from '../../i18n-sv';
import { syncScaleSelect } from '../../scaleSelect';
import { setElementTooltip } from '../../tooltip';
import { classifyWheelNav } from '../../tools/wheelNav';
import {
  CSS_PX_PER_MM,
  makeIcon,
  type Step1Callbacks,
  type Step1State,
} from './types';

export interface UnderlagMapViewportHandle {
  readonly mapCard: HTMLElement;
  readonly crsSelect: HTMLSelectElement;
  readonly scheduleDraw: () => void;
  readonly refreshGrundkarta: () => void;
  readonly cleanup: () => void;
}

export function createUnderlagMapViewport(
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step1State,
  callbacks: Step1Callbacks,
  planLayers: PlanLayersMap,
  cachedGkRenderItems: GrundkartaLayerRenderItem[],
): UnderlagMapViewportHandle {
  const mapCard = document.createElement('section');
  mapCard.className = 'pv-card pv-map-card';

  const scaleSelect = document.createElement('select');
  scaleSelect.id = 'pv-scale-select';
  scaleSelect.className = 'pv-select';
  scaleSelect.setAttribute('data-testid', 'scale-select');
  const scaleChoices = Array.from(
    new Set([...MAP_SCALE_CHOICES, Math.round(state.scaleDenominator)]),
  ).sort((a, b) => a - b);
  for (const s of scaleChoices) {
    const opt = document.createElement('option');
    opt.value = String(s);
    opt.textContent = `1:${s}`;
    if (s === Math.round(state.scaleDenominator)) opt.selected = true;
    scaleSelect.appendChild(opt);
  }

  const crsSelect = document.createElement('select');
  crsSelect.id = 'pv-crs-select';
  crsSelect.className = 'pv-select';
  crsSelect.setAttribute('data-testid', 'crs-select');
  for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
    const epsg = `EPSG:${epsgStr}`;
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = `${zon.name.replace(/^SWEREF99\b/, 'SWEREF 99')} (${epsg})`;
    if (epsg === state.crs.toUpperCase()) opt.selected = true;
    crsSelect.appendChild(opt);
  }
  crsSelect.addEventListener('change', () => {
    callbacks.onCrsChanged(crsSelect.value);
  });

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'pv-btn pv-btn-sm';
  zoomInBtn.setAttribute('aria-label', I18N_SV.step1.zoomIn);
  setElementTooltip(zoomInBtn, { title: I18N_SV.step1.zoomIn, side: 'top' });
  zoomInBtn.setAttribute('data-testid', 'zoom-in-btn');
  zoomInBtn.appendChild(makeIcon(ZoomIn));

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'pv-btn pv-btn-sm';
  zoomOutBtn.setAttribute('aria-label', I18N_SV.step1.zoomOut);
  setElementTooltip(zoomOutBtn, { title: I18N_SV.step1.zoomOut, side: 'top' });
  zoomOutBtn.setAttribute('data-testid', 'zoom-out-btn');
  zoomOutBtn.appendChild(makeIcon(ZoomOut));

  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'pv-btn pv-btn-sm';
  fitBtn.setAttribute('data-testid', 'fit-plan-btn');
  fitBtn.setAttribute('aria-label', I18N_SV.step1.fitToPlan);
  setElementTooltip(fitBtn, { title: I18N_SV.step1.fitToPlan, side: 'top' });
  fitBtn.append(makeIcon(Maximize2), document.createTextNode('Anpassa'));

  const zoomPill = document.createElement('div');
  zoomPill.className = 'pv-zoom-pill';
  zoomPill.append(zoomOutBtn, scaleSelect, zoomInBtn, fitBtn);

  const viewportEl = document.createElement('div');
  viewportEl.className = 'pv-map-viewport';

  const canvas = document.createElement('canvas');
  canvas.className = 'pv-map-canvas';
  canvas.setAttribute('data-testid', 'map-canvas');
  viewportEl.appendChild(canvas);

  mapCard.append(viewportEl, zoomPill);

  // Interactive pan/zoom state (kept local for 60 fps redraws without DOM rebuilds)
  let localCenterE = state.viewCenter.e;
  let localCenterN = state.viewCenter.n;
  let localScale = state.scaleDenominator;
  let rafId = 0;
  let destroyed = false;
  let pendingAutoFit = Boolean(state.autoFitGrundkarta);
  let isZooming = false;
  let zoomDebounceTimer: number | null = null;
  const gkCache = new GrundkartaBitmapCache();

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

  const fitBoundsInSafeViewport = (
    bounds: readonly [number, number, number, number],
  ): void => {
    const vpRect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, vpRect.width || 1440);
    const cssH = Math.max(240, vpRect.height || 900);

    const panelRect = panelEl.getBoundingClientRect();
    const padRight =
      panelRect.width > 0 && panelRect.height > 0
        ? Math.max(16, vpRect.right - panelRect.left + 12)
        : 16;

    const headerEl = document.querySelector<HTMLElement>('.pv-header');
    const headerRect = headerEl?.getBoundingClientRect();
    const padTop =
      headerRect && headerRect.height > 0
        ? Math.max(72, headerRect.bottom - vpRect.top + 12)
        : 76;

    const drawerEl = stageEl.querySelector<HTMLElement>('[data-testid="underlag-detail-drawer"]');
    const drawerRect = drawerEl?.getBoundingClientRect();
    const sbEl = document.querySelector<HTMLElement>('.pv-statusbar');
    const sbRect = sbEl?.getBoundingClientRect();
    let padBottom = 64;
    if (sbRect && sbRect.height > 0) {
      padBottom = Math.max(padBottom, vpRect.bottom - sbRect.top + 12);
    }
    if (drawerRect && drawerRect.height > 0 && !drawerEl?.classList.contains('is-collapsed')) {
      padBottom = Math.max(padBottom, Math.min(280, vpRect.bottom - drawerRect.top + 12));
    }

    const padLeft = 16;
    const safeW = Math.max(200, cssW - padLeft - padRight);
    const safeH = Math.max(180, cssH - padTop - padBottom);

    isZooming = false;
    gkCache.invalidate();
    localScale = chooseMapFitScale(
      Math.max(10, bounds[2] - bounds[0]),
      Math.max(10, bounds[3] - bounds[1]),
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

    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
  };

  const drawNow = (): void => {
    if (destroyed) return;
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

    if (pendingAutoFit) {
      pendingAutoFit = false;
      callbacks.onAutoFitApplied?.();
      if (!computePlanBounds(planLayers) && cachedGkRenderItems.length > 0) {
        const robust = computeRobustGrundkartaBounds(cachedGkRenderItems);
        if (robust) {
          fitBoundsInSafeViewport(robust.bounds);
        }
      }
    }

    const vp = currentViewport();
    canvas.dataset.scale = String(Math.round(localScale));
    canvas.dataset.centerE = String(localCenterE);
    canvas.dataset.centerN = String(localCenterN);
    canvas.dataset.pxPerMm = String(CSS_PX_PER_MM * dpr);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const pxPerMm = CSS_PX_PER_MM * dpr;
    gkCache.drawToContext(ctx, {
      layers: cachedGkRenderItems,
      vp,
      viewPxW: targetW,
      viewPxH: targetH,
      dpr,
      pxPerMm,
      showLabels: true,
      isZooming,
    });

    const painter = new CanvasBackend(ctx, pxPerMm);
    renderMapToPainter(
      painter,
      {
        planLayers,
        grundkartaLayers: cachedGkRenderItems,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: true,
        showGridLabels: true,
        showPlanLabels: true,
        showGrundkartaLabels: true,
        skipBackground: true,
        skipGrundkarta: true,
      },
      vp,
    );
  };

  const scheduleDraw = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      drawNow();
    });
  };

  scaleSelect.addEventListener('change', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Number(scaleSelect.value) || 500;
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  zoomInBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.max(20, localScale / 1.25);
    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  zoomOutBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.min(20000, localScale * 1.25);
    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  fitBtn.addEventListener('click', () => {
    let bounds = computePlanBounds(planLayers);
    if (!bounds && cachedGkRenderItems.length > 0) {
      bounds = computeRobustGrundkartaBounds(cachedGkRenderItems)?.bounds ?? null;
    }
    if (bounds) {
      fitBoundsInSafeViewport(bounds);
      scheduleDraw();
    }
  });

  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartCenterE = localCenterE;
  let dragStartCenterN = localCenterN;

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    isDragging = true;
    viewportEl.classList.add('is-panning');
    canvas.setPointerCapture(ev.pointerId);
    dragStartX = ev.clientX;
    dragStartY = ev.clientY;
    dragStartCenterE = localCenterE;
    dragStartCenterN = localCenterN;
  });

  canvas.addEventListener('pointermove', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const xMm = (ev.clientX - rect.left) / CSS_PX_PER_MM;
    const yMm = (ev.clientY - rect.top) / CSS_PX_PER_MM;
    const vp = currentViewport();
    const [we, wn] = paperMmToWorld(xMm, yMm, vp);
    callbacks.onCursorMoved(wn, we);

    if (!isDragging) return;
    const dxMm = (ev.clientX - dragStartX) / CSS_PX_PER_MM;
    const dyMm = (ev.clientY - dragStartY) / CSS_PX_PER_MM;
    const mPerMm = localScale / 1000.0;
    localCenterE = dragStartCenterE - dxMm * mPerMm;
    localCenterN = dragStartCenterN + dyMm * mPerMm;
    scheduleDraw();
  });

  const endDrag = (): void => {
    if (!isDragging) return;
    isDragging = false;
    viewportEl.classList.remove('is-panning');
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener(
    'wheel',
    (ev) => {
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

      const nextScale = Math.max(20, Math.min(20000, localScale * action.scaleFactor));
      localScale = nextScale;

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

      syncScaleSelect(scaleSelect, localScale);
      callbacks.onViewChanged(localCenterE, localCenterN, localScale);
      scheduleDraw();
    },
    { passive: false },
  );

  const resizeObserver = new ResizeObserver(() => {
    scheduleDraw();
  });
  resizeObserver.observe(viewportEl);
  scheduleDraw();

  return {
    mapCard,
    crsSelect,
    scheduleDraw,
    refreshGrundkarta: () => {
      isZooming = false;
      gkCache.invalidate();
      scheduleDraw();
    },
    cleanup: () => {
      destroyed = true;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      if (zoomDebounceTimer !== null) {
        window.clearTimeout(zoomDebounceTimer);
        zoomDebounceTimer = null;
      }
      gkCache.dispose();
      resizeObserver.disconnect();
    },
  };
}
