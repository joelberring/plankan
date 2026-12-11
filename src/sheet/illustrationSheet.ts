/**
 * Vector PDF, SVG & Canvas sheet renderer for Illustrationsplan (classic 5 styles + German/Nordic studio styles).
 *
 * Supports:
 * - `layoutMode === 'frameless'`: full-bleed warm/themed paper with wide edge-to-edge map
 *   above an editorial German competition-style caption strip (editable title, subtitle,
 *   compact visual mini-legend, scalebar, minimal north arrow, and mandatory attribution).
 * - `layoutMode === 'classic'` (or when `studioDoc` is omitted): preserves the classic
 *   sidebar municipal sheet layout for 100% parity with `f6VisualVariants.spec.ts`.
 */

import { PDFDocument } from 'pdf-lib';
import {
  computeLayoutGeometry,
  computeOverviewExtent,
  computePlanRawBounds,
  createDefaultStudioDocument,
  generateIllustrationsplan,
  getIllustrationStyle,
  getProfile,
  gridIntervalM,
  NON_BINDING_BANNER,
  NON_BINDING_SUBTITLE,
  pageDimensionsMm,
  resolveEffectiveScale,
  resolveStudioTheme,
  sbkScalebarLengthM,
  wrapParagraphLines,
  type IllustrationStudioDocument,
  type IllustrationStyle,
  type PlanProject,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
  type StudioResolvedTheme,
} from '../engine';
import { CanvasBackend } from '../render/canvasBackend';
import {
  drawVectorHatchPattern,
  renderIllustrationStudioMapToPainter,
  type StudioInteractiveOverlay,
} from '../render/illustrationStudioRenderer';
import type { MapPainter } from '../render/mapPainter';
import {
  renderIllustrationsplanToPainter,
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type MapViewport,
  type WorldBBox,
} from '../render/mapView';
import { embedArimoFontSet, PdfBackend, PT_PER_MM, PT_TO_MM } from '../render/pdfBackend';
import { SvgBackend } from '../render/svgBackend';
import { createFontkitTextMeasurer } from './textLayout';

