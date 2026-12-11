import {
  chooseBestScale,
  NEUTRAL_PROFILE_ID,
  type PlanLayersMap,
  type ValidationIssue,
} from '../../../engine';
import { CanvasBackend } from '../../../render/canvasBackend';
import {
  computePlanBounds,
  computeRobustGrundkartaBounds,
  renderMapToPainter,
  type CadOverlayInput,
  type MapViewport,
} from '../../../render/mapView';
import { isMetadataIssue } from './metaQuickFix';
import { CSS_PX_PER_MM, type GranskaSession, type Step3State } from './types';

export function overlayForIssue(
  layers: PlanLayersMap,
  issue: ValidationIssue | null,
): CadOverlayInput | undefined {
  if (!issue) return undefined;
  if (isMetadataIssue(issue)) {
    return {
      selectedPolygonRings: [],
      selectedLines: [],
      selectedPoints: [],
      highlightPoint: null,
    };
  }

  const selectedPolygonRings: Array<Array<[number, number]>> = [];
  const selectedLines: Array<Array<[number, number]>> = [];
  const selectedPoints: Array<[number, number]> = [];

  if (issue.objekt_uuid) {
    const allLists = [
      layers.planomrade,
      layers.anvandningsomrade,
      layers.egenskapsomrade,
      layers.egenskapslinje,
      layers.egenskapspunkt,
      layers.administrativ_bestammelse,
    ];
    for (const list of allLists) {
      for (const feat of list) {
        const uid = feat.properties.objekt_uuid ?? feat.properties.plan_uuid;
        if (String(uid ?? '') !== issue.objekt_uuid || !feat.geometry) continue;
        const g = feat.geometry;
        if (g.type === 'Polygon') {
          for (const r of g.coordinates) {
            selectedPolygonRings.push(r.map((c) => [c[0], c[1]]));
          }
        } else if (g.type === 'MultiPolygon') {
          for (const p of g.coordinates) {
            for (const r of p) {
              selectedPolygonRings.push(r.map((c) => [c[0], c[1]]));
            }
          }
        } else if (g.type === 'LineString') {
          selectedLines.push(g.coordinates.map((c) => [c[0], c[1]]));
        } else if (g.type === 'MultiLineString') {
          for (const l of g.coordinates) {
            selectedLines.push(l.map((c) => [c[0], c[1]]));
          }
        } else if (g.type === 'Point') {
          selectedPoints.push([g.coordinates[0], g.coordinates[1]]);
        }
      }
    }
  }

  const highlightPoint =
    issue.x !== null &&
    issue.y !== null &&
    Number.isFinite(issue.x) &&
    Number.isFinite(issue.y)
      ? {
          x: issue.x,
          y: issue.y,
          severity:
            issue.severity === 'ERROR'
              ? ('error' as const)
              : issue.severity === 'WARNING'
                ? ('warning' as const)
                : ('info' as const),
        }
      : null;

  return {
    selectedPolygonRings,
    selectedLines,
    selectedPoints,
    highlightPoint,
  };
}

export interface GranskaMapRenderers {
  readonly schedulePreview: () => void;
  readonly scheduleBackgroundMap: () => void;
  readonly cleanup: () => void;
}

