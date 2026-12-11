import {
  computeDirectionalShadowVector,
  STUDIO_AREA_MATERIALS,
  type IllustrationStudioDocument,
  type StudioAreaItem,
  type StudioDetailItem,
  type StudioLineItem,
  type StudioResolvedTheme,
  type StudioTextItem,
} from '../../engine';
import type { MapPainter } from '../mapPainter';
import { worldToPaperMm, type MapViewport } from '../mapView';
import { tracePolygonRings, tracePolyline, type PaperPoint, type PaperPolygon } from '../symbols';
import { lineMidpointAndAngle, polygonLabelPointMm, ringBBox } from './geometry';
import { drawVectorHatchPattern } from './hatch';

export function drawStudioAreaItem(
  painter: MapPainter,
  area: StudioAreaItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
): void {
  if (area.ring.length < 3) return;
  const paperRing: PaperPoint[] = area.ring.map((c) => worldToPaperMm(c[0], c[1], vp));
  const mat = STUDIO_AREA_MATERIALS[area.material];
  const fillHex = area.fillHex ?? mat.fillHex;
  const strokeHex = area.strokeHex ?? mat.strokeHex;
  const opacity = Math.max(0, Math.min(1, area.opacity ?? mat.opacity));
  const rings: PaperPolygon = [paperRing];
  const pb = ringBBox(paperRing);

  painter.save();
  painter.setFill(fillHex, opacity);
  tracePolygonRings(painter, rings);
  painter.fill('evenodd');

  if (area.hatch !== 'none') {
    drawVectorHatchPattern(
      painter,
      rings,
      pb,
      area.hatch,
      strokeHex,
      Math.max(0.45, theme.hatchIntensity),
      area.hatchSpacingMm ?? mat.hatchSpacingMm,
      area.id.length * 31 + Math.round(area.ring[0][0]),
    );
  }

  painter.setStroke(strokeHex, 0.22, Math.min(1, opacity + 0.08));
  painter.setDash([]);
  painter.setLineJoin('round');
  tracePolygonRings(painter, rings);
  painter.stroke();

  if (area.label && pb.maxX - pb.minX > 6 && pb.maxY - pb.minY > 4) {
    const [lx, ly] = polygonLabelPointMm(rings);
    painter.setFont(6.8, { bold: false, italic: true, family: 'Arimo' });
    painter.drawText(area.label, lx, ly, {
      align: 'center',
      baseline: 'middle',
      colorHex: theme.text,
      haloColorHex: theme.paper,
      haloWidthMm: 0.55,
    });
  }
  painter.restore();
}

function drawScallopedHedgeLine(
  painter: MapPainter,
  pts: readonly PaperPoint[],
  wMm: number,
  fillHex: string,
  strokeHex: string,
  shadowPaperOffset: readonly [number, number] | null,
  shadowHex: string,
  shadowOpacity: number,
): void {
  if (pts.length < 2) return;
  const halfW = Math.max(0.45, wMm * 0.5);
  const lobes: Array<{ x: number; y: number; r: number }> = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const ay = pts[i][1];
    const bx = pts[i + 1][0];
    const by = pts[i + 1][1];
    const segLen = Math.hypot(bx - ax, by - ay);
    if (segLen < 0.05) continue;
    const step = Math.max(0.75, halfW * 1.15);
    const count = Math.max(2, Math.ceil(segLen / step));
    for (let k = 0; k <= count; k++) {
      const t = k / count;
      const jitter = 0.86 + ((k * 37 + i * 19) % 10) * 0.028;
      lobes.push({
        x: ax + t * (bx - ax),
        y: ay + t * (by - ay),
        r: halfW * jitter,
      });
    }
  }
  if (lobes.length === 0) return;

  if (shadowPaperOffset && Math.hypot(shadowPaperOffset[0], shadowPaperOffset[1]) > 0.05) {
    painter.save();
    painter.translate(shadowPaperOffset[0], shadowPaperOffset[1]);
    painter.setFill(shadowHex, Math.min(0.32, shadowOpacity * 0.85));
    painter.beginPath();
    for (const l of lobes) {
      painter.moveTo(l.x + l.r, l.y);
      painter.arc(l.x, l.y, l.r, 0, Math.PI * 2);
    }
    painter.fill('nonzero');
    painter.restore();
  }

  // Dark scalloped border pass then inner botanical fill pass for crisp unified silhouette
  painter.save();
  painter.setFill(strokeHex, 0.95);
  painter.beginPath();
  for (const l of lobes) {
    const rOut = l.r + 0.18;
    painter.moveTo(l.x + rOut, l.y);
    painter.arc(l.x, l.y, rOut, 0, Math.PI * 2);
  }
  painter.fill('nonzero');

  painter.setFill(fillHex, 1.0);
  painter.beginPath();
  for (const l of lobes) {
    painter.moveTo(l.x + l.r, l.y);
    painter.arc(l.x, l.y, l.r, 0, Math.PI * 2);
  }
  painter.fill('nonzero');

  // Center twig spine ("mitterkvist")
  painter.setStroke(strokeHex, 0.14, 0.7);
  painter.setDash([]);
  painter.setLineCap('round');
  tracePolyline(painter, pts);
  painter.stroke();
  painter.restore();
}

