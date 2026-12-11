/**
 * Paving & Cardboard Milling DXF, SVG, paginated wrappers, and 1:1 mm PDF exporters.
 */

import { PDFDocument } from 'pdf-lib';
import { CATALOG_ATTRIBUTION } from '../../engine/catalog';
import type { PavingCardboardCutout } from '../../engine/pavingCutout';
import type { ModelFrame } from '../../engine/physicalModel';
import {
  checkCutoutFitsWorkspace,
  type ModelWorkspacePresetId,
  type ModelWorkspaceSpec,
} from '../../engine/terrainSlices';
import type { Polygon2D } from '../../engine/types';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../../render/pdfBackend';
import {
  assembleMmDxf,
  emitLwPolyline,
  emitPolygonMm,
  emitTextMm,
  fmtNum,
  MmDxfWriter,
  polygonToSvgPathD,
  polylineToSvgPathD,
  stripClosingRing2D,
} from './dxfWriter';
import {
  MODEL_DXF_LAYER_CUT,
  MODEL_DXF_LAYER_MILL_DETALJ,
  MODEL_DXF_LAYER_MILL_KANTSTEN,
  MODEL_DXF_LAYER_REF,
  type PaginatedExportResult,
} from './types';

/**
 * Exports roads/paving cutouts (`CUT` ACI 1) and curb/detail milling lines
 * (`MILL_KANTSTEN` ACI 5 blue, `MILL_DETALJ` ACI 6 magenta, `REF` ACI 3 green)
 * as R2000 DXF (`$INSUNITS = 4`, mm).
 */
export function exportPavingCardboardDxf(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
): string {
  const w = new MmDxfWriter();
  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');

  for (const poly of cutout.cutPolygonsMm) {
    emitPolygonMm(w, MODEL_DXF_LAYER_CUT, poly, 1);
  }
  for (const line of cutout.curbLinesMm) {
    emitLwPolyline(w, MODEL_DXF_LAYER_MILL_KANTSTEN, line, false, 5);
  }
  for (const line of cutout.detailLinesMm) {
    emitLwPolyline(w, MODEL_DXF_LAYER_MILL_DETALJ, line, false, 6);
  }

  emitPolygonMm(w, MODEL_DXF_LAYER_REF, cutout.framePolygonMm, 3);
  emitTextMm(
    w,
    MODEL_DXF_LAYER_REF,
    `Papp & Fras 1:${frame.scaleDenominator} (${cutout.frameWidthMm.toFixed(1)} x ${cutout.frameHeightMm.toFixed(1)} mm)`,
    4,
    Math.max(4, cutout.frameHeightMm - 6),
    Math.max(2.5, Math.min(4.5, cutout.frameWidthMm * 0.015)),
    3,
  );

  w.pair(0, 'ENDSEC');

  return assembleMmDxf(
    w,
    [
      { name: MODEL_DXF_LAYER_CUT, aciColor: 1, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_MILL_KANTSTEN, aciColor: 5, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_MILL_DETALJ, aciColor: 6, linetype: 'CONTINUOUS' },
      { name: MODEL_DXF_LAYER_REF, aciColor: 3, linetype: 'DASHED' },
    ],
    [
      `Fysisk modell - Papp & Fras (skala 1:${frame.scaleDenominator}, mm)`,
      CATALOG_ATTRIBUTION,
    ],
  );
}

/**
 * Exports roads/paving cardboard cutout and curb/detail milling lines as pure vector SVG
 * in exact 1:1 model millimeters (`viewBox="0 0 widthMm heightMm"`).
 */
