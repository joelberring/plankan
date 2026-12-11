/**
 * Assembly Key PDF (A3 landscape numbered overview map + building schedule).
 */

import { PDFDocument } from 'pdf-lib';
import { CATALOG_ATTRIBUTION } from '../../engine/catalog';
import { representativePoint2D } from '../../engine/envelope3d';
import type {
  ModelFrame,
  PhysicalModelBuildingMesh,
  PhysicalModelConfig,
  SurroundingRoofForm,
} from '../../engine/physicalModel';
import type { Coord2D, PlanMetadata } from '../../engine/types';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../../render/pdfBackend';
import { stripClosingRing2D } from './dxfWriter';

export function isBuildingAssumedHeight(b: PhysicalModelBuildingMesh): boolean {
  return Boolean(b.isAssumedHeight || b.isDefaultHeight);
}

function formatAssemblyLabel(b: PhysicalModelBuildingMesh): string {
  if (isBuildingAssumedHeight(b) && !b.label.endsWith('*')) {
    return `${b.label}*`;
  }
  return b.label;
}

function formatRoofFormSv(form: SurroundingRoofForm): string {
  switch (form) {
    case 'platt':
      return 'Platt';
    case 'sadeltak':
      return 'Sadeltak';
    case 'valmat':
      return 'Valmat';
    case 'pulpettak':
      return 'Pulpettak';
  }
}

function chooseNiceScaleBarM(frameWidthM: number): number {
  const target = Math.max(10, frameWidthM * 0.25);
  const candidates = [5, 10, 20, 25, 50, 100, 150, 200, 250, 500];
  let best = candidates[0];
  for (const c of candidates) {
    if (c <= target * 1.15) best = c;
  }
  return best;
}

