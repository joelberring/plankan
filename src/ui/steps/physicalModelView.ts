import { Archive } from 'lucide';
import {
  createDefaultPhysicalModelConfig,
  formatera,
  type ModelWorkspaceSpec,
  type PhysicalModelConfig,
  type RidgeMode,
  type SurroundingBuildingOverride,
} from '../../engine';
import type { SolstudieOverridesRecord } from '../../io/draftStore';
import { I18N_SV } from '../i18n-sv';
import { drawPavingCanvas, drawSlicesCanvas } from './pm/canvas2dViews';
import {
  computeAllModelData,
  fitSheetCanvasToViewport,
  loadPersistedWorkspace,
  makePmIcon,
  normalizeWorkspaceSpec,
  savePersistedWorkspace,
} from './pm/modelData';
import { renderBuildingsSection } from './pm/panelBuildings';
import { renderExportSection, renderPavingLayersSection } from './pm/panelExports';
import { updatePanelDimensionReadouts } from './pm/panelReadouts';
import { renderScaleAndSockelSections } from './pm/panelScaleSockel';
import { mountPhysical3dScene } from './pm/sceneWebgl3d';
import type {
  PhysicalModelSubViewId,
  PhysicalModelViewContext,
  PhysicalModelViewHandle,
  PmPanelActions,
  PmReadoutEls,
  SheetFitResult,
  WebGl3dController,
} from './pm/types';

export {
  fitSheetCanvasToViewport,
  type PhysicalModelSubViewId,
  type PhysicalModelViewContext,
  type PhysicalModelViewHandle,
  type SheetFitResult,
};

