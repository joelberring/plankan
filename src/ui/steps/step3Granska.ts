import {
  AlertTriangle,
  CheckCircle2,
  createElement,
  Crosshair,
  PenTool,
  RefreshCw,
  XCircle,
} from 'lucide';
import {
  NEUTRAL_PROFILE_ID,
  CATALOG_ATTRIBUTION,
  chooseBestScale,
  formatera,
  validateDetaljplan,
  type PlanLayersMap,
  type ValidationIssue,
  type ValidationReport,
  type ValidationSeverity,
} from '../../engine';
import { CanvasBackend } from '../../render/canvasBackend';
import {
  computePlanBounds,
  renderMapToPainter,
  type CadOverlayInput,
  type GrundkartaLayerRenderItem,
  type LabelPositionOverrides,
  type MapViewport,
} from '../../render/mapView';
import { getSwedishLayerLabel, I18N_SV } from '../i18n-sv';
import { setElementTooltip } from '../tooltip';

const CSS_PX_PER_MM = 96.0 / 25.4;

function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 16): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export interface Step3State {
  readonly planLayers: PlanLayersMap;
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly planFileName: string | null;
  readonly crs: string;
  readonly profileId?: string;
  readonly viewCenter: { e: number; n: number };
  readonly viewOrigin: { e: number; n: number };
  readonly scaleDenominator: number;
  readonly focusedIssue: ValidationIssue | null;
  readonly labelPositions?: LabelPositionOverrides;
}

export interface Step3Callbacks {
  readonly onFocusIssue: (issue: ValidationIssue) => void;
  readonly onOpenInEditor: (issue: ValidationIssue | null) => void;
  readonly onGoToBlad: () => void;
  readonly onRevalidate: () => void;
}

function severityLabel(sev: ValidationSeverity): string {
  if (sev === 'ERROR') return 'Fel';
  if (sev === 'WARNING') return 'Varning';
  return 'Info';
}

