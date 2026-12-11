import RBush from 'rbush';
import type { EngineFeature, IllustrationStyle } from '../../engine';
import type { MapPainter } from '../mapPainter';
import { tracePolygonRings, tracePolyline } from '../symbols';
import {
  bboxesOverlap,
  computeGeometryWorldBBox,
  formatParcelLabel,
  lineMidpointAndAngle,
  paperPolyBBox,
  polygonLabelPointMm,
  propStr,
  toPaperLines,
  toPaperPoints,
  toPaperPolygons,
} from './geometry';
import type { GrundkartaLayerRenderItem, MapViewport, WorldBBox } from './types';

const EMPTY_GK_FEATURES: readonly EngineFeature[] = [];
const gkSublayerCache = new WeakMap<
  readonly EngineFeature[],
  Map<string, readonly EngineFeature[]>
>();

/**
 * Filters a grundkarta layer's features by `properties.dxf_layer` with WeakMap
 * caching so sublayer array identities stay stable for RBush and bitmap caches.
 */
export function getFilteredGkSublayerFeatures(
  allFeatures: readonly EngineFeature[],
  sourceDxfLayer?: string,
): readonly EngineFeature[] {
  if (sourceDxfLayer === undefined) return allFeatures;
  let byLayer = gkSublayerCache.get(allFeatures);
  if (!byLayer) {
    byLayer = new Map<string, readonly EngineFeature[]>();
    const buckets = new Map<string, EngineFeature[]>();
    for (let i = 0; i < allFeatures.length; i += 1) {
      const f = allFeatures[i];
      const key = propStr(f.properties.dxf_layer).trim();
      let arr = buckets.get(key);
      if (!arr) {
        arr = [];
        buckets.set(key, arr);
      }
      arr.push(f);
    }
    for (const [k, arr] of buckets) {
      byLayer.set(k, arr);
    }
    gkSublayerCache.set(allFeatures, byLayer);
  }
  return byLayer.get(sourceDxfLayer) ?? EMPTY_GK_FEATURES;
}

interface GkTreeItem {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly feature: EngineFeature;
}

const gkSpatialTreeCache = new WeakMap<readonly EngineFeature[], RBush<GkTreeItem>>();

export function queryVisibleGkFeatures(
  features: readonly EngineFeature[],
  visExtent: WorldBBox,
): readonly EngineFeature[] {
  if (features.length <= 500) return features;
  let tree = gkSpatialTreeCache.get(features);
  if (!tree) {
    tree = new RBush<GkTreeItem>();
    const items: GkTreeItem[] = [];
    for (let i = 0; i < features.length; i += 1) {
      const f = features[i];
      const wb = computeGeometryWorldBBox(f.geometry);
      if (!wb) continue;
      items.push({
        minX: wb[0],
        minY: wb[1],
        maxX: wb[2],
        maxY: wb[3],
        feature: f,
      });
    }
    tree.load(items);
    gkSpatialTreeCache.set(features, tree);
  }
  const hits = tree.search({
    minX: visExtent[0],
    minY: visExtent[1],
    maxX: visExtent[2],
    maxY: visExtent[3],
  });
  return hits.map((h) => h.feature);
}

const gkHasCadTextCache = new WeakMap<readonly EngineFeature[], boolean>();

function gkFeaturesHaveCadText(features: readonly EngineFeature[]): boolean {
  const cached = gkHasCadTextCache.get(features);
  if (cached !== undefined) return cached;
  let found = false;
  for (let i = 0; i < features.length; i += 1) {
    if (propStr(features[i].properties.text).trim().length > 0) {
      found = true;
      break;
    }
  }
  gkHasCadTextCache.set(features, found);
  return found;
}

