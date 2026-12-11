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
  type ValidationIssue,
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

function humanizeIssueHint(rawHint: string | null): string | null {
  if (!rawHint) return null;
  return rawHint
    .replace(/'planomrade'/g, 'planområdet')
    .replace(/\bplan_uuid\b/g, 'plan-ID')
    .replace(/giltigt UUID/gi, 'en giltig katalogkoppling')
    .replace(/1e-6 m²/g, 'minsta tolerans');
}

function humanizeValidationIssue(issue: ValidationIssue): {
  readonly message: string;
  readonly hint: string | null;
} {
  const msg = issue.message;
  const layerLabel = getSwedishLayerLabel(issue.layer).toLowerCase();

  switch (issue.code) {
    case 'META_MISSING_PLANOMRADE': {
      if (msg.includes('plan_uuid')) {
        return {
          message: 'Planområdet saknar unikt plan-ID.',
          hint: 'Öppna planuppgifterna i Underlag eller Teckenförklaring och spara.',
        };
      }
      const countMatch = msg.match(/innehåller\s+(\d+)\s+objekt/);
      if (countMatch) {
        return {
          message: `Planen har ${countMatch[1]} planområden, men får bara ha exakt ett.`,
          hint: 'Behåll bara ett planområde i Rita plan.',
        };
      }
      return {
        message: 'Planen saknar planområde. Rita plangränsen i Rita plan.',
        hint: 'Rita en sluten plangräns i Rita plan.',
      };
    }

    case 'META_REQUIRED_FIELD': {
      if (msg.includes("'kommunkod'")) {
        return {
          message: 'Kommunkod saknas eller har fel format (4 siffror krävs, t.ex. 0180).',
          hint: 'Ange en 4-siffrig kommunkod nedan eller i Teckenförklaring.',
        };
      }
      if (msg.includes("'kommunnamn'")) {
        return {
          message: 'Kommunens namn saknas i planuppgifterna.',
          hint: humanizeIssueHint(issue.hint),
        };
      }
      if (msg.includes("'plannamn'")) {
        return {
          message: 'Planens namn saknas i planuppgifterna.',
          hint: humanizeIssueHint(issue.hint),
        };
      }
      if (msg.includes("'diarienummer'")) {
        return {
          message: 'Diarienummer saknas i planuppgifterna.',
          hint: humanizeIssueHint(issue.hint),
        };
      }
      if (msg.includes("'huvudmannaskap'")) {
        return {
          message: 'Huvudmannaskap (kommunalt eller enskilt) saknas i planuppgifterna.',
          hint: humanizeIssueHint(issue.hint),
        };
      }
      return {
        message: msg.replace(/\s+i planområde\.?$/i, ' i planuppgifterna.'),
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'META_GENOMFORANDETID': {
      const valMatch = msg.match(/\(([^)]+)\)/);
      const rawVal = valMatch?.[1] ?? '';
      if (!rawVal || rawVal === 'null' || rawVal === 'undefined') {
        return {
          message: 'Genomförandetid saknas — ange mellan 5 och 15 år (PBL 4 kap. 21 §).',
          hint: humanizeIssueHint(issue.hint),
        };
      }
      return {
        message: `Genomförandetiden (${rawVal} år) måste vara mellan 5 och 15 år (PBL 4 kap. 21 §).`,
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'GEOM_INVALID': {
      if (msg.includes('saknar geometri')) {
        return {
          message: `Ett objekt i ${layerLabel} saknar ritad form.`,
          hint: humanizeIssueHint(issue.hint),
        };
      }
      const reasonMatch = msg.match(/:\s*(.+?)\.?$/);
      return {
        message: reasonMatch
          ? `Ett ritat objekt i ${layerLabel} har ett geometrifel (${reasonMatch[1]}).`
          : `Ett ritat objekt i ${layerLabel} har ett geometrifel.`,
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'HIERARCHY_OUTSIDE_PLANOMRADE':
      return {
        message: `Ett objekt i ${layerLabel} sträcker sig utanför planområdets gräns.`,
        hint: humanizeIssueHint(issue.hint),
      };

    case 'TOPOLOGY_GAP': {
      if (msg.includes('Hela planområdet')) {
        return {
          message: 'Planområdet saknar ritade användningsområden.',
          hint: 'Rita ytor med markanvändning (t.ex. Bostäder eller Gata) inom plangränsen.',
        };
      }
      const areaMatch = msg.match(/(\d+(?:[.,]\d+)?)\s*m²/);
      return {
        message: areaMatch
          ? `Det finns en lucka (${areaMatch[1]} m²) mellan användningsområden inom planområdet.`
          : 'Det finns en lucka mellan användningsområden inom planområdet.',
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'TOPOLOGY_OVERLAP': {
      const areaMatch = msg.match(/\((\d+(?:[.,]\d+)?)\s*m²\)/);
      return {
        message: areaMatch
          ? `Två användningsområden överlappar varandra (${areaMatch[1]} m²) utan åtskilda höjdskikt.`
          : 'Två användningsområden överlappar varandra utan åtskilda höjdskikt.',
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'TOPOLOGY_SLIVER_WARNING': {
      if (msg.includes('Mikroglapp')) {
        const distMatch = msg.match(/\((\d+(?:[.,]\d+)?)\s*m/);
        const katMatch = msg.match(/kategori\s+'([^']+)'/i);
        const distPart = distMatch ? ` (${distMatch[1]} m)` : '';
        const katPart = katMatch?.[1] ? ` i kategori ${katMatch[1]}` : '';
        return {
          message: `Ett mycket smalt glapp${distPart} finns mellan två egenskapsområden${katPart}.`,
          hint: humanizeIssueHint(issue.hint),
        };
      }
      const areaMatch = msg.match(/area\s+(\d+(?:[.,]\d+)?)\s*m²/);
      const areaPart = areaMatch ? ` (${areaMatch[1]} m²)` : '';
      return {
        message: `En mycket smal ytremsa (< 0,5 m bred)${areaPart} hittades i ${layerLabel}.`,
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'CATALOG_UNKNOWN_UUID':
      return {
        message: msg.includes('saknar')
          ? `Ett objekt i ${layerLabel} saknar koppling till Boverkets bestämmelsekatalog.`
          : `En bestämmelse i ${layerLabel} känns inte igen i Boverkets bestämmelsekatalog.`,
        hint: humanizeIssueHint(issue.hint),
      };

    case 'CATALOG_INACTIVE_UUID': {
      const codeMatch = msg.match(/\(([^)]*)\)/);
      const codePart = codeMatch?.[1] ? ` (${codeMatch[1]})` : '';
      const reason = msg.includes('utgången')
        ? 'har slutat gälla'
        : 'är en äldre tolkningsbestämmelse';
      return {
        message: `Bestämmelsen${codePart} i ${layerLabel} ${reason} och får inte användas i nya planer.`,
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'PROVISION_UNRESOLVED_PLACEHOLDER':
      return {
        message: `En bestämmelse i ${layerLabel} har ofyllda värden ([…] eller #) som behöver anges.`,
        hint: humanizeIssueHint(issue.hint),
      };

    case 'PBL_FORM_MISMATCH': {
      if (msg.includes('strider mot katalogens')) {
        return {
          message: `Bestämmelsens användningsform i ${layerLabel} stämmer inte överens med Boverkets katalog.`,
          hint: humanizeIssueHint(issue.hint),
        };
      }
      const overlapMatch = msg.match(
        /för\s+'([^']+)'\s+överlappar\s+\(([^)]+)\)\s+användningsområde\s+'([^']+)'\s+\(([^)]*)\)/,
      );
      if (overlapMatch) {
        const [, egForm, area, anvForm, bet] = overlapMatch;
        const betPart = bet ? ` (${bet})` : '';
        return {
          message: `Egenskapsområde för ${egForm} överlappar (${area}) ett område för ${anvForm}${betPart}.`,
          hint: humanizeIssueHint(issue.hint),
        };
      }
      if (msg.includes('ligger inne i')) {
        const formMatch = msg.match(/för\s+'([^']+)'/);
        return {
          message: formMatch
            ? `Ett objekt för ${formMatch[1]} i ${layerLabel} ligger inne i ett område med annan användningsform.`
            : `Ett objekt i ${layerLabel} ligger inne i ett område med annan användningsform.`,
          hint: humanizeIssueHint(issue.hint),
        };
      }
      return {
        message: `Ett objekt i ${layerLabel} gränsar bara till områden med annan användningsform.`,
        hint: humanizeIssueHint(issue.hint),
      };
    }

    case 'PROVISIONS_1TO1_MISMATCH': {
      const betMatch = msg.match(/\(([^,)]+),/);
      const bet = betMatch?.[1] && betMatch[1].trim() !== '-' ? `«${betMatch[1].trim()}» ` : '';
      if (msg.includes('saknas i tabellen')) {
        return {
          message: `Bestämmelsen ${bet}finns på kartan men saknas i bestämmelsetabellen.`,
          hint: 'Kör «Auto-laga topologi» eller uppdatera i Rita plan för att synkronisera bestämmelselistan.',
        };
      }
      return {
        message: `Bestämmelsen ${bet}finns i bestämmelsetabellen men används inte på kartan.`,
        hint: 'Kör «Auto-laga topologi» eller ta bort oanvänd bestämmelse i Teckenförklaring.',
      };
    }

    default:
      return {
        message: msg,
        hint: humanizeIssueHint(issue.hint),
      };
  }
}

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

      const layerEl = document.createElement('span');
      layerEl.className = 'pv-muted';
      layerEl.textContent = isMeta ? 'Planmetadata (ej ritfel)' : getSwedishLayerLabel(issue.layer);

      top.append(sevBadge, layerEl);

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

      const plainIssue = humanizeValidationIssue(issue);

      const msgEl = document.createElement('div');
      msgEl.className = 'pv-issue-msg';
      msgEl.textContent = plainIssue.message;

      mainBtn.append(top, msgEl);

      if (plainIssue.hint) {
        const hintEl = document.createElement('div');
        hintEl.className = 'pv-issue-hint';
        hintEl.textContent = `Åtgärd: ${plainIssue.hint}`;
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

      const techDetails = document.createElement('details');
      techDetails.className = 'pv-issue-tech-details';
      techDetails.setAttribute('data-testid', 'issue-tech-details');
      techDetails.addEventListener('click', (ev) => ev.stopPropagation());

      const techSummary = document.createElement('summary');
      techSummary.textContent = 'Tekniska detaljer';

      const techBody = document.createElement('div');
      techBody.className = 'pv-issue-tech-body';

      const addTechRow = (label: string, value: string, mono = true): void => {
        const row = document.createElement('div');
        row.className = 'pv-issue-tech-row';
        const lbl = document.createElement('span');
        lbl.className = 'pv-muted';
        lbl.textContent = `${label}: `;
        const valEl = document.createElement(mono ? 'code' : 'span');
        if (mono) valEl.className = 'pv-mono';
        valEl.textContent = value;
        row.append(lbl, valEl);
        techBody.appendChild(row);
      };

      addTechRow('Kod', issue.code);
      addTechRow('Lager', issue.layer);
      if (issue.objekt_uuid) {
        addTechRow(
          isMeta || issue.layer === 'planomrade' ? 'plan_uuid' : 'Objekt-ID',
          issue.objekt_uuid,
        );
      }
      if (plainIssue.message !== issue.message) {
        addTechRow('Detaljmeddelande', issue.message, false);
      }

      techDetails.append(techSummary, techBody);
      itemBody.appendChild(techDetails);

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