export function drawStudioLineItem(
  painter: MapPainter,
  line: StudioLineItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
  shadowConfig: IllustrationStudioDocument['shadow'],
): void {
  if (line.points.length < 2) return;
  const pts: PaperPoint[] = line.points.map((c) => worldToPaperMm(c[0], c[1], vp));
  const mmPerM = 1000.0 / Math.max(1, vp.scale);

  painter.save();
  if (line.kind === 'hack') {
    const wMm = Math.max(0.9, (line.widthM ?? 1.4) * mmPerM);
    let shadowOff: [number, number] | null = null;
    if (shadowConfig.enabled) {
      const [dxM, dyM] = computeDirectionalShadowVector(
        shadowConfig.azimuthDeg,
        shadowConfig.lengthFactor,
        1.4,
      );
      shadowOff = [dxM * mmPerM, -dyM * mmPerM];
    }
    drawScallopedHedgeLine(
      painter,
      pts,
      wMm,
      line.colorHex ?? theme.hedgeFillHex,
      theme.hedgeStrokeHex,
      shadowOff,
      shadowConfig.colorHex || theme.shadowColorHex,
      shadowConfig.opacity,
    );
  } else if (line.kind === 'gangstrak') {
    const wMm = Math.max(0.9, (line.widthM ?? 2.0) * mmPerM);
    painter.setStroke(theme.gangvag[0], wMm, 0.95);
    painter.setLineCap('round');
    painter.setLineJoin('round');
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();

    painter.setStroke(line.colorHex ?? theme.gangvag[1], 0.24, 0.92);
    painter.setLineCap('butt');
    painter.setDash([1.9, 1.3]);
    tracePolyline(painter, pts);
    painter.stroke();
  } else if (line.kind === 'cykelstrak') {
    const wMm = Math.max(1.0, (line.widthM ?? 2.4) * mmPerM);
    const col = line.colorHex ?? '#B35D48';
    painter.setStroke(col, wMm, 0.26);
    painter.setLineCap('round');
    painter.setLineJoin('round');
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();

    painter.setStroke(col, 0.26, 0.92);
    painter.setLineCap('butt');
    painter.setDash([1.8, 1.2]);
    tracePolyline(painter, pts);
    painter.stroke();
  } else if (line.kind === 'mur_kantsten') {
    const wMm = Math.max(0.45, (line.widthM ?? 0.45) * mmPerM);
    const col = line.colorHex ?? theme.ink;
    painter.setStroke(col, wMm, 0.96);
    painter.setLineCap('square');
    painter.setLineJoin('miter');
    painter.setDash([]);
    tracePolyline(painter, pts);
    painter.stroke();

    painter.setStroke(theme.paper, Math.max(0.14, wMm * 0.28), 0.72);
    tracePolyline(painter, pts);
    painter.stroke();
  } else if (line.kind === 'siktlinje') {
    const col = line.colorHex ?? theme.accent;
    painter.setStroke(col, 0.3, 0.92);
    painter.setDash([3.8, 1.2, 0.5, 1.2]);
    painter.setLineCap('butt');
    tracePolyline(painter, pts);
    painter.stroke();

    // Origin circle at start
    painter.setDash([]);
    painter.setFill(theme.paper, 1.0);
    painter.setStroke(col, 0.26, 0.95);
    painter.beginPath();
    painter.arc(pts[0][0], pts[0][1], 0.7, 0, Math.PI * 2);
    painter.fill('nonzero');
    painter.stroke();

    // Sight cone at end
    const pPrev = pts[pts.length - 2];
    const pEnd = pts[pts.length - 1];
    const ang = Math.atan2(pEnd[1] - pPrev[1], pEnd[0] - pPrev[0]);
    const coneLen = 2.6;
    const spread = 0.36;
    painter.beginPath();
    painter.moveTo(
      pEnd[0] - Math.cos(ang - spread) * coneLen,
      pEnd[1] - Math.sin(ang - spread) * coneLen,
    );
    painter.lineTo(pEnd[0], pEnd[1]);
    painter.lineTo(
      pEnd[0] - Math.cos(ang + spread) * coneLen,
      pEnd[1] - Math.sin(ang + spread) * coneLen,
    );
    painter.stroke();
  } else if (line.kind === 'pil') {
    const col = line.colorHex ?? theme.ink;
    painter.setStroke(col, 0.36, 0.96);
    painter.setDash([]);
    painter.setLineCap('round');
    painter.setLineJoin('round');
    tracePolyline(painter, pts);
    painter.stroke();

    const pPrev = pts[pts.length - 2];
    const pEnd = pts[pts.length - 1];
    const ang = Math.atan2(pEnd[1] - pPrev[1], pEnd[0] - pPrev[0]);
    const headLen = 2.2;
    const wing = 0.42;
    painter.setFill(col, 0.98);
    painter.beginPath();
    painter.moveTo(pEnd[0], pEnd[1]);
    painter.lineTo(
      pEnd[0] - Math.cos(ang - wing) * headLen,
      pEnd[1] - Math.sin(ang - wing) * headLen,
    );
    painter.lineTo(
      pEnd[0] - Math.cos(ang + wing) * headLen,
      pEnd[1] - Math.sin(ang + wing) * headLen,
    );
    painter.closePath();
    painter.fill('nonzero');
  }

  if (line.label) {
    const mid = lineMidpointAndAngle(pts);
    if (mid && mid.lengthMm >= 4) {
      painter.save();
      painter.translate(mid.x, mid.y);
      painter.rotate(mid.angleRad);
      painter.setFont(6.5, { bold: false, italic: line.kind === 'siktlinje', family: 'Arimo' });
      painter.drawText(line.label, 0, -1.2, {
        align: 'center',
        baseline: 'bottom',
        colorHex: line.colorHex ?? theme.text,
        haloColorHex: theme.paper,
        haloWidthMm: 0.55,
      });
      painter.restore();
    }
  }
  painter.restore();
}