export function exportPavingCardboardSvg(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
): string {
  const wMm = cutout.frameWidthMm;
  const hMm = cutout.frameHeightMm;
  const wStr = fmtNum(wMm);
  const hStr = fmtNum(hMm);

  const cutPaths: string[] = [];
  for (const poly of cutout.cutPolygonsMm) {
    const d = polygonToSvgPathD(poly, 0, 0, hMm);
    if (d) {
      cutPaths.push(
        `<path d="${d}" fill="#DC2626" fill-opacity="0.16" fill-rule="evenodd" stroke="#DC2626" stroke-width="0.25" />`,
      );
    }
  }

  const curbPaths: string[] = [];
  for (const line of cutout.curbLinesMm) {
    const d = polylineToSvgPathD(line, 0, 0, hMm);
    if (d) {
      curbPaths.push(`<path d="${d}" fill="none" stroke="#2563EB" stroke-width="0.25" />`);
    }
  }

  const detailPaths: string[] = [];
  for (const line of cutout.detailLinesMm) {
    const d = polylineToSvgPathD(line, 0, 0, hMm);
    if (d) {
      detailPaths.push(`<path d="${d}" fill="none" stroke="#C026D3" stroke-width="0.2" />`);
    }
  }

  const refPaths: string[] = [];
  const frameD = polygonToSvgPathD(cutout.framePolygonMm, 0, 0, hMm);
  if (frameD) {
    refPaths.push(
      `<path d="${frameD}" fill="none" stroke="#16A34A" stroke-width="0.25" stroke-dasharray="3 1.5" />`,
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wStr}mm" height="${hStr}mm" viewBox="0 0 ${wStr} ${hStr}">`,
    `  <title>Papp &amp; Fräs 1:${frame.scaleDenominator}</title>`,
    `  <g id="${MODEL_DXF_LAYER_CUT}">${cutPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_MILL_KANTSTEN}">${curbPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_MILL_DETALJ}">${detailPaths.join('')}</g>`,
    `  <g id="${MODEL_DXF_LAYER_REF}">${refPaths.join('')}</g>`,
    '</svg>',
    '',
  ].join('\n');
}

export function exportPavingCardboardPaginatedDxf(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
  options: {
    readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
    readonly baseFilename?: string;
  } = {},
): PaginatedExportResult {
  const base = options.baseFilename ?? 'vag_hordgjort_papp';
  const fit = checkCutoutFitsWorkspace(
    'Papp & fräs',
    cutout.frameWidthMm,
    cutout.frameHeightMm,
    options.workspace,
  );
  return {
    sheets: [
      {
        sheetNumber: 1,
        filename: `${base}_ark_01.dxf`,
        content: exportPavingCardboardDxf(cutout, frame),
      },
    ],
    workspaceWidthMm: fit.workspaceWidthMm,
    workspaceHeightMm: fit.workspaceHeightMm,
    oversizedParts: fit.oversizedParts,
    warning: fit.warning,
  };
}

export function exportPavingCardboardPaginatedSvg(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
  options: {
    readonly workspace?: Partial<ModelWorkspaceSpec> | ModelWorkspacePresetId;
    readonly baseFilename?: string;
  } = {},
): PaginatedExportResult {
  const base = options.baseFilename ?? 'vag_hordgjort_papp';
  const fit = checkCutoutFitsWorkspace(
    'Papp & fräs',
    cutout.frameWidthMm,
    cutout.frameHeightMm,
    options.workspace,
  );
  return {
    sheets: [
      {
        sheetNumber: 1,
        filename: `${base}_ark_01.svg`,
        content: exportPavingCardboardSvg(cutout, frame),
      },
    ],
    workspaceWidthMm: fit.workspaceWidthMm,
    workspaceHeightMm: fit.workspaceHeightMm,
    oversizedParts: fit.oversizedParts,
    warning: fit.warning,
  };
}

function tracePolygonInPainter(
  painter: PdfBackend,
  poly: Polygon2D,
  originX: number,
  topY: number,
  frameHeightMm: number,
): void {
  painter.beginPath();
  for (const ring of poly) {
    const open = stripClosingRing2D(ring);
    if (open.length < 3) continue;
    painter.moveTo(originX + open[0][0], topY + (frameHeightMm - open[0][1]));
    for (let i = 1; i < open.length; i++) {
      painter.lineTo(originX + open[i][0], topY + (frameHeightMm - open[i][1]));
    }
    painter.closePath();
  }
}

/**
 * Exports a true 1:1 millimeter PDF printing/cutting template for the cardboard roads & milling lines.
 */