function drawAssemblyHeaderAndFooter(
  p: PdfBackend,
  pageW: number,
  pageH: number,
  planName: string,
  frame: ModelFrame,
  cfg: PhysicalModelConfig,
  pageNum: number,
  totalPages: number,
): void {
  const m = 14;
  p.save();
  p.setFont(8.0, { bold: true, family: 'Arimo' });
  p.drawText('FYSISK MODELL · MONTERINGSKARTA', m, 9.5, {
    align: 'left',
    baseline: 'top',
    colorHex: '#9A3412',
  });
  p.setFont(15.0, { bold: true, family: 'Arimo' });
  p.drawText(planName, m, 14.5, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  p.setFont(7.4, { bold: false, family: 'Arimo' });
  const stlTxt =
    cfg.stlLayoutMode === 'flat_grid'
      ? 'Plattlagt på Z=0 (4 mm)'
      : 'Verklig terränghöjd';
  p.drawText(
    `Skala 1:${cfg.scaleDenominator} · Skiva ${frame.sliceThicknessMm.toFixed(1)} mm (${cfg.contourStepM} m) · Sockel ${cfg.sockelDepthM.toFixed(1)} m · STL: ${stlTxt}`,
    pageW - m,
    10.0,
    { align: 'right', baseline: 'top', colorHex: '#475569' },
  );
  p.drawText(
    `Modellutsnitt: ${frame.widthM.toFixed(0)} × ${frame.heightM.toFixed(0)} m (${frame.widthMm.toFixed(0)} × ${frame.heightMm.toFixed(0)} mm) · Sida ${pageNum}/${totalPages}`,
    pageW - m,
    15.5,
    { align: 'right', baseline: 'top', colorHex: '#475569' },
  );

  p.setStroke('#CBD5E1', 0.35, 1.0);
  p.beginPath();
  p.moveTo(m, 23.0);
  p.lineTo(pageW - m, 23.0);
  p.stroke();

  p.setFont(6.5, { bold: false, family: 'Arimo' });
  p.drawText(
    `FYSISK MODELL — EJ JURIDISKT BINDANDE · ${CATALOG_ATTRIBUTION}`,
    m,
    pageH - 7.5,
    { align: 'left', baseline: 'bottom', colorHex: '#5C656C' },
  );
  p.restore();
}

function drawAssemblyTableHeader(
  p: PdfBackend,
  x: number,
  y: number,
  w: number,
): number {
  const cols = {
    nr: x,
    typ: x + 15,
    hojd: x + 48,
    tak: x + 68,
    vinkel: x + 98,
    basZ: x + 123,
    mm: x + w,
  };
  p.save();
  p.setFill('#F1F5F9', 1.0);
  p.beginPath();
  p.rect(x, y, w, 6.0);
  p.fill('nonzero');

  p.setFont(6.8, { bold: true, family: 'Arimo' });
  p.drawText('Nr', cols.nr + 1.5, y + 3.0, { align: 'left', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Typ', cols.typ, y + 3.0, { align: 'left', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Höjd (m)', cols.hojd, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Takform', cols.tak, y + 3.0, { align: 'left', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Takvinkel', cols.vinkel, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Bas Z (m)', cols.basZ, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.drawText('Fysisk höjd', cols.mm - 1.5, y + 3.0, { align: 'right', baseline: 'middle', colorHex: '#334155' });
  p.restore();
  return y + 6.4;
}

function drawAssemblyTableRow(
  p: PdfBackend,
  b: PhysicalModelBuildingMesh,
  frame: ModelFrame,
  x: number,
  y: number,
  w: number,
  striped: boolean,
): number {
  const rowH = 5.4;
  const cols = {
    nr: x,
    typ: x + 15,
    hojd: x + 48,
    tak: x + 68,
    vinkel: x + 98,
    basZ: x + 123,
    mm: x + w,
  };
  const physHeightMm = Math.max(0, b.ridgeZ - b.baseZ) * frame.mmPerM;
  const isAssumed = isBuildingAssumedHeight(b);
  const displayLabel = formatAssemblyLabel(b);

  p.save();
  if (striped) {
    p.setFill('#F8FAFC', 1.0);
    p.beginPath();
    p.rect(x, y, w, rowH);
    p.fill('nonzero');
  }

  p.setFont(6.8, { bold: true, family: 'Arimo' });
  p.drawText(displayLabel, cols.nr + 1.5, y + rowH * 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: b.kind === 'proposal' ? '#9A3412' : isAssumed ? '#B45309' : '#1E293B',
  });

  p.setFont(6.6, { bold: false, family: 'Arimo' });
  p.drawText(b.kind === 'proposal' ? 'Förslag' : 'Omgivning', cols.typ, y + rowH * 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#334155',
  });
  p.setFont(6.6, { bold: isAssumed, family: 'Arimo' });
  p.drawText(`${b.heightM.toFixed(1)}${isAssumed ? '*' : ''}`, cols.hojd, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: isAssumed ? '#B45309' : '#1E2429',
  });
  p.setFont(6.6, { bold: false, family: 'Arimo' });
  p.drawText(formatRoofFormSv(b.roofForm), cols.tak, y + rowH * 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });
  p.drawText(`${Math.round(b.roofPitchDeg)}°`, cols.vinkel, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#1E2429',
  });
  p.drawText(b.baseZ.toFixed(2), cols.basZ, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#1E2429',
  });
  p.drawText(`${physHeightMm.toFixed(1)} mm`, cols.mm - 1.5, y + rowH * 0.5, {
    align: 'right',
    baseline: 'middle',
    colorHex: '#0F172A',
  });

  p.setStroke('#E2E8F0', 0.15, 1.0);
  p.beginPath();
  p.moveTo(x, y + rowH);
  p.lineTo(x + w, y + rowH);
  p.stroke();
  p.restore();
  return y + rowH;
}

/**
 * Exports the A3 landscape Assembly Key PDF (`hus_monteringskarta.pdf`) with a numbered
 * overview map (`P1..Pn` / `B1..Bn`), north arrow, scale bar, building table, and
 * Boverket source attribution.
 */
