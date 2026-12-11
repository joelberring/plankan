/**
 * Vector Solstudie (Solar & Vector Shadow Study) Canvas 2D & PDF exporter.
 *
 * Draws a uniform-scale matrix of dates (rows) x times (columns) with:
 * - Gray existing building shadows (`Befintlig skugga`)
 * - 50% opacity violet additional shadows (`Tillkommande skugga`)
 * - "Sol under horisonten" notice when solar altitude <= 0°
 * - Cell captions `"Kl HH:MM · Solhöjd X,X° · Azimut Y,Y°"` using Swedish decimals (`tal.ts`)
 * - SBK-style header, titleblock, north arrow, scalebar, legend & conditions note.
 */

import { PDFDocument } from 'pdf-lib';
import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  build3dEnvelope,
  computePlanCentroid,
  computePlanRawBounds,
  computeSolarPositionFromLatLonStockholm,
  computeVectorShadows,
  extractGkBuildingFeatures,
  formatera,
  formateraHogst,
  formatHourMinute,
  getProfile,
  pageDimensionsMm,
  prepareShadowScene,
  sanitizeGeometryPolygons2D,
  sbkScalebarLengthM,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  type BBox2D,
  type EngineFeature,
  type ExistingBuildingSpec,
  type PlanProject,
  type ShadowOverrides,
  type SheetLayoutConfig,
} from '../engine';
import {
  computeSunHoursGrid,
  type SunHoursGridResult,
} from '../engine/sunHours';
import { CanvasBackend } from '../render/canvasBackend';
import type { MapPainter } from '../render/mapPainter';
import type { GrundkartaLayerRenderItem } from '../render/mapView';
import { embedArimoFontSet, PdfBackend, PT_PER_MM } from '../render/pdfBackend';
import { tracePolygonRings, tracePolyline, type PaperPoint, type PaperPolygon } from '../render/symbols';

export interface SolstudieSheetOptions {
  readonly dates?: readonly string[];
  readonly hours?: readonly (number | string)[];
  readonly overrides?: ShadowOverrides;
}

const DEFAULT_SOL_DATES: readonly string[] = SOL_DATE_PRESETS
  .filter((p) => p.defaultEnabled)
  .map((p) => p.dateIso);

function formatDateRowLabel(dateIso: string): string {
  const preset = SOL_DATE_PRESETS.find((p) => p.dateIso === dateIso);
  if (preset) return preset.shortLabel;
  return dateIso;
}

function worldPolylineOverlaps(
  pts: readonly (readonly [number, number])[],
  bounds: BBox2D,
  pad = 2.0,
): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return !(
    maxX + pad < bounds[0] ||
    minX - pad > bounds[2] ||
    maxY + pad < bounds[1] ||
    minY - pad > bounds[3]
  );
}

function polyOverlapsBounds(poly: PcPolygon, bounds: BBox2D, pad = 2.0): boolean {
  const outer = poly[0];
  if (!outer || outer.length < 4) return false;
  return worldPolylineOverlaps(outer, bounds, pad);
}

function extractSanitizedContext(
  gkLayers: readonly GrundkartaLayerRenderItem[],
  bounds: BBox2D,
): { polys: PcPolygon[]; lines: Array<Array<readonly [number, number]>> } {
  const polys: PcPolygon[] = [];
  const lines: Array<Array<readonly [number, number]>> = [];
  for (const gkl of gkLayers) {
    if (!gkl.visible || (gkl.tableName !== 'gk_fastighetsgranser' && gkl.tableName !== 'gk_vagmittlinjer')) {
      continue;
    }
    for (const f of gkl.features) {
      for (const poly of sanitizeGeometryPolygons2D(f.geometry)) {
        if (polyOverlapsBounds(poly, bounds)) polys.push(poly);
      }
      const geom = f.geometry;
      if (geom?.type === 'LineString') {
        const pts = geom.coordinates
          .filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
          .map(([wx, wy]): readonly [number, number] => [wx, wy]);
        if (pts.length >= 2 && worldPolylineOverlaps(pts, bounds)) lines.push(pts);
      } else if (geom?.type === 'MultiLineString') {
        for (const ln of geom.coordinates) {
          const pts = ln
            .filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
            .map(([wx, wy]): readonly [number, number] => [wx, wy]);
          if (pts.length >= 2 && worldPolylineOverlaps(pts, bounds)) lines.push(pts);
        }
      }
    }
  }
  return { polys, lines };
}

