import { formatera, type Coord2D, type SnapMode } from '../../../engine';
import { worldToPaperMm, type MapViewport, type PlacedPlanLabel } from '../../../render/mapView';
import type { DrawController } from '../../tools/drawController';
import { CSS_PX_PER_MM } from './types';

export const OSNAP_GLYPH_CHAR: Readonly<Record<SnapMode, string>> = {
  vertex: '□',
  endpoint: '▢',
  midpoint: '△',
  intersection: '×',
  apparent_intersection: '⊠',
  center: '⊙',
  quadrant: '◇',
  perpendicular: '⊥',
  parallel: '//',
  extension: '┄',
  nearest: '⋈',
  grid: '+',
  m2p: '◈',
};

function drawOsnapSymbol(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  mode: SnapMode,
  dpr: number,
): void {
  const r = 6.5 * dpr;
  ctx.save();
  ctx.lineWidth = 2.0 * dpr;
  ctx.strokeStyle = '#ea580c';
  ctx.fillStyle = 'rgba(255, 247, 237, 0.92)';
  ctx.setLineDash([]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (mode === 'vertex' || mode === 'endpoint') {
    ctx.beginPath();
    ctx.rect(x - r, y - r, r * 2, r * 2);
    ctx.fill();
    ctx.stroke();
    if (mode === 'endpoint') {
      ctx.beginPath();
      ctx.rect(x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.8);
      ctx.stroke();
    }
  } else if (mode === 'midpoint') {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.15);
    ctx.lineTo(x + r * 1.08, y + r * 0.85);
    ctx.lineTo(x - r * 1.08, y + r * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (mode === 'intersection') {
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y + r);
    ctx.moveTo(x - r, y + r);
    ctx.lineTo(x + r, y - r);
    ctx.stroke();
  } else if (mode === 'apparent_intersection') {
    ctx.beginPath();
    ctx.rect(x - r, y - r, r * 2, r * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.75, y - r * 0.75);
    ctx.lineTo(x + r * 0.75, y + r * 0.75);
    ctx.moveTo(x - r * 0.75, y + r * 0.75);
    ctx.lineTo(x + r * 0.75, y - r * 0.75);
    ctx.stroke();
  } else if (mode === 'center') {
    ctx.beginPath();
    ctx.arc(x, y, r * 1.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.5, y);
    ctx.lineTo(x + r * 0.5, y);
    ctx.moveTo(x, y - r * 0.5);
    ctx.lineTo(x, y + r * 0.5);
    ctx.stroke();
  } else if (mode === 'quadrant') {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.15);
    ctx.lineTo(x + r * 1.15, y);
    ctx.lineTo(x, y + r * 1.15);
    ctx.lineTo(x - r * 1.15, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (mode === 'perpendicular') {
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x - r, y + r);
    ctx.lineTo(x + r, y + r);
    ctx.moveTo(x - r, y + r * 0.15);
    ctx.lineTo(x - r * 0.15, y + r * 0.15);
    ctx.lineTo(x - r * 0.15, y + r);
    ctx.stroke();
  } else if (mode === 'parallel') {
    ctx.beginPath();
    ctx.moveTo(x - r * 0.75, y + r);
    ctx.lineTo(x + r * 0.2, y - r);
    ctx.moveTo(x - r * 0.1, y + r);
    ctx.lineTo(x + r * 0.85, y - r);
    ctx.stroke();
  } else if (mode === 'nearest') {
    // Classic AutoCAD hourglass (NEA)
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y - r);
    ctx.lineTo(x - r, y + r);
    ctx.lineTo(x + r, y + r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (mode === 'extension') {
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
    ctx.setLineDash([2.5 * dpr, 2.5 * dpr]);
    ctx.beginPath();
    ctx.arc(x, y, r * 1.1, 0, Math.PI * 2);
    ctx.stroke();
  } else if (mode === 'm2p') {
    ctx.strokeStyle = '#0284c7';
    ctx.fillStyle = 'rgba(224, 242, 254, 0.94)';
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.15);
    ctx.lineTo(x + r * 1.15, y);
    ctx.lineTo(x, y + r * 1.15);
    ctx.lineTo(x - r * 1.15, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = '#0284c7';
    ctx.fill();
  } else {
    // grid
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function drawCadEnhancements(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  vp: MapViewport,
  dpr: number,
  controller: DrawController,
): void {
  const draft = controller.getDraftState();
  const pxPerMm = CSS_PX_PER_MM * dpr;
  const toPx = (pt: readonly [number, number]): [number, number] => {
    const [xm, ym] = worldToPaperMm(pt[0], pt[1], vp);
    return [xm * pxPerMm, ym * pxPerMm];
  };

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  // 1. Polar / Ortho / Shift-lock dashed guide ray
  if (draft.polarOrtho?.guideLine) {
    const [a, b] = draft.polarOrtho.guideLine;
    const [ax, ay] = toPx(a);
    const [bx, by] = toPx(b);
    ctx.save();
    ctx.strokeStyle = draft.polarOrtho.kind === 'ortho' ? '#0284c7' : '#059669';
    ctx.lineWidth = 1.4 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();
  }

  // 2. OTRACK reference crosses & tracking lines
  if (draft.otrackPoints.length > 0) {
    ctx.save();
    for (const tp of draft.otrackPoints) {
      const [px, py] = toPx(tp.pt);
      const sz = 6 * dpr;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.6 * dpr;
      ctx.beginPath();
      ctx.moveTo(px - sz, py);
      ctx.lineTo(px + sz, py);
      ctx.moveTo(px, py - sz);
      ctx.lineTo(px, py + sz);
      ctx.stroke();
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 1.8 * dpr;
      ctx.beginPath();
      ctx.moveTo(px - sz, py);
      ctx.lineTo(px + sz, py);
      ctx.moveTo(px, py - sz);
      ctx.lineTo(px, py + sz);
      ctx.stroke();
    }
    if (draft.otrackHit) {
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 1.4 * dpr;
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      for (const [ga, gb] of draft.otrackHit.guideLines) {
        const [ax, ay] = toPx(ga);
        const [bx, by] = toPx(gb);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const [hx, hy] = toPx(draft.otrackHit.at);
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = 2 * dpr;
      const r = 5.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(hx - r, hy - r);
      ctx.lineTo(hx + r, hy + r);
      ctx.moveTo(hx - r, hy + r);
      ctx.lineTo(hx + r, hy - r);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Snap hit guide lines (extension, apparent_intersection, perpendicular, parallel, quadrant)
  if (draft.snapHit) {
    const drawGuide = (seg: readonly [Coord2D, Coord2D]): void => {
      const [ax, ay] = toPx(seg[0]);
      const [bx, by] = toPx(seg[1]);
      ctx.save();
      ctx.strokeStyle = '#ea580c';
      ctx.lineWidth = 1.3 * dpr;
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.restore();
    };
    if (draft.snapHit.guideLine) drawGuide(draft.snapHit.guideLine);
    if (draft.snapHit.secondaryGuideLine) drawGuide(draft.snapHit.secondaryGuideLine);
  }

  // 4. M2P live guide line & midpoint preview
  if (draft.m2pState.active && draft.m2pState.firstPoint && draft.cursorPoint) {
    const [ax, ay] = toPx(draft.m2pState.firstPoint);
    const [bx, by] = toPx(draft.cursorPoint);
    ctx.save();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.5 * dpr;
    ctx.setLineDash([5 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();
    if (draft.m2pState.previewMid) {
      const [mx, my] = toPx(draft.m2pState.previewMid);
      drawOsnapSymbol(ctx, mx, my, 'm2p', dpr);
    }
  }

  // 5. Arc / Circle preview
  if (draft.tool === 'arc_3pt' && draft.arcPreview) {
    const arc = draft.arcPreview;
    ctx.save();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2.0 * dpr;
    ctx.beginPath();
    arc.points.forEach((pt, idx) => {
      const [px, py] = toPx(pt);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    const [cx, cy] = toPx(arc.center);
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.lineWidth = 1.2 * dpr;
    const [sx, sy] = toPx(arc.points[0]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, 4 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 6. Measure tool live overlay (zero graph mutation)
  if (draft.tool === 'measure' && draft.measureResult && draft.measureResult.points.length >= 2) {
    const mr = draft.measureResult;
    const pxPts = mr.points.map((p) => toPx(p));
    ctx.save();
    if (pxPts.length >= 3) {
      ctx.beginPath();
      pxPts.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.fill();
    }
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.2 * dpr;
    ctx.beginPath();
    pxPts.forEach(([px, py], idx) => {
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    ctx.font = `700 ${11 * dpr}px Arimo, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const seg of mr.segments) {
      const [ax, ay] = toPx(seg.from);
      const [bx, by] = toPx(seg.to);
      if (Math.hypot(bx - ax, by - ay) < 36 * dpr) continue;
      const mx = 0.5 * (ax + bx);
      const my = 0.5 * (ay + by);
      const txt = `${formatera(seg.lengthM, 2)} m`;
      const tw = ctx.measureText(txt).width + 10 * dpr;
      const th = 18 * dpr;
      drawRoundedPill(ctx, mx - tw / 2, my - th / 2, tw, th, 4 * dpr);
      ctx.fillStyle = 'rgba(255, 251, 235, 0.94)';
      ctx.fill();
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 1 * dpr;
      ctx.stroke();
      ctx.fillStyle = '#92400e';
      ctx.fillText(txt, mx, my);
    }

    for (const [px, py] of pxPts) {
      ctx.beginPath();
      ctx.arc(px, py, 4 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 1.8 * dpr;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 7. Transform ghost preview & mirror line
  if (draft.transformPreview) {
    ctx.save();
    ctx.strokeStyle = '#4f46e5';
    ctx.fillStyle = 'rgba(79, 70, 229, 0.14)';
    ctx.lineWidth = 1.8 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    for (const ring of draft.transformPreview.rings) {
      if (ring.length < 3) continue;
      ctx.beginPath();
      ring.forEach((p, idx) => {
        const [px, py] = toPx(p);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    for (const line of draft.transformPreview.lines) {
      if (line.length < 2) continue;
      ctx.beginPath();
      line.forEach((p, idx) => {
        const [px, py] = toPx(p);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    for (const pt of draft.transformPreview.points) {
      const [px, py] = toPx(pt);
      ctx.beginPath();
      ctx.arc(px, py, 5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
  if (draft.transformMirrorLine) {
    const [ax, ay] = toPx(draft.transformMirrorLine[0]);
    const [bx, by] = toPx(draft.transformMirrorLine[1]);
    ctx.save();
    ctx.strokeStyle = '#db2777';
    ctx.lineWidth = 1.6 * dpr;
    ctx.setLineDash([7 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();
  }

  // 7b. Multi-line / polygon selection offset live preview
  if (draft.selectionOffsetActive && draft.offsetPreviews.length > 0) {
    ctx.save();
    ctx.strokeStyle = '#2E6B55';
    ctx.lineWidth = 2.2 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    for (const poly of draft.offsetPreviews) {
      if (poly.length < 2) continue;
      ctx.beginPath();
      poly.forEach((p, idx) => {
        const [px, py] = toPx(p);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  // 7c. Direct grip hover highlight in Markera (Q)
  if (draft.tool === 'select' && draft.hoveredSelectGrip && !draft.activeVertexDrag) {
    const [gx, gy] = toPx(draft.hoveredSelectGrip.coord);
    const sz = 6.5 * dpr;
    ctx.save();
    ctx.fillStyle = 'rgba(2, 132, 199, 0.22)';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.rect(gx - sz, gy - sz, sz * 2, sz * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.8 * dpr;
    ctx.beginPath();
    ctx.rect(gx - sz, gy - sz, sz * 2, sz * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 8. AutoCAD OSNAP vector symbol
  if (draft.snapHit) {
    const [sx, sy] = toPx(draft.snapHit.at);
    drawOsnapSymbol(ctx, sx, sy, draft.snapHit.mode, dpr);
  }

  // 9. Illustrator Live Cursor HUD (Swedish decimal comma via tal.ts)
  const hud = draft.liveHud;
  if (hud) {
    const parts: string[] = [];
    if (hud.lengthM !== null && hud.lengthM > 1e-4) {
      parts.push(`${formatera(hud.lengthM, 2)} m`);
    }
    if (hud.angleDeg !== null) {
      parts.push(`${formatera(hud.angleDeg, 1)}°`);
    }
    if (hud.snapLabel) {
      parts.push(hud.snapLabel);
    }
    if (hud.extraLabel) {
      parts.push(hud.extraLabel);
    }
    const hudText = parts.join(' · ');
    canvas.dataset.liveHud = hudText;
    if (hudText.length > 0) {
      const [cx, cy] = toPx(hud.at);
      ctx.save();
      ctx.font = `600 ${11.5 * dpr}px Arimo, sans-serif`;
      const padX = 8 * dpr;
      const boxH = 22 * dpr;
      const boxW = ctx.measureText(hudText).width + padX * 2;
      let bx = cx + 14 * dpr;
      let by = cy - boxH - 12 * dpr;
      if (bx + boxW > canvas.width - 6 * dpr) {
        bx = Math.max(6 * dpr, canvas.width - boxW - 6 * dpr);
      }
      if (by < 6 * dpr) by = cy + 16 * dpr;
      bx = Math.max(6 * dpr, Math.min(canvas.width - boxW - 6 * dpr, bx));
      by = Math.max(6 * dpr, Math.min(canvas.height - boxH - 6 * dpr, by));

      drawRoundedPill(ctx, bx, by, boxW, boxH, 5 * dpr);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fill();
      ctx.strokeStyle = draft.snapHit ? '#fb923c' : draft.otrackHit ? '#4ade80' : '#38bdf8';
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(hudText, bx + padX, by + boxH * 0.52);
      ctx.restore();
    }
  } else {
    canvas.dataset.liveHud = '';
  }

  ctx.restore();
}

export function drawPlacedLabelHandles(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  placedLabels: readonly PlacedPlanLabel[],
  showAllLabelHandles: boolean,
  hoveredLabelKey: string | null,
  activeLabelDragKey: string | null,
): void {
  if (!showAllLabelHandles && !hoveredLabelKey && !activeLabelDragKey) return;
  const pxPerMmCur = CSS_PX_PER_MM * dpr;
  ctx.save();
  for (const lbl of placedLabels) {
    const isActive = activeLabelDragKey === lbl.key || hoveredLabelKey === lbl.key;
    if (!showAllLabelHandles && !isActive) continue;
    const pad = 1.2;
    const rx = (lbl.box.minX - pad) * pxPerMmCur;
    const ry = (lbl.box.minY - pad) * pxPerMmCur;
    const rw = (lbl.box.maxX - lbl.box.minX + pad * 2) * pxPerMmCur;
    const rh = (lbl.box.maxY - lbl.box.minY + pad * 2) * pxPerMmCur;
    ctx.strokeStyle = isActive ? '#1F2933' : lbl.isCustom ? '#2E6B55' : '#525C65';
    ctx.lineWidth = (isActive ? 2 : 1.2) * dpr;
    ctx.setLineDash(isActive ? [] : [4 * dpr, 3 * dpr]);
    ctx.strokeRect(rx, ry, rw, rh);
  }
  ctx.restore();
}
