import {
  computeDefaultSectionLine,
  computeSbkGeometry,
  SBK_PT,
  wrapParagraphLines,
  type BoxRect,
  type PlanProject,
  type SectionLineDef,
  type SheetModel,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import { worldToPaperMm, type MapViewport } from '../../render/mapView';
import { createFontkitTextMeasurer } from '../textLayout';
import { PT_TO_MM } from './types';

export function drawTitleblock(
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

export function drawSectionLinesOverlay(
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

export function resolveInset3dBox(model: SheetModel): BoxRect {
  return (
    model.boxes['inset3d'] ??
    computeSbkGeometry(model.config, model.nCols, null, true)['inset3d']
  );
}

export function inset3dImageBox(box: BoxRect, fs: number): {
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

export function computeContainRect(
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

export function drawInset3dChrome(painter: MapPainter, box: BoxRect, fs: number): void {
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