export function createGranskaMapRenderers(
  bgWrap: HTMLElement,
  bgCanvas: HTMLCanvasElement,
  previewViewport: HTMLElement,
  previewCanvas: HTMLCanvasElement,
  state: Step3State,
  session: GranskaSession,
): GranskaMapRenderers {
  let rafId = 0;
  let bgRafId = 0;

  const drawBackgroundMap = (): void => {
    if (session.destroyed) return;
    const rect = bgWrap.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || window.innerWidth || 1200));
    const cssH = Math.max(240, Math.round(rect.height || window.innerHeight || 800));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (bgCanvas.width !== targetW || bgCanvas.height !== targetH) {
      bgCanvas.width = targetW;
      bgCanvas.height = targetH;
    }
    const ctx = bgCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;
    const planBounds = computePlanBounds(session.activeLayers);
    const gkBounds =
      !planBounds && state.grundkartaLayers.length > 0
        ? computeRobustGrundkartaBounds(state.grundkartaLayers)?.bounds ?? null
        : null;
    const bounds = planBounds ?? gkBounds;

    let planCx = state.viewCenter.e;
    let planCy = state.viewCenter.n;
    let bgScale = state.scaleDenominator;
    let shiftRightMm = 0;
    let shiftUpMm = 0;

    if (bounds) {
      planCx = 0.5 * (bounds[0] + bounds[2]);
      planCy = 0.5 * (bounds[1] + bounds[3]);
      const spanE = Math.max(20, bounds[2] - bounds[0]);
      const spanN = Math.max(20, bounds[3] - bounds[1]);

      if (cssW >= 900) {
        // Open region between left review card (left: 16..min(640, 50vw))
        // and bottom-right Kontrollsammanfattning card (right: 16..306px)
        const openLeftPx = Math.min(640, cssW * 0.5) + 28;
        const openRightPx = Math.max(openLeftPx + 180, cssW - 318);
        const openTopPx = 88;
        const openBottomPx = Math.max(openTopPx + 180, cssH * 0.64);
        const openWMm = Math.max(40, (openRightPx - openLeftPx) / CSS_PX_PER_MM);
        const openHMm = Math.max(40, (openBottomPx - openTopPx) / CSS_PX_PER_MM);
        const rawScale = Math.max(spanE / (openWMm * 0.84), spanN / (openHMm * 0.84)) * 1000.0;
        bgScale = Math.max(200, rawScale);
        const targetCenterX = 0.5 * (openLeftPx + openRightPx);
        const targetCenterY = 0.5 * (openTopPx + openBottomPx);
        shiftRightMm = (targetCenterX - cssW * 0.5) / CSS_PX_PER_MM;
        shiftUpMm = (cssH * 0.5 - targetCenterY) / CSS_PX_PER_MM;
      } else {
        bgScale = chooseBestScale(spanE, spanN, wMm * 0.78, hMm * 0.68);
      }
    }

    const worldMetersPerMm = Math.max(1, bgScale) / 1000.0;

    const vp: MapViewport = {
      boxMm: [0, 0, wMm, hMm],
      centerE: planCx - shiftRightMm * worldMetersPerMm,
      centerN: planCy - shiftUpMm * worldMetersPerMm,
      scale: bgScale,
      originE: state.viewOrigin.e,
      originN: state.viewOrigin.n,
      fs: 0.95,
    };

    const painter = new CanvasBackend(ctx, CSS_PX_PER_MM * dpr);
    renderMapToPainter(
      painter,
      {
        planLayers: session.activeLayers,
        grundkartaLayers: state.grundkartaLayers,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: false,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: false,
        skipBackground: true,
        labelPositions: state.labelPositions,
        cadOverlay: overlayForIssue(session.activeLayers, session.localFocused),
      },
      vp,
    );
  };

  const drawPreview = (): void => {
    if (session.destroyed) return;
    const rect = previewViewport.getBoundingClientRect();
    const cssW = Math.max(240, Math.round(rect.width || 256));
    const cssH = Math.max(160, Math.round(rect.height || 180));
    const dpr = window.devicePixelRatio || 1;
    previewCanvas.width = Math.round(cssW * dpr);
    previewCanvas.height = Math.round(cssH * dpr);
    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;

    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;

    let centerE = state.viewCenter.e;
    let centerN = state.viewCenter.n;
    let scale = state.scaleDenominator;

    if (
      session.localFocused &&
      !isMetadataIssue(session.localFocused) &&
      session.localFocused.x !== null &&
      session.localFocused.y !== null &&
      Number.isFinite(session.localFocused.x) &&
      Number.isFinite(session.localFocused.y)
    ) {
      centerE = session.localFocused.x;
      centerN = session.localFocused.y;
      scale = Math.min(scale, 500);
    } else {
      const bounds = computePlanBounds(session.activeLayers);
      if (bounds) {
        centerE = 0.5 * (bounds[0] + bounds[2]);
        centerN = 0.5 * (bounds[1] + bounds[3]);
        scale = chooseBestScale(
          Math.max(10, bounds[2] - bounds[0]),
          Math.max(10, bounds[3] - bounds[1]),
          wMm,
          hMm,
        );
      }
    }

    const vp: MapViewport = {
      boxMm: [0, 0, wMm, hMm],
      centerE,
      centerN,
      scale,
      originE: state.viewOrigin.e,
      originN: state.viewOrigin.n,
      fs: 0.9,
    };

    const painter = new CanvasBackend(ctx, CSS_PX_PER_MM * dpr);
    renderMapToPainter(
      painter,
      {
        planLayers: session.activeLayers,
        grundkartaLayers: state.grundkartaLayers,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: true,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: false,
        labelPositions: state.labelPositions,
        cadOverlay: overlayForIssue(session.activeLayers, session.localFocused),
      },
      vp,
    );
  };

  const schedulePreview = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      drawPreview();
    });
  };

  const scheduleBackgroundMap = (): void => {
    if (bgRafId !== 0) return;
    bgRafId = window.requestAnimationFrame(() => {
      bgRafId = 0;
      drawBackgroundMap();
    });
  };

  return {
    schedulePreview,
    scheduleBackgroundMap,
    cleanup: () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      if (bgRafId !== 0) window.cancelAnimationFrame(bgRafId);
    },
  };
}