function toPaperPoly(
  poly: PcPolygon,
  cx: number,
  cy: number,
  box: readonly [number, number, number, number],
  mmPerM: number,
): PaperPolygon {
  const boxCx = box[0] + box[2] * 0.5;
  const boxCy = box[1] + box[3] * 0.5;
  return poly.map((ring) =>
    ring.map(([wx, wy]): PaperPoint => [
      boxCx + (wx - cx) * mmPerM,
      boxCy - (wy - cy) * mmPerM,
    ]),
  );
}

function resolveUniformCellScale(
  planBounds: readonly [number, number, number, number],
  cellWMm: number,
  cellHMm: number,
): number {
  const spanW = Math.max(20.0, planBounds[2] - planBounds[0]);
  const spanH = Math.max(20.0, planBounds[3] - planBounds[1]);
  // Leave ~45% extra breathing room around plan for long shadows
  const targetSpanW = spanW * 1.55;
  const targetSpanH = spanH * 1.55;
  const minScale = Math.max(
    (targetSpanW * 1000.0) / Math.max(10.0, cellWMm),
    (targetSpanH * 1000.0) / Math.max(10.0, cellHMm),
  );
  const candidates = [200, 400, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000];
  for (const s of candidates) {
    if (s >= minScale) return s;
  }
  return Math.ceil(minScale / 500) * 500;
}

function drawCompactNorthArrow(painter: MapPainter, x: number, y: number, h: number): void {
  const w = h * 0.55;
  const cx = x + w * 0.5;
  painter.save();
  painter.setStroke('#1E2429', 0.3, 1.0);
  painter.setDash([]);
  painter.setFont(5.8, { bold: true, family: 'Arimo' });
  painter.drawText('N', cx, y, { align: 'center', baseline: 'top', colorHex: '#1E2429' });
  const top = y + 2.8;
  const bot = y + h;
  painter.beginPath();
  painter.moveTo(cx, top);
  painter.lineTo(cx, bot);
  painter.moveTo(cx - 1.0, top + 2.0);
  painter.lineTo(cx, top);
  painter.lineTo(cx + 1.0, top + 2.0);
  painter.stroke();
  painter.restore();
}

