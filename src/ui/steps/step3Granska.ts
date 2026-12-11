import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  createElement,
  Crosshair,
  Download,
  PenTool,
  RefreshCw,
  Wrench,
  XCircle,
} from 'lucide';
import {
  NEUTRAL_PROFILE_ID,
  CATALOG_ATTRIBUTION,
  chooseBestScale,
  computePlanKeyFigures,
  extractPlanMetadata,
  formatera,
  formateraHogst,
  formatKeyFiguresClipboardTable,
  formatKeyFiguresCsv,
  repairPlanTopology,
  validateDetaljplan,
  type EngineFeature,
  type FeatureProperties,
  type PlanKeyFiguresReport,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanProject,
  type PropertyScalar,
  type TopologyRepairResult,
  type ValidationIssue,
  type ValidationReport,
  type ValidationSeverity,
} from '../../engine';
import { saveBinaryFile } from '../../io/files';
import { getCachedEngineFeaturesForGpkgLayer, type GpkgDocument } from '../../io/gpkg';
import { CanvasBackend } from '../../render/canvasBackend';
import {
  computePlanBounds,
  computeRobustGrundkartaBounds,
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
  readonly grundkartaDoc?: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly planMetadata?: PlanMetadata | null;
  readonly crs: string;
  readonly profileId?: string;
  readonly viewCenter: { e: number; n: number };
  readonly viewOrigin: { e: number; n: number };
  readonly scaleDenominator: number;
  readonly focusedIssue: ValidationIssue | null;
  readonly labelPositions?: LabelPositionOverrides;
  readonly collapsedPanelSections?: Set<string>;
  readonly feedback?: { readonly kind: 'ok' | 'err'; readonly message: string } | null;
}

export interface Step3Callbacks {
  readonly onFocusIssue: (issue: ValidationIssue) => void;
  readonly onOpenInEditor: (issue: ValidationIssue | null) => void;
  readonly onGoToBlad: () => void;
  readonly onRevalidate: () => void;
  readonly onApplyRepairedProject?: (project: PlanProject, result: TopologyRepairResult) => void;
  readonly onFeedback?: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  readonly onUpdateMetadata?: (patch: Partial<PlanMetadata>) => void;
  readonly onGoToTeckenforklaring?: () => void;
}

function severityLabel(sev: ValidationSeverity): string {
  if (sev === 'ERROR') return 'Fel';
  if (sev === 'WARNING') return 'Varning';
  return 'Info';
}

function fallbackPlanMetadata(crs: string): PlanMetadata {
  return {
    plan_uuid: '00000000-0000-4000-8000-000000000000',
    kommunkod: null,
    kommunnamn: null,
    plannamn: 'Detaljplan',
    diarienummer: null,
    aktbeteckning: null,
    lagrum: 'PBL (2010:900)',
    status: null,
    skede: null,
    datum_paborjad: null,
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: null,
    crs_plan: crs,
    crs_hojd: 'RH 2000',
    grundkarta_datum: null,
    upprattad_av: null,
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };
}

export function isMetadataIssue(issue: ValidationIssue | null | undefined): boolean {
  return Boolean(issue && issue.code.startsWith('META_'));
}

export type MetaQuickFixField =
  | 'diarienummer'
  | 'kommunnamn'
  | 'plannamn'
  | 'huvudmannaskap'
  | 'kommunkod'
  | 'genomforandetid_ar';

const META_REQUIRED_FIELDS: ReadonlySet<MetaQuickFixField> = new Set([
  'diarienummer',
  'kommunnamn',
  'plannamn',
  'huvudmannaskap',
  'kommunkod',
]);

