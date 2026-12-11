import {
  formatera,
  localMToSheetMm,
  type Coord2D,
  type PhysicalModelConfig,
  type Polygon2D,
  type TerrainSliceLevel,
} from '../../../engine';
import { fitSheetCanvasToViewport } from './modelData';
import type { ComputedModelData } from './types';

function tracePoly2DRingsOnCanvas(
  ctx: CanvasRenderingContext2D,
  polys: readonly Polygon2D[],
  toPx: (xMm: number, yMm: number) => readonly [number, number],
): void {
  ctx.beginPath();
  for (const poly of polys) {
    for (const ring of poly) {
      if (ring.length < 2) continue;
      const [x0, y0] = toPx(ring[0][0], ring[0][1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < ring.length; i++) {
        const [xi, yi] = toPx(ring[i][0], ring[i][1]);
        ctx.lineTo(xi, yi);
      }
      ctx.closePath();
    }
  }
}

export function drawSlicesCanvas(
  canvas: HTMLCanvasElement,
  data: ComputedModelData,
  selectedLevel: number | 'all',
  cfg: PhysicalModelConfig,
): void {
  const parent = canvas.parentElement;
  const rectW = Math.max(120, Math.floor(parent?.clientWidth || 860));
  const rectH = Math.max(120, Math.floor(parent?.clientHeight || 560));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rectW * dpr);
  canvas.height = Math.round(rectH * dpr);
  if (parent) {
    fitSheetCanvasToViewport(canvas, parent, rectW, rectH, 0);
  } else {
    canvas.style.aspectRatio = `${rectW} / ${rectH}`;
    canvas.style.width = `${rectW}px`;
    canvas.style.height = `${rectH}px`;
    canvas.style.objectFit = 'contain';
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rectW, rectH);

  const { slices, frame } = data;
  canvas.dataset.sliceCount = String(slices.length);
  canvas.dataset.sliceThicknessMm = formatera(frame.sliceThicknessMm, 1);
  canvas.dataset.activeLevel = String(selectedLevel);

  const drawSingleSlice = (
    slice: TerrainSliceLevel,
    boxX: number,
    boxY: number,
    boxW: number,
    boxH: number,
    showRuler: boolean,
  ): void => {
    const padL = showRuler ? 34 : 8;
    const padT = showRuler ? 24 : 22;
    const padR = 10;
    const padB = 10;
    const availW = Math.max(20, boxW - padL - padR);
    const availH = Math.max(20, boxH - padT - padB);
    const sc = Math.min(availW / Math.max(1, frame.widthMm), availH / Math.max(1, frame.heightMm));
    const sheetW = frame.widthMm * sc;
    const sheetH = frame.heightMm * sc;
    const ox = boxX + padL + (availW - sheetW) * 0.5;
    const oy = boxY + padT + (availH - sheetH) * 0.5;

    const toPx = (xMm: number, yMm: number): readonly [number, number] => [
      ox + xMm * sc,
      oy + (frame.heightMm - yMm) * sc,
    ];

    // Sheet background & border
    ctx.fillStyle = '#FAFAFA';
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1;
    ctx.fillRect(ox, oy, sheetW, sheetH);
    ctx.strokeRect(ox, oy, sheetW, sheetH);

    // Header label
    ctx.fillStyle = '#181A1C';
    ctx.font = '600 11.5px "Public Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    const zSign = slice.zLevelM >= 0 ? '+' : '';
    ctx.fillText(
      `Skiva #${slice.sliceIndex + 1} · ${zSign}${formatera(slice.zLevelM, 1)} m · ${formatera(slice.thicknessMm, 1)} mm`,
      ox,
      oy - 4,
    );

    if (showRuler) {
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#525C65';
      const stepMm = frame.widthMm > 400 ? 100 : 50;
      for (let m = 0; m <= frame.widthMm + 0.1; m += stepMm) {
        const rx = ox + m * sc;
        ctx.beginPath();
        ctx.moveTo(rx, oy + sheetH);
        ctx.lineTo(rx, oy + sheetH + 4);
        ctx.strokeStyle = '#94A3B8';
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(`${Math.round(m)}`, rx, oy + sheetH + 5);
      }
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let m = 0; m <= frame.heightMm + 0.1; m += stepMm) {
        const ry = oy + (frame.heightMm - m) * sc;
        ctx.beginPath();
        ctx.moveTo(ox - 4, ry);
        ctx.lineTo(ox, ry);
        ctx.strokeStyle = '#94A3B8';
        ctx.stroke();
        ctx.fillText(`${Math.round(m)}`, ox - 6, ry);
      }
    }

    // Registration marks
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 0.8;
    for (const [rmx, rmy] of slice.registrationMarksMm) {
      const [px, py] = toPx(rmx, rmy);
      ctx.beginPath();
      ctx.moveTo(px - 4, py);
      ctx.lineTo(px + 4, py);
      ctx.moveTo(px, py - 4);
      ctx.lineTo(px, py + 4);
      ctx.stroke();
    }

    // CUT polygons (red)
    if (slice.cutPolygonsMm.length > 0) {
      tracePoly2DRingsOnCanvas(ctx, slice.cutPolygonsMm, toPx);
      ctx.fillStyle = 'rgba(220, 38, 38, 0.08)';
      ctx.fill('evenodd');
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = showRuler ? 1.8 : 1.25;
      ctx.stroke();
    }

    // SCORE_NEXT polygons (blue dashed)
    if (slice.scoreNextPolygonsMm.length > 0) {
      ctx.save();
      tracePoly2DRingsOnCanvas(ctx, slice.scoreNextPolygonsMm, toPx);
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = showRuler ? 1.4 : 1.0;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.restore();
    }

    // SCORE_HUS building footprints (cyan)
    if (slice.scoreBuildingFootprintsMm.length > 0) {
      tracePoly2DRingsOnCanvas(ctx, slice.scoreBuildingFootprintsMm, toPx);
      ctx.fillStyle = 'rgba(8, 145, 178, 0.12)';
      ctx.fill('evenodd');
      ctx.strokeStyle = '#0891B2';
      ctx.lineWidth = showRuler ? 1.3 : 0.9;
      ctx.stroke();
    }
  };

  // Top legend bar
  ctx.fillStyle = '#F8F9FA';
  ctx.fillRect(0, 0, rectW, 30);
  ctx.strokeStyle = 'rgba(20, 24, 26, 0.09)';
  ctx.beginPath();
  ctx.moveTo(0, 30);
  ctx.lineTo(rectW, 30);
  ctx.stroke();

  const legendItems: ReadonlyArray<readonly [string, string, boolean]> = [
    ['#DC2626', 'CUT (Skär denna skiva)', false],
    ['#2563EB', 'SCORE_NEXT (Ritsa nästa nivå)', true],
    ['#0891B2', 'Husfotavtryck', false],
  ];
  let lx = 14;
  ctx.font = '600 11.5px "Public Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const [col, label, dashed] of legendItems) {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    if (dashed) ctx.setLineDash([4, 2]);
    ctx.beginPath();
    ctx.moveTo(lx, 15);
    ctx.lineTo(lx + 18, 15);
    ctx.stroke();
    ctx.restore();
    lx += 24;
    ctx.fillStyle = '#181A1C';
    ctx.fillText(label, lx, 15);
    lx += ctx.measureText(label).width + 18;
  }

  const sheetCnt = slices.length > 0 ? data.slicePagination.sheets.length : 0;
  const thickLabel = `Skala 1:${cfg.scaleDenominator} · Skivtjocklek: ${formatera(frame.sliceThicknessMm, 1)} mm · ${slices.length} skivor · ${sheetCnt} ark`;
  ctx.font = '11px "IBM Plex Mono", monospace';
  ctx.fillStyle = '#525C65';
  ctx.textAlign = 'right';
  ctx.fillText(thickLabel, rectW - 14, 15);

  const bodyY = 34;
  const bodyH = Math.max(100, rectH - bodyY - 8);

  if (slices.length === 0) {
    ctx.fillStyle = data.sliceLimitExceeded ? '#92400E' : '#525C65';
    ctx.font = '13px "Public Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const emptyMsg = data.sliceLimitExceeded
      ? `Skivgenerering stoppad (${data.sliceLimitExceeded.count} skivor > max ${data.sliceLimitExceeded.max}). Välj större ekvidistans eller mindre utsnitt i panelen.`
      : 'Inga terrängskivor genererade (läs in grundkarta med höjdkurvor).';
    ctx.fillText(emptyMsg, rectW * 0.5, bodyY + bodyH * 0.5);
    ctx.restore();
    return;
  }

  if (selectedLevel !== 'all') {
    const idx = Math.max(0, Math.min(slices.length - 1, selectedLevel));
    drawSingleSlice(slices[idx], 12, bodyY + 4, rectW - 24, bodyH - 18, true);
  } else {
    const n = slices.length;
    const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(n * (rectW / Math.max(1, bodyH))))));
    const rows = Math.ceil(n / cols);
    const cellW = (rectW - 24) / cols;
    const cellH = bodyH / rows;
    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      drawSingleSlice(
        slices[i],
        12 + col * cellW,
        bodyY + row * cellH,
        cellW - 4,
        cellH - 4,
        n === 1,
      );
    }
  }
  ctx.restore();
}

