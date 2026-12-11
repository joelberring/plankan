import {
  createElement,
  Eraser,
  Fence,
  FileCode2,
  FileDown,
  FolderOpen,
  Image as ImageIcon,
  MapPin,
  MousePointer,
  Redo2,
  Save,
  Sparkles,
  Spline,
  Sprout,
  Square,
  Trash2,
  TreeDeciduous,
  Trees,
  Type,
  Undo2,
} from 'lucide';
import {
  autoPopulateStudioGreenery,
  NON_BINDING_BANNER,
  parseStudioDocument,
  serializeStudioDocument,
  type IllustrationStudioDocument,
} from '../../../engine';
import { openBinaryFile, saveBinaryFile } from '../../../io/files';
import {
  computeIllustrationSheetMapViewport,
  exportIllustrationsplanPdfBytes,
  exportIllustrationsplanSvgString,
  renderIllustrationsplanPngDataUrl,
  renderIllustrationsplanSheetToCanvas,
} from '../../../sheet/illustrationSheet';
import { I18N_SV } from '../../i18n-sv';
import { setElementTooltip } from '../../tooltip';
import { fitSheetCanvasToViewport } from '../physicalModelView';
import {
  attachIllustrationCanvasController,
  type IllustrationCanvasController,
} from './illustrationsplanCanvas';
import {
  buildIllustrationStyleSelect,
  cloneStudioDoc,
  removeStudioItem,
} from './illustrationsplanHelpers';
import { renderStudioInspectorPanel } from './illustrationsplanInspector';
import {
  attachSheetPreviewZoom,
  buildPlanProjectForSheet,
  makeIcon,
  observeViewportResize,
} from './shared';
import type { BladTabContext, IllStudioTool } from './types';

