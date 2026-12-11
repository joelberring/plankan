import {
  getProfile,
  sbkScalebarLengthM,
  type SectionMode,
  type SectionProfile,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import { drawKeymapBox } from './drawElements';
import {
  ILLUSTRATIVE_DISCLAIMER,
  LEGAL_SOURCE_TEXT,
  type SectionRenderOptions,
} from './types';

export interface SectionSidebarParams {
  sideX: number;
  sideY: number;
  sideW: number;
  plotY: number;
  plotH: number;
  gap: number;
  hScale: number;
  scaleMeta: string;
  mode: SectionMode;
  profileId: string;
  prof: ReturnType<typeof getProfile>;
  showKeymap: boolean;
  showLegend: boolean;
}

export function drawSectionSidebar(
  painter: MapPainter,
  profile: SectionProfile,
  options: SectionRenderOptions,
  params: SectionSidebarParams,
): void {
  const {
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
  } = params;

  let curY = sideY;
  if (showKeymap) {
    const keymapH = Math.min(72.0, plotH * 0.34);
    drawKeymapBox(painter, [sideX, curY, sideW, keymapH], profile, options.project, profileId);
    curY += keymapH + gap;
  }

  const titleH = 68.0;
  const legH = Math.max(30.0, plotY + plotH - curY - titleH - gap);

  if (showLegend) {
    painter.setFill('#FFFFFF', 1.0);
    painter.setStroke('#1E2429', 0.25, 1.0);
    painter.setDash([]);
    painter.beginPath();
    painter.rect(sideX, curY, sideW, legH);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFill('#F7F5EF', 1.0);
    painter.beginPath();
    painter.rect(sideX, curY, sideW, 5.2);
    painter.fill('nonzero');
    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText('TECKENFÖRKLARING', sideX + 2.5, curY + 2.6, {
      align: 'left',
      baseline: 'middle',
      colorHex: '#1E2429',
    });

    const items: Array<{ fill: string; stroke: string; dash?: number[]; label: string }> = [
      { fill: '#EFECE4', stroke: '#2D3136', label: 'Befintlig / föreslagen marknivå' },
    ];
    if (mode === 'legal' || mode === 'combined') {
      items.push(
        {
          fill: '#F7E594',
          stroke: '#B91C1C',
          dash: mode === 'combined' ? [2.2, 1.0] : undefined,
          label: 'Maximal byggrätt (juridisk)',
        },
        { fill: '#D4CFC4', stroke: '#4A555E', dash: [1.8, 0.9], label: 'Korsmark (komplementbyggnad)' },
        { fill: '#FFFFFF', stroke: '#1E2429', dash: [1.0, 0.8], label: 'Prickmark (0 m byggrätt)' },
        { fill: '#7A8C99', stroke: '#4A555E', dash: [1.5, 0.9], label: 'Byggnadsverk under mark' },
      );
    }
    if (mode === 'illustrative' || mode === 'combined') {
      items.push(
        { fill: '#DDD9D0', stroke: '#6E7378', label: 'Befintlig byggnad (grundkarta)' },
        { fill: '#F3EDE2', stroke: '#1E2429', label: 'Illustrativ byggnadsvolym' },
        { fill: '#83A86B', stroke: '#455E37', label: 'Vegetations- & trädelement' },
      );
    }

    let ly = curY + 7.5;
    for (const item of items) {
      if (ly + 4.5 > curY + legH - 1.0) break;
      painter.setFill(item.fill, 0.85);
      painter.setStroke(item.stroke, 0.25, 1.0);
      painter.setDash(item.dash ?? []);
      painter.beginPath();
      painter.rect(sideX + 2.5, ly, 6.0, 3.2);
      painter.fill('nonzero');
      painter.stroke();
      painter.setDash([]);
      painter.setFont(6.0, { bold: false, family: 'Arimo' });
      painter.drawText(item.label, sideX + 10.2, ly + 1.6, {
        align: 'left',
        baseline: 'middle',
        colorHex: '#1E2429',
      });
      ly += 5.0;
    }
  }

  // Titleblock + Footnotes
  const tbY = plotY + plotH - titleH;
  painter.setFill('#F7F5EF', 1.0);
  painter.setStroke('#1E2429', 0.25, 1.0);
  painter.setDash([]);
  painter.beginPath();
  painter.rect(sideX, tbY, sideW, titleH);
  painter.fill('nonzero');
  painter.stroke();

  const meta = options.project?.metadata;
  const planName = meta?.plannamn || 'Detaljplan';
  const kommun = meta?.kommunnamn || prof.authorityName || 'Kommun';
  const dnr = meta?.diarienummer ? `Dnr ${meta.diarienummer}` : 'Detaljplanehandling';
  const sbkLen = sbkScalebarLengthM(hScale);

  let ty = tbY + 3.0;
  painter.setFont(8.5, { bold: true, family: 'Arimo' });
  painter.drawText(planName, sideX + 3.0, ty, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  ty += 4.6;
  painter.setFont(6.8, { bold: false, family: 'Arimo' });
  painter.drawText(`${kommun} · ${dnr}`, sideX + 3.0, ty, {
    align: 'left',
    baseline: 'top',
    colorHex: '#4A5056',
  });
  ty += 4.2;
  painter.drawText(`Sektion ${profile.line.label} · ${scaleMeta}`, sideX + 3.0, ty, {
    align: 'left',
    baseline: 'top',
    colorHex: '#1E2429',
  });
  ty += 5.5;

  // Compact horizontal scalebar inside titleblock
  const barMm = Math.min(sideW - 14.0, Math.max(18.0, (sbkLen * 1000.0) / hScale));
  const effBarM = Math.round((barMm * hScale) / 1000.0);
  const segMm = barMm / 4.0;
  for (let i = 0; i < 4; i++) {
    painter.setFill(i % 2 === 0 ? '#1E2429' : '#FFFFFF', 1.0);
    painter.setStroke('#1E2429', 0.2, 1.0);
    painter.beginPath();
    painter.rect(sideX + 3.0 + i * segMm, ty, segMm, 1.8);
    painter.fill('nonzero');
    painter.stroke();
  }
  painter.setFont(5.6, { bold: false, family: 'Arimo' });
  painter.drawText('0', sideX + 3.0, ty + 2.5, { align: 'left', baseline: 'top', colorHex: '#4A5056' });
  painter.drawText(`${effBarM} m`, sideX + 3.0 + barMm, ty + 2.5, {
    align: 'right',
    baseline: 'top',
    colorHex: '#4A5056',
  });

  // Legal / Illustrative Footnotes at bottom of titleblock
  const footY = tbY + titleH - 13.0;
  painter.setStroke('#C8C3B8', 0.18, 1.0);
  painter.beginPath();
  painter.moveTo(sideX + 2.5, footY - 1.5);
  painter.lineTo(sideX + sideW - 2.5, footY - 1.5);
  painter.stroke();

  if (mode === 'illustrative') {
    painter.setFont(6.2, { bold: true, family: 'Arimo' });
    painter.drawText(ILLUSTRATIVE_DISCLAIMER, sideX + 3.0, footY, {
      align: 'left',
      baseline: 'top',
      colorHex: '#B91C1C',
    });
    painter.setFont(5.4, { bold: false, family: 'Arimo' });
    painter.drawText(
      'Visar ett möjligt arkitektoniskt utförande.',
      sideX + 3.0,
      footY + 4.0,
      { align: 'left', baseline: 'top', colorHex: '#4A5056' },
    );
  } else if (mode === 'legal') {
    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(LEGAL_SOURCE_TEXT, sideX + 3.0, footY, {
      align: 'left',
      baseline: 'top',
      colorHex: '#1E2429',
    });
    painter.setFont(5.4, { bold: false, family: 'Arimo' });
    painter.drawText(
      'Juridiskt bindande maximal byggrätt enligt plankartan.',
      sideX + 3.0,
      footY + 4.0,
      { align: 'left', baseline: 'top', colorHex: '#4A5056' },
    );
  } else {
    painter.setFont(5.8, { bold: true, family: 'Arimo' });
    painter.drawText(LEGAL_SOURCE_TEXT, sideX + 3.0, footY, {
      align: 'left',
      baseline: 'top',
      colorHex: '#1E2429',
    });
    painter.setFont(5.4, { bold: false, family: 'Arimo' });
    painter.drawText(
      `${ILLUSTRATIVE_DISCLAIMER} (gäller illustrativa volymer).`,
      sideX + 3.0,
      footY + 4.0,
      { align: 'left', baseline: 'top', colorHex: '#4A5056' },
    );
  }
}