export function detectMetadataQuickFixField(issue: ValidationIssue): MetaQuickFixField | null {
  if (
    issue.code === 'META_GENOMFORANDETID' ||
    issue.code === 'META_GENOMFORANDETID_RANGE'
  ) {
    return 'genomforandetid_ar';
  }
  if (issue.code === 'META_REQUIRED_FIELD') {
    const quoted = issue.message.match(
      /'(diarienummer|kommunnamn|plannamn|huvudmannaskap|kommunkod)'/i,
    );
    if (quoted) {
      const f = quoted[1].toLowerCase() as MetaQuickFixField;
      if (META_REQUIRED_FIELDS.has(f)) return f;
    }
    const lowerMsg = issue.message.toLowerCase();
    for (const candidate of META_REQUIRED_FIELDS) {
      if (lowerMsg.includes(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function guardInlineInputShortcuts(el: HTMLElement, onEnter?: () => void): void {
  el.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
      return;
    }
    ev.stopPropagation();
    if (ev.key === 'Enter' && onEnter) {
      ev.preventDefault();
      onEnter();
    }
  });
  el.addEventListener('keyup', (ev) => {
    ev.stopPropagation();
  });
  el.addEventListener('keypress', (ev) => {
    ev.stopPropagation();
  });
}

function buildInlineMetaQuickFix(
  field: MetaQuickFixField,
  layers: PlanLayersMap,
  fallbackMeta: PlanMetadata | null | undefined,
  onSave: (patch: Partial<PlanMetadata>) => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pv-meta-quickfix';
  wrap.style.display = 'flex';
  wrap.style.flexWrap = 'wrap';
  wrap.style.alignItems = 'center';
  wrap.style.gap = '6px';
  wrap.style.marginTop = '8px';
  wrap.addEventListener('click', (ev) => ev.stopPropagation());

  const planProps = layers.planomrade[0]?.properties;
  const errEl = document.createElement('div');
  errEl.className = 'pv-issue-hint';
  errEl.style.color = 'var(--status-err-fg, #b91c1c)';
  errEl.style.width = '100%';
  errEl.hidden = true;

  const showInlineErr = (msg: string, focusEl: HTMLElement): void => {
    errEl.textContent = msg;
    errEl.hidden = false;
    focusEl.focus();
  };

  let controlEl: HTMLInputElement | HTMLSelectElement;
  let submitFix: () => void;

  if (field === 'huvudmannaskap') {
    const sel = document.createElement('select');
    sel.className = 'pv-select pv-select-sm';
    sel.setAttribute('data-testid', 'granska-meta-huvudmannaskap-input');
    sel.setAttribute('aria-label', 'Huvudmannaskap');
    const current = String(
      planProps?.huvudmannaskap ?? fallbackMeta?.huvudmannaskap ?? 'Kommunalt',
    ).toLowerCase();
    for (const val of ['Kommunalt', 'Enskilt'] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val;
      if (current === val.toLowerCase()) {
        opt.selected = true;
      }
      sel.appendChild(opt);
    }
    controlEl = sel;
    submitFix = () => {
      errEl.hidden = true;
      onSave({ huvudmannaskap: sel.value || 'Kommunalt' });
    };
    guardInlineInputShortcuts(sel, submitFix);
  } else if (field === 'genomforandetid_ar') {
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = '5';
    inp.max = '15';
    inp.step = '1';
    inp.className = 'pv-num-input';
    inp.placeholder = '5–15 år';
    inp.setAttribute('data-testid', 'granska-meta-genomforandetid_ar-input');
    inp.setAttribute('aria-label', 'Genomförandetid (år)');
    const raw = planProps?.genomforandetid_ar ?? fallbackMeta?.genomforandetid_ar;
    inp.value = raw !== null && raw !== undefined ? String(raw) : '';
    controlEl = inp;
    submitFix = () => {
      const val = Number(inp.value.trim());
      if (!Number.isInteger(val) || val < 5 || val > 15) {
        showInlineErr('Ange ett heltal mellan 5 och 15 år.', inp);
        return;
      }
      errEl.hidden = true;
      onSave({ genomforandetid_ar: val });
    };
    guardInlineInputShortcuts(inp, submitFix);
  } else {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'pv-input';
    inp.style.flex = '1 1 180px';
    inp.style.minWidth = '140px';
    inp.setAttribute('data-testid', `granska-meta-${field}-input`);

    const metaLabels: Record<'diarienummer' | 'kommunnamn' | 'plannamn' | 'kommunkod', [string, string]> = {
      diarienummer: ['Diarienummer', 'T.ex. Dnr 2026-001'],
      kommunnamn: ['Kommunnamn', 'T.ex. Stockholm'],
      plannamn: ['Plannamn', 'T.ex. Kvarteret Solen'],
      kommunkod: ['Kommunkod', '4 siffror (t.ex. 0180)'],
    };
    const [ariaLabel, placeholder] = metaLabels[field];
    inp.setAttribute('aria-label', ariaLabel);
    inp.placeholder = placeholder;
    if (field === 'kommunkod') {
      inp.maxLength = 4;
      inp.inputMode = 'numeric';
    }
    const raw = planProps?.[field] ?? fallbackMeta?.[field];
    inp.value = raw !== null && raw !== undefined ? String(raw) : '';
    controlEl = inp;
    submitFix = () => {
      const trimmed = inp.value.trim();
      if (field === 'kommunkod') {
        if (!/^\d{4}$/.test(trimmed)) {
          showInlineErr('Ange 4-siffrig kommunkod (t.ex. 0180).', inp);
          return;
        }
        errEl.hidden = true;
        onSave({ kommunkod: trimmed });
        return;
      }
      if (!trimmed) {
        showInlineErr(`${ariaLabel} får inte vara tomt.`, inp);
        return;
      }
      errEl.hidden = true;
      onSave({ [field]: trimmed } as Partial<PlanMetadata>);
    };
    guardInlineInputShortcuts(inp, submitFix);
  }

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  saveBtn.setAttribute('data-testid', 'granska-meta-save-btn');
  saveBtn.textContent = 'Spara';
  saveBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    submitFix();
  });

  wrap.append(controlEl, saveBtn, errEl);
  return wrap;
}

