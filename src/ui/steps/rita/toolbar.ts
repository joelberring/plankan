import {
  ChevronDown,
  Compass,
  Crosshair,
  FilePlus2,
  Magnet,
  Maximize2,
  Pencil,
  Redo2,
  Save,
  Spline,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
  type createElement,
} from 'lucide';
import {
  formatera,
  GRID_STEP_OPTIONS_M,
  OSNAP_TOGGLE_MODES,
  POLAR_STEP_OPTIONS,
  SNAP_MODE_LABELS_SV,
  SWEREF99_ZONER,
  type FaceLayerName,
  type PolarStepDeg,
  type SnapMode,
} from '../../../engine';
import { MAP_SCALE_CHOICES } from '../../../render/mapView';
import { I18N_SV } from '../../i18n-sv';
import { setElementTooltip } from '../../tooltip';
import type { DrawController } from '../../tools/drawController';
import { renderToolRail } from '../../tools/toolRail';
import { OSNAP_GLYPH_CHAR } from './cadEnhancements';
import {
  hideActiveHoverTooltip,
  isMacPlatform,
  makeIcon,
  type Step2Callbacks,
  type Step2State,
} from './types';

export function rebuildToolRail(
  railEl: HTMLElement,
  state: Step2State,
  controller: DrawController,
): void {
  hideActiveHoverTooltip();
  const activeTool = controller.getTool();
  renderToolRail(railEl, activeTool, (tool) => {
    controller.setTool(tool);
  });
  const railList = railEl.querySelector('.pv-cad-rail');
  if (!railList) return;
  const extras: Array<{
    id: 'administrativ_grans' | 'illustration_linje' | 'illustration_text';
    label: string;
    help: string;
    icon: Parameters<typeof createElement>[0];
  }> = [];
  if (state.extraLayerToggles?.administrativGrans) {
    extras.push({
      id: 'administrativ_grans',
      label: 'Administrativ gräns',
      help: 'Rita administrativ gräns (— ·· —)',
      icon: Spline,
    });
  }
  if (state.extraLayerToggles?.illustrationLinjer) {
    extras.push({
      id: 'illustration_linje',
      label: 'Illustrationslinje',
      help: 'Rita fri illustrationslinje (exkluderas från NGP)',
      icon: Pencil,
    });
  }
  if (state.extraLayerToggles?.illustrationText) {
    extras.push({
      id: 'illustration_text',
      label: 'Illustrationstext',
      help: 'Placera fri text på kartan (exkluderas från NGP)',
      icon: Type,
    });
  }
  const delBtn = railList.querySelector('[data-testid="tool-delete"]');
  for (const ex of extras) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = activeTool === ex.id ? 'pv-rail-tool is-active' : 'pv-rail-tool';
    btn.setAttribute('aria-label', ex.label);
    btn.setAttribute('aria-pressed', String(activeTool === ex.id));
    btn.setAttribute('data-testid', `tool-${ex.id}`);
    btn.setAttribute('data-tooltip', ex.label);
    setElementTooltip(btn, { title: ex.label, desc: ex.help, side: 'right' });
    btn.appendChild(makeIcon(ex.icon, 16));
    btn.addEventListener('click', () => {
      controller.setTool(ex.id);
    });
    if (delBtn) railList.insertBefore(btn, delBtn);
    else railList.appendChild(btn);
  }
}

export interface ToolbarHandle {
  readonly toolbar: HTMLDivElement;
  readonly targetSelect: HTMLSelectElement;
  readonly scaleSelect: HTMLSelectElement;
  readonly zoomInBtn: HTMLButtonElement;
  readonly zoomOutBtn: HTMLButtonElement;
  readonly fitBtn: HTMLButtonElement;
  readonly syncToolbarControls: () => void;
  readonly closeOsnapPopover: () => void;
  readonly cleanup: () => void;
}

