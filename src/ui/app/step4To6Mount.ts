import { gpkgLayersToEngineLayers, PlanarGraph } from '../../engine';
import { savePlanDraft, saveSolstudieOverrides } from '../../io/draftStore';
import { syncEngineLayersToGpkgDoc } from '../../io/gpkg';
import { I18N_SV } from '../i18n-sv';
import { isMetadataIssue, renderStep3Granska } from '../steps/step3Granska';
import { buildGrundkartaItemsForSheet, renderStep4Blad } from '../steps/step4Blad';
import { renderStep5Leverera } from '../steps/step5Leverera';
import { legacyIllustrationStyleId } from './exportHooks';
import { emptyPlanLayersMap } from './helpers';
import { mergeDerivedLegendItems, selectIssueObjectInController } from './planLifecycle';
import type { AppHost, StepId } from './types';

export function mountStep4Granska(
  host: AppHost,
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
): () => void {
  const planLayers = host.state.planDoc
    ? gpkgLayersToEngineLayers(host.state.planDoc.layers)
    : emptyPlanLayersMap();
  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );
  return renderStep3Granska(
    railEl,
    stageEl,
    panelEl,
    {
      planLayers,
      grundkartaLayers: gkItems,
      grundkartaDoc: host.state.grundkartaDoc,
      planFileName: host.state.planFileName,
      planMetadata: host.state.planMetadata,
      crs: host.state.crs,
      profileId: host.state.sheetConfig.profileId,
      viewCenter: host.state.viewCenter,
      viewOrigin: host.state.viewOrigin,
      scaleDenominator: host.state.scaleDenominator,
      focusedIssue: host.state.focusedIssue,
      labelPositions: host.state.labelPositions,
      collapsedPanelSections: host.state.collapsedPanelSections,
      feedback: host.feedbackForStep(4),
    },
    {
      onFocusIssue: (issue) => {
        host.state.focusedIssue = issue;
        if (!isMetadataIssue(issue) && issue.x !== null && issue.y !== null) {
          host.state.viewCenter = { e: issue.x, n: issue.y };
          host.updateStatusCoords(issue.y, issue.x);
        }
      },
      onUpdateMetadata: (patch) => {
        host.applyMetadataPatch(patch);
        const hasPlanomradeFace = Array.from(host.cadController.graph.faces.values()).some(
          (f) => f.layer === 'planomrade',
        );
        if (hasPlanomradeFace) {
          host.syncControllerToPlanDoc();
        }
        if (host.state.focusedIssue && isMetadataIssue(host.state.focusedIssue)) {
          host.state.focusedIssue = null;
        }
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
        host.render();
      },
      onGoToTeckenforklaring: () => {
        host.navigateToStep(2);
      },
      onOpenInEditor: (issue) => {
        host.state.focusedIssue = issue;
        selectIssueObjectInController(host, issue);
        host.navigateToStep(3);
      },
      onGoToBlad: () => {
        host.navigateToStep(5);
      },
      onRevalidate: () => {
        host.render();
      },
      onFeedback: (feedback) => {
        host.state.feedback = feedback ? { ...feedback, step: 4 } : null;
      },
      onApplyRepairedProject: (project, result) => {
        host.cadController.recordMutation('Auto-laga topologi', () => {
          const rebuilt = PlanarGraph.buildFromPlanProject(project);
          host.cadController.graph.restoreSnapshot(rebuilt.snapshot());
          return true;
        });
        host.cadController.setSelection(null);
        host.state.focusedIssue = null;
        host.state.planDoc = syncEngineLayersToGpkgDoc(
          host.state.planDoc,
          project.layers,
          host.state.crs,
        );
        mergeDerivedLegendItems(host, project.layers);
        const totalChanges =
          result.snappedNodes +
          result.clippedOverlaps +
          result.filledGaps +
          result.removedSlivers;
        const summaryMsg =
          totalChanges > 0
            ? `${I18N_SV.step3.autoRepairSuccessPrefix}${result.snappedNodes} snappade noder, ${result.clippedOverlaps} klippta överlapp, ${result.filledGaps} fyllda luckor, ${result.removedSlivers} borttagna rester.`
            : I18N_SV.step3.autoRepairNoChanges;
        host.state.feedback = { kind: 'ok', message: summaryMsg, step: 4 };
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
        host.render();
      },
    },
  );
}

