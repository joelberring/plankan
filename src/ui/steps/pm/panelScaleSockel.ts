import { RotateCcw } from 'lucide';
import {
  formatera,
  MODEL_WORKSPACE_PRESETS,
  type ModelWorkspacePresetId,
  type PhysicalModelConfig,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import { makePmIcon } from './modelData';
import { makeNumInput } from './panelReadouts';
import type { PmPanelActions, PmReadoutEls } from './types';

export function renderScaleAndSockelSections(
  actions: PmPanelActions,
  readoutEls: PmReadoutEls,
): {
  readonly secScale: HTMLElement;
  readonly secSockel: HTMLElement;
} {
  const sv = I18N_SV.step4.physicalModel;
  const cfg = actions.getCfg();
  const workspace = actions.getWorkspace();

  // 1. Scale & Model Frame
  const secScale = document.createElement('div');
  secScale.className = 'pv-pm-group';
  const hScale = document.createElement('h3');
  hScale.className = 'pv-card-title';
  hScale.textContent = sv.scaleSectionHeading;
  secScale.appendChild(hScale);

  const scaleField = document.createElement('div');
  scaleField.className = 'pv-field';
  const scaleLbl = document.createElement('label');
  scaleLbl.htmlFor = 'pv-pm-scale-select';
  scaleLbl.textContent = sv.scaleLabel;
  const scaleSel = document.createElement('select');
  scaleSel.id = 'pv-pm-scale-select';
  scaleSel.className = 'pv-select';
  scaleSel.setAttribute('data-testid', 'pm-scale-select');
  for (const denom of [200, 400, 500, 1000] as const) {
    const opt = document.createElement('option');
    opt.value = String(denom);
    const thick = (1000 * cfg.contourStepM) / denom;
    const stepTxt = cfg.contourStepM === 1 ? '1 m' : `${formatera(cfg.contourStepM, 1)} m`;
    opt.textContent = `1:${denom} (${formatera(thick, 1)} mm / ${stepTxt})`;
    opt.selected = cfg.scaleDenominator === denom;
    scaleSel.appendChild(opt);
  }
  scaleSel.addEventListener('change', () => {
    actions.updateConfig({ ...actions.getCfg(), scaleDenominator: Number(scaleSel.value) });
  });
  scaleField.append(scaleLbl, scaleSel);
  secScale.appendChild(scaleField);

  const frameGrid = document.createElement('div');
  frameGrid.className = 'pv-pm-grid-2';

  frameGrid.append(
    makeNumInput(sv.marginLabel, 'pm-margin-input', cfg.marginM, 5, 500, 5, actions.isDisposed, (v) =>
      actions.updateConfig({ ...actions.getCfg(), marginM: v }, { resyncPanel: false }),
    ),
    makeNumInput('Ekvidistans (m)', 'pm-contour-step-input', cfg.contourStepM, 0.2, 50, 0.5, actions.isDisposed, (v) =>
      actions.updateConfig({ ...actions.getCfg(), contourStepM: v }),
    ),
    makeNumInput(sv.rotationLabel, 'pm-rotation-input', cfg.rotationDeg, -180, 180, 1, actions.isDisposed, (v) =>
      actions.updateConfig({ ...actions.getCfg(), rotationDeg: v }, { resyncPanel: false }),
    ),
    makeNumInput(sv.offsetELabel, 'pm-offset-e-input', cfg.offsetEM, -500, 500, 5, actions.isDisposed, (v) =>
      actions.updateConfig({ ...actions.getCfg(), offsetEM: v }, { resyncPanel: false }),
    ),
    makeNumInput(sv.offsetNLabel, 'pm-offset-n-input', cfg.offsetNM, -500, 500, 5, actions.isDisposed, (v) =>
      actions.updateConfig({ ...actions.getCfg(), offsetNM: v }, { resyncPanel: false }),
    ),
  );
  secScale.appendChild(frameGrid);

  const dimsEl = document.createElement('div');
  dimsEl.className = 'pv-pm-dims-readout';
  dimsEl.setAttribute('data-testid', 'pm-physical-dims');
  readoutEls.dimsReadoutEl = dimsEl;

  const spanEl = document.createElement('div');
  spanEl.className = 'pv-pm-dims-readout';
  spanEl.setAttribute('data-testid', 'pm-terrain-span');
  readoutEls.terrainSpanEl = spanEl;

  readoutEls.terrainWarnSlotEl = document.createElement('div');
  readoutEls.sliceLimitWarnSlotEl = document.createElement('div');

  // Workspace size selector (B3)
  const wsField = document.createElement('div');
  wsField.className = 'pv-field';
  const wsLbl = document.createElement('label');
  wsLbl.htmlFor = 'pv-pm-workspace-preset';
  wsLbl.textContent = 'Arbetsyta skärare / laser (mm)';
  const wsSel = document.createElement('select');
  wsSel.id = 'pv-pm-workspace-preset';
  wsSel.className = 'pv-select';
  wsSel.setAttribute('data-testid', 'pm-workspace-preset');
  const activePresetId: ModelWorkspacePresetId = workspace.presetId ?? '900x600';
  for (const preset of [
    MODEL_WORKSPACE_PRESETS['600x300'],
    MODEL_WORKSPACE_PRESETS['900x600'],
    MODEL_WORKSPACE_PRESETS['1200x900'],
    { id: 'custom' as const, label: 'Anpassad (mm)' },
  ]) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    opt.selected = activePresetId === preset.id;
    wsSel.appendChild(opt);
  }
  wsSel.addEventListener('change', () => {
    const val = wsSel.value as ModelWorkspacePresetId;
    const curWs = actions.getWorkspace();
    if (val === 'custom') {
      actions.updateWorkspace({
        presetId: 'custom',
        widthMm: curWs.widthMm || 900,
        heightMm: curWs.heightMm || 600,
      });
    } else {
      const p = MODEL_WORKSPACE_PRESETS[val];
      actions.updateWorkspace({ presetId: val, widthMm: p.widthMm, heightMm: p.heightMm });
    }
  });
  wsField.append(wsLbl, wsSel);

  const sheetEl = document.createElement('div');
  sheetEl.className = 'pv-pm-dims-readout';
  sheetEl.setAttribute('data-testid', 'pm-sheet-count');
  readoutEls.sheetCountEl = sheetEl;

  readoutEls.oversizedWarnSlotEl = document.createElement('div');

  secScale.append(
    dimsEl,
    spanEl,
    readoutEls.terrainWarnSlotEl,
    readoutEls.sliceLimitWarnSlotEl,
    wsField,
  );

  if (activePresetId === 'custom') {
    const customGrid = document.createElement('div');
    customGrid.className = 'pv-pm-grid-2';
    customGrid.append(
      makeNumInput('Bredd (mm)', 'pm-workspace-width-input', workspace.widthMm, 50, 5000, 10, actions.isDisposed, (v) => {
        const curWs = actions.getWorkspace();
        if (curWs.presetId !== 'custom') return;
        actions.updateWorkspace(
          { presetId: 'custom', widthMm: v, heightMm: curWs.heightMm },
          { resyncPanel: false },
        );
      }),
      makeNumInput('Höjd (mm)', 'pm-workspace-height-input', workspace.heightMm, 50, 5000, 10, actions.isDisposed, (v) => {
        const curWs = actions.getWorkspace();
        if (curWs.presetId !== 'custom') return;
        actions.updateWorkspace(
          { presetId: 'custom', widthMm: curWs.widthMm, heightMm: v },
          { resyncPanel: false },
        );
      }),
    );
    secScale.appendChild(customGrid);
  }

  secScale.append(sheetEl, readoutEls.oversizedWarnSlotEl);

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'pv-btn pv-btn-sm';
  resetBtn.setAttribute('data-testid', 'pm-reset-frame-btn');
  resetBtn.append(makePmIcon(RotateCcw), document.createTextNode(sv.resetFrameBtn));
  resetBtn.addEventListener('click', () => {
    actions.updateConfig({
      ...actions.getCfg(),
      marginM: 60,
      offsetEM: 0,
      offsetNM: 0,
      rotationDeg: 0,
    });
  });
  secScale.appendChild(resetBtn);

  // 2. Sockel & STL Mode
  const secSockel = document.createElement('div');
  secSockel.className = 'pv-pm-group';
  const hSockel = document.createElement('h4');
  hSockel.className = 'pv-panel-subheading';
  hSockel.textContent = sv.sockelSectionHeading;
  secSockel.appendChild(hSockel);

  const sockelGrid = document.createElement('div');
  sockelGrid.className = 'pv-pm-grid-2';
  sockelGrid.appendChild(
    makeNumInput(sv.sockelDepthLabel, 'pm-sockel-depth-input', cfg.sockelDepthM, 0.5, 25, 0.5, actions.isDisposed, (v) =>
      actions.updateConfig({ ...actions.getCfg(), sockelDepthM: v }, { resyncPanel: false }),
    ),
  );

  const stlModeWrap = document.createElement('label');
  stlModeWrap.className = 'pv-pm-mini-field pv-pm-field-full';
  const stlLbl = document.createElement('span');
  stlLbl.textContent = sv.stlModeLabel;
  const stlSel = document.createElement('select');
  stlSel.className = 'pv-select';
  stlSel.setAttribute('data-testid', 'pm-stl-mode-select');
  for (const [val, label, title] of [
    ['flat_grid', 'Plattlagt på Z=0 (med bas)', sv.stlModeFlatGrid],
    ['terrain_coords', sv.stlModeTerrainCoords, sv.stlModeTerrainCoords],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    opt.title = title;
    opt.selected = cfg.stlLayoutMode === val;
    stlSel.appendChild(opt);
  }
  stlSel.addEventListener('change', () => {
    actions.updateConfig(
      { ...actions.getCfg(), stlLayoutMode: stlSel.value as PhysicalModelConfig['stlLayoutMode'] },
      { resyncPanel: false },
    );
  });
  stlModeWrap.append(stlLbl, stlSel);
  sockelGrid.appendChild(stlModeWrap);
  secSockel.appendChild(sockelGrid);

  return { secScale, secSockel };
}