export function overlayForIssue(
  layers: PlanLayersMap,
  issue: ValidationIssue | null,
): CadOverlayInput | undefined {
  if (!issue) return undefined;
  if (isMetadataIssue(issue)) {
    return {
      selectedPolygonRings: [],
      selectedLines: [],
      selectedPoints: [],
      highlightPoint: null,
    };
  }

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
    issue.x !== null &&
    issue.y !== null &&
    Number.isFinite(issue.x) &&
    Number.isFinite(issue.y)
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

function collectGrundkartaTableFeatures(
  grundkartaDoc: GpkgDocument | null | undefined,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  tableName: string,
): EngineFeature[] {
  const raw = grundkartaDoc?.layers[tableName];
  if (raw) {
    return [...getCachedEngineFeaturesForGpkgLayer(raw)];
  }
  const out: EngineFeature[] = [];
  for (const item of grundkartaLayers) {
    if (item.tableName === tableName) {
      out.push(...item.features);
    }
  }
  return out;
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

  let activeLayers: PlanLayersMap = state.planLayers;
  let currentPlanMetadata: PlanMetadata =
    state.planMetadata ??
    extractPlanMetadata(activeLayers.planomrade) ??
    fallbackPlanMetadata(state.crs);
  let report: ValidationReport = validateDetaljplan(
    activeLayers,
    state.crs,
    state.planFileName ?? 'detaljplan.gpkg',
  );

  let activeSeverityFilter: 'ALL' | ValidationSeverity = 'ALL';
  const focusedStillExists =
    state.focusedIssue !== null &&
    report.issues.some(
      (it) =>
        it.code === state.focusedIssue!.code &&
        it.objekt_uuid === state.focusedIssue!.objekt_uuid &&
        it.message === state.focusedIssue!.message,
    );
  let localFocused: ValidationIssue | null = focusedStillExists
    ? state.focusedIssue
    : (report.issues[0] ?? null);

  // Key figures interactive settings
  let floorHeightM = 3.0;
  let apartmentSizeM2 = 70;
  let adjacentBufferM = 25;

  const gkFastighetsgranser = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_fastighetsgranser',
  );
  const gkFastighetstexter = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_fastighetstexter',
  );
  const gkOvrigtText = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_ovrigt',
  );
  const gkHojdkurvor = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_hojdkurvor',
  );

  let rafId = 0;
  let bgRafId = 0;
  let destroyed = false;

  // 1. Full-bleed background plan canvas (non-interactive, auto-framed shifted right)
  const bgWrap = document.createElement('div');
  bgWrap.className = 'pv-granska-bg';
  bgWrap.setAttribute('aria-hidden', 'true');
  const bgCanvas = document.createElement('canvas');
  bgCanvas.className = 'pv-map-canvas';
  bgCanvas.setAttribute('data-testid', 'granska-bg-map-canvas');
  bgWrap.appendChild(bgCanvas);
  stageEl.appendChild(bgWrap);

  const drawBackgroundMap = (): void => {
    if (destroyed) return;
    const rect = bgWrap.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || window.innerWidth || 1200));
    const cssH = Math.max(240, Math.round(rect.height || window.innerHeight || 800));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (bgCanvas.width !== targetW || bgCanvas.height !== targetH) {
      bgCanvas.width = targetW;
      bgCanvas.height = targetH;
    }
    const ctx = bgCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;
    const planBounds = computePlanBounds(activeLayers);
    const gkBounds =
      !planBounds && state.grundkartaLayers.length > 0
        ? computeRobustGrundkartaBounds(state.grundkartaLayers)?.bounds ?? null
        : null;
    const bounds = planBounds ?? gkBounds;

    let planCx = state.viewCenter.e;
    let planCy = state.viewCenter.n;
    let bgScale = state.scaleDenominator;
    let shiftRightMm = 0;
    let shiftUpMm = 0;

    if (bounds) {
      planCx = 0.5 * (bounds[0] + bounds[2]);
      planCy = 0.5 * (bounds[1] + bounds[3]);
      const spanE = Math.max(20, bounds[2] - bounds[0]);
      const spanN = Math.max(20, bounds[3] - bounds[1]);

      if (cssW >= 900) {
        // Open region between left review card (left: 16..min(640, 50vw))
        // and bottom-right Kontrollsammanfattning card (right: 16..306px)
        const openLeftPx = Math.min(640, cssW * 0.5) + 28;
        const openRightPx = Math.max(openLeftPx + 180, cssW - 318);
        const openTopPx = 88;
        const openBottomPx = Math.max(openTopPx + 180, cssH * 0.64);
        const openWMm = Math.max(40, (openRightPx - openLeftPx) / CSS_PX_PER_MM);
        const openHMm = Math.max(40, (openBottomPx - openTopPx) / CSS_PX_PER_MM);
        const rawScale = Math.max(spanE / (openWMm * 0.84), spanN / (openHMm * 0.84)) * 1000.0;
        bgScale = Math.max(200, rawScale);
        const targetCenterX = 0.5 * (openLeftPx + openRightPx);
        const targetCenterY = 0.5 * (openTopPx + openBottomPx);
        shiftRightMm = (targetCenterX - cssW * 0.5) / CSS_PX_PER_MM;
        shiftUpMm = (cssH * 0.5 - targetCenterY) / CSS_PX_PER_MM;
      } else {
        bgScale = chooseBestScale(spanE, spanN, wMm * 0.78, hMm * 0.68);
      }
    }

    const worldMetersPerMm = Math.max(1, bgScale) / 1000.0;

    const vp: MapViewport = {
      boxMm: [0, 0, wMm, hMm],
      centerE: planCx - shiftRightMm * worldMetersPerMm,
      centerN: planCy - shiftUpMm * worldMetersPerMm,
      scale: bgScale,
      originE: state.viewOrigin.e,
      originN: state.viewOrigin.n,
      fs: 0.95,
    };

    const painter = new CanvasBackend(ctx, CSS_PX_PER_MM * dpr);
    renderMapToPainter(
      painter,
      {
        planLayers: activeLayers,
        grundkartaLayers: state.grundkartaLayers,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: false,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: false,
        skipBackground: true,
        labelPositions: state.labelPositions,
        cadOverlay: overlayForIssue(activeLayers, localFocused),
      },
      vp,
    );
  };

  const scheduleBackgroundMap = (): void => {
    if (bgRafId !== 0) return;
    bgRafId = window.requestAnimationFrame(() => {
      bgRafId = 0;
      drawBackgroundMap();
    });
  };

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
    activeLayers.planomrade.length === 0 && activeLayers.anvandningsomrade.length === 0;
  autoRepairBtn.append(makeIcon(Wrench, 14), document.createTextNode(I18N_SV.step3.autoRepairBtn));

  const recheckBtn = document.createElement('button');
  recheckBtn.type = 'button';
  recheckBtn.className = 'pv-btn pv-btn-sm';
  recheckBtn.setAttribute('data-testid', 'granska-revalidate-btn');
  recheckBtn.append(makeIcon(RefreshCw, 14), document.createTextNode('Kör om kontroll'));

  const toBladBtn = document.createElement('button');
  toBladBtn.type = 'button';
  toBladBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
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

  // Traffic-light banner
  const traffic = document.createElement('div');
  traffic.setAttribute('data-testid', 'validation-traffic-light');
  const trafficBody = document.createElement('div');
  const trafficTitle = document.createElement('strong');
  trafficTitle.className = 'pv-traffic-title';
  const trafficSub = document.createElement('div');
  trafficSub.className = 'pv-traffic-stats';
  trafficBody.append(trafficTitle, trafficSub);

  const renderTrafficLight = (): void => {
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
  renderTrafficLight();
  card.append(traffic, repairSummaryEl);

  // Filter row
  const filterRow = document.createElement('div');
  filterRow.className = 'pv-filter-row';

  const issueListEl = document.createElement('div');
  issueListEl.className = 'pv-issue-list';
  issueListEl.setAttribute('data-testid', 'validation-issues-list');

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

  const drawPreview = (): void => {
    if (destroyed) return;
    const rect = previewViewport.getBoundingClientRect();
    const cssW = Math.max(240, Math.round(rect.width || 256));
    const cssH = Math.max(160, Math.round(rect.height || 180));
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

    if (
      localFocused &&
      !isMetadataIssue(localFocused) &&
      localFocused.x !== null &&
      localFocused.y !== null &&
      Number.isFinite(localFocused.x) &&
      Number.isFinite(localFocused.y)
    ) {
      centerE = localFocused.x;
      centerN = localFocused.y;
      scale = Math.min(scale, 500);
    } else {
      const bounds = computePlanBounds(activeLayers);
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
        planLayers: activeLayers,
        grundkartaLayers: state.grundkartaLayers,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: true,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: false,
        labelPositions: state.labelPositions,
        cadOverlay: overlayForIssue(activeLayers, localFocused),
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

  const kv = document.createElement('div');
  kv.className = 'pv-kv-grid';
  const renderSummaryKv = (): void => {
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

  let renderFilterButtons: () => void = () => {};

  const applyInlineMetadataPatch = (patch: Partial<PlanMetadata>): void => {
    activeLayers = {
      ...activeLayers,
      planomrade: activeLayers.planomrade.map((feat) => {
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
    currentPlanMetadata = {
      ...currentPlanMetadata,
      ...patch,
    };
    report = validateDetaljplan(
      activeLayers,
      state.crs,
      state.planFileName ?? 'detaljplan.gpkg',
    );
    const stillExists =
      localFocused !== null &&
      report.issues.some(
        (it) =>
          it.code === localFocused!.code &&
          it.objekt_uuid === localFocused!.objekt_uuid &&
          it.message === localFocused!.message,
      );
    if (!stillExists) {
      localFocused = report.issues[0] ?? null;
    }

    renderTrafficLight();
    renderFilterButtons();
    renderIssueRows();
    renderSummaryKv();
    schedulePreview();
    scheduleBackgroundMap();
    setRepairBanner('ok', 'Planmetadata sparad — kontrollen har uppdaterats.');

    callbacks.onUpdateMetadata?.(patch);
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
      const isMeta = isMetadataIssue(issue);
      const isFocused =
        localFocused === issue ||
        (localFocused?.code === issue.code &&
          localFocused?.objekt_uuid === issue.objekt_uuid &&
          localFocused?.message === issue.message);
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
        localFocused = issue;
        callbacks.onFocusIssue(issue);
        renderIssueRows();
        schedulePreview();
        scheduleBackgroundMap();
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
              activeLayers,
              currentPlanMetadata,
              applyInlineMetadataPatch,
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
            localFocused = issue;
            callbacks.onFocusIssue(issue);
            renderIssueRows();
            schedulePreview();
            scheduleBackgroundMap();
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

  renderFilterButtons = (): void => {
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
        activeSeverityFilter === f.id ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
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
  };

  renderFilterButtons();
  renderIssueRows();
  card.append(filterRow, issueListEl);

  // Key Figures & Affected Properties section inside floating review card
  const kfCard = document.createElement('section');
  kfCard.className = 'pv-mt-sm';
  kfCard.style.borderTop = 'var(--border-subtle)';
  kfCard.style.paddingTop = '12px';
  kfCard.setAttribute('data-testid', 'granska-key-figures');

  const kfHeader = document.createElement('div');
  kfHeader.className = 'pv-layer-header-row';

  const kfTitle = document.createElement('h3');
  kfTitle.className = 'pv-panel-subheading';
  kfTitle.style.margin = '0';
  kfTitle.textContent = I18N_SV.step3.keyFiguresHeading;

  const kfHeaderActions = document.createElement('div');
  kfHeaderActions.className = 'pv-btn-row';

  const copyTableBtn = document.createElement('button');
  copyTableBtn.type = 'button';
  copyTableBtn.className = 'pv-btn pv-btn-sm';
  copyTableBtn.setAttribute('data-testid', 'kf-copy-table-btn');
  copyTableBtn.append(makeIcon(Copy, 14), document.createTextNode(I18N_SV.step3.copyTableBtn));

  const downloadCsvBtn = document.createElement('button');
  downloadCsvBtn.type = 'button';
  downloadCsvBtn.className = 'pv-btn pv-btn-sm';
  downloadCsvBtn.setAttribute('data-testid', 'kf-download-csv-btn');
  downloadCsvBtn.append(
    makeIcon(Download, 14),
    document.createTextNode(I18N_SV.step3.downloadCsvBtn),
  );

  let kfCollapsed = state.collapsedPanelSections?.has('step3:keyfigures') ?? false;
  const kfToggleBtn = document.createElement('button');
  kfToggleBtn.type = 'button';
  kfToggleBtn.className = 'pv-btn pv-btn-sm';
  kfToggleBtn.setAttribute('data-testid', 'kf-collapse-btn');

  kfHeaderActions.append(copyTableBtn, downloadCsvBtn, kfToggleBtn);
  kfHeader.append(kfTitle, kfHeaderActions);
  kfCard.appendChild(kfHeader);

  const kfBody = document.createElement('div');

  const syncKfCollapse = (): void => {
    kfToggleBtn.setAttribute('aria-expanded', String(!kfCollapsed));
    kfToggleBtn.textContent = kfCollapsed ? 'Visa ▼' : 'Fäll in ▲';
    kfBody.hidden = kfCollapsed;
  };
  syncKfCollapse();
  kfToggleBtn.addEventListener('click', () => {
    kfCollapsed = !kfCollapsed;
    if (state.collapsedPanelSections) {
      if (kfCollapsed) state.collapsedPanelSections.add('step3:keyfigures');
      else state.collapsedPanelSections.delete('step3:keyfigures');
    }
    syncKfCollapse();
  });

  // Inline adjustable controls
  const controlsBar = document.createElement('div');
  controlsBar.className = 'pv-controls-inline';

  const makeNumericControl = (
    id: string,
    labelText: string,
    testId: string,
    initialValue: number,
    min: number,
    max: number,
    step: number,
    onValue: (n: number) => void,
  ): HTMLInputElement => {
    const field = document.createElement('div');
    field.className = 'pv-field';
    const lbl = document.createElement('label');
    lbl.htmlFor = id;
    lbl.textContent = labelText;
    const inp = document.createElement('input');
    inp.id = id;
    inp.type = 'number';
    inp.className = 'pv-num-input';
    inp.setAttribute('data-testid', testId);
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(initialValue);
    const handle = (): void => {
      const parsed = Number(inp.value);
      if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
        onValue(parsed);
      }
    };
    inp.addEventListener('input', handle);
    inp.addEventListener('change', handle);
    field.append(lbl, inp);
    controlsBar.appendChild(field);
    return inp;
  };

  const kpiGridEl = document.createElement('div');
  kpiGridEl.className = 'pv-kpi-grid';
  kpiGridEl.setAttribute('data-testid', 'kf-kpi-grid');

  const kfFeedbackEl = document.createElement('div');
  kfFeedbackEl.hidden = true;
  kfFeedbackEl.setAttribute('role', 'status');

  const usageWrapEl = document.createElement('div');
  const affectedWrapEl = document.createElement('div');

  const kfAttrib = document.createElement('p');
  kfAttrib.className = 'pv-attrib pv-mt-sm';
  kfAttrib.textContent = CATALOG_ATTRIBUTION;

  let currentKfReport: PlanKeyFiguresReport = computePlanKeyFigures(activeLayers, {
    floorHeightM,
    apartmentSizeM2,
    adjacentBufferM,
    gkFastighetsgranser,
    gkFastighetstexter,
    gkOvrigtText,
    gkHojdkurvor,
  });

  const renderKeyFiguresContent = (): void => {
    currentKfReport = computePlanKeyFigures(activeLayers, {
      floorHeightM,
      apartmentSizeM2,
      adjacentBufferM,
      gkFastighetsgranser,
      gkFastighetstexter,
      gkOvrigtText,
      gkHojdkurvor,
    });
    const r = currentKfReport;

    // 1. KPI cards
    kpiGridEl.replaceChildren();
    const kpiItems: ReadonlyArray<{
      readonly label: string;
      readonly value: string;
      readonly sub?: string;
    }> = [
      {
        label: 'Planområde',
        value: `${formatera(r.planAreaM2, 1)} m²`,
        sub: `${formatera(r.planAreaHa, 4)} ha`,
      },
      { label: 'Max BYA', value: `${formatera(r.allowedByaM2, 1)} m²` },
      {
        label: 'Uppskattad BTA',
        value: `${formatera(r.estimatedBtaM2, 1)} m²`,
        sub: `Volym ${formatera(r.estimatedVolumeM3, 0)} m³`,
      },
      {
        label: 'e-tal (BTA/BYA)',
        value: `${r.exploateringstalBta !== null ? formatera(r.exploateringstalBta, 2) : '–'} / ${r.exploateringstalBya !== null ? formatera(r.exploateringstalBya, 2) : '–'}`,
      },
      {
        label: 'Uppskattade bostäder',
        value: `${r.estimatedDwellingCount} st`,
        sub: `à ${formateraHogst(r.apartmentSizeM2, 0)} m²`,
      },
      { label: 'Kvartersmark', value: `${formatera(r.kvartersmarkM2, 1)} m²` },
      { label: 'Allmän plats', value: `${formatera(r.allmanPlatsM2, 1)} m²` },
      { label: 'Byggbar yta', value: `${formatera(r.buildableAreaM2, 1)} m²` },
      { label: 'Prickmark', value: `${formatera(r.prickmarkM2, 1)} m²` },
      { label: 'Korsmark', value: `${formatera(r.korsmarkM2, 1)} m²` },
      { label: 'Grönyteandel', value: `${formatera(r.greenSharePct, 1)} %` },
    ];

    for (const item of kpiItems) {
      const cardEl = document.createElement('div');
      cardEl.className = 'pv-kpi-card';
      const lblEl = document.createElement('span');
      lblEl.className = 'pv-kpi-label';
      lblEl.textContent = item.label;
      const valEl = document.createElement('span');
      valEl.className = 'pv-kpi-value';
      valEl.textContent = item.value;
      cardEl.append(lblEl, valEl);
      if (item.sub) {
        const subEl = document.createElement('span');
        subEl.className = 'pv-kpi-sub';
        subEl.textContent = item.sub;
        cardEl.appendChild(subEl);
      }
      kpiGridEl.appendChild(cardEl);
    }

    // 2. Usage breakdown table
    usageWrapEl.replaceChildren();
    const usageHeading = document.createElement('h4');
    usageHeading.className = 'pv-panel-subheading';
    usageHeading.textContent = I18N_SV.step3.usageBreakdownHeading;
    usageWrapEl.appendChild(usageHeading);

    if (r.usageBreakdown.length === 0) {
      const emptyUsage = document.createElement('p');
      emptyUsage.className = 'pv-muted';
      emptyUsage.setAttribute('data-testid', 'kf-empty-plan-note');
      emptyUsage.textContent =
        r.planAreaM2 <= 0
          ? 'Planområdet och användningsområden är tomma. Rita planen i Rita plan för att beräkna nyckeltal.'
          : 'Inga ritade användningsområden ännu.';
      usageWrapEl.appendChild(emptyUsage);
    } else {
      const table = document.createElement('table');
      table.className = 'pv-table-compact';
      table.setAttribute('data-testid', 'kf-usage-table');
      const thead = document.createElement('thead');
      const hTr = document.createElement('tr');
      for (const [colLabel, isNum] of [
        ['Beteckning', false],
        ['Användningsform', false],
        ['Area (m²)', true],
        ['Area (ha)', true],
        ['Andel (%)', true],
      ] as const) {
        const th = document.createElement('th');
        th.textContent = colLabel;
        if (isNum) th.className = 'is-num';
        hTr.appendChild(th);
      }
      thead.appendChild(hTr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const u of r.usageBreakdown) {
        const tr = document.createElement('tr');
        const tdBet = document.createElement('td');
        tdBet.className = 'pv-mono';
        tdBet.textContent = u.beteckning;
        const tdForm = document.createElement('td');
        tdForm.textContent = u.anvandningsform;
        const tdM2 = document.createElement('td');
        tdM2.className = 'is-num';
        tdM2.textContent = formatera(u.areaM2, 1);
        const tdHa = document.createElement('td');
        tdHa.className = 'is-num';
        tdHa.textContent = formatera(u.areaHa, 4);
        const tdPct = document.createElement('td');
        tdPct.className = 'is-num';
        tdPct.textContent = `${formatera(u.sharePct, 1)} %`;
        tr.append(tdBet, tdForm, tdM2, tdHa, tdPct);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      usageWrapEl.appendChild(table);
    }

    // 3. Affected properties table (5 kap. 9 § PBL)
    affectedWrapEl.replaceChildren();
    const affectedHeading = document.createElement('h4');
    affectedHeading.className = 'pv-panel-subheading';
    affectedHeading.textContent = `${I18N_SV.step3.affectedPropertiesHeading} (5 kap. 9 § PBL)`;
    affectedWrapEl.appendChild(affectedHeading);

    if (r.affectedProperties.length === 0) {
      const emptyProps = document.createElement('p');
      emptyProps.className = 'pv-muted';
      emptyProps.textContent = I18N_SV.step3.noAffectedProperties;
      affectedWrapEl.appendChild(emptyProps);
    } else {
      const table = document.createElement('table');
      table.className = 'pv-table-compact';
      table.setAttribute('data-testid', 'kf-affected-table');
      const thead = document.createElement('thead');
      const hTr = document.createElement('tr');
      for (const [colLabel, isNum] of [
        [I18N_SV.step3.affectedColProperty, false],
        [I18N_SV.step3.affectedColRelation, false],
        ['Avstånd (m)', true],
        [I18N_SV.step3.affectedColArea, true],
        [I18N_SV.step3.affectedColShare, true],
        [I18N_SV.step3.affectedColUsage, false],
      ] as const) {
        const th = document.createElement('th');
        th.textContent = colLabel;
        if (isNum) th.className = 'is-num';
        hTr.appendChild(th);
      }
      thead.appendChild(hTr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const p of r.affectedProperties) {
        const tr = document.createElement('tr');
        const tdProp = document.createElement('td');
        tdProp.className = 'pv-mono';
        tdProp.textContent = p.fastighetsbeteckning;
        const tdRel = document.createElement('td');
        tdRel.textContent =
          p.relation === 'inom_planomrade'
            ? I18N_SV.step3.relationInside
            : I18N_SV.step3.relationNeighbor;
        const tdDist = document.createElement('td');
        tdDist.className = 'is-num';
        tdDist.textContent =
          p.relation === 'inom_planomrade' ? '0' : formateraHogst(p.minDistanceM, 1);
        const tdArea = document.createElement('td');
        tdArea.className = 'is-num';
        tdArea.textContent = formatera(p.affectedAreaM2, 1);
        const tdShare = document.createElement('td');
        tdShare.className = 'is-num';
        tdShare.textContent = `${formatera(p.shareOfPlanPct, 1)} %`;
        const tdUsage = document.createElement('td');
        tdUsage.className = 'pv-mono';
        tdUsage.textContent = p.usageCodes.length > 0 ? p.usageCodes.join(', ') : '–';
        tr.append(tdProp, tdRel, tdDist, tdArea, tdShare, tdUsage);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      affectedWrapEl.appendChild(table);
    }
  };

  makeNumericControl(
    'pv-kf-floor-height',
    I18N_SV.step3.floorHeightLabel,
    'kf-floor-height',
    floorHeightM,
    1.5,
    10,
    0.1,
    (val) => {
      floorHeightM = val;
      renderKeyFiguresContent();
    },
  );
  makeNumericControl(
    'pv-kf-apartment-size',
    I18N_SV.step3.apartmentSizeLabel,
    'kf-apartment-size',
    apartmentSizeM2,
    15,
    500,
    5,
    (val) => {
      apartmentSizeM2 = val;
      renderKeyFiguresContent();
    },
  );
  makeNumericControl(
    'pv-kf-adjacent-buffer',
    I18N_SV.step3.adjacentBufferLabel,
    'kf-adjacent-buffer',
    adjacentBufferM,
    0,
    500,
    5,
    (val) => {
      adjacentBufferM = val;
      renderKeyFiguresContent();
    },
  );

  renderKeyFiguresContent();
  kfBody.append(controlsBar, kfFeedbackEl, kpiGridEl, usageWrapEl, affectedWrapEl, kfAttrib);
  kfCard.appendChild(kfBody);
  card.appendChild(kfCard);
  stageEl.appendChild(card);

  const setKfFeedback = (kind: 'ok' | 'err' | null, message: string | null): void => {
    if (!kind || !message) {
      kfFeedbackEl.hidden = true;
      kfFeedbackEl.textContent = '';
      kfFeedbackEl.className = '';
      return;
    }
    kfFeedbackEl.hidden = false;
    kfFeedbackEl.className =
      kind === 'ok' ? 'pv-workflow-tip pv-mt-sm' : 'pv-non-binding-stamp pv-mt-sm';
    kfFeedbackEl.textContent = message;
  };

  copyTableBtn.addEventListener('click', () => {
    void (async () => {
      const { html, tsv } = formatKeyFiguresClipboardTable(currentKfReport);
      try {
        if (
          typeof navigator !== 'undefined' &&
          navigator.clipboard &&
          typeof navigator.clipboard.write === 'function' &&
          typeof ClipboardItem !== 'undefined'
        ) {
          const htmlBlob = new Blob([html], { type: 'text/html' });
          const textBlob = new Blob([tsv], { type: 'text/plain' });
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/html': htmlBlob,
              'text/plain': textBlob,
            }),
          ]);
        } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(tsv);
        } else {
          throw new Error('Urklipp saknas i webbläsaren.');
        }
        setKfFeedback('ok', I18N_SV.step3.copyTableSuccess);
        callbacks.onFeedback?.({ kind: 'ok', message: I18N_SV.step3.copyTableSuccess });
      } catch (err: unknown) {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(tsv);
            setKfFeedback('ok', I18N_SV.step3.copyTableSuccess);
            callbacks.onFeedback?.({ kind: 'ok', message: I18N_SV.step3.copyTableSuccess });
            return;
          }
        } catch {
          // Fall through
        }
        const msg = err instanceof Error ? err.message : String(err);
        setKfFeedback('err', `${I18N_SV.step3.copyTableErrorPrefix}${msg}`);
        callbacks.onFeedback?.({
          kind: 'err',
          message: `${I18N_SV.step3.copyTableErrorPrefix}${msg}`,
        });
      }
    })();
  });

  recheckBtn.addEventListener('click', () => {
    report = validateDetaljplan(
      activeLayers,
      state.crs,
      state.planFileName ?? 'detaljplan.gpkg',
    );
    const stillExists =
      localFocused !== null &&
      report.issues.some(
        (it) =>
          it.code === localFocused!.code &&
          it.objekt_uuid === localFocused!.objekt_uuid &&
          it.message === localFocused!.message,
      );
    if (!stillExists) {
      localFocused = report.issues[0] ?? null;
    }
    renderTrafficLight();
    renderFilterButtons();
    renderIssueRows();
    renderSummaryKv();
    renderKeyFiguresContent();
    schedulePreview();
    scheduleBackgroundMap();
    setRepairBanner('ok', 'Kontroll och nyckeltal uppdaterade.');
    callbacks.onRevalidate();
  });

  downloadCsvBtn.addEventListener('click', () => {
    void (async () => {
      try {
        const csvText = `\uFEFF${formatKeyFiguresCsv(currentKfReport)}`;
        const bytes = new TextEncoder().encode(csvText);
        const baseName = (state.planFileName ?? 'detaljplan').replace(/\.(gpkg|geojson|json)$/i, '');
        const fname = `${baseName}_nyckeltal.csv`;
        const saved = await saveBinaryFile(bytes, fname, 'CSV-tabell (.csv)', '.csv');
        if (saved) {
          setKfFeedback('ok', `Nyckeltal sparad som CSV: ${fname}`);
          callbacks.onFeedback?.({ kind: 'ok', message: `Nyckeltal sparad som CSV: ${fname}` });
        } else {
          setKfFeedback('err', 'CSV-export avbröts.');
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setKfFeedback('err', `Kunde inte exportera CSV: ${msg}`);
        callbacks.onFeedback?.({ kind: 'err', message: `Kunde inte exportera CSV: ${msg}` });
      }
    })();
  });

  // Populate bottom-right Kontrollsammanfattning card inside panelEl
  renderSummaryKv();
  summaryCard.appendChild(kv);
  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.textContent = CATALOG_ATTRIBUTION;
  summaryCard.appendChild(attrib);
  panelEl.appendChild(summaryCard);

  autoRepairBtn.addEventListener('click', () => {
    const meta = currentPlanMetadata;
    const prevPlanomradeCount = activeLayers.planomrade.length;
    const prevPbSig = activeLayers.planbestammelser
      .map((r) => `${String(r.properties.katalog_uuid ?? '')}:${String(r.properties.beteckning ?? '')}`)
      .sort()
      .join('|');
    const result = repairPlanTopology({
      crs: state.crs,
      metadata: meta,
      layers: activeLayers,
    });
    const nextPbSig = result.project.layers.planbestammelser
      .map((r) => `${String(r.properties.katalog_uuid ?? '')}:${String(r.properties.beteckning ?? '')}`)
      .sort()
      .join('|');
    const pbSynced = prevPbSig !== nextPbSig;
    const totalChanges =
      result.snappedNodes + result.clippedOverlaps + result.filledGaps + result.removedSlivers;

    activeLayers = result.project.layers;
    report = validateDetaljplan(
      activeLayers,
      state.crs,
      state.planFileName ?? 'detaljplan.gpkg',
    );
    localFocused = report.issues[0] ?? null;

    let summaryMsg: string;
    if (totalChanges > 0) {
      const remText =
        report.error_count === 0
          ? ' — 0 fel återstår.'
          : ` — ${report.error_count} granskningsfel återstår.`;
      summaryMsg =
        `${I18N_SV.step3.autoRepairSuccessPrefix}${result.snappedNodes} snappade noder, ` +
        `${result.clippedOverlaps} klippta överlapp, ${result.filledGaps} fyllda luckor, ` +
        `${result.removedSlivers} borttagna rester${remText}`;
    } else if (prevPlanomradeCount === 0 && activeLayers.anvandningsomrade.length > 0) {
      summaryMsg =
        'Planområde saknas — rita plangräns i Rita plan innan topologi kan klippas mot plangräns.';
    } else if (pbSynced) {
      summaryMsg = 'Bestämmelselistan (1-till-1) synkroniserades mot kartan.';
    } else {
      summaryMsg = I18N_SV.step3.autoRepairNoChanges;
    }

    renderTrafficLight();
    renderFilterButtons();
    renderIssueRows();
    renderSummaryKv();
    renderKeyFiguresContent();
    schedulePreview();
    scheduleBackgroundMap();
    setRepairBanner('ok', summaryMsg);

    if (callbacks.onApplyRepairedProject) {
      callbacks.onApplyRepairedProject(result.project, result);
    } else {
      callbacks.onFeedback?.({ kind: 'ok', message: summaryMsg });
    }
  });

  const resizeObserver = new ResizeObserver(() => {
    schedulePreview();
    scheduleBackgroundMap();
  });
  resizeObserver.observe(previewViewport);
  resizeObserver.observe(bgWrap);
  schedulePreview();
  scheduleBackgroundMap();

  return () => {
    destroyed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    if (bgRafId !== 0) window.cancelAnimationFrame(bgRafId);
    resizeObserver.disconnect();
  };
}
