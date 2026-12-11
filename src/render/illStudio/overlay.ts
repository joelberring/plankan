import type { IllustrationStudioDocument } from '../../engine';
import type { MapPainter } from '../mapPainter';
import { worldToPaperMm, type MapViewport } from '../mapView';
import { tracePolygonRings, tracePolyline } from '../symbols';
import type { StudioInteractiveOverlay } from './types';

function drawHandleBox(painter: MapPainter, x: number, y: number, colorHex: string): void {
  const s = 1.4;
  painter.setFill('#FFFFFF', 0.96);
  painter.setStroke(colorHex, 0.3, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(x - s * 0.5, y - s * 0.5, s, s);
  painter.fill('nonzero');
  painter.stroke();
}

function drawSelectionOrHoverForItem(
  painter: MapPainter,
  studioDoc: IllustrationStudioDocument,
  item: { readonly kind: string; readonly id: string },
  vp: MapViewport,
  isHover: boolean,
): void {
  const col = isHover ? '#0EA5E9' : '#0284C7';
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  painter.save();
  painter.setStroke(col, isHover ? 0.35 : 0.45, isHover ? 0.72 : 0.95);
  painter.setDash(isHover ? [1.6, 1.2] : [2.0, 1.0]);

  if (item.kind === 'tree') {
    const t = studioDoc.trees.find((x) => x.id === item.id);
    if (t) {
      const [px, py] = worldToPaperMm(t.x, t.y, vp);
      const r = Math.max(1.2, t.radiusM * mmPerM) + 0.9;
      painter.beginPath();
      painter.arc(px, py, r, 0, Math.PI * 2);
      painter.stroke();
      if (!isHover) {
        drawHandleBox(painter, px + r, py, col);
        drawHandleBox(painter, px - r, py, col);
      }
    }
  } else if (item.kind === 'detail') {
    const d = studioDoc.details.find((x) => x.id === item.id);
    if (d) {
      const [px, py] = worldToPaperMm(d.x, d.y, vp);
      const r = Math.max(2.2, 2.5 * mmPerM);
      painter.beginPath();
      painter.rect(px - r, py - r, r * 2, r * 2);
      painter.stroke();
      if (!isHover) drawHandleBox(painter, px, py, col);
    }
  } else if (item.kind === 'text') {
    const txt = studioDoc.texts.find((x) => x.id === item.id);
    if (txt) {
      const [px, py] = worldToPaperMm(txt.x, txt.y, vp);
      const w = Math.max(6, txt.text.length * txt.fontSizePt * 0.22);
      const h = Math.max(3.5, txt.fontSizePt * 0.44);
      painter.beginPath();
      painter.rect(px - w * 0.5 - 1.2, py - h * 0.5 - 0.8, w + 2.4, h + 1.6);
      painter.stroke();
      if (!isHover) {
        drawHandleBox(painter, px - w * 0.5 - 1.2, py - h * 0.5 - 0.8, col);
        drawHandleBox(painter, px + w * 0.5 + 1.2, py + h * 0.5 + 0.8, col);
      }
    }
  } else if (item.kind === 'line') {
    const ln = studioDoc.lines.find((x) => x.id === item.id);
    if (ln && ln.points.length >= 2) {
      const pts = ln.points.map((c) => worldToPaperMm(c[0], c[1], vp));
      tracePolyline(painter, pts);
      painter.stroke();
      if (!isHover) {
        for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, col);
      }
    }
  } else if (item.kind === 'area') {
    const ar = studioDoc.areas.find((x) => x.id === item.id);
    if (ar && ar.ring.length >= 3) {
      const pts = ar.ring.map((c) => worldToPaperMm(c[0], c[1], vp));
      tracePolygonRings(painter, [pts]);
      painter.stroke();
      if (!isHover) {
        for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, col);
      }
    }
  }
  painter.restore();
}

export function renderInteractiveStudioOverlay(
  painter: MapPainter,
  studioDoc: IllustrationStudioDocument,
  overlay: StudioInteractiveOverlay,
  vp: MapViewport,
): void {
  if (overlay.hoverItem) {
    drawSelectionOrHoverForItem(painter, studioDoc, overlay.hoverItem, vp, true);
  }
  if (overlay.selectedItem) {
    drawSelectionOrHoverForItem(painter, studioDoc, overlay.selectedItem, vp, false);
  }

  const rawPts = overlay.previewPoints;
  if (!rawPts || rawPts.length === 0) return;
  const pts = rawPts.map((c) => worldToPaperMm(c[0], c[1], vp));
  const mmPerM = 1000.0 / Math.max(1, vp.scale);

  painter.save();
  painter.setStroke('#0284C7', 0.42, 0.92);
  painter.setDash([2.2, 1.2]);
  painter.setLineCap('round');

  if (pts.length === 1) {
    const r = Math.max(1.2, (overlay.previewRadiusM ?? 3.0) * mmPerM);
    painter.setFill('#0284C7', 0.14);
    painter.beginPath();
    painter.arc(pts[0][0], pts[0][1], r, 0, Math.PI * 2);
    painter.fill('nonzero');
    painter.stroke();
  } else if (overlay.previewKind === 'area' && pts.length >= 3) {
    painter.setFill('#0284C7', 0.14);
    tracePolygonRings(painter, [pts]);
    painter.fill('evenodd');
    tracePolygonRings(painter, [pts]);
    painter.stroke();
    for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, '#0284C7');
  } else {
    tracePolyline(painter, pts);
    painter.stroke();
    for (const [vx, vy] of pts) drawHandleBox(painter, vx, vy, '#0284C7');
  }
  painter.restore();
}
