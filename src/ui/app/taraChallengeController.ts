import {
  createDefaultPhysicalModelConfig,
  gpkgLayersToEngineLayers,
} from '../../engine';
import { createDefaultExtraLayerToggles } from '../../io/draftStore';
import { createEmptyPlanGpkg } from '../../io/gpkg';
import {
  computeTaraRecordMs,
  didBeatPreviousTaraTarget,
  evaluateTaraProgress,
  getBestHumanTimeMs,
  loadTaraLeaderboard,
  saveTaraRun,
  type TaraProgressState,
} from '../game/taraChallenge';
import {
  createTaraGrundkartaDoc,
  createTaraPlanMetadata,
  createTaraStarterGraph,
  TARA_CRS,
  TARA_INITIAL_SCALE,
  TARA_VIEW_CENTER,
} from '../game/taraScene';
import { createDefaultLegendBrowserUiState } from '../steps/step2Teckenforklaring';
import { DrawController } from '../tools/drawController';
import { emptyPlanLayersMap } from './helpers';
import type { AppHost, TaraAppSnapshot } from './types';

export function openTaraIntro(host: AppHost): void {
  host.state.isHelpModalOpen = false;
  host.state.isOmModalOpen = false;
  host.taraModal = 'intro';
  host.render();
}

function captureTaraSnapshot(host: AppHost): TaraAppSnapshot {
  if (host.state.planDoc) {
    host.syncControllerToPlanDoc();
  }
  return {
    activeStep: host.state.activeStep,
    step4Tab: host.state.step4Tab,
    planDoc: host.state.planDoc,
    planFileName: host.state.planFileName,
    planMetadata: { ...host.state.planMetadata },
    grundkartaDoc: host.state.grundkartaDoc,
    grundkartaFileName: host.state.grundkartaFileName,
    cadUnderlays: [...host.state.cadUnderlays],
    grundkartaLayers: host.state.grundkartaLayers.map((l) => ({ ...l })),
    collapsedGkGroups: new Set(host.state.collapsedGkGroups),
    viewCenter: { ...host.state.viewCenter },
    viewOrigin: { ...host.state.viewOrigin },
    cursorCoord: host.state.cursorCoord ? { ...host.state.cursorCoord } : null,
    scaleDenominator: host.state.scaleDenominator,
    crs: host.state.crs,
    sheetConfig: { ...host.state.sheetConfig },
    sheetDisplayOptions: { ...host.state.sheetDisplayOptions },
    focusedIssue: host.state.focusedIssue,
    draftSavedAt: host.state.draftSavedAt,
    fileSavedAt: host.state.fileSavedAt,
    hasUnsavedFileChanges: host.state.hasUnsavedFileChanges,
    planLegend: [...host.state.planLegend],
    legendBrowserUi: {
      ...host.state.legendBrowserUi,
      openGroups: new Set(host.state.legendBrowserUi.openGroups),
    },
    extraLayerToggles: { ...host.state.extraLayerToggles },
    activeLegendItemId: host.state.activeLegendItemId,
    labelPositions: { ...host.state.labelPositions },
    solstudieMode: host.state.solstudieMode,
    solstudieSunHoursDate: host.state.solstudieSunHoursDate,
    physicalModelConfig: host.state.physicalModelConfig,
    planbeskrivningState: host.state.planbeskrivningState,
    pendingDraft: host.state.pendingDraft,
    feedback: host.state.feedback ? { ...host.state.feedback } : null,
  };
}

export function stopTaraTimer(host: AppHost): void {
  if (host.taraTimerId !== null) {
    window.clearInterval(host.taraTimerId);
    host.taraTimerId = null;
  }
}

export function startTaraChallenge(host: AppHost): void {
  if (!host.taraPreSnapshot) {
    host.taraPreSnapshot = captureTaraSnapshot(host);
  }
  stopTaraTimer(host);

  const gkDoc = createTaraGrundkartaDoc();
  const meta = createTaraPlanMetadata();
  const planDoc = createEmptyPlanGpkg(TARA_CRS);

  host.state.crs = TARA_CRS;
  host.state.planMetadata = meta;
  host.state.planDoc = planDoc;
  host.state.planFileName = 'kv_soluret_ovning.gpkg';
  host.state.grundkartaDoc = gkDoc;
  host.state.grundkartaFileName = 'kv_soluret_grundkarta.gpkg';
  host.state.cadUnderlays = [];
  host.state.grundkartaLayers = host.buildGrundkartaLayerStates(gkDoc);
  host.state.collapsedGkGroups = new Set<string>();
  host.state.planLegend = [];
  host.state.legendBrowserUi = createDefaultLegendBrowserUiState();
  host.state.extraLayerToggles = createDefaultExtraLayerToggles();
  host.state.activeLegendItemId = null;
  host.state.labelPositions = {};
  host.state.solstudieMode = 'matrix';
  host.state.solstudieSunHoursDate = '2027-06-21';
  host.state.physicalModelConfig = createDefaultPhysicalModelConfig();
  host.state.planbeskrivningState = null;
  host.state.focusedIssue = null;
  host.state.pendingDraft = null;
  host.state.viewCenter = { ...TARA_VIEW_CENTER };
  host.state.viewOrigin = { ...TARA_VIEW_CENTER };
  host.state.cursorCoord = { n: TARA_VIEW_CENTER.n, e: TARA_VIEW_CENTER.e };
  host.state.scaleDenominator = TARA_INITIAL_SCALE;
  host.state.sheetConfig = {
    ...host.state.sheetConfig,
    profileId: 'stockholm_stil',
    autoScale: true,
  };
  host.state.activeStep = 2;
  host.state.step4Tab = 'plankarta';
  host.state.feedback = null;
  host.autosaveFileHandle = null;
  host.gkSnapDirty = false;

  host.cadController = new DrawController(
    createTaraStarterGraph(),
    host.collectGrundkartaFeatures(),
  );
  host.syncControllerToPlanDoc();

  const showTip = host.taraSession?.showTip ?? true;
  host.taraSession = {
    startedAtMs: performance.now(),
    showTip,
    hasVisitedStep4Valid: false,
    finished: null,
  };
  host.taraModal = null;

  host.taraTimerId = window.setInterval(() => {
    if (!host.taraSession || host.taraSession.finished) return;
    host.taraHudHandle?.updateTimer(performance.now() - host.taraSession.startedAtMs);
  }, 100);

  host.render();
}

