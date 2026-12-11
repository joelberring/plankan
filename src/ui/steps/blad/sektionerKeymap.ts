import { ArrowLeftRight, PenTool, X } from 'lucide';
import {
  computePlanRawBounds,
  extractGkBuildingFeatures,
  extractPolygons2D,
  formatera,
  resolveFillColor,
  type PlanProject,
  type SectionGrundkartaInput,
  type SectionLineDef,
} from '../../../engine';
import type { GrundkartaLayerRenderItem } from '../../../render/mapView';
import { I18N_SV } from '../../i18n-sv';
import { buildPlanProjectForSheet, makeIcon } from './shared';
import type { BladSessionState, Step4State } from './types';

export function buildSectionGrundkartaInput(
  gkItems: readonly GrundkartaLayerRenderItem[],
  project: PlanProject,
): SectionGrundkartaInput {
  const layers = gkItems
    .filter((l) => l.visible && l.opacity > 0)
    .map((l) => ({
      tableName: l.tableName,
      kind: l.tableName,
      features: l.features,
    }));
  const existingBuildings = extractGkBuildingFeatures(gkItems, project.layers);
  return {
    layers,
    existingBuildings,
  };
}

export function nextSectionLabel(
  existing: readonly SectionLineDef[],
): { id: string; label: string } {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const usedLetters = new Set(
    existing.map((l) => l.label.trim().charAt(0).toUpperCase()).filter(Boolean),
  );
  let letter = '';
  for (let i = 0; i < alphabet.length; i++) {
    if (!usedLetters.has(alphabet[i])) {
      letter = alphabet[i];
      break;
    }
  }
  if (!letter) {
    letter = `S${existing.length + 1}`;
  }
  return {
    id: `sec-${letter.toLowerCase()}-${Date.now().toString(36)}`,
    label: `${letter}\u2013${letter}'`,
  };
}

export function sanitizeFileSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'sektion';
}

export interface SectionKeymapDeps {
  panelEl: HTMLElement;
  state: Step4State;
  session: BladSessionState;
  gkItems: readonly GrundkartaLayerRenderItem[];
  signal: AbortSignal;
  getActiveLine: () => SectionLineDef;
  commitLines: () => void;
  updateActiveLine: (patch: Partial<SectionLineDef>, commit?: boolean) => void;
  syncControlsFromActiveLine: () => void;
  redrawSection: () => void;
}

export interface SectionKeymapController {
  redrawKeymap: () => void;
  renderPanelSectionList: () => void;
}