export function drawStudioDetailItem(
  painter: MapPainter,
  detail: StudioDetailItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
): void {
  const [px, py] = worldToPaperMm(detail.x, detail.y, vp);
  const mmPerM = 1000.0 / Math.max(1, vp.scale);
  const sc = Math.max(0.5, Math.min(3, detail.scale ?? 1.0));
  const baseR = Math.max(1.3, 1.8 * mmPerM) * sc;
  const rad = (detail.rotationDeg * Math.PI) / 180;

  painter.save();
  painter.translate(px, py);
  if (Math.abs(rad) > 1e-6) painter.rotate(rad);
  painter.setDash([]);

  if (detail.kind === 'entre') {
    // Architectural folded entrance arrow
    painter.setFill(theme.entre[0], 1.0);
    painter.setStroke(theme.entre[1], 0.24, 1.0);
    painter.beginPath();
    painter.moveTo(0, -baseR);
    painter.lineTo(baseR * 0.78, baseR * 0.72);
    painter.lineTo(0, baseR * 0.36);
    painter.lineTo(-baseR * 0.78, baseR * 0.72);
    painter.closePath();
    painter.fill('nonzero');
    painter.stroke();
  } else if (detail.kind === 'bank') {
    // Plan-view park bench with wooden slats
    const bw = baseR * 1.45;
    const bh = baseR * 0.62;
    painter.setFill('#C9A87C', 1.0);
    painter.setStroke(theme.ink, 0.18, 0.95);
    painter.beginPath();
    painter.rect(-bw * 0.5, -bh * 0.5, bw, bh);
    painter.fill('nonzero');
    painter.stroke();

    painter.setStroke('#6B4F30', 0.12, 0.85);
    painter.beginPath();
    painter.moveTo(-bw * 0.45, -bh * 0.16);
    painter.lineTo(bw * 0.45, -bh * 0.16);
    painter.moveTo(-bw * 0.45, bh * 0.16);
    painter.lineTo(bw * 0.45, bh * 0.16);
    painter.stroke();
  } else if (detail.kind === 'cykel') {
    // Bicycle rack plan icon (parallel U-bars inside pad)
    const rw = baseR * 1.35;
    const rh = baseR * 0.9;
    painter.setFill(theme.paper, 0.88);
    painter.setStroke(theme.ink, 0.16, 0.85);
    painter.beginPath();
    painter.rect(-rw * 0.5, -rh * 0.5, rw, rh);
    painter.fill('nonzero');
    painter.stroke();

    painter.setStroke(theme.accent, 0.2, 0.95);
    painter.beginPath();
    for (const dx of [-rw * 0.28, 0, rw * 0.28]) {
      painter.moveTo(dx, -rh * 0.32);
      painter.lineTo(dx, rh * 0.32);
    }
    painter.stroke();
  } else if (detail.kind === 'aktivitet') {
    // Concentric plaza / meeting node
    painter.setFill(theme.torg[0], 0.95);
    painter.setStroke(theme.accent, 0.26, 0.95);
    painter.beginPath();
    painter.arc(0, 0, baseR * 0.95, 0, Math.PI * 2);
    painter.fill('nonzero');
    painter.stroke();

    painter.setStroke(theme.ink, 0.15, 0.85);
    painter.beginPath();
    painter.arc(0, 0, baseR * 0.48, 0, Math.PI * 2);
    painter.moveTo(-baseR * 0.72, 0);
    painter.lineTo(baseR * 0.72, 0);
    painter.moveTo(0, -baseR * 0.72);
    painter.lineTo(0, baseR * 0.72);
    painter.stroke();
  }

  painter.restore();
}

