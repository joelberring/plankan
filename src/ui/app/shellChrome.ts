import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  createElement,
  Download,
  FolderOpen,
  HelpCircle,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Save,
  TriangleAlert,
} from 'lucide';
import { formatera } from '../../engine';
import { supportsDirectFileAutosave } from '../../io/files';
import { I18N_SV } from '../i18n-sv';
import type { Step4TabId } from '../steps/step4Blad';
import { setElementTooltip } from '../tooltip';
import { makeIcon, saveAutosavePref } from './helpers';
import type { AppHost } from './types';

export interface HeaderElements {
  readonly header: HTMLElement;
  readonly headerActions: HTMLElement;
  readonly panelToggleBtn: HTMLButtonElement;
  readonly headerHelpBtn: HTMLButtonElement;
  readonly syncPanelToggleButton: () => void;
}

export function createHeaderBar(host: AppHost): HeaderElements {
  const header = document.createElement('header');
  header.className = 'pv-header';

  const brandCapsule = document.createElement('div');
  brandCapsule.className = 'pv-capsule pv-brand-capsule';
  const brandSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  brandSvg.setAttribute('viewBox', '0 0 24 24');
  brandSvg.setAttribute('width', '18');
  brandSvg.setAttribute('height', '18');
  brandSvg.setAttribute('aria-hidden', 'true');
  brandSvg.setAttribute('class', 'pv-brand-icon');
  const r1 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r1.setAttribute('x', '3');
  r1.setAttribute('y', '4');
  r1.setAttribute('width', '10');
  r1.setAttribute('height', '15');
  r1.setAttribute('rx', '1.5');
  r1.setAttribute('fill', '#DCE6DF');
  r1.setAttribute('stroke', '#1F2933');
  r1.setAttribute('stroke-width', '1.5');
  const r2 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r2.setAttribute('x', '11');
  r2.setAttribute('y', '9');
  r2.setAttribute('width', '10');
  r2.setAttribute('height', '10');
  r2.setAttribute('rx', '1.5');
  r2.setAttribute('fill', '#FFFFFF');
  r2.setAttribute('stroke', '#1F2933');
  r2.setAttribute('stroke-width', '1.5');
  const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p1.setAttribute('d', 'M6 9h4M6 13h3');
  p1.setAttribute('stroke', '#2E6B55');
  p1.setAttribute('stroke-width', '1.5');
  p1.setAttribute('stroke-linecap', 'round');
  brandSvg.append(r1, r2, p1);

  const brandTitle = document.createElement('h1');
  brandTitle.className = 'pv-brand-title';
  brandTitle.textContent = I18N_SV.appName;

  const brandSep = document.createElement('span');
  brandSep.className = 'pv-brand-sep';
  brandSep.setAttribute('aria-hidden', 'true');
  brandSep.textContent = '·';

  const activeProjectName = host.state.planDoc
    ? (host.state.planMetadata.plannamn?.trim() || 'Ny detaljplan')
    : 'Nytt projekt';
  let brandProject: HTMLElement;
  if (host.state.planDoc) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pv-brand-project';
    btn.setAttribute('data-testid', 'header-plan-meta-btn');
    btn.textContent = activeProjectName;
    btn.title = `${activeProjectName} — ${I18N_SV.step1.editMetadataTooltip}`;
    btn.style.border = '0';
    btn.style.background = 'transparent';
    btn.style.padding = '0 2px';
    btn.style.margin = '0';
    btn.style.cursor = 'pointer';
    btn.style.font = 'inherit';
    btn.style.textAlign = 'left';
    btn.style.textDecoration = 'underline';
    btn.style.textDecorationColor = 'rgba(31, 41, 51, 0.25)';
    btn.style.textUnderlineOffset = '3px';
    setElementTooltip(btn, {
      title: activeProjectName,
      desc: I18N_SV.step1.editMetadataTooltip,
      side: 'bottom',
    });
    btn.addEventListener('click', () => {
      host.state.isPlanMetaModalOpen = true;
      host.state.isHelpModalOpen = false;
      host.state.isOmModalOpen = false;
      host.render();
    });
    brandProject = btn;
  } else {
    const span = document.createElement('span');
    span.className = 'pv-brand-project';
    span.textContent = activeProjectName;
    span.title = activeProjectName;
    brandProject = span;
  }
  host.brandProjectEl = brandProject;

  brandCapsule.append(brandSvg, brandTitle, brandSep, brandProject);

  const nav = document.createElement('nav');
  nav.className = 'pv-steps pv-capsule';
  nav.setAttribute('aria-label', 'Arbetssteg');

  I18N_SV.steps.forEach((step, idx) => {
    if (idx > 0) {
      const chev = document.createElement('span');
      chev.className = 'pv-step-chevron';
      chev.setAttribute('aria-hidden', 'true');
      const chevIcon = createElement(ChevronRight);
      chevIcon.setAttribute('width', '13');
      chevIcon.setAttribute('height', '13');
      chev.appendChild(chevIcon);
      nav.appendChild(chev);
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      step.id === host.state.activeStep ? 'pv-step-btn is-active' : 'pv-step-btn';
    if (step.id === host.state.activeStep) {
      btn.setAttribute('aria-current', 'step');
    }
    btn.setAttribute('data-step', String(step.id));

    const numSpan = document.createElement('span');
    numSpan.className = 'pv-sr-inline';
    numSpan.textContent = `${step.num} `;

    const labelSpan = document.createElement('span');
    labelSpan.textContent = step.label;

    btn.append(numSpan, labelSpan);
    btn.addEventListener('click', () => {
      host.navigateToStep(step.id);
    });
    nav.appendChild(btn);
  });

  const headerActions = document.createElement('div');
  headerActions.className = 'pv-capsule pv-header-actions';

  const panelToggleBtn = document.createElement('button');
  panelToggleBtn.type = 'button';
  panelToggleBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost pv-panel-toggle-btn';
  panelToggleBtn.setAttribute('data-testid', 'panel-toggle-btn');
  const syncPanelToggleButton = (): void => {
    panelToggleBtn.setAttribute('aria-expanded', String(!host.state.isPanelCollapsed));
    panelToggleBtn.setAttribute(
      'aria-label',
      host.state.isPanelCollapsed ? 'Visa sidopanel' : 'Dölj sidopanel',
    );
    setElementTooltip(panelToggleBtn, {
      title: host.state.isPanelCollapsed ? 'Visa sidopanel' : 'Dölj sidopanel',
      side: 'bottom',
    });
    panelToggleBtn.replaceChildren(
      makeIcon(host.state.isPanelCollapsed ? PanelRightOpen : PanelRightClose),
      document.createTextNode(host.state.isPanelCollapsed ? 'Visa panel' : 'Dölj panel'),
    );
  };
  syncPanelToggleButton();

  const headerHelpBtn = document.createElement('button');
  headerHelpBtn.type = 'button';
  headerHelpBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost pv-help-trigger-btn';
  headerHelpBtn.setAttribute('data-testid', 'help-btn');
  headerHelpBtn.setAttribute('aria-label', I18N_SV.status.helpButtonAria);
  headerHelpBtn.append(makeIcon(HelpCircle));
  setElementTooltip(headerHelpBtn, {
    title: 'Hjälp & snabbtangenter',
    side: 'bottom',
  });
  headerHelpBtn.addEventListener('click', () => {
    host.state.isHelpModalOpen = true;
    host.state.isOmModalOpen = false;
    host.render();
  });

  header.append(brandCapsule, nav, headerActions);
  return {
    header,
    headerActions,
    panelToggleBtn,
    headerHelpBtn,
    syncPanelToggleButton,
  };
}