export function createToolbar(
  state: Step2State,
  callbacks: Step2Callbacks,
): ToolbarHandle {
  const { controller } = state;
  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar';

  const projectTools = document.createElement('div');
  projectTools.className = 'pv-map-toolbar-group';

  const newPlanBtn = document.createElement('button');
  newPlanBtn.type = 'button';
  newPlanBtn.className = 'pv-btn pv-btn-sm';
  newPlanBtn.setAttribute('data-testid', 'new-plan-btn');
  newPlanBtn.append(makeIcon(FilePlus2), document.createTextNode(I18N_SV.step2.newPlanBtn));
  newPlanBtn.addEventListener('click', () => {
    callbacks.onNewPlan();
  });
  projectTools.appendChild(newPlanBtn);

  const leftTools = document.createElement('div');
  leftTools.className = 'pv-map-toolbar-group';

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'pv-btn pv-btn-sm';
  undoBtn.setAttribute('data-testid', 'cad-undo-btn');
  setElementTooltip(undoBtn, { title: 'Ångra', kbd: isMacPlatform ? '⌘Z' : 'Ctrl+Z', side: 'bottom' });
  undoBtn.append(makeIcon(Undo2), document.createTextNode('Ångra'));
  undoBtn.addEventListener('click', () => {
    controller.undo();
  });

  const redoBtn = document.createElement('button');
  redoBtn.type = 'button';
  redoBtn.className = 'pv-btn pv-btn-sm';
  redoBtn.setAttribute('data-testid', 'cad-redo-btn');
  setElementTooltip(redoBtn, {
    title: 'Gör om',
    kbd: isMacPlatform ? '⌘⇧Z / ⌘Y' : 'Ctrl+Y',
    side: 'bottom',
  });
  redoBtn.append(makeIcon(Redo2), document.createTextNode('Gör om'));
  redoBtn.addEventListener('click', () => {
    controller.redo();
  });

  // OSNAP split button + clickable AutoCAD OSNAP settings popover
  const osnapWrap = document.createElement('div');
  osnapWrap.className = 'pv-osnap-wrap';

  const snapBtn = document.createElement('button');
  snapBtn.type = 'button';
  snapBtn.className = 'pv-btn pv-btn-sm pv-osnap-main-btn';
  snapBtn.setAttribute('data-testid', 'cad-snap-btn');
  setElementTooltip(snapBtn, { title: 'Objektfästning / OSNAP', kbd: 'F3', side: 'bottom' });
  snapBtn.append(makeIcon(Magnet), document.createTextNode('Snäpp'));
  snapBtn.addEventListener('click', () => {
    controller.setSnapEnabled(!controller.isSnapEnabled());
  });

  const osnapCaretBtn = document.createElement('button');
  osnapCaretBtn.type = 'button';
  osnapCaretBtn.className = 'pv-btn pv-btn-sm pv-osnap-caret-btn';
  osnapCaretBtn.setAttribute('data-testid', 'cad-osnap-popover-btn');
  osnapCaretBtn.setAttribute('aria-label', 'OSNAP-inställningar');
  osnapCaretBtn.setAttribute('aria-expanded', 'false');
  setElementTooltip(osnapCaretBtn, {
    title: 'OSNAP-inställningar',
    desc: 'Rutnätssteg, snäpplägen och OTRACK',
    side: 'bottom',
  });
  osnapCaretBtn.appendChild(makeIcon(ChevronDown, 13));

  const osnapPopover = document.createElement('div');
  osnapPopover.className = 'pv-osnap-popover';
  osnapPopover.setAttribute('role', 'dialog');
  osnapPopover.setAttribute('aria-label', I18N_SV.step2.osnapHeading);
  osnapPopover.setAttribute('data-testid', 'cad-osnap-popover');
  osnapPopover.hidden = true;

  const osnapHeader = document.createElement('div');
  osnapHeader.className = 'pv-osnap-header';
  const osnapTitle = document.createElement('span');
  osnapTitle.className = 'pv-osnap-title';
  osnapTitle.textContent = I18N_SV.step2.osnapHeading;
  const osnapQuick = document.createElement('div');
  osnapQuick.className = 'pv-osnap-quick';
  const allOnBtn = document.createElement('button');
  allOnBtn.type = 'button';
  allOnBtn.className = 'pv-btn pv-btn-sm';
  allOnBtn.textContent = 'Alla';
  allOnBtn.addEventListener('click', () => {
    controller.setSnapModes(OSNAP_TOGGLE_MODES);
  });
  const allOffBtn = document.createElement('button');
  allOffBtn.type = 'button';
  allOffBtn.className = 'pv-btn pv-btn-sm';
  allOffBtn.textContent = 'Inga';
  allOffBtn.addEventListener('click', () => {
    controller.setSnapModes([]);
  });
  osnapQuick.append(allOnBtn, allOffBtn);
  osnapHeader.append(osnapTitle, osnapQuick);

  const osnapGrid = document.createElement('div');
  osnapGrid.className = 'pv-osnap-grid';
  const osnapModeChecks = new Map<SnapMode, HTMLInputElement>();
  for (const mode of OSNAP_TOGGLE_MODES) {
    const lbl = document.createElement('label');
    lbl.className = 'pv-osnap-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = controller.isSnapModeEnabled(mode);
    cb.setAttribute('data-testid', `osnap-mode-${mode}`);
    cb.addEventListener('change', () => {
      controller.toggleSnapMode(mode);
    });
    const glyph = document.createElement('span');
    glyph.className = 'pv-osnap-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = OSNAP_GLYPH_CHAR[mode];
    const txt = document.createElement('span');
    txt.textContent = SNAP_MODE_LABELS_SV[mode];
    lbl.append(cb, glyph, txt);
    osnapGrid.appendChild(lbl);
    osnapModeChecks.set(mode, cb);
  }

  const gridSection = document.createElement('div');
  gridSection.className = 'pv-osnap-section';
  const gridLbl = document.createElement('span');
  gridLbl.className = 'pv-osnap-section-lbl';
  gridLbl.textContent = 'Rutnätssteg (m):';
  const gridStepsRow = document.createElement('div');
  gridStepsRow.className = 'pv-osnap-steps';
  const gridStepBtns = new Map<number, HTMLButtonElement>();
  for (const stepVal of GRID_STEP_OPTIONS_M) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pv-btn pv-btn-sm';
    b.textContent = `${formatera(stepVal, stepVal < 1 ? 1 : 0)} m`;
    b.setAttribute('data-testid', `osnap-grid-step-${String(stepVal).replace('.', '_')}`);
    b.addEventListener('click', () => {
      controller.setGridStepM(stepVal);
    });
    gridStepsRow.appendChild(b);
    gridStepBtns.set(stepVal, b);
  }
  gridSection.append(gridLbl, gridStepsRow);

  const otrackFooter = document.createElement('div');
  otrackFooter.className = 'pv-osnap-footer';
  const otrackLbl = document.createElement('label');
  otrackLbl.className = 'pv-osnap-item';
  const otrackCheck = document.createElement('input');
  otrackCheck.type = 'checkbox';
  otrackCheck.checked = controller.isOtrackEnabled();
  otrackCheck.setAttribute('data-testid', 'osnap-otrack-toggle');
  otrackCheck.addEventListener('change', () => {
    controller.setOtrackEnabled(otrackCheck.checked);
  });
  otrackLbl.append(otrackCheck, document.createTextNode('OTRACK (F11 / T)'));

  const osnapM2pBtn = document.createElement('button');
  osnapM2pBtn.type = 'button';
  osnapM2pBtn.className = 'pv-btn pv-btn-sm';
  osnapM2pBtn.textContent = 'Mittpunkt (2 pkt)';
  osnapM2pBtn.setAttribute('data-testid', 'osnap-m2p-btn');
  osnapM2pBtn.title = 'Mittpunkt mellan 2 punkter (Shift+M)';
  osnapM2pBtn.addEventListener('click', () => {
    controller.startM2p();
    osnapPopover.hidden = true;
    osnapCaretBtn.setAttribute('aria-expanded', 'false');
  });
  otrackFooter.append(otrackLbl, osnapM2pBtn);

  osnapPopover.append(osnapHeader, osnapGrid, gridSection, otrackFooter);
  osnapWrap.append(snapBtn, osnapCaretBtn, osnapPopover);

  const closeOsnapPopover = (): void => {
    if (!osnapPopover.hidden) {
      osnapPopover.hidden = true;
      osnapCaretBtn.setAttribute('aria-expanded', 'false');
    }
  };
  osnapCaretBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const opening = osnapPopover.hidden;
    osnapPopover.hidden = !opening;
    osnapCaretBtn.setAttribute('aria-expanded', String(opening));
  });

  const onDocPointerDownForOsnap = (ev: PointerEvent): void => {
    if (!osnapPopover.hidden && ev.target instanceof Node && !osnapWrap.contains(ev.target)) {
      closeOsnapPopover();
    }
  };
  window.addEventListener('pointerdown', onDocPointerDownForOsnap, true);

  // Ortho (F8) & Polar Tracking (F10 + step selector)
  const angleBtn = document.createElement('button');
  angleBtn.type = 'button';
  angleBtn.className = 'pv-btn pv-btn-sm';
  angleBtn.setAttribute('data-testid', 'cad-angle-lock-btn');
  setElementTooltip(angleBtn, { title: 'Orto-lås', kbd: 'F8', desc: 'Lås till 0° / 90° / 180° / 270°', side: 'bottom' });
  angleBtn.append(makeIcon(Crosshair, 14), document.createTextNode('Orto'));
  angleBtn.addEventListener('click', () => {
    controller.setOrthoEnabled(!controller.isOrthoEnabled());
  });

  const polarWrap = document.createElement('div');
  polarWrap.className = 'pv-polar-wrap';
  const polarBtn = document.createElement('button');
  polarBtn.type = 'button';
  polarBtn.className = 'pv-btn pv-btn-sm';
  polarBtn.setAttribute('data-testid', 'cad-polar-btn');
  setElementTooltip(polarBtn, { title: 'Polär spårning', kbd: 'F10', desc: 'Mjuk vinkelsnäppning', side: 'bottom' });
  polarBtn.append(makeIcon(Compass, 14), document.createTextNode('Polär'));
  polarBtn.addEventListener('click', () => {
    controller.setPolarEnabled(!controller.isPolarEnabled());
  });

  const polarStepSelect = document.createElement('select');
  polarStepSelect.className = 'pv-select pv-select-sm';
  polarStepSelect.title = 'Polärt vinkelsteg';
  polarStepSelect.setAttribute('data-testid', 'cad-polar-step-select');
  for (const deg of POLAR_STEP_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = String(deg);
    opt.textContent = `${deg}°`;
    if (deg === controller.getPolarStepDeg()) opt.selected = true;
    polarStepSelect.appendChild(opt);
  }
  polarStepSelect.addEventListener('change', () => {
    const deg = Number(polarStepSelect.value) as PolarStepDeg;
    controller.setPolarStepDeg(deg);
    if (!controller.isPolarEnabled()) controller.setPolarEnabled(true);
  });
  polarWrap.append(polarBtn, polarStepSelect);

  const followBtn = document.createElement('button');
  followBtn.type = 'button';
  followBtn.className = 'pv-btn pv-btn-sm';
  followBtn.setAttribute('data-testid', 'cad-follow-edge-btn');
  setElementTooltip(followBtn, { title: 'Följ befintlig kant mellan noder', kbd: 'F', side: 'bottom' });
  followBtn.textContent = 'Följ kant';
  followBtn.addEventListener('click', () => {
    controller.setFollowEdge(!controller.isFollowEdge());
  });

  const targetSelect = document.createElement('select');
  targetSelect.className = 'pv-select';
  targetSelect.title = 'Mållager för Fyll yta / Rektangel / Fyll över';
  targetSelect.setAttribute('data-testid', 'cad-target-layer-select');
  for (const [val, label] of [
    ['anvandningsomrade', 'Yta: Användning'],
    ['egenskapsomrade', 'Yta: Egenskap'],
    ['planomrade', 'Yta: Planområde'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    targetSelect.appendChild(opt);
  }
  targetSelect.addEventListener('change', () => {
    const layer = targetSelect.value as FaceLayerName;
    controller.setTargetFillLayer(layer);
    controller.setRectTargetLayer(layer);
  });

  const scaleSelect = document.createElement('select');
  scaleSelect.className = 'pv-select';
  scaleSelect.setAttribute('data-testid', 'scale-select');
  const scaleChoices = Array.from(
    new Set([...MAP_SCALE_CHOICES, Math.round(state.scaleDenominator)]),
  ).sort((a, b) => a - b);
  for (const s of scaleChoices) {
    const opt = document.createElement('option');
    opt.value = String(s);
    opt.textContent = `1:${s}`;
    if (s === Math.round(state.scaleDenominator)) opt.selected = true;
    scaleSelect.appendChild(opt);
  }

  const crsSelect = document.createElement('select');
  crsSelect.id = 'cad-crs-select';
  crsSelect.className = 'pv-select';
  crsSelect.title = 'Koordinatsystem i plan (SWEREF 99)';
  crsSelect.setAttribute('data-testid', 'cad-crs-select');
  for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
    const epsg = `EPSG:${epsgStr}`;
    const displayName = zon.name.replace(/^SWEREF99\b/, 'SWEREF 99');
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = displayName;
    opt.title = `${displayName} (${epsg})`;
    if (epsg === state.crs.toUpperCase()) opt.selected = true;
    crsSelect.appendChild(opt);
  }
  crsSelect.addEventListener('change', () => {
    callbacks.onCrsChanged(crsSelect.value);
  });

  leftTools.append(
    undoBtn,
    redoBtn,
    osnapWrap,
    angleBtn,
    polarWrap,
    followBtn,
    scaleSelect,
    crsSelect,
  );

  const rightTools = document.createElement('div');
  rightTools.className = 'pv-map-toolbar-group';

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'pv-btn pv-btn-sm';
  zoomInBtn.setAttribute('aria-label', I18N_SV.step1.zoomIn);
  setElementTooltip(zoomInBtn, { title: I18N_SV.step1.zoomIn, side: 'bottom' });
  zoomInBtn.appendChild(makeIcon(ZoomIn));

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'pv-btn pv-btn-sm';
  zoomOutBtn.setAttribute('aria-label', I18N_SV.step1.zoomOut);
  setElementTooltip(zoomOutBtn, { title: I18N_SV.step1.zoomOut, side: 'bottom' });
  zoomOutBtn.appendChild(makeIcon(ZoomOut));

  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'pv-btn pv-btn-sm';
  fitBtn.setAttribute('data-testid', 'cad-fit-btn');
  setElementTooltip(fitBtn, { title: I18N_SV.step1.fitToPlan, side: 'bottom' });
  fitBtn.setAttribute('aria-label', I18N_SV.step1.fitToPlan);
  fitBtn.appendChild(makeIcon(Maximize2));

  const savePlanBtn = document.createElement('button');
  savePlanBtn.type = 'button';
  savePlanBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  savePlanBtn.setAttribute('data-testid', 'save-gpkg-btn');
  savePlanBtn.setAttribute('aria-label', I18N_SV.step1.savePlanBtn);
  setElementTooltip(savePlanBtn, { title: I18N_SV.step1.savePlanBtn, kbd: isMacPlatform ? '⌘S' : 'Ctrl+S', side: 'bottom' });
  savePlanBtn.append(makeIcon(Save), document.createTextNode('Spara'));
  savePlanBtn.addEventListener('click', () => {
    void callbacks.onSavePlan();
  });

  rightTools.append(zoomInBtn, zoomOutBtn, fitBtn, savePlanBtn);
  toolbar.append(projectTools, leftTools, rightTools);

  const syncToolbarControls = (): void => {
    const draft = controller.getDraftState();
    undoBtn.disabled = !controller.canUndo();
    redoBtn.disabled = !controller.canRedo();
    snapBtn.classList.toggle('is-toggled', controller.isSnapEnabled());
    angleBtn.classList.toggle('is-toggled', controller.isOrthoEnabled());
    polarBtn.classList.toggle('is-toggled', controller.isPolarEnabled());
    polarStepSelect.value = String(controller.getPolarStepDeg());
    followBtn.classList.toggle('is-toggled', controller.isFollowEdge());

    for (const [mode, cb] of osnapModeChecks.entries()) {
      cb.checked = controller.isSnapModeEnabled(mode);
    }
    const curStep = controller.getGridStepM();
    for (const [stepVal, btn] of gridStepBtns.entries()) {
      btn.classList.toggle('is-toggled', Math.abs(curStep - stepVal) < 1e-6);
    }
    otrackCheck.checked = controller.isOtrackEnabled();
    targetSelect.value = draft.targetFillLayer;
  };

  return {
    toolbar,
    targetSelect,
    scaleSelect,
    zoomInBtn,
    zoomOutBtn,
    fitBtn,
    syncToolbarControls,
    closeOsnapPopover,
    cleanup: () => {
      window.removeEventListener('pointerdown', onDocPointerDownForOsnap, true);
    },
  };
}
