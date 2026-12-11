import {
  BoverketCatalog,
  createDefaultPhysicalModelConfig,
  createDefaultStudioDocument,
  defaultProfileForKommun,
  findKommun,
  gpkgLayersToEngineLayers,
  type PlanTemplateId,
} from '../../engine';
import {
  createDefaultExtraLayerToggles,
  saveGrundkartaCache,
  savePlanDraft,
  saveSolstudieOverrides,
} from '../../io/draftStore';
import { getDocumentCrsString } from '../../io/gpkg';
import {
  chooseMapFitScale,
  computePlanBounds,
  computeRobustGrundkartaBounds,
} from '../../render/mapView';
import { I18N_SV } from '../i18n-sv';
import {
  buildFeaturePropsFromLegendItem,
  createDefaultStarterLegend,
  derivePlanLegendFromLayers,
  legendSignature,
} from '../legend/planLegend';
import { renderStep1Underlag } from '../steps/step1Underlag';
import {
  createDefaultLegendBrowserUiState,
  renderStep2Teckenforklaring,
} from '../steps/step2Teckenforklaring';
import { renderStep2Rita } from '../steps/step2Rita';
import { buildGrundkartaItemsForSheet } from '../steps/step4Blad';
import { emptyPlanLayersMap } from './helpers';
import { removeLegendItemAndCleanup, updateLegendItemAndPropagate } from './legendSync';
import { computeAllPlanGeometryBounds, mergeDerivedLegendItems } from './planLifecycle';
import type { AppHost } from './types';