export async function exportPavingCardboardPdf(
  cutout: PavingCardboardCutout,
  frame: ModelFrame,
): Promise<Uint8Array> {
  const padX = 12;
  const topMargin = 16;
  const botMargin = 16;
  const pageW = Math.max(210, cutout.frameWidthMm + padX * 2);
  const pageH = Math.max(297, cutout.frameHeightMm + topMargin + botMargin);

  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(`Papp & Fräs 1:1 mall — Skala 1:${frame.scaleDenominator}`);
  doc.setProducer('Plankan (pdf-lib)');
  doc.setCreator('Plankan');
  doc.setSubject(`Fysisk modell 1:1 mm-mall. ${CATALOG_ATTRIBUTION}`);
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const p = new PdfBackend(doc, page, fonts, pageH);

  // Header
  p.setFont(9.5, { bold: true, family: 'Arimo' });
  p.drawText(`PAPP & FRÄS — 1:1 SKÄRMALL · SKALA 1:${frame.scaleDenominator}`, padX, 5.5, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  p.setFont(7.2, { bold: false, family: 'Arimo' });
  p.drawText(
    `Modellram: ${cutout.frameWidthMm.toFixed(1)} × ${cutout.frameHeightMm.toFixed(1)} mm · Skriv ut i 100 % skala (Actual Size)`,
    pageW - padX,
    6.2,
    { align: 'right', baseline: 'top', colorHex: '#475569' },
  );

  // Center cutout on page at exact 1:1 mm
  const ox = 0.5 * (pageW - cutout.frameWidthMm);
  const oy = topMargin;

  // Reference frame border (REF)
  p.save();
  p.setStroke('#16A34A', 0.3, 1.0);
  p.setDash([3.0, 1.5]);
  tracePolygonInPainter(p, cutout.framePolygonMm, ox, oy, cutout.frameHeightMm);
  p.stroke();
  p.restore();

  // Paving cutouts (CUT)
  p.save();
  p.setFill('#FEE2E2', 0.45);
  p.setStroke('#DC2626', 0.3, 1.0);
  p.setDash([]);
  for (const poly of cutout.cutPolygonsMm) {
    tracePolygonInPainter(p, poly, ox, oy, cutout.frameHeightMm);
    p.fill('evenodd');
    tracePolygonInPainter(p, poly, ox, oy, cutout.frameHeightMm);
    p.stroke();
  }
  p.restore();

  // Curbs (MILL_KANTSTEN)
  p.save();
  p.setStroke('#2563EB', 0.28, 1.0);
  p.setDash([]);
  for (const line of cutout.curbLinesMm) {
    if (line.length < 2) continue;
    p.beginPath();
    p.moveTo(ox + line[0][0], oy + (cutout.frameHeightMm - line[0][1]));
    for (let i = 1; i < line.length; i++) {
      p.lineTo(ox + line[i][0], oy + (cutout.frameHeightMm - line[i][1]));
    }
    p.stroke();
  }
  p.restore();

  // Details (MILL_DETALJ)
  p.save();
  p.setStroke('#C026D3', 0.22, 1.0);
  p.setDash([]);
  for (const line of cutout.detailLinesMm) {
    if (line.length < 2) continue;
    p.beginPath();
    p.moveTo(ox + line[0][0], oy + (cutout.frameHeightMm - line[0][1]));
    for (let i = 1; i < line.length; i++) {
      p.lineTo(ox + line[i][0], oy + (cutout.frameHeightMm - line[i][1]));
    }
    p.stroke();
  }
  p.restore();

  // Footer: 50 mm 1:1 check ruler + legend + attribution
  const footY = pageH - 11;
  p.save();
  p.setStroke('#1E2429', 0.35, 1.0);
  p.beginPath();
  p.moveTo(padX, footY);
  p.lineTo(padX + 50, footY);
  p.moveTo(padX, footY - 1.5);
  p.lineTo(padX, footY + 1.5);
  p.moveTo(padX + 25, footY - 1.0);
  p.lineTo(padX + 25, footY + 1.0);
  p.moveTo(padX + 50, footY - 1.5);
  p.lineTo(padX + 50, footY + 1.5);
  p.stroke();
  p.setFont(6.5, { bold: false, family: 'Arimo' });
  p.drawText('0', padX, footY + 2.2, { align: 'center', baseline: 'top', colorHex: '#1E2429' });
  p.drawText('25 mm', padX + 25, footY + 2.2, { align: 'center', baseline: 'top', colorHex: '#1E2429' });
  p.drawText('50 mm (kontrollmått 1:1)', padX + 50, footY + 2.2, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  p.drawText(
    `FYSISK MODELL — EJ JURIDISKT BINDANDE · ${CATALOG_ATTRIBUTION}`,
    pageW - padX,
    footY + 2.2,
    { align: 'right', baseline: 'top', colorHex: '#5C656C' },
  );
  p.restore();

  p.flush();
  return doc.save();
}
