/**
 * 3-View Volume Study ("Volymstudie") PDF & Canvas sheet exporter.
 *
 * Exact port of `plankarta_core/volume_layouts.py` and `volume_styles.py:render_volume_info_html`:
 * - Top header band with style accent line
 * - Main SW perspective view ("Vy från sydväst · ej skalenlig")
 * - Upper-right NE view ("Vy från nordost")
 * - Middle-right Top view ("Ovanifrån")
 * - Lower-right info box with legend, "BYGGRÄTT I SIFFROR" table, and reservation text.
 */

import { PDFDocument } from 'pdf-lib';
import {
  build3dEnvelope,
  computeVolumeKeyFigures,
  computeVolumeSheetLayout,
  getProfile,
  getVolumeStyle,
  volumeLegend,
  wrapParagraphLines,
  type EngineFeature,
  type PlanProject,
  type SheetLayoutConfig,
  type SheetRectMm,
  type VolumeStyle,
} from '../engine';
import { CanvasBackend } from '../render/canvasBackend';
import type { MapPainter } from '../render/mapPainter';
import type { GrundkartaLayerRenderItem } from '../render/mapView';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../render/pdfBackend';
import {
  renderVolumeSnapshot,
  type VolumeSceneController,
  type VolumeSceneInput,
  type VolumeSnapshotResult,
} from '../three/volumeScene';
import { createFontkitTextMeasurer } from './textLayout';

const RESERVATION_TEXT =
  'Volymerna visar st\u00f6rsta m\u00f6jliga byggr\u00e4tt enligt planbest\u00e4mmelserna (byggnadsarea, h\u00f6jd och takform). Illustration \u2013 ej juridiskt bindande. Volym \u00e4r ungef\u00e4rlig.';

