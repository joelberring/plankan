import {
  NON_BINDING_BANNER,
  sbkScalebarLengthM,
  wrapParagraphLines,
  type IllustrationStudioDocument,
  type PlanProject,
  type SheetLayoutConfig,
  type StudioResolvedTheme,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import { PT_TO_MM } from '../../render/pdfBackend';
import { createFontkitTextMeasurer } from '../textLayout';
import {
  drawMinimalEditorialNorthArrow,
  drawScalebar,
  drawVectorIllustrationSwatch,
} from './swatches';

export function drawFramelessEditorialCaptionStrip(
  painter: MapPainter,
  _pageW: number,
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
