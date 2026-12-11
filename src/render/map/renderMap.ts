import {
  NEUTRAL_PROFILE_ID,
  getProfile,
  gridIntervalM,
  resolveFillColor,
  SBK_DASH_MM,
} from '../../engine';
import type { MapPainter } from '../mapPainter';
import {
  drawCrossMarker,
  drawEgenskapslinjeSymbol,
  drawHeightPointMarker,
  drawKorsmarkPattern,
  drawPrickmarkPattern,
  drawRingmarkPattern,
  drawUndermarkPattern,
  tracePolygonRings,
  tracePolyline,
  type PaperPoint,
} from '../symbols';
import {
  drawSecondaryEgenskapsPolylines,
  resolveCanonicalBoundaryPolylines,
  strokeBoundaryPolylines,
} from './boundaries';
import { renderCadOverlayToPainter } from './cadOverlay';
import {
  bboxesOverlap,
  canonicalPaperLineKey,
  computeGeometryWorldBBox,
  computePlanBounds,
  formatLineSymbolLabel,
  lineMidpointAndAngle,
  offsetPaperPolyline,
  paperPolyBBox,
  propStr,
  toPaperLines,
  toPaperPoints,
  toPaperPolygons,
  visibleWorldExtent,
  worldToPaperMm,
} from './geometry';
import { renderGrundkarta } from './grundkarta';
import { computePlacedPlanLabels } from './planLabels';
import type { MapRenderInput, MapViewport } from './types';

