import type { IllustrationStyle } from '../../engine';
import { drawVectorHatchPattern } from '../../render/illustrationStudioRenderer';
import type { MapPainter } from '../../render/mapPainter';

export function drawNorthArrow(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  colorHex: string,
): void {
  const [nx, ny, nw, nh] = box;
  const cx = nx + nw * 0.5;
  const topY = ny + 1.5;
  const botY = ny + nh - 1.5;

  painter.save();
  painter.setStroke(colorHex, 0.35, 0.9);
  painter.setFill(colorHex, 0.9);
  painter.setDash([]);

  painter.setFont(6.5, { bold: true, family: 'Arimo' });
  painter.drawText('N', cx, topY, { align: 'center', baseline: 'top', colorHex });

  const lineTop = topY + 3.0;
  painter.beginPath();
  painter.moveTo(cx, lineTop);
  painter.lineTo(cx, botY);
  painter.stroke();

  painter.beginPath();
  painter.moveTo(cx - 1.2, lineTop + 2.4);
  painter.lineTo(cx, lineTop);
  painter.lineTo(cx + 1.2, lineTop + 2.4);
  painter.stroke();
  painter.restore();
}

export function drawMinimalEditorialNorthArrow(
  painter: MapPainter,
  cx: number,
  cy: number,
  r: number,
  colorHex: string,
  accentHex: string,
): void {
  painter.save();
  painter.setDash([]);
  painter.setStroke(colorHex, 0.24, 0.85);
  painter.beginPath();
  painter.arc(cx, cy, r, 0, Math.PI * 2);
  painter.stroke();

  // Filled upper north pointer wedge + thin south tail
  painter.setFill(colorHex, 0.92);
  painter.beginPath();
  painter.moveTo(cx, cy - r * 0.85);
  painter.lineTo(cx + r * 0.32, cy + r * 0.12);
  painter.lineTo(cx, cy - r * 0.08);
  painter.closePath();
  painter.fill('nonzero');

  painter.setFill(accentHex, 0.9);
  painter.beginPath();
  painter.moveTo(cx, cy - r * 0.85);
  painter.lineTo(cx - r * 0.32, cy + r * 0.12);
  painter.lineTo(cx, cy - r * 0.08);
  painter.closePath();
  painter.fill('nonzero');

  painter.setFont(5.6, { bold: true, family: 'Arimo' });
  painter.drawText('N', cx, cy + r + 0.8, {
    align: 'center',
    baseline: 'top',
    colorHex,
  });
  painter.restore();
}

