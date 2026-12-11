import { Layers, Pencil, SlidersHorizontal } from 'lucide';
import { getOverlappingFacesForFace } from '../../../engine';
import {
  renderGrundkartaLayerPanel,
  renderPlanLayerPanel,
  type PlanLayerCounts,
} from '../../panels/layerPanel';
import { renderProvisionPanel } from '../../panels/provisionPanel';
import type { LegendControllerHandle } from './legendController';
import { renderLegendPaletteTab } from './legendPaletteTab';
import { renderSelectedObjectInspectorCard } from './objectInspector';
import { collectUnboundBoundaryEdges } from './overlayData';
import {
  hideActiveHoverTooltip,
  makeIcon,
  type RitaMutableState,
  type RitaViewportBridge,
  type Step2Callbacks,
  type Step2State,
} from './types';

export function createPanelSynchronizer(
  panelEl: HTMLElement,
  state: Step2State,
  callbacks: Step2Callbacks,
  mutable: RitaMutableState,
  legendCtrl: LegendControllerHandle,
  viewport: RitaViewportBridge,
  onSyncControls: () => void,
): () => void {
  const { controller } = state;

  const computePlanLayerCounts = (): PlanLayerCounts => ({
    planomrade: mutable.planLayers.planomrade.length,
    anvandningsomrade: mutable.planLayers.anvandningsomrade.length,
    egenskapsomrade: mutable.planLayers.egenskapsomrade.length,
    egenskapslinje: mutable.planLayers.egenskapslinje.length,
    egenskapspunkt: mutable.planLayers.egenskapspunkt.length,
    unbound_boundaries: collectUnboundBoundaryEdges(controller).length,
  });

  const syncPanel = (): void => {
    hideActiveHoverTooltip();
    panelEl.replaceChildren();

    const workflowTip = document.createElement('div');
    workflowTip.className = 'pv-workflow-tip';
    workflowTip.setAttribute('data-testid', 'step2-workflow-tip');
    if (mutable.planLayers.planomrade.length === 0) {
      workflowTip.textContent =
        state.grundkartaLayers.length > 0
          ? '1. Rita plangräns — eller hämta linjer/ytor direkt från CAD.'
          : '1. Rita plangräns för att avgränsa planområdet.';
    } else if (mutable.planLayers.anvandningsomrade.length === 0) {
      workflowTip.textContent =
        '2. Rita ev. användningsgränser — välj sedan användning (t.ex. B, GATA) nedan och klicka i ytorna.';
    } else if (mutable.planLayers.egenskapsomrade.length === 0) {
      workflowTip.textContent =
        '3. Rita egenskapsgränser (t.ex. husliv / prickmark) — välj sedan egenskapsbestämmelser nedan och klicka på ytorna.';
    } else {
      workflowTip.textContent =
        'Välj en bestämmelse nedan och klicka på ytorna den ska gälla på (klicka igen för att ta bort).';
    }
    panelEl.appendChild(workflowTip);

    const tabBar = document.createElement('div');
    tabBar.className = 'pv-panel-tabs';
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Teckenförklaring, objekt och lager');

    const legendTab = document.createElement('button');
    legendTab.type = 'button';
    legendTab.setAttribute('role', 'tab');
    legendTab.setAttribute('aria-selected', String(mutable.activePanelTab === 'teckenforklaring'));
    legendTab.setAttribute('data-testid', 'step2-tab-teckenforklaring');
    legendTab.className =
      mutable.activePanelTab === 'teckenforklaring' ? 'pv-panel-tab is-active' : 'pv-panel-tab';
    const legCount = legendCtrl.getAllLegendItems().length;
    legendTab.append(
      makeIcon(Pencil, 14),
      document.createTextNode(`Teckenförklaring (${legCount})`),
    );
    legendTab.addEventListener('click', () => {
      if (mutable.activePanelTab === 'teckenforklaring') return;
      mutable.activePanelTab = 'teckenforklaring';
      syncPanel();
      onSyncControls();
    });

    const rawSelList = controller.getSelectedItems().filter(
      (rawSel) =>
        (rawSel.kind === 'face' && controller.graph.faces.has(rawSel.id)) ||
        (rawSel.kind === 'edge' && controller.graph.edges.has(rawSel.id)) ||
        (rawSel.kind === 'node' && controller.graph.nodes.has(rawSel.id)) ||
        (rawSel.kind === 'point' && controller.graph.points.has(rawSel.id)) ||
        (rawSel.kind === 'illustration_linje' &&
          controller.graph.getIllustrationLines().some((l) => l.id === rawSel.id)) ||
        (rawSel.kind === 'admin' && controller.graph.adminFeatures.has(rawSel.id)),
    );
    const curSelection = rawSelList[rawSelList.length - 1] ?? null;
    let selStackCount = 0;
    if (rawSelList.length > 1) {
      selStackCount = rawSelList.length;
    } else if (curSelection?.kind === 'face') {
      const stacked = getOverlappingFacesForFace(controller.graph, curSelection.id);
      const secExtras = stacked.reduce((acc, sf) => {
        if (sf.layer !== 'anvandningsomrade') return acc;
        const ff = controller.graph.faces.get(sf.id);
        return ff && String(ff.properties['sekundar_anvandning'] ?? '').trim() ? acc + 1 : acc;
      }, 0);
      selStackCount = Math.max(1, stacked.length + secExtras);
    } else if (curSelection?.kind === 'edge') {
      const edge = controller.graph.edges.get(curSelection.id);
      selStackCount =
        edge && edge.roles.includes('egenskapslinje')
          ? Math.max(1, controller.graph.getEdgeLineProvisions(edge.id).length)
          : 1;
    } else if (curSelection) {
      selStackCount = 1;
    }
    const objTab = document.createElement('button');
    objTab.type = 'button';
    objTab.setAttribute('role', 'tab');
    objTab.setAttribute('aria-selected', String(mutable.activePanelTab === 'objekt'));
    objTab.setAttribute('data-testid', 'step2-tab-objekt');
    objTab.className = [
      'pv-panel-tab',
      mutable.activePanelTab === 'objekt' ? 'is-active' : '',
      selStackCount > 0 ? 'has-selection' : '',
    ]
      .filter(Boolean)
      .join(' ');
    objTab.append(
      makeIcon(SlidersHorizontal, 14),
      document.createTextNode(selStackCount > 0 ? `Objekt (${selStackCount})` : 'Objekt'),
    );
    objTab.addEventListener('click', () => {
      if (mutable.activePanelTab === 'objekt') return;
      mutable.activePanelTab = 'objekt';
      syncPanel();
      onSyncControls();
    });

    const gkCount = state.grundkartaLayerStates?.length ?? 0;
    const layerTab = document.createElement('button');
    layerTab.type = 'button';
    layerTab.setAttribute('role', 'tab');
    layerTab.setAttribute('aria-selected', String(mutable.activePanelTab === 'lager'));
    layerTab.setAttribute('data-testid', 'step2-tab-lager');
    layerTab.className = mutable.activePanelTab === 'lager' ? 'pv-panel-tab is-active' : 'pv-panel-tab';
    layerTab.append(
      makeIcon(Layers, 14),
      document.createTextNode(`Lager (${7 + gkCount})`),
    );
    layerTab.addEventListener('click', () => {
      if (mutable.activePanelTab === 'lager') return;
      mutable.activePanelTab = 'lager';
      syncPanel();
      onSyncControls();
    });

    tabBar.append(legendTab, objTab, layerTab);
    panelEl.appendChild(tabBar);

    const tabBody = document.createElement('div');
    tabBody.className = 'pv-panel-tab-body';
    panelEl.appendChild(tabBody);

    if (mutable.activePanelTab === 'teckenforklaring') {
      renderLegendPaletteTab(tabBody, state, callbacks, mutable, legendCtrl, viewport, {
        onSyncPanel: syncPanel,
        onSyncControls,
      });
    } else if (mutable.activePanelTab === 'objekt') {
      renderSelectedObjectInspectorCard(
        tabBody,
        curSelection,
        controller,
        legendCtrl.getAllLegendItems(),
        mutable,
      );
      const provisionMount = document.createElement('div');
      tabBody.appendChild(provisionMount);
      renderProvisionPanel(
        provisionMount,
        controller,
        mutable.localMetadata,
        {
          onGraphMutated: () => {
            mutable.planLayers = callbacks.onGraphMutated();
            mutable.lastSyncedRev = controller.getGraphRevision();
            viewport.scheduleDraw();
          },
          onMetadataChanged: (patch) => {
            if (mutable.localMetadata) {
              mutable.localMetadata = { ...mutable.localMetadata, ...patch };
            }
            callbacks.onMetadataChanged(patch);
          },
        },
        state.collapsedPanelSections,
      );
      if (state.grundkartaLayerStates && state.grundkartaLayerStates.length > 0) {
        const gkPanelCard = document.createElement('section');
        gkPanelCard.className = 'pv-card';
        gkPanelCard.setAttribute('data-testid', 'layer-panel');
        const rerenderGk = (): void => {
          renderGrundkartaLayerPanel(
            gkPanelCard,
            state.grundkartaLayerStates!,
            state.collapsedGkGroups ?? new Set<string>(),
            () => {
              rerenderGk();
              viewport.invalidateGkCacheAndStopZoom();
              viewport.scheduleDraw();
              callbacks.onGrundkartaLayersChanged?.();
            },
            {
              collapsedSections: state.collapsedPanelSections,
              sectionId: 'step2:gk',
            },
          );
        };
        rerenderGk();
        tabBody.appendChild(gkPanelCard);
      }
    } else {
      const planLayersCard = document.createElement('section');
      planLayersCard.className = 'pv-card';
      planLayersCard.setAttribute('data-testid', 'plan-layer-panel');
      const rerenderPlanLayers = (): void => {
        renderPlanLayerPanel(
          planLayersCard,
          mutable.planLayerVis,
          computePlanLayerCounts(),
          () => {
            rerenderPlanLayers();
            viewport.scheduleDraw();
          },
          {
            collapsedSections: state.collapsedPanelSections,
            sectionId: 'step2:planlayers',
          },
        );
      };
      rerenderPlanLayers();
      tabBody.appendChild(planLayersCard);

      const gkPanelCard = document.createElement('section');
      gkPanelCard.className = 'pv-card';
      gkPanelCard.setAttribute('data-testid', 'layer-panel');
      const gkStates = state.grundkartaLayerStates ?? [];
      const rerenderGk = (): void => {
        renderGrundkartaLayerPanel(
          gkPanelCard,
          gkStates,
          state.collapsedGkGroups ?? new Set<string>(),
          () => {
            rerenderGk();
            viewport.invalidateGkCacheAndStopZoom();
            viewport.scheduleDraw();
            callbacks.onGrundkartaLayersChanged?.();
          },
          {
            collapsedSections: state.collapsedPanelSections,
            sectionId: 'step2:gk',
            onRemoveUnderlay: callbacks.onRemoveCadUnderlay,
            importTargetRole: mutable.layerPanelImportRole,
            onImportTargetRoleChanged: (role) => {
              mutable.layerPanelImportRole = role;
            },
            onImportLayerToPlan: (layerState, targetRole) => {
              const matchedItem = state.grundkartaLayers.find(
                (item) =>
                  (item.sourceFileName ?? '') === (layerState.sourceFileName ?? '') &&
                  item.tableName === layerState.tableName &&
                  (item.sourceDxfLayer ?? '') === (layerState.sourceDxfLayer ?? ''),
              );
              if (matchedItem) {
                controller.importCadFeatures(matchedItem.features, layerState.label, targetRole);
              } else if (layerState.sourceDxfLayer) {
                controller.importCadLayer(layerState.sourceDxfLayer, targetRole);
              }
            },
          },
        );
      };
      rerenderGk();
      if (callbacks.onAddCadUnderlay || callbacks.onOpenUnderlag) {
        const addUnderlayRow = document.createElement('div');
        addUnderlayRow.className = 'pv-btn-row pv-mt-sm';
        if (callbacks.onAddCadUnderlay) {
          const addUnderlayBtn = document.createElement('button');
          addUnderlayBtn.type = 'button';
          addUnderlayBtn.className = 'pv-btn pv-btn-sm';
          addUnderlayBtn.setAttribute('data-testid', 'step2-add-cad-underlay-btn');
          addUnderlayBtn.textContent = '+ Lägg till CAD-underlag (A/L)';
          addUnderlayBtn.addEventListener('click', () => {
            void callbacks.onAddCadUnderlay?.();
          });
          addUnderlayRow.appendChild(addUnderlayBtn);
        }
        if (callbacks.onOpenUnderlag) {
          const gotoUnderlagBtn = document.createElement('button');
          gotoUnderlagBtn.type = 'button';
          gotoUnderlagBtn.className = 'pv-btn pv-btn-sm';
          gotoUnderlagBtn.setAttribute('data-testid', 'step2-goto-underlag-btn');
          gotoUnderlagBtn.textContent = 'Öppna Underlag →';
          gotoUnderlagBtn.addEventListener('click', () => {
            callbacks.onOpenUnderlag?.();
          });
          addUnderlayRow.appendChild(gotoUnderlagBtn);
        }
        gkPanelCard.appendChild(addUnderlayRow);
      }
      tabBody.appendChild(gkPanelCard);
    }
  };

  return syncPanel;
}
