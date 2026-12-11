import {
  NEUTRAL_PROFILE_ID,
  adjustHexLuminance,
  generateIllustrationsplan,
  getIllustrationStyle,
  gridIntervalM,
} from '../../engine';
import type { MapPainter } from '../mapPainter';
import { drawCrossMarker, tracePolygonRings, tracePolyline } from '../symbols';
import {
  bboxesOverlap,
  computeGeometryWorldBBox,
  paperPolyBBox,
  propStr,
  toPaperLines,
  toPaperPoints,
  toPaperPolygons,
  visibleWorldExtent,
  worldToPaperMm,
} from './geometry';
import { renderStyledGrundkarta } from './grundkarta';
import type { MapRenderInput, MapViewport, RenderIllustrationOptions } from './types';

function rgbaTupleToHexAndAlpha(rgbaCsv: string): readonly [string, number] {
  const parts = rgbaCsv.split(',').map((s) => Number(s.trim()));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) {
    return ['#8C8A84', 0.65];
  }
  const toHex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
  const alpha = parts.length >= 4 && Number.isFinite(parts[3]) ? Math.max(0, Math.min(1, parts[3] / 255)) : 0.65;
  return [`#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`, alpha];
}

export function renderIllustrationsplanToPainter(
  painter: MapPainter,
  data: Pick<MapRenderInput, 'planLayers' | 'grundkartaLayers' | 'profileId'>,
  vp: MapViewport,
  styleId = 'arkitekt',
  options: RenderIllustrationOptions = {},
): void {
  const st = getIllustrationStyle(styleId);
  const [mx, my, mw, mh] = vp.boxMm;
  const fs = vp.fs ?? 1.0;
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const visExtent = visibleWorldExtent(vp);

  let ytaFeats = data.planLayers.illustration_yta ?? [];
  let linjeFeats = data.planLayers.illustration_linje ?? [];
  let punktFeats = data.planLayers.illustration_punkt ?? [];
  let rotationByUuid: Readonly<Record<string, number>> = options.rotationByUuid ?? {};

  if (ytaFeats.length === 0 && data.planLayers.anvandningsomrade.length > 0) {
    const synth = generateIllustrationsplan(data.planLayers);
    ytaFeats = synth.illustration_yta;
    linjeFeats = synth.illustration_linje;
    punktFeats = synth.illustration_punkt;
    rotationByUuid = { ...synth.rotationByUuid, ...rotationByUuid };
  }

  painter.save();
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.clip('nonzero');

  // 1. Style paper background
  painter.setFill(st.paper, 1.0);
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.fill('nonzero');

  // 2. Styled Grundkarta
  renderStyledGrundkarta(
    painter,
    data.grundkartaLayers,
    visExtent,
    vp,
    st,
    options.showGrundkartaLabels !== false,
  );

  // 3. illustration_yta
  const [outCol, outW] = st.building_outline;
  const shadowSpec = st.shadow;

  for (const feat of ytaFeats) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const typ = propStr(feat.properties.typ).trim().toLowerCase();
    const rawHex = propStr(feat.properties.farg_hex).trim();
    const polys = toPaperPolygons(feat.geometry, vp);
    if (polys.length === 0) continue;

    let fillHex = st.other[0];
    let strokeHex = st.other[1];
    let strokeW = 0.16;
    let isShadowed = false;
    let isHatch = false;

    if (typ === 'gata_yta') {
      [fillHex, strokeHex] = st.gata;
      strokeW = 0.18;
    } else if (typ === 'trottoar_yta') {
      [fillHex, strokeHex] = st.trottoar;
      strokeW = 0.16;
    } else if (typ === 'gard') {
      [fillHex, strokeHex] = st.gard;
      strokeW = 0.18;
    } else if (typ === 'park_yta') {
      [fillHex, strokeHex] = st.park;
      strokeW = 0.2;
    } else if (typ === 'torg_yta') {
      [fillHex, strokeHex] = st.torg;
      strokeW = 0.2;
    } else if (typ === 'vatten_illustration') {
      [fillHex, strokeHex] = st.vatten;
      strokeW = 0.22;
    } else if (typ === 'komplementbyggnad') {
      fillHex = st.accessory;
      strokeHex = outCol;
      strokeW = Math.max(0.12, outW * 0.85);
      isShadowed = true;
    } else if (typ === 'byggnad_illustration') {
      fillHex = st.use_plan_colors && rawHex ? rawHex : st.building;
      if (st.use_plan_colors && st.roof_lighten > 100) {
        fillHex = adjustHexLuminance(fillHex, (st.roof_lighten - 100) / 100);
      }
      strokeHex = outCol;
      strokeW = outW;
      isShadowed = true;
    } else if (typ === 'takfall_sol' || typ === 'takfall_skugga' || typ === 'tak_parapet') {
      if (st.use_plan_colors && rawHex) {
        fillHex =
          st.roof_lighten > 100
            ? adjustHexLuminance(rawHex, (st.roof_lighten - 100) / 100)
            : rawHex;
      } else if (typ === 'takfall_sol') {
        fillHex = st.roof_sun;
      } else if (typ === 'takfall_skugga') {
        fillHex = st.roof_shade;
      } else {
        fillHex = st.roof_flat;
      }
      strokeHex = outCol;
      strokeW = outW;
      isHatch = typ === 'takfall_skugga' && Boolean(st.roof_shade_hatch);
    }

    // SE shadow cast under buildings / accessory
    if (isShadowed && shadowSpec) {
      const offMm = shadowSpec[0] * 0.65 * fs;
      painter.save();
      painter.translate(offMm, offMm);
      painter.setFill(shadowSpec[2], shadowSpec[3]);
      for (const poly of polys) {
        tracePolygonRings(painter, poly);
        painter.fill('evenodd');
      }
      painter.restore();
    }

    painter.save();
    painter.setFill(fillHex, 1.0);
    if (strokeW > 0) {
      painter.setStroke(strokeHex, strokeW, 1.0);
    }
    painter.setDash([]);
    painter.setLineJoin('miter');
    for (const poly of polys) {
      tracePolygonRings(painter, poly);
      painter.fill('evenodd');
      if (isHatch && st.roof_shade_hatch) {
        const pb = paperPolyBBox(poly);
        painter.save();
        tracePolygonRings(painter, poly);
        painter.clip('evenodd');
        painter.setStroke(st.roof_shade_hatch, 0.14, 0.72);
        const stepMm = 1.25;
        const span = pb.maxY - pb.minY;
        painter.beginPath();
        for (let x = pb.minX - span; x <= pb.maxX + span; x += stepMm) {
          painter.moveTo(x, pb.maxY);
          painter.lineTo(x + span, pb.minY);
        }
        painter.stroke();
        painter.restore();
      }
      if (strokeW > 0) {
        tracePolygonRings(painter, poly);
        painter.stroke();
      }
    }

    // Park stipple dots / torg paving joints
    if (typ === 'park_yta') {
      const [wx0, wy0, wx1, wy1] = wb;
      painter.setFill(st.park_dot, 0.85);
      for (const poly of polys) {
        const pb = paperPolyBBox(poly);
        painter.save();
        tracePolygonRings(painter, poly);
        painter.clip('evenodd');
        const stepMm = Math.max(3.0, 7.0 * mmPerM);
        for (let px = pb.minX + stepMm * 0.4; px < pb.maxX; px += stepMm) {
          for (let py = pb.minY + stepMm * 0.4; py < pb.maxY; py += stepMm) {
            if (((Math.round(px + wx0) + Math.round(py + wy0)) & 1) === 0 && wx1 > wx0 && wy1 > wy0) {
              painter.beginPath();
              painter.arc(px, py, 0.28, 0, Math.PI * 2);
              painter.fill('nonzero');
            }
          }
        }
        painter.restore();
      }
    }
    painter.restore();
  }

  // 4. Orienting planomrade border
  const [borderCol, borderW] = st.plan_border;
  painter.save();
  painter.setStroke(borderCol, borderW, 1.0);
  painter.setDash([4.5, 1.3, 0.6, 1.3]);
  painter.setLineCap('butt');
  for (const feat of data.planLayers.planomrade) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    for (const poly of toPaperPolygons(feat.geometry, vp)) {
      tracePolygonRings(painter, poly);
      painter.stroke();
    }
  }
  painter.restore();

  // 5. illustration_linje
  for (const feat of linjeFeats) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const typ = propStr(feat.properties.typ).trim().toLowerCase();
    const lines = toPaperLines(feat.geometry, vp);
    if (lines.length === 0) continue;

    painter.save();
    if (typ === 'illustration_linje') {
      painter.setStroke('#64748b', 0.32, 0.9);
      painter.setDash([2.6, 1.4]);
    } else if (typ === 'kantsten') {
      painter.setStroke(st.kantsten[0], st.kantsten[1], 1.0);
      painter.setDash([]);
    } else if (typ === 'nocklinje') {
      painter.setStroke(st.nock[0], st.nock[1], 1.0);
      painter.setDash([]);
    } else if (typ === 'tak_parapet_linje') {
      painter.setStroke(st.parapet, 0.28, 1.0);
      painter.setDash([]);
    } else {
      // gangvag
      painter.setStroke(st.gangvag[0], Math.max(0.8, 1.8 * mmPerM), 1.0);
      painter.setLineCap('round');
      painter.setDash([]);
      for (const line of lines) {
        tracePolyline(painter, line);
        painter.stroke();
      }
      painter.setStroke(st.gangvag[1], 0.28, 1.0);
      painter.setLineCap('butt');
      painter.setDash([2.0, 1.4]);
    }
    for (const line of lines) {
      tracePolyline(painter, line);
      painter.stroke();
    }
    painter.restore();
  }

  // 6. illustration_punkt (trees + entrances)
  for (const feat of punktFeats) {
    const wb = computeGeometryWorldBBox(feat.geometry);
    if (!wb || !bboxesOverlap(wb, visExtent)) continue;
    const typ = propStr(feat.properties.typ).trim().toLowerCase();
    const uid = propStr(feat.properties.objekt_uuid);
    const pts = toPaperPoints(feat.geometry, vp);
    if (pts.length === 0) continue;

    for (const [px, py] of pts) {
      if (typ === 'illustration_text') {
        const textVal = propStr(feat.properties.label) || propStr(feat.properties.text);
        if (!textVal) continue;
        const sizePtRaw = Number(feat.properties.font_size_pt ?? feat.properties.radius_m ?? 11);
        const sizePt = Number.isFinite(sizePtRaw) && sizePtRaw > 0 ? sizePtRaw : 11;
        const rotDeg = Number(feat.properties.rotation_deg ?? 0);
        const rad = Number.isFinite(rotDeg) ? (-rotDeg * Math.PI) / 180 : 0;
        painter.save();
        painter.translate(px, py);
        if (Math.abs(rad) > 1e-6) painter.rotate(rad);
        painter.setFont(sizePt, { bold: false, family: 'Arimo' });
        painter.drawText(textVal, 0, 0, {
          align: 'center',
          baseline: 'middle',
          colorHex: '#334155',
          haloColorHex: '#FFFFFF',
          haloWidthMm: 0.7,
        });
        painter.restore();
      } else if (typ === 'entre') {
        const azDeg = rotationByUuid[uid] ?? Number(feat.properties.rotation_deg ?? 0);
        const rad = (azDeg * Math.PI) / 180;
        const r = Math.max(1.2, 1.8 * mmPerM);
        painter.save();
        painter.translate(px, py);
        painter.rotate(rad);
        painter.setFill(st.entre[0], 1.0);
        painter.setStroke(st.entre[1], 0.25, 1.0);
        painter.beginPath();
        painter.moveTo(0, -r * 0.9);
        painter.lineTo(r * 0.72, r * 0.65);
        painter.lineTo(-r * 0.72, r * 0.65);
        painter.closePath();
        painter.fill('nonzero');
        painter.stroke();
        painter.restore();
      } else {
        // Tree canopy
        const radM = Number(feat.properties.radius_m ?? 2.5);
        const r = Math.max(1.0, (Number.isFinite(radM) ? radM : 2.5) * mmPerM);
        painter.save();
        if (st.tree_shadow) {
          painter.setFill(st.tree_shadow[0], st.tree_shadow[1]);
          painter.beginPath();
          painter.arc(px + 0.28 * r, py + 0.28 * r, r, 0, Math.PI * 2);
          painter.fill('nonzero');
        }
        if (st.tree_second_ring) {
          painter.setFill(st.tree_second_ring[0], st.tree_second_ring[1]);
          painter.beginPath();
          painter.arc(px + 0.14 * r, py + 0.1 * r, r * 0.88, 0, Math.PI * 2);
          painter.fill('nonzero');
        }
        painter.setFill(st.tree_canopy[0], st.tree_canopy[1]);
        painter.beginPath();
        painter.arc(px, py, r, 0, Math.PI * 2);
        painter.fill('nonzero');
        if (st.tree_outline[1] > 0) {
          painter.setStroke(st.tree_outline[0], st.tree_outline[1], st.tree_outline[2]);
          painter.setDash([]);
          painter.beginPath();
          painter.arc(px, py, r, 0, Math.PI * 2);
          painter.stroke();
        }
        if (st.tree_highlight) {
          painter.setFill(st.tree_highlight[0], st.tree_highlight[1]);
          painter.beginPath();
          painter.arc(px - 0.24 * r, py - 0.24 * r, r * 0.56, 0, Math.PI * 2);
          painter.fill('nonzero');
        }
        painter.setFill(st.tree_trunk, 0.92);
        painter.beginPath();
        painter.arc(px, py, Math.max(0.25, r * 0.18), 0, Math.PI * 2);
        painter.fill('nonzero');
        painter.restore();
      }
    }
  }

  // 7. Coordinate grid crosses
  if (options.showGrid !== false) {
    const step = gridIntervalM(vp.scale, data.profileId ?? NEUTRAL_PROFILE_ID);
    const [vMinE, vMinN, vMaxE, vMaxN] = visExtent;
    const gx0 = Math.ceil(vMinE / step) * step;
    const gy0 = Math.ceil(vMinN / step) * step;
    const [gridHex, gridAlpha] = rgbaTupleToHexAndAlpha(st.grid_rgba);
    const halfArm = 1.25 * fs;
    const countX = Math.floor((vMaxE - gx0) / step) + 1;
    const countY = Math.floor((vMaxN - gy0) / step) + 1;
    if (countX <= 40 && countY <= 40) {
      painter.save();
      painter.setStroke(gridHex, 0.16, gridAlpha);
      for (let gx = gx0; gx <= vMaxE; gx += step) {
        for (let gy = gy0; gy <= vMaxN; gy += step) {
          const [lx, ly] = worldToPaperMm(gx, gy, vp);
          drawCrossMarker(painter, lx, ly, halfArm, gridHex, 0.16);
        }
      }
      painter.restore();
    }
  }

  painter.restore();
}
