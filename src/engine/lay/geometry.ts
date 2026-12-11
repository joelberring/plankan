import { getProfile, type MunicipalProfile } from '../colors';
import { NEUTRAL_PROFILE_ID } from '../kommuner';
import { fontScaleForPage } from '../sbk';
import type { PageFormat } from '../types';
import {
  type BoxRect,
  DEFAULT_LAYOUT_VARIANTS,
  type LayoutConfig,
  PAGE_SIZES_MM,
  roundTo,
  type SheetBoxMap,
  STANDARD_SCALES,
} from './types';

function resolveLayoutVariant(profile: MunicipalProfile, profileId: string): string {
  const rawVar = String(
    profile.layoutStyle['layout_variant'] ?? profile.layoutVariant ?? '',
  )
    .trim()
    .toLowerCase();
  if (
    rawVar === 'boverket_classic' ||
    rawVar === 'stockholm_l_frame' ||
    rawVar === 'goteborg_cad' ||
    rawVar === 'malmo_editorial' ||
    rawVar === 'solna_klassisk' ||
    rawVar === 'orebro_bottom'
  ) {
    return rawVar;
  }
  if (rawVar === 'klassisk_kommun' || rawVar === 'klassisk_kommunal') {
    return 'solna_klassisk';
  }
  if (rawVar === 'goteborg_masthead') {
    return 'goteborg_cad';
  }
  return DEFAULT_LAYOUT_VARIANTS[profileId] ?? 'boverket_classic';
}

export function pageDimensionsMm(config: Pick<LayoutConfig, 'pageFormat' | 'orientation'>): [number, number] {
  const fmt = config.pageFormat.trim().toUpperCase() as PageFormat;
  const dims = PAGE_SIZES_MM[fmt];
  if (!dims) {
    throw new Error(`Unsupported page format ${config.pageFormat}`);
  }
  const [w, h] = dims;
  if (config.orientation.trim().toLowerCase() === 'portrait') {
    return [Math.min(w, h), Math.max(w, h)];
  }
  return [Math.max(w, h), Math.min(w, h)];
}

export function chooseBestScale(
  planWM: number,
  planHM: number,
  mapWMm: number,
  mapHMm: number,
  targetFill = 0.62,
): number {
  if (planWM <= 0 || planHM <= 0 || mapWMm <= 0 || mapHMm <= 0) {
    return 1000;
  }
  const fillFraction = (scale: number): number => {
    const wMm = (planWM * 1000.0) / scale;
    const hMm = (planHM * 1000.0) / scale;
    return Math.max(wMm / mapWMm, hMm / mapHMm);
  };

  const fitting = STANDARD_SCALES.filter((s) => fillFraction(s) <= 0.8);
  if (fitting.length === 0) {
    return STANDARD_SCALES[STANDARD_SCALES.length - 1];
  }

  let bestScale = fitting[0];
  let bestScore = Infinity;
  for (const s of fitting) {
    const fill = fillFraction(s);
    const penalty = fill > 0.74 ? (fill - 0.74) * 1.5 : 0.0;
    const score = Math.abs(fill - targetFill) + penalty;
    if (score < bestScore) {
      bestScore = score;
      bestScale = s;
    }
  }
  return bestScale;
}

export function scalebarParams(scale: number, boxWMm: number): [number, number] {
  const effScale = Math.max(100, Math.trunc(scale));
  const targetBarMm = Math.max(24.0, Math.min(68.0, boxWMm * 0.72));
  const niceSteps = [1.0, 2.0, 5.0, 10.0, 20.0, 25.0, 50.0, 100.0, 200.0, 500.0];
  let best: [number, number] = [4, effScale <= 1000 ? 25.0 : 50.0];
  let bestErr = Infinity;
  for (const nSeg of [5, 4, 3, 2]) {
    for (const step of niceSteps) {
      const barMm = (nSeg * step * 1000.0) / effScale;
      if (barMm >= 18.0 && barMm <= boxWMm * 0.84) {
        const err = Math.abs(barMm - targetBarMm);
        if (err < bestErr) {
          bestErr = err;
          best = [nSeg, step];
        }
      }
    }
  }
  return best;
}

export function gridIntervalM(scale: number, profileId = NEUTRAL_PROFILE_ID): number {
  const profile = getProfile(profileId);
  const ls = profile.layoutStyle;
  if (scale <= 250) return 25.0;
  if (scale <= 500) return Number(ls['grid_spacing_500_m'] ?? 50);
  if (scale <= 1000) return Number(ls['grid_spacing_1000_m'] ?? 50);
  if (scale <= 2000) return Number(ls['grid_spacing_2000_m'] ?? 100);
  return 250.0;
}

