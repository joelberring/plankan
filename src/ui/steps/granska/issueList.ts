import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  PenTool,
  XCircle,
} from 'lucide';
import {
  CATALOG_ATTRIBUTION,
  formatera,
  type ValidationSeverity,
} from '../../../engine';
import { getSwedishLayerLabel } from '../../i18n-sv';
import { buildInlineMetaQuickFix, detectMetadataQuickFixField, isMetadataIssue } from './metaQuickFix';
import {
  makeIcon,
  severityLabel,
  type GranskaSession,
  type Step3Callbacks,
} from './types';

export interface ValidationIssueSectionHandle {
  readonly traffic: HTMLElement;
  readonly filterRow: HTMLElement;
  readonly issueListEl: HTMLElement;
  readonly kv: HTMLElement;
  readonly renderTrafficLight: () => void;
  readonly renderFilterButtons: () => void;
  readonly renderIssueRows: () => void;
  readonly renderSummaryKv: () => void;
}

export function createValidationIssueSection(
  session: GranskaSession,
  callbacks: Step3Callbacks,
): ValidationIssueSectionHandle {
  const traffic = document.createElement('div');
  traffic.setAttribute('data-testid', 'validation-traffic-light');
  const trafficBody = document.createElement('div');
  const trafficTitle = document.createElement('strong');
  trafficTitle.className = 'pv-traffic-title';
  const trafficSub = document.createElement('div');
  trafficSub.className = 'pv-traffic-stats';
  trafficBody.append(trafficTitle, trafficSub);

  const renderTrafficLight = (): void => {
    const { report } = session;
    const statusKind =
      report.error_count > 0 ? 'red' : report.warning_count > 0 ? 'amber' : 'green';
    traffic.className = `pv-traffic-light is-${statusKind}`;
    traffic.setAttribute('data-status', statusKind);

    const icon =
      statusKind === 'green'
        ? makeIcon(CheckCircle2, 20)
        : statusKind === 'amber'
          ? makeIcon(AlertTriangle, 20)
          : makeIcon(XCircle, 20);

    trafficTitle.textContent =
      statusKind === 'green'
        ? 'Godkänd — Plankartan uppfyller samtliga PBL- och NGP v4.1-kontroller'
        : statusKind === 'amber'
          ? `Godkänd med ${report.warning_count} varning(ar)`
          : `${report.error_count} fel hindrar godkännande (${report.warning_count} varningar)`;

    trafficSub.textContent =
      `Fel: ${report.error_count}  ·  Varningar: ${report.warning_count}  ·  Info: ${report.info_count}  ·  ` +
      `1-till-1-tabell: ${report.summary.is_1to1_consistent ? 'Överensstämmer' : 'Avvikelse'} ` +
      `(${report.summary.map_signatures_count}/${report.summary.table_signatures_count})  ·  ${CATALOG_ATTRIBUTION}`;

    traffic.replaceChildren(icon, trafficBody);
  };

  const filterRow = document.createElement('div');
  filterRow.className = 'pv-filter-row';

  const issueListEl = document.createElement('div');
  issueListEl.className = 'pv-issue-list';
  issueListEl.setAttribute('data-testid', 'validation-issues-list');

  const kv = document.createElement('div');
  kv.className = 'pv-kv-grid';

  const renderSummaryKv = (): void => {
    const { report } = session;
    kv.replaceChildren();
    const rows: Array<[string, string]> = [
      ['Planområde', String(report.summary.planomrade_count)],
      ['Användningsområden', String(report.summary.anvandningsomrade_count)],
      ['Egenskapsområden', String(report.summary.egenskapsomrade_count)],
      ['Egenskapslinjer', String(report.summary.egenskapslinje_count)],
      ['Egenskapspunkter', String(report.summary.egenskapspunkt_count)],
      ['Adm. bestämmelser', String(report.summary.administrativ_bestammelse_count)],
      [
        '1-till-1 (karta / tabell)',
        `${report.summary.map_signatures_count} / ${report.summary.table_signatures_count}`,
      ],
      ['Koordinatsystem', report.crs],
    ];
    for (const [k, v] of rows) {
      const kEl = document.createElement('div');
      kEl.className = 'pv-kv-key';
      kEl.textContent = k;
      const vEl = document.createElement('div');
      vEl.className = 'pv-kv-val';
      vEl.textContent = v;
      kv.append(kEl, vEl);
    }
  };

  const renderIssueRows = (): void => {
    const { report } = session;
    issueListEl.replaceChildren();
    const visible =
      session.activeSeverityFilter === 'ALL'
        ? report.issues
        : report.issues.filter((it) => it.severity === session.activeSeverityFilter);

    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'pv-banner pv-banner-ok';
      empty.textContent =
        report.issues.length === 0
          ? 'Inga fel eller varningar hittades i denna detaljplan.'
          : 'Inga anmärkningar matchar det valda filtret.';
      issueListEl.appendChild(empty);
      return;
    }

    for (const issue of visible) {
      const item = document.createElement('div');
      const isMeta = isMetadataIssue(issue);
      const isFocused =
        session.localFocused === issue ||
        (session.localFocused?.code === issue.code &&
          session.localFocused?.objekt_uuid === issue.objekt_uuid &&
          session.localFocused?.message === issue.message);
      item.className = `pv-issue-item is-${issue.severity.toLowerCase()}${isFocused ? ' is-selected' : ''}${isMeta ? ' is-meta' : ''}`;
      item.setAttribute('data-testid', 'validation-issue-item');
      item.setAttribute('data-severity', issue.severity);
      item.setAttribute('data-code', issue.code);

      const itemBody = document.createElement('div');
      itemBody.style.flex = '1 1 auto';
      itemBody.style.minWidth = '0';

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'pv-issue-main';
      mainBtn.addEventListener('click', () => {
        session.localFocused = issue;
        callbacks.onFocusIssue(issue);
        renderIssueRows();
        session.schedulePreview();
        session.scheduleBackgroundMap();
      });

      const top = document.createElement('div');
      top.className = 'pv-issue-top';

      const sevBadge = document.createElement('span');
      sevBadge.className = `pv-sev-badge is-${issue.severity.toLowerCase()}`;
      sevBadge.textContent = severityLabel(issue.severity);

      const codeEl = document.createElement('code');
      codeEl.className = 'pv-mono';
      codeEl.textContent = issue.code;

      const layerEl = document.createElement('span');
      layerEl.className = 'pv-muted';
      layerEl.textContent = isMeta ? 'Planmetadata (ej ritfel)' : getSwedishLayerLabel(issue.layer);

      top.append(sevBadge, codeEl, layerEl);

      if (
        !isMeta &&
        issue.x !== null &&
        issue.y !== null &&
        Number.isFinite(issue.x) &&
        Number.isFinite(issue.y)
      ) {
        const coordEl = document.createElement('span');
        coordEl.className = 'pv-mono pv-muted';
        coordEl.textContent = `N ${formatera(issue.y, 1)} / E ${formatera(issue.x, 1)}`;
        top.appendChild(coordEl);
      }

      const msgEl = document.createElement('div');
      msgEl.className = 'pv-issue-msg';
      msgEl.textContent = issue.message;

      mainBtn.append(top, msgEl);

      if (issue.hint) {
        const hintEl = document.createElement('div');
        hintEl.className = 'pv-issue-hint';
        hintEl.textContent = `Åtgärd: ${issue.hint}`;
        mainBtn.appendChild(hintEl);
      }

      itemBody.appendChild(mainBtn);

      if (isMeta) {
        const quickFixField = detectMetadataQuickFixField(issue);
        if (quickFixField) {
          itemBody.appendChild(
            buildInlineMetaQuickFix(
              quickFixField,
              session.activeLayers,
              session.currentPlanMetadata,
              (patch) => session.applyInlineMetadataPatch(patch),
            ),
          );
        }
      }

      const itemActions = document.createElement('div');
      itemActions.className = 'pv-issue-actions';

      if (isMeta) {
        const isPlanomradeGeomMissing =
          issue.code === 'META_MISSING_PLANOMRADE' && !issue.message.includes('plan_uuid');
        if (isPlanomradeGeomMissing) {
          const fixPlanBtn = document.createElement('button');
          fixPlanBtn.type = 'button';
          fixPlanBtn.className = 'pv-btn pv-btn-sm';
          fixPlanBtn.setAttribute('data-testid', 'granska-missing-plan-rita-btn');
          fixPlanBtn.title = 'Rita planområde i Rita plan';
          fixPlanBtn.append(makeIcon(PenTool, 14), document.createTextNode('Rita plan'));
          fixPlanBtn.addEventListener('click', () => {
            callbacks.onOpenInEditor(issue);
          });
          itemActions.appendChild(fixPlanBtn);
        } else {
          const teckenBtn = document.createElement('button');
          teckenBtn.type = 'button';
          teckenBtn.className = 'pv-btn pv-btn-sm';
          teckenBtn.setAttribute('data-testid', 'granska-meta-teckenforklaring-btn');
          teckenBtn.title = 'Öppna Teckenförklaring för planmetadata';
          teckenBtn.textContent = 'Teckenförklaring →';
          teckenBtn.addEventListener('click', () => {
            callbacks.onGoToTeckenforklaring?.();
          });
          itemActions.appendChild(teckenBtn);
        }
      } else {
        if (
          issue.x !== null &&
          issue.y !== null &&
          Number.isFinite(issue.x) &&
          Number.isFinite(issue.y)
        ) {
          const zoomIssueBtn = document.createElement('button');
          zoomIssueBtn.type = 'button';
          zoomIssueBtn.className = 'pv-btn pv-btn-sm';
          zoomIssueBtn.title = 'Centrera kartan på felet';
          zoomIssueBtn.append(makeIcon(Crosshair, 14), document.createTextNode('Visa'));
          zoomIssueBtn.addEventListener('click', () => {
            session.localFocused = issue;
            callbacks.onFocusIssue(issue);
            renderIssueRows();
            session.schedulePreview();
            session.scheduleBackgroundMap();
          });
          itemActions.appendChild(zoomIssueBtn);
        }

        const fixBtn = document.createElement('button');
        fixBtn.type = 'button';
        fixBtn.className = 'pv-btn pv-btn-sm';
        fixBtn.title = 'Öppna och markera i Rita plan';
        fixBtn.append(makeIcon(PenTool, 14), document.createTextNode('Rita plan'));
        fixBtn.addEventListener('click', () => {
          callbacks.onOpenInEditor(issue);
        });
        itemActions.appendChild(fixBtn);
      }

      item.append(itemBody, itemActions);
      issueListEl.appendChild(item);
    }
  };

  const renderFilterButtons = (): void => {
    const { report } = session;
    filterRow.replaceChildren();
    const filters: Array<{ id: 'ALL' | ValidationSeverity; label: string }> = [
      { id: 'ALL', label: `Alla (${report.issues.length})` },
      { id: 'ERROR', label: `Fel (${report.error_count})` },
      { id: 'WARNING', label: `Varningar (${report.warning_count})` },
      { id: 'INFO', label: `Info (${report.info_count})` },
    ];
    for (const f of filters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        session.activeSeverityFilter === f.id ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
      btn.textContent = f.label;
      btn.addEventListener('click', () => {
        session.activeSeverityFilter = f.id;
        for (const child of Array.from(filterRow.children)) {
          child.classList.remove('is-toggled');
        }
        btn.classList.add('is-toggled');
        renderIssueRows();
      });
      filterRow.appendChild(btn);
    }
  };

  renderTrafficLight();
  renderFilterButtons();
  renderIssueRows();

  return {
    traffic,
    filterRow,
    issueListEl,
    kv,
    renderTrafficLight,
    renderFilterButtons,
    renderIssueRows,
    renderSummaryKv,
  };
}