const LEGACY_STYLE_IDS: ReadonlySet<string> = new Set([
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

function drawNorthArrow(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  colorHex: string,
): void {
  const [nx, ny, nw, nh] = box;
  const cx = nx + nw * 0.5;
  const topY = ny + 1.5;
  const botY = ny + nh - 1.5;

  painter.save();
  painter.setStroke(colorHex, 0.35, 0.9);
  painter.setFill(colorHex, 0.9);
  painter.setDash([]);

  painter.setFont(6.5, { bold: true, family: 'Arimo' });
  painter.drawText('N', cx, topY, { align: 'center', baseline: 'top', colorHex });

  const lineTop = topY + 3.0;
  painter.beginPath();
  painter.moveTo(cx, lineTop);
  painter.lineTo(cx, botY);
  painter.stroke();

  painter.beginPath();
  painter.moveTo(cx - 1.2, lineTop + 2.4);
  painter.lineTo(cx, lineTop);
  painter.lineTo(cx + 1.2, lineTop + 2.4);
  painter.stroke();
  painter.restore();
}

function drawMinimalEditorialNorthArrow(
  painter: MapPainter,
  cx: number,
  cy: number,
  r: number,
  colorHex: string,
  accentHex: string,
): void {
  painter.save();
  painter.setDash([]);
  painter.setStroke(colorHex, 0.24, 0.85);
  painter.beginPath();
  painter.arc(cx, cy, r, 0, Math.PI * 2);
  painter.stroke();

  // Filled upper north pointer wedge + thin south tail
  painter.setFill(colorHex, 0.92);
  painter.beginPath();
  painter.moveTo(cx, cy - r * 0.85);
  painter.lineTo(cx + r * 0.32, cy + r * 0.12);
  painter.lineTo(cx, cy - r * 0.08);
  painter.closePath();
  painter.fill('nonzero');

  painter.setFill(accentHex, 0.9);
  painter.beginPath();
  painter.moveTo(cx, cy - r * 0.85);
  painter.lineTo(cx - r * 0.32, cy + r * 0.12);
  painter.lineTo(cx, cy - r * 0.08);
  painter.closePath();
  painter.fill('nonzero');

  painter.setFont(5.6, { bold: true, family: 'Arimo' });
  painter.drawText('N', cx, cy + r + 0.8, {
    align: 'center',
    baseline: 'top',
    colorHex,
  });
  painter.restore();
}

function drawScalebar(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  lengthM: number,
  effectiveScale: number,
  textHex: string,
  paperHex: string,
  drawBg = true,
): void {
  const [sx, sy] = box;
  const barMm = (lengthM * 1000.0) / Math.max(1, effectiveScale);
  const segMm = barMm / 4.0;
  const barH = 1.6;

  painter.save();
  if (drawBg) {
    painter.setFill(paperHex, 0.86);
    painter.beginPath();
    painter.rect(sx - 1.5, sy - 1.2, barMm + 8.0, 9.5);
    painter.fill('nonzero');
  }

  painter.setFont(6.0, { bold: false, family: 'Arimo' });
  for (let i = 0; i <= 4; i++) {
    const label = i === 4 ? `${Math.round(lengthM)} m` : `${Math.round((lengthM * i) / 4)}`;
    painter.drawText(label, sx + i * segMm, sy, {
      align: 'center',
      baseline: 'top',
      colorHex: textHex,
    });
  }

  const barY = sy + 3.0;
  painter.setStroke(textHex, 0.24, 1.0);
  painter.setDash([]);
  for (let i = 0; i < 4; i++) {
    painter.setFill(i % 2 === 0 ? textHex : '#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(sx + i * segMm, barY, segMm, barH);
    painter.fill('nonzero');
    painter.stroke();
  }
  painter.restore();
}

function drawVectorIllustrationSwatch(
  painter: MapPainter,
  kind: string,
  st: IllustrationStyle,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const [oc, ow] = st.building_outline;
  const swStroke = ow > 0 ? Math.max(0.18, ow * 0.9) : 0;

  painter.save();
  painter.setDash([]);
  if (kind === 'building_pitched') {
    if (st.shadow) {
      painter.setFill(st.shadow[2], st.shadow[3]);
      painter.beginPath();
      painter.rect(x + 0.9, y + 0.7, w - 1.2, h - 0.8);
      painter.fill('nonzero');
    }
    const rSun = st.use_plan_colors ? '#D5816A' : st.roof_sun;
    const rShade = st.use_plan_colors ? '#A6523B' : st.roof_shade;
    painter.setFill(rSun, 1.0);
    painter.beginPath();
    painter.rect(x + 0.3, y + 0.2, w - 1.2, (h - 0.8) * 0.5);
    painter.fill('nonzero');
    painter.setFill(rShade, 1.0);
    painter.beginPath();
    painter.rect(x + 0.3, y + 0.2 + (h - 0.8) * 0.5, w - 1.2, (h - 0.8) * 0.5);
    painter.fill('nonzero');
    if (swStroke > 0) {
      painter.setStroke(oc, swStroke, 1.0);
      painter.beginPath();
      painter.rect(x + 0.3, y + 0.2, w - 1.2, h - 0.8);
      painter.stroke();
    }
    painter.setStroke(st.nock[0], 0.28, 1.0);
    painter.beginPath();
    painter.moveTo(x + 0.3, y + 0.2 + (h - 0.8) * 0.5);
    painter.lineTo(x + w - 0.9, y + 0.2 + (h - 0.8) * 0.5);
    painter.stroke();
  } else if (kind === 'accessory') {
    if (st.shadow) {
      painter.setFill(st.shadow[2], st.shadow[3]);
      painter.beginPath();
      painter.rect(x + 2.0, y + 0.9, w - 3.6, h - 1.2);
      painter.fill('nonzero');
    }
    painter.setFill(st.accessory, 1.0);
    painter.beginPath();
    painter.rect(x + 1.5, y + 0.5, w - 3.6, h - 1.2);
    painter.fill('nonzero');
    if (swStroke > 0) {
      painter.setStroke(oc, swStroke, 1.0);
      painter.stroke();
    }
  } else if (kind === 'street_curb') {
    painter.setFill(st.trottoar[0], 1.0);
    painter.setStroke(st.trottoar[1], 0.2, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    painter.stroke();
    painter.setFill(st.gata[0], 1.0);
    painter.beginPath();
    painter.rect(x, y + h * 0.22, w, h * 0.56);
    painter.fill('nonzero');
    painter.setStroke(st.kantsten[0], 0.24, 1.0);
    painter.beginPath();
    painter.moveTo(x, y + h * 0.22);
    painter.lineTo(x + w, y + h * 0.22);
    painter.moveTo(x, y + h * 0.78);
    painter.lineTo(x + w, y + h * 0.78);
    painter.stroke();
  } else if (kind === 'plaza') {
    painter.setFill(st.torg[0], 1.0);
    painter.setStroke(st.torg[1], 0.22, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    painter.stroke();
    painter.setStroke(st.torg_joint, 0.16, 1.0);
    painter.beginPath();
    painter.moveTo(x, y + h * 0.5);
    painter.lineTo(x + w, y + h * 0.5);
    painter.moveTo(x + w * 0.33, y);
    painter.lineTo(x + w * 0.33, y + h);
    painter.moveTo(x + w * 0.66, y);
    painter.lineTo(x + w * 0.66, y + h);
    painter.stroke();
  } else if (kind === 'footpath') {
    painter.setStroke(st.gangvag[0], 1.2, 1.0);
    painter.setLineCap('round');
    painter.beginPath();
    painter.moveTo(x + 0.5, y + h * 0.5);
    painter.lineTo(x + w - 0.5, y + h * 0.5);
    painter.stroke();
    painter.setStroke(st.gangvag[1], 0.3, 1.0);
    painter.setDash([1.2, 0.8]);
    painter.beginPath();
    painter.moveTo(x + 0.5, y + h * 0.5);
    painter.lineTo(x + w - 0.5, y + h * 0.5);
    painter.stroke();
  } else if (kind === 'courtyard' || kind === 'park' || kind === 'water') {
    const pair = kind === 'courtyard' ? st.gard : kind === 'park' ? st.park : st.vatten;
    painter.setFill(pair[0], 1.0);
    painter.setStroke(pair[1], 0.22, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    painter.stroke();
    if (kind === 'park') {
      painter.setFill(st.park_dot, 0.9);
      for (const [dx, dy] of [
        [0.25, 0.35],
        [0.52, 0.68],
        [0.78, 0.36],
      ] as const) {
        painter.beginPath();
        painter.arc(x + w * dx, y + h * dy, 0.3, 0, Math.PI * 2);
        painter.fill('nonzero');
      }
    }
  } else if (kind === 'tree') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const r = Math.min(w, h) * 0.44;
    if (st.tree_shadow) {
      painter.setFill(st.tree_shadow[0], st.tree_shadow[1]);
      painter.beginPath();
      painter.arc(cx + 0.3 * r, cy + 0.3 * r, r, 0, Math.PI * 2);
      painter.fill('nonzero');
    }
    painter.setFill(st.tree_canopy[0], st.tree_canopy[1]);
    painter.beginPath();
    painter.arc(cx, cy, r, 0, Math.PI * 2);
    painter.fill('nonzero');
    if (st.tree_outline[1] > 0) {
      painter.setStroke(st.tree_outline[0], 0.2, st.tree_outline[2]);
      painter.stroke();
    }
    painter.setFill(st.tree_trunk, 0.95);
    painter.beginPath();
    painter.arc(cx, cy, Math.max(0.25, r * 0.2), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (kind === 'entrance') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    painter.setFill(st.entre[0], 1.0);
    painter.setStroke(st.entre[1], 0.22, 1.0);
    painter.beginPath();
    painter.moveTo(cx - 1.4, cy - 1.2);
    painter.lineTo(cx + 1.6, cy);
    painter.lineTo(cx - 1.4, cy + 1.2);
    painter.closePath();
    painter.fill('nonzero');
    painter.stroke();
  } else if (kind === 'plan_border') {
    painter.setStroke(st.plan_border[0], 0.4, 1.0);
    painter.setDash([2.0, 0.7, 0.4, 0.7]);
    painter.beginPath();
    painter.moveTo(x, y + h * 0.5);
    painter.lineTo(x + w, y + h * 0.5);
    painter.stroke();
  } else if (kind === 'surface_hatch') {
    const swRings = [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] as const;
    painter.setFill(st.torg[0], 1.0);
    painter.setStroke(st.torg[1], 0.2, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    drawVectorHatchPattern(
      painter,
      swRings,
      { minX: x, minY: y, maxX: x + w, maxY: y + h },
      'paving_grid',
      st.building_outline[0] || st.text,
      0.7,
      1.3,
      11,
    );
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.stroke();
  }
  painter.restore();
}

function drawFramelessEditorialCaptionStrip(
  painter: MapPainter,
  pageW: number,
  pageH: number,
  mapBox: readonly [number, number, number, number],
  effectiveScale: number,
  config: SheetLayoutConfig,
  project: PlanProject,
  theme: StudioResolvedTheme,
  studioDoc: IllustrationStudioDocument,
): void {
  const measurer = createFontkitTextMeasurer();
  const stripX = mapBox[0];
  const stripY = mapBox[1] + mapBox[3] + 4.0;
  const stripW = mapBox[2];
  const stripH = Math.max(18.0, pageH - stripY - 7.0);
  const cap = studioDoc.caption;

  painter.save();
  // Subtle editorial rule above caption strip
  painter.setStroke(theme.captionBorder, 0.28, 0.9);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(stripX, stripY);
  painter.lineTo(stripX + stripW, stripY);
  painter.stroke();

  // Short accent signature mark
  painter.setFill(theme.accent, 1.0);
  painter.beginPath();
  painter.rect(stripX, stripY - 0.35, 18.0, 0.75);
  painter.fill('nonzero');

  const scaleLenM = sbkScalebarLengthM(effectiveScale);
  const barMm = (scaleLenM * 1000.0) / Math.max(1, effectiveScale);
  const showNorth = cap.showNorthArrow;
  const showScale = cap.showScalebar;
  const showLegend = cap.showMiniLegend && stripW >= 150;

  const northSpace = showNorth ? 14.0 : 0;
  const rightW =
    showScale || showNorth
      ? Math.min(stripW * 0.28, Math.max(24.0, (showScale ? barMm + 12.0 : 0) + northSpace))
      : 0;
  const legendW = showLegend ? Math.min(106.0, stripW * 0.3) : 0;
  const leftW = Math.max(55.0, stripW - rightW - (showLegend ? legendW + 8.0 : 4.0));

  // Left: Editable title, subtitle & mandatory legal/source attribution
  const titleText =
    cap.title.trim() || `Illustrationsplan \u2014 ${project.metadata?.plannamn || 'Detaljplan'}`;
  const titlePt = stripW < 230 ? 9.8 : 11.8;
  let cy = stripY + 2.8;

  painter.setFont(titlePt, { bold: true, family: 'Arimo' });
  const titleLines = wrapParagraphLines(titleText, leftW, titlePt, measurer);
  for (const line of titleLines.slice(0, 2)) {
    painter.drawText(line, stripX, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: theme.captionText,
    });
    cy += titlePt * PT_TO_MM * 1.15;
  }

  const subText = cap.subtitle.trim();
  if (subText) {
    const subPt = stripW < 230 ? 6.2 : 6.8;
    painter.setFont(subPt, { bold: false, family: 'Arimo' });
    const subLines = wrapParagraphLines(subText, leftW, subPt, measurer);
    for (const line of subLines.slice(0, 2)) {
      if (cy + 3.2 > stripY + stripH - 4.0) break;
      painter.drawText(line, stripX, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: theme.muted,
      });
      cy += 2.9;
    }
  }

  // Mandatory attribution line at bottom of editorial strip
  const attrText = `${NON_BINDING_BANNER} \u00b7 K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen`;
  if (cap.showNonBindingNote) {
    painter.setFill(theme.accent, 0.9);
    painter.beginPath();
    painter.rect(stripX, stripY + stripH - 3.0, 1.5, 1.8);
    painter.fill('nonzero');
    painter.setFont(5.6, { bold: true, family: 'Arimo' });
    painter.drawText(attrText, stripX + 2.6, stripY + stripH - 1.2, {
      align: 'left',
      baseline: 'bottom',
      colorHex: theme.captionText,
    });
  } else {
    painter.setFont(5.6, { bold: false, family: 'Arimo' });
    painter.drawText(attrText, stripX, stripY + stripH - 1.2, {
      align: 'left',
      baseline: 'bottom',
      colorHex: theme.muted,
    });
  }

  // Center: Compact visual mini-legend (2x2 grid)
  if (showLegend) {
    const legX = stripX + stripW - rightW - legendW - 4.0;
    const colW = legendW * 0.5;
    const swW = 5.8;
    const swH = 3.0;
    const items: ReadonlyArray<readonly [string, string]> = [
      ['building_pitched', 'Byggnad'],
      ['park', 'G\u00e5rd / park'],
      ['tree', 'Tr\u00e4d'],
      ['surface_hatch', 'Ytskraffering'],
    ];

    painter.setFont(5.6, { bold: true, family: 'Arimo' });
    painter.drawText('TECKEN', legX, stripY + 2.6, {
      align: 'left',
      baseline: 'top',
      colorHex: theme.muted,
      letterSpacingPt: 0.4,
    });

    const rowStartY = stripY + 6.4;
    for (let i = 0; i < items.length; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const ix = legX + col * colW;
      const iy = rowStartY + row * 5.2;
      drawVectorIllustrationSwatch(
        painter,
        items[i][0],
        theme.baseIllustrationStyle,
        ix,
        iy,
        swW,
        swH,
      );
      painter.setFont(6.0, { bold: false, family: 'Arimo' });
      painter.drawText(items[i][1], ix + swW + 1.8, iy + swH * 0.5, {
        align: 'left',
        baseline: 'middle',
        colorHex: theme.text,
      });
    }
  }

  // Right: Scalebar + Minimal North Arrow
  if (rightW > 0) {
    const rightX = stripX + stripW - rightW;
    if (showScale) {
      painter.setFont(6.0, { bold: true, family: 'Arimo' });
      painter.drawText(
        `Skala 1:${effectiveScale} (${config.pageFormat})`,
        rightX,
        stripY + 2.6,
        {
          align: 'left',
          baseline: 'top',
          colorHex: theme.text,
        },
      );
      drawScalebar(
        painter,
        [rightX + 1.0, stripY + 6.4, barMm, 6.0],
        scaleLenM,
        effectiveScale,
        theme.text,
        theme.paper,
        false,
      );
    }
    if (showNorth) {
      drawMinimalEditorialNorthArrow(
        painter,
        stripX + stripW - 5.5,
        stripY + 7.2,
        4.0,
        theme.text,
        theme.accent,
      );
    }
  }

  painter.restore();
}

export function renderIllustrationsplanSheetToPainter(
  painter: MapPainter,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId?: string,
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
  interactiveOverlay?: StudioInteractiveOverlay,
): void {
  const effectiveStyleId = styleId ?? studioDoc?.studioStyleId ?? 'arkitekt';
  const layoutMode = studioDoc?.layoutMode ?? 'classic';
  const theme = resolveStudioTheme(effectiveStyleId);
  const st = LEGACY_STYLE_IDS.has(effectiveStyleId)
    ? getIllustrationStyle(effectiveStyleId)
    : theme.baseIllustrationStyle;
  const vpInfo = computeIllustrationSheetMapViewport(project, config, studioDoc);
  const { pageW, pageH, mapBox, mapVp, effectiveScale, rawBounds } = vpInfo;

  // Synthesize illustration features deterministically if absent on project layers
  let planLayers = project.layers;
  let rotationByUuid: Record<string, number> = {};
  if (planLayers.illustration_yta.length === 0 && planLayers.anvandningsomrade.length > 0) {
    const synth = generateIllustrationsplan(planLayers);
    planLayers = {
      ...planLayers,
      illustration_yta: synth.illustration_yta,
      illustration_linje: synth.illustration_linje,
      illustration_punkt: synth.illustration_punkt,
    };
    rotationByUuid = synth.rotationByUuid;
  }

  // Sheet background
  painter.save();
  painter.setFill(layoutMode === 'frameless' ? theme.paper : '#FFFFFF', 1.0);
  painter.beginPath();
  painter.rect(0, 0, pageW, pageH);
  painter.fill('nonzero');
  painter.restore();

  // 1. Main Illustrationsplan map
  const useLegacyClassicMap =
    !studioDoc && LEGACY_STYLE_IDS.has(effectiveStyleId) && !interactiveOverlay;

  if (useLegacyClassicMap) {
    renderIllustrationsplanToPainter(
      painter,
      { planLayers, grundkartaLayers, profileId: config.profileId },
      mapVp,
      st.style_id,
      { rotationByUuid, showGrid: true, showGrundkartaLabels: true },
    );
  } else {
    const renderDoc: IllustrationStudioDocument = studioDoc
      ? { ...studioDoc, studioStyleId: effectiveStyleId }
      : {
          ...createDefaultStudioDocument(project.metadata?.plannamn),
          layoutMode: 'classic',
          studioStyleId: effectiveStyleId,
        };
    renderIllustrationStudioMapToPainter(
      painter,
      {
        planLayers,
        grundkartaLayers,
        profileId: config.profileId,
        showGrid: layoutMode === 'classic',
        showGrundkartaLabels: true,
        rotationByUuid,
      },
      mapVp,
      renderDoc,
      interactiveOverlay,
    );
  }

  if (layoutMode === 'frameless') {
    const capDoc = studioDoc ?? createDefaultStudioDocument(project.metadata?.plannamn);
    drawFramelessEditorialCaptionStrip(
      painter,
      pageW,
      pageH,
      mapBox,
      effectiveScale,
      config,
      project,
      theme,
      capDoc,
    );
    return;
  }

  // --- Classic sheet layout (preserved 100% for backward compatibility) ---
  const profile = getProfile(config.profileId);
  const measurer = createFontkitTextMeasurer();
  const boxes = computeLayoutGeometry(config, true);

  const headerBox = boxes['header'];
  const legendBox = boxes['legend'];
  const overviewBox = boxes['overview'];
  const titleBox = boxes['titleblock'];
  const scalebarBox = boxes['scalebar'];
  const northBox = boxes['north_arrow'];

  // Scalebar & north arrow inside map box
  drawScalebar(
    painter,
    scalebarBox,
    sbkScalebarLengthM(effectiveScale),
    effectiveScale,
    effectiveStyleId === 'kvall' ? '#EAE6DC' : theme.text,
    theme.paper,
  );
  drawNorthArrow(
    painter,
    northBox,
    effectiveStyleId === 'kvall' ? '#EAE6DC' : theme.text,
  );

  // Subtle coordinate labels along top & left map frame
  const centerE = mapVp.centerE;
  const centerN = mapVp.centerN;
  const stepM = gridIntervalM(effectiveScale, config.profileId);
  const mapHalfWM = (mapBox[2] * 0.5 * effectiveScale) / 1000.0;
  const mapHalfHM = (mapBox[3] * 0.5 * effectiveScale) / 1000.0;
  painter.save();
  painter.setFont(5.8, { bold: false, family: 'Arimo' });
  painter.setStroke('#2E3338', 0.25, 0.65);
  for (
    let gx = Math.ceil((centerE - mapHalfWM) / stepM) * stepM;
    gx <= centerE + mapHalfWM;
    gx += stepM
  ) {
    const lx = mapBox[0] + mapBox[2] * 0.5 + ((gx - centerE) * 1000.0) / effectiveScale;
    if (lx > mapBox[0] + 6 && lx < mapBox[0] + mapBox[2] - 6) {
      painter.drawText(`${Math.round(gx)}`, lx, mapBox[1] - 1.2, {
        align: 'center',
        baseline: 'bottom',
        colorHex: '#4A5056',
      });
    }
  }
  for (
    let gy = Math.ceil((centerN - mapHalfHM) / stepM) * stepM;
    gy <= centerN + mapHalfHM;
    gy += stepM
  ) {
    const ly = mapBox[1] + mapBox[3] * 0.5 - ((gy - centerN) * 1000.0) / effectiveScale;
    if (ly > mapBox[1] + 6 && ly < mapBox[1] + mapBox[3] - 6) {
      painter.drawText(`${Math.round(gy)}`, mapBox[0] - 1.2, ly, {
        align: 'right',
        baseline: 'middle',
        colorHex: '#4A5056',
      });
    }
  }
  painter.restore();

  // Map outer frame
  painter.save();
  painter.setStroke('#1E2429', 0.35, 1.0);
  painter.beginPath();
  painter.rect(mapBox[0], mapBox[1], mapBox[2], mapBox[3]);
  painter.stroke();
  painter.restore();

  const meta = project.metadata;
  const kommun = (
    meta?.kommunnamn ||
    String(profile.layoutStyle['authority_name'] ?? profile.authorityName ?? 'Kommun')
  ).toUpperCase();
  const dept = String(
    profile.layoutStyle['department_name'] ?? profile.departmentName ?? 'Stadsbyggnadskontoret',
  ).toUpperCase();

  // 2. Sidebar header + NON_BINDING_BANNER + NON_BINDING_SUBTITLE
  {
    const [hx, hy, hw, hh] = headerBox;
    painter.save();
    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(hx, hy, hw, hh);
    painter.fill('nonzero');
    painter.stroke();

    const pad = 2.8;
    let cy = hy + pad;
    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText(`${kommun} \u2014 ${dept}`, hx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.muted,
    });
    cy += 3.6;

    painter.setFont(12.5, { bold: true, family: 'Arimo' });
    const titleLines = wrapParagraphLines(
      meta?.plannamn || 'Detaljplan',
      hw - 2 * pad,
      12.5,
      measurer,
    );
    for (const line of titleLines.slice(0, 2)) {
      painter.drawText(line, hx + pad, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.text,
      });
      cy += 4.8;
    }

    painter.setFont(7.2, { bold: false, family: 'Arimo' });
    painter.drawText(`Illustrationsplan \u00b7 ${theme.label}`, hx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.muted,
    });
    cy += 4.2;

    // Non-binding stamp box
    const stampH = 7.0;
    painter.setFill(st.stamp_bg, 1.0);
    painter.setStroke(st.stamp_border, 0.25, 1.0);
    painter.beginPath();
    painter.rect(hx + pad, cy, hw - 2 * pad, stampH);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFill(st.accent, 1.0);
    painter.beginPath();
    painter.rect(hx + pad, cy, 1.3, stampH);
    painter.fill('nonzero');

    painter.setFont(7.2, { bold: true, family: 'Arimo' });
    painter.drawText(NON_BINDING_BANNER, hx + pad + 2.6, cy + stampH * 0.5, {
      align: 'left',
      baseline: 'middle',
      colorHex: st.stamp_text,
    });
    cy += stampH + 2.0;

    painter.setFont(6.6, { bold: false, family: 'Arimo' });
    const subLines = wrapParagraphLines(
      `${NON_BINDING_SUBTITLE} Endast plankartan med planbest\u00e4mmelser \u00e4r juridiskt bindande.`,
      hw - 2 * pad,
      6.6,
      measurer,
    );
    for (const line of subLines) {
      if (cy + 2.8 > hy + hh - 1.0) break;
      painter.drawText(line, hx + pad, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.muted,
      });
      cy += 2.9;
    }
    painter.restore();
  }

  // 3. Legend box
  {
    const [lx, ly, lw, lh] = legendBox;
    painter.save();
    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(lx, ly, lw, lh);
    painter.fill('nonzero');
    painter.stroke();

    const pad = 2.8;
    let cy = ly + pad;
    painter.setFont(8.2, { bold: true, family: 'Arimo' });
    painter.drawText('TECKENF\u00d6RKLARING', lx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });
    cy += 3.8;
    painter.setStroke(st.accent, 0.45, 1.0);
    painter.beginPath();
    painter.moveTo(lx + pad, cy);
    painter.lineTo(lx + lw - pad, cy);
    painter.stroke();
    cy += 2.2;

    const groups: ReadonlyArray<
      readonly [string, ReadonlyArray<readonly [string, string]>]
    > = [
      [
        'BEBYGGELSE',
        [
          ['building_pitched', 'Byggnad, tak med nock och skugga'],
          ['accessory', 'Komplementbyggnad'],
        ],
      ],
      [
        'GATA OCH H\u00c5RDGJORT',
        [
          ['street_curb', 'K\u00f6rbana, trottoar och kantsten'],
          ['plaza', 'Torg / h\u00e5rdgjord plats'],
          ['footpath', 'G\u00e5ng- och cykelv\u00e4g'],
        ],
      ],
      [
        'GR\u00d6NSKA OCH VATTEN',
        [
          ['courtyard', 'G\u00e5rd / gr\u00f6nyta'],
          ['park', 'Park / naturmark'],
          ['tree', 'Tr\u00e4d'],
          ['water', 'Vatten'],
        ],
      ],
      [
        'ORIENTERING',
        [
          ['entrance', 'Entr\u00e9'],
          ['plan_border', 'Planomr\u00e5desgr\u00e4ns (orienterande)'],
        ],
      ],
    ];

    for (const [gTitle, rows] of groups) {
      if (cy + 4.5 > ly + lh - pad) break;
      painter.setFont(6.2, { bold: true, family: 'Arimo' });
      painter.drawText(gTitle, lx + pad, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.muted,
      });
      cy += 3.0;

      for (const [kind, lbl] of rows) {
        if (cy + 3.6 > ly + lh - pad) break;
        const swW = 8.2;
        const swH = 3.2;
        painter.save();
        painter.setFill(st.paper, 1.0);
        painter.beginPath();
        painter.rect(lx + pad, cy - 0.1, swW + 0.4, swH + 0.2);
        painter.fill('nonzero');
        painter.restore();
        drawVectorIllustrationSwatch(painter, kind, st, lx + pad + 0.2, cy, swW, swH);

        painter.setFont(6.8, { bold: false, family: 'Arimo' });
        painter.drawText(lbl, lx + pad + swW + 2.4, cy + swH * 0.5, {
          align: 'left',
          baseline: 'middle',
          colorHex: st.text,
        });
        cy += 4.1;
      }
      cy += 1.2;
    }
    painter.restore();
  }

  // 4. Overview box ("LÄGESKARTA")
  {
    const [ox, oy, ow, oh] = overviewBox;
    painter.save();
    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(ox, oy, ow, oh);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFont(7.2, { bold: true, family: 'Arimo' });
    painter.drawText('L\u00c4GESKARTA', ox + 2.6, oy + 2.0, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });

    const mapArea: readonly [number, number, number, number] = [
      ox + 2.2,
      oy + 6.0,
      ow - 4.4,
      oh - 8.2,
    ];
    const mainMapSpanM = (Math.max(mapBox[2], mapBox[3]) * effectiveScale) / 1000.0;
    const ovExt = computeOverviewExtent(rawBounds, mainMapSpanM, mapArea[2], mapArea[3]);
    const ovScale = Math.max(
      ((ovExt[2] - ovExt[0]) * 1000.0) / Math.max(1, mapArea[2]),
      ((ovExt[3] - ovExt[1]) * 1000.0) / Math.max(1, mapArea[3]),
    );
    const ovVp: MapViewport = {
      boxMm: mapArea,
      centerE: 0.5 * (ovExt[0] + ovExt[2]),
      centerN: 0.5 * (ovExt[1] + ovExt[3]),
      scale: ovScale,
      originE: centerE,
      originN: centerN,
      fs: 0.6,
    };
    renderMapToPainter(
      painter,
      {
        planLayers: {
          ...planLayers,
          anvandningsomrade: [],
          egenskapsomrade: [],
          egenskapslinje: [],
          egenskapspunkt: [],
          administrativ_bestammelse: [],
        },
        grundkartaLayers,
        profileId: config.profileId,
        showGrid: false,
        showGridLabels: false,
        showPlanLabels: false,
        showGrundkartaLabels: true,
      },
      ovVp,
    );

    // Highlight main map frame on overview
    const rw = ((mapBox[2] * effectiveScale) / 1000.0) * (1000.0 / ovScale);
    const rh = ((mapBox[3] * effectiveScale) / 1000.0) * (1000.0 / ovScale);
    const rcx = mapArea[0] + mapArea[2] * 0.5;
    const rcy = mapArea[1] + mapArea[3] * 0.5;
    painter.setStroke(st.accent, 0.55, 0.9);
    painter.beginPath();
    painter.rect(rcx - rw * 0.5, rcy - rh * 0.5, rw, rh);
    painter.stroke();

    painter.setStroke('#B8B4AA', 0.25, 1.0);
    painter.beginPath();
    painter.rect(mapArea[0], mapArea[1], mapArea[2], mapArea[3]);
    painter.stroke();
    painter.restore();
  }

  // 5. Titleblock
  {
    const [tx, ty, tw, th] = titleBox;
    painter.save();
    painter.setStroke('#1E2429', 0.35, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(tx, ty, tw, th);
    painter.fill('nonzero');
    painter.stroke();

    const pad = 2.8;
    let cy = ty + pad;
    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText(`${kommun} \u2014 ${dept}`, tx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });
    cy += 3.6;

    painter.setFont(9.5, { bold: true, family: 'Arimo' });
    painter.drawText(meta?.plannamn || 'Detaljplan', tx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });
    cy += 5.0;

    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.beginPath();
    painter.moveTo(tx + pad, cy);
    painter.lineTo(tx + tw - pad, cy);
    painter.stroke();
    cy += 2.2;

    const dnr = meta?.diarienummer || '—';
    const akt = meta?.aktbeteckning || '—';
    const skede = displayOptions.forfarande || meta?.skede || 'Samr\u00e5d';
    const crsPlan = meta?.crs_plan || project.crs || 'EPSG:3011';
    const crsHojd = meta?.crs_hojd || 'RH 2000';
    const gkDatum = meta?.grundkarta_datum || '—';

    const rows: ReadonlyArray<readonly [string, string]> = [
      ['Tillh\u00f6r detaljplan', `${dnr} / Akt: ${akt}`],
      ['Skede / Skala', `${skede} \u00b7 Skala 1:${effectiveScale} (${config.pageFormat})`],
      ['Koordinatsystem', `Plan: ${crsPlan} \u00b7 H\u00f6jd: ${crsHojd}`],
      ['Grundkarta', gkDatum],
    ];
    for (const [k, v] of rows) {
      if (cy + 3.2 > ty + th - 4.0) break;
      painter.setFont(6.2, { bold: true, family: 'Arimo' });
      painter.drawText(k, tx + pad, cy, { align: 'left', baseline: 'top', colorHex: st.text });
      painter.setFont(6.2, { bold: false, family: 'Arimo' });
      painter.drawText(v, tx + pad + 26.0, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.text,
      });
      cy += 3.4;
    }

    painter.setFont(5.6, { bold: false, family: 'Arimo' });
    painter.drawText('K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen', tx + pad, ty + th - 2.4, {
      align: 'left',
      baseline: 'bottom',
      colorHex: st.muted,
    });
    painter.restore();
  }
}