function drawCompactScalebar(
  painter: MapPainter,
  x: number,
  y: number,
  lengthM: number,
  scale: number,
): void {
  const barMm = Math.min(48.0, (lengthM * 1000.0) / Math.max(1, scale));
  const effLenM = (barMm * Math.max(1, scale)) / 1000.0;
  const segMm = barMm / 4.0;
  painter.save();
  painter.setFont(5.8, { bold: false, family: 'Arimo' });
  painter.drawText(`Skala 1:${scale}`, x, y, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  const by = y + 3.2;
  painter.setStroke('#1E2429', 0.22, 1.0);
  painter.setDash([]);
  for (let i = 0; i < 4; i++) {
    painter.setFill(i % 2 === 0 ? '#1E2429' : '#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(x + i * segMm, by, segMm, 1.6);
    painter.fill('nonzero');
    painter.stroke();
  }
  painter.drawText(`0`, x, by + 2.1, { align: 'left', baseline: 'top', colorHex: '#4A5056' });
  painter.drawText(`${Math.round(effLenM)} m`, x + barMm, by + 2.1, {
    align: 'right',
    baseline: 'top',
    colorHex: '#4A5056',
  });
  painter.restore();
}

export function renderSolstudieSheetToPainter(
  painter: MapPainter,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  options: SolstudieSheetOptions = {},
): void {
  const dates = (options.dates && options.dates.length > 0 ? options.dates : DEFAULT_SOL_DATES).slice(0, 6);
  const hours = (options.hours && options.hours.length > 0 ? options.hours : SOL_DEFAULT_HOURS).slice(0, 6);
  const overrides = options.overrides ?? {};

  const [pageW, pageH] = pageDimensionsMm(config);
  const m = Math.min(pageW, pageH) <= 310 ? 8.0 : 10.0;
  const headerH = 14.0;
  const footerH = 22.0;
  const rowLabelW = 16.0;
  const cellGap = 3.0;
  const capH = 4.6;

  const profile = getProfile(config.profileId);
  const meta = project.metadata;
  const crs = meta?.crs_plan || project.crs || 'EPSG:3011';
  const kommun =
    meta?.kommunnamn ||
    String(profile.layoutStyle['authority_name'] ?? profile.authorityName ?? 'Kommun');
  const dept = String(
    profile.layoutStyle['department_name'] ?? profile.departmentName ?? 'Stadsbyggnadskontoret',
  );

  const byggrattFeats: readonly EngineFeature[] =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;
  const gkBuildFeats = extractGkBuildingFeatures(grundkartaLayers, project.layers);

  const rawBounds = computePlanRawBounds(project.layers) ?? [142330, 6582345, 142470, 6582455];
  const centroid = computePlanCentroid(project.layers, crs);
  const planOuterPolys = project.layers.planomrade.flatMap((f) => sanitizeGeometryPolygons2D(f.geometry));

  // Page white fill
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.beginPath();
  painter.rect(0, 0, pageW, pageH);
  painter.fill('nonzero');
  painter.restore();

  // Header band
  painter.save();
  painter.setFont(7.8, { bold: true, family: 'Arimo' });
  painter.drawText('SOLSTUDIE \u00b7 VIKTIGASTE TIDPUNKTER', m, m, {
    align: 'left',
    baseline: 'top',
    colorHex: profile.accentColor,
  });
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
  const dnr = meta?.diarienummer || '—';
  const skede = meta?.skede || 'Samr\u00e5d';
  painter.drawText(`${skede} \u00b7 Dnr ${dnr} \u00b7 ${crs}`, pageW - m, m + 5.0, {
    align: 'right',
    baseline: 'top',
    colorHex: '#4A5056',
  });

  const gridTop = m + headerH;
  painter.setStroke(profile.accentColor, 0.45, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(m, gridTop - 2.0);
  painter.lineTo(pageW - m, gridTop - 2.0);
  painter.stroke();
  painter.restore();

  // Compute grid cell boxes
  const gridLeft = m + rowLabelW;
  const gridW = pageW - m - gridLeft;
  const gridH = pageH - m - footerH - gridTop;

  const nRows = Math.max(1, dates.length);
  const nCols = Math.max(1, hours.length);
  const cellW = (gridW - (nCols - 1) * cellGap) / nCols;
  const cellTotalH = (gridH - (nRows - 1) * cellGap) / nRows;
  const cellMapH = Math.max(12.0, cellTotalH - capH);

  const cellScale = resolveUniformCellScale(rawBounds, cellW, cellMapH);
  const mmPerM = 1000.0 / Math.max(1, cellScale);

  const halfCellWorldW = (cellW * 0.5) / mmPerM;
  const halfCellWorldH = (cellMapH * 0.5) / mmPerM;
  const cellWorldBounds: BBox2D = [
    centroid.easting - halfCellWorldW,
    centroid.northing - halfCellWorldH,
    centroid.easting + halfCellWorldW,
    centroid.northing + halfCellWorldH,
  ];
  const preparedScene = prepareShadowScene({
    byggrattFeatures: byggrattFeats,
    existingBuildingFeatures: gkBuildFeats,
    overrides,
  });
  const visibleExistingBuildings: ExistingBuildingSpec[] = [];
  for (let i = 0; i < preparedScene.existingBuildings.length; i++) {
    const bb = preparedScene.existingBboxes[i];
    if (
      bb &&
      !(
        bb[2] + 2.0 < cellWorldBounds[0] ||
        bb[0] - 2.0 > cellWorldBounds[2] ||
        bb[3] + 2.0 < cellWorldBounds[1] ||
        bb[1] - 2.0 > cellWorldBounds[3]
      )
    ) {
      visibleExistingBuildings.push(preparedScene.existingBuildings[i]);
    }
  }
  const gkContext = extractSanitizedContext(grundkartaLayers, cellWorldBounds);

  // Render matrix: rows = dates, cols = times
  for (let r = 0; r < dates.length; r++) {
    const dateIso = dates[r];
    const rowY = gridTop + r * (cellTotalH + cellGap);

    // Date label on left
    painter.save();
    painter.setFont(7.6, { bold: true, family: 'Arimo' });
    painter.drawText(formatDateRowLabel(dateIso), m + 1.0, rowY + cellMapH * 0.5 - 1.5, {
      align: 'left',
      baseline: 'middle',
      colorHex: '#1E2429',
    });
    painter.setFont(5.8, { bold: false, family: 'Arimo' });
    painter.drawText(dateIso, m + 1.0, rowY + cellMapH * 0.5 + 2.4, {
      align: 'left',
      baseline: 'middle',
      colorHex: '#64748B',
    });
    painter.restore();

    for (let c = 0; c < hours.length; c++) {
      const hourSpec = hours[c];
      const cellX = gridLeft + c * (cellW + cellGap);
      const cellBox: readonly [number, number, number, number] = [cellX, rowY, cellW, cellMapH];
      const hm = formatHourMinute(hourSpec);

      const solarPos = computeSolarPositionFromLatLonStockholm(
        dateIso,
        hm.label,
        centroid.latDeg,
        centroid.lonDeg,
        false,
      );
      const shadowRes = computeVectorShadows(
        {
          byggrattFeatures: byggrattFeats,
          existingBuildingFeatures: gkBuildFeats,
          overrides,
          cullBounds: cellWorldBounds,
          prepared: preparedScene,
        },
        solarPos,
      );

      // Cell map body
      painter.save();
      painter.beginPath();
      painter.rect(cellX, rowY, cellW, cellMapH);
      painter.clip('nonzero');

      painter.setFill('#FAFAF8', 1.0);
      painter.beginPath();
      painter.rect(cellX, rowY, cellW, cellMapH);
      painter.fill('nonzero');

      // Muted Grundkarta parcels/roads (pre-culled to cell viewport)
      painter.setStroke('#E2E0D8', 0.14, 0.85);
      painter.setDash([]);
      for (const poly of gkContext.polys) {
        tracePolygonRings(painter, toPaperPoly(poly, centroid.easting, centroid.northing, cellBox, mmPerM));
        painter.stroke();
      }
      for (const ln of gkContext.lines) {
        const pts: PaperPoint[] = ln.map(([wx, wy]): PaperPoint => [
          cellBox[0] + cellBox[2] * 0.5 + (wx - centroid.easting) * mmPerM,
          cellBox[1] + cellBox[3] * 0.5 - (wy - centroid.northing) * mmPerM,
        ]);
        tracePolyline(painter, pts);
        painter.stroke();
      }

      // Shadows when sun is above horizon
      if (shadowRes.aboveHorizon) {
        // Gray existing building shadows
        if (shadowRes.existingShadow.length > 0) {
          painter.setFill('#9CA3AF', 0.48);
          for (const poly of shadowRes.existingShadow) {
            tracePolygonRings(
              painter,
              toPaperPoly(poly, centroid.easting, centroid.northing, cellBox, mmPerM),
            );
            painter.fill('evenodd');
          }
        }
        // 50% opacity violet additional shadow ("Tillkommande skugga")
        if (shadowRes.additionalShadow.length > 0) {
          painter.setFill('#7C3AED', 0.5);
          for (const poly of shadowRes.additionalShadow) {
            tracePolygonRings(
              painter,
              toPaperPoly(poly, centroid.easting, centroid.northing, cellBox, mmPerM),
            );
            painter.fill('evenodd');
          }
        }
      }

      // Existing buildings (pre-culled to cell viewport)
      for (const b of visibleExistingBuildings) {
        if (b.demolished) {
          painter.setStroke('#94A3B8', 0.18, 0.75);
          painter.setDash([1.1, 0.8]);
          for (const poly of b.polygons) {
            tracePolygonRings(
              painter,
              toPaperPoly(poly, centroid.easting, centroid.northing, cellBox, mmPerM),
            );
            painter.stroke();
          }
        } else {
          painter.setFill('#D6D3CD', 0.92);
          painter.setStroke('#6B7280', 0.2, 1.0);
          painter.setDash([]);
          for (const poly of b.polygons) {
            tracePolygonRings(
              painter,
              toPaperPoly(poly, centroid.easting, centroid.northing, cellBox, mmPerM),
            );
            painter.fill('evenodd');
            painter.stroke();
          }
        }
      }

      // Proposed byggratt_3d footprints
      if (shadowRes.proposedFootprints.length > 0) {
        painter.setFill('#FDE68A', 0.65);
        painter.setStroke('#B45309', 0.28, 1.0);
        painter.setDash([]);
        for (const poly of shadowRes.proposedFootprints) {
          tracePolygonRings(
            painter,
            toPaperPoly(poly, centroid.easting, centroid.northing, cellBox, mmPerM),
          );
          painter.fill('evenodd');
          painter.stroke();
        }
      }

      // Planomrade border
      painter.setStroke('#1E2429', 0.3, 0.9);
      painter.setDash([2.4, 1.0]);
      for (const poly of planOuterPolys) {
        tracePolygonRings(
          painter,
          toPaperPoly(poly, centroid.easting, centroid.northing, cellBox, mmPerM),
        );
        painter.stroke();
      }

      // "Sol under horisonten" notice
      if (!shadowRes.aboveHorizon) {
        painter.setFill('#F1F5F9', 0.78);
        painter.beginPath();
        painter.rect(cellX, rowY, cellW, cellMapH);
        painter.fill('nonzero');

        painter.setFill('#FFFFFF', 0.94);
        painter.setStroke('#94A3B8', 0.22, 1.0);
        painter.setDash([]);
        const boxW = Math.min(cellW - 4.0, 34.0);
        const boxH = 6.0;
        painter.beginPath();
        painter.rect(
          cellX + (cellW - boxW) * 0.5,
          rowY + (cellMapH - boxH) * 0.5,
          boxW,
          boxH,
        );
        painter.fill('nonzero');
        painter.stroke();

        painter.setFont(6.5, { bold: true, family: 'Arimo' });
        painter.drawText(
          'Sol under horisonten',
          cellX + cellW * 0.5,
          rowY + cellMapH * 0.5,
          { align: 'center', baseline: 'middle', colorHex: '#334155' },
        );
      }

      painter.restore();

      // Cell border
      painter.save();
      painter.setStroke('#CBD5E1', 0.22, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.rect(cellX, rowY, cellW, cellMapH);
      painter.stroke();

      // Caption below cell with Swedish decimals via tal.ts
      const altTxt = formatera(solarPos.solhojdGrader, 1);
      const azTxt = formatera(solarPos.azimutGrader, 1);
      const caption = `Kl ${solarPos.localTimeLabel} \u00b7 Solh\u00f6jd ${altTxt}\u00b0 \u00b7 Azimut ${azTxt}\u00b0`;
      painter.setFont(6.0, { bold: false, family: 'Arimo' });
      painter.drawText(caption, cellX + 0.4, rowY + cellMapH + 1.0, {
        align: 'left',
        baseline: 'top',
        colorHex: '#1E2429',
      });
      painter.restore();
    }
  }

  // Footer strip: Legend + Conditions note + Scalebar + North arrow
  const footY = pageH - m - footerH + 2.5;
  painter.save();
  painter.setStroke('#CBD5E1', 0.3, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.moveTo(m, footY - 1.2);
  painter.lineTo(pageW - m, footY - 1.2);
  painter.stroke();

  // Legend swatches horizontally
  const legItems: ReadonlyArray<readonly [string, string, number, string]> = [
    ['Befintlig byggnad', '#D6D3CD', 1.0, '#6B7280'],
    ['Ny byggr\u00e4tt', '#FDE68A', 0.85, '#B45309'],
    ['Befintlig skugga', '#9CA3AF', 0.48, '#6B7280'],
    ['Tillkommande skugga', '#7C3AED', 0.5, '#5B21B6'],
  ];
  let lx = m;
  for (const [lbl, fill, op, stroke] of legItems) {
    painter.setFill(fill, op);
    painter.setStroke(stroke, 0.22, 1.0);
    painter.beginPath();
    painter.rect(lx, footY + 0.6, 5.2, 3.0);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFont(6.4, { bold: false, family: 'Arimo' });
    painter.drawText(lbl, lx + 6.4, footY + 2.1, {
      align: 'left',
      baseline: 'middle',
      colorHex: '#1E2429',
    });
    lx += 36.0;
  }

  // Planomrade legend item
  painter.setStroke('#1E2429', 0.32, 1.0);
  painter.setDash([2.2, 0.9]);
  painter.beginPath();
  painter.moveTo(lx, footY + 2.1);
  painter.lineTo(lx + 6.0, footY + 2.1);
  painter.stroke();
  painter.setDash([]);
  painter.setFont(6.4, { bold: false, family: 'Arimo' });
  painter.drawText('Planomr\u00e5desgr\u00e4ns', lx + 7.2, footY + 2.1, {
    align: 'left',
    baseline: 'middle',
    colorHex: '#1E2429',
  });

  // Explicit conditions note
  const defH = overrides.defaultExistingHeightM ?? 12;
  const defHTxt = formateraHogst(defH, 1);
  const condText = `Villkor: Plan mark, ingen vegetation, svensk tid, befintliga hus utan h\u00f6jd antagna till ${defHTxt} m.`;
  painter.setFont(6.3, { bold: false, family: 'Arimo' });
  painter.drawText(condText, m, footY + 6.8, {
    align: 'left',
    baseline: 'top',
    colorHex: '#475569',
  });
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

  // North arrow & Scalebar on bottom right
  drawCompactNorthArrow(painter, pageW - m - 8.0, footY + 0.5, 13.0);
  drawCompactScalebar(
    painter,
    pageW - m - 60.0,
    footY + 1.0,
    sbkScalebarLengthM(cellScale),
    cellScale,
  );
  painter.restore();
}

export function renderSolstudieSheetToCanvas(
  canvas: HTMLCanvasElement,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  pxPerMm = 2.5,
  options: SolstudieSheetOptions = {},
): void {
  const [pageW, pageH] = pageDimensionsMm(config);
  canvas.width = Math.max(120, Math.round(pageW * pxPerMm));
  canvas.height = Math.max(100, Math.round(pageH * pxPerMm));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const backend = new CanvasBackend(ctx, pxPerMm);
  renderSolstudieSheetToPainter(backend, project, grundkartaLayers, config, options);
}

export async function exportSolstudiePdfBytes(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  options: SolstudieSheetOptions = {},
): Promise<Uint8Array> {
  const [pageW, pageH] = pageDimensionsMm(config);
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setTitle(`${project.metadata?.plannamn || 'Detaljplan'} \u2014 Solstudie`);
  doc.setProducer('Planverktyget (pdf-lib)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    `Solstudie (svensk tid), ${config.pageFormat} ${config.orientation}. K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);

  renderSolstudieSheetToPainter(backend, project, grundkartaLayers, config, options);
  backend.flush();
  return doc.save();
}

export interface SunHoursSheetOptions {
  readonly dateIso?: string;
  readonly startHour?: number;
  readonly endHour?: number;
  readonly stepMinutes?: number;
  readonly gridStepM?: number;
  readonly thresholdHours?: number;
  readonly overrides?: ShadowOverrides;
  readonly precomputedGrid?: SunHoursGridResult;
}

interface SunHourColorBucket {
  readonly label: string;
  readonly hex: string;
  readonly minH: number;
  readonly maxH: number;
}

const SUN_HOUR_BUCKETS: readonly SunHourColorBucket[] = [
  { label: '0\u20132 h', hex: '#3B5882', minH: -0.001, maxH: 2.0 },
  { label: '2\u20133,5 h', hex: '#658CAE', minH: 2.0, maxH: 3.5 },
  { label: '3,5\u20135 h', hex: '#A5AA8C', minH: 3.5, maxH: 5.0 },
  { label: '5\u20136,5 h', hex: '#E3B748', minH: 5.0, maxH: 6.5 },
  { label: '6,5\u20138 h', hex: '#F0CA54', minH: 6.5, maxH: 8.0 },
  { label: '\u2265 8 h', hex: '#FBE57A', minH: 8.0, maxH: 999.0 },
];

function bucketIndexForHours(h: number): number {
  for (let i = 0; i < SUN_HOUR_BUCKETS.length; i++) {
    if (h < SUN_HOUR_BUCKETS[i].maxH) return i;
  }
  return SUN_HOUR_BUCKETS.length - 1;
}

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
