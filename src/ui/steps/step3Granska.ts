import { RefreshCw, Wrench } from 'lucide';
import {
  CATALOG_ATTRIBUTION,
  extractPlanMetadata,
  repairPlanTopology,
  validateDetaljplan,
  type FeatureProperties,
  type PlanMetadata,
  type PropertyScalar,
} from '../../engine';
import { I18N_SV } from '../i18n-sv';
import { setElementTooltip } from '../tooltip';
import { createValidationIssueSection } from './granska/issueList';
import { createKeyFiguresSection } from './granska/keyFiguresSection';
import { createGranskaMapRenderers, overlayForIssue } from './granska/mapOverlay';
import { detectMetadataQuickFixField, isMetadataIssue } from './granska/metaQuickFix';
import {
  fallbackPlanMetadata,
  makeIcon,
  type GranskaSession,
  type MetaQuickFixField,
  type Step3Callbacks,
  type Step3State,
} from './granska/types';

export {
  detectMetadataQuickFixField,
  isMetadataIssue,
  overlayForIssue,
  type MetaQuickFixField,
  type Step3Callbacks,
  type Step3State,
};

export function renderStep3Granska(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step3State,
  callbacks: Step3Callbacks,
): () => void {
  railEl.replaceChildren();
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  const initialLayers = state.planLayers;
  const initialMeta =
    state.planMetadata ??
    extractPlanMetadata(initialLayers.planomrade) ??
    fallbackPlanMetadata(state.crs);
  const initialReport = validateDetaljplan(
    initialLayers,
    state.crs,
    state.planFileName ?? 'detaljplan.gpkg',
  );

  const focusedStillExists =
    state.focusedIssue !== null &&
    initialReport.issues.some(
      (it) =>
        it.code === state.focusedIssue!.code &&
        it.objekt_uuid === state.focusedIssue!.objekt_uuid &&
        it.message === state.focusedIssue!.message,
    );

  const session: GranskaSession = {
    activeLayers: initialLayers,
    currentPlanMetadata: initialMeta,
    report: initialReport,
    activeSeverityFilter: 'ALL',
    localFocused: focusedStillExists ? state.focusedIssue : (initialReport.issues[0] ?? null),
    destroyed: false,
    schedulePreview: () => {},
    scheduleBackgroundMap: () => {},
    applyInlineMetadataPatch: () => {},
  };

  // 1. Full-bleed background plan canvas (non-interactive, auto-framed shifted right)
  const bgWrap = document.createElement('div');
  bgWrap.className = 'pv-granska-bg';
  bgWrap.setAttribute('aria-hidden', 'true');
  const bgCanvas = document.createElement('canvas');
  bgCanvas.className = 'pv-map-canvas';
  bgCanvas.setAttribute('data-testid', 'granska-bg-map-canvas');
  bgWrap.appendChild(bgCanvas);
  stageEl.appendChild(bgWrap);

  // 2. Left-center floating pearl-glass card: Review + Key Figures & Affected Properties
  const card = document.createElement('section');
  card.className = 'pv-granska-card pv-glass-card';

  const headerRow = document.createElement('div');
  headerRow.className = 'pv-granska-header';

  const title = document.createElement('h2');
  title.className = 'pv-card-title';
  title.textContent = 'Granskning, Nyckeltal & Berörda fastigheter';

  const actions = document.createElement('div');
  actions.className = 'pv-btn-row';

  const autoRepairBtn = document.createElement('button');
  autoRepairBtn.type = 'button';
  autoRepairBtn.className = 'pv-btn pv-btn-sm';
  autoRepairBtn.setAttribute('data-testid', 'granska-auto-repair-btn');
  setElementTooltip(autoRepairBtn, {
    title: I18N_SV.step3.autoRepairBtn,
    desc: I18N_SV.step3.autoRepairTooltip,
    side: 'bottom',
  });
  autoRepairBtn.disabled =
    session.activeLayers.planomrade.length === 0 &&
    session.activeLayers.anvandningsomrade.length === 0;
  autoRepairBtn.append(makeIcon(Wrench, 14), document.createTextNode(I18N_SV.step3.autoRepairBtn));

  const recheckBtn = document.createElement('button');
  recheckBtn.type = 'button';
  recheckBtn.className = 'pv-btn pv-btn-sm';
  recheckBtn.setAttribute('data-testid', 'granska-revalidate-btn');
  recheckBtn.append(makeIcon(RefreshCw, 14), document.createTextNode('Kör om kontroll'));

  const toBladBtn = document.createElement('button');
  toBladBtn.type = 'button';
  toBladBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  toBladBtn.setAttribute('data-testid', 'granska-go-to-blad-btn');
  toBladBtn.textContent = 'Gå till Blad →';
  toBladBtn.addEventListener('click', () => callbacks.onGoToBlad());

  actions.append(autoRepairBtn, recheckBtn, toBladBtn);
  headerRow.append(title, actions);
  card.appendChild(headerRow);

  // Repair / step feedback banner inside card
  const repairSummaryEl = document.createElement('div');
  repairSummaryEl.setAttribute('data-testid', 'granska-repair-summary');
  repairSummaryEl.setAttribute('role', 'status');
  const setRepairBanner = (kind: 'ok' | 'err' | null, text: string | null): void => {
    if (!kind || !text) {
      repairSummaryEl.hidden = true;
      repairSummaryEl.textContent = '';
      repairSummaryEl.className = '';
      return;
    }
    repairSummaryEl.hidden = false;
    repairSummaryEl.className =
      kind === 'ok' ? 'pv-workflow-tip pv-mt-sm' : 'pv-non-binding-stamp pv-mt-sm';
    repairSummaryEl.textContent = text;
  };
  if (state.feedback) {
    setRepairBanner(state.feedback.kind, state.feedback.message);
  } else {
    setRepairBanner(null, null);
  }

  // 3. Bottom-right floating pearl-glass Kontrollsammanfattning card (inside panelEl)
  const summaryCard = document.createElement('section');
  summaryCard.className = 'pv-granska-summary pv-glass-card';

  const sumTitle = document.createElement('h3');
  sumTitle.className = 'pv-card-title';
  sumTitle.textContent = 'Kontrollsammanfattning';
  summaryCard.appendChild(sumTitle);

  const previewViewport = document.createElement('div');
  previewViewport.className = 'pv-granska-map-viewport';
  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'pv-map-canvas';
  previewCanvas.setAttribute('data-testid', 'granska-map-canvas');
  previewViewport.appendChild(previewCanvas);
  summaryCard.appendChild(previewViewport);

  const mapRenderers = createGranskaMapRenderers(
    bgWrap,
    bgCanvas,
    previewViewport,
    previewCanvas,
    state,
    session,
  );
  session.schedulePreview = mapRenderers.schedulePreview;
  session.scheduleBackgroundMap = mapRenderers.scheduleBackgroundMap;

  const issuesSection = createValidationIssueSection(session, callbacks);
  card.append(
    issuesSection.traffic,
    repairSummaryEl,
    issuesSection.filterRow,
    issuesSection.issueListEl,
  );

  session.applyInlineMetadataPatch = (patch: Partial<PlanMetadata>): void => {
    session.activeLayers = {
      ...session.activeLayers,
      planomrade: session.activeLayers.planomrade.map((feat) => {
        const nextProps: FeatureProperties = { ...feat.properties };
        for (const [k, v] of Object.entries(patch)) {
          if (v !== undefined) {
            nextProps[k] = v as PropertyScalar;
          }
        }
        return {
          ...feat,
          properties: nextProps,
        };
      }),
    };
    session.currentPlanMetadata = {
      ...session.currentPlanMetadata,
      ...patch,
    };
    session.report = validateDetaljplan(
      session.activeLayers,
      state.crs,
      state.planFileName ?? 'detaljplan.gpkg',
    );
    const stillExists =
      session.localFocused !== null &&
      session.report.issues.some(
        (it) =>
          it.code === session.localFocused!.code &&
          it.objekt_uuid === session.localFocused!.objekt_uuid &&
          it.message === session.localFocused!.message,
      );
    if (!stillExists) {
      session.localFocused = session.report.issues[0] ?? null;
    }

    issuesSection.renderTrafficLight();
    issuesSection.renderFilterButtons();
    issuesSection.renderIssueRows();
    issuesSection.renderSummaryKv();
    session.schedulePreview();
    session.scheduleBackgroundMap();
    setRepairBanner('ok', 'Planmetadata sparad — kontrollen har uppdaterats.');

    callbacks.onUpdateMetadata?.(patch);
  };

  const keyFiguresSection = createKeyFiguresSection(state, session, callbacks);
  card.appendChild(keyFiguresSection.element);
  stageEl.appendChild(card);

  recheckBtn.addEventListener('click', () => {
    session.report = validateDetaljplan(
      session.activeLayers,
      state.crs,
      state.planFileName ?? 'detaljplan.gpkg',
    );
    const stillExists =
      session.localFocused !== null &&
      session.report.issues.some(
        (it) =>
          it.code === session.localFocused!.code &&
          it.objekt_uuid === session.localFocused!.objekt_uuid &&
          it.message === session.localFocused!.message,
      );
    if (!stillExists) {
      session.localFocused = session.report.issues[0] ?? null;
    }
    issuesSection.renderTrafficLight();
    issuesSection.renderFilterButtons();
    issuesSection.renderIssueRows();
    issuesSection.renderSummaryKv();
    keyFiguresSection.renderKeyFiguresContent();
    session.schedulePreview();
    session.scheduleBackgroundMap();
    setRepairBanner('ok', 'Kontroll och nyckeltal uppdaterade.');
    callbacks.onRevalidate();
  });

  // Populate bottom-right Kontrollsammanfattning card inside panelEl
  issuesSection.renderSummaryKv();
  summaryCard.appendChild(issuesSection.kv);
  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.textContent = CATALOG_ATTRIBUTION;
  summaryCard.appendChild(attrib);
  panelEl.appendChild(summaryCard);

  autoRepairBtn.addEventListener('click', () => {
    const meta = session.currentPlanMetadata;
    const prevPlanomradeCount = session.activeLayers.planomrade.length;
    const prevPbSig = session.activeLayers.planbestammelser
      .map((r) => `${String(r.properties.katalog_uuid ?? '')}:${String(r.properties.beteckning ?? '')}`)
      .sort()
      .join('|');
    const result = repairPlanTopology({
      crs: state.crs,
      metadata: meta,
      layers: session.activeLayers,
    });
    const nextPbSig = result.project.layers.planbestammelser
      .map((r) => `${String(r.properties.katalog_uuid ?? '')}:${String(r.properties.beteckning ?? '')}`)
      .sort()
      .join('|');
    const pbSynced = prevPbSig !== nextPbSig;
    const totalChanges =
      result.snappedNodes + result.clippedOverlaps + result.filledGaps + result.removedSlivers;

    session.activeLayers = result.project.layers;
    session.report = validateDetaljplan(
      session.activeLayers,
      state.crs,
      state.planFileName ?? 'detaljplan.gpkg',
    );
    session.localFocused = session.report.issues[0] ?? null;

    let summaryMsg: string;
    if (totalChanges > 0) {
      const remText =
        session.report.error_count === 0
          ? ' — inga granskningsfel återstår.'
          : ` — ${session.report.error_count} granskningsfel återstår.`;
      summaryMsg =
        `${I18N_SV.step3.autoRepairSuccessPrefix}${result.snappedNodes} snappade noder, ` +
        `${result.clippedOverlaps} klippta överlapp, ${result.filledGaps} fyllda luckor, ` +
        `${result.removedSlivers} borttagna rester${remText}`;
    } else if (prevPlanomradeCount === 0 && session.activeLayers.anvandningsomrade.length > 0) {
      summaryMsg =
        'Planområde saknas — rita plangräns i Rita plan innan topologi kan klippas mot plangräns.';
    } else if (pbSynced) {
      summaryMsg = 'Bestämmelselistan (1-till-1) synkroniserades mot kartan.';
    } else {
      summaryMsg = I18N_SV.step3.autoRepairNoChanges;
    }

    issuesSection.renderTrafficLight();
    issuesSection.renderFilterButtons();
    issuesSection.renderIssueRows();
    issuesSection.renderSummaryKv();
    keyFiguresSection.renderKeyFiguresContent();
    session.schedulePreview();
    session.scheduleBackgroundMap();
    setRepairBanner('ok', summaryMsg);

    if (callbacks.onApplyRepairedProject) {
      callbacks.onApplyRepairedProject(result.project, result);
    } else {
      callbacks.onFeedback?.({ kind: 'ok', message: summaryMsg });
    }
  });

  const resizeObserver = new ResizeObserver(() => {
    session.schedulePreview();
    session.scheduleBackgroundMap();
  });
  resizeObserver.observe(previewViewport);
  resizeObserver.observe(bgWrap);
  session.schedulePreview();
  session.scheduleBackgroundMap();

  return () => {
    session.destroyed = true;
    mapRenderers.cleanup();
    resizeObserver.disconnect();
  };
}
