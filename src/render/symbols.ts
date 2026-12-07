import type { MapPainter } from './mapPainter';

export type PaperPoint = readonly [number, number];
export type PaperRing = readonly PaperPoint[];
export type PaperPolygon = readonly PaperRing[];

export interface PaperBBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export const SBK_DASH_MM: Readonly<Record<string, readonly number[]>> = {
  dash: [3.2, 1.6],
  dashdot: [4.5, 1.2, 0.35, 1.2],
  dashdotdot: [4.5, 1.0, 0.35, 1.0, 0.35, 1.0],
};

export function tracePolygonRings(painter: MapPainter, rings: PaperPolygon): void {
  painter.beginPath();
  for (const ring of rings) {
    if (ring.length < 2) continue;
    painter.moveTo(ring[0][0], ring[0][1]);
    for (let i = 1; i < ring.length; i++) {
      painter.lineTo(ring[i][0], ring[i][1]);
    }
    painter.closePath();
  }
}

export function tracePolyline(painter: MapPainter, pts: readonly PaperPoint[]): void {
  if (pts.length < 2) return;
  painter.beginPath();
  painter.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    painter.lineTo(pts[i][0], pts[i][1]);
  }
}

export function drawPrickmarkPattern(
  painter: MapPainter,
  rings: PaperPolygon,
  bbox: PaperBBox,
  originMm: PaperPoint = [0, 0],
): void {
  const spacing = 2.2;
  const radius = 0.18;
  const startX =
    Math.floor((bbox.minX - originMm[0]) / spacing) * spacing + originMm[0];
  const startY =
    Math.floor((bbox.minY - originMm[1]) / spacing) * spacing + originMm[1];

  painter.save();
  tracePolygonRings(painter, rings);
  painter.clip('evenodd');

  painter.setFill('#000000', 1.0);
  painter.beginPath();
  for (let y = startY; y <= bbox.maxY + spacing; y += spacing) {
    for (let x = startX; x <= bbox.maxX + spacing; x += spacing) {
      painter.moveTo(x + radius, y);
      painter.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  painter.fill('nonzero');
  painter.restore();
}

export function drawKorsmarkPattern(
  painter: MapPainter,
  rings: PaperPolygon,
  bbox: PaperBBox,
  originMm: PaperPoint = [0, 0],
): void {
  const spacing = 2.6;
  const halfArm = 0.65;
  const startX =
    Math.floor((bbox.minX - originMm[0]) / spacing) * spacing + originMm[0];
  const startY =
    Math.floor((bbox.minY - originMm[1]) / spacing) * spacing + originMm[1];

  painter.save();
  tracePolygonRings(painter, rings);
  painter.clip('evenodd');

  painter.setStroke('#000000', 0.2, 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');
  painter.beginPath();
  for (let y = startY; y <= bbox.maxY + spacing; y += spacing) {
    for (let x = startX; x <= bbox.maxX + spacing; x += spacing) {
      painter.moveTo(x - halfArm, y);
      painter.lineTo(x + halfArm, y);
      painter.moveTo(x, y - halfArm);
      painter.lineTo(x, y + halfArm);
    }
  }
  painter.stroke();
  painter.restore();
}

export function drawRingmarkPattern(
  painter: MapPainter,
  rings: PaperPolygon,
  bbox: PaperBBox,
  originMm: PaperPoint = [0, 0],
): void {
  const spacing = 2.6;
  const radius = 0.52;
  const startX =
    Math.floor((bbox.minX - originMm[0]) / spacing) * spacing + originMm[0];
  const startY =
    Math.floor((bbox.minY - originMm[1]) / spacing) * spacing + originMm[1];

  painter.save();
  tracePolygonRings(painter, rings);
  painter.clip('evenodd');

  painter.setStroke('#000000', 0.2, 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');
  painter.beginPath();
  for (let y = startY; y <= bbox.maxY + spacing; y += spacing) {
    for (let x = startX; x <= bbox.maxX + spacing; x += spacing) {
      painter.moveTo(x + radius, y);
      painter.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  painter.stroke();
  painter.restore();
}

export function drawUndermarkPattern(
  painter: MapPainter,
  rings: PaperPolygon,
  bbox: PaperBBox,
): void {
  const spacing = 2.5;
  const w = bbox.maxX - bbox.minX;
  const h = bbox.maxY - bbox.minY;
  const span = w + h;

  painter.save();
  tracePolygonRings(painter, rings);
  painter.clip('evenodd');

  painter.setStroke('#1A1A1A', 0.25, 1.0);
  painter.setDash([2.4, 1.5]);
  painter.setLineCap('butt');
  painter.beginPath();
  for (let d = -h; d <= w + h; d += spacing) {
    const x0 = bbox.minX + d;
    const y0 = bbox.maxY;
    const x1 = x0 + span;
    const y1 = y0 - span;
    painter.moveTo(x0, y0);
    painter.lineTo(x1, y1);
  }
  painter.stroke();
  painter.restore();
}

export function walkPolylineMarkers(
  pts: readonly PaperPoint[],
  intervalMm: number,
  onPoint: (xMm: number, yMm: number, angleRad: number) => void,
): void {
  if (pts.length < 2 || intervalMm <= 0) return;
  let nextAt = intervalMm * 0.5;
  let accum = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const ay = pts[i][1];
    const bx = pts[i + 1][0];
    const by = pts[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const segLen = Math.hypot(dx, dy);
    if (segLen <= 1e-9) continue;
    const angle = Math.atan2(dy, dx);

    while (accum + segLen >= nextAt) {
      const t = (nextAt - accum) / segLen;
      onPoint(ax + t * dx, ay + t * dy, angle);
      nextAt += intervalMm;
    }
    accum += segLen;
  }
}

export function drawSecondaryEgenskapsBorder(
  painter: MapPainter,
  rings: PaperPolygon,
  widthMm: number,
): void {
  painter.save();
  painter.setStroke('#000000', widthMm, 1.0);
  painter.setDash(SBK_DASH_MM.dash);
  painter.setLineCap('butt');
  painter.setLineJoin('miter');
  tracePolygonRings(painter, rings);
  painter.stroke();

  painter.setDash([]);
  painter.setStroke('#000000', 0.3, 1.0);
  const halfCross = 1.2;
  painter.beginPath();
  for (const ring of rings) {
    walkPolylineMarkers(ring, 9.0, (x, y, ang) => {
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      painter.moveTo(x - halfCross * c, y - halfCross * s);
      painter.lineTo(x + halfCross * c, y + halfCross * s);
      painter.moveTo(x + halfCross * s, y - halfCross * c);
      painter.lineTo(x - halfCross * s, y + halfCross * c);
    });
  }
  painter.stroke();
  painter.restore();
}

export function drawEgenskapslinjeSymbol(
  painter: MapPainter,
  line: readonly PaperPoint[],
  symbolTyp: string,
): void {
  if (line.length < 2) return;
  const sym = symbolTyp.trim().toLowerCase();

  painter.save();
  painter.setLineJoin('miter');
  if (sym === 'utfartsforbud') {
    painter.setStroke('#000000', 0.32, 1.0);
    painter.setDash([]);
    painter.setLineCap('butt');
    tracePolyline(painter, line);
    painter.stroke();

    const r = 1.05;
    const centers: PaperPoint[] = [];
    walkPolylineMarkers(line, 4.2, (x, y) => {
      centers.push([x, y]);
    });
    if (centers.length > 0) {
      painter.setFill('#FFFFFF', 1.0);
      painter.setStroke('#000000', 0.32, 1.0);
      painter.beginPath();
      for (const [cx, cy] of centers) {
        painter.moveTo(cx + r, cy);
        painter.arc(cx, cy, r, 0, Math.PI * 2);
      }
      painter.fill('nonzero');
      painter.stroke();
    }
  } else if (sym === 'stangsel') {
    painter.setStroke('#000000', 0.3, 1.0);
    painter.setDash([]);
    painter.setLineCap('butt');
    tracePolyline(painter, line);
    painter.stroke();

    const r = 1.0;
    painter.setFill('#000000', 1.0);
    painter.beginPath();
    walkPolylineMarkers(line, 4.2, (x, y) => {
      painter.moveTo(x + r, y);
      painter.arc(x, y, r, 0, Math.PI * 2);
    });
    painter.fill('nonzero');
  } else if (sym === 'fasadliv') {
    painter.setStroke('#000000', 0.5, 1.0);
    painter.setDash([]);
    painter.setLineCap('square');
    tracePolyline(painter, line);
    painter.stroke();

    painter.setStroke('#000000', 0.32, 1.0);
    painter.setLineCap('butt');
    painter.beginPath();
    walkPolylineMarkers(line, 3.5, (x, y, ang) => {
      const nx = Math.sin(ang);
      const ny = -Math.cos(ang);
      painter.moveTo(x, y);
      painter.lineTo(x + nx * 1.6, y + ny * 1.6);
    });
    painter.stroke();
  } else {
    painter.setStroke('#000000', 0.28, 1.0);
    painter.setDash(SBK_DASH_MM.dash);
    painter.setLineCap('butt');
    tracePolyline(painter, line);
    painter.stroke();
  }
  painter.restore();
}

export function drawHeightPointMarker(
  painter: MapPainter,
  xMm: number,
  yMm: number,
): void {
  const r = 1.2;
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.setStroke('#000000', 0.3, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.arc(xMm, yMm, r, 0, Math.PI * 2);
  painter.fill('nonzero');
  painter.stroke();

  painter.beginPath();
  painter.moveTo(xMm - r, yMm);
  painter.lineTo(xMm + r, yMm);
  painter.moveTo(xMm, yMm - r);
  painter.lineTo(xMm, yMm + r);
  painter.stroke();
  painter.restore();
}

export function drawCrossMarker(
  painter: MapPainter,
  xMm: number,
  yMm: number,
  halfArmMm: number,
  colorHex: string,
  widthMm: number,
): void {
  painter.save();
  painter.setStroke(colorHex, widthMm, 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');
  painter.beginPath();
  painter.moveTo(xMm - halfArmMm, yMm);
  painter.lineTo(xMm + halfArmMm, yMm);
  painter.moveTo(xMm, yMm - halfArmMm);
  painter.lineTo(xMm, yMm + halfArmMm);
  painter.stroke();
  painter.restore();
}
