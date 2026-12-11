import { Archive, createElement } from 'lucide';
import {
  BoverketCatalog,
  extractActivePlanProvisions,
  getBfs20208Taxonomy,
  LAYER_SPECS,
  validateDetaljplan,
  validateNgpReadiness,
  type NgpReadinessReport,
} from '../../engine';
import { usesDownloadFallback } from '../../io/files';
import { scrubApiKeyFromMessage } from '../../io/planbeskrivningAi';
import { I18N_SV } from '../i18n-sv';
import { getSessionAiApiKey } from './leverera/aiBox';
import { mountStep6Backdrop } from './leverera/backdrop';
import {
  assertLegalOnlyNgpCollection,
  buildNgpManifestPayload,
  buildPurePlanGpkgDoc,
  sha256Hex,
} from './leverera/cryptoAndNgp';
import { buildDeliveryZipBytes } from './leverera/deliveryZip';
import { buildGroupData, buildSummaryFooter } from './leverera/exportGroupData';
import { buildGroupSheets, buildGroupStudies } from './leverera/exportGroupSheetsStudies';
import { buildPlanbeskrivningPanel } from './leverera/pbPanel';
import { buildReadinessCard } from './leverera/readinessCard';
import {
  makeLevereraIcon,
  makeShortcutBtn,
  navigateToStep,
  sanitizeBaseName,
  type DeliveryAttachmentSelection,
  type PlanbeskrivningUiState,
  type Step5Callbacks,
  type Step5State,
} from './leverera/types';
import { buildGrundkartaItemsForSheet, buildPlanProjectForSheet } from './step4Blad';

export {
  assertLegalOnlyNgpCollection,
  buildDeliveryZipBytes,
  buildNgpManifestPayload,
  buildPurePlanGpkgDoc,
  sha256Hex,
  type DeliveryAttachmentSelection,
  type PlanbeskrivningUiState,
  type Step5Callbacks,
  type Step5State,
};

const AI_DISABLED = typeof __PLANKAN_DISABLE_AI__ !== 'undefined' && __PLANKAN_DISABLE_AI__;

// In-memory UI persistence across step re-renders when host has not wired planbeskrivningState yet
let fallbackPbCache: { planKey: string; state: PlanbeskrivningUiState | null } | null = null;
let sessionAttachmentState: Required<DeliveryAttachmentSelection> = {
  sections: false,
  illustrationStudio: false,
  keyFigures: false,
  dxf: false,
  samradsvy: false,
  planbeskrivning: false,
};

