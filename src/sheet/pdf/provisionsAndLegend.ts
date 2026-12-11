import {
  SBK_LEAD_TEXT,
  SBK_PT,
  wrapParagraphLines,
  type SheetModel,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import { createFontkitTextMeasurer } from '../textLayout';
import { drawGrundkartaSwatch, drawProvisionSwatch } from './swatches';
import { PT_TO_MM } from './types';

export function drawProvisionsAndUpplysningar(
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
      const upBodyPt = 11.5 * fs;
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

export function drawGrundkartaLegend(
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
