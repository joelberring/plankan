import {
  createDefaultPhysicalModelConfig,
  createDefaultStudioDocument,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  STUDIO_AREA_MATERIALS,
} from '../../engine';
import type { VolumeSceneController } from '../../three/volumeScene';
import {
  fitSheetCanvasToViewport,
  renderPhysicalModelView,
  type PhysicalModelViewHandle,
  type SheetFitResult,
} from './physicalModelView';
import { cloneStudioDoc } from './blad/illustrationsplanHelpers';
import { renderIllustrationsplanTab } from './blad/illustrationsplanTab';
import { renderPlankartaTab } from './blad/plankartaTab';
import { renderSektionerTab } from './blad/sektionerTab';
import {
  buildEffectiveDisplayOptions,
  buildEmptyGuidanceBanner,
  buildGrundkartaItemsForSheet,
  buildPlanProjectForSheet,
  buildTabStrip,
  resolveSessionSectionLines,
} from './blad/shared';
import { DEFAULT_SUN_HOURS_DATE, renderSolstudieTab } from './blad/solstudieTab';
import type {
  BladSessionState,
  BladTabContext,
  SolstudieMode,
  Step4Callbacks,
  Step4State,
  Step4TabId,
} from './blad/types';
import { renderVolymstudieTab } from './blad/volymstudieTab';

export { fitSheetCanvasToViewport, type SheetFitResult };
export type { SolstudieMode, Step4Callbacks, Step4State, Step4TabId };
export {
  buildEffectiveDisplayOptions,
  buildGrundkartaItemsForSheet,
  buildPlanProjectForSheet,
};