export function mountStep1Underlag(
  host: AppHost,
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
): () => void {
  const step1Callbacks: Parameters<typeof renderStep1Underlag>[4] & {
    onOpenAbout?: () => void;
  } = {
    onAutoFitApplied: () => {
      host.pendingAutoFitGrundkarta = false;
    },
    onToggleDetailCollapsed: (collapsed) => {
      host.state.isUnderlagDetailCollapsed = collapsed;
    },
    shouldConfirmUnsavedFileChanges: () =>
      host.state.planDoc !== null && host.state.hasUnsavedFileChanges,
    onConfirmUnsavedBeforeOpen: () =>
      host.ensureUnsavedChangesHandled('öppna en annan plan'),
    onCreateNewPlan: (templateId?: PlanTemplateId) => {
      host.requestCreateNewPlan(templateId);
    },
    onPlanLoaded: (doc, fileName, rawBytes, opts) => {
      host.state.planDoc = doc;
      host.state.planFileName = fileName;
      host.state.focusedIssue = null;
      host.state.isPlanMetaModalOpen = false;
      host.state.pendingDraft = null;
      const crs = getDocumentCrsString(doc);
      if (crs) host.state.crs = crs;

      const loadedLayers = gpkgLayersToEngineLayers(doc.layers);
      const bounds = computePlanBounds(loadedLayers);
      if (bounds) {
        const cx = 0.5 * (bounds[0] + bounds[2]);
        const cy = 0.5 * (bounds[1] + bounds[3]);
        host.state.viewCenter = { e: cx, n: cy };
        host.state.viewOrigin = { e: cx, n: cy };
        host.state.cursorCoord = { n: cy, e: cx };
        host.state.scaleDenominator = chooseMapFitScale(
          Math.max(40, bounds[2] - bounds[0]),
          Math.max(40, bounds[3] - bounds[1]),
          220,
          150,
        );
      } else if (host.state.grundkartaDoc) {
        const gkItems = buildGrundkartaItemsForSheet(
          host.state.grundkartaDoc,
          host.state.grundkartaLayers,
        );
        const robust = computeRobustGrundkartaBounds(gkItems);
        if (robust) {
          const [minX, minY, maxX, maxY] = robust.bounds;
          const cx = 0.5 * (minX + maxX);
          const cy = 0.5 * (minY + maxY);
          host.state.viewCenter = { e: cx, n: cy };
          host.state.viewOrigin = { e: cx, n: cy };
          host.state.cursorCoord = { n: cy, e: cx };
          host.state.scaleDenominator = chooseMapFitScale(maxX - minX, maxY - minY, 230, 140);
          host.pendingAutoFitGrundkarta = true;
        }
      }
      host.rebuildControllerFromPlanDoc(doc);
      host.state.planLegend = derivePlanLegendFromLayers(
        loadedLayers,
        BoverketCatalog.load(),
      );
      host.state.extraLayerToggles = createDefaultExtraLayerToggles();
      host.state.legendBrowserUi = createDefaultLegendBrowserUiState();
      host.state.activeLegendItemId = null;
      host.state.labelPositions = {};
      host.state.sectionLines = [];
      host.state.activeSectionId = null;
      host.state.planbeskrivningState = null;
      host.state.solstudieMode = 'matrix';
      host.state.solstudieSunHoursDate = '2027-06-21';
      host.state.physicalModelConfig = createDefaultPhysicalModelConfig();
      host.state.sheetDisplayOptions = {};
      host.state.illustrationStudio = createDefaultStudioDocument(
        host.state.planMetadata.plannamn,
      );
      host.state.illustrationStyleId = host.state.illustrationStudio.studioStyleId;
      host.autosaveFileHandle = null;
      const loadedKod = host.state.planMetadata?.kommunkod ?? null;
      host.state.sheetConfig = {
        ...host.state.sheetConfig,
        profileId: defaultProfileForKommun(loadedKod),
      };
      host.state.kommunDialog = findKommun(loadedKod) ? null : { mode: 'complete' };

      host.state.hasUnsavedFileChanges = Boolean(opts?.fromImport);
      host.state.fileSavedAt = null;
      host.state.draftSavedAt = null;
      host.state.feedback = {
        kind: 'ok',
        message: `${I18N_SV.step1.projectLoaded}: ${fileName}`,
        step: 1,
      };
      void savePlanDraft(host.buildDraftRecord(rawBytes, fileName)).then((ok) => {
        if (ok) {
          host.state.draftSavedAt = Date.now();
          host.updateStatusSaveState();
        }
      });
      host.render();
    },
    onPlanSaved: (fileName, savedBytes) => {
      host.state.planFileName = fileName;
      host.state.hasUnsavedFileChanges = false;
      host.state.fileSavedAt = Date.now();
      host.updateStatusSaveState();
      void savePlanDraft(host.buildDraftRecord(savedBytes, fileName)).then((ok) => {
        if (ok) {
          host.state.draftSavedAt = Date.now();
          host.updateStatusSaveState();
        }
      });
      host.render();
    },
    onGrundkartaLoaded: (doc, fileName, rawBytes) => {
      host.state.grundkartaDoc = doc;
      host.state.grundkartaFileName = fileName;
      const existingUnderlayStates = host.state.grundkartaLayers.filter((l) => l.isCadUnderlay);
      host.state.grundkartaLayers = [
        ...existingUnderlayStates,
        ...host.buildGrundkartaLayerStates(doc),
      ];
      host.gkSnapDirty = true;
      host.cadController.setGrundkartaFeatures(host.collectGrundkartaFeatures());

      host.state.solstudieOverrides = {
        defaultExistingHeightM: host.state.solstudieOverrides.defaultExistingHeightM,
        buildingHeightById: {},
        demolishedBuildingIds: [],
      };
      void saveSolstudieOverrides(host.state.solstudieOverrides).catch(() => {});
      host.state.physicalModelConfig = {
        ...host.state.physicalModelConfig,
        buildingOverrides: {},
        engraveLayers: {},
      };
      for (const key of Array.from(host.state.collapsedGkGroups)) {
        if (!key.startsWith('underlay:')) {
          host.state.collapsedGkGroups.delete(key);
        }
      }

      if (
        host.state.grundkartaLayers.filter((l) => !l.isCadUnderlay && l.tableName === 'gk_ovrigt')
          .length > 8
      ) {
        host.state.collapsedGkGroups.add('ovrigt');
      }

      const planLayers = host.state.planDoc
        ? gpkgLayersToEngineLayers(host.state.planDoc.layers)
        : null;
      const planBounds = planLayers ? computeAllPlanGeometryBounds(planLayers) : null;
      const gkItems = buildGrundkartaItemsForSheet(doc, host.state.grundkartaLayers);
      const robust = computeRobustGrundkartaBounds(gkItems);
      host.relocatePlanDialog = null;

      if (!planBounds) {
        host.state.focusedIssue = null;
        if (robust) {
          const [minX, minY, maxX, maxY] = robust.bounds;
          const cx = 0.5 * (minX + maxX);
          const cy = 0.5 * (minY + maxY);
          host.state.viewCenter = { e: cx, n: cy };
          host.state.viewOrigin = { e: cx, n: cy };
          host.state.cursorCoord = { n: cy, e: cx };
          host.state.scaleDenominator = chooseMapFitScale(maxX - minX, maxY - minY, 230, 140);
          host.pendingAutoFitGrundkarta = true;
        }
      } else if (robust) {
        const planE = 0.5 * (planBounds[0] + planBounds[2]);
        const planN = 0.5 * (planBounds[1] + planBounds[3]);
        const gkE = 0.5 * (robust.bounds[0] + robust.bounds[2]);
        const gkN = 0.5 * (robust.bounds[1] + robust.bounds[3]);
        const distM = Math.hypot(gkE - planE, gkN - planN);
        if (distM > 2000) {
          host.relocatePlanDialog = {
            planCenter: [planE, planN],
            gkCenter: [gkE, gkN],
            distM,
            gkBounds: robust.bounds,
          };
        }
      }

      host.state.feedback = {
        kind: 'ok',
        message: `${I18N_SV.step1.grundkartaLoaded}: ${fileName}`,
        step: 1,
      };
      void saveGrundkartaCache({
        grundkartaGpkgBytes: rawBytes,
        fileName,
        layerVisibility: Object.fromEntries(
          host.state.grundkartaLayers
            .filter((l) => !l.isCadUnderlay)
            .map((l) => [
              l.sourceDxfLayer !== undefined
                ? `${l.tableName}:${l.sourceDxfLayer}`
                : l.tableName,
              l.visible,
            ]),
        ),
        savedAt: new Date().toISOString(),
      });
      host.render();
    },
    onCadUnderlayAdded: (doc, fileName) => {
      host.addCadUnderlayDoc(doc, fileName);
    },
    onRemoveCadUnderlay: (fileName) => {
      host.removeCadUnderlay(fileName);
    },
    onFeedback: (feedback) => {
      host.state.feedback = feedback ? { ...feedback, step: 1 } : null;
      host.render();
    },
    onViewChanged: (centerE, centerN, scaleDenominator) => {
      host.state.viewCenter = { e: centerE, n: centerN };
      host.state.scaleDenominator = scaleDenominator;
      host.updateStatusScale(scaleDenominator);
    },
    onCrsChanged: (crs) => {
      host.applyCrsChange(crs);
      host.render();
    },
    onMetadataChanged: (patch) => {
      host.applyMetadataPatch(patch);
      host.markUnsavedFileChanges();
      host.scheduleDraftSave();
    },
    onProfileChanged: (profileId) => {
      host.state.sheetConfig = { ...host.state.sheetConfig, profileId };
      host.markUnsavedFileChanges();
      host.scheduleDraftSave();
      host.render();
    },
    onOpenPlanMetadataModal: () => {
      host.state.isPlanMetaModalOpen = true;
      host.state.isHelpModalOpen = false;
      host.state.isOmModalOpen = false;
      host.render();
    },
    onCursorMoved: (n, e) => {
      host.updateStatusCoords(n, e);
    },
    onGrundkartaLayersChanged: () => {
      host.gkSnapDirty = true;
      host.cadController.setGrundkartaFeatures(host.collectGrundkartaFeatures());
      if (host.state.cadUnderlays.length > 0) {
        void host.persistCadUnderlaysCache();
      }
    },
    onStartTaraChallenge: () => {
      host.openTaraIntro();
    },
    onOpenAbout: () => {
      host.state.isOmModalOpen = true;
      host.state.isHelpModalOpen = false;
      host.render();
    },
  };
  return renderStep1Underlag(
    railEl,
    stageEl,
    panelEl,
    {
      planDoc: host.state.planDoc,
      planFileName: host.state.planFileName,
      grundkartaDoc: host.state.grundkartaDoc,
      grundkartaFileName: host.state.grundkartaFileName,
      cadUnderlays: host.state.cadUnderlays,
      grundkartaLayers: host.state.grundkartaLayers,
      collapsedGkGroups: host.state.collapsedGkGroups,
      viewCenter: host.state.viewCenter,
      viewOrigin: host.state.viewOrigin,
      scaleDenominator: host.state.scaleDenominator,
      crs: host.state.crs,
      catalog: BoverketCatalog.load(),
      profileId: host.state.sheetConfig.profileId,
      autoFitGrundkarta: host.pendingAutoFitGrundkarta,
      isDetailCollapsed: host.state.isUnderlagDetailCollapsed,
      collapsedPanelSections: host.state.collapsedPanelSections,
      planMetadata: host.state.planMetadata,
      feedback: host.feedbackForStep(1),
    },
    step1Callbacks,
  );
}