function overlayForIssue(
  layers: PlanLayersMap,
  issue: ValidationIssue | null,
): CadOverlayInput | undefined {
  if (!issue) return undefined;

  const selectedPolygonRings: Array<Array<[number, number]>> = [];
  const selectedLines: Array<Array<[number, number]>> = [];
  const selectedPoints: Array<[number, number]> = [];

  if (issue.objekt_uuid) {
    const allLists = [
      layers.planomrade,
      layers.anvandningsomrade,
      layers.egenskapsomrade,
      layers.egenskapslinje,
      layers.egenskapspunkt,
      layers.administrativ_bestammelse,
    ];
    for (const list of allLists) {
      for (const feat of list) {
        const uid = feat.properties.objekt_uuid ?? feat.properties.plan_uuid;
        if (String(uid ?? '') !== issue.objekt_uuid || !feat.geometry) continue;
        const g = feat.geometry;
        if (g.type === 'Polygon') {
          for (const r of g.coordinates) {
            selectedPolygonRings.push(r.map((c) => [c[0], c[1]]));
          }
        } else if (g.type === 'MultiPolygon') {
          for (const p of g.coordinates) {
            for (const r of p) {
              selectedPolygonRings.push(r.map((c) => [c[0], c[1]]));
            }
          }
        } else if (g.type === 'LineString') {
          selectedLines.push(g.coordinates.map((c) => [c[0], c[1]]));
        } else if (g.type === 'MultiLineString') {
          for (const l of g.coordinates) {
            selectedLines.push(l.map((c) => [c[0], c[1]]));
          }
        } else if (g.type === 'Point') {
          selectedPoints.push([g.coordinates[0], g.coordinates[1]]);
        }
      }
    }
  }

  const highlightPoint =
    issue.x !== null && issue.y !== null
      ? {
          x: issue.x,
          y: issue.y,
          severity:
            issue.severity === 'ERROR'
              ? ('error' as const)
              : issue.severity === 'WARNING'
                ? ('warning' as const)
                : ('info' as const),
        }
      : null;

  return {
    selectedPolygonRings,
    selectedLines,
    selectedPoints,
    highlightPoint,
  };
}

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

  const report: ValidationReport = validateDetaljplan(
    state.planLayers,
    state.crs,
    state.planFileName ?? 'detaljplan.gpkg',
  );

  let activeSeverityFilter: 'ALL' | ValidationSeverity = 'ALL';
  let localFocused: ValidationIssue | null = state.focusedIssue ?? report.issues[0] ?? null;

  // Left quick rail
  const revalidateBtn = document.createElement('button');
  revalidateBtn.type = 'button';
  revalidateBtn.className = 'pv-rail-badge';
  setElementTooltip(revalidateBtn, { title: 'Kör granskning igen', side: 'right' });
  revalidateBtn.setAttribute('aria-label', 'Kör granskning igen');
  revalidateBtn.appendChild(makeIcon(RefreshCw, 18));
  revalidateBtn.addEventListener('click', () => callbacks.onRevalidate());

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'pv-rail-badge';
  setElementTooltip(editBtn, { title: 'Åtgärda i Rita plan', side: 'right' });
  editBtn.setAttribute('aria-label', 'Åtgärda i Rita plan');
  editBtn.appendChild(makeIcon(PenTool, 18));
  editBtn.addEventListener('click', () => callbacks.onOpenInEditor(localFocused));

  railEl.append(revalidateBtn, editBtn);

  // Center stage: Traffic Light + Issues list
  const card = document.createElement('section');
  card.className = 'pv-card';

  const headerRow = document.createElement('div');
  headerRow.className = 'pv-granska-header';

  const title = document.createElement('h2');
  title.className = 'pv-card-title';
  title.textContent = I18N_SV.step3.title;

  const actions = document.createElement('div');
  actions.className = 'pv-btn-row';
  const recheckBtn = document.createElement('button');
  recheckBtn.type = 'button';
  recheckBtn.className = 'pv-btn pv-btn-sm';
  recheckBtn.setAttribute('data-testid', 'granska-revalidate-btn');
  recheckBtn.append(makeIcon(RefreshCw, 14), document.createTextNode('Kör om kontroll'));
  recheckBtn.addEventListener('click', () => callbacks.onRevalidate());

  const toBladBtn = document.createElement('button');
  toBladBtn.type = 'button';
  toBladBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  toBladBtn.textContent = 'Gå till 5. Blad & PDF →';
  toBladBtn.addEventListener('click', () => callbacks.onGoToBlad());

  actions.append(recheckBtn, toBladBtn);
  headerRow.append(title, actions);
  card.appendChild(headerRow);

  // Traffic-light banner
  const traffic = document.createElement('div');
  const statusKind =
    report.error_count > 0 ? 'red' : report.warning_count > 0 ? 'amber' : 'green';
  traffic.className = `pv-traffic-light is-${statusKind}`;
  traffic.setAttribute('data-testid', 'validation-traffic-light');
  traffic.setAttribute('data-status', statusKind);

  const icon =
    statusKind === 'green'
      ? makeIcon(CheckCircle2, 22)
      : statusKind === 'amber'
        ? makeIcon(AlertTriangle, 22)
        : makeIcon(XCircle, 22);

  const trafficBody = document.createElement('div');
  const trafficTitle = document.createElement('strong');
  trafficTitle.className = 'pv-traffic-title';
  trafficTitle.textContent =
    statusKind === 'green'
      ? 'Godkänd — Plankartan uppfyller samtliga PBL- och NGP v4.1-kontroller'
      : statusKind === 'amber'
        ? `Godkänd med ${report.warning_count} varning(ar)`
        : `${report.error_count} fel hindrar godkännande (${report.warning_count} varningar)`;

  const trafficSub = document.createElement('div');
  trafficSub.className = 'pv-traffic-stats';
  trafficSub.textContent =
    `Fel: ${report.error_count}  •  Varningar: ${report.warning_count}  •  Info: ${report.info_count}  •  ` +
    `1-till-1-tabell: ${report.summary.is_1to1_consistent ? 'Överensstämmer' : 'Avvikelse'} ` +
    `(${report.summary.map_signatures_count}/${report.summary.table_signatures_count})  •  ${CATALOG_ATTRIBUTION}`;

  trafficBody.append(trafficTitle, trafficSub);
  traffic.append(icon, trafficBody);
  card.appendChild(traffic);

  // Filter row
  const filterRow = document.createElement('div');
  filterRow.className = 'pv-filter-row';
  const filters: Array<{ id: 'ALL' | ValidationSeverity; label: string }> = [
    { id: 'ALL', label: `Alla (${report.issues.length})` },
    { id: 'ERROR', label: `Fel (${report.error_count})` },
    { id: 'WARNING', label: `Varningar (${report.warning_count})` },
    { id: 'INFO', label: `Info (${report.info_count})` },
  ];

  const issueListEl = document.createElement('div');
  issueListEl.className = 'pv-issue-list';
  issueListEl.setAttribute('data-testid', 'validation-issues-list');

  // Preview map canvas inside right panel (declare drawPreview so clicks update it cleanly)
  const previewCard = document.createElement('section');
  previewCard.className = 'pv-card';
  const previewTitle = document.createElement('h3');
  previewTitle.className = 'pv-card-title';
  previewTitle.textContent = 'Kartläge för vald kontrollpunkt';
  previewCard.appendChild(previewTitle);

  const previewViewport = document.createElement('div');
  previewViewport.className = 'pv-granska-map-viewport';
  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'pv-map-canvas';
  previewCanvas.setAttribute('data-testid', 'granska-map-canvas');
  previewViewport.appendChild(previewCanvas);
  previewCard.appendChild(previewViewport);

  let rafId = 0;
  let destroyed = false;

  const drawPreview = (): void => {
    if (destroyed) return;
    const rect = previewViewport.getBoundingClientRect();
    const cssW = Math.max(260, Math.round(rect.width || 320));
    const cssH = Math.max(200, Math.round(rect.height || 240));
    const dpr = window.devicePixelRatio || 1;
    previewCanvas.width = Math.round(cssW * dpr);
    previewCanvas.height = Math.round(cssH * dpr);
    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;

    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;

    let centerE = state.viewCenter.e;
    let centerN = state.viewCenter.n;
    let scale = state.scaleDenominator;

    if (localFocused && localFocused.x !== null && localFocused.y !== null) {
      centerE = localFocused.x;
      centerN = localFocused.y;
      scale = Math.min(scale, 500);
    } else {
      const bounds = computePlanBounds(state.planLayers);
      if (bounds) {
        centerE = 0.5 * (bounds[0] + bounds[2]);
        centerN = 0.5 * (bounds[1] + bounds[3]);
        scale = chooseBestScale(
          Math.max(10, bounds[2] - bounds[0]),
          Math.max(10, bounds[3] - bounds[1]),
          wMm,
          hMm,
        );
      }
    }

    const vp: MapViewport = {
      boxMm: [0, 0, wMm, hMm],
      centerE,
      centerN,
      scale,
      originE: state.viewOrigin.e,
      originN: state.viewOrigin.n,
      fs: 0.9,
    };

    const painter = new CanvasBackend(ctx, CSS_PX_PER_MM * dpr);
    renderMapToPainter(
      painter,
      {
        planLayers: state.planLayers,
        grundkartaLayers: state.grundkartaLayers,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: true,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: false,
        labelPositions: state.labelPositions,
        cadOverlay: overlayForIssue(state.planLayers, localFocused),
      },
      vp,
    );
  };

  const schedulePreview = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      drawPreview();
    });
  };

  const renderIssueRows = (): void => {
    issueListEl.replaceChildren();
    const visible =
      activeSeverityFilter === 'ALL'
        ? report.issues
        : report.issues.filter((it) => it.severity === activeSeverityFilter);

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
      const isFocused =
        localFocused === issue ||
        (localFocused?.code === issue.code &&
          localFocused?.objekt_uuid === issue.objekt_uuid &&
          localFocused?.message === issue.message);
      item.className = `pv-issue-item is-${issue.severity.toLowerCase()}${isFocused ? ' is-selected' : ''}`;
      item.setAttribute('data-testid', 'validation-issue-item');
      item.setAttribute('data-severity', issue.severity);
      item.setAttribute('data-code', issue.code);

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'pv-issue-main';
      mainBtn.addEventListener('click', () => {
        localFocused = issue;
        callbacks.onFocusIssue(issue);
        renderIssueRows();
        schedulePreview();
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
      layerEl.textContent = getSwedishLayerLabel(issue.layer);

      top.append(sevBadge, codeEl, layerEl);

      if (issue.x !== null && issue.y !== null) {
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

      const itemActions = document.createElement('div');
      itemActions.className = 'pv-issue-actions';

      if (issue.x !== null && issue.y !== null) {
        const zoomIssueBtn = document.createElement('button');
        zoomIssueBtn.type = 'button';
        zoomIssueBtn.className = 'pv-btn pv-btn-sm';
        zoomIssueBtn.title = 'Centrera kartan på felet';
        zoomIssueBtn.append(makeIcon(Crosshair, 14), document.createTextNode('Visa'));
        zoomIssueBtn.addEventListener('click', () => {
          localFocused = issue;
          callbacks.onFocusIssue(issue);
          renderIssueRows();
          schedulePreview();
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

      item.append(mainBtn, itemActions);
      issueListEl.appendChild(item);
    }
  };

  for (const f of filters) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = activeSeverityFilter === f.id ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
    btn.textContent = f.label;
    btn.addEventListener('click', () => {
      activeSeverityFilter = f.id;
      for (const child of Array.from(filterRow.children)) {
        child.classList.remove('is-toggled');
      }
      btn.classList.add('is-toggled');
      renderIssueRows();
    });
    filterRow.appendChild(btn);
  }

  renderIssueRows();
  card.append(filterRow, issueListEl);
  stageEl.appendChild(card);

  // Right panel: Preview map + Layer summary
  panelEl.appendChild(previewCard);

  const summaryCard = document.createElement('section');
  summaryCard.className = 'pv-card';
  const sumTitle = document.createElement('h3');
  sumTitle.className = 'pv-card-title';
  sumTitle.textContent = 'Kontrollsammanfattning';
  summaryCard.appendChild(sumTitle);

  const kv = document.createElement('div');
  kv.className = 'pv-kv-grid';
  const rows: Array<[string, string]> = [
    ['Planområde', String(report.summary.planomrade_count)],
    ['Användningsområden', String(report.summary.anvandningsomrade_count)],
    ['Egenskapsområden', String(report.summary.egenskapsomrade_count)],
    ['Egenskapslinjer', String(report.summary.egenskapslinje_count)],
    ['Egenskapspunkter', String(report.summary.egenskapspunkt_count)],
    ['Adm. bestämmelser', String(report.summary.administrativ_bestammelse_count)],
    ['1-till-1 (karta / tabell)', `${report.summary.map_signatures_count} / ${report.summary.table_signatures_count}`],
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
  summaryCard.appendChild(kv);
  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib pv-mt-sm';
  attrib.textContent = CATALOG_ATTRIBUTION;
  summaryCard.appendChild(attrib);
  panelEl.appendChild(summaryCard);

  const resizeObserver = new ResizeObserver(() => schedulePreview());
  resizeObserver.observe(previewViewport);
  schedulePreview();

  return () => {
    destroyed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    resizeObserver.disconnect();
  };
}