export function drawPavingCanvas(
  canvas: HTMLCanvasElement,
  data: ComputedModelData,
  cfg: PhysicalModelConfig,
): void {
  const parent = canvas.parentElement;
  const rectW = Math.max(120, Math.floor(parent?.clientWidth || 860));
  const rectH = Math.max(120, Math.floor(parent?.clientHeight || 560));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rectW * dpr);
  canvas.height = Math.round(rectH * dpr);
  if (parent) {
    fitSheetCanvasToViewport(canvas, parent, rectW, rectH, 0);
  } else {
    canvas.style.aspectRatio = `${rectW} / ${rectH}`;
    canvas.style.width = `${rectW}px`;
    canvas.style.height = `${rectH}px`;
    canvas.style.objectFit = 'contain';
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rectW, rectH);

  const { cutout, frame, buildings } = data;
  canvas.dataset.cutCount = String(cutout.cutPolygonsMm.length);
  canvas.dataset.curbCount = String(cutout.curbLinesMm.length);
  canvas.dataset.detailCount = String(cutout.detailLinesMm.length);

  // Top legend bar
  ctx.fillStyle = '#F8F9FA';
  ctx.fillRect(0, 0, rectW, 30);
  ctx.strokeStyle = 'rgba(20, 24, 26, 0.09)';
  ctx.beginPath();
  ctx.moveTo(0, 30);
  ctx.lineTo(rectW, 30);
  ctx.stroke();

  const legendItems: ReadonlyArray<readonly [string, string]> = [
    ['#DC2626', 'CUT (Väg / torg / hårdgjort)'],
    ['#2563EB', 'MILL_KANTSTEN'],
    ['#9333EA', 'MILL_DETALJ'],
    ['#0891B2', 'Husfotavtryck (ref)'],
  ];
  let lx = 14;
  ctx.font = '600 11.5px "Public Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const [col, label] of legendItems) {
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lx, 15);
    ctx.lineTo(lx + 18, 15);
    ctx.stroke();
    lx += 24;
    ctx.fillStyle = '#181A1C';
    ctx.fillText(label, lx, 15);
    lx += ctx.measureText(label).width + 16;
  }

  const padL = 44;
  const padT = 46;
  const padR = 24;
  const padB = 30;
  const availW = Math.max(40, rectW - padL - padR);
  const availH = Math.max(40, rectH - padT - padB);
  const sc = Math.min(
    availW / Math.max(1, cutout.frameWidthMm),
    availH / Math.max(1, cutout.frameHeightMm),
  );
  const sheetW = cutout.frameWidthMm * sc;
  const sheetH = cutout.frameHeightMm * sc;
  const ox = padL + (availW - sheetW) * 0.5;
  const oy = padT + (availH - sheetH) * 0.5;

  const toPx = (xMm: number, yMm: number): readonly [number, number] => [
    ox + xMm * sc,
    oy + (cutout.frameHeightMm - yMm) * sc,
  ];

  // Cardboard base sheet
  ctx.fillStyle = '#F3EFE6';
  ctx.fillRect(ox, oy, sheetW, sheetH);
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(ox, oy, sheetW, sheetH);

  // Ruler ticks in mm
  ctx.font = '10px "IBM Plex Mono", monospace';
  ctx.fillStyle = '#525C65';
  const stepMm = cutout.frameWidthMm > 400 ? 100 : 50;
  for (let m = 0; m <= cutout.frameWidthMm + 0.1; m += stepMm) {
    const rx = ox + m * sc;
    ctx.beginPath();
    ctx.moveTo(rx, oy + sheetH);
    ctx.lineTo(rx, oy + sheetH + 4);
    ctx.strokeStyle = '#94A3B8';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${Math.round(m)}`, rx, oy + sheetH + 6);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let m = 0; m <= cutout.frameHeightMm + 0.1; m += stepMm) {
    const ry = oy + (cutout.frameHeightMm - m) * sc;
    ctx.beginPath();
    ctx.moveTo(ox - 4, ry);
    ctx.lineTo(ox, ry);
    ctx.strokeStyle = '#94A3B8';
    ctx.stroke();
    ctx.fillText(`${Math.round(m)}`, ox - 6, ry);
  }

  // CUT paving polygons
  if (cutout.cutPolygonsMm.length > 0) {
    tracePoly2DRingsOnCanvas(ctx, cutout.cutPolygonsMm, toPx);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill('evenodd');
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Building footprints reference
  if (buildings.length > 0) {
    const bPolysMm: Polygon2D[] = buildings.map((b) =>
      b.footprintLocalM.map((ring) =>
        ring.map(([x, y]): Coord2D => localMToSheetMm(x, y, frame)),
      ),
    );
    ctx.save();
    tracePoly2DRingsOnCanvas(ctx, bPolysMm, toPx);
    if (cfg.cutBuildingsFromCardboard) {
      ctx.fillStyle = 'rgba(8, 145, 178, 0.10)';
      ctx.fill('evenodd');
    }
    ctx.strokeStyle = '#0891B2';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }

  // MILL_DETALJ (magenta)
  if (cutout.detailLinesMm.length > 0) {
    ctx.strokeStyle = '#9333EA';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (const line of cutout.detailLinesMm) {
      if (line.length < 2) continue;
      const [x0, y0] = toPx(line[0][0], line[0][1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < line.length; i++) {
        const [xi, yi] = toPx(line[i][0], line[i][1]);
        ctx.lineTo(xi, yi);
      }
    }
    ctx.stroke();
  }

  // MILL_KANTSTEN (blue)
  if (cutout.curbLinesMm.length > 0) {
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (const line of cutout.curbLinesMm) {
      if (line.length < 2) continue;
      const [x0, y0] = toPx(line[0][0], line[0][1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < line.length; i++) {
        const [xi, yi] = toPx(line[i][0], line[i][1]);
        ctx.lineTo(xi, yi);
      }
    }
    ctx.stroke();
  }

  ctx.restore();
}
