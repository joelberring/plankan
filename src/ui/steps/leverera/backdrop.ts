import {
  chooseBestScale,
  type PlanLayersMap,
} from '../../../engine';
import { CanvasBackend } from '../../../render/canvasBackend';
import {
  computePlanBounds,
  computeRobustGrundkartaBounds,
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type MapViewport,
} from '../../../render/mapView';

export function mountStep6Backdrop(
  stageEl: HTMLElement,
  planLayers: PlanLayersMap | null,
  gkItems: readonly GrundkartaLayerRenderItem[],
  profileId: string,
): () => void {
  if (!planLayers && gkItems.length === 0) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'pv-step6-backdrop');
    svg.setAttribute('viewBox', '0 0 1440 900');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    svg.setAttribute('aria-hidden', 'true');
    const paths: Array<{ d: string; fill?: string; stroke?: string; sw?: string }> = [
      { d: 'M0 0h1440v900H0z', fill: '#F8F9FA' },
      { d: 'M120 140l380-40 240 220-340 160z', fill: '#F1F3F5', stroke: '#CBD5E1', sw: '1.2' },
      { d: 'M520 100l420-30 180 280-360 120z', fill: '#ECEFF2', stroke: '#CBD5E1', sw: '1.2' },
      { d: 'M400 480l360-140 310 240-390 190z', fill: '#E8ECEF', stroke: '#CBD5E1', sw: '1.2' },
      { d: 'M40 420l340-120M780 60l190 780M240 820l980-340', stroke: '#CBD5E1', sw: '1' },
    ];
    for (const p of paths) {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      el.setAttribute('d', p.d);
      if (p.fill) el.setAttribute('fill', p.fill);
      else el.setAttribute('fill', 'none');
      if (p.stroke) el.setAttribute('stroke', p.stroke);
      if (p.sw) el.setAttribute('stroke-width', p.sw);
      svg.appendChild(el);
    }
    stageEl.appendChild(svg);
    return () => {};
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'pv-step6-backdrop';
  canvas.setAttribute('aria-hidden', 'true');
  stageEl.appendChild(canvas);

  let rafId = 0;
  let destroyed = false;
  const CSS_PX_PER_MM = 96.0 / 25.4;

  const draw = (): void => {
    if (destroyed) return;
    const rect = stageEl.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || window.innerWidth || 1200));
    const cssH = Math.max(240, Math.round(rect.height || window.innerHeight || 800));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;
    const emptyLayers: PlanLayersMap = {
      planomrade: [],
      anvandningsomrade: [],
      egenskapsomrade: [],
      egenskapslinje: [],
      egenskapspunkt: [],
      administrativ_bestammelse: [],
      planbestammelser: [],
      illustration_yta: [],
      illustration_linje: [],
      illustration_punkt: [],
      byggratt_3d: [],
    };
    const effectivePlan = planLayers ?? emptyLayers;
    const planBounds = computePlanBounds(effectivePlan);
    const gkBounds =
      !planBounds && gkItems.length > 0
        ? computeRobustGrundkartaBounds(gkItems)?.bounds ?? null
        : null;
    const bounds = planBounds ?? gkBounds;

    let centerE = 142400;
    let centerN = 6582400;
    let scale = 1000;
    if (bounds) {
      centerE = 0.5 * (bounds[0] + bounds[2]);
      centerN = 0.5 * (bounds[1] + bounds[3]);
      scale = chooseBestScale(
        Math.max(20, bounds[2] - bounds[0]),
        Math.max(20, bounds[3] - bounds[1]),
        wMm * 0.52,
        hMm * 0.62,
      );
    }

    const vp: MapViewport = {
      boxMm: [0, 0, wMm, hMm],
      centerE,
      centerN,
      scale,
      originE: centerE,
      originN: centerN,
      fs: 0.9,
    };

    const painter = new CanvasBackend(ctx, CSS_PX_PER_MM * dpr);
    renderMapToPainter(
      painter,
      {
        planLayers: effectivePlan,
        grundkartaLayers: gkItems,
        profileId,
        showGrid: false,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: false,
        skipBackground: true,
      },
      vp,
    );
  };

  const scheduleDraw = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      draw();
    });
  };

  const ro = new ResizeObserver(() => scheduleDraw());
  ro.observe(stageEl);
  scheduleDraw();

  return () => {
    destroyed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    ro.disconnect();
  };
}