export function renderPhysicalModelView(ctx: PhysicalModelViewContext): PhysicalModelViewHandle {
  const sv = I18N_SV.step4.physicalModel;
  const workspacePlanKey = ctx.metadata?.plan_uuid || ctx.baseName || 'default';
  let workspace: ModelWorkspaceSpec = loadPersistedWorkspace(workspacePlanKey);
  let cfg: PhysicalModelConfig = createDefaultPhysicalModelConfig(ctx.config);
  let solOverrides: SolstudieOverridesRecord = {
    defaultExistingHeightM: ctx.solOverrides.defaultExistingHeightM,
    buildingHeightById: { ...ctx.solOverrides.buildingHeightById },
    demolishedBuildingIds: [...ctx.solOverrides.demolishedBuildingIds],
  };

  let subView: PhysicalModelSubViewId = '3d';
  let camPreset: 'sw' | 'ne' | 'top' = 'sw';
  let selectedSliceLevel: number | 'all' = 'all';
  let selectedBuildingId: string | null = null;
  let showOutsideBuildings = false;
  const selectedBulkBuildingIds = new Set<string>();
  let bulkHeightDraft = '10';
  let disposed = false;

  let data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
  let scene3dCtl: WebGl3dController | null = null;
  let slicesCanvasEl: HTMLCanvasElement | null = null;
  let pavingCanvasEl: HTMLCanvasElement | null = null;
  let rafId: number | null = null;
  let resizeListener: (() => void) | null = null;
  let subViewResizeObserver: ResizeObserver | null = null;

  const disconnectSubViewObserver = (): void => {
    if (subViewResizeObserver) {
      subViewResizeObserver.disconnect();
      subViewResizeObserver = null;
    }
  };

  const observeSubViewContainer = (el: HTMLElement, onResize: () => void): void => {
    disconnectSubViewObserver();
    if (typeof ResizeObserver === 'undefined') return;
    let prevW = el.clientWidth;
    let prevH = el.clientHeight;
    subViewResizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w === prevW && h === prevH) return;
      prevW = w;
      prevH = h;
      onResize();
    });
    subViewResizeObserver.observe(el);
  };

  ctx.railEl.replaceChildren();

  const card = document.createElement('section');
  card.className = 'pv-card pv-map-card';

  // Toolbar
  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar pv-ill-toolbar pv-pm-toolbar';

  const leftGrp = document.createElement('div');
  leftGrp.className = 'pv-map-toolbar-group';
  const heading = document.createElement('strong');
  heading.textContent = sv.heading;

  const subTabs = document.createElement('div');
  subTabs.className = 'pv-mode-tabs';
  subTabs.setAttribute('role', 'tablist');

  const btn3d = document.createElement('button');
  btn3d.type = 'button';
  btn3d.role = 'tab';
  btn3d.setAttribute('data-testid', 'pm-subview-3d');
  btn3d.textContent = sv.subview3d;

  const btnSlices = document.createElement('button');
  btnSlices.type = 'button';
  btnSlices.role = 'tab';
  btnSlices.setAttribute('data-testid', 'pm-subview-slices');
  btnSlices.textContent = sv.subviewSlices;

  const btnPaving = document.createElement('button');
  btnPaving.type = 'button';
  btnPaving.role = 'tab';
  btnPaving.setAttribute('data-testid', 'pm-subview-paving');
  btnPaving.textContent = sv.subviewPaving;

  subTabs.append(btn3d, btnSlices, btnPaving);

  // Contextual controls inside toolbar
  const ctx3dGrp = document.createElement('div');
  ctx3dGrp.className = 'pv-map-toolbar-group';

  const terrainModeGroup = document.createElement('div');
  terrainModeGroup.className = 'pv-btn-group';
  const btnStepped = document.createElement('button');
  btnStepped.type = 'button';
  btnStepped.setAttribute('data-testid', 'pm-terrain-stepped');
  btnStepped.textContent = sv.terrainStepped;
  const btnSmooth = document.createElement('button');
  btnSmooth.type = 'button';
  btnSmooth.setAttribute('data-testid', 'pm-terrain-smooth');
  btnSmooth.textContent = sv.terrainSmooth;
  terrainModeGroup.append(btnStepped, btnSmooth);

  const camGroup = document.createElement('div');
  camGroup.className = 'pv-btn-group';
  const camButtons = new Map<'sw' | 'ne' | 'top', HTMLButtonElement>();
  for (const [pId, lbl] of [
    ['sw', 'SV'],
    ['ne', 'NO'],
    ['top', 'Ovan'],
  ] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-testid', `pm-cam-${pId}`);
    b.textContent = lbl;
    b.addEventListener('click', () => {
      camPreset = pId;
      syncToolbarState();
      scene3dCtl?.setCameraPreset(pId);
    });
    camButtons.set(pId, b);
    camGroup.appendChild(b);
  }
  ctx3dGrp.append(terrainModeGroup, camGroup);

  const ctxSlicesGrp = document.createElement('div');
  ctxSlicesGrp.className = 'pv-map-toolbar-group';
  const sliceLevelSel = document.createElement('select');
  sliceLevelSel.className = 'pv-select';
  sliceLevelSel.setAttribute('data-testid', 'pm-slice-level-select');
  const sliceThickBadge = document.createElement('span');
  sliceThickBadge.className = 'pv-pm-badge';
  sliceThickBadge.setAttribute('data-testid', 'pm-slice-thickness-badge');
  ctxSlicesGrp.append(sliceLevelSel, sliceThickBadge);

  const ctxPavingGrp = document.createElement('div');
  ctxPavingGrp.className = 'pv-map-toolbar-group';
  const pavingMetaBadge = document.createElement('span');
  pavingMetaBadge.className = 'pv-pm-badge';
  pavingMetaBadge.setAttribute('data-testid', 'pm-paving-meta');
  ctxPavingGrp.appendChild(pavingMetaBadge);

  leftGrp.append(heading, subTabs, ctx3dGrp, ctxSlicesGrp, ctxPavingGrp);

  const rightGrp = document.createElement('div');
  rightGrp.className = 'pv-map-toolbar-group';
  const frameSummaryBadge = document.createElement('span');
  frameSummaryBadge.className = 'pv-sheet-meta';
  frameSummaryBadge.setAttribute('data-testid', 'pm-frame-summary');
  const toolbarZipBtn = document.createElement('button');
  toolbarZipBtn.type = 'button';
  toolbarZipBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  toolbarZipBtn.setAttribute('data-testid', 'pm-toolbar-zip-btn');
  toolbarZipBtn.title = sv.exportZipBtn;
  toolbarZipBtn.append(makePmIcon(Archive), document.createTextNode('Modellpaket (.zip)'));
  rightGrp.append(frameSummaryBadge, toolbarZipBtn);
  toolbar.append(leftGrp, rightGrp);

  const stageBody = document.createElement('div');
  stageBody.className = 'pv-pm-stage-body';

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.setAttribute('data-testid', 'physical-model-footer-attrib');
  attrib.textContent = sv.footerText;

  if (ctx.emptyGuidanceBanner) {
    card.append(toolbar, ctx.emptyGuidanceBanner, stageBody, attrib);
  } else {
    card.append(toolbar, stageBody, attrib);
  }
  ctx.stageEl.replaceChildren(...ctx.stageNodesPrefix, card);

  const syncSliceSelectOptions = (): void => {
    sliceLevelSel.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = `Alla nivåer (${data.slices.length})`;
    allOpt.selected = selectedSliceLevel === 'all';
    sliceLevelSel.appendChild(allOpt);
    for (const s of data.slices) {
      const opt = document.createElement('option');
      opt.value = String(s.sliceIndex);
      const zSign = s.zLevelM >= 0 ? '+' : '';
      opt.textContent = `Nivå ${zSign}${formatera(s.zLevelM, 1)} m`;
      opt.selected = selectedSliceLevel === s.sliceIndex;
      sliceLevelSel.appendChild(opt);
    }
    if (
      selectedSliceLevel !== 'all' &&
      (selectedSliceLevel < 0 || selectedSliceLevel >= data.slices.length)
    ) {
      selectedSliceLevel = 'all';
      allOpt.selected = true;
    }
  };

  const syncToolbarState = (): void => {
    const syncTab = (btn: HTMLButtonElement, active: boolean): void => {
      btn.className = active ? 'pv-mode-tab is-active' : 'pv-mode-tab';
      btn.setAttribute('aria-selected', String(active));
    };
    syncTab(btn3d, subView === '3d');
    syncTab(btnSlices, subView === 'slices');
    syncTab(btnPaving, subView === 'paving');

    ctx3dGrp.hidden = subView !== '3d';
    ctxSlicesGrp.hidden = subView !== 'slices';
    ctxPavingGrp.hidden = subView !== 'paving';

    btnStepped.className =
      cfg.terrainMode === 'stepped' ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    btnSmooth.className =
      cfg.terrainMode === 'smooth' ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    for (const [pId, b] of camButtons.entries()) {
      b.className = pId === camPreset ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    }

    const sliceSheetsCnt = data.slices.length > 0 ? data.slicePagination.sheets.length : 0;
    sliceThickBadge.textContent = `Skivtjocklek: ${formatera(data.frame.sliceThicknessMm, 1)} mm · ${sliceSheetsCnt} ark`;
    pavingMetaBadge.textContent = `${data.cutout.cutPolygonsMm.length} skär · ${data.cutout.curbLinesMm.length} kantsten · ${data.cutout.detailLinesMm.length} detalj`;
    frameSummaryBadge.textContent = `1:${cfg.scaleDenominator} · ${Math.round(data.frame.widthMm)} × ${Math.round(data.frame.heightMm)} mm · ${formatera(data.frame.sliceThicknessMm, 1)} mm/skiva`;
  };

  const renderSubViewStage = (): void => {
    disconnectSubViewObserver();
    if (scene3dCtl) {
      scene3dCtl.dispose();
      scene3dCtl = null;
    }
    slicesCanvasEl = null;
    pavingCanvasEl = null;
    syncToolbarState();

    if (subView === '3d') {
      const vp3d = document.createElement('div');
      vp3d.className = 'pv-3d-viewport pv-pm-3d-viewport';
      vp3d.setAttribute('data-testid', 'pm-3d-viewport');
      stageBody.replaceChildren(vp3d);

      observeSubViewContainer(vp3d, () => {
        if (!disposed && subView === '3d') scene3dCtl?.resize();
      });

      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || subView !== '3d') return;
        scene3dCtl = mountPhysical3dScene(
          vp3d,
          ctx.project,
          data,
          camPreset,
          selectedBuildingId,
          (srcId) => {
            selectedBuildingId = srcId;
            scene3dCtl?.setSelectedBuilding(srcId);
            renderRightPanel();
          },
        );
      });
    } else if (subView === 'slices') {
      syncSliceSelectOptions();
      const wrap = document.createElement('div');
      wrap.className = 'pv-pm-canvas-wrap';
      const canvas = document.createElement('canvas');
      canvas.className = 'pv-pm-2d-canvas';
      canvas.setAttribute('data-testid', 'pm-slices-canvas');
      wrap.appendChild(canvas);
      stageBody.replaceChildren(wrap);
      slicesCanvasEl = canvas;

      observeSubViewContainer(wrap, () => {
        if (!disposed && subView === 'slices' && slicesCanvasEl) {
          drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
        }
      });

      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || subView !== 'slices') return;
        drawSlicesCanvas(canvas, data, selectedSliceLevel, cfg);
      });
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'pv-pm-canvas-wrap';
      const canvas = document.createElement('canvas');
      canvas.className = 'pv-pm-2d-canvas';
      canvas.setAttribute('data-testid', 'pm-paving-canvas');
      wrap.appendChild(canvas);
      stageBody.replaceChildren(wrap);
      pavingCanvasEl = canvas;

      observeSubViewContainer(wrap, () => {
        if (!disposed && subView === 'paving' && pavingCanvasEl) {
          drawPavingCanvas(pavingCanvasEl, data, cfg);
        }
      });

      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || subView !== 'paving') return;
        drawPavingCanvas(canvas, data, cfg);
      });
    }
  };

  const redrawActiveSubViewInPlace = (): void => {
    syncToolbarState();
    if (subView === '3d') {
      renderSubViewStage();
    } else if (subView === 'slices' && slicesCanvasEl) {
      syncSliceSelectOptions();
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    } else if (subView === 'paving' && pavingCanvasEl) {
      drawPavingCanvas(pavingCanvasEl, data, cfg);
    }
  };

  const readoutEls: PmReadoutEls = {
    dimsReadoutEl: null,
    terrainSpanEl: null,
    terrainWarnSlotEl: null,
    sliceLimitWarnSlotEl: null,
    sheetCountEl: null,
    oversizedWarnSlotEl: null,
    preExportSummaryEl: null,
  };

  const refreshReadouts = (): void => {
    updatePanelDimensionReadouts(readoutEls, data, cfg, (nextCfg) => updateConfig(nextCfg));
  };

  const updateConfig = (
    next: PhysicalModelConfig,
    opts: { readonly resyncPanel?: boolean } = {},
  ): void => {
    cfg = createDefaultPhysicalModelConfig(next);
    ctx.onConfigChanged(cfg);
    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    if (opts.resyncPanel !== false) {
      renderRightPanel();
    } else {
      refreshReadouts();
    }
  };

  const updateWorkspace = (
    nextWs: ModelWorkspaceSpec,
    opts: { readonly resyncPanel?: boolean } = {},
  ): void => {
    workspace = normalizeWorkspaceSpec(nextWs);
    savePersistedWorkspace(workspacePlanKey, workspace);
    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    if (opts.resyncPanel !== false) {
      renderRightPanel();
    } else {
      refreshReadouts();
    }
  };

  const updateBuildingOverride = (
    sourceId: string,
    patch: Partial<SurroundingBuildingOverride> & { readonly ridgeMode?: RidgeMode },
    opts: {
      readonly syncDemolished?: boolean;
      readonly syncHeight?: boolean;
      readonly resyncPanel?: boolean;
    } = {},
  ): void => {
    const prevOv = cfg.buildingOverrides[sourceId] ?? {};
    const nextOv: SurroundingBuildingOverride = { ...prevOv, ...patch };
    if (opts.syncDemolished) {
      delete (nextOv as { demolished?: boolean }).demolished;
    }
    const nextMap = { ...cfg.buildingOverrides, [sourceId]: nextOv };
    cfg = createDefaultPhysicalModelConfig({ ...cfg, buildingOverrides: nextMap });
    ctx.onConfigChanged(cfg);

    if (opts.syncDemolished || opts.syncHeight) {
      const nextHeights = { ...solOverrides.buildingHeightById };
      if (opts.syncHeight && patch.heightM !== undefined) {
        nextHeights[sourceId] = patch.heightM;
      }
      let nextDem = [...solOverrides.demolishedBuildingIds];
      if (opts.syncDemolished) {
        const wantDem = Boolean(patch.demolished);
        nextDem = wantDem
          ? Array.from(new Set([...nextDem, sourceId]))
          : nextDem.filter((id) => id !== sourceId);
      }
      solOverrides = {
        ...solOverrides,
        buildingHeightById: nextHeights,
        demolishedBuildingIds: nextDem,
      };
      ctx.onSolOverridesChanged(solOverrides);
    }

    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    if (opts.resyncPanel !== false) {
      renderRightPanel();
    }
  };

  const applyBulkBuildingHeight = (targetIds: readonly string[], heightM: number): void => {
    const validIds = targetIds.filter((id) => data.summaries.some((s) => s.id === id));
    if (validIds.length === 0 || !Number.isFinite(heightM)) return;
    const clampedH = Math.max(1, Math.min(150, heightM));
    const nextMap: Record<string, SurroundingBuildingOverride> = { ...cfg.buildingOverrides };
    const nextHeights: Record<string, number> = { ...solOverrides.buildingHeightById };
    for (const id of validIds) {
      nextMap[id] = { ...(nextMap[id] ?? {}), heightM: clampedH };
      nextHeights[id] = clampedH;
    }
    cfg = createDefaultPhysicalModelConfig({ ...cfg, buildingOverrides: nextMap });
    ctx.onConfigChanged(cfg);
    solOverrides = {
      ...solOverrides,
      buildingHeightById: nextHeights,
    };
    ctx.onSolOverridesChanged(solOverrides);
    data = computeAllModelData(ctx.project, ctx.gkItems, cfg, solOverrides, workspace);
    redrawActiveSubViewInPlace();
    renderRightPanel();
  };

  const panelActions: PmPanelActions = {
    isDisposed: () => disposed,
    getSubView: () => subView,
    getCfg: () => cfg,
    getWorkspace: () => workspace,
    getData: () => data,
    getSelectedBuildingId: () => selectedBuildingId,
    setSelectedBuildingId: (id) => {
      selectedBuildingId = id;
    },
    getShowOutsideBuildings: () => showOutsideBuildings,
    setShowOutsideBuildings: (show) => {
      showOutsideBuildings = show;
    },
    selectedBulkBuildingIds,
    getBulkHeightDraft: () => bulkHeightDraft,
    setBulkHeightDraft: (val) => {
      bulkHeightDraft = val;
    },
    updateConfig,
    updateWorkspace,
    updateBuildingOverride,
    applyBulkBuildingHeight,
    syncSceneSelectedBuilding: (id) => {
      scene3dCtl?.setSelectedBuilding(id);
    },
    renderRightPanel: () => renderRightPanel(),
  };

  function renderRightPanel(): void {
    const panelSec = document.createElement('section');
    panelSec.className = 'pv-card pv-panel-section pv-pm-panel';

    const { secScale, secSockel } = renderScaleAndSockelSections(panelActions, readoutEls);
    const secBldg = renderBuildingsSection(panelActions);
    const secPaving = renderPavingLayersSection(panelActions);
    const secExport = renderExportSection(ctx, panelActions, readoutEls);

    refreshReadouts();

    panelSec.append(secScale, secSockel, secBldg, secPaving, secExport);
    ctx.panelEl.replaceChildren(panelSec);
  }

  // Event listeners for toolbar
  btn3d.addEventListener('click', () => {
    if (subView === '3d') return;
    subView = '3d';
    renderSubViewStage();
    renderRightPanel();
  });
  btnSlices.addEventListener('click', () => {
    if (subView === 'slices') return;
    subView = 'slices';
    renderSubViewStage();
    renderRightPanel();
  });
  btnPaving.addEventListener('click', () => {
    if (subView === 'paving') return;
    subView = 'paving';
    renderSubViewStage();
    renderRightPanel();
  });
  btnStepped.addEventListener('click', () => {
    if (cfg.terrainMode === 'stepped') return;
    updateConfig({ ...cfg, terrainMode: 'stepped' }, { resyncPanel: false });
  });
  btnSmooth.addEventListener('click', () => {
    if (cfg.terrainMode === 'smooth') return;
    updateConfig({ ...cfg, terrainMode: 'smooth' }, { resyncPanel: false });
  });
  sliceLevelSel.addEventListener('change', () => {
    selectedSliceLevel = sliceLevelSel.value === 'all' ? 'all' : Number(sliceLevelSel.value);
    if (slicesCanvasEl) {
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    }
  });

  toolbarZipBtn.addEventListener('click', () => {
    const panelZipBtn = ctx.panelEl.querySelector<HTMLButtonElement>('[data-testid="pm-export-zip-btn"]');
    panelZipBtn?.click();
  });

  renderRightPanel();
  ctx.bindCardClearance(card, () => {
    if (disposed) return;
    if (subView === '3d') scene3dCtl?.resize();
    else if (subView === 'slices' && slicesCanvasEl) {
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    } else if (subView === 'paving' && pavingCanvasEl) {
      drawPavingCanvas(pavingCanvasEl, data, cfg);
    }
  });
  renderSubViewStage();

  resizeListener = () => {
    if (disposed) return;
    if (subView === '3d') scene3dCtl?.resize();
    else if (subView === 'slices' && slicesCanvasEl) {
      drawSlicesCanvas(slicesCanvasEl, data, selectedSliceLevel, cfg);
    } else if (subView === 'paving' && pavingCanvasEl) {
      drawPavingCanvas(pavingCanvasEl, data, cfg);
    }
  };
  window.addEventListener('resize', resizeListener);

  return {
    dispose(): void {
      disposed = true;
      disconnectSubViewObserver();
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (resizeListener) {
        window.removeEventListener('resize', resizeListener);
        resizeListener = null;
      }
      if (scene3dCtl) {
        scene3dCtl.dispose();
        scene3dCtl = null;
      }
      slicesCanvasEl = null;
      pavingCanvasEl = null;
      readoutEls.dimsReadoutEl = null;
      readoutEls.terrainSpanEl = null;
      readoutEls.terrainWarnSlotEl = null;
      readoutEls.sliceLimitWarnSlotEl = null;
      readoutEls.sheetCountEl = null;
      readoutEls.oversizedWarnSlotEl = null;
      readoutEls.preExportSummaryEl = null;
    },
  };
}
