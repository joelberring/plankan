import {
  computeDirectionalShadowVector,
  createDefaultStudioDocument,
  generateIllustrationsplan,
  gridIntervalM,
  NEUTRAL_PROFILE_ID,
  resolveStudioTheme,
  type EngineFeature,
  type IllustrationStudioDocument,
  type StudioTreeKind,
} from '../../engine';
import type { MapPainter } from '../mapPainter';
import {
  computeGeometryWorldBBox,
  visibleWorldExtent,
  worldToPaperMm,
  type MapViewport,
} from '../mapView';
import { drawCrossMarker, tracePolygonRings, tracePolyline } from '../symbols';
import {
  bboxesOverlap,
  paperPolyBBox,
  propStr,
  rgbaTupleToHexAndAlpha,
  toPaperLines,
  toPaperPoints,
  toPaperPolygons,
} from './geometry';
import { renderStyledGrundkartaStudio } from './grundkarta';
import { drawVectorHatchPattern } from './hatch';
import {
  drawStudioAreaItem,
  drawStudioDetailItem,
  drawStudioLineItem,
  drawStudioTextItem,
} from './items';
import { renderInteractiveStudioOverlay } from './overlay';
import {
  drawSweptShadowForPolygon,
  getBuildingHeightEntries,
  resolveBuildingHeightM,
} from './shadows';
import { drawBotanicalTree } from './trees';
import type { StudioInteractiveOverlay, StudioMapRenderData } from './types';

/**
 * Renders the full Illustrationsplan Studio map to any `MapPainter` (Canvas 2D, SVG, or PDF)
 * in crisp vector geometry with German/Nordic competition aesthetics, height-aware directional
 * shadows, vector hatch patterns, botanical trees, lines, details, and optional interactive overlay.
 */