export function createSectionKeymapController(
  deps: SectionKeymapDeps,
): SectionKeymapController {
  const {
    panelEl,
    state,
    session,
    gkItems,
    signal,
    getActiveLine,
    commitLines,
    updateActiveLine,
    syncControlsFromActiveLine,
    redrawSection,
  } = deps;

  const panelSec = document.createElement('section');
  panelSec.className = 'pv-card pv-panel-section';

  const kmHeading = document.createElement('h3');
  kmHeading.className = 'pv-card-title';
  kmHeading.textContent = I18N_SV.step4.sektionKeyMapHeading;

  const actionRow = document.createElement('div');
  actionRow.className = 'pv-sektion-actions-row';

  const drawNewBtn = document.createElement('button');
  drawNewBtn.type = 'button';
  drawNewBtn.className = 'pv-btn pv-btn-sm';
  drawNewBtn.setAttribute('data-testid', 'sektion-draw-new-btn');

  const panelFlipBtn = document.createElement('button');
  panelFlipBtn.type = 'button';
  panelFlipBtn.className = 'pv-btn pv-btn-sm';
  panelFlipBtn.setAttribute('data-testid', 'sektion-panel-flip-btn');
  panelFlipBtn.append(
    makeIcon(ArrowLeftRight),
    document.createTextNode(I18N_SV.step4.sektionFlipBtn),
  );
  panelFlipBtn.addEventListener('click', () => {
    const cur = getActiveLine();
    updateActiveLine({ flip: !cur.flip });
  });

  actionRow.append(drawNewBtn, panelFlipBtn);

  const kmWrap = document.createElement('div');
  kmWrap.className = 'pv-sektion-keymap-wrap';
  const kmCanvas = document.createElement('canvas');
  kmCanvas.className = 'pv-sektion-keymap-canvas';
  kmCanvas.setAttribute('data-testid', 'sektion-keymap-canvas');
  kmWrap.appendChild(kmCanvas);

  const kmHint = document.createElement('p');
  kmHint.className = 'pv-sektion-keymap-hint';

  const listTitle = document.createElement('h4');
  listTitle.className = 'pv-panel-subheading';
  listTitle.textContent = 'Snittlinjer i planen';

  const secListEl = document.createElement('div');
  secListEl.className = 'pv-sektion-list';
  secListEl.setAttribute('data-testid', 'sektion-list');

  panelSec.append(kmHeading, actionRow, kmWrap, kmHint, listTitle, secListEl);
  panelEl.replaceChildren(panelSec);

  let isDrawingNew = false;
  let drawStartWorld: [number, number] | null = null;
  let hoverWorld: [number, number] | null = null;
  let draggingEndpoint: 'a' | 'b' | null = null;

  const syncDrawModeUi = (): void => {
    drawNewBtn.className = isDrawingNew ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    drawNewBtn.replaceChildren(
      makeIcon(PenTool),
      document.createTextNode(
        isDrawingNew ? I18N_SV.step4.sektionCancelDrawBtn : I18N_SV.step4.sektionDrawNewBtn,
      ),
    );
    kmCanvas.classList.toggle('is-drawing', isDrawingNew);
    kmCanvas.classList.toggle('is-dragging', draggingEndpoint !== null);
    kmHint.textContent = isDrawingNew
      ? I18N_SV.step4.sektionDrawingHint
      : 'Dra ändpunkterna A och A\u2032 direkt i kartan, eller klicka «Rita ny snittlinje».';
  };

  drawNewBtn.addEventListener('click', () => {
    isDrawingNew = !isDrawingNew;
    drawStartWorld = null;
    hoverWorld = null;
    draggingEndpoint = null;
    syncDrawModeUi();
    redrawKeymap();
  });

  const getKeymapTransform = (cssW: number, cssH: number) => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    let raw = computePlanRawBounds(latest.project.layers);
    if (!raw) {
      const activeLine = getActiveLine();
      const minE = Math.min(activeLine.a[0], activeLine.b[0]) - 20;
      const maxE = Math.max(activeLine.a[0], activeLine.b[0]) + 20;
      const minN = Math.min(activeLine.a[1], activeLine.b[1]) - 20;
      const maxN = Math.max(activeLine.a[1], activeLine.b[1]) + 20;
      raw = [minE, minN, maxE, maxN];
    }
    let [minE, minN, maxE, maxN] = raw;
    for (const l of session.currentSectionLines) {
      minE = Math.min(minE, l.a[0], l.b[0]);
      maxE = Math.max(maxE, l.a[0], l.b[0]);
      minN = Math.min(minN, l.a[1], l.b[1]);
      maxN = Math.max(maxN, l.a[1], l.b[1]);
    }
    const spanE = Math.max(20, maxE - minE);
    const spanN = Math.max(20, maxN - minN);
    const pad = 0.16;
    const wE = spanE * (1 + 2 * pad);
    const wN = spanN * (1 + 2 * pad);
    const pxPerM = Math.min(cssW / wE, cssH / wN);
    const cxE = 0.5 * (minE + maxE);
    const cyN = 0.5 * (minN + maxN);

    const toPx = (e: number, n: number): [number, number] => [
      cssW * 0.5 + (e - cxE) * pxPerM,
      cssH * 0.5 - (n - cyN) * pxPerM,
    ];
    const toWorld = (px: number, py: number): [number, number] => [
      cxE + (px - cssW * 0.5) / pxPerM,
      cyN - (py - cssH * 0.5) / pxPerM,
    ];
    return { project: latest.project, pxPerM, toPx, toWorld };
  };

  function redrawKeymap(): void {
    const cssW = Math.max(240, kmCanvas.clientWidth || 300);
    const cssH = Math.max(180, kmCanvas.clientHeight || 240);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    kmCanvas.width = Math.round(cssW * dpr);
    kmCanvas.height = Math.round(cssH * dpr);
    const ctx = kmCanvas.getContext('2d');
    if (!ctx) return;

    const { project: proj, toPx } = getKeymapTransform(cssW, cssH);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cssW, cssH);

    const traceRings = (polys: ReturnType<typeof extractPolygons2D>): void => {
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
    };

    const gkBldgs = extractGkBuildingFeatures(gkItems, proj.layers);
    ctx.fillStyle = '#EAECEF';
    ctx.strokeStyle = '#B8C0C8';
    ctx.lineWidth = 0.75;
    for (const bf of gkBldgs) {
      const polys = extractPolygons2D(bf.geometry);
      if (polys.length === 0) continue;
      traceRings(polys);
      ctx.fill('evenodd');
      ctx.stroke();
    }

    for (const af of proj.layers.anvandningsomrade) {
      const polys = extractPolygons2D(af.geometry);
      if (polys.length === 0) continue;
      const bet = String(af.properties.primar_beteckning ?? af.properties.beteckning ?? '').trim();
      const farg = af.properties.farg_namn ? String(af.properties.farg_namn) : null;
      const spec = resolveFillColor(farg, bet, session.currentConfig.profileId);
      traceRings(polys);
      ctx.fillStyle = spec.hexFill;
      ctx.globalAlpha = 0.58;
      ctx.fill('evenodd');
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#525C65';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#525C65';
    ctx.lineWidth = 0.8;
    for (const ef of proj.layers.egenskapsomrade) {
      const polys = extractPolygons2D(ef.geometry);
      if (polys.length === 0) continue;
      traceRings(polys);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = '#181A1C';
    ctx.lineWidth = 1.6;
    for (const pf of proj.layers.planomrade) {
      const polys = extractPolygons2D(pf.geometry);
      if (polys.length === 0) continue;
      traceRings(polys);
      ctx.stroke();
    }

    const activeId = getActiveLine().id;
    for (const line of session.currentSectionLines) {
      if (line.id === activeId) continue;
      const [ax, ay] = toPx(line.a[0], line.a[1]);
      const [bx, by] = toPx(line.b[0], line.b[1]);
      ctx.save();
      ctx.strokeStyle = '#78716C';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 3, 2, 3]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.restore();
    }

    const activeLine = getActiveLine();
    const [ax, ay] = toPx(activeLine.a[0], activeLine.a[1]);
    const [bx, by] = toPx(activeLine.b[0], activeLine.b[1]);
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);

    ctx.save();
    ctx.strokeStyle = '#B91C1C';
    ctx.lineWidth = 2.0;
    ctx.setLineDash([8, 3, 2, 3]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();

    if (len >= 2) {
      const ux = dx / len;
      const uy = dy / len;
      const dirSign = activeLine.flip ? 1 : -1;
      const vx = -uy * dirSign;
      const vy = ux * dirSign;
      ctx.strokeStyle = '#B91C1C';
      ctx.fillStyle = '#B91C1C';
      ctx.lineWidth = 1.5;
      for (const [px, py] of [
        [ax, ay],
        [bx, by],
      ] as const) {
        const tipX = px + vx * 12;
        const tipY = py + vy * 12;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - vx * 5 + ux * 3, tipY - vy * 5 + uy * 3);
        ctx.lineTo(tipX - vx * 5 - ux * 3, tipY - vy * 5 - uy * 3);
        ctx.closePath();
        ctx.fill();
      }
    }

    const parts = activeLine.label.split(/[–—-]/).map((s) => s.trim()).filter(Boolean);
    const lblA = activeLine.flip ? (parts[1] ?? "A'") : (parts[0] ?? 'A');
    const lblB = activeLine.flip ? (parts[0] ?? 'A') : (parts[1] ?? "A'");

    for (const [px, py, lbl, isDrag] of [
      [ax, ay, lblA, draggingEndpoint === 'a'],
      [bx, by, lblB, draggingEndpoint === 'b'],
    ] as const) {
      ctx.fillStyle = isDrag ? '#B91C1C' : '#FFFFFF';
      ctx.strokeStyle = '#B91C1C';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = 'bold 11px Arimo, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(px - 9, py - 21, 18, 13);
      ctx.fillStyle = '#B91C1C';
      ctx.fillText(lbl, px, py - 14.5);
    }

    if (isDrawingNew && drawStartWorld) {
      const [sx, sy] = toPx(drawStartWorld[0], drawStartWorld[1]);
      ctx.fillStyle = '#2E6B55';
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fill();
      if (hoverWorld) {
        const [hx, hy] = toPx(hoverWorld[0], hoverWorld[1]);
        ctx.save();
        ctx.strokeStyle = '#2E6B55';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  function renderPanelSectionList(): void {
    secListEl.replaceChildren();
    const activeId = getActiveLine().id;
    for (const line of session.currentSectionLines) {
      const row = document.createElement('div');
      row.className = 'pv-rita-legend-row';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = line.id === activeId ? 'pv-sektion-item is-active' : 'pv-sektion-item';
      btn.style.flex = '1 1 auto';
      btn.setAttribute('data-testid', `sektion-list-item-${line.id}`);
      const lenM = Math.hypot(line.b[0] - line.a[0], line.b[1] - line.a[1]);
      const titleSpan = document.createElement('span');
      titleSpan.textContent = line.label;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'pv-sektion-item-meta';
      metaSpan.textContent = `${formatera(lenM, 0)} m`;
      btn.append(titleSpan, metaSpan);
      btn.addEventListener('click', () => {
        session.currentActiveSectionId = line.id;
        commitLines();
        syncControlsFromActiveLine();
        redrawSection();
        redrawKeymap();
        renderPanelSectionList();
      });
      row.appendChild(btn);

      if (session.currentSectionLines.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pv-btn pv-btn-sm';
        delBtn.setAttribute('aria-label', `Ta bort sektion ${line.label}`);
        delBtn.setAttribute('data-testid', `sektion-delete-${line.id}`);
        delBtn.appendChild(makeIcon(X));
        delBtn.addEventListener('click', () => {
          session.currentSectionLines = session.currentSectionLines.filter((l) => l.id !== line.id);
          if (session.currentActiveSectionId === line.id) {
            session.currentActiveSectionId = session.currentSectionLines[0]?.id ?? null;
          }
          commitLines();
          syncControlsFromActiveLine();
          redrawSection();
          redrawKeymap();
          renderPanelSectionList();
        });
        row.appendChild(delBtn);
      }
      secListEl.appendChild(row);
    }
  }

  const clientToKeymapPx = (clientX: number, clientY: number): [number, number] => {
    const rect = kmCanvas.getBoundingClientRect();
    return [clientX - rect.left, clientY - rect.top];
  };

  kmCanvas.addEventListener(
    'pointerdown',
    (ev) => {
      if (ev.button !== 0) return;
      const cssW = Math.max(240, kmCanvas.clientWidth || 300);
      const cssH = Math.max(180, kmCanvas.clientHeight || 240);
      const [px, py] = clientToKeymapPx(ev.clientX, ev.clientY);
      const { toPx, toWorld } = getKeymapTransform(cssW, cssH);
      const worldPt = toWorld(px, py);

      if (isDrawingNew) {
        if (!drawStartWorld) {
          drawStartWorld = worldPt;
          hoverWorld = worldPt;
          redrawKeymap();
        } else {
          const distM = Math.hypot(worldPt[0] - drawStartWorld[0], worldPt[1] - drawStartWorld[1]);
          if (distM >= 2.0) {
            const { id, label } = nextSectionLabel(session.currentSectionLines);
            const cur = getActiveLine();
            const newLine: SectionLineDef = {
              id,
              label,
              a: [drawStartWorld[0], drawStartWorld[1]],
              b: [worldPt[0], worldPt[1]],
              flip: false,
              mode: cur.mode ?? 'combined',
              verticalScale: cur.verticalScale ?? 1,
              enabled: true,
            };
            session.currentSectionLines = [...session.currentSectionLines, newLine];
            session.currentActiveSectionId = id;
            isDrawingNew = false;
            drawStartWorld = null;
            hoverWorld = null;
            commitLines();
            syncDrawModeUi();
            syncControlsFromActiveLine();
            redrawSection();
            redrawKeymap();
            renderPanelSectionList();
          }
        }
        return;
      }

      const activeLine = getActiveLine();
      const [ax, ay] = toPx(activeLine.a[0], activeLine.a[1]);
      const [bx, by] = toPx(activeLine.b[0], activeLine.b[1]);
      const distA = Math.hypot(px - ax, py - ay);
      const distB = Math.hypot(px - bx, py - by);
      if (distA <= 14 || distB <= 14) {
        draggingEndpoint = distA <= distB ? 'a' : 'b';
        syncDrawModeUi();
        kmCanvas.setPointerCapture(ev.pointerId);
        redrawKeymap();
      }
    },
    { signal },
  );

  kmCanvas.addEventListener(
    'pointermove',
    (ev) => {
      const cssW = Math.max(240, kmCanvas.clientWidth || 300);
      const cssH = Math.max(180, kmCanvas.clientHeight || 240);
      const [px, py] = clientToKeymapPx(ev.clientX, ev.clientY);
      const { toWorld } = getKeymapTransform(cssW, cssH);
      const worldPt = toWorld(px, py);

      if (isDrawingNew && drawStartWorld) {
        hoverWorld = worldPt;
        redrawKeymap();
        return;
      }
      if (draggingEndpoint) {
        const patch: Partial<SectionLineDef> =
          draggingEndpoint === 'a' ? { a: worldPt } : { b: worldPt };
        updateActiveLine(patch, false);
      }
    },
    { signal },
  );

  const endKeymapDrag = (ev: PointerEvent): void => {
    if (!draggingEndpoint) return;
    draggingEndpoint = null;
    if (kmCanvas.hasPointerCapture(ev.pointerId)) {
      kmCanvas.releasePointerCapture(ev.pointerId);
    }
    commitLines();
    syncDrawModeUi();
    redrawKeymap();
  };
  kmCanvas.addEventListener('pointerup', endKeymapDrag, { signal });
  kmCanvas.addEventListener('pointercancel', endKeymapDrag, { signal });

  syncDrawModeUi();
  syncControlsFromActiveLine();
  renderPanelSectionList();

  return {
    redrawKeymap,
    renderPanelSectionList,
  };
}