export function populateHeaderActions(
  host: AppHost,
  elements: HeaderElements,
  workspace: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
): void {
  const { headerActions, panelToggleBtn, headerHelpBtn } = elements;
  headerActions.replaceChildren();
  if (host.state.activeStep === 1) {
    const openPlanTrigger = document.createElement('button');
    openPlanTrigger.type = 'button';
    openPlanTrigger.className = 'pv-btn pv-btn-sm pv-btn-ghost';
    openPlanTrigger.append(makeIcon(FolderOpen), document.createTextNode('Öppna plan'));
    openPlanTrigger.addEventListener('click', () => {
      workspace.querySelector<HTMLButtonElement>('[data-testid="open-gpkg-btn"]')?.click();
    });

    const openGkTrigger = document.createElement('button');
    openGkTrigger.type = 'button';
    openGkTrigger.className = 'pv-btn pv-btn-sm pv-btn-ghost';
    openGkTrigger.append(makeIcon(Download), document.createTextNode('Grundkarta'));
    openGkTrigger.addEventListener('click', () => {
      workspace.querySelector<HTMLButtonElement>('[data-testid="open-grundkarta-btn"]')?.click();
    });
    headerActions.append(openPlanTrigger, openGkTrigger);
  } else if (host.state.activeStep === 2 || host.state.activeStep === 3) {
    const quickSaveBtn = document.createElement('button');
    quickSaveBtn.type = 'button';
    quickSaveBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost';
    quickSaveBtn.disabled = !host.state.planDoc;
    quickSaveBtn.append(makeIcon(Save), document.createTextNode('Spara .gpkg'));
    quickSaveBtn.addEventListener('click', () => {
      void host.saveCurrentPlan();
    });
    headerActions.append(quickSaveBtn);
  } else if (host.state.activeStep === 4) {
    const recheckBtn = document.createElement('button');
    recheckBtn.type = 'button';
    recheckBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost';
    recheckBtn.append(makeIcon(RefreshCw), document.createTextNode('Granska igen'));
    recheckBtn.addEventListener('click', () => {
      host.render();
    });

    const goBladBtn = document.createElement('button');
    goBladBtn.type = 'button';
    goBladBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    goBladBtn.append(document.createTextNode('Gå till Blad'), makeIcon(ArrowRight));
    goBladBtn.addEventListener('click', () => {
      host.navigateToStep(5);
    });
    headerActions.append(recheckBtn, goBladBtn);
  } else if (host.state.activeStep === 5) {
    const exportTrigger = document.createElement('button');
    exportTrigger.type = 'button';
    exportTrigger.className = 'pv-btn pv-btn-sm pv-btn-ghost';
    exportTrigger.disabled = !host.state.planDoc;
    exportTrigger.append(makeIcon(Download), document.createTextNode('Exportera PDF'));
    exportTrigger.addEventListener('click', () => {
      const selectorByTab: Record<Step4TabId, string> = {
        plankarta: '[data-testid="export-sheet-pdf-btn"]',
        illustrationsplan: '[data-testid="export-illustration-pdf-btn"]',
        volymstudie: '[data-testid="export-volume-pdf-btn"]',
        solstudie: '[data-testid="export-solstudie-pdf-btn"]',
        sektioner: '[data-testid="export-sektion-pdf-btn"]',
        fysisk_modell: '[data-testid="pm-export-assembly-pdf-btn"]',
      };
      const btn =
        workspace.querySelector<HTMLButtonElement>(selectorByTab[host.state.step4Tab]) ??
        workspace.querySelector<HTMLButtonElement>('[data-testid="export-sheet-pdf-btn"]');
      btn?.click();
    });
    headerActions.append(exportTrigger);
  } else if (host.state.activeStep === 6) {
    const badgeEl = stageEl.querySelector<HTMLElement>('[data-testid="step5-readiness-badge"]');
    const isOk = badgeEl ? badgeEl.classList.contains('pv-pill-ok') : false;
    const readinessPill = document.createElement('span');
    readinessPill.className = isOk
      ? 'pv-header-readiness-pill is-ok'
      : 'pv-header-readiness-pill is-warn';
    readinessPill.setAttribute('data-testid', 'header-readiness-pill');
    readinessPill.append(
      makeIcon(isOk ? CheckCircle2 : TriangleAlert),
      document.createTextNode(
        badgeEl
          ? isOk
            ? 'NGP_READY · 0 fel'
            : (badgeEl.textContent?.trim() || 'Kräver åtgärd')
          : 'Inget projekt',
      ),
    );
    headerActions.append(readinessPill);
  }

  if (panelEl.childElementCount > 0) {
    headerActions.append(panelToggleBtn);
  }
  headerActions.append(headerHelpBtn);
}

