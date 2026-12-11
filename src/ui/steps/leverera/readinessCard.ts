import { CheckCircle2, TriangleAlert } from 'lucide';
import type { ValidationReport } from '../../../engine';
import {
  makeLevereraIcon,
  makeShortcutBtn,
  navigateToStep,
  type Step5Callbacks,
  type Step5State,
} from './types';

export function buildReadinessCard(params: {
  readonly state: Step5State;
  readonly callbacks: Step5Callbacks;
  readonly report: ValidationReport;
  readonly pureTableCount: number;
  readonly gkInPlanCount: number;
  readonly hasPlanGeometry: boolean;
}): HTMLElement {
  const { state, callbacks, report, pureTableCount, gkInPlanCount, hasPlanGeometry } = params;

  const readinessCard = document.createElement('div');
  readinessCard.className = 'pv-step5-actions';
  readinessCard.setAttribute('data-testid', 'step5-readiness-card');

  const readyHeader = document.createElement('div');
  readyHeader.className = 'pv-step5-ready-header';

  const headerTitleGroup = document.createElement('div');
  headerTitleGroup.className = 'pv-map-toolbar-group';
  const headerTitle = document.createElement('h2');
  headerTitle.className = 'pv-card-title';
  headerTitle.textContent = 'Leveranspaket & Exporter';
  const zipTag = document.createElement('span');
  zipTag.className = 'pv-pb-badge';
  zipTag.textContent = 'leveranspaket.zip';
  headerTitleGroup.append(headerTitle, zipTag);

  const isPlanReady =
    report.error_count === 0 && report.summary.is_1to1_consistent && hasPlanGeometry;
  const statusPill = document.createElement('div');
  statusPill.className = isPlanReady ? 'pv-pill pv-pill-ok' : 'pv-pill pv-pill-err';
  statusPill.setAttribute('data-testid', 'step5-readiness-badge');
  statusPill.append(
    makeLevereraIcon(isPlanReady ? CheckCircle2 : TriangleAlert),
    document.createTextNode(
      isPlanReady
        ? 'Redo för leverans'
        : report.error_count > 0
          ? `Ej klar för leverans: ${report.error_count} granskningsfel`
          : !hasPlanGeometry
            ? 'Ej klar för leverans: planområde saknas'
            : 'Ej klar för leverans: tabellavvikelse',
    ),
  );

  readyHeader.append(headerTitleGroup, statusPill);
  readinessCard.appendChild(readyHeader);

  if (state.feedback) {
    const banner = document.createElement('div');
    banner.className =
      state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
    banner.setAttribute('data-testid', 'step5-feedback');
    banner.textContent = state.feedback.message;
    readinessCard.appendChild(banner);
  }

  const checksGrid = document.createElement('div');
  checksGrid.className = 'pv-step5-checks';

  const addCheckRow = (label: string, val: string, ok: boolean): void => {
    const row = document.createElement('div');
    row.className = 'pv-step5-check-row';
    const kEl = document.createElement('span');
    kEl.className = 'pv-muted';
    kEl.textContent = label;
    const vEl = document.createElement('span');
    vEl.className = ok ? 'pv-check-ok' : 'pv-check-warn';
    vEl.textContent = val;
    row.append(kEl, vEl);
    checksGrid.appendChild(row);
  };

  addCheckRow(
    'PBL & NGP v4.1-granskning',
    report.error_count === 0
      ? report.warning_count === 0
        ? 'Godkänd (inga fel eller varningar)'
        : `Godkänd (${report.warning_count} varningar)`
      : `${report.error_count} granskningsfel · ${report.warning_count} varningar`,
    report.error_count === 0,
  );
  addCheckRow(
    '1-till-1-synkronisering',
    report.summary.is_1to1_consistent ? 'Synkroniserad (1-till-1)' : 'Avvikelse i 1-till-1',
    report.summary.is_1to1_consistent,
  );
  addCheckRow(
    'Planlager',
    gkInPlanCount === 0
      ? `${pureTableCount} planlager (endast juridiska lager)`
      : `${pureTableCount} planlager · ${gkInPlanCount} grundkartelager i planfilen`,
    gkInPlanCount === 0,
  );
  addCheckRow(
    'Grundkartelager',
    state.grundkartaDoc
      ? `${state.grundkartaFileName ?? 'grundkarta.gpkg'} (${state.grundkartaLayers.length} lager)`
      : 'Ingen separat grundkarta inläst (valfritt)',
    true,
  );
  if (!hasPlanGeometry) {
    addCheckRow(
      'Ritade planobjekt',
      'Saknar planområde och användningsområden',
      false,
    );
  }
  readinessCard.appendChild(checksGrid);

  if (report.error_count > 0 || !report.summary.is_1to1_consistent || !hasPlanGeometry) {
    const shortcutRow = document.createElement('div');
    shortcutRow.className = 'pv-btn-row';
    shortcutRow.setAttribute('data-testid', 'step5-blocking-shortcuts');

    if (report.error_count > 0 || !report.summary.is_1to1_consistent) {
      shortcutRow.appendChild(
        makeShortcutBtn('Öppna Granska →', 'step5-shortcut-granska', () =>
          callbacks.onGoToGranska(),
        ),
      );
    }

    const hasMetaOrCatalogIssue =
      !report.summary.is_1to1_consistent ||
      report.issues.some(
        (i) =>
          i.code === 'META_REQUIRED_FIELD' ||
          i.code === 'META_GENOMFORANDETID' ||
          i.code.startsWith('CATALOG_') ||
          i.code === 'PBL_FORM_MISMATCH' ||
          i.code === 'PROVISION_UNRESOLVED_PLACEHOLDER',
      );
    if (hasMetaOrCatalogIssue) {
      shortcutRow.appendChild(
        makeShortcutBtn('Teckenförklaring →', 'step5-shortcut-teckenforklaring', () =>
          navigateToStep(2, callbacks.onGoToTeckenforklaring),
        ),
      );
    }

    const hasGeomOrDrawIssue =
      !hasPlanGeometry ||
      report.issues.some(
        (i) =>
          i.code === 'META_MISSING_PLANOMRADE' ||
          i.code === 'GEOM_INVALID' ||
          i.code === 'HIERARCHY_OUTSIDE_PLANOMRADE' ||
          i.code === 'TOPOLOGY_GAP' ||
          i.code === 'TOPOLOGY_OVERLAP',
      );
    if (hasGeomOrDrawIssue) {
      shortcutRow.appendChild(
        makeShortcutBtn('Rita plan →', 'step5-shortcut-rita', () =>
          navigateToStep(3, callbacks.onGoToRita),
        ),
      );
    }

    readinessCard.appendChild(shortcutRow);
  }

  return readinessCard;
}
