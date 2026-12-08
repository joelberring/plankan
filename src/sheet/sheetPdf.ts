import { PDFDocument } from 'pdf-lib';
import {
  computeDefaultSectionLine,
  computeSbkGeometry,
  SBK_LEAD_TEXT,
  SBK_PT,
  wrapParagraphLines,
  type BoxRect,
  type PlanProject,
  type SbkProvisionRow,
  type SectionLineDef,
  type SheetModel,
} from '../engine';
import { CanvasBackend } from '../render/canvasBackend';
import type { MapPainter } from '../render/mapPainter';
import {
  renderMapToPainter,
  worldToPaperMm,
  type GrundkartaLayerRenderItem,
  type LabelPositionOverrides,
  type MapViewport,
} from '../render/mapView';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../render/pdfBackend';
import { createFontkitTextMeasurer } from './textLayout';

const PT_TO_MM = 25.4 / 72.0;

export interface SheetRenderExtras {
  readonly sectionLines?: readonly SectionLineDef[];
  readonly showSectionLines?: boolean;
  readonly show3dInset?: boolean;
  readonly inset3dPngBytes?: Uint8Array;
  readonly inset3dImage?: HTMLImageElement | HTMLCanvasElement;
}

export interface SheetRenderOptions extends SheetRenderExtras {
  readonly showGrid?: boolean;
  readonly showGridLabels?: boolean;
  readonly showPlanLabels?: boolean;
  readonly showGrundkartaLabels?: boolean;
  readonly labelPositions?: LabelPositionOverrides;
}

