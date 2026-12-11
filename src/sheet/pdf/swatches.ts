import { SBK_DASH_MM, SBK_PT, type SbkProvisionRow } from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import { PT_TO_MM } from './types';

export function drawVectorArrowAndNorr(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  fs: number,
): void {
  const [nx, ny, nw, nh] = box;
  const s = Math.min(nw / 120.0, nh / 400.0);
  const ox = nx + (nw - 120.0 * s) * 0.5;
  const oy = ny + (nh - 400.0 * s) * 0.5;

  painter.save();
  painter.setStroke('#000000', Math.max(0.2, 3.2 * s), 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');
  painter.setLineJoin('miter');

  // Vertical shaft: (96, 6) -> (96, 396)
  painter.beginPath();
  painter.moveTo(ox + 96.0 * s, oy + 6.0 * s);
  painter.lineTo(ox + 96.0 * s, oy + 396.0 * s);
  painter.stroke();

  // Arrow head: (80, 44) -> (96, 6) -> (112, 44)
  painter.beginPath();
  painter.moveTo(ox + 80.0 * s, oy + 44.0 * s);
  painter.lineTo(ox + 96.0 * s, oy + 6.0 * s);
  painter.lineTo(ox + 112.0 * s, oy + 44.0 * s);
  painter.stroke();

  const textPt = Math.max(5.5, (30.0 * s) / PT_TO_MM) * (fs > 0 ? 1.0 : 1.0);
  painter.setFont(textPt, { bold: false, family: 'Arimo' });
  painter.drawText('NORR', ox + 2.0 * s, oy + 132.0 * s, {
    align: 'left',
    baseline: 'alphabetic',
    colorHex: '#000000',
  });
  painter.restore();
}

export function drawSbkScalebar(
  painter: MapPainter,
  box: readonly [number, number, number, number],
  lengthM: number,
  effectiveScale: number,
  pageFormatLabel: string,
  fs: number,
): void {
  const [sx, sy] = box;
  const barMm = (lengthM * 1000.0) / Math.max(1, effectiveScale);
  const labPt = 11.0 * fs;
  const labH = labPt * PT_TO_MM * 1.25;
  const baseY = sy + labH + 2.2;
  const x0 = sx + 1.0;

  painter.save();
  painter.setStroke('#000000', 0.2, 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');

  // Baseline + 6 major ticks
  painter.beginPath();
  painter.moveTo(x0, baseY);
  painter.lineTo(x0 + barMm, baseY);
  for (let i = 0; i <= 5; i++) {
    const xi = x0 + (barMm * i) / 5.0;
    painter.moveTo(xi, baseY);
    painter.lineTo(xi, baseY - 1.6);
  }
  painter.stroke();

  // 9 fine ticks in first fifth
  painter.setStroke('#000000', 0.14, 1.0);
  painter.beginPath();
  for (let i = 1; i <= 9; i++) {
    const xi = x0 + (barMm * i) / 50.0;
    painter.moveTo(xi, baseY);
    painter.lineTo(xi, baseY - 0.9);
  }
  painter.stroke();

  const lenTxt = `${Number.isInteger(lengthM) ? Math.trunc(lengthM) : lengthM}m`;
  painter.setFont(labPt, { bold: false, family: 'Arimo' });
  painter.drawText('0', x0 - 1.0, sy, {
    align: 'left',
    baseline: 'top',
    colorHex: '#000000',
  });
  painter.drawText(lenTxt, x0 + barMm + 4.0, sy, {
    align: 'right',
    baseline: 'top',
    colorHex: '#000000',
  });
  painter.drawText(
    `Skala 1:${Math.round(effectiveScale)}, utskriftsformat ${pageFormatLabel}`,
    x0 - 0.5,
    baseY + 0.8,
    {
      align: 'left',
      baseline: 'top',
      colorHex: '#000000',
    },
  );
  painter.restore();
}

export function drawProvisionSwatch(
  painter: MapPainter,
  row: SbkProvisionRow,
  x: number,
  y: number,
  swW: number,
  swH: number,
  fs: number,
): void {
  const cy = y + swH * 0.5;
  const x0 = x + 0.2 * fs;
  const x1 = x + swW - 0.2 * fs;

  painter.save();
  if (row.kind === 'boundary') {
    const kind = row.symbolKind ?? '';
    painter.setLineCap('butt');
    painter.setLineJoin('miter');
    if (kind === 'plangrans') {
      painter.setStroke('#000000', 0.7 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'anvandningsgrans') {
      painter.setStroke('#000000', 0.35 * fs, 1.0);
      painter.setDash(SBK_DASH_MM.dashdot.map((d) => d * fs));
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'egenskapsgrans') {
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash(SBK_DASH_MM.dash.map((d) => d * fs));
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'sekundar_egenskapsgrans') {
      const cx = x + swW * 0.5;
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(cx - 3.0 * fs, cy);
      painter.moveTo(cx + 3.0 * fs, cy);
      painter.lineTo(x1, cy);
      painter.moveTo(cx - 1.2 * fs, cy);
      painter.lineTo(cx + 1.2 * fs, cy);
      painter.moveTo(cx, cy - 1.4 * fs);
      painter.lineTo(cx, cy + 1.4 * fs);
      painter.stroke();
    } else if (kind === 'administrativ_grans') {
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash(SBK_DASH_MM.dashdotdot.map((d) => d * fs));
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else if (kind === 'snittlinje') {
      painter.setStroke('#B91C1C', 0.42 * fs, 1.0);
      painter.setDash([3.6 * fs, 1.08 * fs, 0.72 * fs, 1.08 * fs]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy - 1.3 * fs);
      painter.lineTo(x0, cy);
      painter.moveTo(x1, cy - 1.3 * fs);
      painter.lineTo(x1, cy);
      painter.stroke();
    } else {
      painter.setStroke('#000000', 0.3 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(x0, cy);
      painter.lineTo(x1, cy);
      painter.stroke();
    }
    painter.restore();
    return;
  }

  if (row.kind === 'use') {
    const pad = 0.15 * fs;
    painter.setFill(row.fillHex ?? '#FFFFFF', 1.0);
    painter.setStroke('#000000', 0.26 * fs, 1.0);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(x + pad, y + pad, swW - 2 * pad, swH - 2 * pad);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFont((SBK_PT.swatch ?? 10.0) * fs, { bold: false, family: 'Arimo' });
    painter.drawText(row.code ?? '', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: '#000000',
    });
    painter.restore();
    return;
  }

  if (row.kind === 'pattern') {
    const sym = row.symbolKind ?? '';
    const pad = 0.15 * fs;
    if (
      sym === 'prickmark' ||
      sym === 'korsmark' ||
      sym === 'ringmark' ||
      sym === 'undermark' ||
      sym === 'under_mark' ||
      sym === 'byggnadsverk_under_mark'
    ) {
      painter.setFill('#FFFFFF', 1.0);
      painter.setStroke('#000000', 0.22 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.rect(x + pad, y + pad, swW - 2 * pad, swH - 2 * pad);
      painter.fill('nonzero');
      painter.stroke();

      painter.beginPath();
      painter.rect(x + pad, y + pad, swW - 2 * pad, swH - 2 * pad);
      painter.clip('nonzero');

      if (sym === 'prickmark') {
        const r = 0.21 * fs;
        painter.setFill('#000000', 1.0);
        painter.beginPath();
        for (const rowFrac of [0.33, 0.7]) {
          const py = y + swH * rowFrac;
          const xOff = rowFrac > 0.5 ? 0.95 * fs : 0;
          for (let i = 0; i < 15; i++) {
            const px = x + (1.0 + i * 1.9) * fs + xOff;
            if (px >= x + swW - 0.8 * fs) break;
            painter.moveTo(px + r, py);
            painter.arc(px, py, r, 0, Math.PI * 2);
          }
        }
        painter.fill('nonzero');
      } else if (sym === 'korsmark') {
        const halfArm = 0.6 * fs;
        painter.setStroke('#000000', 0.22 * fs, 1.0);
        painter.beginPath();
        for (let i = 0; i < 10; i++) {
          const px = x + (1.8 + i * 2.8) * fs;
          if (px >= x + swW - 1.2 * fs) break;
          painter.moveTo(px - halfArm, cy);
          painter.lineTo(px + halfArm, cy);
          painter.moveTo(px, cy - halfArm);
          painter.lineTo(px, cy + halfArm);
        }
        painter.stroke();
      } else if (sym === 'ringmark') {
        const r = 0.55 * fs;
        painter.setStroke('#000000', 0.22 * fs, 1.0);
        painter.beginPath();
        for (let i = 0; i < 10; i++) {
          const px = x + (1.8 + i * 2.8) * fs;
          if (px >= x + swW - 1.2 * fs) break;
          painter.moveTo(px + r, cy);
          painter.arc(px, cy, r, 0, Math.PI * 2);
        }
        painter.stroke();
      } else {
        painter.setStroke('#000000', 0.2 * fs, 1.0);
        painter.setDash([0.7 * fs, 0.4 * fs]);
        painter.beginPath();
        for (let dx = 0.4 * fs; dx < swW; dx += 2.2 * fs) {
          painter.moveTo(x + dx, y + swH - 0.2 * fs);
          painter.lineTo(x + dx + swH - 0.4 * fs, y + 0.2 * fs);
        }
        painter.stroke();
      }
    } else if (sym === 'utfartsforbud' || sym === 'stangsel') {
      const lx0 = x + swW * 0.15;
      const lx1 = x + swW * 0.85;
      painter.setStroke('#000000', 0.26 * fs, 1.0);
      painter.setDash([]);
      painter.beginPath();
      painter.moveTo(lx0, cy);
      painter.lineTo(lx1, cy);
      painter.moveTo(lx0, cy - 0.9 * fs);
      painter.lineTo(lx0, cy + 0.9 * fs);
      painter.moveTo(lx1, cy - 0.9 * fs);
      painter.lineTo(lx1, cy + 0.9 * fs);
      painter.stroke();

      const r = 0.7 * fs;
      painter.setFill(sym === 'utfartsforbud' ? '#FFFFFF' : '#000000', 1.0);
      painter.setStroke('#000000', 0.24 * fs, 1.0);
      painter.beginPath();
      for (const frac of [0.3, 0.5, 0.7]) {
        const cx = x + swW * frac;
        painter.moveTo(cx + r, cy);
        painter.arc(cx, cy, r, 0, Math.PI * 2);
      }
      painter.fill('nonzero');
      painter.stroke();
    }
  }
  painter.restore();
}

export function drawGrundkartaSwatch(
  painter: MapPainter,
  kind: string,
  x: number,
  y: number,
  swW: number,
  swH: number,
  fs: number,
): void {
  const g = '#595959';
  const cy = y + swH * 0.5;
  const x0 = x + 0.4 * fs;
  const x1 = x + swW - 0.4 * fs;
  const strokeW = 0.26 * fs;

  painter.save();
  painter.setStroke(g, strokeW, 1.0);
  painter.setDash([]);
  painter.setLineCap('butt');

  if (kind === 'stadsdel') {
    painter.setDash([3.0 * fs, 0.8 * fs, 0.4 * fs, 0.8 * fs, 0.4 * fs, 0.8 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'kvarter') {
    painter.setDash([4.0 * fs, 1.0 * fs, 0.6 * fs, 1.0 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'fastighet') {
    painter.setDash([2.6 * fs, 1.2 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'fastbet') {
    painter.setFont(6.8 * fs, { bold: false, family: 'Arimo' });
    painter.drawText('2,  1:2', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: g,
      letterSpacingPt: 0.85 * fs,
    });
  } else if (kind === 'ga') {
    painter.setFont(5.7 * fs, { bold: false, family: 'Arimo' });
    painter.drawText('ga:1  alt  (ga:1)', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: g,
    });
  } else if (kind === 'servitut' || kind === 'ledning') {
    painter.setDash([1.0 * fs, 0.6 * fs]);
    painter.beginPath();
    painter.rect(x + 1.0 * fs, y + 0.6 * fs, swW - 2.0 * fs, swH - 1.2 * fs);
    painter.stroke();
    painter.setFont(4.6 * fs, { bold: false, family: 'Arimo' });
    painter.drawText(kind === 'servitut' ? 'Sv' : 'Lr', x + swW * 0.5, cy, {
      align: 'center',
      baseline: 'middle',
      colorHex: g,
    });
  } else if (kind === 'byggnad') {
    painter.setStroke(g, 0.22 * fs, 1.0);
    painter.beginPath();
    painter.rect(x + swW * 0.5 - 4.0 * fs, y + 0.6 * fs, 8.0 * fs, swH - 1.2 * fs);
    painter.stroke();
  } else if (kind === 'vag') {
    painter.setDash([1.4 * fs, 0.8 * fs]);
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    painter.stroke();
  } else if (kind === 'staket') {
    painter.beginPath();
    painter.moveTo(x0, cy);
    painter.lineTo(x1, cy);
    for (const dx of [4.0 * fs, 12.0 * fs]) {
      painter.moveTo(x + dx, cy + 0.7 * fs);
      painter.lineTo(x + dx + 0.8 * fs, cy - 0.7 * fs);
      painter.moveTo(x + dx + 0.6 * fs, cy + 0.7 * fs);
      painter.lineTo(x + dx + 1.4 * fs, cy - 0.7 * fs);
    }
    painter.stroke();
  } else if (kind === 'mur') {
    painter.beginPath();
    painter.rect(x0, cy - 0.4 * fs, swW * 0.45 - 0.4 * fs, 0.8 * fs);
    painter.moveTo(x + swW * 0.55, cy + 0.4 * fs);
    painter.lineTo(x1, cy + 0.4 * fs);
    painter.stroke();
  } else if (kind === 'trad') {
    const r = 0.9 * fs;
    painter.beginPath();
    for (const dx of [4.0 * fs, 12.0 * fs, 20.0 * fs]) {
      painter.moveTo(x + dx + r, cy);
      painter.arc(x + dx, cy, r, 0, Math.PI * 2);
    }
    painter.stroke();
    painter.setFill(g, 1.0);
    painter.beginPath();
    for (const dx of [4.0 * fs, 12.0 * fs, 20.0 * fs]) {
      painter.moveTo(x + dx + 0.16 * fs, cy);
      painter.arc(x + dx, cy, 0.16 * fs, 0, Math.PI * 2);
    }
    painter.fill('nonzero');
  } else if (kind === 'kurva') {
    painter.setStroke('#00B85C', 0.22 * fs, 1.0);
    painter.beginPath();
    painter.moveTo(x0, cy + 0.9 * fs);
    painter.lineTo(x + swW * 0.28, cy + 0.7 * fs);
    painter.lineTo(x + swW * 0.5, cy - 0.6 * fs);
    painter.lineTo(x + swW * 0.76, cy + 0.4 * fs);
    painter.lineTo(x1, cy - 0.5 * fs);
    painter.stroke();
    painter.setFont(4.6 * fs, { bold: false, family: 'Arimo' });
    painter.drawText('5', x + swW * 0.5, cy - 0.9 * fs, {
      align: 'left',
      baseline: 'bottom',
      colorHex: '#00B85C',
    });
  } else if (kind === 'trafo') {
    const cx = x + swW * 0.5;
    painter.beginPath();
    painter.rect(cx - 1.2 * fs, cy - 1.2 * fs, 2.4 * fs, 2.4 * fs);
    painter.moveTo(cx - 0.8 * fs, cy + 0.8 * fs);
    painter.lineTo(cx + 0.8 * fs, cy - 0.8 * fs);
    painter.stroke();
  }

  painter.restore();
}
