import RBush from 'rbush';
import type { EngineFeature, StudioResolvedTheme } from '../../engine';
import type { MapPainter } from '../mapPainter';
import {
  computeGeometryWorldBBox,
  type GrundkartaLayerRenderItem,
  type MapViewport,
  type WorldBBox,
} from '../mapView';
import { tracePolygonRings, tracePolyline } from '../symbols';
import {
  bboxesOverlap,
  formatParcelLabel,
  lineMidpointAndAngle,
  paperPolyBBox,
  polygonLabelPointMm,
  propStr,
  toPaperLines,
  toPaperPolygons,
} from './geometry';

interface GkTreeItem {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly feature: EngineFeature;
}

const gkSpatialTreeCache = new WeakMap<readonly EngineFeature[], RBush<GkTreeItem>>();

function queryVisibleGkFeatures(
  features: readonly EngineFeature[],
  visExtent: WorldBBox,
): readonly EngineFeature[] {
  if (features.length <= 500) return features;
  let tree = gkSpatialTreeCache.get(features);
  if (!tree) {
    tree = new RBush<GkTreeItem>();
    const items: GkTreeItem[] = [];
    for (let i = 0; i < features.length; i += 1) {
      const feat = features[i];
      const wb = computeGeometryWorldBBox(feat.geometry);
      if (!wb) continue;
      items.push({
        minX: wb[0],
        minY: wb[1],
        maxX: wb[2],
        maxY: wb[3],
        feature: feat,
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

export function renderStyledGrundkartaStudio(
  painter: MapPainter,
  layers: readonly GrundkartaLayerRenderItem[],
  visExtent: WorldBBox,
  vp: MapViewport,
  theme: StudioResolvedTheme,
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
    if (isBuilding && theme.gkBuildingFill) {
      painter.setFill(theme.gkBuildingFill, Math.min(1.0, op * 1.1));
    }
    painter.setStroke(
      isContour
        ? theme.gkContour
        : isBuilding
          ? theme.gkBuildingOutline
          : gk.colorOverride ?? theme.gkLine,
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
      if (
        feat.geometry?.type !== 'Point' &&
        Math.max(wb[2] - wb[0], wb[3] - wb[1]) * mmPerM < 0.12
      ) {
        continue;
      }
      const polys = toPaperPolygons(feat.geometry, vp);
      if (polys.length > 0) {
        for (const poly of polys) {
          tracePolygonRings(painter, poly);
          if (isBuilding && theme.gkBuildingFill) painter.fill('evenodd');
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
    painter.setFont(7.0, { bold: false, family: 'Arimo' });
    for (const lbl of parcelLabels) {
      const txt = lbl.block && lbl.num ? `${lbl.block} ${lbl.num}` : lbl.block || lbl.num;
      painter.drawText(txt, lbl.x, lbl.y, {
        align: 'center',
        baseline: 'middle',
        colorHex: theme.gkLabel,
      });
    }
    painter.setFont(5.8, { bold: false, family: 'Arimo' });
    for (const lbl of roadLabels) {
      painter.save();
      painter.translate(lbl.x, lbl.y);
      painter.rotate(lbl.angleRad);
      painter.drawText(lbl.text, 0, -0.5, {
        align: 'center',
        baseline: 'bottom',
        colorHex: theme.gkLabel,
      });
      painter.restore();
    }
  }
}
