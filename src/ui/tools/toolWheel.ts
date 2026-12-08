/**
 * Right-click radial CAD tool wheel inside the map viewport.
 * Adapted from O-Tid (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * `apps/web/src/components/map-project/map-project-tool-wheel.tsx`.
 */

import { createElement } from 'lucide';
import type { CadTool } from './drawController';
import { CAD_RAIL_TOOLS } from './toolRail';

export interface ToolWheelOptions {
  readonly viewportEl: HTMLElement;
  readonly clientX: number;
  readonly clientY: number;
  readonly activeTool: CadTool;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly snapEnabled: boolean;
  readonly orthoEnabled?: boolean;
  readonly polarEnabled?: boolean;
  readonly drafting: boolean;
  readonly onSelectTool: (tool: CadTool) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onToggleSnap: () => void;
  readonly onToggleOrtho?: () => void;
  readonly onTogglePolar?: () => void;
  readonly onStartM2p?: () => void;
  readonly onFinishDraft: () => void;
}

const WHEEL_TOOLS: readonly CadTool[] = [
  'select',
  'anvandningsgrans',
  'egenskapsgrans',
  'arc_3pt',
  'magic_fill',
  'fillet',
  'measure',
  'transform',
];

const RADIUS_PX = 56;
const BAND_PX = 38;
const SIZE_PX = 2 * RADIUS_PX + BAND_PX;
const SLOT_PX = 32;

