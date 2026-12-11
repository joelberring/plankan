import {
  computeLayoutGeometry,
  computePlanRawBounds,
  pageDimensionsMm,
  resolveEffectiveScale,
  type IllustrationStudioDocument,
  type PlanProject,
  type SheetLayoutConfig,
} from '../../engine';
import type { MapViewport, WorldBBox } from '../../render/mapView';

export const LEGACY_STYLE_IDS: ReadonlySet<string> = new Set([
  'arkitekt',
  'akvarell',
  'linje',
  'minimal',
  'kvall',
]);

export interface IllustrationSheetViewportResult {
  readonly pageW: number;
  readonly pageH: number;
  readonly mapBox: readonly [number, number, number, number];
  readonly mapVp: MapViewport;
  readonly effectiveScale: number;
  readonly rawBounds: WorldBBox;
}

/**
 * Computes the exact paper dimensions, map box (mm), and SWEREF 99 `MapViewport`
 * used by `renderIllustrationsplanSheetToPainter` so UI clicks map 1:1 to world coords.
 */
export function computeIllustrationSheetMapViewport(
  project: PlanProject,
  config: SheetLayoutConfig,
  studioDoc?: IllustrationStudioDocument,
): IllustrationSheetViewportResult {
  const [pageW, pageH] = pageDimensionsMm(config);
  const layoutMode = studioDoc?.layoutMode ?? 'classic';

  let mapBox: readonly [number, number, number, number];
  if (layoutMode === 'frameless') {
    const sideMargin = 10.0;
    const topMargin = 10.0;
    const stripH = Math.max(24.0, Math.min(28.0, pageH * 0.095));
    const gap = 4.0;
    const botMargin = 7.0;
    mapBox = [
      sideMargin,
      topMargin,
      Math.max(40, pageW - sideMargin * 2),
      Math.max(40, pageH - topMargin - gap - stripH - botMargin),
    ];
  } else {
    const boxes = computeLayoutGeometry(config, true);
    mapBox = boxes['map'];
  }

  const rawBounds: WorldBBox =
    computePlanRawBounds(project.layers) ?? [142300, 6582300, 142500, 6582500];
  const effectiveScale = resolveEffectiveScale(rawBounds, config, mapBox[2], mapBox[3]);
  const centerE = 0.5 * (rawBounds[0] + rawBounds[2]);
  const centerN = 0.5 * (rawBounds[1] + rawBounds[3]);

  const mapVp: MapViewport = {
    boxMm: mapBox,
    centerE,
    centerN,
    scale: effectiveScale,
    originE: centerE,
    originN: centerN,
    fs: 1.0,
  };

  return {
    pageW,
    pageH,
    mapBox,
    mapVp,
    effectiveScale,
    rawBounds,
  };
}