export async function exportAssemblyKeyPdf(
  buildings: readonly PhysicalModelBuildingMesh[],
  frame: ModelFrame,
  cfg: PhysicalModelConfig,
  meta?: PlanMetadata | null,
): Promise<Uint8Array> {
  const pageW = 420;
  const pageH = 297;
  const margin = 14;
  const mapX = margin;
  const mapY = 27;
  const mapW = 216;
  const mapH = 250;
  const tblX = mapX + mapW + 10;
  const tblY = 27;
  const tblW = pageW - margin - tblX;

  const firstPageRows = 42;
  const contPageRows = 44;
  const remainingAfterFirst = Math.max(0, buildings.length - firstPageRows);
  const totalPages = 1 + Math.ceil(remainingAfterFirst / contPageRows);

  const planName = meta?.plannamn || 'Detaljplan';
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(`${planName} — Monteringskarta (Fysisk modell)`);
  doc.setProducer('Plankan (pdf-lib)');
  doc.setCreator('Plankan');
  doc.setSubject(`Monteringskarta fysisk modell 1:${cfg.scaleDenominator}. ${CATALOG_ATTRIBUTION}`);
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  // Page 1: Overview map + first slice of building table
  const page1 = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts1 = await embedArimoFontSet(doc, page1);
  const p = new PdfBackend(doc, page1, fonts1, pageH);

  drawAssemblyHeaderAndFooter(p, pageW, pageH, planName, frame, cfg, 1, totalPages);

  // Map container & world-to-map transform
  p.save();
  p.setFill('#FAFAF8', 1.0);
  p.setStroke('#CBD5E1', 0.3, 1.0);
  p.beginPath();
  p.rect(mapX, mapY, mapW, mapH);
  p.fill('nonzero');
  p.stroke();

  const innerPad = 14;
  const innerW = mapW - innerPad * 2;
  const innerH = mapH - innerPad * 2 - 14; // leave bottom strip for scalebar & legend
  const pxPerM = Math.min(innerW / Math.max(1, frame.widthM), innerH / Math.max(1, frame.heightM));
  const drawnW = frame.widthM * pxPerM;
  const drawnH = frame.heightM * pxPerM;
  const ox = mapX + 0.5 * (mapW - drawnW);
  const oy = mapY + innerPad + 0.5 * (innerH - drawnH);

  const toMapXY = (lx: number, ly: number): Coord2D => [
    ox + (lx + frame.widthM * 0.5) * pxPerM,
    oy + (frame.heightM * 0.5 - ly) * pxPerM,
  ];

  // Frame outline
  p.setStroke('#64748B', 0.3, 1.0);
  p.setDash([2.0, 1.5]);
  p.beginPath();
  p.rect(ox, oy, drawnW, drawnH);
  p.stroke();
  p.setDash([]);

  // Plan area bounds if known
  if (frame.planBoundsLocalM) {
    const [px0, py0, px1, py1] = frame.planBoundsLocalM;
    const [mx0, my0] = toMapXY(px0, py1);
    const [mx1, my1] = toMapXY(px1, py0);
    p.setStroke('#1E293B', 0.45, 1.0);
    p.setDash([3.5, 1.5, 0.6, 1.5]);
    p.beginPath();
    p.rect(mx0, my0, mx1 - mx0, my1 - my0);
    p.stroke();
    p.setDash([]);
  }

  // Buildings & labels
  for (const b of buildings) {
    const isProp = b.kind === 'proposal';
    const isAssumed = isBuildingAssumedHeight(b);
    const displayLabel = formatAssemblyLabel(b);
    if (isProp) {
      p.setFill('#F59E0B', 0.55);
      p.setStroke('#9A3412', 0.35, 1.0);
      p.setDash([]);
    } else if (isAssumed) {
      p.setFill('#FEF3C7', 0.85);
      p.setStroke('#D97706', 0.4, 1.0);
      p.setDash([1.6, 1.0]);
    } else {
      p.setFill('#CBD5E1', 0.75);
      p.setStroke('#475569', 0.25, 1.0);
      p.setDash([]);
    }
    p.beginPath();
    for (const ring of b.footprintLocalM) {
      const open = stripClosingRing2D(ring);
      if (open.length < 3) continue;
      const [sx0, sy0] = toMapXY(open[0][0], open[0][1]);
      p.moveTo(sx0, sy0);
      for (let i = 1; i < open.length; i++) {
        const [sxi, syi] = toMapXY(open[i][0], open[i][1]);
        p.lineTo(sxi, syi);
      }
      p.closePath();
    }
    p.fill('evenodd');
    p.stroke();
    p.setDash([]);

    // Label at representative point
    const pcPoly = b.footprintLocalM.map((r) => r.map(([x, y]): [number, number] => [x, y]));
    if (pcPoly.length > 0 && pcPoly[0].length >= 3) {
      const rep = representativePoint2D(pcPoly);
      const [lx, ly] = toMapXY(rep[0], rep[1]);
      p.setFont(6.5, { bold: true, family: 'Arimo' });
      p.drawText(displayLabel, lx, ly, {
        align: 'center',
        baseline: 'middle',
        colorHex: isProp ? '#7C2D12' : isAssumed ? '#92400E' : '#0F172A',
      });
    }
  }

  // North arrow in upper-right corner of map box (accounting for frame.rotationDeg)
  const naCx = mapX + mapW - 14;
  const naCy = mapY + 14;
  const rad = (frame.rotationDeg * Math.PI) / 180;
  const ndx = Math.sin(rad);
  const ndy = -Math.cos(rad);
  const perpX = -ndy;
  const perpY = ndx;
  const tipX = naCx + ndx * 7.5;
  const tipY = naCy + ndy * 7.5;
  const tailX = naCx - ndx * 5.5;
  const tailY = naCy - ndy * 5.5;

  p.setFill('#1E2429', 1.0);
  p.setStroke('#1E2429', 0.3, 1.0);
  p.beginPath();
  p.moveTo(tipX, tipY);
  p.lineTo(tailX + perpX * 2.4, tailY + perpY * 2.4);
  p.lineTo(naCx - ndx * 2.0, naCy - ndy * 2.0);
  p.lineTo(tailX - perpX * 2.4, tailY - perpY * 2.4);
  p.closePath();
  p.fill('nonzero');
  p.setFont(7.0, { bold: true, family: 'Arimo' });
  p.drawText('N', naCx + ndx * 10.5, naCy + ndy * 10.5, {
    align: 'center',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  // Scale bar & legend in lower strip of map box
  const sbM = chooseNiceScaleBarM(frame.widthM);
  const sbMmOnSheet = sbM * pxPerM;
  const sbModelMm = sbM * frame.mmPerM;
  const sbX = mapX + 10;
  const sbY = mapY + mapH - 10;

  p.setFill('#1E2429', 1.0);
  p.setStroke('#1E2429', 0.25, 1.0);
  p.beginPath();
  p.rect(sbX, sbY, sbMmOnSheet * 0.5, 1.8);
  p.fill('nonzero');
  p.beginPath();
  p.rect(sbX + sbMmOnSheet * 0.5, sbY, sbMmOnSheet * 0.5, 1.8);
  p.stroke();
  p.beginPath();
  p.rect(sbX, sbY, sbMmOnSheet, 1.8);
  p.stroke();
  p.setFont(6.2, { bold: false, family: 'Arimo' });
  p.drawText('0', sbX, sbY - 1.2, { align: 'left', baseline: 'bottom', colorHex: '#1E2429' });
  p.drawText(`${sbM} m (${sbModelMm.toFixed(0)} mm i modell)`, sbX + sbMmOnSheet, sbY - 1.2, {
    align: 'right',
    baseline: 'bottom',
    colorHex: '#1E2429',
  });

  // Compact legend right of scale bar
  const legX = mapX + 82;
  p.setFill('#F59E0B', 0.6);
  p.setStroke('#9A3412', 0.3, 1.0);
  p.setDash([]);
  p.beginPath();
  p.rect(legX, sbY - 1.0, 4.5, 3.0);
  p.fill('nonzero');
  p.stroke();
  p.drawText('P1.. Förslag', legX + 6.0, sbY + 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  p.setFill('#CBD5E1', 0.8);
  p.setStroke('#475569', 0.25, 1.0);
  p.beginPath();
  p.rect(legX + 35, sbY - 1.0, 4.5, 3.0);
  p.fill('nonzero');
  p.stroke();
  p.drawText('B1.. Omgivning', legX + 41, sbY + 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  p.setFill('#FEF3C7', 0.9);
  p.setStroke('#D97706', 0.35, 1.0);
  p.setDash([1.2, 0.8]);
  p.beginPath();
  p.rect(legX + 74, sbY - 1.0, 4.5, 3.0);
  p.fill('nonzero');
  p.stroke();
  p.setDash([]);
  p.drawText('* Antagen höjd', legX + 80, sbY + 0.5, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#92400E',
  });
  p.restore();

  // Table on Page 1
  const assumedHeightCount = buildings.filter(isBuildingAssumedHeight).length;
  const assumedNote =
    assumedHeightCount > 0
      ? `* Antagen höjd (ej angiven i grundkarta) · ${assumedHeightCount} av ${buildings.length} byggnader har antagen höjd.`
      : `* Antagen höjd (ej angiven i grundkarta) · 0 av ${buildings.length} byggnader har antagen höjd.`;

  p.setFont(8.0, { bold: true, family: 'Arimo' });
  p.drawText(
    `BYGGNADSFÖRTECKNING (${buildings.length} st${assumedHeightCount > 0 ? `, varav ${assumedHeightCount} antagen höjd *` : ''})`,
    tblX,
    tblY,
    {
      align: 'left',
      baseline: 'top',
      colorHex: '#1E2429',
    },
  );
  let cy = drawAssemblyTableHeader(p, tblX, tblY + 5.0, tblW);
  const slice1 = buildings.slice(0, firstPageRows);
  for (let i = 0; i < slice1.length; i++) {
    cy = drawAssemblyTableRow(p, slice1[i], frame, tblX, cy, tblW, i % 2 === 1);
  }
  p.setFont(6.4, { bold: assumedHeightCount > 0, family: 'Arimo' });
  p.drawText(assumedNote, tblX, cy + 3.0, {
    align: 'left',
    baseline: 'top',
    colorHex: assumedHeightCount > 0 ? '#92400E' : '#475569',
  });
  p.flush();

  // Continuation pages if needed
  for (let pg = 1; pg < totalPages; pg++) {
    const start = firstPageRows + (pg - 1) * contPageRows;
    const chunk = buildings.slice(start, start + contPageRows);
    const pageN = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
    const fontsN = await embedArimoFontSet(doc, pageN);
    const pN = new PdfBackend(doc, pageN, fontsN, pageH);
    drawAssemblyHeaderAndFooter(pN, pageW, pageH, planName, frame, cfg, pg + 1, totalPages);

    const contW = pageW - margin * 2;
    let cyN = drawAssemblyTableHeader(pN, margin, 28, contW);
    for (let i = 0; i < chunk.length; i++) {
      cyN = drawAssemblyTableRow(pN, chunk[i], frame, margin, cyN, contW, i % 2 === 1);
    }
    pN.setFont(6.4, { bold: assumedHeightCount > 0, family: 'Arimo' });
    pN.drawText(assumedNote, margin, cyN + 3.0, {
      align: 'left',
      baseline: 'top',
      colorHex: assumedHeightCount > 0 ? '#92400E' : '#475569',
    });
    pN.flush();
  }

  return doc.save();
}