export function renderIllustrationsplanTab(ctx: BladTabContext): void {
  const {
    railEl,
    stageEl,
    panelEl,
    state,
    callbacks,
    session,
    gkItems,
    baseName,
    stageNodes,
    guidanceBanner,
    signal,
    isDisposed,
    bindCardClearance,
    scheduleRaf,
    setResizeHandler,
  } = ctx;

  const sv = I18N_SV.step4.illStudio;

  const illCanvas = document.createElement('canvas');
  illCanvas.className = 'pv-sheet-canvas';
  illCanvas.setAttribute('data-testid', 'illustration-preview-canvas');

  const canvasWrap = document.createElement('div');
  canvasWrap.className = 'pv-ill-canvas-wrap';
  canvasWrap.appendChild(illCanvas);

  const viewport = document.createElement('div');
  viewport.className = 'pv-sheet-viewport pv-ill-viewport';
  viewport.appendChild(canvasWrap);
  const illZoomCtl = attachSheetPreviewZoom(viewport, illCanvas, signal);
  let lastIllPageW = 0;
  let lastIllPageH = 0;
  let lastIllRenderPxPerMm = 0;

  const styleSel = buildIllustrationStyleSelect(session.currentStudio.studioStyleId);

  const layoutFramelessBtn = document.createElement('button');
  layoutFramelessBtn.type = 'button';
  layoutFramelessBtn.setAttribute('data-testid', 'illustration-layout-frameless');
  layoutFramelessBtn.textContent = sv.layoutFrameless;

  const layoutClassicBtn = document.createElement('button');
  layoutClassicBtn.type = 'button';
  layoutClassicBtn.setAttribute('data-testid', 'illustration-layout-classic');
  layoutClassicBtn.textContent = sv.layoutClassic;

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'pv-btn pv-btn-sm';
  undoBtn.setAttribute('data-testid', 'ill-undo-btn');
  setElementTooltip(undoBtn, { title: `${sv.undoBtn} (⌘Z / Ctrl+Z)`, side: 'bottom' });
  undoBtn.append(makeIcon(Undo2), document.createTextNode(sv.undoBtn));

  const redoBtn = document.createElement('button');
  redoBtn.type = 'button';
  redoBtn.className = 'pv-btn pv-btn-sm';
  redoBtn.setAttribute('data-testid', 'ill-redo-btn');
  setElementTooltip(redoBtn, { title: `${sv.redoBtn} (⌘⇧Z / Ctrl+Y)`, side: 'bottom' });
  redoBtn.append(makeIcon(Redo2), document.createTextNode(sv.redoBtn));

  const statusHintEl = document.createElement('div');
  statusHintEl.className = 'pv-ill-status-hint';
  const statusHintText = document.createElement('span');
  const statusCountsEl = document.createElement('span');
  statusCountsEl.className = 'pv-sheet-meta';
  statusHintEl.append(statusHintText, statusCountsEl);

  const railButtons = new Map<IllStudioTool, HTMLButtonElement>();

  const canvasCtl: IllustrationCanvasController = attachIllustrationCanvasController({
    illCanvas,
    canvasWrap,
    signal,
    state,
    callbacks,
    session,
    isDisposed,
    redrawIllustration: (resyncPanel = true) => redrawIllustration(resyncPanel),
    commitStudio: (next, recordUndo = true, resyncPanel = true) =>
      commitStudio(next, recordUndo, resyncPanel),
    performUndo: () => performUndo(),
    performRedo: () => performRedo(),
    deleteSelectedItem: () => deleteSelectedItem(),
    setIllTool: (tool) => setIllTool(tool),
  });

  const syncToolbarUi = (): void => {
    styleSel.value = session.currentStudio.studioStyleId;
    layoutFramelessBtn.className =
      session.currentStudio.layoutMode === 'frameless'
        ? 'pv-ill-layout-btn is-active'
        : 'pv-ill-layout-btn';
    layoutClassicBtn.className =
      session.currentStudio.layoutMode === 'classic'
        ? 'pv-ill-layout-btn is-active'
        : 'pv-ill-layout-btn';
    undoBtn.disabled = session.illUndoStack.length === 0;
    redoBtn.disabled = session.illRedoStack.length === 0;

    illCanvas.classList.remove(
      'is-tool-select',
      'is-tool-draw',
      'is-tool-move',
      'is-tool-text',
      'is-tool-delete',
    );
    if (canvasCtl.isDragging()) illCanvas.classList.add('is-tool-move');
    else if (session.activeIllTool === 'select') illCanvas.classList.add('is-tool-select');
    else if (session.activeIllTool === 'text') illCanvas.classList.add('is-tool-text');
    else if (session.activeIllTool === 'delete') illCanvas.classList.add('is-tool-delete');
    else illCanvas.classList.add('is-tool-draw');

    const hintMap: Record<IllStudioTool, string> = {
      select: sv.hintSelect,
      tree: sv.hintTree,
      alley: canvasCtl.getDraftPointsCount() === 0 ? sv.hintAlleyFirst : sv.hintAlleySecond,
      shrub: sv.hintShrub,
      hedge: sv.hintHedge,
      area: sv.hintArea,
      line: sv.hintLine,
      text: sv.hintText,
      detail: sv.hintDetail,
      delete: sv.hintDelete,
    };
    statusHintText.textContent = hintMap[session.activeIllTool];
    statusCountsEl.textContent = `Träd: ${session.currentStudio.trees.length} · Ytor: ${session.currentStudio.areas.length} · Linjer: ${session.currentStudio.lines.length} · Text: ${session.currentStudio.texts.length}`;
  };

  const syncPanel = (): void => {
    renderStudioInspectorPanel(
      panelEl,
      session.currentStudio,
      session.activeIllTool,
      session.selectedIllItem,
      session.studioToolDefaults,
      {
        getDoc: () => session.currentStudio,
        onLiveChange: (next) => {
          session.currentStudio = next;
          session.currentIllStyle = next.studioStyleId;
          callbacks.onIllustrationStudioChanged?.(session.currentStudio);
          redrawIllustration(false);
        },
        onCommitChange: (next, resyncPanel = false) => {
          commitStudio(next, true, resyncPanel);
        },
        onDeselect: () => {
          session.selectedIllItem = null;
          redrawIllustration(true);
        },
        onDeleteSelected: () => {
          deleteSelectedItem();
        },
      },
    );
  };

  const redrawIllustration = (resyncPanel = true): void => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const vpInfo = computeIllustrationSheetMapViewport(
      latest.project,
      session.currentConfig,
      session.currentStudio,
    );
    const fit = fitSheetCanvasToViewport(illCanvas, viewport, vpInfo.pageW, vpInfo.pageH);
    const renderPxPerMm = Math.min(2.4, Math.max(2.0, fit.cssPxPerMm));
    lastIllPageW = vpInfo.pageW;
    lastIllPageH = vpInfo.pageH;
    lastIllRenderPxPerMm = renderPxPerMm;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    renderIllustrationsplanSheetToCanvas(
      illCanvas,
      latest.project,
      gkItems,
      session.currentConfig,
      session.currentStudio.studioStyleId,
      renderPxPerMm * dpr,
      session.currentDisplay,
      session.currentStudio,
      canvasCtl.buildInteractiveOverlay(),
    );
    illZoomCtl.setBaseSize(fit.cssW, fit.cssH);
    syncToolbarUi();
    if (resyncPanel) syncPanel();
  };

  const commitStudio = (
    next: IllustrationStudioDocument,
    recordUndo = true,
    resyncPanel = true,
  ): void => {
    if (recordUndo) {
      session.illUndoStack.push(cloneStudioDoc(session.currentStudio));
      if (session.illUndoStack.length > 50) session.illUndoStack.shift();
      session.illRedoStack.length = 0;
    }
    session.currentStudio = next;
    session.currentIllStyle = next.studioStyleId;
    callbacks.onIllustrationStudioChanged?.(session.currentStudio);
    redrawIllustration(resyncPanel);
  };

  const performUndo = (): void => {
    const prev = session.illUndoStack.pop();
    if (!prev) return;
    session.illRedoStack.push(cloneStudioDoc(session.currentStudio));
    session.currentStudio = prev;
    session.currentIllStyle = prev.studioStyleId;
    session.selectedIllItem = null;
    callbacks.onIllustrationStudioChanged?.(session.currentStudio);
    redrawIllustration(true);
  };

  const performRedo = (): void => {
    const next = session.illRedoStack.pop();
    if (!next) return;
    session.illUndoStack.push(cloneStudioDoc(session.currentStudio));
    session.currentStudio = next;
    session.currentIllStyle = next.studioStyleId;
    session.selectedIllItem = null;
    callbacks.onIllustrationStudioChanged?.(session.currentStudio);
    redrawIllustration(true);
  };

  const deleteSelectedItem = (): void => {
    if (!session.selectedIllItem) return;
    const next = removeStudioItem(
      session.currentStudio,
      session.selectedIllItem.kind,
      session.selectedIllItem.id,
    );
    session.selectedIllItem = null;
    commitStudio(next, true, true);
  };

  const setIllTool = (tool: IllStudioTool): void => {
    session.activeIllTool = tool;
    canvasCtl.resetDraft();
    canvasCtl.closeInlineTextBox();
    for (const [t, btn] of railButtons) {
      btn.classList.toggle('is-active', t === tool);
    }
    redrawIllustration(true);
  };

  const toolSpecs: ReadonlyArray<{
    readonly id: IllStudioTool;
    readonly label: string;
    readonly testId: string;
    readonly kbd: string;
    readonly icon: Parameters<typeof createElement>[0];
  }> = [
    { id: 'select', label: sv.toolSelect, testId: 'ill-tool-select', kbd: 'V', icon: MousePointer },
    { id: 'tree', label: sv.toolTree, testId: 'ill-tool-tree', kbd: 'T', icon: TreeDeciduous },
    { id: 'alley', label: sv.toolAlley, testId: 'ill-tool-alley', kbd: 'A', icon: Trees },
    { id: 'shrub', label: sv.toolShrub, testId: 'ill-tool-shrub', kbd: 'B', icon: Sprout },
    { id: 'hedge', label: sv.toolHedge, testId: 'ill-tool-hedge', kbd: 'H', icon: Fence },
    { id: 'area', label: sv.toolArea, testId: 'ill-tool-area', kbd: 'Y', icon: Square },
    { id: 'line', label: sv.toolLine, testId: 'ill-tool-line', kbd: 'L', icon: Spline },
    { id: 'text', label: sv.toolText, testId: 'ill-tool-text', kbd: 'X', icon: Type },
    { id: 'detail', label: sv.toolDetail, testId: 'ill-tool-detail', kbd: 'D', icon: MapPin },
    { id: 'delete', label: sv.toolDelete, testId: 'ill-tool-delete', kbd: 'Del', icon: Trash2 },
  ];

  const railNodes: HTMLElement[] = [];
  for (const spec of toolSpecs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = spec.id === session.activeIllTool ? 'pv-rail-tool is-active' : 'pv-rail-tool';
    btn.setAttribute('data-testid', spec.testId);
    btn.setAttribute('aria-label', spec.label);
    setElementTooltip(btn, { title: spec.label, side: 'right' });
    const kbdEl = document.createElement('span');
    kbdEl.className = 'pv-rail-kbd';
    kbdEl.textContent = spec.kbd;
    btn.append(makeIcon(spec.icon), kbdEl);
    btn.addEventListener('click', () => setIllTool(spec.id));
    railButtons.set(spec.id, btn);
    railNodes.push(btn);
  }

  const railDiv = document.createElement('div');
  railDiv.className = 'pv-rail-divider';
  const railPdfBtn = document.createElement('button');
  railPdfBtn.type = 'button';
  railPdfBtn.className = 'pv-rail-badge';
  setElementTooltip(railPdfBtn, { title: I18N_SV.step4.exportIllPdfBtn, side: 'right' });
  railPdfBtn.setAttribute('aria-label', I18N_SV.step4.exportIllPdfBtn);
  railPdfBtn.appendChild(makeIcon(FileDown));
  railNodes.push(railDiv, railPdfBtn);
  railEl.replaceChildren(...railNodes);

  styleSel.addEventListener('change', () => {
    commitStudio({ ...session.currentStudio, studioStyleId: styleSel.value }, true, true);
  });

  layoutFramelessBtn.addEventListener('click', () => {
    if (session.currentStudio.layoutMode !== 'frameless') {
      commitStudio({ ...session.currentStudio, layoutMode: 'frameless' }, true, true);
    }
  });
  layoutClassicBtn.addEventListener('click', () => {
    if (session.currentStudio.layoutMode !== 'classic') {
      commitStudio({ ...session.currentStudio, layoutMode: 'classic' }, true, true);
    }
  });

  undoBtn.addEventListener('click', () => {
    undoBtn.blur();
    performUndo();
  });
  redoBtn.addEventListener('click', () => {
    redoBtn.blur();
    performRedo();
  });

  const autoPopulateBtn = document.createElement('button');
  autoPopulateBtn.type = 'button';
  autoPopulateBtn.className = 'pv-btn pv-btn-sm';
  autoPopulateBtn.setAttribute('data-testid', 'ill-autopopulate-btn');
  autoPopulateBtn.setAttribute('aria-label', sv.autopopulateBtn);
  setElementTooltip(autoPopulateBtn, { title: sv.autopopulateBtn, side: 'bottom' });
  autoPopulateBtn.append(makeIcon(Sparkles), document.createTextNode('Auto-grönska'));
  autoPopulateBtn.addEventListener('click', () => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const added = autoPopulateStudioGreenery(latest.project.layers, session.currentStudio.trees);
    if (added.trees.length === 0 && added.lines.length === 0) {
      statusHintText.textContent = 'Inga nya fria ytor att befolka med grönska.';
      return;
    }
    commitStudio(
      {
        ...session.currentStudio,
        trees: [...session.currentStudio.trees, ...added.trees],
        lines: [...session.currentStudio.lines, ...added.lines],
      },
      true,
      true,
    );
    statusHintText.textContent = `Lade till ${added.trees.length} träd och ${added.lines.length} häckar/stråk.`;
  });

  const clearStudioBtn = document.createElement('button');
  clearStudioBtn.type = 'button';
  clearStudioBtn.className = 'pv-btn pv-btn-sm';
  clearStudioBtn.setAttribute('data-testid', 'ill-clear-studio-btn');
  clearStudioBtn.setAttribute('aria-label', sv.clearStudioBtn);
  setElementTooltip(clearStudioBtn, { title: sv.clearStudioBtn, side: 'bottom' });
  clearStudioBtn.append(makeIcon(Eraser), document.createTextNode('Rensa tillägg'));
  clearStudioBtn.addEventListener('click', () => {
    session.selectedIllItem = null;
    canvasCtl.resetDraft();
    canvasCtl.closeInlineTextBox();
    commitStudio(
      { ...session.currentStudio, trees: [], areas: [], lines: [], texts: [], details: [] },
      true,
      true,
    );
  });

  const exportSvgBtn = document.createElement('button');
  exportSvgBtn.type = 'button';
  exportSvgBtn.className = 'pv-btn pv-btn-sm';
  exportSvgBtn.setAttribute('data-testid', 'export-illustration-svg-btn');
  exportSvgBtn.append(makeIcon(FileCode2), document.createTextNode(I18N_SV.step4.exportSvgBtn));
  exportSvgBtn.addEventListener('click', async () => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const svgStr = exportIllustrationsplanSvgString(
      latest.project,
      gkItems,
      session.currentConfig,
      session.currentStudio.studioStyleId,
      session.currentDisplay,
      session.currentStudio,
    );
    const fname = `${baseName}_illustrationsplan_${session.currentStudio.studioStyleId}.svg`;
    await saveBinaryFile(new TextEncoder().encode(svgStr), fname, 'SVG-vektorgrafik', '.svg');
    statusHintText.textContent = `${I18N_SV.step4.illSvgExportedPrefix}${fname}`;
  });

  const exportPngBtn = document.createElement('button');
  exportPngBtn.type = 'button';
  exportPngBtn.className = 'pv-btn pv-btn-sm';
  exportPngBtn.setAttribute('data-testid', 'export-illustration-png-btn');
  exportPngBtn.append(makeIcon(ImageIcon), document.createTextNode(I18N_SV.step4.exportPngBtn));
  exportPngBtn.addEventListener('click', async () => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const png = renderIllustrationsplanPngDataUrl(
      latest.project,
      gkItems,
      session.currentConfig,
      session.currentStudio.studioStyleId,
      4.0,
      session.currentDisplay,
      session.currentStudio,
    );
    const fname = `${baseName}_illustrationsplan_${session.currentStudio.studioStyleId}.png`;
    await saveBinaryFile(png.pngBytes, fname, 'PNG-bild', '.png');
    statusHintText.textContent = `${I18N_SV.step4.illPngExportedPrefix}${fname}`;
  });

  const exportPdfBtn = document.createElement('button');
  exportPdfBtn.type = 'button';
  exportPdfBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  exportPdfBtn.setAttribute('data-testid', 'export-illustration-pdf-btn');
  exportPdfBtn.append(
    makeIcon(FileDown),
    document.createTextNode(I18N_SV.step4.exportIllPdfBtn),
  );
  exportPdfBtn.addEventListener('click', async () => {
    exportPdfBtn.disabled = true;
    try {
      const latest = buildPlanProjectForSheet(state.planDoc);
      const bytes = await exportIllustrationsplanPdfBytes(
        latest.project,
        gkItems,
        session.currentConfig,
        session.currentStudio.studioStyleId,
        session.currentDisplay,
        session.currentStudio,
      );
      const fname = `${baseName}_illustrationsplan_${session.currentStudio.studioStyleId}.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      statusHintText.textContent = `${I18N_SV.step4.illPdfExportedPrefix}${fname}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      statusHintText.textContent = `${I18N_SV.step4.pdfErrorPrefix}${msg}`;
    } finally {
      exportPdfBtn.disabled = false;
    }
  });
  railPdfBtn.addEventListener('click', () => exportPdfBtn.click());

  const saveJsonBtn = document.createElement('button');
  saveJsonBtn.type = 'button';
  saveJsonBtn.className = 'pv-btn pv-btn-sm';
  saveJsonBtn.setAttribute('data-testid', 'save-illustration-json-btn');
  saveJsonBtn.setAttribute('aria-label', sv.saveJsonBtn);
  setElementTooltip(saveJsonBtn, { title: sv.saveJsonBtn, side: 'bottom' });
  saveJsonBtn.append(makeIcon(Save), document.createTextNode('Spara .json'));
  saveJsonBtn.addEventListener('click', async () => {
    const json = serializeStudioDocument(session.currentStudio);
    const fname = `${baseName}_illustration.json`;
    await saveBinaryFile(new TextEncoder().encode(json), fname, 'Illustrationsplan (.json)', '.json');
    statusHintText.textContent = `${I18N_SV.step4.illJsonSavedPrefix}${fname}`;
  });

  const loadJsonBtn = document.createElement('button');
  loadJsonBtn.type = 'button';
  loadJsonBtn.className = 'pv-btn pv-btn-sm';
  loadJsonBtn.setAttribute('data-testid', 'load-illustration-json-btn');
  loadJsonBtn.setAttribute('aria-label', sv.loadJsonBtn);
  setElementTooltip(loadJsonBtn, { title: sv.loadJsonBtn, side: 'bottom' });
  loadJsonBtn.append(makeIcon(FolderOpen), document.createTextNode('Öppna .json'));
  loadJsonBtn.addEventListener('click', async () => {
    const opened = await openBinaryFile(['.json'], 'Illustrationsplan (.json)');
    if (!opened) return;
    try {
      const raw = new TextDecoder().decode(opened.bytes);
      const parsed = parseStudioDocument(raw);
      session.selectedIllItem = null;
      canvasCtl.resetDraft();
      commitStudio(parsed, true, true);
      statusHintText.textContent = `${I18N_SV.step4.illJsonLoadedPrefix}${opened.name}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      statusHintText.textContent = `${I18N_SV.step4.illJsonErrorPrefix}${msg}`;
    }
  });

  const layoutGroup = document.createElement('div');
  layoutGroup.className = 'pv-ill-layout-group';
  layoutGroup.append(layoutFramelessBtn, layoutClassicBtn);

  const card = document.createElement('section');
  card.className = 'pv-card pv-map-card';
  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar pv-ill-toolbar';

  const leftGrp = document.createElement('div');
  leftGrp.className = 'pv-map-toolbar-group';
  const styleLbl = document.createElement('label');
  styleLbl.className = 'pv-toolbar-field';
  styleLbl.textContent = `${I18N_SV.step4.illustrationStyleLabel}: `;
  styleLbl.appendChild(styleSel);
  leftGrp.append(styleLbl, layoutGroup, undoBtn, redoBtn, autoPopulateBtn, clearStudioBtn);

  const rightGrp = document.createElement('div');
  rightGrp.className = 'pv-map-toolbar-group';
  rightGrp.append(saveJsonBtn, loadJsonBtn, exportSvgBtn, exportPngBtn, exportPdfBtn);

  toolbar.append(leftGrp, rightGrp);
  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.textContent = `${NON_BINDING_BANNER} · ${I18N_SV.step4.catalogAttribution}`;

  if (guidanceBanner) {
    card.append(toolbar, guidanceBanner, viewport, statusHintEl, attrib);
  } else {
    card.append(toolbar, viewport, statusHintEl, attrib);
  }
  stageNodes.push(card);
  stageEl.replaceChildren(...stageNodes);
  syncPanel();
  const refitIllustration = (): void => {
    if (
      isDisposed() ||
      session.activeTab !== 'illustrationsplan' ||
      lastIllPageW <= 0 ||
      lastIllPageH <= 0
    ) {
      return;
    }
    const fit = fitSheetCanvasToViewport(illCanvas, viewport, lastIllPageW, lastIllPageH);
    illZoomCtl.setBaseSize(fit.cssW, fit.cssH);
    if (Math.min(2.4, fit.cssPxPerMm) > lastIllRenderPxPerMm * 1.15) {
      redrawIllustration(false);
    }
  };

  bindCardClearance(card, refitIllustration);
  observeViewportResize(viewport, signal, refitIllustration);

  setResizeHandler(() => {
    refitIllustration();
  });

  scheduleRaf(() => {
    if (isDisposed() || session.activeTab !== 'illustrationsplan') return;
    redrawIllustration(true);
  });
}