export function computeOverviewExtent(
  planBounds: BoxRect,
  mainMapSpanM: number,
  ovWMm: number,
  ovHMm: number,
): BoxRect {
  const [minx, miny, maxx, maxy] = planBounds;
  const cx = 0.5 * (minx + maxx);
  const cy = 0.5 * (miny + maxy);
  const planSpan = Math.max(maxx - minx, maxy - miny, 50.0);
  const ovSpan = Math.max(4.0 * planSpan, 2.2 * Math.max(mainMapSpanM, planSpan), 400.0);

  const aspect = Math.max(0.25, ovWMm / Math.max(ovHMm, 1.0));
  const ovHM = aspect >= 1.0 ? ovSpan : ovSpan / aspect;
  const ovWM = aspect >= 1.0 ? ovSpan * aspect : ovSpan;

  return [
    cx - 0.5 * ovWM,
    cy - 0.5 * ovHM,
    cx + 0.5 * ovWM,
    cy + 0.5 * ovHM,
  ];
}

export function computeSbkGeometry(
  config: Pick<LayoutConfig, 'pageFormat' | 'orientation' | 'show_3d_inset'>,
  nCols = 1,
  titleHMm: number | null = null,
  show3dInset = false,
): SheetBoxMap {
  const [pageW, pageH] = pageDimensionsMm(config);
  const fs = fontScaleForPage(pageW, pageH);
  const m = Math.min(pageW, pageH) <= 520.0 ? 8.0 : 10.0;
  const pad = 5.0 * fs;
  const gap = 8.0 * fs;
  const colW = roundTo(140.0 * fs, 1);
  const n = Math.max(1, Math.trunc(nCols));
  const raW = roundTo(n * colW + (n - 1) * 8.0 * fs, 1);
  const titleW = Math.max(colW, 125.0 * fs);
  const titleH = roundTo(titleHMm ?? 118.0 * fs, 1);
  const bottomH = roundTo(66.0 * fs, 1);

  const frame: BoxRect = [m, m, roundTo(pageW - 2 * m, 2), roundTo(pageH - 2 * m, 2)];
  const raX = roundTo(pageW - m - pad - raW, 2);
  const mapW = roundTo(raX - gap - m, 2);
  const mapH = roundTo(pageH - 2 * m - bottomH, 2);
  const botY = roundTo(m + mapH + 2.0, 2);

  const naW = roundTo(15.0 * fs, 1);
  const naH = roundTo(40.0 * fs, 1);
  const sbY = roundTo(botY + naH + 3.0 * fs, 2);

  const legendBox: BoxRect = [
    roundTo(m + pad + 85.0 * fs, 2),
    botY + 2.0 * fs,
    roundTo(Math.min(200.0 * fs, Math.max(60.0, mapW - 90.0 * fs)), 1),
    roundTo(bottomH - 3.0 - 3.0 * fs, 1),
  ];
  const titleblockBox: BoxRect = [
    roundTo(pageW - m - pad - titleW, 2),
    roundTo(pageH - m - pad - titleH, 2),
    roundTo(titleW, 2),
    titleH,
  ];

  const boxes: SheetBoxMap = {
    frame,
    map: [m, m, mapW, mapH],
    provisions: [raX, m + pad, raW, roundTo(pageH - 2 * m - 2 * pad - titleH - 4.0, 2)],
    titleblock: titleblockBox,
    north_arrow: [m + pad + 4.0 * fs, botY + 1.0, naW, naH],
    scalebar: [m + pad, sbY, roundTo(72.0 * fs, 1), roundTo(pageH - m - sbY - 1.0, 2)],
    legend: legendBox,
    sidebar: [raX, m + pad, raW, roundTo(pageH - 2 * m - 2 * pad, 2)],
  };

  if (show3dInset || config.show_3d_inset) {
    const insetGap = 6.0 * fs;
    const legRight = legendBox[0] + legendBox[2];
    const tbLeft = titleblockBox[0];
    const availW = tbLeft - insetGap - (legRight + insetGap);
    const minInsetW = 55.0 * fs;
    if (availW >= minInsetW) {
      const insetH = roundTo(Math.max(24.0, bottomH - 3.0 - 3.0 * fs), 1);
      const insetW = roundTo(Math.min(availW, Math.max(minInsetW, insetH * 2.2)), 1);
      const insetX = roundTo(tbLeft - insetGap - insetW, 2);
      const insetY = roundTo(botY + 2.0 * fs, 2);
      boxes['inset3d'] = [insetX, insetY, insetW, insetH];
    } else {
      const bandH = roundTo(Math.max(28.0, 52.0 * fs), 1);
      const newMapH = roundTo(Math.max(40.0, mapH - bandH - 3.0), 2);
      boxes['map'] = [m, m, mapW, newMapH];
      boxes['inset3d'] = [m, roundTo(m + newMapH + 2.0, 2), mapW, bandH];
    }
  }

  return boxes;
}