export function renderStep4Blad(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step4State,
  callbacks: Step4Callbacks,
): () => void {
  const initialStudio = state.illustrationStudio
    ? cloneStudioDoc(state.illustrationStudio)
    : createDefaultStudioDocument(buildPlanProjectForSheet(state.planDoc).metadata?.plannamn);
  let currentIllStyle = state.illustrationStyleId ?? initialStudio.studioStyleId;
  if (initialStudio.studioStyleId !== currentIllStyle && state.illustrationStudio) {
    currentIllStyle = initialStudio.studioStyleId;
  }

  const session: BladSessionState = {
    activeTab: state.activeTab ?? 'plankarta',
    currentSolMode: state.solstudieMode ?? 'matrix',
    currentSunHoursDate: state.solstudieSunHoursDate ?? DEFAULT_SUN_HOURS_DATE,
    currentConfig: state.sheetConfig,
    currentDisplay: state.displayOptions,
    currentStudio: initialStudio,
    currentIllStyle,
    illUndoStack: [],
    illRedoStack: [],
    activeIllTool: 'select',
    selectedIllItem: null,
    studioToolDefaults: {
      treeKind: 'lovtrad_tysk',
      treeRadiusM: 3.2,
      alleySpacingM: 9.0,
      areaMaterial: 'torgsten',
      areaHatch: STUDIO_AREA_MATERIALS.torgsten.hatch,
      areaOpacity: STUDIO_AREA_MATERIALS.torgsten.opacity,
      lineKind: 'gangstrak',
      lineWidthM: 1.8,
      textStyle: 'platsnamn',
      textSizePt: 9.5,
      textRotationDeg: 0,
      textDefault: 'Gårdsrum',
      detailKind: 'entre',
    },
    currentVolStyle: state.volumeStyleId ?? 'material',
    currentCamPreset: state.volumeCameraPreset ?? 'sw',
    currentSolDates: [
      ...(state.solstudieDates ??
        SOL_DATE_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.dateIso)),
    ],
    currentSolHours: [...(state.solstudieHours ?? SOL_DEFAULT_HOURS)],
    currentSolOverrides: state.solstudieOverrides
      ? {
          defaultExistingHeightM: state.solstudieOverrides.defaultExistingHeightM,
          buildingHeightById: { ...state.solstudieOverrides.buildingHeightById },
          demolishedBuildingIds: [...state.solstudieOverrides.demolishedBuildingIds],
        }
      : {
          defaultExistingHeightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
          buildingHeightById: {},
          demolishedBuildingIds: [],
        },
    currentSectionLines: state.sectionLines
      ? state.sectionLines.map((l) => ({
          ...l,
          a: [l.a[0], l.a[1]],
          b: [l.b[0], l.b[1]],
        }))
      : [],
    currentActiveSectionId: state.activeSectionId ?? null,
    currentPhysicalModelConfig: createDefaultPhysicalModelConfig(state.physicalModelConfig),
  };

  let disposed = false;
  let rafId: number | null = null;
  let volController: VolumeSceneController | null = null;
  let physicalModelHandle: PhysicalModelViewHandle | null = null;
  let resizeHandler: (() => void) | null = null;
  let subViewAbort: AbortController | null = null;
  let panelCollapseObserver: MutationObserver | null = null;

  const bindCardClearance = (card: HTMLElement, onPanelToggled?: () => void): void => {
    if (panelCollapseObserver) {
      panelCollapseObserver.disconnect();
      panelCollapseObserver = null;
    }
    const workspaceEl = stageEl.parentElement;
    const apply = (): void => {
      const collapsed = workspaceEl?.classList.contains('is-panel-collapsed') ?? false;
      card.style.paddingLeft = railEl.childElementCount > 0 ? '68px' : '0px';
      card.style.paddingRight =
        !collapsed && panelEl.childElementCount > 0 ? 'calc(var(--pv-panel-w) + 28px)' : '0px';
    };
    apply();
    if (workspaceEl) {
      panelCollapseObserver = new MutationObserver(() => {
        if (disposed) return;
        apply();
        onPanelToggled?.();
      });
      panelCollapseObserver.observe(workspaceEl, { attributes: true, attributeFilter: ['class'] });
    }
  };

  const disposeActiveSubView = (): void => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
    if (panelCollapseObserver) {
      panelCollapseObserver.disconnect();
      panelCollapseObserver = null;
    }
    if (subViewAbort) {
      subViewAbort.abort();
      subViewAbort = null;
    }
    if (volController) {
      volController.dispose();
      volController = null;
    }
    if (physicalModelHandle) {
      physicalModelHandle.dispose();
      physicalModelHandle = null;
    }
  };

  const renderActiveTab = (): void => {
    disposeActiveSubView();

    const { project, metadata } = buildPlanProjectForSheet(state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(state.grundkartaDoc, state.grundkartaLayers);
    const baseName = (state.planFileName ?? 'plan').replace(/\.gpkg$/i, '');

    const tabStrip = buildTabStrip(session.activeTab, (nextTab) => {
      session.activeTab = nextTab;
      callbacks.onTabChanged?.(nextTab);
      renderActiveTab();
    });

    const stageNodes: HTMLElement[] = [];
    if (state.feedback) {
      const banner = document.createElement('div');
      banner.className =
        state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
      banner.textContent = state.feedback.message;
      stageNodes.push(banner);
    }
    stageNodes.push(tabStrip);
    const guidanceBanner = buildEmptyGuidanceBanner(state, callbacks, project, session.activeTab);

    if (session.activeTab === 'fysisk_modell') {
      physicalModelHandle = renderPhysicalModelView({
        stageEl,
        railEl,
        panelEl,
        stageNodesPrefix: stageNodes,
        emptyGuidanceBanner: guidanceBanner,
        project,
        metadata,
        gkItems,
        baseName,
        config: session.currentPhysicalModelConfig,
        solOverrides: session.currentSolOverrides,
        bindCardClearance,
        onConfigChanged: (nextCfg) => {
          session.currentPhysicalModelConfig = nextCfg;
          callbacks.onPhysicalModelConfigChanged?.(nextCfg);
        },
        onSolOverridesChanged: (nextSol) => {
          session.currentSolOverrides = {
            defaultExistingHeightM: nextSol.defaultExistingHeightM,
            buildingHeightById: { ...nextSol.buildingHeightById },
            demolishedBuildingIds: [...nextSol.demolishedBuildingIds],
          };
          callbacks.onSolstudieOverridesChanged?.(session.currentSolOverrides);
        },
        onFeedback: (fb) => callbacks.onFeedback(fb),
      });
      return;
    }

    subViewAbort = new AbortController();
    const { signal } = subViewAbort;

    const ctx: BladTabContext = {
      railEl,
      stageEl,
      panelEl,
      state,
      callbacks,
      session,
      project,
      metadata,
      gkItems,
      baseName,
      stageNodes,
      guidanceBanner,
      signal,
      isDisposed: () => disposed,
      bindCardClearance,
      scheduleRaf: (cb) => {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          cb();
        });
      },
      setResizeHandler: (handler) => {
        if (resizeHandler) {
          window.removeEventListener('resize', resizeHandler);
        }
        resizeHandler = handler;
        window.addEventListener('resize', handler);
      },
      setVolumeController: (ctl) => {
        volController = ctl;
      },
      resolveSectionLinesForProject: (proj) => resolveSessionSectionLines(session, proj),
    };

    if (session.activeTab === 'plankarta') {
      renderPlankartaTab(ctx);
      return;
    }
    if (session.activeTab === 'illustrationsplan') {
      renderIllustrationsplanTab(ctx);
      return;
    }
    if (session.activeTab === 'volymstudie') {
      renderVolymstudieTab(ctx);
      return;
    }
    if (session.activeTab === 'solstudie') {
      renderSolstudieTab(ctx);
      return;
    }
    renderSektionerTab(ctx);
  };

  renderActiveTab();

  return () => {
    disposed = true;
    disposeActiveSubView();
  };
}