export function renderIllustrationsplanSheetToCanvas(
  canvas: HTMLCanvasElement,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  pxPerMm = 3.0,
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
  interactiveOverlay?: StudioInteractiveOverlay,
): void {
  const [pageW, pageH] = pageDimensionsMm(config);
  canvas.width = Math.max(100, Math.round(pageW * pxPerMm));
  canvas.height = Math.max(100, Math.round(pageH * pxPerMm));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const backend = new CanvasBackend(ctx, pxPerMm);
  renderIllustrationsplanSheetToPainter(
    backend,
    project,
    grundkartaLayers,
    config,
    styleId,
    displayOptions,
    studioDoc,
    interactiveOverlay,
  );
}

export function renderIllustrationsplanPngDataUrl(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  pxPerMm = 3.0,
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
): { dataUrl: string; pngBytes: Uint8Array; widthPx: number; heightPx: number } {
  const canvas = document.createElement('canvas');
  renderIllustrationsplanSheetToCanvas(
    canvas,
    project,
    grundkartaLayers,
    config,
    styleId,
    pxPerMm,
    displayOptions,
    studioDoc,
  );
  const dataUrl = canvas.toDataURL('image/png');
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const pngBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) pngBytes[i] = bin.charCodeAt(i);
  return {
    dataUrl,
    pngBytes,
    widthPx: canvas.width,
    heightPx: canvas.height,
  };
}