function formatSweInt(val: number): string {
  const s = Math.round(val).toString();
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function drawVolumeSheetChrome(
  painter: MapPainter,
  project: PlanProject,
  byggrattFeats: readonly EngineFeature[],
  config: SheetLayoutConfig,
  style: VolumeStyle,
  boxes: ReturnType<typeof computeVolumeSheetLayout>,
): void {
  const measurer = createFontkitTextMeasurer();
  const profile = getProfile(config.profileId);
  const meta = project.metadata;
  const kommun = meta?.kommunnamn || String(profile.layoutStyle['authority_name'] ?? profile.authorityName ?? 'Kommun');
  const dept = String(profile.layoutStyle['department_name'] ?? profile.departmentName ?? 'Stadsbyggnadskontoret');

  const h = boxes.headerBox;
  const mainB = boxes.mainViewBox;
  const neB = boxes.neViewBox;
  const topB = boxes.topViewBox;
  const infoB = boxes.infoBox;

  // 1. Header band
  painter.save();
  painter.setFont(7.8, { bold: true, family: 'Arimo' });
  painter.drawText(`VOLYMSTUDIE \u00b7 ${style.label.toUpperCase()}`, h.x, h.y + 0.5, {
    align: 'left',
    baseline: 'top',
    colorHex: style.accent,
  });

  painter.setFont(16.0, { bold: true, family: 'Arimo' });
  painter.drawText(meta?.plannamn || 'Detaljplan', h.x, h.y + 5.2, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  painter.setFont(7.2, { bold: false, family: 'Arimo' });
  painter.drawText(`${kommun} \u2014 ${dept}`, h.x + h.w, h.y + 0.8, {
    align: 'right',
    baseline: 'top',
    colorHex: '#5C656C',
  });
  painter.drawText(style.description, h.x + h.w, h.y + 5.2, {
    align: 'right',
    baseline: 'top',
    colorHex: '#5C656C',
  });

  painter.setStroke(style.accent, 0.5, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(h.x, h.y + h.h);
  painter.lineTo(h.x + h.w, h.y + h.h);
  painter.stroke();
  painter.restore();

  // 2. View captions
  const isDarkBg = style.background.toLowerCase() === '#1e2528';
  const capHex = isDarkBg ? '#C9C4BA' : '#5C656C';
  painter.save();
  painter.setFont(6.5, { bold: false, family: 'Arimo' });
  painter.drawText('Vy fr\u00e5n sydv\u00e4st \u00b7 ej skalenlig', mainB.x + 2.0, mainB.y + mainB.h - 2.0, {
    align: 'left',
    baseline: 'bottom',
    colorHex: capHex,
  });
  painter.drawText('Vy fr\u00e5n nordost', neB.x + 1.5, neB.y + neB.h - 1.5, {
    align: 'left',
    baseline: 'bottom',
    colorHex: capHex,
  });
  painter.drawText('Ovanifr\u00e5n', topB.x + 1.5, topB.y + topB.h - 1.5, {
    align: 'left',
    baseline: 'bottom',
    colorHex: capHex,
  });
  painter.restore();

  // 3. Lower-right info box: Legend + Byggrätt i siffror + Reservation
  painter.save();
  let cy = infoB.y + 1.0;

  painter.setFont(7.2, { bold: true, family: 'Arimo' });
  painter.drawText(`TECKENF\u00d6RKLARING \u00b7 ${style.label.toUpperCase()}`, infoB.x, cy, {
    align: 'left',
    baseline: 'top',
    colorHex: '#5C656C',
  });
  cy += 3.3;
  painter.setStroke(style.accent, 0.42, 1.0);
  painter.beginPath();
  painter.moveTo(infoB.x, cy);
  painter.lineTo(infoB.x + infoB.w, cy);
  painter.stroke();
  cy += 1.6;

  const legRows = volumeLegend(byggrattFeats, style.style_id, config.profileId);
  for (const [lbl, colHex, op] of legRows) {
    if (cy + 3.6 > infoB.y + infoB.h) break;
    painter.setFill(colHex, Math.max(0.45, op));
    painter.setStroke('#444444', 0.22, 1.0);
    painter.beginPath();
    painter.rect(infoB.x, cy, 4.4, 2.8);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFont(6.8, { bold: false, family: 'Arimo' });
    painter.drawText(lbl, infoB.x + 6.2, cy + 1.4, {
      align: 'left',
      baseline: 'middle',
      colorHex: '#1E2429',
    });
    cy += 3.6;
  }

  cy += 2.2;
  painter.setFont(7.2, { bold: true, family: 'Arimo' });
  painter.drawText('BYGGR\u00c4TT I SIFFROR', infoB.x, cy, {
    align: 'left',
    baseline: 'top',
    colorHex: '#5C656C',
  });
  cy += 3.3;
  painter.setStroke(style.accent, 0.42, 1.0);
  painter.beginPath();
  painter.moveTo(infoB.x, cy);
  painter.lineTo(infoB.x + infoB.w, cy);
  painter.stroke();
  cy += 1.6;

  const colDelX = infoB.x + 11.0;
  const colByaX = infoB.x + infoB.w * 0.62;
  const colHojdX = infoB.x + infoB.w * 0.79;
  const colVolX = infoB.x + infoB.w;

  painter.setFont(6.4, { bold: true, family: 'Arimo' });
  painter.drawText('Bet.', infoB.x, cy, { align: 'left', baseline: 'top', colorHex: '#5C656C' });
  painter.drawText('Del', colDelX, cy, { align: 'left', baseline: 'top', colorHex: '#5C656C' });
  painter.drawText('BYA m\u00b2', colByaX, cy, { align: 'right', baseline: 'top', colorHex: '#5C656C' });
  painter.drawText('H\u00f6jd m', colHojdX, cy, { align: 'right', baseline: 'top', colorHex: '#5C656C' });
  painter.drawText('Volym m\u00b3', colVolX, cy, { align: 'right', baseline: 'top', colorHex: '#5C656C' });
  cy += 3.2;

  painter.setStroke('#D4D0C8', 0.2, 1.0);
  painter.beginPath();
  painter.moveTo(infoB.x, cy);
  painter.lineTo(infoB.x + infoB.w, cy);
  painter.stroke();
  cy += 1.0;

  const figs = computeVolumeKeyFigures(byggrattFeats);
  let totBya = 0;
  let totVol = 0;
  for (const row of figs) {
    totBya += row.byggnadsarea_m2;
    totVol += row.volym_m3;
    if (cy + 3.4 > infoB.y + infoB.h - 8.0) continue;
    painter.setFont(6.6, { bold: false, family: 'Arimo' });
    painter.drawText(row.beteckning, infoB.x, cy, { align: 'left', baseline: 'top', colorHex: '#1E2429' });
    painter.drawText(row.del, colDelX, cy, { align: 'left', baseline: 'top', colorHex: '#1E2429' });
    painter.drawText(formatSweInt(row.byggnadsarea_m2), colByaX, cy, { align: 'right', baseline: 'top', colorHex: '#1E2429' });
    painter.drawText(row.hojd_m.toFixed(1).replace('.', ','), colHojdX, cy, { align: 'right', baseline: 'top', colorHex: '#1E2429' });
    painter.drawText(formatSweInt(row.volym_m3), colVolX, cy, { align: 'right', baseline: 'top', colorHex: '#1E2429' });
    cy += 3.3;
    painter.setStroke('#ECEAE4', 0.15, 1.0);
    painter.beginPath();
    painter.moveTo(infoB.x, cy);
    painter.lineTo(infoB.x + infoB.w, cy);
    painter.stroke();
    cy += 0.6;
  }

  painter.setFont(6.8, { bold: true, family: 'Arimo' });
  painter.drawText('Totalt', infoB.x, cy + 0.4, { align: 'left', baseline: 'top', colorHex: '#1E2429' });
  painter.drawText(formatSweInt(totBya), colByaX, cy + 0.4, { align: 'right', baseline: 'top', colorHex: '#1E2429' });
  painter.drawText(formatSweInt(totVol), colVolX, cy + 0.4, { align: 'right', baseline: 'top', colorHex: '#1E2429' });
  cy += 4.6;

  painter.setFont(6.2, { bold: false, family: 'Arimo' });
  const resLines = wrapParagraphLines(RESERVATION_TEXT, infoB.w, 6.2, measurer);
  for (const line of resLines) {
    if (cy + 2.6 > infoB.y + infoB.h + 2.0) break;
    painter.drawText(line, infoB.x, cy, { align: 'left', baseline: 'top', colorHex: '#5C656C' });
    cy += 2.6;
  }

  // Footer catalog attribution
  painter.setFont(5.6, { bold: false, family: 'Arimo' });
  painter.drawText(
    'K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen',
    boxes.footerBox.x,
    boxes.footerBox.y + boxes.footerBox.h,
    { align: 'left', baseline: 'bottom', colorHex: '#5C656C' },
  );

  painter.restore();
}

function snapBoxPixels(box: SheetRectMm, dpiScale = 5.2): { widthPx: number; heightPx: number } {
  return {
    widthPx: Math.max(240, Math.round(box.w * dpiScale)),
    heightPx: Math.max(160, Math.round(box.h * dpiScale)),
  };
}

function captureThreeViews(
  input: VolumeSceneInput,
  styleId: string,
  layout: ReturnType<typeof computeVolumeSheetLayout>,
  controller?: VolumeSceneController | null,
): { sw: VolumeSnapshotResult; ne: VolumeSnapshotResult; top: VolumeSnapshotResult } {
  const snapFn = controller
    ? (preset: 'sw' | 'ne' | 'top', box: SheetRectMm): VolumeSnapshotResult => {
        const { widthPx, heightPx } = snapBoxPixels(box);
        return controller.renderSnapshot({
          styleId,
          profileId: input.profileId,
          preset,
          widthPx,
          heightPx,
        });
      }
    : (preset: 'sw' | 'ne' | 'top', box: SheetRectMm): VolumeSnapshotResult => {
        const { widthPx, heightPx } = snapBoxPixels(box);
        return renderVolumeSnapshot(input, {
          styleId,
          profileId: input.profileId,
          preset,
          widthPx,
          heightPx,
        });
      };

  return {
    sw: snapFn('sw', layout.mainViewBox),
    ne: snapFn('ne', layout.neViewBox),
    top: snapFn('top', layout.topViewBox),
  };
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
}

export async function renderVolymstudieSheetToCanvas(
  canvas: HTMLCanvasElement,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'material',
  pxPerMm = 3.0,
  controller?: VolumeSceneController | null,
): Promise<void> {
  const st = getVolumeStyle(styleId);
  const byggrattFeats =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;

  const layout = computeVolumeSheetLayout(byggrattFeats, config.pageFormat, config.orientation);
  canvas.width = Math.max(120, Math.round(layout.pageWidthMm * pxPerMm));
  canvas.height = Math.max(100, Math.round(layout.pageHeightMm * pxPerMm));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(pxPerMm, 0, 0, pxPerMm, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, layout.pageWidthMm, layout.pageHeightMm);

  const views = captureThreeViews(
    {
      planLayers: project.layers,
      grundkartaLayers,
      byggrattFeatures: byggrattFeats,
      profileId: config.profileId,
      styleId: st.style_id,
    },
    st.style_id,
    layout,
    controller,
  );

  const [swImg, neImg, topImg] = await Promise.all([
    loadImageFromDataUrl(views.sw.dataUrl),
    loadImageFromDataUrl(views.ne.dataUrl),
    loadImageFromDataUrl(views.top.dataUrl),
  ]);

  ctx.drawImage(swImg, layout.mainViewBox.x, layout.mainViewBox.y, layout.mainViewBox.w, layout.mainViewBox.h);
  ctx.drawImage(neImg, layout.neViewBox.x, layout.neViewBox.y, layout.neViewBox.w, layout.neViewBox.h);
  ctx.drawImage(topImg, layout.topViewBox.x, layout.topViewBox.y, layout.topViewBox.w, layout.topViewBox.h);
  ctx.restore();

  const backend = new CanvasBackend(ctx, pxPerMm);
  drawVolumeSheetChrome(backend, project, byggrattFeats, config, st, layout);
}

export async function exportVolymstudiePdfBytes(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'material',
  controller?: VolumeSceneController | null,
): Promise<Uint8Array> {
  const st = getVolumeStyle(styleId);
  const byggrattFeats =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;

  const layout = computeVolumeSheetLayout(byggrattFeats, config.pageFormat, config.orientation);
  const views = captureThreeViews(
    {
      planLayers: project.layers,
      grundkartaLayers,
      byggrattFeatures: byggrattFeats,
      profileId: config.profileId,
      styleId: st.style_id,
    },
    st.style_id,
    layout,
    controller,
  );

  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(`${project.metadata?.plannamn || 'Detaljplan'} \u2014 Volymstudie (${st.label})`);
  doc.setProducer('Planverktyget (pdf-lib + Three.js)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    `3D Volymstudie (${st.label}), ${config.pageFormat} ${config.orientation}. K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const pageH = layout.pageHeightMm;
  const page = doc.addPage([layout.pageWidthMm * PT_PER_MM, pageH * PT_PER_MM]);

  // White page background
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);
  backend.save();
  backend.setFill('#FFFFFF', 1.0);
  backend.beginPath();
  backend.rect(0, 0, layout.pageWidthMm, pageH);
  backend.fill('nonzero');
  backend.restore();
  backend.flush();

  // Embed 3D view PNGs in pdf-lib bottom-up Y coordinates
  const embedBox = async (snap: VolumeSnapshotResult, box: SheetRectMm): Promise<void> => {
    if (snap.pngBytes.length === 0) return;
    const pngImg = await doc.embedPng(snap.pngBytes);
    page.drawImage(pngImg, {
      x: box.x * PT_PER_MM,
      y: (pageH - box.y - box.h) * PT_PER_MM,
      width: box.w * PT_PER_MM,
      height: box.h * PT_PER_MM,
    });
  };

  await embedBox(views.sw, layout.mainViewBox);
  await embedBox(views.ne, layout.neViewBox);
  await embedBox(views.top, layout.topViewBox);

  // Vector chrome (header, captions, legend swatches, Byggrätt i siffror, reservation)
  drawVolumeSheetChrome(backend, project, byggrattFeats, config, st, layout);
  backend.flush();
  return doc.save();
}