function drawVectorArrowAndNorr(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  fs: number,
): void {
  const [nx, ny, nw, nh] = box;
  const s = Math.min(nw / 120.0, nh / 400.0);
  const ox = nx + (nw - 120.0 * s) * 0.5;
  const oy = ny + (nh - 400.0 * s) * 0.5;

  painter.save();
  painter.setStroke('#000000', Math.max(0.2, 3.2 * s), 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');
  painter.setLineJoin('miter');

  // Vertical shaft: (96, 6) -> (96, 396)
  painter.beginPath();
  painter.moveTo(ox + 96.0 * s, oy + 6.0 * s);
  painter.lineTo(ox + 96.0 * s, oy + 396.0 * s);
  painter.stroke();

  // Arrow head: (80, 44) -> (96, 6) -> (112, 44)
  painter.beginPath();
  painter.moveTo(ox + 80.0 * s, oy + 44.0 * s);
  painter.lineTo(ox + 96.0 * s, oy + 6.0 * s);
  painter.lineTo(ox + 112.0 * s, oy + 44.0 * s);
  painter.stroke();

  const textPt = Math.max(5.5, (30.0 * s) / PT_TO_MM) * (fs > 0 ? 1.0 : 1.0);
  painter.setFont(textPt, { bold: false, family: 'Arimo' });
  painter.drawText('NORR', ox + 2.0 * s, oy + 132.0 * s, {
    align: 'left',
    baseline: 'alphabetic',
    colorHex: '#000000',
  });
  painter.restore();
}

function drawSbkScalebar(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  lengthM: number,
  effectiveScale: number,
  pageFormatLabel: string,
  fs: number,
): void {
  const [sx, sy] = box;
  const barMm = (lengthM * 1000.0) / Math.max(1, effectiveScale);
  const labPt = 11.0 * fs;
  const labH = labPt * PT_TO_MM * 1.25;
  const baseY = sy + labH + 2.2;
  const x0 = sx + 1.0;

  painter.save();
  painter.setStroke('#000000', 0.2, 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');

  // Baseline + 6 major ticks
  painter.beginPath();
  painter.moveTo(x0, baseY);
  painter.lineTo(x0 + barMm, baseY);
  for (let i = 0; i <= 5; i++) {
    const xi = x0 + (barMm * i) / 5.0;
    painter.moveTo(xi, baseY);
    painter.lineTo(xi, baseY - 1.6);
  }
  painter.stroke();

  // 9 fine ticks in first fifth
  painter.setStroke('#000000', 0.14, 1.0);
  painter.beginPath();
  for (let i = 1; i <= 9; i++) {
    const xi = x0 + (barMm * i) / 50.0;
    painter.moveTo(xi, baseY);
    painter.lineTo(xi, baseY - 0.9);
  }
  painter.stroke();

  const lenTxt = `${Number.isInteger(lengthM) ? Math.trunc(lengthM) : lengthM}m`;
  painter.setFont(labPt, { bold: false, family: 'Arimo' });
  painter.drawText('0', x0 - 1.0, sy, {
    align: 'left',
    baseline: 'top',
    colorHex: '#000000',
  });
  painter.drawText(lenTxt, x0 + barMm + 4.0, sy, {
    align: 'right',
    baseline: 'top',
    colorHex: '#000000',
  });
  painter.drawText(
    `Skala 1:${Math.round(effectiveScale)}, utskriftsformat ${pageFormatLabel}`,
    x0 - 0.5,
    baseY + 0.8,
    {
      align: 'left',
      baseline: 'top',
      colorHex: '#000000',
    },
  );
  painter.restore();
}

function drawProvisionSwatch(
  painter: MapPainter,
  row: SbkProvisionRow,
  x: number,
  y: number,
  swW: number,
  swH: number,
  fs: number,
): void {
  const cy = y + swH * 0.5;
  const x0 = x + 0.2 * fs;
  const x1 = x + swW - 0.2 * fs;

  painter.save();
  if (row.kind === 'boundary') {
    const kind = row.symbolKind ?? '';
    painter.setLineCap('butt');
    painter.setLineJoin('miter');
    if (kind === 'plangrans') {
      painter.setStroke('#000000', 0.7 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'anvandningsgrans') {
      painter.setStroke('#000000', 0.35 * fs, 1.0);
      painter.setDash([4.5 * fs, 1.2 * fs, 0.35 * fs, 1.2 * fs]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'egenskapsgrans') {
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash([3.2 * fs, 1.6 * fs]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'sekundar_egenskapsgrans') {
      const cx = x + swW * 0.5;
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(cx - 3.0 * fs, cy);
      painter.moveTo(cx + 3.0 * fs, cy);
      painter.lineTo(x1, cy);
      painter.moveTo(cx - 1.2 * fs, cy);
      painter.lineTo(cx + 1.2 * fs, cy);
      painter.moveTo(cx, cy - 1.4 * fs);
      painter.lineTo(cx, cy + 1.4 * fs);
      painter.stroke();
    } else if (kind === 'administrativ_grans') {
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash([4.5 * fs, 1.0 * fs, 0.3 * fs, 1.0 * fs, 0.3 * fs, 1.0 * fs]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'snittlinje') {
      painter.setStroke('#B91C1C', 0.42 * fs, 1.0);
      painter.setDash([3.6 * fs, 1.08 * fs, 0.72 * fs, 1.08 * fs]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy - 1.3 * fs);
      painter.lineTo(x0, cy);
      painter.moveTo(x1, cy - 1.3 * fs);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else {
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    }
    painter.restore();
    return;
  }

  if (row.kind === 'use') {
    const pad = 0.15 * fs;
    painter.setFill(row.fillHex ?? '#FFFFFF', 1.0);
    painter.setStroke('#000000', 0.26 * fs, 1.0);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(x + pad, y + pad, swW - 2 * pad, swH - 2 * pad);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFont((SBK_PT.swatch ?? 10.0) * fs, { bold: false, family: 'Arimo' });
    painter.drawText(row.code ?? '', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#000000',
    });
    painter.restore();
    return;
  }

  if (row.kind === 'pattern') {
    const sym = row.symbolKind ?? '';
    const pad = 0.15 * fs;
    if (
      sym === 'prickmark' ||
      sym === 'korsmark' ||
      sym === 'ringmark' ||
      sym === 'undermark' ||
      sym === 'under_mark' ||
      sym === 'byggnadsverk_under_mark'
    ) {
      painter.setFill('#FFFFFF', 1.0);
      painter.setStroke('#000000', 0.22 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.rect(x + pad, y + pad, swW - 2 * pad, swH - 2 * pad);
      painter.fill('nonzero');
      painter.stroke();

      painter.beginPath();
      painter.rect(x + pad, y + pad, swW - 2 * pad, swH - 2 * pad);
      painter.clip('nonzero');

      if (sym === 'prickmark') {
        const r = 0.21 * fs;
        painter.setFill('#000000', 1.0);
        painter.beginPath();
        for (const rowFrac of [0.33, 0.7]) {
          const py = y + swH * rowFrac;
          const xOff = rowFrac > 0.5 ? 0.95 * fs : 0;
          for (let i = 0; i < 15; i++) {
            const px = x + (1.0 + i * 1.9) * fs + xOff;
            if (px >= x + swW - 0.8 * fs) break;
            painter.moveTo(px + r, py);
            painter.arc(px, py, r, 0, Math.PI * 2);
          }
        }
        painter.fill('nonzero');
      } else if (sym === 'korsmark') {
        const halfArm = 0.6 * fs;
        painter.setStroke('#000000', 0.22 * fs, 1.0);
        painter.beginPath();
        for (let i = 0; i < 10; i++) {
          const px = x + (1.8 + i * 2.8) * fs;
          if (px >= x + swW - 1.2 * fs) break;
          painter.moveTo(px - halfArm, cy);
          painter.lineTo(px + halfArm, cy);
          painter.moveTo(px, cy - halfArm);
          painter.lineTo(px, cy + halfArm);
        }
        painter.stroke();
      } else if (sym === 'ringmark') {
        const r = 0.55 * fs;
        painter.setStroke('#000000', 0.22 * fs, 1.0);
        painter.beginPath();
        for (let i = 0; i < 10; i++) {
          const px = x + (1.8 + i * 2.8) * fs;
          if (px >= x + swW - 1.2 * fs) break;
          painter.moveTo(px + r, cy);
          painter.arc(px, cy, r, 0, Math.PI * 2);
        }
        painter.stroke();
      } else {
        painter.setStroke('#000000', 0.2 * fs, 1.0);
        painter.setDash([0.7 * fs, 0.4 * fs]);
        painter.beginPath();
        for (let dx = 0.4 * fs; dx < swW; dx += 2.2 * fs) {
          painter.moveTo(x + dx, y + swH - 0.2 * fs);
          painter.lineTo(x + dx + swH - 0.4 * fs, y + 0.2 * fs);
        }
        painter.stroke();
      }
    } else if (sym === 'utfartsforbud' || sym === 'stangsel') {
      const lx0 = x + swW * 0.15;
      const lx1 = x + swW * 0.85;
      painter.setStroke('#000000', 0.26 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(lx0, cy);
      painter.lineTo(lx1, cy);
      painter.moveTo(lx0, cy - 0.9 * fs);
      painter.lineTo(lx0, cy + 0.9 * fs);
      painter.moveTo(lx1, cy - 0.9 * fs);
      painter.lineTo(lx1, cy + 0.9 * fs);
      painter.stroke();

      const r = 0.7 * fs;
      painter.setFill(sym === 'utfartsforbud' ? '#FFFFFF' : '#000000', 1.0);
      painter.setStroke('#000000', 0.24 * fs, 1.0);
      painter.beginPath();
      for (const frac of [0.3, 0.5, 0.7]) {
        const cx = x + swW * frac;
        painter.moveTo(cx + r, cy);
        painter.arc(cx, cy, r, 0, Math.PI * 2);
      }
      painter.fill('nonzero');
      painter.stroke();
    }
  }
  painter.restore();
}

function drawGrundkartaSwatch(
  painter: MapPainter,
  kind: string,
  x: number,
  y: number,
  swW: number,
  swH: number,
  fs: number,
): void {
  const g = '#8C8C8C';
  const cy = y + swH * 0.5;
  const x0 = x + 0.4 * fs;
  const x1 = x + swW - 0.4 * fs;
  const strokeW = 0.16 * fs;

  painter.save();
  painter.setStroke(g, strokeW, 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');

  if (kind === 'stadsdel') {
    painter.setDash([3.0 * fs, 0.8 * fs, 0.4 * fs, 0.8 * fs, 0.4 * fs, 0.8 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'kvarter') {
    painter.setDash([4.0 * fs, 1.0 * fs, 0.6 * fs, 1.0 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'fastighet') {
    painter.setDash([2.6 * fs, 1.2 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'fastbet') {
    painter.setFont(6.8 * fs, { bold: false, family: 'Arimo' });
    painter.drawText('2,  1:2', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: g,
      letterSpacingPt: 0.85 * fs,
    });
  } else if (kind === 'ga') {
    painter.setFont(5.7 * fs, { bold: false, family: 'Arimo' });
    painter.drawText('ga:1  alt  (ga:1)', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: g,
    });
  } else if (kind === 'servitut' || kind === 'ledning') {
    painter.setDash([1.0 * fs, 0.6 * fs]);
    painter.beginPath();
    painter.rect(x + 1.0 * fs, y + 0.6 * fs, swW - 2.0 * fs, swH - 1.2 * fs);
    painter.stroke();
    painter.setFont(4.6 * fs, { bold: false, family: 'Arimo' });
    painter.drawText(kind === 'servitut' ? 'Sv' : 'Lr', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: g,
    });
  } else if (kind === 'byggnad') {
    painter.setStroke(g, 0.2 * fs, 1.0);
    painter.beginPath();
    painter.rect(x + swW * 0.5 - 4.0 * fs, y + 0.6 * fs, 8.0 * fs, swH - 1.2 * fs);
    painter.stroke();
  } else if (kind === 'vag') {
    painter.setDash([1.4 * fs, 0.8 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'staket') {
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    for (const dx of [4.0 * fs, 12.0 * fs]) {
      painter.moveTo(x + dx, cy + 0.7 * fs);
      painter.lineTo(x + dx + 0.8 * fs, cy - 0.7 * fs);
      painter.moveTo(x + dx + 0.6 * fs, cy + 0.7 * fs);
      painter.lineTo(x + dx + 1.4 * fs, cy - 0.7 * fs);
    }
    painter.stroke();
  } else if (kind === 'mur') {
    painter.beginPath();
    painter.rect(x0, cy - 0.4 * fs, swW * 0.45 - 0.4 * fs, 0.8 * fs);
    painter.moveTo(x + swW * 0.55, cy + 0.4 * fs);
    painter.lineTo(x1, cy + 0.4 * fs);
    painter.stroke();
  } else if (kind === 'trad') {
    const r = 0.9 * fs;
    painter.beginPath();
    for (const dx of [4.0 * fs, 12.0 * fs, 20.0 * fs]) {
      painter.moveTo(x + dx + r, cy);
      painter.arc(x + dx, cy, r, 0, Math.PI * 2);
    }
    painter.stroke();
    painter.setFill(g, 1.0);
    painter.beginPath();
    for (const dx of [4.0 * fs, 12.0 * fs, 20.0 * fs]) {
      painter.moveTo(x + dx + 0.16 * fs, cy);
      painter.arc(x + dx, cy, 0.16 * fs, 0, Math.PI * 2);
    }
    painter.fill('nonzero');
  } else if (kind === 'kurva') {
    painter.setStroke('#00B85C', 0.18 * fs, 1.0);
    painter.beginPath();
    painter.moveTo(x0, cy + 0.9 * fs);
    painter.lineTo(x + swW * 0.28, cy + 0.7 * fs);
    painter.lineTo(x + swW * 0.5, cy - 0.6 * fs);
    painter.lineTo(x + swW * 0.76, cy + 0.4 * fs);
    painter.lineTo(x1, cy - 0.5 * fs);
    painter.stroke();
    painter.setFont(4.6 * fs, { bold: false, family: 'Arimo' });
    painter.drawText('5', x + swW * 0.5, cy - 0.9 * fs, {
      align: 'left',
      baseline: 'bottom',
      colorHex: '#00B85C',
    });
  } else if (kind === 'trafo') {
    const cx = x + swW * 0.5;
    painter.beginPath();
    painter.rect(cx - 1.2 * fs, cy - 1.2 * fs, 2.4 * fs, 2.4 * fs);
    painter.moveTo(cx - 0.8 * fs, cy + 0.8 * fs);
    painter.lineTo(cx + 0.8 * fs, cy - 0.8 * fs);
    painter.stroke();
  }

  painter.restore();
}

function drawProvisionsAndUpplysningar(
  painter: MapPainter,
  model: SheetModel,
  measurer: ReturnType<typeof createFontkitTextMeasurer>,
): void {
  const [px, py] = model.boxes['provisions'];
  const fs = model.fs;
  const colW = Math.round(140.0 * fs * 10) / 10;
  const colGap = 8.0 * fs;

  const bodyPt = (SBK_PT.body ?? 11.5) * fs;
  const h1Pt = (SBK_PT.h1 ?? 18.0) * fs;
  const h2Pt = (SBK_PT.h2 ?? 15.0) * fs;
  const h3Pt = (SBK_PT.h3 ?? 11.5) * fs;
  const h4Pt = (SBK_PT.h4 ?? 12.5) * fs;
  const codePt = (SBK_PT.code ?? 11.5) * fs;
  const bodyLineMm = bodyPt * PT_TO_MM * 1.2;
  const swW = 30.0 * fs;
  const swH = 5.5 * fs;
  const textColOffset = 36.0 * fs;
  const textMaxW = Math.max(30.0 * fs, colW - textColOffset);

  for (let ci = 0; ci < model.provisionsColumns.length; ci++) {
    const colX = px + ci * (colW + colGap);
    let y = py;
    let isTopElement = true;

    if (ci === 0) {
      painter.setFont(h1Pt, { bold: true, family: 'Arimo' });
      painter.drawText('PLANBESTÄMMELSER', colX, y, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      y += h1Pt * PT_TO_MM * 1.15 + 1.5 * fs;

      painter.setFont(bodyPt, { bold: false, family: 'Arimo' });
      const leadWrapped =
        model.provisionsLeadLines.length > 0
          ? model.provisionsLeadLines
          : wrapParagraphLines(SBK_LEAD_TEXT, colW, bodyPt, measurer);
      for (const line of leadWrapped) {
        painter.drawText(line, colX, y, {
          align: 'left',
          baseline: 'top',
          colorHex: '#000000',
        });
        y += bodyLineMm;
      }
      y += 3.0 * fs;
      isTopElement = false;
    }

    const colBlocks = model.provisionsColumns[ci];
    for (const blk of colBlocks) {
      if (blk.sectionHead) {
        if (!isTopElement) y += 4.0 * fs;
        painter.setFont(h2Pt, { bold: true, family: 'Arimo' });
        painter.drawText(blk.sectionHead, colX, y, {
          align: 'left',
          baseline: 'top',
          colorHex: '#000000',
        });
        y += h2Pt * PT_TO_MM * 1.1 + 1.2 * fs;
        isTopElement = false;
      }

      for (const sg of blk.subgroups) {
        if (sg.category) {
          if (blk.sectionNum === 6 && sg.category === 'Genomförandetid') {
            y += 3.2 * fs;
            painter.setFont(h4Pt, { bold: true, family: 'Arimo' });
            painter.drawText(sg.category, colX, y, {
              align: 'left',
              baseline: 'top',
              colorHex: '#000000',
            });
            y += h4Pt * PT_TO_MM * 1.15 + 0.8 * fs;
          } else {
            if (!isTopElement) y += 2.6 * fs;
            painter.setFont(h3Pt, { bold: false, italic: true, family: 'Arimo' });
            painter.drawText(sg.category, colX, y, {
              align: 'left',
              baseline: 'top',
              colorHex: '#000000',
            });
            y += h3Pt * PT_TO_MM * 1.15 + 0.8 * fs;
          }
          isTopElement = false;
        } else if (
          blk.sectionNum === 6 &&
          blk.h4Heading === 'Huvudmannaskap' &&
          sg.rows.some((r) => r.text.includes('enskilt'))
        ) {
          y += 3.2 * fs;
          painter.setFont(h4Pt, { bold: true, family: 'Arimo' });
          painter.drawText('Huvudmannaskap', colX, y, {
            align: 'left',
            baseline: 'top',
            colorHex: '#000000',
          });
          y += h4Pt * PT_TO_MM * 1.15 + 0.8 * fs;
          isTopElement = false;
        }

        for (const row of sg.rows) {
          if (row.kind === 'free') {
            y += 0.8 * fs;
            painter.setFont(bodyPt, { bold: false, family: 'Arimo' });
            const lines = wrapParagraphLines(row.text, colW, bodyPt, measurer);
            for (const line of lines) {
              painter.drawText(line, colX, y, {
                align: 'left',
                baseline: 'top',
                colorHex: '#000000',
              });
              y += bodyLineMm;
            }
            y += 0.8 * fs;
          } else {
            const rowTop = y + 0.9 * fs;
            if (
              row.kind === 'boundary' ||
              row.kind === 'use' ||
              row.kind === 'pattern'
            ) {
              drawProvisionSwatch(painter, row, colX + 1.5 * fs, rowTop, swW, swH, fs);
            } else if (row.code) {
              painter.setFont(codePt, { bold: false, family: 'Arimo' });
              painter.drawText(row.code, colX + 16.5 * fs, rowTop, {
                align: 'center',
                baseline: 'top',
                colorHex: '#000000',
              });
            }

            const display =
              row.kind === 'pattern' && row.code
                ? `${row.code}  ${row.text}`
                : row.text;
            const lines = wrapParagraphLines(display, textMaxW, bodyPt, measurer);
            painter.setFont(bodyPt, { bold: false, family: 'Arimo' });
            for (let li = 0; li < lines.length; li++) {
              painter.drawText(lines[li], colX + textColOffset, rowTop + li * bodyLineMm, {
                align: 'left',
                baseline: 'top',
                colorHex: '#000000',
              });
            }
            const minSwatchH =
              row.kind === 'boundary' || row.kind === 'use' || row.kind === 'pattern'
                ? swH
                : bodyLineMm;
            y += Math.max(minSwatchH, lines.length * bodyLineMm) + 1.8 * fs;
          }
          isTopElement = false;
        }
      }
    }

    // UPPLYSNINGAR at the bottom of the last column
    if (ci === model.provisionsColumns.length - 1) {
      y += 4.0 * fs;
      const up = model.upplysningar;
      const upHeadPt = (SBK_PT.up_head ?? 15.0) * fs;
      const upBodyPt = (SBK_PT.up_body ?? 10.0) * fs;
      const upLineMm = upBodyPt * PT_TO_MM * 1.2;

      painter.setFont(upHeadPt, { bold: true, family: 'Arimo' });
      painter.drawText(up.heading, colX, y, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      y += upHeadPt * PT_TO_MM * 1.15 + 2.0 * fs;

      const paras: string[] = [];
      if (up.consistsOf.length > 0) {
        paras.push(['Planen består av:', ...up.consistsOf].join('\n'));
      }
      if (up.attached.length > 0) {
        paras.push(['Till planen hör:', ...up.attached].join('\n'));
      }
      if (up.pblLine.trim()) {
        paras.push(up.pblLine);
      }
      if (up.extraParagraph) paras.push(up.extraParagraph);

      painter.setFont(upBodyPt, { bold: false, family: 'Arimo' });
      for (const p of paras) {
        const wrapped = wrapParagraphLines(p, colW, upBodyPt, measurer);
        for (const line of wrapped) {
          painter.drawText(line, colX, y, {
            align: 'left',
            baseline: 'top',
            colorHex: '#000000',
          });
          y += upLineMm;
        }
        y += 1.6 * fs;
      }
    }
  }
}

function drawGrundkartaLegend(
  painter: MapPainter,
  model: SheetModel,
  measurer: ReturnType<typeof createFontkitTextMeasurer>,
): void {
  const [lx, ly, lw] = model.boxes['legend'];
  const fs = model.fs;
  const leg = model.grundkartaLegend;

  const headPt = (SBK_PT.gk_head ?? 20.0) * fs;
  const rowPt = (SBK_PT.gk_row ?? 9.5) * fs;
  const smPt = rowPt * 0.72;
  const infoPt = (SBK_PT.gk_info ?? 10.5) * fs;
  const rowLineMm = rowPt * PT_TO_MM * 1.05;
  const smLineMm = smPt * PT_TO_MM * 1.08;
  const infoLineMm = infoPt * PT_TO_MM * 1.2;

  const swW = 24.0 * fs;
  const swH = 3.6 * fs;
  const rightColOffset = Math.min(108.0 * fs, Math.max(70.0 * fs, lw * 0.53));
  const leftTextMaxW = Math.max(30.0 * fs, rightColOffset - swW - 3.0 * fs - 6.0 * fs);
  const rightColX = lx + rightColOffset;
  const rightColW = Math.max(40.0 * fs, lw - rightColOffset);
  const rightTextMaxW = Math.max(25.0 * fs, rightColW - swW - 3.0 * fs);

  painter.setFont(headPt, { bold: false, family: 'Arimo' });
  painter.drawText(leg.heading, lx, ly, {
    align: 'left',
    baseline: 'top',
    colorHex: '#000000',
  });

  // Left column rows
  let yLeft = ly + headPt * PT_TO_MM + 1.5 * fs;
  for (const [kind, rawLabel] of leg.leftRows) {
    const hasSubSpan = rawLabel.includes('<span class="sm">');
    const mainRaw = rawLabel.split('<br/>')[0].replace(/<[^>]+>/g, '').trim();
    const subMatch = /<span class="sm">([^<]+)<\/span>/.exec(rawLabel);
    const subRaw = subMatch ? subMatch[1].trim() : '';

    const mainLines = wrapParagraphLines(mainRaw, leftTextMaxW, rowPt, measurer);
    const subLines = subRaw ? wrapParagraphLines(subRaw, leftTextMaxW, smPt, measurer) : [];
    const textH = mainLines.length * rowLineMm + subLines.length * smLineMm;
    const rowH = Math.max(swH, textH);

    drawGrundkartaSwatch(painter, kind, lx, yLeft + (rowH - swH) * 0.5, swW, swH, fs);

    let ty = yLeft + (rowH - textH) * 0.5;
    painter.setFont(rowPt, { bold: false, family: 'Arimo' });
    for (const line of mainLines) {
      painter.drawText(line, lx + swW + 3.0 * fs, ty, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      ty += rowLineMm;
    }
    if (hasSubSpan && subLines.length > 0) {
      painter.setFont(smPt, { bold: false, family: 'Arimo' });
      for (const line of subLines) {
        painter.drawText(line, lx + swW + 3.0 * fs, ty, {
          align: 'left',
          baseline: 'top',
          colorHex: '#000000',
        });
        ty += smLineMm;
      }
    }
    yLeft += rowH + 0.6 * fs;
  }

  // Right column rows + metadata info
  let yRight = ly + 6.0 * fs;
  for (const [kind, rawLabel] of leg.rightRows) {
    const clean = rawLabel.replace(/<[^>]+>/g, '').trim();
    const lines = wrapParagraphLines(clean, rightTextMaxW, rowPt, measurer);
    const textH = lines.length * rowLineMm;
    const rowH = Math.max(swH, textH);

    drawGrundkartaSwatch(painter, kind, rightColX, yRight + (rowH - swH) * 0.5, swW, swH, fs);

    let ty = yRight + (rowH - textH) * 0.5;
    painter.setFont(rowPt, { bold: false, family: 'Arimo' });
    for (const line of lines) {
      painter.drawText(line, rightColX + swW + 3.0 * fs, ty, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      ty += rowLineMm;
    }
    yRight += rowH + 0.6 * fs;
  }

  yRight += 3.0 * fs;
  painter.setFont(infoPt, { bold: false, family: 'Arimo' });
  for (const line of leg.infoLines) {
    const wrapped = wrapParagraphLines(line, rightColW, infoPt, measurer);
    for (const wl of wrapped) {
      painter.drawText(wl, rightColX, yRight, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      yRight += infoLineMm;
    }
  }

  if (leg.kartingenjor) {
    yRight += 2.0 * fs;
    for (const line of [leg.kartingenjor, 'kartingenjör']) {
      painter.drawText(line, rightColX, yRight, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      yRight += infoLineMm;
    }
  }
}

function drawTitleblock(
  painter: MapPainter,
  model: SheetModel,
  measurer: ReturnType<typeof createFontkitTextMeasurer>,
): void {
  const [tx, ty, tw] = model.boxes['titleblock'];
  const fs = model.fs;
  const tb = model.titleblock;

  const hPt = (SBK_PT.tb_handling ?? 16.0) * fs;
  const leadPt = (SBK_PT.tb_lead ?? 15.0) * fs;
  const namePt = (SBK_PT.tb_name ?? 35.0) * fs;
  const wherePt = (SBK_PT.tb_where ?? 15.0) * fs;
  const smallPt = (SBK_PT.tb_small ?? 10.0) * fs;
  const dnrPt = (SBK_PT.tb_dnr ?? 36.0) * fs;

  const smallLineMm = smallPt * PT_TO_MM * 1.18;
  let y = ty;

  painter.setFont(hPt, { bold: false, family: 'Arimo' });
  painter.drawText(tb.handling, tx, y, {
    align: 'left',
    baseline: 'top',
    colorHex: '#000000',
  });
  y += hPt * PT_TO_MM * 1.15 + 0.6 * fs;

  painter.setFont(leadPt, { bold: false, family: 'Arimo' });
  painter.drawText(tb.lead, tx, y, {
    align: 'left',
    baseline: 'top',
    colorHex: '#000000',
  });
  y += leadPt * PT_TO_MM * 1.15 + 0.8 * fs;

  painter.setFont(namePt, { bold: false, family: 'Arimo' });
  const nameLines = wrapParagraphLines(tb.name, tw, namePt, measurer);
  for (const nl of nameLines) {
    painter.drawText(nl, tx, y, {
      align: 'left',
      baseline: 'top',
      colorHex: '#000000',
    });
    y += namePt * PT_TO_MM * 1.05;
  }
  y += 0.8 * fs;

  painter.setFont(wherePt, { bold: false, family: 'Arimo' });
  const whereLines = wrapParagraphLines(tb.where, tw, wherePt, measurer);
  for (const wl of whereLines) {
    painter.drawText(wl, tx, y, {
      align: 'left',
      baseline: 'top',
      colorHex: '#000000',
    });
    y += wherePt * PT_TO_MM * 1.15;
  }

  y += 3.2 * fs;
  painter.setFont(smallPt, { bold: false, family: 'Arimo' });
  for (const line of [tb.kontor, tb.datum]) {
    painter.drawText(line, tx, y, {
      align: 'left',
      baseline: 'top',
      colorHex: '#000000',
    });
    y += smallLineMm;
  }

  if (tb.planchef || tb.handlaggare) {
    y += 2.0 * fs;
    if (tb.planchef) {
      painter.drawText(tb.planchef, tx, y, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      painter.drawText('planchef', tx, y + smallLineMm, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
    }
    if (tb.handlaggare) {
      painter.drawText(tb.handlaggare, tx + tw * 0.5, y, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
      painter.drawText('stadsplanerare', tx + tw * 0.5, y + smallLineMm, {
        align: 'left',
        baseline: 'top',
        colorHex: '#000000',
      });
    }
    y += smallLineMm * 2.0;
  }

  y += 3.2 * fs;
  for (const bLine of tb.beslutLines) {
    painter.drawText(bLine, tx, y, {
      align: 'left',
      baseline: 'top',
      colorHex: '#000000',
    });
    y += smallLineMm;
  }

  y += 4.0 * fs;
  painter.setFont(dnrPt, { bold: false, family: 'Arimo' });
  painter.drawText(tb.dnr, tx, y, {
    align: 'left',
    baseline: 'top',
    colorHex: '#000000',
  });
}

function splitSectionEndpointLabels(line: SectionLineDef): readonly [string, string] {
  const cleaned = (line.label || "A–A'").trim();
  const parts = cleaned.split(/[–—-]/).map((s) => s.trim()).filter(Boolean);
  const a = parts[0] ?? 'A';
  let b = parts[1] ?? `${a}'`;
  if (a === b) b = `${a}'`;
  return line.flip ? [b, a] : [a, b];
}

function drawSectionLinesOverlay(
  painter: MapPainter,
  model: SheetModel,
  project: PlanProject,
  mapVp: MapViewport,
  linesInput: readonly SectionLineDef[] | undefined,
): void {
  const rawLines =
    linesInput && linesInput.length > 0
      ? linesInput
      : model.config.section_lines && model.config.section_lines.length > 0
        ? model.config.section_lines
        : [computeDefaultSectionLine(project)];
  const activeLines = rawLines.filter((l) => l.enabled !== false);
  if (activeLines.length === 0) return;

  const [mx, my, mw, mh] = model.boxes['map'];
  const fs = model.fs;
  const red = '#B91C1C';

  painter.save();
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.clip('nonzero');

  for (const line of activeLines) {
    const pA = worldToPaperMm(line.a[0], line.a[1], mapVp);
    const pB = worldToPaperMm(line.b[0], line.b[1], mapVp);
    const dx = pB[0] - pA[0];
    const dy = pB[1] - pA[1];
    const len = Math.hypot(dx, dy);
    if (len < 1.0) continue;

    const ux = dx / len;
    const uy = dy / len;
    // Viewing direction perpendicular to line (flipped when line.flip is true)
    const dirSign = line.flip ? -1 : 1;
    const vx = -uy * dirSign;
    const vy = ux * dirSign;

    // Dash-dot 10:3:2:3 scaled cleanly in mm
    painter.setStroke(red, 0.45 * fs, 1.0);
    painter.setDash([5.0 * fs, 1.5 * fs, 1.0 * fs, 1.5 * fs]);
    painter.setLineCap('butt');
    painter.beginPath();
    painter.moveTo(pA[0], pA[1]);
    painter.lineTo(pB[0], pB[1]);
    painter.stroke();

    // Solid end-ticks & viewing arrows
    painter.setDash([]);
    painter.setStroke(red, 0.55 * fs, 1.0);
    painter.setFill(red, 1.0);
    const stemLen = 4.2 * fs;
    const headLen = 2.0 * fs;
    const headHalfW = 1.05 * fs;

    for (const pt of [pA, pB]) {
      const tipX = pt[0] + vx * stemLen;
      const tipY = pt[1] + vy * stemLen;
      painter.beginPath();
      painter.moveTo(pt[0], pt[1]);
      painter.lineTo(tipX, tipY);
      painter.stroke();

      const baseX = tipX - vx * headLen;
      const baseY = tipY - vy * headLen;
      painter.beginPath();
      painter.moveTo(tipX, tipY);
      painter.lineTo(baseX + ux * headHalfW, baseY + uy * headHalfW);
      painter.lineTo(baseX - ux * headHalfW, baseY - uy * headHalfW);
      painter.closePath();
      painter.fill('nonzero');
    }

    const [lblA, lblB] = splitSectionEndpointLabels(line);
    const textOffset = stemLen + 2.4 * fs;
    painter.setFont(9.5 * fs, { bold: true, family: 'Arimo' });
    painter.drawText(lblA, pA[0] + vx * textOffset - ux * 1.4 * fs, pA[1] + vy * textOffset - uy * 1.4 * fs, {
      align: 'center',
      baseline: 'middle',
      colorHex: red,
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.65 * fs,
    });
    painter.drawText(lblB, pB[0] + vx * textOffset + ux * 1.4 * fs, pB[1] + vy * textOffset + uy * 1.4 * fs, {
      align: 'center',
      baseline: 'middle',
      colorHex: red,
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.65 * fs,
    });
  }

  painter.restore();
}

function resolveInset3dBox(model: SheetModel): BoxRect {
  return (
    model.boxes['inset3d'] ??
    computeSbkGeometry(model.config, model.nCols, null, true)['inset3d']
  );
}

function inset3dImageBox(box: BoxRect, fs: number): {
  readonly captionH: number;
  readonly imgBox: BoxRect;
} {
  const [ix, iy, iw, ih] = box;
  const captionH = Math.min(ih * 0.35, 4.4 * fs);
  const pad = 0.8 * fs;
  return {
    captionH,
    imgBox: [
      ix + pad,
      iy + pad,
      Math.max(2.0, iw - 2 * pad),
      Math.max(2.0, ih - captionH - 1.6 * pad),
    ],
  };
}

function computeContainRect(
  srcW: number,
  srcH: number,
  box: BoxRect,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const [bx, by, bw, bh] = box;
  if (srcW <= 0 || srcH <= 0) return { x: bx, y: by, w: bw, h: bh };
  const s = Math.min(bw / srcW, bh / srcH);
  const w = srcW * s;
  const h = srcH * s;
  return {
    x: bx + (bw - w) * 0.5,
    y: by + (bh - h) * 0.5,
    w,
    h,
  };
}

function drawInset3dChrome(painter: MapPainter, box: BoxRect, fs: number): void {
  const [ix, iy, iw, ih] = box;
  const { captionH } = inset3dImageBox(box, fs);
  const capY = iy + ih - captionH;

  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(ix, iy, iw, ih);
  painter.fill('nonzero');
  painter.stroke();

  painter.setFill('#F7F5EF', 1.0);
  painter.beginPath();
  painter.rect(ix, capY, iw, captionH);
  painter.fill('nonzero');

  painter.setStroke('#C8C3B8', 0.18, 1.0);
  painter.beginPath();
  painter.moveTo(ix, capY);
  painter.lineTo(ix + iw, capY);
  painter.stroke();

  painter.setFont(Math.max(5.2, 6.2 * fs), { bold: true, family: 'Arimo' });
  painter.drawText('3D-ILLUSTRATION — EJ JURIDISKT BINDANDE', ix + iw * 0.5, capY + captionH * 0.5, {
    align: 'center',
    baseline: 'middle',
    colorHex: '#2D3136',
  });
  painter.restore();
}

export function renderSheetToPainter(
  painter: MapPainter,
  model: SheetModel,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  options: SheetRenderOptions = {},
  extras?: SheetRenderExtras,
): void {
  const merged: SheetRenderOptions = extras ? { ...options, ...extras } : options;
  const [pageW, pageH] = model.pageMm;
  const measurer = createFontkitTextMeasurer();

  // Sheet paper background
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.beginPath();
  painter.rect(0, 0, pageW, pageH);
  painter.fill('nonzero');
  painter.restore();

  // 1. Map viewport
  const mapVp: MapViewport = {
    boxMm: model.boxes['map'],
    centerE: model.mapCenter[0],
    centerN: model.mapCenter[1],
    scale: model.effectiveScale,
    originE: model.mapCenter[0],
    originN: model.mapCenter[1],
    fs: model.fs,
  };
  renderMapToPainter(
    painter,
    {
      planLayers: project.layers,
      grundkartaLayers,
      profileId: model.config.profileId,
      showGrid: merged.showGrid ?? true,
      showGridLabels: merged.showGridLabels ?? true,
      showPlanLabels: merged.showPlanLabels ?? true,
      showGrundkartaLabels: merged.showGrundkartaLabels ?? true,
      labelPositions: merged.labelPositions,
    },
    mapVp,
  );

  // 1b. Optional red section lines (A–A') clipped to map frame
  const showSectionLines = Boolean(
    merged.showSectionLines ?? model.config.show_section_lines,
  );
  if (showSectionLines) {
    drawSectionLinesOverlay(painter, model, project, mapVp, merged.sectionLines);
  }

  // 2. Right column: PLANBESTÄMMELSER + UPPLYSNINGAR
  drawProvisionsAndUpplysningar(painter, model, measurer);

  // 3. Bottom left: GRUNDKARTA legend, NORR arrow, scalebar
  drawGrundkartaLegend(painter, model, measurer);
  drawVectorArrowAndNorr(painter, model.boxes['north_arrow'], model.fs);
  drawSbkScalebar(
    painter,
    model.boxes['scalebar'],
    model.scalebarLengthM,
    model.effectiveScale,
    model.pageFormatLabel,
    model.fs,
  );

  // 3b. Optional 3D inset chrome
  const show3dInset = Boolean(merged.show3dInset ?? model.config.show_3d_inset);
  if (show3dInset) {
    drawInset3dChrome(painter, resolveInset3dBox(model), model.fs);
  }

  // 4. Bottom right: Titleblock
  drawTitleblock(painter, model, measurer);

  // 5. Outer thin black sheet frame
  const [fx, fy, fw, fh] = model.boxes['frame'];
  painter.save();
  painter.setStroke('#000000', 0.35, 1.0);
  painter.setDash([]);
  painter.setLineCap('square');
  painter.setLineJoin('miter');
  painter.beginPath();
  painter.rect(fx, fy, fw, fh);
  painter.stroke();
  painter.restore();
}

export function renderSheetToCanvas(
  canvas: HTMLCanvasElement,
  model: SheetModel,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  pxPerMm: number,
  options: SheetRenderOptions = {},
  extras?: SheetRenderExtras,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const merged: SheetRenderOptions = extras ? { ...options, ...extras } : options;
  const backend = new CanvasBackend(ctx, pxPerMm);
  renderSheetToPainter(backend, model, project, grundkartaLayers, merged);

  const show3dInset = Boolean(merged.show3dInset ?? model.config.show_3d_inset);
  if (show3dInset && merged.inset3dImage) {
    const insetBox = resolveInset3dBox(model);
    const { imgBox } = inset3dImageBox(insetBox, model.fs);
    const imgW =
      merged.inset3dImage instanceof HTMLImageElement
        ? merged.inset3dImage.naturalWidth || merged.inset3dImage.width
        : merged.inset3dImage.width;
    const imgH =
      merged.inset3dImage instanceof HTMLImageElement
        ? merged.inset3dImage.naturalHeight || merged.inset3dImage.height
        : merged.inset3dImage.height;
    const rect = computeContainRect(imgW, imgH, imgBox);
    ctx.save();
    ctx.setTransform(pxPerMm, 0, 0, pxPerMm, 0, 0);
    ctx.drawImage(merged.inset3dImage, rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }
}

export async function exportPlankartaPdfBytes(
  model: SheetModel,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  options: SheetRenderOptions = {},
  extras?: SheetRenderExtras,
): Promise<Uint8Array> {
  const merged: SheetRenderOptions = extras ? { ...options, ...extras } : options;
  const [pageW, pageH] = model.pageMm;
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(
    `${model.titleblock.name || 'Plankarta'} — ${model.titleblock.dnr}`.trim(),
  );
  doc.setProducer('Planverktyget (pdf-lib)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    `Digital detaljplan, ${model.pageFormatLabel} ${model.config.orientation}, skala 1:${model.effectiveScale}. Källa: Boverket, Planbestämmelsekatalogen`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);

  renderSheetToPainter(backend, model, project, grundkartaLayers, merged);
  backend.flush();

  const show3dInset = Boolean(merged.show3dInset ?? model.config.show_3d_inset);
  if (show3dInset && merged.inset3dPngBytes && merged.inset3dPngBytes.length > 0) {
    const insetBox = resolveInset3dBox(model);
    const { imgBox } = inset3dImageBox(insetBox, model.fs);
    const pngImg = await doc.embedPng(merged.inset3dPngBytes);
    const rect = computeContainRect(pngImg.width, pngImg.height, imgBox);
    page.drawImage(pngImg, {
      x: rect.x * PT_PER_MM,
      y: (pageH - rect.y - rect.h) * PT_PER_MM,
      width: rect.w * PT_PER_MM,
      height: rect.h * PT_PER_MM,
    });
  }

  return doc.save();
}
