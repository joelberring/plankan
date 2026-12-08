import { NEUTRAL_PROFILE_ID } from './kommuner';
import { getProfile, type MunicipalProfile } from './colors';
import { formatProvisions } from './provisions';
import {
  buildSbkGrundkartaLegendData,
  buildSbkProvisionBlocks,
  buildSbkTitleblockData,
  buildSbkUpplysningarData,
  fontScaleForPage,
  SBK_LEAD_TEXT,
  SBK_PT,
  sbkScalebarLengthM,
  type SbkGrundkartaLegendData,
  type SbkProvisionBlock,
  type SbkTitleblockData,
  type SbkUpplysningarData,
} from './sbk';
import type {
  EngineGeometry,
  PageFormat,
  PageOrientation,
  PlanLayersMap,
  PlanProject,
  SectionLineDef,
  SheetDisplayOptions,
} from './types';

export const PAGE_SIZES_MM: Readonly<Record<PageFormat, readonly [number, number]>> = {
  A0: [1189.0, 841.0],
  A1: [841.0, 594.0],
  A2: [594.0, 420.0],
  A3: [420.0, 297.0],
  A4: [297.0, 210.0],
  B1: [1000.0, 707.0],
  B2: [707.0, 500.0],
  B3: [500.0, 353.0],
};

export const STANDARD_SCALES: readonly number[] = [200, 400, 500, 1000, 2000, 5000];

const DEFAULT_LAYOUT_VARIANTS: Readonly<Record<string, string>> = {
  boverket_standard: 'boverket_classic',
  hogkontrast_tryck: 'boverket_classic',
  stockholm_stil: 'stockholm_l_frame',
  goteborg_stil: 'goteborg_cad',
  malmo_stil: 'malmo_editorial',
  klassisk_kommun: 'solna_klassisk',
  klassisk_kommunal: 'solna_klassisk',
  orebro_stil: 'orebro_bottom',
};

export type BoxRect = readonly [number, number, number, number];
export type SheetBoxMap = Record<string, BoxRect>;