export function mountStep5Blad(
  host: AppHost,
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
): () => void {
  return renderStep4Blad(
    railEl,
    stageEl,
    panelEl,
    {
      planDoc: host.state.planDoc,
      planFileName: host.state.planFileName,
      grundkartaDoc: host.state.grundkartaDoc,
      grundkartaLayers: host.state.grundkartaLayers,
      sheetConfig: host.state.sheetConfig,
      displayOptions: host.state.sheetDisplayOptions,
      extraLayerToggles: host.state.extraLayerToggles,
      collapsedPanelSections: host.state.collapsedPanelSections,
      labelPositions: host.state.labelPositions,
      feedback: host.feedbackForStep(5),
      activeTab: host.state.step4Tab,
      illustrationStyleId: host.state.illustrationStyleId,
      illustrationStudio: host.state.illustrationStudio,
      volumeStyleId: host.state.volumeStyleId,
      volumeCameraPreset: host.state.volumeCameraPreset,
      solstudieDates: host.state.solstudieDates,
      solstudieHours: host.state.solstudieHours,
      solstudieOverrides: host.state.solstudieOverrides,
      solstudieMode: host.state.solstudieMode,
      solstudieSunHoursDate: host.state.solstudieSunHoursDate,
      sectionLines: host.state.sectionLines,
      activeSectionId: host.state.activeSectionId,
      physicalModelConfig: host.state.physicalModelConfig,
    },
    {
      onPhysicalModelConfigChanged: (cfg) => {
        host.state.physicalModelConfig = cfg;
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onSectionLinesChanged: (lines, activeId) => {
        host.state.sectionLines = lines;
        host.state.activeSectionId = activeId;
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onSheetConfigChanged: (next) => {
        host.state.sheetConfig = next;
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onMetadataChanged: (patch) => {
        host.applyMetadataPatch(patch);
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onDisplayOptionsChanged: (patch) => {
        host.state.sheetDisplayOptions = {
          ...host.state.sheetDisplayOptions,
          ...patch,
        };
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onFeedback: (feedback) => {
        host.state.feedback = feedback ? { ...feedback, step: 5 } : null;
        host.render();
      },
      onTabChanged: (tab) => {
        host.state.step4Tab = tab;
      },
      onIllustrationStyleChanged: (sid) => {
        host.state.illustrationStyleId = sid;
        host.state.illustrationStudio = {
          ...host.state.illustrationStudio,
          studioStyleId: sid,
        };
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onIllustrationStudioChanged: (nextStudio) => {
        host.state.illustrationStudio = nextStudio;
        host.state.illustrationStyleId = nextStudio.studioStyleId;
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onVolumeStyleChanged: (sid) => {
        host.state.volumeStyleId = sid;
      },
      onVolumeCameraChanged: (preset) => {
        host.state.volumeCameraPreset = preset;
      },
      onSolstudieDatesChanged: (dates) => {
        host.state.solstudieDates = [...dates];
      },
      onSolstudieHoursChanged: (hours) => {
        host.state.solstudieHours = [...hours];
      },
      onSolstudieOverridesChanged: (overrides) => {
        host.state.solstudieOverrides = {
          defaultExistingHeightM: overrides.defaultExistingHeightM,
          buildingHeightById: { ...overrides.buildingHeightById },
          demolishedBuildingIds: [...overrides.demolishedBuildingIds],
        };
        void saveSolstudieOverrides(host.state.solstudieOverrides).catch(() => {});
      },
      onSolstudieModeChanged: (mode) => {
        host.state.solstudieMode = mode;
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
      onSolstudieSunHoursDateChanged: (dateIso) => {
        host.state.solstudieSunHoursDate = dateIso;
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
    },
  );
}

export function mountStep6Leverera(
  host: AppHost,
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
): () => void {
  return renderStep5Leverera(
    railEl,
    stageEl,
    panelEl,
    {
      planDoc: host.state.planDoc,
      planFileName: host.state.planFileName,
      crs: host.state.crs,
      grundkartaDoc: host.state.grundkartaDoc,
      grundkartaFileName: host.state.grundkartaFileName,
      grundkartaLayers: host.state.grundkartaLayers,
      sheetConfig: host.state.sheetConfig,
      displayOptions: host.state.sheetDisplayOptions,
      illustrationStyleId: legacyIllustrationStyleId(host),
      illustrationStudio: host.state.illustrationStudio,
      volumeStyleId: host.state.volumeStyleId,
      solstudieDates: host.state.solstudieDates,
      solstudieHours: host.state.solstudieHours,
      solstudieOverrides: host.state.solstudieOverrides,
      labelPositions: host.state.labelPositions,
      sectionLines: host.state.sectionLines,
      activeSectionId: host.state.activeSectionId,
      planbeskrivningState: host.state.planbeskrivningState,
      feedback: host.feedbackForStep(6),
    },
    {
      onGoToGranska: () => {
        host.navigateToStep(4);
      },
      onGoToTeckenforklaring: () => {
        host.navigateToStep(2);
      },
      onGoToRita: () => {
        host.navigateToStep(3);
      },
      onGoToUnderlag: () => {
        host.navigateToStep(1);
      },
      onFeedback: (feedback) => {
        host.state.feedback = feedback ? { ...feedback, step: 6 } : null;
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
      },
      onPlanbeskrivningChanged: (next) => {
        host.state.planbeskrivningState = next;
        host.markUnsavedFileChanges();
        host.scheduleDraftSave();
      },
    },
  );
}

export function renderPlaceholderStep(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  stepNum: StepId,
): void {
  railEl.replaceChildren();
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  const stepInfo = I18N_SV.steps.find((s) => s.id === stepNum);
  const card = document.createElement('section');
  card.className = 'pv-card';
  const title = document.createElement('h2');
  title.className = 'pv-card-title';
  title.textContent = stepInfo
    ? stepInfo.fullLabel
    : `${I18N_SV.placeholderStep.headingPrefix}${stepNum}`;
  const body = document.createElement('p');
  body.className = 'pv-muted';
  body.textContent = I18N_SV.placeholderStep.body;
  card.append(title, body);
  stageEl.appendChild(card);
}
