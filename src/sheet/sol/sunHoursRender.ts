import { PDFDocument } from 'pdf-lib';
import {
  build3dEnvelope,
  computePlanCentroid,
  computePlanRawBounds,
  extractGkBuildingFeatures,
  formatera,
  formateraHogst,
  getProfile,
  pageDimensionsMm,
  sanitizeGeometryPolygons2D,
  sbkScalebarLengthM,
  type BBox2D,
  type PlanProject,
  type SheetLayoutConfig,
} from '../../engine';
import {
  computeSunHoursGrid,
  type SunHoursGridResult,
} from '../../engine/sunHours';
import { CanvasBackend } from '../../render/canvasBackend';
import type { MapPainter } from '../../render/mapPainter';
import type { GrundkartaLayerRenderItem } from '../../render/mapView';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../../render/pdfBackend';
import { tracePolygonRings } from '../../render/symbols';
import {
  drawCompactNorthArrow,
  drawCompactScalebar,
  extractSanitizedContext,
  formatDateRowLabel,
  polyOverlapsBounds,
  resolveUniformCellScale,
  toPaperPoly,
} from './helpers';
import {
  bucketIndexForHours,
  SUN_HOUR_BUCKETS,
  type SunHoursSheetOptions,
} from './types';

export function renderSunHoursSheetToPainter(
  painter: MapPainter,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  options: SunHoursSheetOptions = {},
): SunHoursGridResult {
  const dateIso = options.dateIso || '2027-06-21';
  const startHour = options.startHour ?? 7;
  const endHour = options.endHour ?? 19;
  const stepMinutes = options.stepMinutes ?? 30;
  const thresholdHours = options.thresholdHours ?? 5.0;
  const overrides = options.overrides ?? {};

  const [pageW, pageH] = pageDimensionsMm(config);
  const m = Math.min(pageW, pageH) <= 310 ? 8.0 : 10.0;
  const headerH = 14.0;
  const footerH = 26.0;

  const profile = getProfile(config.profileId);
  const meta = project.metadata;
  const crs = meta?.crs_plan || project.crs || 'EPSG:3011';
  const kommun =
    meta?.kommunnamn ||
    String(profile.layoutStyle['authority_name'] ?? profile.authorityName ?? 'Kommun');
  const dept = String(
    profile.layoutStyle['department_name'] ?? profile.departmentName ?? 'Stadsbyggnadskontoret',
  );

  const envelope =
    project.layers.byggratt_3d.length > 0
      ? {
          features: project.layers.byggratt_3d as never[],
          featureCount: project.layers.byggratt_3d.length,
          totalFootprintM2: 0,
          totalVolumeM3: 0,
        }
      : build3dEnvelope(project.layers);
  const gkBuildFeats = extractGkBuildingFeatures(grundkartaLayers, project.layers);
  const centroid = computePlanCentroid(project.layers, crs);

  const grid =
    options.precomputedGrid ??
    computeSunHoursGrid(project.layers, envelope, centroid.latDeg, centroid.lonDeg, {
      dateIso,
      startHour,
      endHour,
      stepMinutes,
      gridStepM: options.gridStepM,
      thresholdHours,
      existingBuildingFeatures: gkBuildFeats,
      overrides,
    });

  const rawBounds = computePlanRawBounds(project.layers) ?? grid.bbox;
  const planOuterPolys = project.layers.planomrade.flatMap((f) => sanitizeGeometryPolygons2D(f.geometry));

  // Page white fill
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.beginPath();
  painter.rect(0, 0, pageW, pageH);
  painter.fill('nonzero');
  painter.restore();

  // Header band
  const dateLabel = formatDateRowLabel(grid.dateIso);
  painter.save();
  painter.setFont(7.8, { bold: true, family: 'Arimo' });
  painter.drawText(
    `SOLTIMMESKARTA \u00b7 ${dateLabel.toUpperCase()} (${grid.dateIso}) \u00b7 KL ${String(startHour).padStart(2, '0')}:00\u2013${String(endHour).padStart(2, '0')}:00`,
    m,
    m,
    {
      align: 'left',
      baseline: 'top',
      colorHex: profile.accentColor,
    },
  );
  painter.setFont(14.5, { bold: true, family: 'Arimo' });
  painter.drawText(meta?.plannamn || 'Detaljplan', m, m + 4.2, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  painter.setFont(7.2, { bold: false, family: 'Arimo' });
  painter.drawText(`${kommun} \u2014 ${dept}`, pageW - m, m + 0.5, {
    align: 'right',
    baseline: 'top',
    colorHex: '#4A5056',
  });
  const dnr = meta?.diarienummer || '\u2014';
  const skede = meta?.skede || 'Samr\u00e5d';
  painter.drawText(`${skede} \u00b7 Dnr ${dnr} \u00b7 ${crs}`, pageW - m, m + 5.0, {
    align: 'right',
    baseline: 'top',
    colorHex: '#4A5056',
  });

  const mapTop = m + headerH;
  painter.setStroke(profile.accentColor, 0.45, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(m, mapTop - 2.0);
  painter.lineTo(pageW - m, mapTop - 2.0);
  painter.stroke();
  painter.restore();

  const mapW = pageW - 2 * m;
  const mapH = pageH - m - footerH - mapTop;
  const mapBox: readonly [number, number, number, number] = [m, mapTop, mapW, mapH];
  const mapScale = resolveUniformCellScale(rawBounds, mapW, mapH);
  const mmPerM = 1000.0 / Math.max(1, mapScale);
  const cx = 0.5 * (rawBounds[0] + rawBounds[2]);
  const cy = 0.5 * (rawBounds[1] + rawBounds[3]);

  painter.save();
  painter.beginPath();
  painter.rect(m, mapTop, mapW, mapH);
  painter.clip('nonzero');

  painter.setFill('#FAFAF8', 1.0);
  painter.beginPath();
  painter.rect(m, mapTop, mapW, mapH);
  painter.fill('nonzero');

  // Muted Grundkarta
  const mapWorldBounds: BBox2D = [
    cx - (mapW * 0.5) / mmPerM,
    cy - (mapH * 0.5) / mmPerM,
    cx + (mapW * 0.5) / mmPerM,
    cy + (mapH * 0.5) / mmPerM,
  ];
  const sunGkContext = extractSanitizedContext(grundkartaLayers, mapWorldBounds);
  painter.setStroke('#E2E0D8', 0.16, 0.9);
  painter.setDash([]);
  for (const poly of sunGkContext.polys) {
    tracePolygonRings(painter, toPaperPoly(poly, cx, cy, mapBox, mmPerM));
    painter.stroke();
  }

  // Sun-hours heatmap cells batched by color bucket
  const boxCx = mapBox[0] + mapBox[2] * 0.5;
  const boxCy = mapBox[1] + mapBox[3] * 0.5;
  const cellMm = grid.stepM * mmPerM;
  const bucketRects: Array<Array<readonly [number, number]>> = SUN_HOUR_BUCKETS.map(() => []);

  for (let r = 0; r < grid.rows; r++) {
    const wyTop = grid.bbox[1] + (r + 1) * grid.stepM;
    const py = boxCy - (wyTop - cy) * mmPerM;
    for (let c = 0; c < grid.cols; c++) {
      const h = grid.cells[r * grid.cols + c];
      if (h < 0) continue;
      const wxLeft = grid.bbox[0] + c * grid.stepM;
      const px = boxCx + (wxLeft - cx) * mmPerM;
      bucketRects[bucketIndexForHours(h)].push([px, py]);
    }
  }

  for (let b = 0; b < SUN_HOUR_BUCKETS.length; b++) {
    const rects = bucketRects[b];
    if (rects.length === 0) continue;
    painter.setFill(SUN_HOUR_BUCKETS[b].hex, 0.88);
    painter.beginPath();
    for (const [px, py] of rects) {
      painter.rect(px, py, cellMm + 0.04, cellMm + 0.04);
    }
    painter.fill('nonzero');
  }

  // Crisp 5 h threshold contour lines between < 5 h and >= 5 h open cells
  const thr = grid.thresholdHours;
  painter.setStroke('#9A4A2C', 0.32, 0.95);
  painter.setDash([]);
  painter.beginPath();
  for (let r = 0; r < grid.rows; r++) {
    const wyBot = grid.bbox[1] + r * grid.stepM;
    const wyTop = wyBot + grid.stepM;
    const pyTop = boxCy - (wyTop - cy) * mmPerM;
    const pyBot = boxCy - (wyBot - cy) * mmPerM;
    for (let c = 0; c < grid.cols; c++) {
      const h = grid.cells[r * grid.cols + c];
      if (h < 0) continue;
      const above = h >= thr - 1e-4;
      const wxLeft = grid.bbox[0] + c * grid.stepM;
      const pxLeft = boxCx + (wxLeft - cx) * mmPerM;
      const pxRight = pxLeft + cellMm;

      if (c + 1 < grid.cols) {
        const hR = grid.cells[r * grid.cols + (c + 1)];
        if (hR >= 0 && (hR >= thr - 1e-4) !== above) {
          painter.moveTo(pxRight, pyTop);
          painter.lineTo(pxRight, pyBot);
        }
      }
      if (r + 1 < grid.rows) {
        const hU = grid.cells[(r + 1) * grid.cols + c];
        if (hU >= 0 && (hU >= thr - 1e-4) !== above) {
          painter.moveTo(pxLeft, pyTop);
          painter.lineTo(pxRight, pyTop);
        }
      }
    }
  }
  painter.stroke();

  // Existing buildings
  for (const bf of gkBuildFeats) {
    painter.setFill('#D6D3CD', 0.95);
    painter.setStroke('#6B7280', 0.22, 1.0);
    painter.setDash([]);
    for (const poly of sanitizeGeometryPolygons2D(bf.geometry)) {
      if (!polyOverlapsBounds(poly, mapWorldBounds)) continue;
      tracePolygonRings(painter, toPaperPoly(poly, cx, cy, mapBox, mmPerM));
      painter.fill('evenodd');
      painter.stroke();
    }
  }

  // Proposed above-ground footprints (strictly exclude `under_mark`)
  for (const f of envelope.features) {
    const pt = String(f.properties.part_type ?? 'facade');
    if (pt !== 'facade' && pt !== 'korsmark_accessory') continue;
    painter.setFill('#F9E9D2', 0.85);
    painter.setStroke('#2B1A12', 0.3, 1.0);
    painter.setDash([]);
    for (const poly of sanitizeGeometryPolygons2D(f.geometry)) {
      tracePolygonRings(painter, toPaperPoly(poly, cx, cy, mapBox, mmPerM));
      painter.fill('evenodd');
      painter.stroke();
    }
  }

  // Planomrade border
  painter.setStroke('#1E2429', 0.38, 1.0);
  painter.setDash([2.4, 1.0]);
  for (const poly of planOuterPolys) {
    tracePolygonRings(painter, toPaperPoly(poly, cx, cy, mapBox, mmPerM));
    painter.stroke();
  }
  painter.restore();

  // Map frame
  painter.save();
  painter.setStroke('#CBD5E1', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(m, mapTop, mapW, mapH);
  painter.stroke();

  // Footer strip: Legend + Boverket >= 5h KPIs + Scalebar + North arrow
  const footY = pageH - m - footerH + 2.5;
  painter.setStroke('#CBD5E1', 0.3, 1.0);
  painter.beginPath();
  painter.moveTo(m, footY - 1.2);
  painter.lineTo(pageW - m, footY - 1.2);
  painter.stroke();

  let lx = m;
  for (const b of SUN_HOUR_BUCKETS) {
    painter.setFill(b.hex, 0.92);
    painter.setStroke('#475569', 0.18, 1.0);
    painter.beginPath();
    painter.rect(lx, footY + 0.5, 4.6, 2.8);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFont(6.1, { bold: false, family: 'Arimo' });
    painter.drawText(b.label, lx + 5.6, footY + 1.9, {
      align: 'left',
      baseline: 'middle',
      colorHex: '#1E2429',
    });
    lx += 22.5;
  }

  // 5h contour swatch
  painter.setStroke('#9A4A2C', 0.45, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(lx, footY + 1.9);
  painter.lineTo(lx + 5.0, footY + 1.9);
  painter.stroke();
  painter.setFont(6.1, { bold: true, family: 'Arimo' });
  painter.drawText(`${formateraHogst(thr, 1)} h-gr\u00e4ns`, lx + 6.0, footY + 1.9, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#9A4A2C',
  });

  const kpiTxt =
    `Friyta: ${formatera(grid.openAreaM2, 0)} m\u00b2 \u00b7 ` +
    `\u2265 ${formateraHogst(thr, 1)} h sol: ${formatera(grid.areaGe5hM2, 0)} m\u00b2 (${formatera(grid.shareGe5hPct, 1)} %) \u00b7 ` +
    `Boverkets riktv\u00e4rde f\u00f6r bostads-/f\u00f6rskoleg\u00e5rd: minst 5 h direkt solljus.`;
  painter.setFont(6.4, { bold: true, family: 'Arimo' });
  painter.drawText(kpiTxt, m, footY + 6.5, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  painter.setFont(6.0, { bold: false, family: 'Arimo' });
  painter.drawText(
    'K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen \u00b7 Illustration \u2013 ej juridiskt bindande.',
    m,
    footY + 11.2,
    {
      align: 'left',
      baseline: 'top',
      colorHex: '#64748B',
    },
  );

  drawCompactNorthArrow(painter, pageW - m - 8.0, footY + 0.5, 13.0);
  drawCompactScalebar(
    painter,
    pageW - m - 60.0,
    footY + 1.0,
    sbkScalebarLengthM(mapScale),
    mapScale,
  );
  painter.restore();

  return grid;
}

export function renderSunHoursSheetToCanvas(
  canvas: HTMLCanvasElement,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  pxPerMm = 2.5,
  options: SunHoursSheetOptions = {},
): SunHoursGridResult | null {
  const [pageW, pageH] = pageDimensionsMm(config);
  canvas.width = Math.max(120, Math.round(pageW * pxPerMm));
  canvas.height = Math.max(100, Math.round(pageH * pxPerMm));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const backend = new CanvasBackend(ctx, pxPerMm);
  return renderSunHoursSheetToPainter(backend, project, grundkartaLayers, config, options);
}

export async function exportSunHoursPdfBytes(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  options: SunHoursSheetOptions = {},
): Promise<Uint8Array> {
  const [pageW, pageH] = pageDimensionsMm(config);
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(`${project.metadata?.plannamn || 'Detaljplan'} \u2014 Soltimmeskarta`);
  doc.setProducer('Planverktyget (pdf-lib)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    `Soltimmeskarta (svensk tid), ${config.pageFormat} ${config.orientation}. K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);

  renderSunHoursSheetToPainter(backend, project, grundkartaLayers, config, options);
  backend.flush();
  return doc.save();
}