export function renderGrundkarta(
  painter: MapPainter,
  layers: readonly GrundkartaLayerRenderItem[],
  visExtent: WorldBBox,
  vp: MapViewport,
  showLabels: boolean,
): void {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const PT_TO_MM_GK = 25.4 / 72.0;
  const orderWeight = (name: string): number => {
    if (name === 'gk_fastighetsgranser') return 0;
    if (name === 'gk_vagmittlinjer') return 1;
    if (name === 'gk_befintliga_byggnader') return 2;
    if (name === 'gk_hojdkurvor') return 3;
    return 4;
  };
  const sorted = [...layers]
    .filter((l) => l.visible && l.opacity > 0)
    .sort((a, b) => orderWeight(a.tableName) - orderWeight(b.tableName));

  const parcelLabels: Array<{ x: number; y: number; block: string; num: string }> = [];
  const roadLabels: Array<{ x: number; y: number; angleRad: number; text: string }> = [];
  const contourLabels: Array<{ x: number; y: number; angleRad: number; text: string; opacity: number }> = [];
  const dxfTextLabels: Array<{
    x: number;
    y: number;
    angleRad: number;
    text: string;
    opacity: number;
    fontPt: number;
    colorHex: string;
  }> = [];
  let hasContourCadText = false;

  for (const gk of sorted) {
    const name = gk.tableName;
    const op = Math.max(0, Math.min(1, gk.opacity));
    const isParcel = name === 'gk_fastighetsgranser';
    const isBuilding = name === 'gk_befintliga_byggnader';
    const isContour = name === 'gk_hojdkurvor';
    const isRoad = name === 'gk_vagmittlinjer';
    const contourHasCadText = isContour && gkFeaturesHaveCadText(gk.features);
    if (contourHasCadText) {
      hasContourCadText = true;
    }

    painter.save();
    if (gk.colorOverride) {
      painter.setStroke(gk.colorOverride, isContour ? 0.1 : 0.16, op);
      painter.setDash([]);
    } else if (isContour) {
      painter.setStroke('#8C7F72', 0.1, op);
      painter.setDash([]);
    } else if (isParcel) {
      painter.setStroke('#8C8C8C', 0.13, op);
      painter.setDash([2.4, 1.2]);
    } else if (isBuilding) {
      painter.setStroke('#8C8C8C', 0.18, op);
      painter.setDash([]);
    } else {
      painter.setStroke('#8C8C8C', 0.13, op);
      painter.setDash([]);
    }
    painter.setLineCap('butt');
    painter.setLineJoin('miter');

    const visibleFeats = queryVisibleGkFeatures(gk.features, visExtent);
    const useBatchedStroke = visibleFeats.length > 200;
    const skipSubpixel = visibleFeats.length > 1200;
    let batchedCount = 0;
    if (useBatchedStroke) painter.beginPath();

    const flushBatch = (): void => {
      if (batchedCount > 0) {
        painter.stroke();
        painter.beginPath();
        batchedCount = 0;
      }
    };

    for (let fi = 0; fi < visibleFeats.length; fi += 1) {
      const feat = visibleFeats[fi];
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      if (
        skipSubpixel &&
        feat.geometry?.type !== 'Point' &&
        Math.max(wb[2] - wb[0], wb[3] - wb[1]) * mmPerM < 0.12
      ) {
        continue;
      }

      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length > 0) {
        for (const poly of polys) {
          if (useBatchedStroke) {
            for (const ring of poly) {
              if (ring.length < 2) continue;
              painter.moveTo(ring[0][0], ring[0][1]);
              for (let ri = 1; ri < ring.length; ri += 1) {
                painter.lineTo(ring[ri][0], ring[ri][1]);
              }
              painter.closePath();
            }
            batchedCount += 1;
            if (batchedCount >= 400) flushBatch();
          } else {
            tracePolygonRings(painter, poly);
            painter.stroke();
          }

          if (showLabels && isParcel) {
            const rawText = propStr(feat.properties.fastighet);
            if (rawText) {
              const pb = paperPolyBBox(poly);
              if (pb.maxX - pb.minX >= 10 && pb.maxY - pb.minY >= 6) {
                const [lx, ly] = polygonLabelPointMm(poly);
                const [block, num] = formatParcelLabel(rawText);
                parcelLabels.push({ x: lx, y: ly, block, num });
              }
            }
          }
        }
        continue;
      }

      const lines = toPaperLines(feat.geometry, vp);
      if (lines.length > 0) {
        for (const line of lines) {
          if (useBatchedStroke) {
            if (line.length >= 2) {
              painter.moveTo(line[0][0], line[0][1]);
              for (let li = 1; li < line.length; li += 1) {
                painter.lineTo(line[li][0], line[li][1]);
              }
              batchedCount += 1;
              if (batchedCount >= 400) flushBatch();
            }
          } else {
            tracePolyline(painter, line);
            painter.stroke();
          }

          if (showLabels && (isRoad || (isContour && !contourHasCadText))) {
            const txt = propStr(
              isRoad ? feat.properties.gatunamn : feat.properties.hojd,
            ).trim();
            if (txt) {
              const mid = lineMidpointAndAngle(line);
              if (mid && mid.lengthMm >= 12) {
                if (isRoad) {
                  roadLabels.push({ x: mid.x, y: mid.y, angleRad: mid.angleRad, text: txt });
                } else {
                  contourLabels.push({
                    x: mid.x,
                    y: mid.y,
                    angleRad: mid.angleRad,
                    text: txt,
                    opacity: op,
                  });
                }
              }
            }
          }
        }
        continue;
      }

      const pts = toPaperPoints(feat.geometry, vp);
      const dxfText = propStr(feat.properties.text).trim();
      if (dxfText && pts.length > 0) {
        if (isContour) {
          hasContourCadText = true;
        }
        if (showLabels) {
          const rawHeight = Number(feat.properties.text_height_m);
          const heightM = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 1.5;
          const heightMm = heightM * mmPerM;
          if (heightMm >= 1.0) {
            const fontPt = Math.min(72, heightMm / PT_TO_MM_GK);
            const rotDeg = Number(feat.properties.rotation_deg ?? 0);
            const angleRad = Number.isFinite(rotDeg) ? (-rotDeg * Math.PI) / 180 : 0;
            dxfTextLabels.push({
              x: pts[0][0],
              y: pts[0][1],
              angleRad,
              text: dxfText,
              opacity: op,
              fontPt,
              colorHex: gk.colorOverride ?? (isContour ? '#8C7F72' : '#8C8C8C'),
            });
          }
        }
        continue;
      }
      if (useBatchedStroke) {
        for (const [px, py] of pts) {
          painter.moveTo(px + 0.45, py);
          painter.arc(px, py, 0.45, 0, Math.PI * 2);
          batchedCount += 1;
          if (batchedCount >= 400) flushBatch();
        }
      } else {
        for (const [px, py] of pts) {
          painter.beginPath();
          painter.arc(px, py, 0.45, 0, Math.PI * 2);
          painter.stroke();
        }
      }
    }
    if (useBatchedStroke) flushBatch();
    painter.restore();
  }

  if (!showLabels) return;

  // Parcel labels
  painter.setFont(9.0, { bold: false, family: 'Arimo' });
  for (const lbl of parcelLabels) {
    if (lbl.block && lbl.num) {
      painter.drawText(lbl.block, lbl.x, lbl.y - 1.6, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#8C8C8C',
        letterSpacingPt: 2.2,
      });
      painter.drawText(lbl.num, lbl.x, lbl.y + 1.8, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#8C8C8C',
        letterSpacingPt: 0.6,
      });
    } else {
      painter.drawText(lbl.block || lbl.num, lbl.x, lbl.y, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#8C8C8C',
        letterSpacingPt: 1.5,
      });
    }
  }

  // Road names
  painter.setFont(6.5, { bold: false, family: 'Arimo' });
  for (const lbl of roadLabels) {
    painter.save();
    painter.translate(lbl.x, lbl.y);
    painter.rotate(lbl.angleRad);
    painter.drawText(lbl.text, 0, -0.6, {
      align: 'center',
      baseline: 'bottom',
      colorHex: '#8C8C8C',
      letterSpacingPt: 1.2,
    });
    painter.restore();
  }

  // Contour elevations (skipped when gk_hojdkurvor already contains CAD text labels)
  if (!hasContourCadText && contourLabels.length > 0) {
    painter.setFont(5.5, { bold: false, family: 'Arimo' });
    for (const lbl of contourLabels) {
      painter.save();
      painter.translate(lbl.x, lbl.y);
      painter.rotate(lbl.angleRad);
      painter.drawText(lbl.text, 0, 0, {
        align: 'center',
        baseline: 'middle',
        colorHex: '#8C7F72',
        opacity: lbl.opacity,
        haloColorHex: '#FFFFFF',
        haloWidthMm: 0.5,
      });
      painter.restore();
    }
  }

  // DXF TEXT / MTEXT labels (scaled by world text_height_m)
  for (const lbl of dxfTextLabels) {
    painter.save();
    painter.setFont(lbl.fontPt, { bold: false, family: 'Arimo' });
    painter.translate(lbl.x, lbl.y);
    if (lbl.angleRad !== 0) painter.rotate(lbl.angleRad);
    painter.drawText(lbl.text, 0, 0, {
      align: 'left',
      baseline: 'middle',
      colorHex: lbl.colorHex,
      opacity: lbl.opacity,
      haloColorHex: '#FFFFFF',
      haloWidthMm: 0.4,
    });
    painter.restore();
  }
}

