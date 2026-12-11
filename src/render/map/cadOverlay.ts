import { SBK_DASH_MM } from '../../engine';
import type { MapPainter } from '../mapPainter';
import {
  drawCrossMarker,
  drawSecondaryEgenskapsBorder,
  tracePolygonRings,
  tracePolyline,
  type PaperPolygon,
} from '../symbols';
import { lineMidpointAndAngle, worldToPaperMm } from './geometry';
import type { CadOverlayInput, MapViewport } from './types';

const SNAP_MODE_LABEL_SV: Readonly<Record<string, string>> = {
  vertex: 'Hörn',
  endpoint: 'Ändpunkt',
  midpoint: 'Mittpunkt',
  intersection: 'Skärning',
  nearest: 'Närmast på linje',
  perpendicular: 'Vinkelrätt',
  parallel: 'Parallellt',
  extension: 'Förlängning',
  grid: 'Rutnät',
};

export function renderCadOverlayToPainter(
  painter: MapPainter,
  overlay: CadOverlayInput,
  vp: MapViewport,
): void {
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const markerMm = 1.8;
  const thinMm = 0.35;
  const medMm = 0.55;

  painter.save();

  // 0. Unbound / newly drawn boundary edges (always visible even before Fyll yta!)
  if (overlay.unboundBoundaryEdges && overlay.unboundBoundaryEdges.length > 0) {
    for (const be of overlay.unboundBoundaryEdges) {
      if (be.points.length < 2) continue;
      const pts = be.points.map((c) => worldToPaperMm(c[0], c[1], vp));
      if (be.role === 'sekundar_egenskapsgrans') {
        drawSecondaryEgenskapsBorder(painter, [pts], 0.32);
      } else if (be.role === 'administrativ_grans') {
        painter.setStroke('#000000', 0.52, 0.98);
        painter.setDash(SBK_DASH_MM.dashdotdot);
        painter.setLineCap('butt');
        tracePolyline(painter, pts);
        painter.stroke();
        painter.setDash([]);
        if (be.label) {
          const mid = lineMidpointAndAngle(pts);
          if (mid && mid.lengthMm >= 5) {
            painter.save();
            painter.translate(mid.x, mid.y);
            painter.rotate(mid.angleRad);
            painter.setFont(7.2, { bold: true, family: 'Arimo' });
            painter.drawText(be.label, 0, -1.3, {
              align: 'center',
              baseline: 'bottom',
              colorHex: '#000000',
              haloColorHex: '#FFFFFF',
              haloWidthMm: 0.7,
            });
            painter.restore();
          }
        }
      } else if (be.role === 'planomradesgrans') {
        painter.setStroke('#000000', 0.7, 1.0);
        painter.setDash([]);
        painter.setLineCap('square');
        painter.setLineJoin('miter');
        tracePolyline(painter, pts);
        painter.stroke();
      } else if (be.role === 'anvandningsgrans') {
        painter.setStroke('#0f172a', 0.4, 0.96);
        painter.setDash(SBK_DASH_MM.dashdot);
        painter.setLineCap('butt');
        tracePolyline(painter, pts);
        painter.stroke();
        painter.setDash([]);
      } else {
        // egenskapsgrans / other boundary
        painter.setStroke('#0f172a', 0.34, 0.94);
        painter.setDash(SBK_DASH_MM.dash);
        painter.setLineCap('butt');
        tracePolyline(painter, pts);
        painter.stroke();
        painter.setDash([]);
      }
    }
  }

  // 0b. Non-legal illustration lines & texts in CAD canvas
  if (overlay.illustrationLines && overlay.illustrationLines.length > 0) {
    for (const il of overlay.illustrationLines) {
      if (il.points.length < 2) continue;
      const pts = il.points.map((c) => worldToPaperMm(c[0], c[1], vp));
      painter.setStroke(il.selected ? '#0284c7' : '#64748b', il.selected ? 0.55 : 0.32, 0.9);
      painter.setDash([2.6, 1.4]);
      painter.setLineCap('butt');
      tracePolyline(painter, pts);
      painter.stroke();
      painter.setDash([]);
    }
  }

  if (overlay.illustrationTexts && overlay.illustrationTexts.length > 0) {
    for (const it of overlay.illustrationTexts) {
      const [px, py] = worldToPaperMm(it.coord[0], it.coord[1], vp);
      const rad = (-it.rotationDeg * Math.PI) / 180;
      painter.save();
      painter.translate(px, py);
      if (Math.abs(rad) > 1e-6) painter.rotate(rad);
      painter.setFont(it.fontSizePt, { bold: false, family: 'Arimo' });
      painter.drawText(it.text, 0, 0, {
        align: 'center',
        baseline: 'middle',
        colorHex: it.selected ? '#0284c7' : '#334155',
        haloColorHex: '#FFFFFF',
        haloWidthMm: 0.75,
      });
      if (it.selected) {
        const w = Math.max(4, it.text.length * (it.fontSizePt * 0.22));
        const h = Math.max(3, it.fontSizePt * 0.42);
        painter.setStroke('#0284c7', 0.32, 0.95);
        painter.setDash([1.6, 1.0]);
        painter.beginPath();
        painter.rect(-w * 0.5 - 1.2, -h * 0.5 - 0.8, w + 2.4, h + 1.6);
        painter.stroke();
        painter.setDash([]);
      }
      painter.restore();
    }
  }

  // 1. Selected polygons, lines & points
  if (overlay.selectedPolygonRings && overlay.selectedPolygonRings.length > 0) {
    const paperRings: PaperPolygon = overlay.selectedPolygonRings.map((ring) =>
      ring.map((c) => worldToPaperMm(c[0], c[1], vp)),
    );
    painter.setFill('#0284c7', 0.14);
    tracePolygonRings(painter, paperRings);
    painter.fill('evenodd');
    painter.setStroke('#0284c7', medMm * 1.35, 0.95);
    painter.setDash([]);
    tracePolygonRings(painter, paperRings);
    painter.stroke();
  }

  if (overlay.selectedLines && overlay.selectedLines.length > 0) {
    painter.setStroke('#0284c7', medMm * 1.4, 0.95);
    painter.setDash([]);
    for (const line of overlay.selectedLines) {
      if (line.length < 2) continue;
      const pts = line.map((c) => worldToPaperMm(c[0], c[1], vp));
      tracePolyline(painter, pts);
      painter.stroke();
    }
  }

  if (overlay.selectedPoints && overlay.selectedPoints.length > 0) {
    for (const pt of overlay.selectedPoints) {
      const [px, py] = worldToPaperMm(pt[0], pt[1], vp);
      painter.setStroke('#0284c7', medMm, 0.98);
      painter.setFill('#ffffff', 0.85);
      painter.beginPath();
      painter.arc(px, py, markerMm * 1.15, 0, Math.PI * 2);
      painter.fill();
      painter.stroke();
    }
  }

  // 1b. Red delete-tool hover target highlight
  if (overlay.hoveredDeleteTarget) {
    const dt = overlay.hoveredDeleteTarget;
    if (dt.rings && dt.rings.length > 0) {
      const paperRings: PaperPolygon = dt.rings.map((ring) =>
        ring.map((c) => worldToPaperMm(c[0], c[1], vp)),
      );
      painter.setFill('#dc2626', 0.22);
      tracePolygonRings(painter, paperRings);
      painter.fill('evenodd');
      painter.setStroke('#dc2626', medMm * 1.5, 0.98);
      painter.setDash([]);
      tracePolygonRings(painter, paperRings);
      painter.stroke();
    }
    if (dt.lines && dt.lines.length > 0) {
      painter.setStroke('#dc2626', medMm * 1.6, 0.98);
      painter.setDash([]);
      for (const line of dt.lines) {
        if (line.length < 2) continue;
        tracePolyline(painter, line.map((c) => worldToPaperMm(c[0], c[1], vp)));
        painter.stroke();
      }
    }
    if (dt.points && dt.points.length > 0) {
      for (const pt of dt.points) {
        const [px, py] = worldToPaperMm(pt[0], pt[1], vp);
        painter.setStroke('#dc2626', medMm * 1.4, 0.98);
        painter.setFill('#fecaca', 0.85);
        painter.beginPath();
        painter.arc(px, py, markerMm * 1.3, 0, Math.PI * 2);
        painter.fill();
        painter.stroke();
      }
    }
  }

  // 1c. AutoCAD selection / delete sweep box
  if (overlay.selectionBox) {
    const [ax, ay] = worldToPaperMm(overlay.selectionBox.a[0], overlay.selectionBox.a[1], vp);
    const [bx, by] = worldToPaperMm(overlay.selectionBox.b[0], overlay.selectionBox.b[1], vp);
    const rx = Math.min(ax, bx);
    const ry = Math.min(ay, by);
    const rw = Math.abs(bx - ax);
    const rh = Math.abs(by - ay);
    const col =
      overlay.selectionBox.mode === 'delete'
        ? '#dc2626'
        : overlay.selectionBox.mode === 'crossing'
          ? '#16a34a'
          : '#0284c7';
    painter.setFill(col, overlay.selectionBox.mode === 'delete' ? 0.14 : 0.12);
    painter.beginPath();
    painter.rect(rx, ry, rw, rh);
    painter.fill('nonzero');
    painter.setStroke(col, 0.45, 0.96);
    painter.setDash(overlay.selectionBox.mode === 'window' ? [] : [2.2, 1.3]);
    painter.beginPath();
    painter.rect(rx, ry, rw, rh);
    painter.stroke();
    painter.setDash([]);
  }

  // 2. Magic fill / rectangle / split / stamp preview polygons
  if (overlay.previewPolygonRings && overlay.previewPolygonRings.length > 0) {
    const paperRings: PaperPolygon = overlay.previewPolygonRings.map((ring) =>
      ring.map((c) => worldToPaperMm(c[0], c[1], vp)),
    );
    const col =
      overlay.previewValid === false || overlay.previewTone === 'remove'
        ? '#dc2626'
        : overlay.previewTone === 'warn'
          ? '#d97706'
          : '#15803d';
    painter.setFill(col, overlay.previewTone === 'remove' ? 0.2 : 0.24);
    tracePolygonRings(painter, paperRings);
    painter.fill('evenodd');
    painter.setStroke(col, medMm, 0.95);
    painter.setDash([2.0, 1.0]);
    tracePolygonRings(painter, paperRings);
    painter.stroke();
    painter.setDash([]);
  }

  // 2b. Pick-from-CAD hover preview
  if (overlay.cadPickPreview && overlay.cadPickPreview.coords.length >= 2) {
    const pts = overlay.cadPickPreview.coords.map((c) => worldToPaperMm(c[0], c[1], vp));
    if (overlay.cadPickPreview.isPolygon && pts.length >= 4) {
      painter.setFill('#9a4a2c', 0.16);
      tracePolygonRings(painter, [pts]);
      painter.fill('evenodd');
    }
    painter.setStroke('#9a4a2c', medMm * 1.5, 0.96);
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();
  }

  // 3. Open gaps & loose ends (red diagnostic highlights)
  if (overlay.openGaps && overlay.openGaps.length > 0) {
    painter.setStroke('#dc2626', medMm * 1.4, 0.98);
    painter.setDash([1.5, 1.0]);
    for (const g of overlay.openGaps) {
      const a = worldToPaperMm(g.ax, g.ay, vp);
      const b = worldToPaperMm(g.bx, g.by, vp);
      tracePolyline(painter, [a, b]);
      painter.stroke();
      for (const [px, py] of [a, b]) {
        painter.beginPath();
        painter.arc(px, py, markerMm * 0.9, 0, Math.PI * 2);
        painter.stroke();
      }
    }
    painter.setDash([]);
  }

  if (overlay.looseEnds && overlay.looseEnds.length > 0) {
    painter.setStroke('#dc2626', medMm, 0.98);
    painter.setFill('#fecaca', 0.85);
    for (const pt of overlay.looseEnds) {
      const [px, py] = worldToPaperMm(pt[0], pt[1], vp);
      painter.beginPath();
      painter.arc(px, py, markerMm * 0.85, 0, Math.PI * 2);
      painter.fill();
      painter.stroke();
    }
  }

  // 4. Smart guides (perpendicular, parallel, extension)
  if (overlay.smartGuideLines && overlay.smartGuideLines.length > 0) {
    painter.setStroke('#0891b2', thinMm, 0.85);
    painter.setDash([1.6, 1.2]);
    for (const guide of overlay.smartGuideLines) {
      const a = worldToPaperMm(guide.a[0], guide.a[1], vp);
      const b = worldToPaperMm(guide.b[0], guide.b[1], vp);
      tracePolyline(painter, [a, b]);
      painter.stroke();
    }
    painter.setDash([]);
  }

  // 5. Draft polyline & rubber-band segment
  const draft = overlay.draftPoints ?? [];
  if (draft.length > 0) {
    const paperDraft = draft.map((c) => worldToPaperMm(c[0], c[1], vp));
    if (paperDraft.length >= 2) {
      painter.setStroke('#0f766e', medMm, 0.95);
      painter.setDash([]);
      tracePolyline(painter, paperDraft);
      painter.stroke();
    }
    if (overlay.previewLineTo) {
      const last = paperDraft[paperDraft.length - 1];
      const target = worldToPaperMm(overlay.previewLineTo[0], overlay.previewLineTo[1], vp);
      painter.setStroke('#0f766e', thinMm * 1.2, 0.85);
      painter.setDash([1.8, 1.1]);
      tracePolyline(painter, [last, target]);
      painter.stroke();
      painter.setDash([]);

      const dx = target[0] - last[0];
      const dy = target[1] - last[1];
      const paperLen = Math.hypot(dx, dy);
      if (paperLen > 5 && mmPerM > 0) {
        const lastW = draft[draft.length - 1];
        const worldLen = Math.hypot(
          overlay.previewLineTo[0] - lastW[0],
          overlay.previewLineTo[1] - lastW[1],
        );
        const midX = 0.5 * (last[0] + target[0]);
        const midY = 0.5 * (last[1] + target[1]);
        painter.setFont(7.5, { bold: true });
        painter.drawText(`${worldLen.toFixed(2).replace('.', ',')} m`, midX, midY - 1.4, {
          align: 'center',
          baseline: 'bottom',
          colorHex: '#0f766e',
          haloColorHex: '#ffffff',
          haloWidthMm: 0.7,
        });
      }
    }
    for (let i = 0; i < paperDraft.length; i++) {
      const [px, py] = paperDraft[i];
      painter.setFill(i === 0 ? '#0f766e' : '#ffffff', 0.95);
      painter.setStroke('#0f766e', thinMm, 1);
      painter.beginPath();
      painter.arc(px, py, i === 0 ? markerMm * 0.85 : markerMm * 0.6, 0, Math.PI * 2);
      painter.fill();
      painter.stroke();
    }
  }

  // 6. Editable vertex handles
  if (overlay.editableVertices && overlay.editableVertices.length > 0) {
    for (const vh of overlay.editableVertices) {
      const [px, py] = worldToPaperMm(vh.coord[0], vh.coord[1], vp);
      const r = vh.active ? markerMm * 0.95 : markerMm * 0.7;
      painter.setFill(vh.active ? '#f59e0b' : vh.kind === 'node' ? '#ffffff' : '#e0f2fe', 0.96);
      painter.setStroke(vh.active ? '#b45309' : '#0284c7', thinMm, 1);
      painter.beginPath();
      if (vh.kind === 'node') {
        painter.rect(px - r, py - r, r * 2, r * 2);
      } else {
        painter.arc(px, py, r, 0, Math.PI * 2);
      }
      painter.fill();
      painter.stroke();
    }
  }

  // 7. Step 3 Granska issue highlight crosshair
  if (overlay.highlightPoint) {
    const [hx, hy] = worldToPaperMm(overlay.highlightPoint.x, overlay.highlightPoint.y, vp);
    const col =
      overlay.highlightPoint.severity === 'warning'
        ? '#d97706'
        : overlay.highlightPoint.severity === 'info'
          ? '#0284c7'
          : '#dc2626';
    painter.setStroke(col, medMm * 1.4, 0.95);
    painter.setFill(col, 0.12);
    painter.beginPath();
    painter.arc(hx, hy, markerMm * 2.2, 0, Math.PI * 2);
    painter.fill();
    painter.stroke();
    drawCrossMarker(painter, hx, hy, markerMm * 1.6, col, medMm);
  }

  // 8. Active snap marker + label
  if (overlay.snapMarker) {
    const [sx, sy] = worldToPaperMm(overlay.snapMarker.at[0], overlay.snapMarker.at[1], vp);
    const mode = overlay.snapMarker.mode;
    const r = markerMm * 0.95;
    painter.setStroke('#c2410c', medMm * 1.1, 1);
    painter.setFill('#fff7ed', 0.9);
    painter.setDash([]);

    if (mode === 'vertex' || mode === 'endpoint') {
      painter.beginPath();
      painter.rect(sx - r, sy - r, r * 2, r * 2);
      painter.fill();
      painter.stroke();
    } else if (mode === 'midpoint') {
      painter.beginPath();
      painter.moveTo(sx, sy - r * 1.15);
      painter.lineTo(sx + r * 1.05, sy + r * 0.85);
      painter.lineTo(sx - r * 1.05, sy + r * 0.85);
      painter.closePath();
      painter.fill();
      painter.stroke();
    } else if (mode === 'intersection') {
      painter.beginPath();
      painter.moveTo(sx - r, sy - r);
      painter.lineTo(sx + r, sy + r);
      painter.moveTo(sx - r, sy + r);
      painter.lineTo(sx + r, sy - r);
      painter.stroke();
    } else if (mode === 'perpendicular') {
      painter.beginPath();
      painter.moveTo(sx - r, sy - r);
      painter.lineTo(sx - r, sy + r);
      painter.lineTo(sx + r, sy + r);
      painter.moveTo(sx - r, sy + r * 0.25);
      painter.lineTo(sx - r * 0.25, sy + r * 0.25);
      painter.lineTo(sx - r * 0.25, sy + r);
      painter.stroke();
    } else if (mode === 'parallel') {
      painter.beginPath();
      painter.moveTo(sx - r * 0.7, sy + r);
      painter.lineTo(sx + r * 0.2, sy - r);
      painter.moveTo(sx - r * 0.1, sy + r);
      painter.lineTo(sx + r * 0.8, sy - r);
      painter.stroke();
    } else if (mode === 'grid') {
      drawCrossMarker(painter, sx, sy, r, '#c2410c', medMm);
    } else {
      painter.beginPath();
      painter.moveTo(sx, sy - r * 1.1);
      painter.lineTo(sx + r * 1.1, sy);
      painter.lineTo(sx, sy + r * 1.1);
      painter.lineTo(sx - r * 1.1, sy);
      painter.closePath();
      painter.fill();
      painter.stroke();
    }

    const label = overlay.snapMarker.label ?? SNAP_MODE_LABEL_SV[mode] ?? mode;
    painter.setFont(7.0, { bold: true });
    painter.drawText(label, sx + r * 1.4, sy - r * 0.8, {
      align: 'left',
      baseline: 'bottom',
      colorHex: '#9a3412',
      haloColorHex: '#ffffff',
      haloWidthMm: 0.7,
    });
  }

  painter.restore();
}
