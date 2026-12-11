import {
  formatera,
  getProfile,
  NEUTRAL_PROFILE_ID,
  pageDimensionsMm,
  type SectionProfile,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import { drawIllustrativeCut, drawLegalSpan, niceStep } from './drawElements';
import { drawSectionSidebar } from './sidebar';
import type { SectionRenderOptions } from './types';

export const SECTION_AUTO_SCALES = [
  50, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000,
] as const;

export function resolveSectionHorizontalScale(
  lengthM: number,
  zSpanM: number,
  verticalScale: number,
  innerPlotWMm: number,
  innerPlotHMm: number,
  explicitScale?: number | 'auto',
): number {
  if (typeof explicitScale === 'number' && Number.isFinite(explicitScale) && explicitScale > 0) {
    return Math.round(explicitScale);
  }
  const safeL = Math.max(10, lengthM);
  const safeZ = Math.max(4, zSpanM);
  for (const s of SECTION_AUTO_SCALES) {
    const wMm = (safeL * 1000) / s;
    const hMm = (safeZ * verticalScale * 1000) / s;
    if (wMm <= innerPlotWMm * 0.98 && hMm <= innerPlotHMm * 0.93) {
      return s;
    }
  }
  const exactH = (safeL * 1000) / Math.max(20, innerPlotWMm * 0.96);
  const exactV = (safeZ * verticalScale * 1000) / Math.max(20, innerPlotHMm * 0.91);
  return Math.max(50, Math.ceil(Math.max(exactH, exactV) / 50) * 50);
}

function computeSectionPlotMetrics(
  pageFormat: SectionRenderOptions['pageFormat'] = 'A3',
  orientation: SectionRenderOptions['orientation'] = 'landscape',
) {
  const [pageW, pageH] = pageDimensionsMm({ pageFormat, orientation });
  const m = Math.min(pageW, pageH) <= 320 ? 10.0 : 12.0;
  const gap = 5.0;
  const headerH = 15.0;
  const sideW = Math.max(76.0, Math.min(104.0, pageW * 0.23));

  const plotX = m;
  const plotY = m + headerH + gap;
  const plotW = pageW - 2 * m - sideW - gap;
  const plotH = pageH - plotY - m;

  const padL = 14.0;
  const padR = 8.0;
  const padT = 10.0;
  const padB = 16.0;
  const innerPlotW = Math.max(30, plotW - padL - padR);
  const innerPlotH = Math.max(30, plotH - padT - padB);

  return {
    pageW,
    pageH,
    m,
    gap,
    headerH,
    sideW,
    plotX,
    plotY,
    plotW,
    plotH,
    padL,
    padR,
    padT,
    padB,
    innerPlotW,
    innerPlotH,
  };
}

export function computeSectionSheetScale(
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): number {
  const vScale =
    options.verticalScale !== undefined && options.verticalScale > 0
      ? options.verticalScale
      : profile.verticalScale;
  const metrics = computeSectionPlotMetrics(
    options.pageFormat ?? 'A3',
    options.orientation ?? 'landscape',
  );
  const zMin = Math.floor(profile.minZ - 2.0);
  const zMax = Math.ceil(profile.maxZ + 3.0);
  const zSpan = Math.max(6.0, zMax - zMin);
  return resolveSectionHorizontalScale(
    profile.lengthM,
    zSpan,
    vScale,
    metrics.innerPlotW,
    metrics.innerPlotH,
    options.horizontalScale,
  );
}

export function renderSectionSheetToPainter(
  painter: MapPainter,
  profile: SectionProfile,
  options: SectionRenderOptions = {},
): void {
  const mode = options.mode ?? profile.mode;
  const vScale =
    options.verticalScale !== undefined && options.verticalScale > 0
      ? options.verticalScale
      : profile.verticalScale;
  const pageFormat = options.pageFormat ?? 'A3';
  const orientation = options.orientation ?? 'landscape';
  const profileId = options.profileId ?? NEUTRAL_PROFILE_ID;
  const showGrid = options.showGrid ?? true;
  const showDimensions = options.showDimensions ?? true;
  const showLegend = options.showLegend ?? true;
  const showKeymap = options.showKeymap ?? true;

  const prof = getProfile(profileId);
  const {
    pageW,
    pageH,
    m,
    gap,
    headerH,
    sideW,
    plotX,
    plotY,
    plotW,
    plotH,
    padL,
    padR,
    padT,
    padB,
    innerPlotW,
    innerPlotH,
  } = computeSectionPlotMetrics(pageFormat, orientation);

  const sideX = plotX + plotW + gap;
  const sideY = plotY;

  // 1. White sheet background + outer frame (0px sharp corners)
  painter.save();
  painter.setFill('#FFFFFF', 1.0);
  painter.beginPath();
  painter.rect(0, 0, pageW, pageH);
  painter.fill('nonzero');

  painter.setStroke('#1E2429', 0.35, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(m, m, pageW - 2 * m, pageH - 2 * m);
  painter.stroke();

  // 2. Header band
  painter.setFill('#F7F5EF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.beginPath();
  painter.rect(m, m, pageW - 2 * m, headerH);
  painter.fill('nonzero');
  painter.stroke();

  const modeTitle =
    mode === 'legal'
      ? 'ANVÄNDNING & EGENSKAP (MAXIMAL BYGGRÄTT)'
      : mode === 'illustrative'
        ? 'ILLUSTRATIV SEKTION — EJ JURIDISKT BINDANDE'
        : 'KOMBINERAD SEKTION (BYGGRÄTT + ILLUSTRATION)';

  painter.setFont(12.5, { bold: true, family: 'Arimo' });
  painter.drawText(`SEKTION ${profile.line.label}`, m + 4.0, m + 3.2, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  painter.setFont(8.0, { bold: false, family: 'Arimo' });
  painter.drawText(modeTitle, m + 4.0, m + 9.2, {
    align: 'left',
    baseline: 'top',
    colorHex: mode === 'illustrative' ? '#B91C1C' : '#4A5056',
  });

  // Compute section coordinate mapping
  const zMin = Math.floor(profile.minZ - 2.0);
  const zMax = Math.ceil(profile.maxZ + 3.0);
  const zSpan = Math.max(6.0, zMax - zMin);
  const hScale = resolveSectionHorizontalScale(
    profile.lengthM,
    zSpan,
    vScale,
    innerPlotW,
    innerPlotH,
    options.horizontalScale,
  );
  const mmPerM_H = 1000.0 / hScale;
  const mmPerM_V = mmPerM_H * vScale;

  const drawSpanW = profile.lengthM * mmPerM_H;
  const drawSpanH = zSpan * mmPerM_V;
  const originX = plotX + padL + Math.max(0, (innerPlotW - drawSpanW) * 0.5);
  const originBottomY = plotY + padT + innerPlotH - Math.max(0, (innerPlotH - drawSpanH) * 0.5);

  const sToX = (s: number): number => originX + s * mmPerM_H;
  const zToY = (z: number): number => originBottomY - (z - zMin) * mmPerM_V;

  // Header right: scale & exaggeration
  const vScaleStr = Number.isInteger(vScale) ? formatera(vScale, 0) : formatera(vScale, 1);
  const scaleMeta =
    Math.abs(vScale - 1) < 0.01
      ? `Skala 1:${hScale} (H & V)`
      : `Skala H 1:${hScale} · V 1:${Math.round(hScale / vScale)} (${vScaleStr}×)`;
  painter.setFont(8.5, { bold: true, family: 'Arimo' });
  painter.drawText(scaleMeta, pageW - m - 4.0, m + 4.0, {
    align: 'right',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  painter.setFont(7.0, { bold: false, family: 'Arimo' });
  painter.drawText(
    `${profile.crs} · ${profile.hojdSystem} · Längd ${formatera(profile.lengthM, 1)} m`,
    pageW - m - 4.0,
    m + 9.4,
    { align: 'right', baseline: 'top', colorHex: '#4A5056' },
  );

  // 3. Plot frame & axes
  painter.setFill('#FFFFFF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(plotX, plotY, plotW, plotH);
  painter.fill('nonzero');
  painter.stroke();

  // Horizontal & vertical grid
  const zStep = niceStep(zSpan, 6);
  const sStep = niceStep(profile.lengthM, 8);
  if (showGrid) {
    painter.setStroke('#E4E1D8', 0.16, 1.0);
    painter.setDash([]);
    painter.beginPath();
    for (let z = Math.ceil(zMin / zStep) * zStep; z <= zMax; z += zStep) {
      const y = zToY(z);
      painter.moveTo(plotX + padL, y);
      painter.lineTo(plotX + plotW - padR, y);
    }
    for (let s = 0; s <= profile.lengthM + 0.01; s += sStep) {
      const x = sToX(s);
      painter.moveTo(x, plotY + padT);
      painter.lineTo(x, plotY + plotH - padB);
    }
    painter.stroke();
  }

  // Elevation labels (RH 2000)
  painter.setFont(6.2, { bold: false, family: 'Arimo' });
  for (let z = Math.ceil(zMin / zStep) * zStep; z <= zMax; z += zStep) {
    const y = zToY(z);
    const txt = z >= 0 ? `+${formatera(z, 1)}` : formatera(z, 1);
    painter.drawText(txt, plotX + padL - 2.0, y, {
      align: 'right',
      baseline: 'middle',
      colorHex: '#4A5056',
    });
  }
  painter.setFont(6.0, { bold: true, family: 'Arimo' });
  painter.drawText(`${profile.hojdSystem} (m)`, plotX + 2.5, plotY + 3.0, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });

  // Distance axis labels (s in meters)
  const axisY = plotY + plotH - padB;
  painter.setStroke('#1E2429', 0.22, 1.0);
  painter.beginPath();
  painter.moveTo(plotX + padL, axisY);
  painter.lineTo(plotX + plotW - padR, axisY);
  painter.moveTo(plotX + padL, plotY + padT);
  painter.lineTo(plotX + padL, axisY);
  painter.stroke();

  painter.setFont(6.0, { bold: false, family: 'Arimo' });
  for (let s = 0; s <= profile.lengthM + 0.01; s += sStep) {
    const x = sToX(s);
    painter.drawText(`${Math.round(s)} m`, x, axisY + 2.2, {
      align: 'center',
      baseline: 'top',
      colorHex: '#4A5056',
    });
  }

  // Endpoint markers A and A' + SWEREF coords
  for (const [sVal, lbl, coord] of [
    [0, profile.labelA, profile.startCoord],
    [profile.lengthM, profile.labelB, profile.endCoord],
  ] as const) {
    const x = sToX(sVal);
    painter.setStroke('#B91C1C', 0.25, 0.85);
    painter.setDash([2.5, 1.2]);
    painter.beginPath();
    painter.moveTo(x, plotY + padT);
    painter.lineTo(x, axisY);
    painter.stroke();
    painter.setDash([]);

    painter.setFont(8.5, { bold: true, family: 'Arimo' });
    painter.drawText(lbl, x, plotY + 4.5, {
      align: 'center',
      baseline: 'top',
      colorHex: '#B91C1C',
    });
    painter.setFont(5.2, { bold: false, family: 'Arimo' });
    painter.drawText(
      `E ${Math.round(coord[0])} N ${Math.round(coord[1])}`,
      x,
      axisY + 8.5,
      { align: sVal === 0 ? 'left' : 'right', baseline: 'top', colorHex: '#6E7378' },
    );
  }

  // Clip plot contents cleanly inside plot frame
  painter.save();
  painter.beginPath();
  painter.rect(plotX + 0.5, plotY + 0.5, plotW - 1.0, plotH - padB - 0.5);
  painter.clip('nonzero');

  // Plan boundary vertical indicators
  if (profile.planSpan) {
    painter.setStroke('#1E2429', 0.3, 0.65);
    painter.setDash([4.0, 1.2, 0.6, 1.2]);
    painter.beginPath();
    for (const ps of profile.planSpan) {
      const px = sToX(ps);
      painter.moveTo(px, plotY + padT);
      painter.lineTo(px, axisY);
    }
    painter.stroke();
    painter.setDash([]);
    painter.setFont(5.2, { bold: false, family: 'Arimo' });
    painter.drawText('Plangräns', sToX(profile.planSpan[0]) + 1.0, plotY + padT + 1.0, {
      align: 'left',
      baseline: 'top',
      colorHex: '#4A5056',
    });
  }

  // Ground earth fill + terrain contour line
  if (profile.groundSamples.length >= 2) {
    const earthBotY = zToY(zMin);
    painter.setFill('#EFECE4', 1.0);
    painter.beginPath();
    painter.moveTo(sToX(profile.groundSamples[0].s), earthBotY);
    for (const gs of profile.groundSamples) {
      painter.lineTo(sToX(gs.s), zToY(gs.z));
    }
    painter.lineTo(sToX(profile.groundSamples[profile.groundSamples.length - 1].s), earthBotY);
    painter.closePath();
    painter.fill('nonzero');

    painter.setStroke('#2D3136', 0.45, 1.0);
    painter.setDash([]);
    painter.beginPath();
    painter.moveTo(sToX(profile.groundSamples[0].s), zToY(profile.groundSamples[0].z));
    for (let i = 1; i < profile.groundSamples.length; i++) {
      painter.lineTo(sToX(profile.groundSamples[i].s), zToY(profile.groundSamples[i].z));
    }
    painter.stroke();
  }

  // Draw illustrative cuts first when combined so red legal envelope outlines stay visible on top
  if (mode === 'illustrative' || mode === 'combined') {
    const surfaceCuts = profile.buildingCuts.filter(
      (c) => c.kind === 'road' || c.kind === 'sidewalk' || c.kind === 'park' || c.kind === 'water',
    );
    const volCuts = profile.buildingCuts.filter(
      (c) => c.kind !== 'road' && c.kind !== 'sidewalk' && c.kind !== 'park' && c.kind !== 'water',
    );
    for (const c of surfaceCuts) drawIllustrativeCut(painter, c, sToX, zToY);
    for (const c of volCuts) drawIllustrativeCut(painter, c, sToX, zToY);
  }

  if (mode === 'legal' || mode === 'combined') {
    for (const span of profile.legalSpans) {
      drawLegalSpan(painter, span, sToX, zToY, showDimensions, mode);
    }
  }

  painter.restore(); // end plot clip

  // 4. Sidebar: Keymap + Legend + Titleblock + Legal Footnote
  drawSectionSidebar(painter, profile, options, {
    sideX,
    sideY,
    sideW,
    plotY,
    plotH,
    gap,
    hScale,
    scaleMeta,
    mode,
    profileId,
    prof,
    showKeymap,
    showLegend,
  });

  painter.restore();
}
