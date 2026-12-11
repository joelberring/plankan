import {
  formatera,
  PlanarGraph,
  type EngineFeature,
  type Kommun,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanTemplateId,
} from '../engine';
import type { PlanDraftRecord } from '../io/draftStore';
import type { GpkgDocument } from '../io/gpkg';
import type { GrundkartaLayerRenderItem } from '../render/mapView';
import {
  loadTaraLeaderboard,
  renameTaraLeaderboardEntry,
  type TaraProgressState,
} from './game/taraChallenge';
import {
  createTaraHudBar,
  renderTaraFinishModal,
  renderTaraIntroModal,
} from './game/taraUi';
import { I18N_SV } from './i18n-sv';
import { renderHelpModal } from './panels/helpModal';
import type { GrundkartaLayerState } from './panels/layerPanel';
import { DrawController } from './tools/drawController';
import { installGlobalTooltip, type TooltipController } from './tooltip';
import {
  renderAboutModal,
  renderDraftRecoveryBanner,
  renderRelocatePlanModal,
  renderUnsavedConfirmModal,
} from './app/dialogs';
import { installWindowHooks } from './app/exportHooks';
import {
  addCadUnderlayDoc as addCadUnderlayDocImpl,
  buildCombinedCadRenderItems as buildCombinedCadRenderItemsImpl,
  buildGrundkartaLayerStates as buildGrundkartaLayerStatesImpl,
  collectGrundkartaFeatures as collectGrundkartaFeaturesImpl,
  persistCadUnderlaysCache as persistCadUnderlaysCacheImpl,
  promptAddCadUnderlay as promptAddCadUnderlayImpl,
  removeCadUnderlay as removeCadUnderlayImpl,
} from './app/grundkartaLayers';
import { createInitialAppState } from './app/helpers';
import {
  buildDraftRecord as buildDraftRecordImpl,
  checkInitialDraft,
  confirmUnsavedFileChanges as confirmUnsavedFileChangesImpl,
  discardPendingDraft as discardPendingDraftImpl,
  ensureUnsavedChangesHandled as ensureUnsavedChangesHandledImpl,
  flushDraftSave,
  formatDraftStatusText as formatDraftStatusTextImpl,
  formatFileStatusText as formatFileStatusTextImpl,
  markUnsavedFileChanges as markUnsavedFileChangesImpl,
  requestCreateNewPlan as requestCreateNewPlanImpl,
  restorePendingDraft as restorePendingDraftImpl,
  restoreSolstudieOverrides,
  saveCurrentPlan as saveCurrentPlanImpl,
  scheduleDraftSave as scheduleDraftSaveImpl,
  syncAutosaveButtonLabel as syncAutosaveButtonLabelImpl,
  updateStatusSaveState as updateStatusSaveStateImpl,
} from './app/persistence';
import {
  applyCrsChange as applyCrsChangeImpl,
  applyMetadataPatch as applyMetadataPatchImpl,
  createNewPlanFromTemplate as createNewPlanFromTemplateImpl,
  hasControllerContent as hasControllerContentImpl,
  mergeDerivedLegendItems,
  rebuildControllerFromPlanDoc as rebuildControllerFromPlanDocImpl,
  relocatePlanToGrundkarta as relocatePlanToGrundkartaImpl,
  syncControllerToPlanDoc as syncControllerToPlanDocImpl,
} from './app/planLifecycle';
import { renderKommunDialog, renderPlanMetadataModal } from './app/planModals';
import { createHeaderBar, createStatusBar, populateHeaderActions } from './app/shellChrome';
import {
  mountStep1Underlag,
  mountStep2Teckenforklaring,
  mountStep3Rita,
} from './app/step1To3Mount';
import {
  mountStep4Granska,
  mountStep5Blad,
  mountStep6Leverera,
  renderPlaceholderStep,
} from './app/step4To6Mount';
import {
  evaluateTaraChallengeProgress as evaluateTaraChallengeProgressImpl,
  exitTaraChallenge as exitTaraChallengeImpl,
  openTaraIntro as openTaraIntroImpl,
  startTaraChallenge as startTaraChallengeImpl,
} from './app/taraChallengeController';
import type {
  AppHost,
  AppState,
  ExportPdfHookOptions,
  ExportSolstudiePdfHookOptions,
  StepId,
} from './app/types';

