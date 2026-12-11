import type { StudioHatchPattern } from '../../engine';
import type { MapPainter } from '../mapPainter';
import { tracePolygonRings, type PaperBBox, type PaperPoint, type PaperPolygon } from '../symbols';
import { hashCell } from './geometry';

export function drawVectorHatchPattern(
  painter: MapPainter,
  rings: PaperPolygon,
  bbox: PaperBBox,
  pattern: StudioHatchPattern,
  colorHex: string,
  intensity = 0.75,
  spacingMm = 2.2,
  seed = 17,
): void {
  if (pattern === 'none') return;
  const w = bbox.maxX - bbox.minX;
  const h = bbox.maxY - bbox.minY;
  if (w <= 0.2 || h <= 0.2) return;

  const effIntensity = Math.max(0.1, Math.min(1.0, intensity));
  const baseStep = Math.max(1.0, Math.min(12.0, spacingMm));

  painter.save();
  tracePolygonRings(painter, rings);
  painter.clip('evenodd');
  painter.setDash([]);
  painter.setLineCap('butt');
  painter.setLineJoin('miter');

  if (pattern === 'diagonal_45' || pattern === 'cross_hatch') {
    const step =
      pattern === 'cross_hatch' ? Math.max(1.3, baseStep) : Math.max(1.1, baseStep);
    const span = h;
    const minDiag = bbox.minX - span;
    const maxDiag = bbox.maxX + span;
    const safeStep = Math.max(step, (maxDiag - minDiag) / 260);
    painter.setStroke(
      colorHex,
      pattern === 'cross_hatch' ? 0.12 : 0.14,
      Math.min(0.85, (pattern === 'cross_hatch' ? 0.48 : 0.56) * effIntensity),
    );
    painter.beginPath();
    for (let x = minDiag; x <= maxDiag; x += safeStep) {
      painter.moveTo(x, bbox.maxY);
      painter.lineTo(x + span, bbox.minY);
    }
    painter.stroke();

    if (pattern === 'cross_hatch') {
      painter.beginPath();
      for (let x = minDiag; x <= maxDiag; x += safeStep) {
        painter.moveTo(x, bbox.minY);
        painter.lineTo(x + span, bbox.maxY);
      }
      painter.stroke();
    }
  } else if (pattern === 'paving_grid') {
    const rowH = Math.max(1.2, baseStep * 0.75);
    const colW = Math.max(1.6, baseStep * 1.15);
    const safeRowH = Math.max(rowH, h / 140);
    const safeColW = Math.max(colW, w / 140);
    painter.setStroke(colorHex, 0.13, Math.min(0.85, 0.54 * effIntensity));
    painter.beginPath();
    let rowIdx = 0;
    for (let y = bbox.minY + safeRowH * 0.5; y <= bbox.maxY; y += safeRowH) {
      painter.moveTo(bbox.minX, y);
      painter.lineTo(bbox.maxX, y);
      const nextY = Math.min(bbox.maxY, y + safeRowH);
      const stagger = rowIdx % 2 === 1 ? safeColW * 0.5 : 0;
      for (let x = bbox.minX + stagger; x <= bbox.maxX; x += safeColW) {
        painter.moveTo(x, y);
        painter.lineTo(x, nextY);
      }
      rowIdx++;
    }
    painter.stroke();
  } else if (pattern === 'wood_deck') {
    const plankH = Math.max(0.95, baseStep * 0.65);
    const safePlankH = Math.max(plankH, h / 160);
    const jointStep = safePlankH * 6.5;
    painter.setStroke(colorHex, 0.14, Math.min(0.88, 0.6 * effIntensity));
    painter.beginPath();
    let rowIdx = 0;
    for (let y = bbox.minY + safePlankH * 0.5; y <= bbox.maxY; y += safePlankH) {
      painter.moveTo(bbox.minX, y);
      painter.lineTo(bbox.maxX, y);
      const nextY = Math.min(bbox.maxY, y + safePlankH);
      const stagger = ((rowIdx * 37) % 10) * 0.1 * jointStep;
      for (let x = bbox.minX + stagger; x <= bbox.maxX; x += jointStep) {
        painter.moveTo(x, y);
        painter.lineTo(x, nextY);
      }
      rowIdx++;
    }
    painter.stroke();
  } else if (pattern === 'water_ripples') {
    const rowH = Math.max(1.7, baseStep);
    const safeRowH = Math.max(rowH, h / 90);
    const waveLen = Math.max(3.6, safeRowH * 2.2);
    const amp = Math.min(0.32, safeRowH * 0.14);
    painter.setStroke(colorHex, 0.15, Math.min(0.86, 0.58 * effIntensity));
    painter.setLineCap('round');
    painter.beginPath();
    let rowIdx = 0;
    for (let y = bbox.minY + safeRowH * 0.6; y <= bbox.maxY; y += safeRowH) {
      const phase = (rowIdx % 2) * waveLen * 0.5;
      const stepX = Math.max(0.8, waveLen * 0.25);
      let started = false;
      for (let x = bbox.minX - phase; x <= bbox.maxX + stepX; x += stepX) {
        const wy = y + Math.sin(((x + phase) / waveLen) * Math.PI * 2) * amp;
        if (!started) {
          painter.moveTo(x, wy);
          started = true;
        } else {
          painter.lineTo(x, wy);
        }
      }
      rowIdx++;
    }
    painter.stroke();
  } else if (pattern === 'meadow_dots') {
    const cell = Math.max(2.2, baseStep * 1.15);
    const areaMm2 = w * h;
    const minCellForBudget = Math.sqrt(Math.max(1, areaMm2 / 1400));
    const step = Math.max(cell, minCellForBudget);
    const startIx = Math.floor(bbox.minX / step);
    const endIx = Math.ceil(bbox.maxX / step);
    const startIy = Math.floor(bbox.minY / step);
    const endIy = Math.ceil(bbox.maxY / step);

    painter.setStroke(colorHex, 0.13, Math.min(0.85, 0.62 * effIntensity));
    painter.setLineCap('round');
    painter.beginPath();
    const dotPoints: PaperPoint[] = [];
    for (let iy = startIy; iy <= endIy; iy++) {
      for (let ix = startIx; ix <= endIx; ix++) {
        const r0 = hashCell(ix, iy, seed);
        if (r0 < 0.42) continue;
        const jx = (hashCell(ix + 11, iy - 7, seed) - 0.5) * step * 0.55;
        const jy = (hashCell(ix - 5, iy + 13, seed) - 0.5) * step * 0.55;
        const cx = ix * step + jx;
        const cy = iy * step + jy;
        if (r0 > 0.68) {
          // Delicate 3-blade botanical grass tuft
          painter.moveTo(cx, cy + 0.2);
          painter.lineTo(cx - 0.28, cy - 0.32);
          painter.moveTo(cx, cy + 0.2);
          painter.lineTo(cx, cy - 0.38);
          painter.moveTo(cx, cy + 0.2);
          painter.lineTo(cx + 0.28, cy - 0.3);
        } else {
          dotPoints.push([cx, cy]);
        }
      }
    }
    painter.stroke();
    if (dotPoints.length > 0) {
      painter.setFill(colorHex, Math.min(0.82, 0.55 * effIntensity));
      painter.beginPath();
      for (const [dx, dy] of dotPoints) {
        painter.moveTo(dx + 0.2, dy);
        painter.arc(dx, dy, 0.2, 0, Math.PI * 2);
      }
      painter.fill('nonzero');
    }
  } else if (pattern === 'gravel') {
    const cell = Math.max(1.7, baseStep * 0.9);
    const minCellForBudget = Math.sqrt(Math.max(1, (w * h) / 1800));
    const step = Math.max(cell, minCellForBudget);
    const startIx = Math.floor(bbox.minX / step);
    const endIx = Math.ceil(bbox.maxX / step);
    const startIy = Math.floor(bbox.minY / step);
    const endIy = Math.ceil(bbox.maxY / step);

    painter.setFill(colorHex, Math.min(0.8, 0.52 * effIntensity));
    painter.beginPath();
    for (let iy = startIy; iy <= endIy; iy++) {
      for (let ix = startIx; ix <= endIx; ix++) {
        const r0 = hashCell(ix, iy, seed + 3);
        if (r0 < 0.28) continue;
        const jx = (hashCell(ix + 19, iy, seed) - 0.5) * step * 0.7;
        const jy = (hashCell(ix, iy + 23, seed) - 0.5) * step * 0.7;
        const rad = 0.13 + hashCell(ix + 3, iy + 5, seed) * 0.16;
        const cx = ix * step + jx;
        const cy = iy * step + jy;
        painter.moveTo(cx + rad, cy);
        painter.arc(cx, cy, rad, 0, Math.PI * 2);
      }
    }
    painter.fill('nonzero');
  } else if (pattern === 'stipple') {
    const cell = Math.max(1.4, baseStep * 0.85);
    const minCellForBudget = Math.sqrt(Math.max(1, (w * h) / 2000));
    const step = Math.max(cell, minCellForBudget);
    const startIx = Math.floor(bbox.minX / step);
    const endIx = Math.ceil(bbox.maxX / step);
    const startIy = Math.floor(bbox.minY / step);
    const endIy = Math.ceil(bbox.maxY / step);

    painter.setFill(colorHex, Math.min(0.82, 0.56 * effIntensity));
    painter.beginPath();
    for (let iy = startIy; iy <= endIy; iy++) {
      const stagger = iy % 2 === 1 ? step * 0.5 : 0;
      for (let ix = startIx; ix <= endIx; ix++) {
        const cx = ix * step + stagger + (hashCell(ix, iy, seed) - 0.5) * step * 0.25;
        const cy = iy * step + (hashCell(ix + 7, iy + 1, seed) - 0.5) * step * 0.25;
        painter.moveTo(cx + 0.16, cy);
        painter.arc(cx, cy, 0.16, 0, Math.PI * 2);
      }
    }
    painter.fill('nonzero');
  }

  painter.restore();
}
