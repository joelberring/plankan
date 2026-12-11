import {
  CATALOG_ATTRIBUTION,
  formateraHogst,
  type Bfs20208Taxonomy,
  type NgpReadinessReport,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import {
  makeShortcutBtn,
  navigateToStep,
  type PlanbeskrivningUiState,
  type Step5Callbacks,
} from './types';

export function buildPbReadinessCard(params: {
  readonly pb: PlanbeskrivningUiState | null;
  readonly readiness: NgpReadinessReport | null;
  readonly taxonomy: Bfs20208Taxonomy;
  readonly callbacks: Step5Callbacks;
}): HTMLElement {
  const { pb, readiness, taxonomy, callbacks } = params;
  const pbSv = I18N_SV.step5.planbeskrivning;

  const readyBox = document.createElement('div');
  readyBox.className = 'pv-pb-section-row';
  readyBox.setAttribute('data-testid', 'pb-readiness-card');

  const readyTop = document.createElement('div');
  readyTop.className = 'pv-step5-ready-header';
  const readyHead = document.createElement('strong');
  readyHead.textContent = pbSv.crossValidationHeading;
  const statusBadge = document.createElement('span');
  const isReady = readiness?.status === 'NGP_READY';
  statusBadge.className = isReady ? 'pv-pb-badge is-ready' : 'pv-pb-badge is-incomplete';
  statusBadge.setAttribute('data-testid', 'pb-readiness-status');
  statusBadge.textContent = isReady ? 'Klar för leverans' : 'Ej klar för leverans';
  readyTop.append(readyHead, statusBadge);
  readyBox.appendChild(readyTop);

  if (!pb || pb.sections.length === 0 || !readiness) {
    const hint = document.createElement('p');
    hint.className = 'pv-muted';
    hint.textContent = pbSv.noSectionsHint;
    readyBox.appendChild(hint);
    return readyBox;
  }

  const covPct = formateraHogst(readiness.coverageRatio * 100, 1);
  const metaLine = document.createElement('p');
  metaLine.className = 'pv-muted';
  metaLine.textContent =
    `Avsnitt: ${pb.sections.length} · 1-till-1-täckning: ${covPct} % · ` +
    `Plankarta: ${readiness.plankartaValid ? 'Godkänd' : `${readiness.plankartaErrorCount} granskningsfel`} · ${CATALOG_ATTRIBUTION}`;
  readyBox.appendChild(metaLine);

  if (!readiness.plankartaValid) {
    const pPlan = document.createElement('p');
    pPlan.className = 'pv-check-warn';
    pPlan.textContent = `Plankartan har ${readiness.plankartaErrorCount} granskningsfel som hindrar NGP-godkännande.`;
    const planLinks = document.createElement('div');
    planLinks.className = 'pv-btn-row';
    planLinks.append(
      makeShortcutBtn('Rätta i Granska →', 'pb-shortcut-granska', () =>
        callbacks.onGoToGranska(),
      ),
      makeShortcutBtn('Rita plan →', 'pb-shortcut-plan-rita', () =>
        navigateToStep(3, callbacks.onGoToRita),
      ),
    );
    readyBox.append(pPlan, planLinks);
  }

  if (readiness.missingMandatoryThemes.length > 0) {
    const missingNames = readiness.missingMandatoryThemes.map(
      (tid) => taxonomy.getTheme(tid)?.namn ?? tid,
    );
    const pMiss = document.createElement('p');
    pMiss.className = 'pv-check-warn';
    pMiss.textContent = `Saknade obligatoriska teman: ${missingNames.join(', ')}`;
    readyBox.appendChild(pMiss);
  }

  if (readiness.unmotivatedProvisions.length > 0) {
    const labels = readiness.unmotivatedProvisions.map(
      (u) => u.beteckning || u.symbolTyp || u.bestammelsekod || u.katalogUuid,
    );
    const pUnm = document.createElement('p');
    pUnm.className = 'pv-check-warn';
    pUnm.textContent = `${pbSv.unmotivatedHeading} (${labels.length}): ${labels.join(', ')}`;
    const unmLinks = document.createElement('div');
    unmLinks.className = 'pv-btn-row';
    unmLinks.append(
      makeShortcutBtn('Justera i Rita plan →', 'pb-shortcut-rita', () =>
        navigateToStep(3, callbacks.onGoToRita),
      ),
      makeShortcutBtn('Teckenförklaring →', 'pb-shortcut-teckenforklaring', () =>
        navigateToStep(2, callbacks.onGoToTeckenforklaring),
      ),
    );
    readyBox.append(pUnm, unmLinks);
  }

  if (readiness.unmatchedPlanbeskrivningRefs.length > 0) {
    const refs = readiness.unmatchedPlanbeskrivningRefs.map(
      (r) => r.beteckning || r.katalogUuid || '?',
    );
    const pRef = document.createElement('p');
    pRef.className = 'pv-check-warn';
    pRef.textContent = `Okända referenser i planbeskrivning: ${refs.join(', ')}`;
    const refLinks = document.createElement('div');
    refLinks.className = 'pv-btn-row';
    refLinks.append(
      makeShortcutBtn('Teckenförklaring →', 'pb-shortcut-teckenforklaring-refs', () =>
        navigateToStep(2, callbacks.onGoToTeckenforklaring),
      ),
    );
    readyBox.append(pRef, refLinks);
  }

  if (readiness.metadataMismatches.length > 0) {
    const pMeta = document.createElement('p');
    pMeta.className = 'pv-check-warn';
    pMeta.textContent = `Metadataavvikelser: ${readiness.metadataMismatches.join(' | ')}`;
    const metaLinks = document.createElement('div');
    metaLinks.className = 'pv-btn-row';
    metaLinks.append(
      makeShortcutBtn('Uppdatera i Teckenförklaring →', 'pb-shortcut-teckenforklaring-meta', () =>
        navigateToStep(2, callbacks.onGoToTeckenforklaring),
      ),
      makeShortcutBtn('Granska planmetadata →', 'pb-shortcut-granska-meta', () =>
        callbacks.onGoToGranska(),
      ),
    );
    readyBox.append(pMeta, metaLinks);
  }

  return readyBox;
}