export function renderStyledGrundkarta(
  painter: MapPainter,
  layers: readonly GrundkartaLayerRenderItem[],
  visExtent: WorldBBox,
  vp: MapViewport,
  style: IllustrationStyle,
  showLabels: boolean,
): void {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const orderWeight = (name: string): number => {
    if (name === 'gk_fastighetsgranser') return 0;
    if (name === 'gk_vagmittlinjer') return 1;
    if (name === 'gk_befintliga_byggnader') return 2;
    if (name === 'gk_hojdkurvor') return 3;
    return 4;
  };
  const sorted = [...layers]
    .filter((l) => l.visible && l.opacity > 0)
    .sort((a, b) => orderWeight(a.tableName) - orderWeight(b.tableName));

  const parcelLabels: Array<{ x: number; y: number; block: string; num: string }> = [];
  const roadLabels: Array<{ x: number; y: number; angleRad: number; text: string }> = [];

  for (const gk of sorted) {
    const name = gk.tableName;
    const op = Math.max(0, Math.min(1, gk.opacity));
    const isParcel = name === 'gk_fastighetsgranser';
    const isBuilding = name === 'gk_befintliga_byggnader';
    const isContour = name === 'gk_hojdkurvor';
    const isRoad = name === 'gk_vagmittlinjer';

    painter.save();
    if (isBuilding && style.gk_building_fill) {
      painter.setFill(style.gk_building_fill, Math.min(1.0, op * 1.1));
    }
    painter.setStroke(
      isContour ? style.gk_contour : isBuilding ? style.gk_building_outline : style.gk_line,
      isBuilding ? 0.16 : isContour ? 0.1 : 0.14,
      op,
    );
    painter.setDash(isParcel ? [2.2, 1.1] : []);
    painter.setLineCap('butt');
    painter.setLineJoin('miter');

    const visibleFeats = queryVisibleGkFeatures(gk.features, visExtent);
    for (const feat of visibleFeats) {
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb || !bboxesOverlap(wb, visExtent)) continue;
      if (feat.geometry?.type !== 'Point' && Math.max(wb[2] - wb[0], wb[3] - wb[1]) * mmPerM < 0.12) {
        continue;
      }
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length > 0) {
        for (const poly of polys) {
          tracePolygonRings(painter, poly);
          if (isBuilding && style.gk_building_fill) painter.fill('evenodd');
          painter.stroke();
          if (showLabels && isParcel) {
            const rawText = propStr(feat.properties.fastighet);
            if (rawText) {
              const pb = paperPolyBBox(poly);
              if (pb.maxX - pb.minX >= 10 && pb.maxY - pb.minY >= 6) {
                const [lx, ly] = polygonLabelPointMm(poly);
                const [block, num] = formatParcelLabel(rawText);
                parcelLabels.push({ x: lx, y: ly, block, num });
              }
            }
          }
        }
        continue;
      }
      const lines = toPaperLines(feat.geometry, vp);
      for (const line of lines) {
        tracePolyline(painter, line);
        painter.stroke();
        if (showLabels && isRoad) {
          const txt = propStr(feat.properties.gatunamn).trim();
          if (txt) {
            const mid = lineMidpointAndAngle(line);
            if (mid && mid.lengthMm >= 12) {
              roadLabels.push({ x: mid.x, y: mid.y, angleRad: mid.angleRad, text: txt });
            }
          }
        }
      }
    }
    painter.restore();
  }

  if (showLabels) {
    painter.setFont(7.2, { bold: false, family: 'Arimo' });
    for (const lbl of parcelLabels) {
      const txt = lbl.block && lbl.num ? `${lbl.block} ${lbl.num}` : lbl.block || lbl.num;
      painter.drawText(txt, lbl.x, lbl.y, {
        align: 'center',
        baseline: 'middle',
        colorHex: style.gk_label,
      });
    }
    painter.setFont(6.0, { bold: false, family: 'Arimo' });
    for (const lbl of roadLabels) {
      painter.save();
      painter.translate(lbl.x, lbl.y);
      painter.rotate(lbl.angleRad);
      painter.drawText(lbl.text, 0, -0.5, {
        align: 'center',
        baseline: 'bottom',
        colorHex: style.gk_label,
      });
      painter.restore();
    }
  }
}