export function evaluateTaraChallengeProgress(host: AppHost): TaraProgressState | null {
  const session = host.taraSession;
  if (!session) return null;

  const planLayers = host.state.planDoc
    ? gpkgLayersToEngineLayers(host.state.planDoc.layers)
    : emptyPlanLayersMap();
  const progress = evaluateTaraProgress({
    activeStep: host.state.activeStep,
    planLegend: host.state.planLegend,
    planLayers,
    crs: host.state.crs,
    prevHasVisitedStep4Valid: session.hasVisitedStep4Valid,
  });
  session.hasVisitedStep4Valid = progress.hasVisitedStep4Valid;

  if (progress.allDone && !session.finished) {
    stopTaraTimer(host);
    const playerTimeMs = Math.max(100, Math.round(performance.now() - session.startedAtMs));
    const existingBefore = loadTaraLeaderboard();
    const prevBest = getBestHumanTimeMs(existingBefore);
    const beatPreviousTara = didBeatPreviousTaraTarget(playerTimeMs, prevBest);
    const saved = saveTaraRun(playerTimeMs, 'Du');
    const bestAfter = getBestHumanTimeMs(saved.entries) ?? playerTimeMs;
    const taraTimeMs = computeTaraRecordMs(bestAfter);

    session.finished = {
      playerTimeMs,
      taraTimeMs,
      beatPreviousTara,
      latestRunId: saved.entry.id,
      entries: saved.entries,
    };
    host.taraModal = 'finish';
  }

  if (host.taraHudHandle) {
    host.taraHudHandle.updateProgress(progress, host.state.activeStep);
    const elapsed = session.finished
      ? session.finished.playerTimeMs
      : performance.now() - session.startedAtMs;
    host.taraHudHandle.updateTimer(elapsed);
  }

  return progress;
}

export function exitTaraChallenge(host: AppHost, keepPracticePlan: boolean): void {
  stopTaraTimer(host);
  const snap = host.taraPreSnapshot;
  host.taraSession = null;
  host.taraHudHandle = null;
  host.taraModal = null;
  host.taraPreSnapshot = null;

  if (keepPracticePlan) {
    host.autosaveFileHandle = null;
    host.state.activeStep = 5;
    host.render();
    return;
  }

  if (snap) {
    host.state.activeStep = snap.activeStep;
    host.state.step4Tab = snap.step4Tab;
    host.state.planDoc = snap.planDoc;
    host.state.planFileName = snap.planFileName;
    host.state.planMetadata = snap.planMetadata;
    host.state.grundkartaDoc = snap.grundkartaDoc;
    host.state.grundkartaFileName = snap.grundkartaFileName;
    host.state.cadUnderlays = snap.cadUnderlays;
    host.state.grundkartaLayers = snap.grundkartaLayers;
    host.state.collapsedGkGroups = snap.collapsedGkGroups;
    host.state.viewCenter = snap.viewCenter;
    host.state.viewOrigin = snap.viewOrigin;
    host.state.cursorCoord = snap.cursorCoord;
    host.state.scaleDenominator = snap.scaleDenominator;
    host.state.crs = snap.crs;
    host.state.sheetConfig = snap.sheetConfig;
    host.state.sheetDisplayOptions = snap.sheetDisplayOptions;
    host.state.focusedIssue = snap.focusedIssue;
    host.state.draftSavedAt = snap.draftSavedAt;
    host.state.fileSavedAt = snap.fileSavedAt;
    host.state.hasUnsavedFileChanges = snap.hasUnsavedFileChanges;
    host.state.planLegend = snap.planLegend;
    host.state.legendBrowserUi = snap.legendBrowserUi;
    host.state.extraLayerToggles = { ...snap.extraLayerToggles };
    host.state.activeLegendItemId = snap.activeLegendItemId;
    host.state.labelPositions = snap.labelPositions;
    host.state.solstudieMode = snap.solstudieMode;
    host.state.solstudieSunHoursDate = snap.solstudieSunHoursDate;
    host.state.physicalModelConfig = snap.physicalModelConfig;
    host.state.planbeskrivningState = snap.planbeskrivningState;
    host.state.pendingDraft = snap.pendingDraft;
    host.state.feedback = snap.feedback;
    host.gkSnapDirty = false;
    host.rebuildControllerFromPlanDoc(snap.planDoc);
    host.state.planMetadata = snap.planMetadata;
  }

  host.render();
}
