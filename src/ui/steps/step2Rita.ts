import { formatera } from '../../engine';
import { createDefaultPlanLayerVisibility } from '../panels/layerPanel';
import { attachCanvasInteractions, type CanvasInteractionsHandle } from './rita/canvasInteractions';
import { createLegendController } from './rita/legendController';
import { createOffsetBar } from './rita/offsetBar';
import { createPanelSynchronizer } from './rita/panelTabs';
import { createStatusBar } from './rita/statusBar';
import { createToolbar, rebuildToolRail } from './rita/toolbar';
import { createToolOptionsBar } from './rita/toolOptionsBar';
import {
  hideActiveHoverTooltip,
  selectionSignature,
  type ExtraLayerToggles,
  type RitaMutableState,
  type Step2Callbacks,
  type Step2State,
} from './rita/types';
import { createViewportCanvas } from './rita/viewportCanvas';

export type { ExtraLayerToggles, Step2Callbacks, Step2State };

export function renderStep2Rita(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step2State,
  callbacks: Step2Callbacks,
): () => void {
  railEl.replaceChildren();
  railEl.classList.add('pv-tool-rail-cad');
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  const { controller } = state;
  const initialBounds = controller.getActiveVerticalBounds();

  let interactionsHandle: CanvasInteractionsHandle | null = null;
  const mutable: RitaMutableState = {
    planLayers: callbacks.onGraphMutated(),
    lastSyncedRev: controller.getGraphRevision(),
    lastSelectionSig: selectionSignature(controller.getSelectedItems()),
    lastMagicFailPoint: null,
    lastMagicFailGaps: [],
    localMetadata: state.metadata ? { ...state.metadata } : null,
    activePanelTab: state.hasFocusedIssue || state.highlightPoint ? 'objekt' : 'teckenforklaring',
    activeLegendId: state.activeLegendItemId ?? null,
    focusedLegendId: null,
    settingFocusSelection: false,
    extraLegendItems: [],
    layerPanelImportRole: 'egenskapsgrans',
    inspectorUseLegendId: '',
    inspectorEgLegendId: '',
    inspectorEdgeLegendId: '',
    planLayerVis: createDefaultPlanLayerVisibility(),
    zLayerMinText: initialBounds.min !== null ? formatera(initialBounds.min, 1) : '',
    zLayerMaxText: initialBounds.max !== null ? formatera(initialBounds.max, 1) : '',
    zLayerErrorMsg: null,
    localLabelPositions: { ...(state.labelPositions ?? {}) },
    hoveredLabelKey: null,
    isLabelDragActive: () => interactionsHandle?.isLabelDragActive() ?? false,
    getBoxDragState: () => interactionsHandle?.getBoxDragState() ?? null,
    destroyed: false,
  };

  rebuildToolRail(railEl, state, controller);

  const mapCard = document.createElement('section');
  mapCard.className = 'pv-card pv-map-card pv-cad-card';

  const toolbarHandle = createToolbar(state, callbacks);

  const viewportEl = document.createElement('div');
  viewportEl.className = 'pv-map-viewport pv-cad-viewport';

  const canvas = document.createElement('canvas');
  canvas.className = 'pv-map-canvas';
  canvas.setAttribute('data-testid', 'map-canvas');
  viewportEl.appendChild(canvas);

  const bottomStack = document.createElement('div');
  bottomStack.className = 'pv-cad-bottom-stack';

  const viewport = createViewportCanvas(
    { railEl, panelEl, viewportEl, canvas, bottomStack, toolbarHandle },
    state,
    callbacks,
    mutable,
  );

  const toolOptionsHandle = createToolOptionsBar(
    state,
    callbacks,
    mutable,
    toolbarHandle.targetSelect,
    viewport.scheduleDraw,
  );

  const offsetHandle = createOffsetBar(controller);

  let syncPanel = (): void => {};
  let syncControls = (): void => {};

  const legendCtrl = createLegendController(state, callbacks, mutable, {
    onSyncPanel: () => syncPanel(),
    onSyncControls: () => syncControls(),
    onScheduleDraw: viewport.scheduleDraw,
  });

  const statusBarHandle = createStatusBar(controller, mutable, offsetHandle, viewportEl, {
    onSyncControls: () => syncControls(),
    onScheduleDraw: viewport.scheduleDraw,
    onCloseOsnapPopover: toolbarHandle.closeOsnapPopover,
    onCloseInlineTextInput: viewport.closeInlineTextInput,
  });

  bottomStack.append(
    toolOptionsHandle.element,
    offsetHandle.offsetBar,
    legendCtrl.activeLegendBanner,
    statusBarHandle.statusBar,
    statusBarHandle.numBar.element,
  );

  mapCard.append(toolbarHandle.toolbar, viewportEl, bottomStack);
  stageEl.appendChild(mapCard);

  syncControls = (): void => {
    toolbarHandle.syncToolbarControls();
    toolOptionsHandle.sync();
    statusBarHandle.syncStatusControls();
    legendCtrl.syncActiveLegendBanner();
  };

  syncPanel = createPanelSynchronizer(
    panelEl,
    state,
    callbacks,
    mutable,
    legendCtrl,
    viewport,
    syncControls,
  );

  syncPanel();
  syncControls();

  let lastRenderedTool = controller.getTool();
  const unsubController = controller.subscribe(() => {
    const rev = controller.getGraphRevision();
    const selSig = selectionSignature(controller.getSelectedItems());
    const revChanged = rev !== mutable.lastSyncedRev;
    const selChanged = selSig !== mutable.lastSelectionSig;
    if (revChanged) {
      mutable.lastSyncedRev = rev;
      mutable.planLayers = callbacks.onGraphMutated();
    }
    const curSel = controller.getSelection();
    if (
      revChanged &&
      !mutable.activeLegendId &&
      mutable.activePanelTab === 'teckenforklaring' &&
      curSel?.kind === 'face'
    ) {
      const face = controller.graph.faces.get(curSel.id);
      if (
        face &&
        (face.layer === 'anvandningsomrade' || face.layer === 'egenskapsomrade') &&
        !face.properties['katalog_uuid'] &&
        !face.properties['beteckning'] &&
        !face.properties['primar_beteckning']
      ) {
        mutable.activePanelTab = 'objekt';
      }
    }
    if (selChanged || revChanged) {
      if (selChanged && !mutable.settingFocusSelection) {
        mutable.focusedLegendId = null;
      }
      mutable.lastSelectionSig = selSig;
      syncPanel();
    }
    const metaId = controller.getActiveLegendMeta()?.id ?? null;
    if (controller.getDraftState().tool !== lastRenderedTool) {
      lastRenderedTool = controller.getDraftState().tool;
      if (lastRenderedTool !== 'illustration_text') {
        viewport.closeInlineTextInput();
      }
      if (metaId !== mutable.activeLegendId) {
        mutable.activeLegendId = metaId;
        callbacks.onSelectLegendItem?.(metaId);
      }
      rebuildToolRail(railEl, state, controller);
      syncPanel();
    } else if (metaId !== mutable.activeLegendId) {
      mutable.activeLegendId = metaId;
      callbacks.onSelectLegendItem?.(metaId);
      syncPanel();
    }
    syncControls();
    viewport.scheduleDraw();
  });

  interactionsHandle = attachCanvasInteractions(
    { viewportEl, canvas, offsetBar: offsetHandle.offsetBar },
    state,
    callbacks,
    mutable,
    viewport,
    {
      statusBarHandle,
      toolOptionsHandle,
      closeOsnapPopover: toolbarHandle.closeOsnapPopover,
      syncPanel,
      syncControls,
    },
  );

  return () => {
    mutable.destroyed = true;
    hideActiveHoverTooltip();
    railEl.classList.remove('pv-tool-rail-cad');
    viewport.cleanup();
    unsubController();
    controller.setOnProvisionPicked(null);
    if (controller.getDraftState().activeVertexDrag) {
      controller.cancel();
    } else {
      controller.clearHoverPreview();
    }
    interactionsHandle?.cleanup();
    toolbarHandle.cleanup();
  };
}