export type {
  AppState,
  ExportPdfHookOptions,
  ExportSolstudiePdfHookOptions,
  StepId,
};

const RITA_AUTO_COLLAPSE_WIDTH_PX = 1100;

export class PlanverktygetApp {
  private readonly root: HTMLElement;
  private state: AppState;
  private cadController: DrawController;
  private readonly handleKeyDownBound: (ev: KeyboardEvent) => void;
  private readonly handlePageHideBound: () => void;
  private readonly handleBeforeUnloadBound: (ev: BeforeUnloadEvent) => void;
  private readonly handleVisibilityChangeBound: () => void;
  private readonly handleDocPointerDownBound: (ev: PointerEvent) => void;
  private readonly handleResizeBound: () => void;
  private cleanupActiveStep: (() => void) | null = null;
  private lastRenderedStep: StepId | null = null;
  private panelAutoCollapsedInRita = false;
  private userExpandedPanelInNarrowRita = false;
  private activeShellEl: HTMLElement | null = null;
  private activeWorkspaceEl: HTMLElement | null = null;
  private activeSyncPanelToggleButton: (() => void) | null = null;
  private readonly tooltipCtrl: TooltipController;
  private readonly host: AppHost;

  constructor(root: HTMLElement) {
    this.root = root;
    this.tooltipCtrl = installGlobalTooltip(this.root);
    this.state = createInitialAppState();
    this.cadController = new DrawController(new PlanarGraph(), []);
    this.host = this.createHostAdapter();

    this.handleKeyDownBound = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        if (this.state.planDoc) {
          void this.saveCurrentPlan();
        }
        return;
      }
      if (ev.key === 'Escape') {
        if (this.state.isAutosavePopoverOpen) {
          this.state.isAutosavePopoverOpen = false;
          if (this.host.autosavePopoverEl) this.host.autosavePopoverEl.hidden = true;
          this.host.autosaveBtnEl?.setAttribute('aria-expanded', 'false');
        }
        if (this.host.unsavedConfirmState) {
          const pending = this.host.unsavedConfirmState;
          this.host.unsavedConfirmState = null;
          this.render();
          pending.resolve('cancel');
          return;
        }
        if (this.host.relocatePlanDialog) {
          this.host.relocatePlanDialog = null;
          this.render();
          return;
        }
        if (
          this.state.isHelpModalOpen ||
          this.state.isOmModalOpen ||
          this.state.isPlanMetaModalOpen ||
          this.host.taraModal === 'intro'
        ) {
          this.state.isHelpModalOpen = false;
          this.state.isOmModalOpen = false;
          this.state.isPlanMetaModalOpen = false;
          if (this.host.taraModal === 'intro') {
            this.host.taraModal = null;
          }
          this.render();
        }
      }
    };
    this.handlePageHideBound = () => {
      if (this.state.autosaveEnabled && this.host.draftSavePending && this.state.planDoc) {
        void flushDraftSave(this.host);
      }
    };
    this.handleBeforeUnloadBound = (ev: BeforeUnloadEvent) => {
      if (this.state.autosaveEnabled && this.host.draftSavePending && this.state.planDoc) {
        void flushDraftSave(this.host);
      }
      if (!this.host.taraSession && this.state.planDoc !== null && this.state.hasUnsavedFileChanges) {
        ev.preventDefault();
        ev.returnValue = '';
      }
    };
    this.handleVisibilityChangeBound = () => {
      if (
        document.visibilityState === 'hidden' &&
        this.state.autosaveEnabled &&
        this.host.draftSavePending &&
        this.state.planDoc
      ) {
        void flushDraftSave(this.host);
      }
    };
    this.handleDocPointerDownBound = (ev: PointerEvent) => {
      if (!this.state.isAutosavePopoverOpen || !this.host.autosavePopoverEl) return;
      const wrap = this.host.autosavePopoverEl.parentElement;
      if (ev.target instanceof Node && wrap && !wrap.contains(ev.target)) {
        this.state.isAutosavePopoverOpen = false;
        this.host.autosavePopoverEl.hidden = true;
        this.host.autosaveBtnEl?.setAttribute('aria-expanded', 'false');
      }
    };
    this.handleResizeBound = () => {
      this.handleWindowResizeForRitaPanel();
    };

    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('pagehide', this.handlePageHideBound);
    window.addEventListener('beforeunload', this.handleBeforeUnloadBound);
    document.addEventListener('visibilitychange', this.handleVisibilityChangeBound);
    window.addEventListener('pointerdown', this.handleDocPointerDownBound, true);
    window.addEventListener('resize', this.handleResizeBound);
    installWindowHooks(this.host);
    void restoreSolstudieOverrides(this.host);
    void checkInitialDraft(this.host);
    this.render();
  }

  private createHostAdapter(): AppHost {
    const getState = (): AppState => this.state;
    const getCad = (): DrawController => this.cadController;
    const setCad = (v: DrawController): void => {
      this.cadController = v;
    };
    const host: AppHost = {
      get state(): AppState {
        return getState();
      },
      get cadController(): DrawController {
        return getCad();
      },
      set cadController(v: DrawController) {
        setCad(v);
      },
      gkSnapDirty: false,
      controllerSyncedRev: 0,
      autosaveFileHandle: null,
      pendingAutoFitGrundkarta: false,
      unsavedConfirmState: null,
      relocatePlanDialog: null,
      draftSaveTimer: null,
      diskSaveTimer: null,
      draftSavePending: false,
      draftSavingInFlight: false,
      taraModal: null,
      taraSession: null,
      taraPreSnapshot: null,
      taraHudHandle: null,
      taraTimerId: null,
      coordNEl: null,
      coordEEl: null,
      scaleEl: null,
      savedEl: null,
      fileStateEl: null,
      autosavePopoverEl: null,
      autosaveBtnEl: null,
      brandProjectEl: null,
      render: (): void => this.render(),
      navigateToStep: (targetStep: StepId): void => this.navigateToStep(targetStep),
      updateStatusCoords: (n: number, e: number): void => this.updateStatusCoords(n, e),
      updateStatusScale: (scaleDenominator: number): void => this.updateStatusScale(scaleDenominator),
      updateStatusSaveState: (): void => updateStatusSaveStateImpl(host),
      markUnsavedFileChanges: (): void => markUnsavedFileChangesImpl(host),
      scheduleDraftSave: (): void => scheduleDraftSaveImpl(host),
      saveCurrentPlan: (opts): Promise<boolean> => this.saveCurrentPlan(opts),
      syncControllerToPlanDoc: (): PlanLayersMap => this.syncControllerToPlanDoc(),
      rebuildControllerFromPlanDoc: (doc: GpkgDocument | null): void =>
        this.rebuildControllerFromPlanDoc(doc),
      hasControllerContent: (): boolean => hasControllerContentImpl(host),
      applyMetadataPatch: (patch: Partial<PlanMetadata>): void =>
        applyMetadataPatchImpl(host, patch),
      applyCrsChange: (nextCrs: string, opts): void => applyCrsChangeImpl(host, nextCrs, opts),
      collectGrundkartaFeatures: (): EngineFeature[] => collectGrundkartaFeaturesImpl(host),
      buildCombinedCadRenderItems: (includeUnderlays?: boolean): GrundkartaLayerRenderItem[] =>
        buildCombinedCadRenderItemsImpl(host, includeUnderlays),
      buildGrundkartaLayerStates: (
        doc: GpkgDocument,
        savedVisibility?: Readonly<Record<string, boolean>>,
      ): GrundkartaLayerState[] => buildGrundkartaLayerStatesImpl(doc, savedVisibility),
      persistCadUnderlaysCache: (): Promise<void> => persistCadUnderlaysCacheImpl(host),
      addCadUnderlayDoc: (doc: GpkgDocument, fileName: string): void =>
        addCadUnderlayDocImpl(host, doc, fileName),
      removeCadUnderlay: (fileName: string): void => removeCadUnderlayImpl(host, fileName),
      promptAddCadUnderlay: (): Promise<void> => promptAddCadUnderlayImpl(host),
      evaluateTaraChallengeProgress: (): TaraProgressState | null =>
        evaluateTaraChallengeProgressImpl(host),
      openTaraIntro: (): void => openTaraIntroImpl(host),
      startTaraChallenge: (): void => startTaraChallengeImpl(host),
      exitTaraChallenge: (keepPracticePlan: boolean): void =>
        exitTaraChallengeImpl(host, keepPracticePlan),
      requestCreateNewPlan: (templateId?: PlanTemplateId): void =>
        requestCreateNewPlanImpl(host, templateId),
      ensureUnsavedChangesHandled: (actionLabel: string): Promise<boolean> =>
        ensureUnsavedChangesHandledImpl(host, actionLabel),
      createNewPlanFromTemplate: (choice: {
        readonly templateId: PlanTemplateId;
        readonly kommun: Kommun;
        readonly crs: string;
        readonly profileId: string;
        readonly plannamn: string;
        readonly startMode?: 'underlag' | 'rita';
      }): void => createNewPlanFromTemplateImpl(host, choice),
      relocatePlanToGrundkarta: (
        dx: number,
        dy: number,
        targetCenter: readonly [number, number],
      ): void => relocatePlanToGrundkartaImpl(host, dx, dy, targetCenter),
      restorePendingDraft: (): Promise<void> => restorePendingDraftImpl(host),
      discardPendingDraft: (): Promise<void> => discardPendingDraftImpl(host),
      buildDraftRecord: (
        planGpkgBytes: Uint8Array,
        fileName: string | null,
        savedAt?: string,
      ): PlanDraftRecord => buildDraftRecordImpl(host, planGpkgBytes, fileName, savedAt),
      formatDraftStatusText: (): string => formatDraftStatusTextImpl(host),
      formatFileStatusText: (): string => formatFileStatusTextImpl(host),
      syncAutosaveButtonLabel: (): void => syncAutosaveButtonLabelImpl(host),
      feedbackForStep: (step: StepId): { kind: 'ok' | 'err'; message: string } | null =>
        this.feedbackForStep(step),
    };
    return host;
  }

  public confirmUnsavedFileChanges(actionLabel: string): Promise<'save' | 'discard' | 'cancel'> {
    return confirmUnsavedFileChangesImpl(this.host, actionLabel);
  }

  private rebuildControllerFromPlanDoc(doc: GpkgDocument | null): void {
    rebuildControllerFromPlanDocImpl(this.host, doc);
  }

  private navigateToStep(targetStep: StepId): void {
    const prevStep = this.state.activeStep;
    if (this.cleanupActiveStep) {
      this.cleanupActiveStep();
      this.cleanupActiveStep = null;
    }
    if (prevStep === 3 && (this.state.planDoc !== null || hasControllerContentImpl(this.host))) {
      const layers = this.syncControllerToPlanDoc();
      mergeDerivedLegendItems(this.host, layers);
      scheduleDraftSaveImpl(this.host);
    }
    this.state.activeStep = targetStep;
    this.render();
  }

  private syncControllerToPlanDoc(): PlanLayersMap {
    return syncControllerToPlanDocImpl(this.host);
  }

  private async saveCurrentPlan(opts?: { readonly pickNewFile?: boolean }): Promise<boolean> {
    return saveCurrentPlanImpl(this.host, opts);
  }

  public destroy(): void {
    if (this.host.draftSaveTimer !== null) {
      window.clearTimeout(this.host.draftSaveTimer);
      this.host.draftSaveTimer = null;
    }
    if (this.host.diskSaveTimer !== null) {
      window.clearTimeout(this.host.diskSaveTimer);
      this.host.diskSaveTimer = null;
    }
    if (this.cleanupActiveStep) {
      this.cleanupActiveStep();
      this.cleanupActiveStep = null;
    }
    if (this.host.unsavedConfirmState) {
      const pending = this.host.unsavedConfirmState;
      this.host.unsavedConfirmState = null;
      pending.resolve('cancel');
    }
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('pagehide', this.handlePageHideBound);
    window.removeEventListener('beforeunload', this.handleBeforeUnloadBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityChangeBound);
    window.removeEventListener('pointerdown', this.handleDocPointerDownBound, true);
    window.removeEventListener('resize', this.handleResizeBound);
    this.activeShellEl = null;
    this.activeWorkspaceEl = null;
    this.activeSyncPanelToggleButton = null;
    this.tooltipCtrl.destroy();
  }

  private syncRitaPanelForStepTransition(): void {
    const prevStep = this.lastRenderedStep;
    const nextStep = this.state.activeStep;
    this.lastRenderedStep = nextStep;

    if (prevStep === 3 && nextStep !== 3) {
      if (this.panelAutoCollapsedInRita && this.state.isPanelCollapsed) {
        this.state.isPanelCollapsed = false;
      }
      this.panelAutoCollapsedInRita = false;
      this.userExpandedPanelInNarrowRita = false;
      return;
    }

    if (nextStep !== 3) return;
    if (prevStep !== 3) {
      this.userExpandedPanelInNarrowRita = false;
      this.panelAutoCollapsedInRita = false;
    }
    const isNarrow =
      typeof window !== 'undefined' && window.innerWidth <= RITA_AUTO_COLLAPSE_WIDTH_PX;
    if (isNarrow) {
      if (!this.state.isPanelCollapsed && !this.userExpandedPanelInNarrowRita) {
        this.state.isPanelCollapsed = true;
        this.panelAutoCollapsedInRita = true;
      }
    } else {
      this.userExpandedPanelInNarrowRita = false;
      if (this.panelAutoCollapsedInRita) {
        this.panelAutoCollapsedInRita = false;
        if (this.state.isPanelCollapsed) {
          this.state.isPanelCollapsed = false;
        }
      }
    }
  }

  private handleWindowResizeForRitaPanel(): void {
    if (this.state.activeStep !== 3 || typeof window === 'undefined') return;
    const isNarrow = window.innerWidth <= RITA_AUTO_COLLAPSE_WIDTH_PX;
    let changed = false;

    if (isNarrow) {
      if (!this.state.isPanelCollapsed && !this.userExpandedPanelInNarrowRita) {
        this.state.isPanelCollapsed = true;
        this.panelAutoCollapsedInRita = true;
        changed = true;
      }
    } else {
      this.userExpandedPanelInNarrowRita = false;
      if (this.panelAutoCollapsedInRita) {
        this.panelAutoCollapsedInRita = false;
        if (this.state.isPanelCollapsed) {
          this.state.isPanelCollapsed = false;
          changed = true;
        }
      }
    }

    if (changed) {
      this.applyPanelCollapsedStateToDom();
    }
  }

  private applyPanelCollapsedStateToDom(): void {
    if (this.activeShellEl) {
      this.activeShellEl.classList.toggle('is-panel-collapsed', this.state.isPanelCollapsed);
    }
    if (this.activeWorkspaceEl) {
      this.activeWorkspaceEl.classList.toggle('is-panel-collapsed', this.state.isPanelCollapsed);
    }
    this.activeSyncPanelToggleButton?.();
  }

  private feedbackForStep(step: StepId): { kind: 'ok' | 'err'; message: string } | null {
    const fb = this.state.feedback;
    if (!fb) return null;
    if (fb.step !== undefined && fb.step !== step) return null;
    return { kind: fb.kind, message: fb.message };
  }

  public showFatalError(message: string): void {
    this.state.feedback = { kind: 'err', message: `${I18N_SV.errorBoundaryTitle}: ${message}` };
    this.render();
  }

  private updateStatusCoords(n: number, e: number): void {
    this.state.cursorCoord = { n, e };
    if (this.host.coordNEl) {
      this.host.coordNEl.textContent = `${I18N_SV.status.northPrefix}${formatera(n, 1)}`;
    }
    if (this.host.coordEEl) {
      this.host.coordEEl.textContent = `${I18N_SV.status.eastPrefix}${formatera(e, 1)}`;
    }
  }

  private updateStatusScale(scaleDenominator: number): void {
    if (this.host.scaleEl) {
      this.host.scaleEl.textContent = `${I18N_SV.status.scalePrefix}${Math.round(scaleDenominator)}`;
    }
  }

  public render(): void {
    this.tooltipCtrl.hide();
    if (this.cleanupActiveStep) {
      this.cleanupActiveStep();
      this.cleanupActiveStep = null;
    }
    this.host.taraHudHandle = null;
    this.syncRitaPanelForStepTransition();

    if (this.host.taraSession && !this.host.taraSession.finished) {
      evaluateTaraChallengeProgressImpl(this.host);
    }

    const isStartView =
      this.state.activeStep === 1 &&
      this.state.planDoc === null &&
      this.state.grundkartaDoc === null &&
      this.state.cadUnderlays.length === 0;
    const draftBanner = this.state.pendingDraft
      ? renderDraftRecoveryBanner(this.host, this.state.pendingDraft)
      : null;

    const shell = document.createElement('div');
    shell.className = 'pv-shell';
    if (isStartView) shell.classList.add('is-start-view');
    if (this.state.activeStep === 5) shell.classList.add('is-step-blad');
    if (this.state.isPanelCollapsed) shell.classList.add('is-panel-collapsed');
    if (this.host.taraSession) shell.classList.add('has-tara-hud');
    if (draftBanner) shell.classList.add('has-draft-banner');

    const headerEls = createHeaderBar(this.host);

    const workspace = document.createElement('main');
    workspace.className = this.state.isPanelCollapsed
      ? 'pv-workspace is-panel-collapsed'
      : 'pv-workspace';
    workspace.dataset.step = String(this.state.activeStep);

    headerEls.panelToggleBtn.addEventListener('click', () => {
      this.state.isPanelCollapsed = !this.state.isPanelCollapsed;
      if (this.state.activeStep === 3) {
        const isNarrow =
          typeof window !== 'undefined' && window.innerWidth <= RITA_AUTO_COLLAPSE_WIDTH_PX;
        if (isNarrow) {
          this.userExpandedPanelInNarrowRita = !this.state.isPanelCollapsed;
          this.panelAutoCollapsedInRita = false;
        } else {
          this.userExpandedPanelInNarrowRita = false;
          this.panelAutoCollapsedInRita = false;
        }
      }
      this.applyPanelCollapsedStateToDom();
    });

    const railEl = document.createElement('aside');
    railEl.className = 'pv-tool-rail';
    railEl.setAttribute('aria-label', 'Verktygslist');

    const stageEl = document.createElement('section');
    stageEl.className = 'pv-stage';
    stageEl.setAttribute('aria-label', 'Arbetsyta');

    const panelEl = document.createElement('aside');
    panelEl.className = 'pv-panel';
    panelEl.setAttribute('aria-label', 'Egenskaper');

    if (this.state.activeStep === 1) {
      this.cleanupActiveStep = mountStep1Underlag(this.host, railEl, stageEl, panelEl);
    } else if (this.state.activeStep === 2) {
      this.cleanupActiveStep = mountStep2Teckenforklaring(this.host, railEl, stageEl, panelEl);
    } else if (this.state.activeStep === 3) {
      this.cleanupActiveStep = mountStep3Rita(this.host, railEl, stageEl, panelEl);
    } else if (this.state.activeStep === 4) {
      this.cleanupActiveStep = mountStep4Granska(this.host, railEl, stageEl, panelEl);
    } else if (this.state.activeStep === 5) {
      this.cleanupActiveStep = mountStep5Blad(this.host, railEl, stageEl, panelEl);
    } else if (this.state.activeStep === 6) {
      this.cleanupActiveStep = mountStep6Leverera(this.host, railEl, stageEl, panelEl);
    } else {
      renderPlaceholderStep(railEl, stageEl, panelEl, this.state.activeStep);
    }

    workspace.append(railEl, stageEl, panelEl);
    populateHeaderActions(this.host, headerEls, workspace, stageEl, panelEl);

    const statusBar = createStatusBar(this.host, isStartView);

    if (this.host.taraSession) {
      const hud = createTaraHudBar({
        showTip: this.host.taraSession.showTip,
        onToggleTip: (nextShow) => {
          if (this.host.taraSession) {
            this.host.taraSession.showTip = nextShow;
          }
        },
        onJumpToStep: (targetStep) => {
          this.navigateToStep(targetStep);
        },
        onRestart: () => {
          startTaraChallengeImpl(this.host);
        },
        onExit: () => {
          exitTaraChallengeImpl(this.host, false);
        },
      });
      this.host.taraHudHandle = hud;
      evaluateTaraChallengeProgressImpl(this.host);
      if (draftBanner) {
        shell.append(headerEls.header, hud.el, draftBanner, workspace, statusBar);
      } else {
        shell.append(headerEls.header, hud.el, workspace, statusBar);
      }
    } else if (draftBanner) {
      shell.append(headerEls.header, draftBanner, workspace, statusBar);
    } else {
      shell.append(headerEls.header, workspace, statusBar);
    }

    if (this.state.isOmModalOpen) {
      shell.appendChild(renderAboutModal(this.host));
    }
    if (this.state.isPlanMetaModalOpen) {
      shell.appendChild(renderPlanMetadataModal(this.host));
    }
    if (this.state.kommunDialog) {
      shell.appendChild(
        renderKommunDialog(
          this.host,
          this.state.kommunDialog.mode,
          this.state.kommunDialog.templateId,
        ),
      );
    }
    if (this.state.isHelpModalOpen) {
      shell.appendChild(
        renderHelpModal(
          this.state.activeStep,
          () => {
            this.state.isHelpModalOpen = false;
            this.render();
          },
          () => {
            this.state.isHelpModalOpen = false;
            this.state.isOmModalOpen = true;
            this.render();
          },
          () => {
            openTaraIntroImpl(this.host);
          },
        ),
      );
    }
    if (this.host.taraModal === 'intro') {
      const hasExistingWork =
        this.host.taraSession !== null ||
        this.state.planDoc !== null ||
        this.state.grundkartaDoc !== null ||
        this.state.cadUnderlays.length > 0;
      shell.appendChild(
        renderTaraIntroModal({
          hasExistingWork,
          existingEntries: loadTaraLeaderboard(),
          onStart: () => {
            startTaraChallengeImpl(this.host);
          },
          onCancel: () => {
            this.host.taraModal = null;
            this.render();
          },
        }),
      );
    } else if (this.host.taraModal === 'finish' && this.host.taraSession?.finished) {
      const fin = this.host.taraSession.finished;
      shell.appendChild(
        renderTaraFinishModal({
          playerTimeMs: fin.playerTimeMs,
          taraTimeMs: fin.taraTimeMs,
          beatPreviousTara: fin.beatPreviousTara,
          latestRunId: fin.latestRunId,
          entries: fin.entries,
          onRenameRun: (runId, newName) => {
            const updated = renameTaraLeaderboardEntry(runId, newName);
            if (this.host.taraSession?.finished) {
              this.host.taraSession.finished.entries = updated;
            }
            return updated;
          },
          onPlayAgain: () => {
            startTaraChallengeImpl(this.host);
          },
          onExplorePlan: () => {
            exitTaraChallengeImpl(this.host, true);
          },
          onExitAndRestore: () => {
            exitTaraChallengeImpl(this.host, false);
          },
        }),
      );
    }

    if (this.host.unsavedConfirmState) {
      shell.appendChild(renderUnsavedConfirmModal(this.host, this.host.unsavedConfirmState));
    }
    if (this.host.relocatePlanDialog) {
      shell.appendChild(renderRelocatePlanModal(this.host, this.host.relocatePlanDialog));
    }

    this.activeShellEl = shell;
    this.activeWorkspaceEl = workspace;
    this.activeSyncPanelToggleButton = headerEls.syncPanelToggleButton;
    this.root.replaceChildren(shell);
  }
}