export function openToolWheel(opts: ToolWheelOptions): () => void {
  const rect = opts.viewportEl.getBoundingClientRect();
  const localX = opts.clientX - rect.left;
  const localY = opts.clientY - rect.top;
  const half = SIZE_PX / 2;

  const left = Math.max(4, Math.min(Math.max(4, rect.width - SIZE_PX - 4), localX - half));
  const top = Math.max(4, Math.min(Math.max(4, rect.height - SIZE_PX - 4), localY - half));

  const root = document.createElement('div');
  root.className = 'pv-wheel';
  root.style.left = `${left}px`;
  root.style.top = `${top}px`;
  root.style.width = `${SIZE_PX}px`;
  root.style.height = `${SIZE_PX}px`;
  root.setAttribute('role', 'menu');
  root.setAttribute('aria-label', 'Verktygshjul');
  root.setAttribute('data-testid', 'cad-tool-wheel');

  const svgNs = 'http://www.w3.org/2000/svg';
  const ringSvg = document.createElementNS(svgNs, 'svg');
  ringSvg.setAttribute('class', 'pv-wheel-ring');
  ringSvg.setAttribute('width', String(SIZE_PX));
  ringSvg.setAttribute('height', String(SIZE_PX));
  ringSvg.setAttribute('aria-hidden', 'true');

  const rInner = RADIUS_PX - BAND_PX / 2;
  const rOuter = RADIUS_PX + BAND_PX / 2;
  const sectorStep = (Math.PI * 2) / WHEEL_TOOLS.length;

  WHEEL_TOOLS.forEach((toolId, idx) => {
    const a0 = -Math.PI / 2 + (idx - 0.5) * sectorStep;
    const a1 = -Math.PI / 2 + (idx + 0.5) * sectorStep;
    const x0o = half + Math.cos(a0) * rOuter;
    const y0o = half + Math.sin(a0) * rOuter;
    const x1o = half + Math.cos(a1) * rOuter;
    const y1o = half + Math.sin(a1) * rOuter;
    const x1i = half + Math.cos(a1) * rInner;
    const y1i = half + Math.sin(a1) * rInner;
    const x0i = half + Math.cos(a0) * rInner;
    const y0i = half + Math.sin(a0) * rInner;
    const isActive = opts.activeTool === toolId;
    const sector = document.createElementNS(svgNs, 'path');
    sector.setAttribute(
      'd',
      `M ${x0o.toFixed(2)} ${y0o.toFixed(2)} A ${rOuter} ${rOuter} 0 0 1 ${x1o.toFixed(2)} ${y1o.toFixed(2)} L ${x1i.toFixed(2)} ${y1i.toFixed(2)} A ${rInner} ${rInner} 0 0 0 ${x0i.toFixed(2)} ${y0i.toFixed(2)} Z`,
    );
    sector.setAttribute('fill', isActive ? '#DCE6DF' : '#FFFFFF');
    sector.setAttribute('stroke', isActive ? '#2E6B55' : '#1F2933');
    sector.setAttribute('stroke-opacity', isActive ? '1' : '0.14');
    sector.setAttribute('stroke-width', isActive ? '1.4' : '1');
    ringSvg.appendChild(sector);
  });

  const hubCircle = document.createElementNS(svgNs, 'circle');
  hubCircle.setAttribute('cx', String(half));
  hubCircle.setAttribute('cy', String(half));
  hubCircle.setAttribute('r', '10');
  hubCircle.setAttribute('fill', '#FFFFFF');
  hubCircle.setAttribute('stroke', '#1F2933');
  hubCircle.setAttribute('stroke-width', '1.4');
  const hubDot = document.createElementNS(svgNs, 'circle');
  hubDot.setAttribute('cx', String(half));
  hubDot.setAttribute('cy', String(half));
  hubDot.setAttribute('r', '3');
  hubDot.setAttribute('fill', '#2E6B55');
  ringSvg.append(hubCircle, hubDot);
  root.appendChild(ringSvg);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onOutsideDown, true);
    root.remove();
  };

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  };
  const onOutsideDown = (ev: PointerEvent): void => {
    if (ev.target instanceof Node && !root.contains(ev.target)) {
      close();
    }
  };

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onOutsideDown, true);

  const toolById = new Map(CAD_RAIL_TOOLS.map((t) => [t.id, t]));
  WHEEL_TOOLS.forEach((toolId, idx) => {
    const info = toolById.get(toolId);
    if (!info) return;
    const angle = -Math.PI / 2 + (idx / WHEEL_TOOLS.length) * Math.PI * 2;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('aria-checked', String(opts.activeTool === toolId));
    btn.setAttribute('aria-label', info.label);
    btn.setAttribute('data-testid', `wheel-tool-${toolId}`);
    btn.className = opts.activeTool === toolId ? 'pv-wheel-slot is-active' : 'pv-wheel-slot';
    btn.title = info.keyHint ? `${info.label} (${info.keyHint})` : info.label;
    btn.style.left = `${half + Math.cos(angle) * RADIUS_PX - SLOT_PX / 2}px`;
    btn.style.top = `${half + Math.sin(angle) * RADIUS_PX - SLOT_PX / 2}px`;

    const icon = createElement(info.iconNode);
    icon.setAttribute('width', '17');
    icon.setAttribute('height', '17');
    icon.setAttribute('aria-hidden', 'true');
    btn.appendChild(icon);
    btn.addEventListener('click', () => {
      opts.onSelectTool(toolId);
      close();
    });
    root.appendChild(btn);
  });

  // Action list beside wheel
  const actionsDiv = document.createElement('div');
  actionsDiv.className = 'pv-wheel-actions';
  const showRight = left + SIZE_PX + 195 <= rect.width;
  if (showRight) {
    actionsDiv.style.left = `${SIZE_PX + 8}px`;
  } else {
    actionsDiv.style.right = `${SIZE_PX + 8}px`;
  }

  const addAction = (
    label: string,
    keyHint: string,
    disabled: boolean,
    fn: () => void,
    testId: string,
  ): void => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    btn.disabled = disabled;
    btn.setAttribute('data-testid', testId);
    const lblSpan = document.createElement('span');
    lblSpan.textContent = label;
    btn.appendChild(lblSpan);
    if (keyHint) {
      const kbd = document.createElement('kbd');
      kbd.textContent = keyHint;
      btn.appendChild(kbd);
    }
    btn.addEventListener('click', () => {
      fn();
      close();
    });
    actionsDiv.appendChild(btn);
  };

  if (opts.drafting) {
    addAction('Avsluta ritning', 'Enter', false, opts.onFinishDraft, 'wheel-action-finish');
  }
  if (opts.onStartM2p) {
    addAction('Mitt mellan 2 punkter (M2P)', '⇧M', false, opts.onStartM2p, 'wheel-action-m2p');
  }
  addAction('Ångra', 'Z', !opts.canUndo, opts.onUndo, 'wheel-action-undo');
  addAction('Gör om', '⇧Z', !opts.canRedo, opts.onRedo, 'wheel-action-redo');
  addAction(
    opts.snapEnabled ? 'Snäpp (OSNAP): På' : 'Snäpp (OSNAP): Av',
    'F3',
    false,
    opts.onToggleSnap,
    'wheel-action-snap',
  );
  if (opts.onToggleOrtho) {
    addAction(
      opts.orthoEnabled ? 'Orto-lås: På' : 'Orto-lås: Av',
      'F8',
      false,
      opts.onToggleOrtho,
      'wheel-action-ortho',
    );
  }
  if (opts.onTogglePolar) {
    addAction(
      opts.polarEnabled ? 'Polär spårning: På' : 'Polär spårning: Av',
      'F10',
      false,
      opts.onTogglePolar,
      'wheel-action-polar',
    );
  }

  root.appendChild(actionsDiv);
  opts.viewportEl.appendChild(root);

  return close;
}