export interface LayoutConfig {
  readonly pageFormat: PageFormat;
  readonly orientation: PageOrientation;
  readonly scale: number;
  readonly profileId: string;
  readonly autoScale?: boolean;
  readonly showOverview?: boolean;
  readonly illustrationStyle?: string;
  readonly volumeStyle?: string;
  readonly show_3d_inset?: boolean;
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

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

const PT_TO_MM = 25.4 / 72.0;

export interface TextMeasureOptions {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly letterSpacingPt?: number;
}

export interface TextMeasurer {
  measureWidthMm(text: string, sizePt: number, opts?: TextMeasureOptions): number;
}

export interface SheetLayoutConfig extends LayoutConfig {
  readonly columns?: 'auto' | 1 | 2 | 3;
  readonly show_section_lines?: boolean;
  readonly show_3d_inset?: boolean;
  readonly section_lines?: readonly SectionLineDef[];
  readonly active_section_id?: string;
}

export interface CoordCrossLabel {
  readonly gx: number;
  readonly gy: number;
  readonly fx: number;
  readonly fy: number;
}

export interface SheetModel {
  readonly config: SheetLayoutConfig;
  readonly pageMm: readonly [number, number];
  readonly fs: number;
  readonly nCols: 1 | 2 | 3;
  readonly boxes: Readonly<Record<string, BoxRect>>;
  readonly effectiveScale: number;
  readonly planBounds: BoxRect;
  readonly mapCenter: readonly [number, number];
  readonly gridStepM: number;
  readonly coordLabel: CoordCrossLabel | null;
  readonly provisionsLeadLines: readonly string[];
  readonly provisionsColumns: readonly (readonly SbkProvisionBlock[])[];
  readonly provisionsColumnHeightsMm: readonly number[];
  readonly provisionsMaxHeightMm: number;
  readonly upplysningar: SbkUpplysningarData;
  readonly upplysningarHeightMm: number;
  readonly grundkartaLegend: SbkGrundkartaLegendData;
  readonly titleblock: SbkTitleblockData;
  readonly scalebarLengthM: number;
  readonly pageFormatLabel: string;
}

export function wrapParagraphLines(
  text: string,
  maxWidthMm: number,
  sizePt: number,
  measurer: TextMeasurer,
  opts?: TextMeasureOptions,
): string[] {
  const cleaned = text.replace(/\r\n/g, '\n');
  const paragraphs = cleaned.split('\n');
  const lines: string[] = [];
  const limit = Math.max(5.0, maxWidthMm);

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (measurer.measureWidthMm(candidate, sizePt, opts) <= limit) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function geometryBBox(geom: EngineGeometry | null): BoxRect | null {
  if (!geom) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  const visit = (c: readonly number[]): void => {
    if (c.length < 2) return;
    any = true;
    if (c[0] < minX) minX = c[0];
    if (c[0] > maxX) maxX = c[0];
    if (c[1] < minY) minY = c[1];
    if (c[1] > maxY) maxY = c[1];
  };

  const walk = (g: EngineGeometry): void => {
    switch (g.type) {
      case 'Point':
        visit(g.coordinates);
        break;
      case 'LineString':
      case 'MultiPoint':
        for (const pt of g.coordinates) visit(pt);
        break;
      case 'Polygon':
      case 'MultiLineString':
        for (const ring of g.coordinates) {
          for (const pt of ring) visit(pt);
        }
        break;
      case 'MultiPolygon':
      case 'MultiPolygonZ':
        for (const poly of g.coordinates) {
          for (const ring of poly) {
            for (const pt of ring) visit(pt);
          }
        }
        break;
      case 'GeometryCollection':
        for (const sub of g.geometries) walk(sub);
        break;
    }
  };

  walk(geom);
  return any ? [minX, minY, maxX, maxY] : null;
}

export function computePlanRawBounds(layers: PlanLayersMap): BoxRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  const scan = (feats: readonly { geometry: EngineGeometry | null }[]): void => {
    for (const f of feats) {
      const b = geometryBBox(f.geometry);
      if (!b) continue;
      any = true;
      if (b[0] < minX) minX = b[0];
      if (b[1] < minY) minY = b[1];
      if (b[2] > maxX) maxX = b[2];
      if (b[3] > maxY) maxY = b[3];
    }
  };

  scan(layers.planomrade);
  if (!any) scan(layers.anvandningsomrade);
  if (!any) scan(layers.egenskapsomrade);
  return any ? [minX, minY, maxX, maxY] : null;
}

export function resolveEffectiveScale(
  planBounds: BoxRect,
  config: Pick<LayoutConfig, 'scale' | 'autoScale'>,
  mapWMm: number,
  mapHMm: number,
): number {
  if (config.autoScale !== false) {
    const planWM = Math.max(10.0, planBounds[2] - planBounds[0]);
    const planHM = Math.max(10.0, planBounds[3] - planBounds[1]);
    return chooseBestScale(planWM, planHM, mapWMm, mapHMm);
  }
  return Math.max(20, Math.round(config.scale));
}

export function selectCoordCrossLabel(
  mapCenter: readonly [number, number],
  mapWMm: number,
  mapHMm: number,
  scale: number,
  step: number,
  planBounds: BoxRect,
): CoordCrossLabel | null {
  const halfW = (0.5 * mapWMm * scale) / 1000.0;
  const halfH = (0.5 * mapHMm * scale) / 1000.0;
  const minE = mapCenter[0] - halfW;
  const maxE = mapCenter[0] + halfW;
  const minN = mapCenter[1] - halfH;
  const maxN = mapCenter[1] + halfH;
  const widthM = maxE - minE;
  const heightM = maxN - minN;
  if (widthM <= 0 || heightM <= 0 || step <= 0) return null;

  const gx0 = Math.ceil(minE / step) * step;
  const gy0 = Math.ceil(minN / step) * step;
  if ((maxE - gx0) / step > 40 || (maxN - gy0) / step > 40) return null;

  let best: { score: number; label: CoordCrossLabel } | null = null;
  for (let gx = gx0; gx < maxE; gx += step) {
    for (let gy = gy0; gy < maxN; gy += step) {
      const fx = (gx - minE) / widthM;
      const fy = (maxN - gy) / heightM;
      const inside =
        gx >= planBounds[0] - 8 &&
        gx <= planBounds[2] + 8 &&
        gy >= planBounds[1] - 8 &&
        gy <= planBounds[3] + 8;
      if (fx > 0.04 && fx < 0.92 && fy > 0.04 && fy < 0.94 && !inside) {
        const score = Math.abs(fx - 0.62) + Math.abs(fy - 0.3);
        if (!best || score < best.score) {
          best = { score, label: { gx, gy, fx, fy } };
        }
      }
    }
  }
  return best ? best.label : null;
}

function splitBlocksIntoColumns(
  blocks: readonly SbkProvisionBlock[],
  columns: 1 | 2 | 3,
): SbkProvisionBlock[][] {
  const cols: SbkProvisionBlock[][] = Array.from({ length: columns }, () => []);
  if (columns === 1) {
    cols[0] = [...blocks];
    return cols;
  }
  const total = blocks.reduce((acc, b) => acc + b.estimatedLines, 0) + 6.0;
  const target = total / columns;
  let ci = 0;
  let acc = 6.0;
  for (const blk of blocks) {
    if (ci < columns - 1 && cols[ci].length > 0 && acc + blk.estimatedLines * 0.5 > target) {
      ci += 1;
      acc = 0.0;
    }
    cols[ci].push(blk);
    acc += blk.estimatedLines;
  }
  return cols;
}

export function measureUpplysningarHeightMm(
  data: SbkUpplysningarData,
  colWMm: number,
  fs: number,
  measurer: TextMeasurer,
): number {
  const headPt = (SBK_PT.up_head ?? 15.0) * fs;
  const bodyPt = (SBK_PT.up_body ?? 10.0) * fs;
  const lineMm = bodyPt * PT_TO_MM * 1.2;
  const paraGap = 1.6 * fs;

  let h = headPt * PT_TO_MM * 1.15 + 2.0 * fs;
  const paras: string[] = [];
  if (data.consistsOf.length > 0) {
    paras.push(['Planen består av:', ...data.consistsOf].join('\n'));
  }
  if (data.attached.length > 0) {
    paras.push(['Till planen hör:', ...data.attached].join('\n'));
  }
  if (data.pblLine.trim()) {
    paras.push(data.pblLine);
  }
  if (data.extraParagraph) paras.push(data.extraParagraph);

  for (const p of paras) {
    const wrapped = wrapParagraphLines(p, colWMm, bodyPt, measurer);
    h += wrapped.length * lineMm + paraGap;
  }
  return h;
}

function measureProvisionsColumnHeightMm(
  blocks: readonly SbkProvisionBlock[],
  isFirstCol: boolean,
  leadLines: readonly string[],
  colWMm: number,
  fs: number,
  measurer: TextMeasurer,
): number {
  const bodyPt = (SBK_PT.body ?? 11.5) * fs;
  const h1Pt = (SBK_PT.h1 ?? 18.0) * fs;
  const h2Pt = (SBK_PT.h2 ?? 15.0) * fs;
  const h3Pt = (SBK_PT.h3 ?? 11.5) * fs;
  const h4Pt = (SBK_PT.h4 ?? 12.5) * fs;
  const bodyLineMm = bodyPt * PT_TO_MM * 1.2;
  const textColOffset = 36.0 * fs;
  const textMaxW = Math.max(30.0 * fs, colWMm - textColOffset);

  let y = 0;
  let isTopElement = true;

  if (isFirstCol) {
    y += h1Pt * PT_TO_MM * 1.15 + 1.5 * fs;
    y += leadLines.length * bodyLineMm + 3.0 * fs;
    isTopElement = false;
  }

  for (const blk of blocks) {
    if (blk.sectionHead) {
      if (!isTopElement) y += 4.0 * fs;
      y += h2Pt * PT_TO_MM * 1.1 + 1.2 * fs;
      isTopElement = false;
    }

    for (const sg of blk.subgroups) {
      if (sg.category) {
        if (blk.sectionNum === 6 && sg.category === 'Genomförandetid') {
          y += 3.2 * fs + h4Pt * PT_TO_MM * 1.15 + 0.8 * fs;
        } else {
          y += (isTopElement ? 0 : 2.6 * fs) + h3Pt * PT_TO_MM * 1.15 + 0.8 * fs;
        }
        isTopElement = false;
      } else if (
        blk.sectionNum === 6 &&
        blk.h4Heading === 'Huvudmannaskap' &&
        sg.rows.some((r) => r.text.includes('enskilt'))
      ) {
        y += 3.2 * fs + h4Pt * PT_TO_MM * 1.15 + 0.8 * fs;
        isTopElement = false;
      }

      for (const row of sg.rows) {
        if (row.kind === 'free') {
          const lines = wrapParagraphLines(row.text, colWMm, bodyPt, measurer);
          y += 0.8 * fs + lines.length * bodyLineMm + 0.8 * fs;
        } else {
          const display =
            row.kind === 'pattern' && row.code ? `${row.code}  ${row.text}` : row.text;
          const lines = wrapParagraphLines(display, textMaxW, bodyPt, measurer);
          const minSwatchH =
            row.kind === 'boundary' || row.kind === 'use' || row.kind === 'pattern'
              ? 5.5 * fs
              : bodyLineMm;
          y += Math.max(minSwatchH, lines.length * bodyLineMm) + 1.8 * fs;
        }
        isTopElement = false;
      }
    }
  }
  return y;
}

export function buildSheetModel(
  project: PlanProject,
  hasIllustrationsplan: boolean,
  config: SheetLayoutConfig,
  displayOptions: SheetDisplayOptions,
  measurer: TextMeasurer,
): SheetModel {
  const pageMm = pageDimensionsMm(config);
  const fs = fontScaleForPage(pageMm[0], pageMm[1]);
  const meta = project.metadata;
  const formatted = formatProvisions(project.layers, meta, project.crs || 'EPSG:3011');
  const rawBlocks = buildSbkProvisionBlocks(formatted, meta, config.profileId, displayOptions);
  const blocks: SbkProvisionBlock[] = rawBlocks.map((b) => ({
    ...b,
    subgroups: b.subgroups.map((sg) => ({ ...sg, rows: [...sg.rows] })),
  }));

  const showSectionLegend = Boolean(config.show_section_lines || displayOptions.show_section_lines);
  const extraEntries = [...(displayOptions.grans_entries ?? [])];
  if (showSectionLegend && !extraEntries.some((e) => e.kind === 'snittlinje')) {
    extraEntries.push({
      kind: 'snittlinje',
      label: "Snittlinje för sektion (A–A')",
      enabled: true,
    });
  }
  if (extraEntries.length > 0) {
    let sec1Idx = blocks.findIndex((b) => b.sectionNum === 1);
    if (sec1Idx === -1) {
      blocks.unshift({
        estimatedLines: 2.5,
        sectionNum: 1,
        sectionHead: 'GRÄNSBETECKNINGAR',
        category: null,
        h4Heading: null,
        subgroups: [{ category: null, rows: [] }],
      });
      sec1Idx = 0;
    }
    const sec1 = blocks[sec1Idx];
    const targetRows = sec1.subgroups[0]?.rows ?? [];
    let addedLines = 0;
    for (const entry of extraEntries) {
      if (entry.enabled === false) continue;
      const already = targetRows.some(
        (r) => r.kind === 'boundary' && r.symbolKind === entry.kind,
      );
      if (!already) {
        targetRows.push({
          kind: 'boundary',
          symbolKind: entry.kind,
          text: entry.label,
        });
        addedLines += 1.25;
      }
    }
    if (addedLines > 0) {
      blocks[sec1Idx] = {
        ...sec1,
        estimatedLines: sec1.estimatedLines + addedLines,
      };
    }
  }

  const show3dInset = Boolean(config.show_3d_inset || displayOptions.show_3d_inset);

  const hasIll =
    hasIllustrationsplan ||
    Boolean(displayOptions.has_illustrationsplan) ||
    project.layers.illustration_yta.length > 0 ||
    project.layers.illustration_linje.length > 0 ||
    project.layers.illustration_punkt.length > 0;

  const upplysningar = buildSbkUpplysningarData(displayOptions, hasIll);
  const grundkartaLegend = buildSbkGrundkartaLegendData(meta, displayOptions, config.profileId);
  const titleblock = buildSbkTitleblockData(
    meta,
    displayOptions,
    config.profileId,
    meta?.datum_beslut ?? '2026-03-15',
  );

  const colW = roundTo(140.0 * fs, 1);
  const bodyPt = (SBK_PT.body ?? 11.5) * fs;
  const leadText = String(displayOptions.lead_text ?? '').trim() || SBK_LEAD_TEXT;
  const leadLines = wrapParagraphLines(leadText, colW, bodyPt, measurer);
  const upHeightMm = measureUpplysningarHeightMm(upplysningar, colW, fs, measurer);

  const tryColumns = (cand: 1 | 2 | 3) => {
    const g = computeSbkGeometry(config, cand, null, show3dInset);
    const cols = splitBlocksIntoColumns(blocks, cand);
    const colHeights = cols.map((colBlocks, idx) => {
      let h = measureProvisionsColumnHeightMm(colBlocks, idx === 0, leadLines, colW, fs, measurer);
      if (idx === cols.length - 1) {
        h += 4.0 * fs + upHeightMm;
      }
      return h;
    });
    const maxH = Math.max(...colHeights, 0);
    return { g, cols, colHeights, maxH };
  };

  let chosenCols: 1 | 2 | 3 = 1;
  let chosenResult = tryColumns(1);

  if (config.columns && config.columns !== 'auto') {
    chosenCols = config.columns;
    chosenResult = tryColumns(chosenCols);
  } else {
    for (const cand of [1, 2, 3] as const) {
      const res = tryColumns(cand);
      chosenCols = cand;
      chosenResult = res;
      if (res.maxH <= res.g['provisions'][3]) {
        break;
      }
    }
  }

  const boxes = chosenResult.g;
  const [, , mw, mh] = boxes['map'];
  const rawBounds = computePlanRawBounds(project.layers) ?? [142300, 6582300, 142500, 6582500];
  const effectiveScale = resolveEffectiveScale(rawBounds, config, mw, mh);
  const mapCenter: readonly [number, number] = [
    0.5 * (rawBounds[0] + rawBounds[2]),
    0.5 * (rawBounds[1] + rawBounds[3]),
  ];
  const gridStepM = gridIntervalM(effectiveScale, config.profileId);
  const coordLabel = selectCoordCrossLabel(mapCenter, mw, mh, effectiveScale, gridStepM, rawBounds);

  return {
    config,
    pageMm,
    fs,
    nCols: chosenCols,
    boxes,
    effectiveScale,
    planBounds: rawBounds,
    mapCenter,
    gridStepM,
    coordLabel,
    provisionsLeadLines: leadLines,
    provisionsColumns: chosenResult.cols,
    provisionsColumnHeightsMm: chosenResult.colHeights,
    provisionsMaxHeightMm: chosenResult.maxH,
    upplysningar,
    upplysningarHeightMm: upHeightMm,
    grundkartaLegend,
    titleblock,
    scalebarLengthM: sbkScalebarLengthM(effectiveScale),
    pageFormatLabel: config.pageFormat.trim().toUpperCase(),
  };
}