export function createStatusBar(host: AppHost, isStartView: boolean): HTMLElement {
  const statusBar = document.createElement('footer');
  statusBar.className = 'pv-statusbar';

  const statusLeft = document.createElement('div');
  statusLeft.className = 'pv-capsule pv-status-left';
  statusLeft.style.minWidth = '0';
  statusLeft.style.overflow = 'hidden';

  const coordN = document.createElement('span');
  coordN.className = 'pv-status-item';
  coordN.setAttribute('data-testid', 'status-coord-n');
  coordN.textContent = host.state.cursorCoord
    ? `${I18N_SV.status.northPrefix}${formatera(host.state.cursorCoord.n, 1)}`
    : `${I18N_SV.status.northPrefix}—`;
  host.coordNEl = coordN;

  const coordE = document.createElement('span');
  coordE.className = 'pv-status-item';
  coordE.setAttribute('data-testid', 'status-coord-e');
  coordE.textContent = host.state.cursorCoord
    ? `${I18N_SV.status.eastPrefix}${formatera(host.state.cursorCoord.e, 1)}`
    : `${I18N_SV.status.eastPrefix}—`;
  host.coordEEl = coordE;

  const scaleEl = document.createElement('span');
  scaleEl.className = 'pv-status-item';
  scaleEl.setAttribute('data-testid', 'status-scale');
  scaleEl.textContent = `${I18N_SV.status.scalePrefix}${Math.round(host.state.scaleDenominator)}`;
  host.scaleEl = scaleEl;

  const crsEl = document.createElement('span');
  crsEl.className = 'pv-status-item';
  crsEl.setAttribute('data-testid', 'status-crs');
  crsEl.textContent = host.state.crs;

  statusLeft.append(coordN, coordE, scaleEl, crsEl);

  const statusRight = document.createElement('div');
  statusRight.className = 'pv-capsule pv-status-right';
  statusRight.style.minWidth = '0';

  const autosaveWrap = document.createElement('div');
  autosaveWrap.className = 'pv-autosave-wrap';

  const autosaveBtn = document.createElement('button');
  autosaveBtn.type = 'button';
  autosaveBtn.className = 'pv-btn pv-btn-sm pv-autosave-btn';
  autosaveBtn.setAttribute('data-testid', 'autosave-btn');
  autosaveBtn.setAttribute('aria-haspopup', 'true');
  autosaveBtn.setAttribute('aria-expanded', String(host.state.isAutosavePopoverOpen));
  host.autosaveBtnEl = autosaveBtn;
  host.syncAutosaveButtonLabel();

  const autosavePopover = document.createElement('div');
  autosavePopover.className = 'pv-autosave-popover';
  autosavePopover.setAttribute('role', 'region');
  autosavePopover.setAttribute('aria-label', 'Inställningar för autosparning');
  autosavePopover.setAttribute('data-testid', 'autosave-popover');
  autosavePopover.hidden = !host.state.isAutosavePopoverOpen;
  host.autosavePopoverEl = autosavePopover;

  const popTitle = document.createElement('div');
  popTitle.className = 'pv-autosave-pop-title';
  popTitle.textContent = 'Autosparning & säkerhetskopia';

  const toggleRow = document.createElement('label');
  toggleRow.className = 'pv-autosave-toggle';
  const toggleCb = document.createElement('input');
  toggleCb.type = 'checkbox';
  toggleCb.checked = host.state.autosaveEnabled;
  toggleCb.setAttribute('data-testid', 'autosave-toggle-checkbox');
  const toggleText = document.createElement('span');
  toggleText.textContent = 'Aktivera automatisk sparning i webbläsaren';
  toggleRow.append(toggleCb, toggleText);

  const statusInfo = document.createElement('div');
  statusInfo.className = 'pv-autosave-pop-info';
  const updatePopInfo = (): void => {
    if (!host.state.autosaveEnabled) {
      statusInfo.textContent =
        'Autosparning är avstängd. Spara manuellt med «Spara .gpkg» eller Ctrl/⌘+S.';
    } else if (host.autosaveFileHandle) {
      statusInfo.textContent =
        `Aktiv: ändringar sparas automatiskt i webbläsaren och till länkad fil (${host.autosaveFileHandle.name || host.state.planFileName || 'detaljplan.gpkg'}).`;
    } else {
      statusInfo.textContent =
        'Aktiv: utkast sparas automatiskt vid varje ändring i webbläsarens lokala lagring (IndexedDB).';
    }
  };
  updatePopInfo();

  toggleCb.addEventListener('change', () => {
    host.state.autosaveEnabled = toggleCb.checked;
    saveAutosavePref(host.state.autosaveEnabled);
    host.syncAutosaveButtonLabel();
    updatePopInfo();
    if (host.state.autosaveEnabled && host.state.planDoc) {
      host.scheduleDraftSave();
    }
  });

  const popActions = document.createElement('div');
  popActions.className = 'pv-autosave-pop-actions';

  const saveNowBtn = document.createElement('button');
  saveNowBtn.type = 'button';
  saveNowBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  saveNowBtn.setAttribute('data-testid', 'autosave-save-file-btn');
  saveNowBtn.textContent = 'Spara .gpkg nu (Ctrl+S)';
  saveNowBtn.disabled = !host.state.planDoc;
  saveNowBtn.addEventListener('click', () => {
    host.state.isAutosavePopoverOpen = false;
    autosavePopover.hidden = true;
    autosaveBtn.setAttribute('aria-expanded', 'false');
    void host.saveCurrentPlan();
  });
  popActions.appendChild(saveNowBtn);

  if (supportsDirectFileAutosave()) {
    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'pv-btn pv-btn-sm';
    linkBtn.setAttribute('data-testid', 'autosave-link-file-btn');
    linkBtn.textContent = host.autosaveFileHandle
      ? 'Byt länkad .gpkg-fil…'
      : 'Länka .gpkg-fil för direktsparning…';
    linkBtn.disabled = !host.state.planDoc;
    linkBtn.addEventListener('click', () => {
      host.state.isAutosavePopoverOpen = false;
      autosavePopover.hidden = true;
      autosaveBtn.setAttribute('aria-expanded', 'false');
      void host.saveCurrentPlan({ pickNewFile: true });
    });
    popActions.appendChild(linkBtn);
  }

  autosavePopover.append(popTitle, toggleRow, statusInfo, popActions);
  autosaveBtn.addEventListener('click', () => {
    host.state.isAutosavePopoverOpen = !host.state.isAutosavePopoverOpen;
    autosavePopover.hidden = !host.state.isAutosavePopoverOpen;
    autosaveBtn.setAttribute('aria-expanded', String(host.state.isAutosavePopoverOpen));
    updatePopInfo();
  });
  autosaveWrap.append(autosaveBtn, autosavePopover);

  const saveStateWrap = document.createElement('span');
  saveStateWrap.className = 'pv-status-save-state';
  saveStateWrap.setAttribute('data-testid', 'status-save-state');
  saveStateWrap.style.display = 'inline-flex';
  saveStateWrap.style.flexDirection = 'column';
  saveStateWrap.style.alignItems = 'flex-end';
  saveStateWrap.style.justifyContent = 'center';
  saveStateWrap.style.gap = '1px';
  saveStateWrap.style.minWidth = '0';
  saveStateWrap.style.overflow = 'hidden';

  const savedEl = document.createElement('span');
  savedEl.className = 'pv-status-item';
  savedEl.setAttribute('data-testid', 'status-saved');
  savedEl.style.fontSize = '10.5px';
  savedEl.style.lineHeight = '1.15';
  savedEl.textContent = host.formatDraftStatusText();
  host.savedEl = savedEl;

  const fileStateEl = document.createElement('span');
  fileStateEl.className = 'pv-status-item';
  fileStateEl.setAttribute('data-testid', 'status-file-state');
  fileStateEl.style.fontSize = '10px';
  fileStateEl.style.lineHeight = '1.15';
  fileStateEl.style.color = 'var(--text-secondary)';
  fileStateEl.textContent = host.formatFileStatusText();
  host.fileStateEl = fileStateEl;

  saveStateWrap.append(savedEl, fileStateEl);

  if (!isStartView) {
    const omBtn = document.createElement('button');
    omBtn.type = 'button';
    omBtn.className = 'pv-btn pv-btn-sm';
    omBtn.setAttribute('data-testid', 'om-planverktyget-btn');
    omBtn.textContent = I18N_SV.status.aboutButton;
    omBtn.addEventListener('click', () => {
      host.state.isOmModalOpen = true;
      host.state.isHelpModalOpen = false;
      host.render();
    });
    statusRight.append(autosaveWrap, saveStateWrap, omBtn);
  } else {
    statusRight.append(autosaveWrap, saveStateWrap);
  }
  statusBar.append(statusLeft, statusRight);
  return statusBar;
}