export function mountStep2Teckenforklaring(
  host: AppHost,
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
): () => void {
  const planLayers = host.state.planDoc
    ? gpkgLayersToEngineLayers(host.state.planDoc.layers)
    : emptyPlanLayersMap();
  return renderStep2Teckenforklaring(
    railEl,
    stageEl,
    panelEl,
    {
      planLegend: host.state.planLegend,
      planLayers,
      profileId: host.state.sheetConfig.profileId,
      hasPlan: host.state.planDoc !== null,
      extraLayerToggles: host.state.extraLayerToggles,
      feedback: host.feedbackForStep(2),
      uiState: host.state.legendBrowserUi,
    },
    {
      onExtraLayerTogglesChanged: (next) => {
        host.state.extraLayerToggles = { ...next };
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onAddLegendItem: (item) => {
        host.state.planLegend = [...host.state.planLegend, item];
        if (item.isPlanWide && item.targetLayer === 'administrativ_bestammelse') {
          const props = buildFeaturePropsFromLegendItem(item);
          host.cadController.recordMutation(`Lägg till ${item.beteckning || 'administrativ bestämmelse'}`, () => {
            host.cadController.graph.addAdminFeature(props, null);
            return true;
          });
          if (host.state.planDoc) {
            host.syncControllerToPlanDoc();
          }
        }
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
        host.render();
      },
      onUpdateLegendItem: (id, updated) => {
        updateLegendItemAndPropagate(host, id, updated);
      },
      onRemoveLegendItem: (id, opts) => {
        removeLegendItemAndCleanup(host, id, opts);
      },
      onAddStarterLegend: () => {
        const starters = createDefaultStarterLegend(BoverketCatalog.load());
        const existing = new Set(host.state.planLegend.map((i) => legendSignature(i)));
        const added = starters.filter((s) => !existing.has(legendSignature(s)));
        if (added.length > 0) {
          host.state.planLegend = [...host.state.planLegend, ...added];
          host.markUnsavedFileChanges();
          host.scheduleDraftSave();
        }
        host.render();
      },
      onGoToRita: () => {
        host.navigateToStep(3);
      },
      onCreateNewPlan: (templateId?: PlanTemplateId) => {
        host.requestCreateNewPlan(templateId);
      },
    },
  );
}

export function mountStep3Rita(
  host: AppHost,
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
): () => void {
  if (host.gkSnapDirty) {
    host.gkSnapDirty = false;
    host.cadController.setGrundkartaFeatures(host.collectGrundkartaFeatures());
  }
  const gkItems = host.buildCombinedCadRenderItems(true);
  return renderStep2Rita(
    railEl,
    stageEl,
    panelEl,
    {
      controller: host.cadController,
      metadata: host.state.planMetadata,
      planFileName: host.state.planFileName,
      grundkartaLayers: gkItems,
      grundkartaLayerStates: host.state.grundkartaLayers,
      collapsedGkGroups: host.state.collapsedGkGroups,
      collapsedPanelSections: host.state.collapsedPanelSections,
      planLegend: host.state.planLegend,
      activeLegendItemId: host.state.activeLegendItemId,
      extraLayerToggles: host.state.extraLayerToggles,
      labelPositions: host.state.labelPositions,
      viewCenter: host.state.viewCenter,
      viewOrigin: host.state.viewOrigin,
      scaleDenominator: host.state.scaleDenominator,
      crs: host.state.crs,
      profileId: host.state.sheetConfig.profileId,
      highlightPoint:
        host.state.focusedIssue &&
        host.state.focusedIssue.x !== null &&
        host.state.focusedIssue.y !== null
          ? {
              x: host.state.focusedIssue.x,
              y: host.state.focusedIssue.y,
              severity:
                host.state.focusedIssue.severity === 'ERROR'
                  ? 'error'
                  : host.state.focusedIssue.severity === 'WARNING'
                    ? 'warning'
                    : 'info',
            }
          : null,
      hasFocusedIssue: host.state.focusedIssue !== null,
      feedback: host.feedbackForStep(3),
      isModalOpen: () =>
        host.state.isOmModalOpen ||
        host.state.isHelpModalOpen ||
        host.state.isPlanMetaModalOpen ||
        host.state.kommunDialog !== null ||
        host.unsavedConfirmState !== null ||
        host.relocatePlanDialog !== null ||
        host.taraModal !== null,
    },
    {
      onGraphMutated: () => {
        const curRev = host.cadController.getGraphRevision();
        const didMutate = curRev !== host.controllerSyncedRev;
        host.controllerSyncedRev = curRev;
        host.state.focusedIssue = null;
        const layers = host.syncControllerToPlanDoc();
        mergeDerivedLegendItems(host, layers);
        if (didMutate) {
          host.markUnsavedFileChanges();
        }
        host.scheduleDraftSave();
        host.evaluateTaraChallengeProgress();
        return layers;
      },
      onMetadataChanged: (patch) => {
        host.applyMetadataPatch(patch);
        host.syncControllerToPlanDoc();
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onNewPlan: () => {
        host.requestCreateNewPlan();
      },
      onSavePlan: async () => {
        await host.saveCurrentPlan();
      },
      onCrsChanged: (crs) => {
        host.applyCrsChange(crs);
        host.render();
      },
      onViewChanged: (centerE, centerN, scaleDenominator) => {
        host.state.viewCenter = { e: centerE, n: centerN };
        host.state.scaleDenominator = scaleDenominator;
        host.updateStatusScale(scaleDenominator);
      },
      onCursorMoved: (n, e) => {
        host.updateStatusCoords(n, e);
      },
      getLatestLayers: () =>
        host.state.planDoc
          ? gpkgLayersToEngineLayers(host.state.planDoc.layers)
          : emptyPlanLayersMap(),
      onGrundkartaLayersChanged: () => {
        host.gkSnapDirty = false;
        host.cadController.setGrundkartaFeatures(host.collectGrundkartaFeatures());
        if (host.state.cadUnderlays.length > 0) {
          void host.persistCadUnderlaysCache();
        }
      },
      onRemoveCadUnderlay: (fileName) => {
        host.removeCadUnderlay(fileName);
      },
      onAddCadUnderlay: () => host.promptAddCadUnderlay(),
      onSelectLegendItem: (id) => {
        host.state.activeLegendItemId = id;
      },
      onAddStarterLegend: () => {
        const starters = createDefaultStarterLegend(BoverketCatalog.load());
        const existing = new Set(host.state.planLegend.map((i) => legendSignature(i)));
        const added = starters.filter((s) => !existing.has(legendSignature(s)));
        if (added.length > 0) {
          host.state.planLegend = [...host.state.planLegend, ...added];
          host.markUnsavedFileChanges();
          host.scheduleDraftSave();
        }
        host.render();
      },
      onOpenTeckenforklaring: () => {
        host.navigateToStep(2);
      },
      onOpenUnderlag: () => {
        host.navigateToStep(1);
      },
      onLabelPositionsChanged: (next) => {
        host.state.labelPositions = { ...next };
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
    },
  );
}