export function renderIllustrationStudioMapToPainter(
  painter: MapPainter,
  data: StudioMapRenderData,
  vp: MapViewport,
  studioDocInput?: IllustrationStudioDocument,
  interactiveOverlay?: StudioInteractiveOverlay,
): void {
  const studioDoc = studioDocInput ?? createDefaultStudioDocument();
  const theme = resolveStudioTheme(studioDoc.studioStyleId);
  const st = theme.baseIllustrationStyle;
  const [mx, my, mw, mh] = vp.boxMm;
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const visExtent = visibleWorldExtent(vp);

  let ytaFeats = data.planLayers.illustration_yta ?? [];
  let linjeFeats = data.planLayers.illustration_linje ?? [];
  let punktFeats = data.planLayers.illustration_punkt ?? [];
  let rotationByUuid: Readonly<Record<string, number>> = data.rotationByUuid ?? {};

  if (
    studioDoc.showAutoIllustration !== false &&
    ytaFeats.length === 0 &&
    data.planLayers.anvandningsomrade.length > 0
  ) {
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

  // 1. Theme paper + styled grundkarta
  painter.setFill(theme.paper, 1.0);
  painter.beginPath();
  painter.rect(mx, my, mw, mh);
  painter.fill('nonzero');

  renderStyledGrundkartaStudio(
    painter,
    data.grundkartaLayers,
    visExtent,
    vp,
    theme,
    data.showGrundkartaLabels !== false,
  );

  // 2. Auto-synthesized illustration_yta with height-aware shadows & German auto surface hatching
  if (studioDoc.showAutoIllustration !== false) {
    const heightEntries =
      studioDoc.shadow.enabled && studioDoc.shadow.heightAware
        ? getBuildingHeightEntries(data.planLayers)
        : [];

    // Pass A: non-building ground surfaces first, then building shadows, then buildings & roofs
    const groundItems: EngineFeature[] = [];
    const buildingItems: EngineFeature[] = [];
    const roofItems: EngineFeature[] = [];

    for (const feat of ytaFeats) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ === 'byggnad_illustration' || typ === 'komplementbyggnad') {
        buildingItems.push(feat);
      } else if (typ === 'takfall_sol' || typ === 'takfall_skugga' || typ === 'tak_parapet') {
        roofItems.push(feat);
      } else {
        groundItems.push(feat);
      }
    }

    // 2a. Ground surfaces + automatic German hatching
    for (const feat of groundItems) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb) continue;
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length === 0) continue;

      let fillHex = theme.other[0];
      let strokeHex = theme.other[1];
      let strokeW = 0.16;
      if (typ === 'gata_yta') {
        [fillHex, strokeHex] = theme.gata;
        strokeW = 0.18;
      } else if (typ === 'trottoar_yta') {
        [fillHex, strokeHex] = theme.trottoar;
        strokeW = 0.16;
      } else if (typ === 'gard') {
        [fillHex, strokeHex] = theme.gard;
        strokeW = 0.18;
      } else if (typ === 'park_yta') {
        [fillHex, strokeHex] = theme.park;
        strokeW = 0.2;
      } else if (typ === 'torg_yta') {
        [fillHex, strokeHex] = theme.torg;
        strokeW = 0.2;
      } else if (typ === 'vatten_illustration') {
        [fillHex, strokeHex] = theme.vatten;
        strokeW = 0.22;
      }

      painter.save();
      painter.setFill(fillHex, 1.0);
      painter.setStroke(strokeHex, strokeW, 1.0);
      painter.setDash([]);
      painter.setLineJoin('miter');
      for (const poly of polys) {
        const pb = paperPolyBBox(poly);
        tracePolygonRings(painter, poly);
        painter.fill('evenodd');

        if (studioDoc.autoSurfaceHatching) {
          if (typ === 'torg_yta') {
            drawVectorHatchPattern(
              painter,
              poly,
              pb,
              'paving_grid',
              theme.torgJoint,
              Math.max(0.55, theme.hatchIntensity),
              2.2,
              Math.round(wb[0]),
            );
          } else if (typ === 'park_yta' || typ === 'gard') {
            drawVectorHatchPattern(
              painter,
              poly,
              pb,
              'meadow_dots',
              theme.parkDot,
              Math.max(0.55, theme.hatchIntensity),
              typ === 'park_yta' ? 2.6 : 3.1,
              Math.round(wb[0] + wb[1]),
            );
          } else if (typ === 'vatten_illustration') {
            drawVectorHatchPattern(
              painter,
              poly,
              pb,
              'water_ripples',
              theme.vatten[1],
              Math.max(0.6, theme.hatchIntensity),
              2.1,
              Math.round(wb[0]),
            );
          }
        }

        tracePolygonRings(painter, poly);
        painter.stroke();
      }
      painter.restore();
    }

    // 2b. Height-aware directional cast shadows under buildings
    if (studioDoc.shadow.enabled) {
      const shCol = studioDoc.shadow.colorHex || theme.shadowColorHex;
      const shOp = Math.max(0, Math.min(1, studioDoc.shadow.opacity));
      for (const feat of buildingItems) {
        const wb = computeGeometryWorldBBox(feat.geometry);
        if (!wb) continue;
        const typ = propStr(feat.properties.typ).trim().toLowerCase();
        const heightM = studioDoc.shadow.heightAware
          ? resolveBuildingHeightM(wb, typ, heightEntries)
          : typ === 'komplementbyggnad'
            ? 3.5
            : 9.0;
        const [dxM, dyM] = computeDirectionalShadowVector(
          studioDoc.shadow.azimuthDeg,
          studioDoc.shadow.lengthFactor,
          heightM,
        );
        drawSweptShadowForPolygon(painter, feat.geometry, dxM, dyM, vp, shCol, shOp);
      }
    }

    // 2c. Building footprints & roofs
    for (const feat of [...buildingItems, ...roofItems]) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      const rawHex = propStr(feat.properties.farg_hex).trim();
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length === 0) continue;

      let fillHex = theme.building;
      const strokeHex = theme.buildingOutlineHex;
      let strokeW = theme.buildingOutlineWidthMm;
      let shadeHatch = false;

      if (typ === 'komplementbyggnad') {
        fillHex = theme.accessory;
        strokeW = Math.max(0.12, theme.buildingOutlineWidthMm * 0.85);
      } else if (typ === 'byggnad_illustration') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.building;
      } else if (typ === 'takfall_sol') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.roofSun;
      } else if (typ === 'takfall_skugga') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.roofShade;
        shadeHatch =
          studioDoc.autoSurfaceHatching &&
          (Boolean(theme.roofShadeHatch) ||
            theme.styleId === 'tysk_wettbewerb' ||
            theme.styleId === 'nordisk_tusch');
      } else if (typ === 'tak_parapet') {
        fillHex = theme.usePlanColors && rawHex ? rawHex : theme.roofFlat;
      }

      painter.save();
      painter.setFill(fillHex, 1.0);
      if (strokeW > 0) painter.setStroke(strokeHex, strokeW, 1.0);
      painter.setDash([]);
      painter.setLineJoin('miter');
      for (const poly of polys) {
        tracePolygonRings(painter, poly);
        painter.fill('evenodd');
        if (shadeHatch) {
          const pb = paperPolyBBox(poly);
          drawVectorHatchPattern(
            painter,
            poly,
            pb,
            'diagonal_45',
            theme.roofShadeHatch ?? theme.hatchColorHex,
            Math.max(0.65, theme.hatchIntensity),
            1.2,
            23,
          );
        }
        if (strokeW > 0) {
          tracePolygonRings(painter, poly);
          painter.stroke();
        }
      }
      painter.restore();
    }
  }

  // 3. User studioDoc.areas (all 8 vector hatch patterns inside clip('evenodd'))
  for (const area of studioDoc.areas) {
    drawStudioAreaItem(painter, area, vp, theme);
  }

  // 4. Orienting planomrade border
  if (studioDoc.showPlanBorder) {
    const [borderCol, borderW] = theme.planBorder;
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
  }

  // 5. Auto lines + user studioDoc.lines
  if (studioDoc.showAutoIllustration !== false) {
    for (const feat of linjeFeats) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      const lines = toPaperLines(feat.geometry, vp);
      if (lines.length === 0) continue;

      painter.save();
      if (typ === 'illustration_linje') {
        painter.setStroke('#64748B', 0.32, 0.9);
        painter.setDash([2.6, 1.4]);
      } else if (typ === 'kantsten') {
        painter.setStroke(theme.kantsten[0], theme.kantsten[1], 1.0);
        painter.setDash([]);
      } else if (typ === 'nocklinje') {
        painter.setStroke(theme.nock[0], theme.nock[1], 1.0);
        painter.setDash([]);
      } else if (typ === 'tak_parapet_linje') {
        painter.setStroke(theme.parapet, 0.28, 1.0);
        painter.setDash([]);
      } else {
        painter.setStroke(theme.gangvag[0], Math.max(0.8, 1.8 * mmPerM), 1.0);
        painter.setLineCap('round');
        painter.setDash([]);
        for (const line of lines) {
          tracePolyline(painter, line);
          painter.stroke();
        }
        painter.setStroke(theme.gangvag[1], 0.28, 1.0);
        painter.setLineCap('butt');
        painter.setDash([2.0, 1.4]);
      }
      for (const line of lines) {
        tracePolyline(painter, line);
        painter.stroke();
      }
      painter.restore();
    }
  }

  for (const line of studioDoc.lines) {
    drawStudioLineItem(painter, line, vp, theme, studioDoc.shadow);
  }

  // 6. Auto entrances + user studioDoc.details
  if (studioDoc.showAutoIllustration !== false) {
    for (const feat of punktFeats) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ !== 'entre') continue;
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      const uid = propStr(feat.properties.objekt_uuid);
      const pts = toPaperPoints(feat.geometry, vp);
      const azDeg = rotationByUuid[uid] ?? Number(feat.properties.rotation_deg ?? 0);
      if (feat.geometry?.type === 'Point') {
        const [wx, wy] = feat.geometry.coordinates;
        drawStudioDetailItem(
          painter,
          { id: uid || 'auto_entre', kind: 'entre', x: wx, y: wy, rotationDeg: azDeg },
          vp,
          theme,
        );
      } else {
        for (const [px, py] of pts) {
          const rad = (azDeg * Math.PI) / 180;
          const r = Math.max(1.2, 1.8 * mmPerM);
          painter.save();
          painter.translate(px, py);
          painter.rotate(rad);
          painter.setFill(theme.entre[0], 1.0);
          painter.setStroke(theme.entre[1], 0.24, 1.0);
          painter.beginPath();
          painter.moveTo(0, -r * 0.9);
          painter.lineTo(r * 0.72, r * 0.65);
          painter.lineTo(-r * 0.72, r * 0.65);
          painter.closePath();
          painter.fill('nonzero');
          painter.stroke();
          painter.restore();
        }
      }
    }
  }

  for (const detail of studioDoc.details) {
    drawStudioDetailItem(painter, detail, vp, theme);
  }

  // 7. Botanical trees (auto-trees + user studioDoc.trees)
  if (studioDoc.showAutoTrees) {
    let autoTreeIdx = 0;
    for (const feat of punktFeats) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ === 'entre' || typ === 'illustration_text') continue;
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      if (feat.geometry?.type !== 'Point') continue;
      const [wx, wy] = feat.geometry.coordinates;
      const radM = Number(feat.properties.radius_m ?? 2.6);
      const kind: StudioTreeKind = autoTreeIdx % 5 === 0 ? 'prydnadstrad' : 'lovtrad_tysk';
      autoTreeIdx++;
      drawBotanicalTree(
        painter,
        {
          id: propStr(feat.properties.objekt_uuid) || `auto_tree_${autoTreeIdx}`,
          kind,
          x: wx,
          y: wy,
          radiusM: Number.isFinite(radM) && radM > 0.3 ? radM : 2.6,
          seed: autoTreeIdx * 73 + Math.round(wx + wy),
        },
        vp,
        theme,
        studioDoc.shadow,
      );
    }
  }

  for (const tree of studioDoc.trees) {
    drawBotanicalTree(painter, tree, vp, theme, studioDoc.shadow);
  }

  // 8. Auto texts + user studioDoc.texts
  if (studioDoc.showAutoIllustration !== false) {
    for (const feat of punktFeats) {
      const typ = propStr(feat.properties.typ).trim().toLowerCase();
      if (typ !== 'illustration_text') continue;
      if (feat.geometry?.type !== 'Point') continue;
      const textVal = propStr(feat.properties.label) || propStr(feat.properties.text);
      if (!textVal) continue;
      const [wx, wy] = feat.geometry.coordinates;
      const sizePtRaw = Number(feat.properties.font_size_pt ?? feat.properties.radius_m ?? 10);
      const rotDeg = Number(feat.properties.rotation_deg ?? 0);
      drawStudioTextItem(
        painter,
        {
          id: propStr(feat.properties.objekt_uuid) || 'auto_text',
          x: wx,
          y: wy,
          text: textVal,
          style: 'etikett',
          fontSizePt: Number.isFinite(sizePtRaw) && sizePtRaw > 0 ? sizePtRaw : 10,
          rotationDeg: Number.isFinite(rotDeg) ? rotDeg : 0,
        },
        vp,
        theme,
      );
    }
  }

  for (const txt of studioDoc.texts) {
    drawStudioTextItem(painter, txt, vp, theme);
  }

  // Subtle coordinate grid crosses when explicitly requested
  if (data.showGrid) {
    const step = gridIntervalM(vp.scale, data.profileId ?? NEUTRAL_PROFILE_ID);
    const [vMinE, vMinN, vMaxE, vMaxN] = visExtent;
    const gx0 = Math.ceil(vMinE / step) * step;
    const gy0 = Math.ceil(vMinN / step) * step;
    const [gridHex, gridAlpha] = rgbaTupleToHexAndAlpha(st.grid_rgba);
    const halfArm = 1.2 * (vp.fs ?? 1.0);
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

  // 9. Optional live-canvas interactive overlay (never in exported PDF/PNG/SVG)
  if (interactiveOverlay) {
    renderInteractiveStudioOverlay(painter, studioDoc, interactiveOverlay, vp);
  }

  painter.restore();
}