export function renderStep5Leverera(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step5State,
  callbacks: Step5Callbacks,
): () => void {
  railEl.replaceChildren();
  railEl.classList.remove('pv-tool-rail-wide');
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  let disposed = false;

  const gkItems = buildGrundkartaItemsForSheet(
    state.grundkartaDoc ?? null,
    state.grundkartaLayers,
  );

  if (!state.planDoc) {
    const cleanupBackdrop = mountStep6Backdrop(stageEl, null, gkItems, state.sheetConfig.profileId);
    const dualGrid = document.createElement('div');
    dualGrid.className = 'pv-dual-grid';

    const leftCard = document.createElement('section');
    leftCard.className = 'pv-glass-card pv-step5-card';
    leftCard.style.overflowY = 'auto';
    if (state.feedback) {
      const banner = document.createElement('div');
      banner.className =
        state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
      banner.setAttribute('data-testid', 'step5-feedback');
      banner.textContent = state.feedback.message;
      leftCard.appendChild(banner);
    }
    const title = document.createElement('h2');
    title.className = 'pv-card-title';
    title.textContent = I18N_SV.step5.title;
    const msg = document.createElement('p');
    msg.className = 'pv-muted';
    msg.textContent = I18N_SV.step5.noProjectWarning;
    const emptyActions = document.createElement('div');
    emptyActions.className = 'pv-btn-row pv-mt-sm';
    emptyActions.append(
      makeShortcutBtn('Öppna Underlag →', 'step5-shortcut-underlag', () =>
        navigateToStep(1, callbacks.onGoToUnderlag),
      ),
      makeShortcutBtn('Öppna Rita plan →', 'step5-shortcut-rita', () =>
        navigateToStep(3, callbacks.onGoToRita),
      ),
    );
    const emptyZipBtn = document.createElement('button');
    emptyZipBtn.type = 'button';
    emptyZipBtn.className = 'pv-btn pv-btn-primary pv-btn-full pv-mt-sm';
    emptyZipBtn.setAttribute('data-testid', 'export-delivery-zip-btn');
    emptyZipBtn.disabled = true;
    emptyZipBtn.setAttribute('aria-describedby', 'pv-zip-disabled-reason');
    emptyZipBtn.append(
      makeLevereraIcon(Archive),
      document.createTextNode('Skapa leveranspaket (.zip)'),
    );
    const emptyZipReason = document.createElement('p');
    emptyZipReason.id = 'pv-zip-disabled-reason';
    emptyZipReason.className = 'pv-zip-disabled-reason';
    emptyZipReason.setAttribute('data-testid', 'delivery-zip-disabled-reason');
    emptyZipReason.setAttribute('role', 'status');
    emptyZipReason.textContent =
      'Leveranspaketet kan inte skapas förrän en detaljplan har skapats eller öppnats.';
    leftCard.append(title, msg, emptyActions, emptyZipBtn, emptyZipReason);

    const pbEmpty = document.createElement('section');
    pbEmpty.className = 'pv-glass-card pv-pb-panel';
    pbEmpty.setAttribute('data-testid', 'pb-panel');
    const pbTitle = document.createElement('h2');
    pbTitle.className = 'pv-card-title';
    pbTitle.textContent = I18N_SV.step5.planbeskrivning.heading;
    const pbMsg = document.createElement('p');
    pbMsg.className = 'pv-muted';
    pbMsg.textContent = I18N_SV.step5.noProjectWarning;
    pbEmpty.append(pbTitle, pbMsg);

    dualGrid.append(leftCard, pbEmpty);
    stageEl.appendChild(dualGrid);
    return () => {
      disposed = true;
      cleanupBackdrop();
    };
  }

  const { project, metadata } = buildPlanProjectForSheet(state.planDoc);
  const cleanupBackdrop = mountStep6Backdrop(
    stageEl,
    project.layers,
    gkItems,
    state.sheetConfig.profileId,
  );

  const dualGrid = document.createElement('div');
  dualGrid.className = 'pv-dual-grid';

  // Left Card: Leveranspaket & Exporter
  const leftCard = document.createElement('section');
  leftCard.className = 'pv-glass-card pv-step5-card';
  leftCard.style.overflowY = 'auto';

  const effectiveCrs = state.crs ?? project.crs;
  const report = validateDetaljplan(
    project.layers,
    effectiveCrs,
    state.planFileName ?? 'detaljplan.gpkg',
  );
  const baseName = sanitizeBaseName(metadata?.plannamn ?? state.planFileName, 'detaljplan');
  const pureTableCount = Object.keys(state.planDoc.layers).filter((k) => k in LAYER_SPECS).length;
  const gkInPlanCount = Object.keys(state.planDoc.layers).filter((k) => k.startsWith('gk_')).length;

  const hasPlanGeometry =
    project.layers.planomrade.length > 0 || project.layers.anvandningsomrade.length > 0;
  const hasAnyLegalFeature =
    hasPlanGeometry ||
    project.layers.egenskapsomrade.length > 0 ||
    project.layers.egenskapslinje.length > 0 ||
    project.layers.egenskapspunkt.length > 0 ||
    project.layers.administrativ_bestammelse.length > 0;

  const ensurePlanGeometry = (exportLabel: string): void => {
    if (!hasPlanGeometry) {
      throw new Error(
        `Kan inte exportera ${exportLabel}: planen saknar ritat planområde och användningsområden. Öppna Rita plan för att rita planen först.`,
      );
    }
  };

  const catalog = BoverketCatalog.load();
  const taxonomy = getBfs20208Taxonomy();
  const activeProvisions = extractActivePlanProvisions(project.layers, catalog);
  const planCacheKey = `${metadata?.plan_uuid ?? state.planFileName ?? 'plan'}`;

  let currentPbState: PlanbeskrivningUiState | null =
    state.planbeskrivningState !== undefined
      ? state.planbeskrivningState
      : fallbackPbCache && fallbackPbCache.planKey === planCacheKey
        ? fallbackPbCache.state
        : null;

  const currentAttachments: {
    sections: boolean;
    illustrationStudio: boolean;
    keyFigures: boolean;
    dxf: boolean;
    samradsvy: boolean;
    planbeskrivning: boolean;
  } = {
    sections: state.attachments?.sections ?? sessionAttachmentState.sections,
    illustrationStudio:
      state.attachments?.illustrationStudio ?? sessionAttachmentState.illustrationStudio,
    keyFigures: state.attachments?.keyFigures ?? sessionAttachmentState.keyFigures,
    dxf: state.attachments?.dxf ?? sessionAttachmentState.dxf,
    samradsvy: state.attachments?.samradsvy ?? sessionAttachmentState.samradsvy,
    planbeskrivning:
      state.attachments?.planbeskrivning ?? sessionAttachmentState.planbeskrivning,
  };

  const syncAttachmentPref = (): void => {
    sessionAttachmentState = { ...currentAttachments };
  };

  const updatePbState = (next: PlanbeskrivningUiState | null): void => {
    currentPbState = next;
    if (state.planbeskrivningState === undefined) {
      fallbackPbCache = { planKey: planCacheKey, state: next };
    }
    callbacks.onPlanbeskrivningChanged?.(next);
  };

  const computeReadiness = (pb: PlanbeskrivningUiState | null): NgpReadinessReport | null => {
    if (!pb) return null;
    return validateNgpReadiness(project.layers, metadata, pb.sections, catalog, {
      docMeta: pb.docMeta ?? undefined,
      crs: effectiveCrs,
      taxonomy,
    });
  };

  // Recompute readiness immediately against current planDoc/metadata when returning to Leverera
  if (currentPbState) {
    const prevReadiness = currentPbState.readinessReport;
    const freshReadiness = computeReadiness(currentPbState);
    currentPbState = {
      ...currentPbState,
      readinessReport: freshReadiness,
    };
    if (state.planbeskrivningState === undefined) {
      fallbackPbCache = { planKey: planCacheKey, state: currentPbState };
    } else if (
      prevReadiness &&
      freshReadiness &&
      (prevReadiness.status !== freshReadiness.status ||
        prevReadiness.coverageRatio !== freshReadiness.coverageRatio ||
        prevReadiness.plankartaErrorCount !== freshReadiness.plankartaErrorCount ||
        prevReadiness.unmotivatedProvisions.length !== freshReadiness.unmotivatedProvisions.length ||
        prevReadiness.unmatchedPlanbeskrivningRefs.length !==
          freshReadiness.unmatchedPlanbeskrivningRefs.length ||
        prevReadiness.metadataMismatches.length !== freshReadiness.metadataMismatches.length)
    ) {
      callbacks.onPlanbeskrivningChanged?.(currentPbState);
    }
  }

  const readinessCard = buildReadinessCard({
    state,
    callbacks,
    report,
    pureTableCount,
    gkInPlanCount,
    hasPlanGeometry,
  });
  leftCard.appendChild(readinessCard);

  const runExport = async (
    btn: HTMLButtonElement,
    fn: () => Promise<string>,
  ): Promise<void> => {
    const prevNodes = Array.from(btn.childNodes);
    btn.disabled = true;
    btn.textContent = 'Exporterar…';
    try {
      const msg = await fn();
      if (!disposed) callbacks.onFeedback({ kind: 'ok', message: msg });
    } catch (err: unknown) {
      if (!disposed) {
        const raw = err instanceof Error ? err.message : String(err);
        const safe = AI_DISABLED ? raw : scrubApiKeyFromMessage(raw, getSessionAiApiKey());
        callbacks.onFeedback({ kind: 'err', message: `Exportfel: ${safe}` });
      }
    } finally {
      if (!disposed) {
        btn.disabled = false;
        btn.replaceChildren(...prevNodes);
      }
    }
  };

  const withDownloadNote = (msg: string): string =>
    `${msg}${usesDownloadFallback() ? ' (sparad i Hämtade filer)' : ''}`;

  const makeActionBtn = (
    label: string,
    testId: string,
    primary: boolean,
    iconNode: Parameters<typeof createElement>[0],
    onClick: (btn: HTMLButtonElement) => Promise<string>,
    small = false,
  ): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = primary
      ? small
        ? 'pv-btn pv-btn-sm pv-btn-primary'
        : 'pv-btn pv-btn-primary'
      : small
        ? 'pv-btn pv-btn-sm'
        : 'pv-btn';
    btn.setAttribute('data-testid', testId);
    btn.append(makeLevereraIcon(iconNode), document.createTextNode(label));
    btn.addEventListener('click', () => {
      void runExport(btn, () => onClick(btn));
    });
    return btn;
  };

  const groupData = buildGroupData({
    state,
    callbacks,
    project,
    metadata,
    report,
    baseName,
    hasPlanGeometry,
    hasAnyLegalFeature,
    currentAttachments,
    getCurrentPbState: () => currentPbState,
    syncAttachmentPref,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  });

  const groupSheets = buildGroupSheets({
    state,
    project,
    metadata,
    gkItems,
    baseName,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  });

  const groupStudies = buildGroupStudies({
    state,
    project,
    metadata,
    gkItems,
    baseName,
    getCurrentPbState: () => currentPbState,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  });

  const summaryFooter = buildSummaryFooter(project, metadata);

  leftCard.append(groupData, groupSheets, groupStudies, summaryFooter);

  const pbPanel = buildPlanbeskrivningPanel({
    state,
    callbacks,
    project,
    metadata,
    effectiveCrs,
    baseName,
    catalog,
    taxonomy,
    activeProvisions,
    isDisposed: () => disposed,
    getCurrentPbState: () => currentPbState,
    setCurrentPbStateRef: (next) => {
      currentPbState = next;
    },
    updatePbState,
    computeReadiness,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  });

  dualGrid.append(leftCard, pbPanel);
  stageEl.appendChild(dualGrid);

  return () => {
    disposed = true;
    cleanupBackdrop();
    railEl.classList.remove('pv-tool-rail-wide');
  };
}