export function drawScalebar(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  lengthM: number,
  effectiveScale: number,
  textHex: string,
  paperHex: string,
  drawBg = true,
): void {
  const [sx, sy] = box;
  const barMm = (lengthM * 1000.0) / Math.max(1, effectiveScale);
  const segMm = barMm / 4.0;
  const barH = 1.6;

  painter.save();
  if (drawBg) {
    painter.setFill(paperHex, 0.86);
    painter.beginPath();
    painter.rect(sx - 1.5, sy - 1.2, barMm + 8.0, 9.5);
    painter.fill('nonzero');
  }

  painter.setFont(6.0, { bold: false, family: 'Arimo' });
  for (let i = 0; i <= 4; i++) {
    const label = i === 4 ? `${Math.round(lengthM)} m` : `${Math.round((lengthM * i) / 4)}`;
    painter.drawText(label, sx + i * segMm, sy, {
      align: 'center',
      baseline: 'top',
      colorHex: textHex,
    });
  }

  const barY = sy + 3.0;
  painter.setStroke(textHex, 0.24, 1.0);
  painter.setDash([]);
  for (let i = 0; i < 4; i++) {
    painter.setFill(i % 2 === 0 ? textHex : '#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(sx + i * segMm, barY, segMm, barH);
    painter.fill('nonzero');
    painter.stroke();
  }
  painter.restore();
}

export function drawVectorIllustrationSwatch(
  painter: MapPainter,
  kind: string,
  st: IllustrationStyle,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const [oc, ow] = st.building_outline;
  const swStroke = ow > 0 ? Math.max(0.18, ow * 0.9) : 0;

  painter.save();
  painter.setDash([]);
  if (kind === 'building_pitched') {
    if (st.shadow) {
      painter.setFill(st.shadow[2], st.shadow[3]);
      painter.beginPath();
      painter.rect(x + 0.9, y + 0.7, w - 1.2, h - 0.8);
      painter.fill('nonzero');
    }
    const rSun = st.use_plan_colors ? '#D5816A' : st.roof_sun;
    const rShade = st.use_plan_colors ? '#A6523B' : st.roof_shade;
    painter.setFill(rSun, 1.0);
    painter.beginPath();
    painter.rect(x + 0.3, y + 0.2, w - 1.2, (h - 0.8) * 0.5);
    painter.fill('nonzero');
    painter.setFill(rShade, 1.0);
    painter.beginPath();
    painter.rect(x + 0.3, y + 0.2 + (h - 0.8) * 0.5, w - 1.2, (h - 0.8) * 0.5);
    painter.fill('nonzero');
    if (swStroke > 0) {
      painter.setStroke(oc, swStroke, 1.0);
      painter.beginPath();
      painter.rect(x + 0.3, y + 0.2, w - 1.2, h - 0.8);
      painter.stroke();
    }
    painter.setStroke(st.nock[0], 0.28, 1.0);
    painter.beginPath();
    painter.moveTo(x + 0.3, y + 0.2 + (h - 0.8) * 0.5);
    painter.lineTo(x + w - 0.9, y + 0.2 + (h - 0.8) * 0.5);
    painter.stroke();
  } else if (kind === 'accessory') {
    if (st.shadow) {
      painter.setFill(st.shadow[2], st.shadow[3]);
      painter.beginPath();
      painter.rect(x + 2.0, y + 0.9, w - 3.6, h - 1.2);
      painter.fill('nonzero');
    }
    painter.setFill(st.accessory, 1.0);
    painter.beginPath();
    painter.rect(x + 1.5, y + 0.5, w - 3.6, h - 1.2);
    painter.fill('nonzero');
    if (swStroke > 0) {
      painter.setStroke(oc, swStroke, 1.0);
      painter.stroke();
    }
  } else if (kind === 'street_curb') {
    painter.setFill(st.trottoar[0], 1.0);
    painter.setStroke(st.trottoar[1], 0.2, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    painter.stroke();
    painter.setFill(st.gata[0], 1.0);
    painter.beginPath();
    painter.rect(x, y + h * 0.22, w, h * 0.56);
    painter.fill('nonzero');
    painter.setStroke(st.kantsten[0], 0.24, 1.0);
    painter.beginPath();
    painter.moveTo(x, y + h * 0.22);
    painter.lineTo(x + w, y + h * 0.22);
    painter.moveTo(x, y + h * 0.78);
    painter.lineTo(x + w, y + h * 0.78);
    painter.stroke();
  } else if (kind === 'plaza') {
    painter.setFill(st.torg[0], 1.0);
    painter.setStroke(st.torg[1], 0.22, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    painter.stroke();
    painter.setStroke(st.torg_joint, 0.16, 1.0);
    painter.beginPath();
    painter.moveTo(x, y + h * 0.5);
    painter.lineTo(x + w, y + h * 0.5);
    painter.moveTo(x + w * 0.33, y);
    painter.lineTo(x + w * 0.33, y + h);
    painter.moveTo(x + w * 0.66, y);
    painter.lineTo(x + w * 0.66, y + h);
    painter.stroke();
  } else if (kind === 'footpath') {
    painter.setStroke(st.gangvag[0], 1.2, 1.0);
    painter.setLineCap('round');
    painter.beginPath();
    painter.moveTo(x + 0.5, y + h * 0.5);
    painter.lineTo(x + w - 0.5, y + h * 0.5);
    painter.stroke();
    painter.setStroke(st.gangvag[1], 0.3, 1.0);
    painter.setDash([1.2, 0.8]);
    painter.beginPath();
    painter.moveTo(x + 0.5, y + h * 0.5);
    painter.lineTo(x + w - 0.5, y + h * 0.5);
    painter.stroke();
  } else if (kind === 'courtyard' || kind === 'park' || kind === 'water') {
    const pair = kind === 'courtyard' ? st.gard : kind === 'park' ? st.park : st.vatten;
    painter.setFill(pair[0], 1.0);
    painter.setStroke(pair[1], 0.22, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    painter.stroke();
    if (kind === 'park') {
      painter.setFill(st.park_dot, 0.9);
      for (const [dx, dy] of [
        [0.25, 0.35],
        [0.52, 0.68],
        [0.78, 0.36],
      ] as const) {
        painter.beginPath();
        painter.arc(x + w * dx, y + h * dy, 0.3, 0, Math.PI * 2);
        painter.fill('nonzero');
      }
    }
  } else if (kind === 'tree') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const r = Math.min(w, h) * 0.44;
    if (st.tree_shadow) {
      painter.setFill(st.tree_shadow[0], st.tree_shadow[1]);
      painter.beginPath();
      painter.arc(cx + 0.3 * r, cy + 0.3 * r, r, 0, Math.PI * 2);
      painter.fill('nonzero');
    }
    painter.setFill(st.tree_canopy[0], st.tree_canopy[1]);
    painter.beginPath();
    painter.arc(cx, cy, r, 0, Math.PI * 2);
    painter.fill('nonzero');
    if (st.tree_outline[1] > 0) {
      painter.setStroke(st.tree_outline[0], 0.2, st.tree_outline[2]);
      painter.stroke();
    }
    painter.setFill(st.tree_trunk, 0.95);
    painter.beginPath();
    painter.arc(cx, cy, Math.max(0.25, r * 0.2), 0, Math.PI * 2);
    painter.fill('nonzero');
  } else if (kind === 'entrance') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    painter.setFill(st.entre[0], 1.0);
    painter.setStroke(st.entre[1], 0.22, 1.0);
    painter.beginPath();
    painter.moveTo(cx - 1.4, cy - 1.2);
    painter.lineTo(cx + 1.6, cy);
    painter.lineTo(cx - 1.4, cy + 1.2);
    painter.closePath();
    painter.fill('nonzero');
    painter.stroke();
  } else if (kind === 'plan_border') {
    painter.setStroke(st.plan_border[0], 0.4, 1.0);
    painter.setDash([2.0, 0.7, 0.4, 0.7]);
    painter.beginPath();
    painter.moveTo(x, y + h * 0.5);
    painter.lineTo(x + w, y + h * 0.5);
    painter.stroke();
  } else if (kind === 'surface_hatch') {
    const swRings = [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] as const;
    painter.setFill(st.torg[0], 1.0);
    painter.setStroke(st.torg[1], 0.2, 1.0);
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.fill('nonzero');
    drawVectorHatchPattern(
      painter,
      swRings,
      { minX: x, minY: y, maxX: x + w, maxY: y + h },
      'paving_grid',
      st.building_outline[0] || st.text,
      0.7,
      1.3,
      11,
    );
    painter.beginPath();
    painter.rect(x, y, w, h);
    painter.stroke();
  }
  painter.restore();
}
