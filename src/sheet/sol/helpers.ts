import type { Polygon as PcPolygon } from 'polygon-clipping';
import {
  sanitizeGeometryPolygons2D,
  SOL_DATE_PRESETS,
  type BBox2D,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import type { GrundkartaLayerRenderItem } from '../../render/mapView';
import type { PaperPoint, PaperPolygon } from '../../render/symbols';

export function formatDateRowLabel(dateIso: string): string {
  const preset = SOL_DATE_PRESETS.find((p) => p.dateIso === dateIso);
  if (preset) return preset.shortLabel;
  return dateIso;
}

export function worldPolylineOverlaps(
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

export function polyOverlapsBounds(poly: PcPolygon, bounds: BBox2D, pad = 2.0): boolean {
  const outer = poly[0];
  if (!outer || outer.length < 4) return false;
  return worldPolylineOverlaps(outer, bounds, pad);
}

export function extractSanitizedContext(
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

export function toPaperPoly(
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

export function resolveUniformCellScale(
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

export function drawCompactNorthArrow(painter: MapPainter, x: number, y: number, h: number): void {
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

export function drawCompactScalebar(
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