export function computeLayoutGeometry(
  config: LayoutConfig,
  isIllustrationsplan = false,
): Record<string, BoxRect> {
  const profile = getProfile(config.profileId);
  const variant = isIllustrationsplan
    ? 'illustrationsplan'
    : resolveLayoutVariant(profile, config.profileId);

  const [pageW, pageH] = pageDimensionsMm(config);
  const shortSide = Math.min(pageW, pageH);
  const profMargin = profile.pageMarginMm;
  const margin =
    shortSide <= 310.0
      ? Math.max(12.0, Math.min(profMargin, 12.5))
      : Math.max(12.0, roundTo(Math.max(profMargin, shortSide * 0.022), 1));
  const gap = Math.max(3.5, roundTo(shortSide * 0.008, 1));

  const innerX = margin;
  const innerY = margin;
  const innerW = roundTo(pageW - 2.0 * margin, 2);
  const innerH = roundTo(pageH - 2.0 * margin, 2);
  const isPortrait = config.orientation.trim().toLowerCase() === 'portrait';

  const boxes: Record<string, BoxRect> = {
    page: [0.0, 0.0, pageW, pageH],
  };

  if (variant === 'illustrationsplan') {
    if (!isPortrait) {
      const mapW = roundTo((innerW - gap) * 0.73, 2);
      const sideX = roundTo(innerX + mapW + gap, 2);
      const sideW = roundTo(innerX + innerW - sideX, 2);

      const availH = innerH - 3.0 * gap;
      const hdrH = roundTo(availH * 0.16, 2);
      const legH = roundTo(availH * 0.32, 2);
      const ovH = roundTo(availH * 0.32, 2);
      const ttlH = roundTo(availH - hdrH - legH - ovH, 2);

      boxes['map'] = [innerX, innerY, mapW, innerH];
      boxes['sidebar'] = [sideX, innerY, sideW, innerH];
      boxes['header'] = [sideX, innerY, sideW, hdrH];
      boxes['legend'] = [sideX, roundTo(innerY + hdrH + gap, 2), sideW, legH];
      boxes['overview'] = [sideX, roundTo(innerY + hdrH + legH + 2.0 * gap, 2), sideW, ovH];
      boxes['titleblock'] = [
        sideX,
        roundTo(innerY + hdrH + legH + ovH + 3.0 * gap, 2),
        sideW,
        ttlH,
      ];
    } else {
      const mapH = roundTo((innerH - gap) * 0.7, 2);
      const botY = roundTo(innerY + mapH + gap, 2);
      const botH = roundTo(innerY + innerH - botY, 2);

      const availW = innerW - 2.0 * gap;
      const c1W = roundTo(availW * 0.34, 2);
      const c2W = roundTo(availW * 0.42, 2);
      const c3W = roundTo(availW - c1W - c2W, 2);
      const c2X = roundTo(innerX + c1W + gap, 2);
      const c3X = roundTo(c2X + c2W + gap, 2);

      const c3OvH = roundTo((botH - gap) * 0.54, 2);
      const c3TtlH = roundTo(botH - gap - c3OvH, 2);

      boxes['map'] = [innerX, innerY, innerW, mapH];
      boxes['sidebar'] = [innerX, botY, innerW, botH];
      boxes['header'] = [innerX, botY, c1W, botH];
      boxes['legend'] = [c2X, botY, c2W, botH];
      boxes['overview'] = [c3X, botY, c3W, c3OvH];
      boxes['titleblock'] = [c3X, roundTo(botY + c3OvH + gap, 2), c3W, c3TtlH];
    }
  } else if (variant === 'stockholm_l_frame') {
    Object.assign(boxes, computeSbkGeometry(config, 1));
    return boxes;
  } else if (variant === 'orebro_bottom') {
    const mapRatio = isPortrait ? 0.56 : 0.6;
    const provRatio = isPortrait ? 0.6 : 0.65;
    const mapH = roundTo((innerH - gap) * mapRatio, 2);
    const botY = roundTo(innerY + mapH + gap, 2);
    const botH = roundTo(innerY + innerH - botY, 2);

    const provW = roundTo((innerW - gap) * provRatio, 2);
    const rightX = roundTo(innerX + provW + gap, 2);
    const rightW = roundTo(innerX + innerW - rightX, 2);

    const legH = roundTo((botH - gap) * 0.36, 2);
    const ttlH = roundTo(botH - gap - legH, 2);

    boxes['map'] = [innerX, innerY, innerW, mapH];
    boxes['sidebar'] = [innerX, botY, innerW, botH];
    boxes['provisions'] = [innerX, botY, provW, botH];
    boxes['legend'] = [rightX, botY, rightW, legH];
    boxes['titleblock'] = [rightX, roundTo(botY + legH + gap, 2), rightW, ttlH];
  } else {
    let mapRatio = 0.62;
    let provR = 0.54;
    let legR = 0.16;
    if (variant === 'goteborg_cad') {
      mapRatio = 0.61;
      provR = 0.5;
      legR = 0.12;
    } else if (variant === 'solna_klassisk') {
      mapRatio = 0.61;
      provR = 0.57;
      legR = 0.16;
    }

    if (!isPortrait) {
      const mapW = roundTo((innerW - gap) * mapRatio, 2);
      const sideX = roundTo(innerX + mapW + gap, 2);
      const sideW = roundTo(innerX + innerW - sideX, 2);

      const availH = innerH - 2.0 * gap;
      const provH = roundTo(availH * provR, 2);
      const legH = roundTo(availH * legR, 2);
      const ttlH = roundTo(availH - provH - legH, 2);

      boxes['map'] = [innerX, innerY, mapW, innerH];
      boxes['sidebar'] = [sideX, innerY, sideW, innerH];
      boxes['provisions'] = [sideX, innerY, sideW, provH];
      boxes['legend'] = [sideX, roundTo(innerY + provH + gap, 2), sideW, legH];
      boxes['titleblock'] = [
        sideX,
        roundTo(innerY + provH + legH + 2.0 * gap, 2),
        sideW,
        ttlH,
      ];
    } else {
      const mapH = roundTo((innerH - gap) * 0.58, 2);
      const botY = roundTo(innerY + mapH + gap, 2);
      const botH = roundTo(innerY + innerH - botY, 2);

      const availW = innerW - 2.0 * gap;
      const c1W = roundTo(availW * 0.44, 2);
      const c2W = roundTo(availW * 0.22, 2);
      const c3W = roundTo(availW - c1W - c2W, 2);

      boxes['map'] = [innerX, innerY, innerW, mapH];
      boxes['sidebar'] = [innerX, botY, innerW, botH];
      boxes['provisions'] = [innerX, botY, c1W, botH];
      boxes['legend'] = [roundTo(innerX + c1W + gap, 2), botY, c2W, botH];
      boxes['titleblock'] = [roundTo(innerX + c1W + c2W + 2.0 * gap, 2), botY, c3W, botH];
    }
  }

  const [mx, my, mw, mh] = boxes['map'];
  const insetPad = 4.5;
  let sbX: number;
  if (!isIllustrationsplan && config.showOverview) {
    const ovSize = Math.max(32.0, Math.min(68.0, roundTo(Math.min(mw, mh) * 0.16, 1)));
    boxes['overview'] = [
      roundTo(mx + insetPad, 2),
      roundTo(my + mh - ovSize - insetPad, 2),
      ovSize,
      ovSize,
    ];
    sbX = roundTo(mx + insetPad + ovSize + 5.0, 2);
  } else {
    sbX = roundTo(mx + insetPad, 2);
  }

  const sbH = 10.0;
  const maxSbW = Math.max(32.0, roundTo(mx + mw - insetPad - sbX, 2));
  const sbW = Math.min(maxSbW, Math.max(46.0, Math.min(92.0, roundTo(mw * 0.18, 1))));
  boxes['scalebar'] = [sbX, roundTo(my + mh - sbH - insetPad, 2), sbW, sbH];

  const naH = Math.max(11.0, Math.min(16.0, roundTo(Math.min(mw, mh) * 0.034, 1)));
  const naW = roundTo(naH * 0.56, 2);
  boxes['north_arrow'] = [
    roundTo(mx + mw - naW - insetPad, 2),
    roundTo(my + insetPad, 2),
    naW,
    naH,
  ];

  return boxes;
}