export function renderMapToPainter(
  painter: MapPainter,
  data: MapRenderInput,
  vp: MapViewport,
): void {
  const profileId = data.profileId ?? NEUTRAL_PROFILE_ID;
  const profile = getProfile(profileId);
  const isSbk = String(profile.layoutStyle['cartography'] ?? '').toLowerCase() === 'sbk';
  const [mx, my, mw, mh] = vp.boxMm;
  const fs = vp.fs ?? 1.0;
  const visExtent = visibleWorldExtent(vp);
  const originPaper = worldToPaperMm(
    vp.originE ?? vp.centerE,
    vp.originN ?? vp.centerN,
    vp,
  );

  painter.save();
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.clip('nonzero');

  // White paper background
  if (!data.skipBackground) {
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(mx, my, mw, mh);
    painter.fill('nonzero');
  }

  // 1. Grundkarta (underneath fills)
  if (!data.skipGrundkarta) {
    renderGrundkarta(
      painter,
      data.grundkartaLayers,
      visExtent,
      vp,
      data.showGrundkartaLabels !== false,
    );
  }

  // 2. anvandningsomrade fills with multiply blend
  painter.save();
  painter.setBlendMultiply(true);
  for (const feat of data.planLayers.anvandningsomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const primar = propStr(p.primar_beteckning).trim();
    const farg = propStr(p.farg_namn).trim();
    const spec = resolveFillColor(farg || null, primar, profileId);

    const polys = toPaperPolygons(feat.geometry, vp);
    painter.setFill(spec.hexFill, spec.opacity);
    for (const poly of polys) {
      tracePolygonRings(painter, poly);
      painter.fill('evenodd');
    }
  }
  painter.setBlendMultiply(false);
  painter.restore();

  // 3. egenskapsomrade hatches (underneath boundary strokes)
  for (const feat of data.planLayers.egenskapsomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const polys = toPaperPolygons(feat.geometry, vp);

    for (const poly of polys) {
      const pb = paperPolyBBox(poly);
      if (sym === 'prickmark') {
        drawPrickmarkPattern(painter, poly, pb, originPaper);
      } else if (sym === 'korsmark') {
        drawKorsmarkPattern(painter, poly, pb, originPaper);
      } else if (sym === 'ringmark') {
        drawRingmarkPattern(painter, poly, pb, originPaper);
      } else if (sym === 'under_mark' || sym === 'undermark' || sym === 'byggnadsverk_under_mark') {
        drawUndermarkPattern(painter, poly, pb);
      }
    }
  }

  // 4. Deduplicated & priority-ordered boundary lines:
  //    sekundar_egenskapsgrans < egenskapsgrans < anvandningsgrans < planomradesgrans (section 7 ON TOP)
  const boundaries = resolveCanonicalBoundaryPolylines(data.planLayers, vp, visExtent);

  const egStyle = profile.boundaryStyles['egenskapsgrans'];
  const secStyle = profile.boundaryStyles['sekundar_egenskapsgrans'];
  const egWidth = egStyle?.width_mm ?? 0.3;
  const egColor = egStyle?.color ?? '#000000';
  const egPattern = (egStyle?.pattern ?? 'dash').toLowerCase();
  const secWidth = secStyle?.width_mm ?? 0.3;
  const secColor = secStyle?.color ?? '#000000';

  drawSecondaryEgenskapsPolylines(
    painter,
    boundaries.sekundar_egenskapsgrans,
    secWidth,
    secColor,
  );
  strokeBoundaryPolylines(
    painter,
    boundaries.egenskapsgrans,
    egColor,
    egWidth,
    SBK_DASH_MM[egPattern] ?? SBK_DASH_MM.dash,
    'butt',
  );

  const anvStyle = profile.boundaryStyles['anvandningsgrans'];
  const anvWidth = anvStyle?.width_mm ?? 0.35;
  const anvColor = anvStyle?.color ?? '#000000';
  const anvPattern = (anvStyle?.pattern ?? 'dashdot').toLowerCase();
  strokeBoundaryPolylines(
    painter,
    boundaries.anvandningsgrans,
    anvColor,
    anvWidth,
    SBK_DASH_MM[anvPattern] ?? SBK_DASH_MM.dashdot,
    'butt',
  );

  // 5. administrativ_bestammelse (spatial)
  const admStyle = profile.boundaryStyles['administrativ_grans'];
  painter.save();
  painter.setStroke(admStyle?.color ?? '#000000', admStyle?.width_mm ?? 0.45, 1.0);
  painter.setDash(SBK_DASH_MM[admStyle?.pattern ?? 'dashdotdot'] ?? SBK_DASH_MM.dashdotdot);
  painter.setLineCap('butt');
  for (const feat of data.planLayers.administrativ_bestammelse) {
    if (!feat.geometry) continue;
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    for (const poly of toPaperPolygons(feat.geometry, vp)) {
      tracePolygonRings(painter, poly);
      painter.stroke();
    }
    for (const line of toPaperLines(feat.geometry, vp)) {
      tracePolyline(painter, line);
      painter.stroke();
      const lbl = propStr(feat.properties.beteckning).trim() || propStr(feat.properties.anteckning).trim();
      if (lbl) {
        const mid = lineMidpointAndAngle(line);
        if (mid && mid.lengthMm >= 6) {
          painter.save();
          painter.translate(mid.x, mid.y);
          painter.rotate(mid.angleRad);
          painter.setFont(7.2, { bold: true, family: 'Arimo' });
          painter.drawText(lbl, 0, -1.3, {
            align: 'center',
            baseline: 'bottom',
            colorHex: '#000000',
            haloColorHex: '#FFFFFF',
            haloWidthMm: 0.7,
          });
          painter.restore();
        }
      }
    }
  }
  painter.restore();

  // 6. egenskapslinje (supports stacked/combined provisions along the same edge)
  const lineGroups = new Map<
    string,
    Array<{ readonly line: PaperPoint[]; readonly sym: string; readonly label: string }>
  >();
  for (const feat of data.planLayers.egenskapslinje) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const sym = propStr(feat.properties.symbol_typ);
    const label = formatLineSymbolLabel(feat.properties);
    for (const line of toPaperLines(feat.geometry, vp)) {
      if (line.length < 2) continue;
      const key = canonicalPaperLineKey(line);
      const list = lineGroups.get(key) ?? [];
      list.push({ line, sym, label });
      lineGroups.set(key, list);
    }
  }
  for (const group of lineGroups.values()) {
    if (group.length === 1) {
      drawEgenskapslinjeSymbol(painter, group[0].line, group[0].sym);
      continue;
    }
    const labels: string[] = [];
    const seenLabels = new Set<string>();
    group.forEach((item, idx) => {
      const offsetMm = (idx - (group.length - 1) * 0.5) * 1.4;
      const shifted = offsetPaperPolyline(item.line, offsetMm);
      drawEgenskapslinjeSymbol(painter, shifted, item.sym);
      if (item.label && !seenLabels.has(item.label)) {
        seenLabels.add(item.label);
        labels.push(item.label);
      }
    });
    const mid = lineMidpointAndAngle(group[0].line);
    if (mid && mid.lengthMm >= 6 && labels.length > 0) {
      painter.save();
      painter.translate(mid.x, mid.y);
      painter.rotate(mid.angleRad);
      painter.setFont(7.0, { bold: true, family: 'Arimo' });
      painter.drawText(labels.join(' + '), 0, -2.0, {
        align: 'center',
        baseline: 'bottom',
        colorHex: '#111827',
        haloColorHex: '#FFFFFF',
        haloWidthMm: 0.8,
      });
      painter.restore();
    }
  }

  // 7. planomrade border ON TOP
  const planStyle = profile.boundaryStyles['planomrade'];
  const planWidth = planStyle?.width_mm ?? 0.7;
  if (!isSbk && planStyle?.halo_width_mm && (planStyle.halo_alpha ?? 0) > 0) {
    for (const feat of data.planLayers.planomrade) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const polys = toPaperPolygons(feat.geometry, vp);
      painter.save();
      painter.setStroke(
        planStyle.halo_color ?? '#888888',
        planStyle.halo_width_mm,
        planStyle.halo_alpha ?? 0.45,
      );
      painter.setDash([]);
      painter.setLineJoin('round');
      for (const poly of polys) {
        tracePolygonRings(painter, poly);
        painter.stroke();
      }
      painter.restore();
    }
  }
  const planDash = isSbk ? [] : (SBK_DASH_MM[planStyle?.pattern ?? 'solid'] ?? []);
  strokeBoundaryPolylines(
    painter,
    boundaries.planomradesgrans,
    planStyle?.color ?? '#000000',
    planWidth,
    planDash,
    planDash.length === 0 ? 'square' : 'butt',
  );

  // 8. egenskapspunkt markers
  for (const feat of data.planLayers.egenskapspunkt) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const p = feat.properties;
    const sym = propStr(p.symbol_typ).trim().toLowerCase();
    const pts = toPaperPoints(feat.geometry, vp);

    for (const [px, py] of pts) {
      if (sym === 'hojd_rh2000') {
        drawHeightPointMarker(painter, px, py);
      } else {
        painter.save();
        painter.setFill('#9FD18B', 0.85);
        painter.setStroke('#000000', 0.25, 1.0);
        painter.beginPath();
        painter.arc(px, py, 1.2, 0, Math.PI * 2);
        painter.fill('nonzero');
        painter.stroke();
        painter.restore();
      }
    }
  }

  // 9. Plan Labels (anvandningsomrade, egenskapsomrade & egenskapspunkt)
  if (data.showPlanLabels !== false) {
    const placedLabels = computePlacedPlanLabels(data, vp);
    for (const lbl of placedLabels) {
      painter.setFont(lbl.fontPt, { bold: lbl.bold, family: 'Arimo' });
      painter.drawText(lbl.text, lbl.paperX, lbl.paperY, {
        align: lbl.align,
        baseline: lbl.baseline,
        colorHex: '#000000',
        haloColorHex: '#FFFFFF',
        haloWidthMm: lbl.haloWidthMm,
      });
    }
  }

  // 10. Coordinate grid crosses & N=/E= labels
  if (data.showGrid !== false) {
    const step = gridIntervalM(vp.scale, profileId);
    const [vMinE, vMinN, vMaxE, vMaxN] = visExtent;
    const gx0 = Math.ceil(vMinE / step) * step;
    const gy0 = Math.ceil(vMinN / step) * step;
    const halfArm = 1.3 * fs;
    const planBounds = computePlanBounds(data.planLayers);

    let bestCross: { score: number; gx: number; gy: number; lx: number; ly: number } | null =
      null;

    // Guard against huge grid counts when zoomed far out
    const countX = Math.floor((vMaxE - gx0) / step) + 1;
    const countY = Math.floor((vMaxN - gy0) / step) + 1;
    if (countX <= 40 && countY <= 40) {
      for (let gx = gx0; gx <= vMaxE; gx += step) {
        for (let gy = gy0; gy <= vMaxN; gy += step) {
          const [lx, ly] = worldToPaperMm(gx, gy, vp);
          drawCrossMarker(painter, lx, ly, halfArm, '#5A5A5A', 0.18);

          if (data.showGridLabels !== false && planBounds) {
            const fx = (lx - mx) / mw;
            const fy = (ly - my) / mh;
            const insidePlan =
              gx >= planBounds[0] - 8 &&
              gx <= planBounds[2] + 8 &&
              gy >= planBounds[1] - 8 &&
              gy <= planBounds[3] + 8;
            if (fx > 0.04 && fx < 0.92 && fy > 0.04 && fy < 0.94 && !insidePlan) {
              const score = Math.abs(fx - 0.62) + Math.abs(fy - 0.3);
              if (!bestCross || score < bestCross.score) {
                bestCross = { score, gx, gy, lx, ly };
              }
            }
          }
        }
      }

      if (bestCross) {
        painter.setFont(8.5 * fs, { bold: false, family: 'Arimo' });
        painter.drawText(`N=${Math.round(bestCross.gy)}`, bestCross.lx + 2.0, bestCross.ly - 1.0, {
          align: 'left',
          baseline: 'bottom',
          colorHex: '#3C3C3C',
        });
        painter.save();
        painter.translate(bestCross.lx - 1.0, bestCross.ly - 2.0);
        painter.rotate(-Math.PI * 0.5);
        painter.drawText(`E=${Math.round(bestCross.gx)}`, 0, 0, {
          align: 'left',
          baseline: 'bottom',
          colorHex: '#3C3C3C',
        });
        painter.restore();
      }
    }
  }

  if (data.cadOverlay) {
    renderCadOverlayToPainter(painter, data.cadOverlay, vp);
  }

  painter.restore();
}
