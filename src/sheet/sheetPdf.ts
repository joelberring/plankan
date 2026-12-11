import { PDFDocument } from 'pdf-lib';
import type { PlanProject, SheetModel } from '../engine';
import { CanvasBackend } from '../render/canvasBackend';
import type { MapPainter } from '../render/mapPainter';
import {
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type MapViewport,
} from '../render/mapView';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../render/pdfBackend';
import { drawGrundkartaLegend, drawProvisionsAndUpplysningar } from './pdf/provisionsAndLegend';
import { drawSbkScalebar, drawVectorArrowAndNorr } from './pdf/swatches';
import {
  computeContainRect,
  drawInset3dChrome,
  drawSectionLinesOverlay,
  drawTitleblock,
  inset3dImageBox,
  resolveInset3dBox,
} from './pdf/titleAndOverlays';
import type { SheetRenderExtras, SheetRenderOptions } from './pdf/types';
import { createFontkitTextMeasurer } from './textLayout';

export type { SheetRenderExtras, SheetRenderOptions } from './pdf/types';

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