export async function exportIllustrationsplanPdfBytes(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
): Promise<Uint8Array> {
  const effectiveStyleId = styleId || studioDoc?.studioStyleId || 'arkitekt';
  const theme = resolveStudioTheme(effectiveStyleId);
  const [pageW, pageH] = pageDimensionsMm(config);
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  const titleLabel =
    studioDoc?.caption.title.trim() ||
    `${project.metadata?.plannamn || 'Detaljplan'} \u2014 Illustrationsplan (${theme.label})`;
  doc.setTitle(titleLabel);
  doc.setProducer('Planverktyget (pdf-lib)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    `Illustrationsplan (${theme.label}), ${config.pageFormat} ${config.orientation}. ${NON_BINDING_BANNER}. K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);

  renderIllustrationsplanSheetToPainter(
    backend,
    project,
    grundkartaLayers,
    config,
    effectiveStyleId,
    displayOptions,
    studioDoc,
  );
  backend.flush();
  return doc.save();
}

export function exportIllustrationsplanSvgString(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
): string {
  const effectiveStyleId = styleId || studioDoc?.studioStyleId || 'arkitekt';
  const [pageW, pageH] = pageDimensionsMm(config);
  const backend = new SvgBackend(pageW, pageH, 'ill_clip');
  renderIllustrationsplanSheetToPainter(
    backend,
    project,
    grundkartaLayers,
    config,
    effectiveStyleId,
    displayOptions,
    studioDoc,
  );
  return backend.toSvgString();
}

export { PT_TO_MM };