export function drawStudioTextItem(
  painter: MapPainter,
  item: StudioTextItem,
  vp: MapViewport,
  theme: StudioResolvedTheme,
): void {
  if (!item.text) return;
  const [px, py] = worldToPaperMm(item.x, item.y, vp);
  const rad = (-item.rotationDeg * Math.PI) / 180;
  const isBold = item.style === 'rubrik' || item.style === 'platsnamn';
  const isItalic = item.style === 'anteckning';
  const defaultColor =
    item.style === 'rubrik'
      ? theme.ink
      : item.style === 'anteckning'
        ? theme.muted
        : theme.text;
  const letterSpacingPt =
    item.style === 'rubrik' ? 0.6 : item.style === 'platsnamn' ? 0.35 : 0;

  painter.save();
  painter.translate(px, py);
  if (Math.abs(rad) > 1e-6) painter.rotate(rad);
  painter.setFont(item.fontSizePt, { bold: isBold, italic: isItalic, family: 'Arimo' });
  painter.drawText(item.text, 0, 0, {
    align: 'center',
    baseline: 'middle',
    colorHex: item.colorHex ?? defaultColor,
    haloColorHex: theme.paper,
    haloWidthMm: item.style === 'rubrik' ? 0.75 : 0.6,
    letterSpacingPt,
  });
  painter.restore();
}
