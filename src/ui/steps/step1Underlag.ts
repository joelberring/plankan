import { gpkgLayersToEngineLayers, type PlanLayersMap } from '../../engine';
import { getCachedEngineFeaturesForGpkgLayer } from '../../io/gpkg';
import {
  getFilteredGkSublayerFeatures,
  type GrundkartaLayerRenderItem,
} from '../../render/mapView';
import { renderGrundkartaLayerPanel } from '../panels/layerPanel';
import { createArchitecturalGroundBackdropSvg } from './underlag/backdropSvg';
import { createDetailDrawer } from './underlag/detailDrawer';
import { createStep1FileIo } from './underlag/fileIo';
import { buildActionCard, buildMetadataCard } from './underlag/inspectorPanel';
import { createUnderlagMapViewport } from './underlag/mapViewport';
import { createStartView } from './underlag/startView';
import {
  emptyPlanLayers,
  type CadUnderlayRef,
  type DxfImportUiState,
  type Step1Callbacks,
  type Step1State,
} from './underlag/types';

export {
  createArchitecturalGroundBackdropSvg,
  type CadUnderlayRef,
  type Step1Callbacks,
  type Step1State,
};

export function renderStep1Underlag(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step1State,
  callbacks: Step1Callbacks,
): () => void {
  railEl.replaceChildren();
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  const dxfUi: DxfImportUiState = {
    sourceCrs: state.crs,
    progressEl: null,
    progressTextEl: null,
  };
  const fileIo = createStep1FileIo(state, callbacks, dxfUi);

  // Prepare engine layers once for this render
  const planLayers: PlanLayersMap = state.planDoc
    ? gpkgLayersToEngineLayers(state.planDoc.layers)
    : emptyPlanLayers();

  const convertedGkByTable = new Map<string, readonly PlanLayersMap['planomrade'][number][]>();
  if (state.grundkartaDoc) {
    for (const [tName, raw] of Object.entries(state.grundkartaDoc.layers)) {
      convertedGkByTable.set(tName, getCachedEngineFeaturesForGpkgLayer(raw));
    }
  }
  const convertedUnderlayByFile = new Map<
    string,
    Map<string, readonly PlanLayersMap['planomrade'][number][]>
  >();
  for (const ul of state.cadUnderlays ?? []) {
    const byTbl = new Map<string, readonly PlanLayersMap['planomrade'][number][]>();
    for (const [tName, raw] of Object.entries(ul.doc.layers)) {
      byTbl.set(tName, getCachedEngineFeaturesForGpkgLayer(raw));
    }
    convertedUnderlayByFile.set(ul.fileName, byTbl);
  }

  const buildGkRenderItems = (): GrundkartaLayerRenderItem[] => {
    const items: GrundkartaLayerRenderItem[] = [];
    for (const lState of state.grundkartaLayers) {
      const sourceMap = lState.isCadUnderlay && lState.sourceFileName
        ? convertedUnderlayByFile.get(lState.sourceFileName)
        : convertedGkByTable;
      const converted = sourceMap?.get(lState.tableName);
      if (!converted) continue;
      items.push({
        tableName: lState.tableName,
        sourceDxfLayer: lState.sourceDxfLayer,
        sourceFileName: lState.sourceFileName,
        visible: lState.visible,
        opacity: lState.opacity,
        colorOverride: lState.colorOverride,
        features: getFilteredGkSublayerFeatures(converted, lState.sourceDxfLayer),
      });
    }
    return items;
  };
  const cachedGkRenderItems = buildGkRenderItems();

  // Center stage: Full-bleed interactive map viewport + floating bottom-right zoom pill
  const viewport = createUnderlagMapViewport(
    stageEl,
    panelEl,
    state,
    callbacks,
    planLayers,
    cachedGkRenderItems,
  );
  stageEl.appendChild(viewport.mapCard);

  // Below the map: collapsible drawer with the layer tables and the engine summary
  const detailDrawer = createDetailDrawer(state, callbacks, planLayers, viewport.scheduleDraw);
  stageEl.appendChild(detailDrawer);

  // Right inspector panel
  const actionCard = buildActionCard(state, callbacks, fileIo, viewport.crsSelect, dxfUi);
  panelEl.appendChild(actionCard);

  // Start view: shown over the empty map until a plan, grundkarta, or CAD underlay is open
  if (!state.planDoc && !state.grundkartaDoc && (state.cadUnderlays?.length ?? 0) === 0) {
    stageEl.appendChild(createStartView(callbacks, fileIo));
  }

  if (state.feedback) {
    const banner = document.createElement('div');
    banner.className =
      state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
    banner.setAttribute('role', state.feedback.kind === 'err' ? 'alert' : 'status');
    banner.textContent = state.feedback.message;
    panelEl.appendChild(banner);
  }

  // Grundkarta layer panel
  const gkPanelCard = document.createElement('section');
  gkPanelCard.className = 'pv-card';
  gkPanelCard.setAttribute('data-testid', 'layer-panel');
  const rerenderGkPanel = (): void => {
    renderGrundkartaLayerPanel(
      gkPanelCard,
      state.grundkartaLayers,
      state.collapsedGkGroups,
      () => {
        const fresh = buildGkRenderItems();
        cachedGkRenderItems.splice(0, cachedGkRenderItems.length, ...fresh);
        viewport.refreshGrundkarta();
        callbacks.onGrundkartaLayersChanged();
      },
      {
        collapsedSections: state.collapsedPanelSections,
        sectionId: 'step1:gk',
        onRemoveUnderlay: callbacks.onRemoveCadUnderlay,
      },
    );
  };
  rerenderGkPanel();
  panelEl.appendChild(gkPanelCard);

  const metaCard = buildMetadataCard(state, callbacks, viewport.crsSelect);
  if (metaCard) {
    panelEl.appendChild(metaCard);
  }

  return () => {
    viewport.cleanup();
  };
}
