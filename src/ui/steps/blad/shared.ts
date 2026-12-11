import { createElement } from 'lucide';
import {
  computeDefaultSectionLine,
  computePlanRawBounds,
  extractPlanMetadata,
  formatera,
  gpkgLayersToEngineLayers,
  type LegendEntry,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanProject,
  type SectionLineDef,
  type SheetDisplayOptions,
} from '../../../engine';
import type { ExtraLayerToggles } from '../../../io/draftStore';
import {
  getCachedEngineFeaturesForGpkgLayer,
  type GpkgDocument,
} from '../../../io/gpkg';
import {
  getFilteredGkSublayerFeatures,
  type GrundkartaLayerRenderItem,
} from '../../../render/mapView';
import { I18N_SV } from '../../i18n-sv';
import type { GrundkartaLayerState } from '../../panels/layerPanel';
import { classifyWheelNav } from '../../tools/wheelNav';
import type { BladSessionState, Step4Callbacks, Step4State, Step4TabId } from './types';

export function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '16');
  el.setAttribute('height', '16');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function formatSweInt(val: number): string {
  return formatera(Math.round(val), 0);
}

export function buildPlanProjectForSheet(
  planDoc: GpkgDocument | null,
): { project: PlanProject; metadata: PlanMetadata | null } {
  const emptyLayers: PlanLayersMap = {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };

  if (!planDoc) {
    return {
      project: { crs: 'EPSG:3011', metadata: null, layers: emptyLayers },
      metadata: null,
    };
  }

  const layers = gpkgLayersToEngineLayers(planDoc.layers);
  const metadata = extractPlanMetadata(layers.planomrade);
  return {
    project: {
      crs: metadata?.crs_plan ?? 'EPSG:3011',
      metadata,
      layers,
    },
    metadata,
  };
}

export function buildGrundkartaItemsForSheet(
  grundkartaDoc: GpkgDocument | null,
  grundkartaLayers: readonly GrundkartaLayerState[],
): GrundkartaLayerRenderItem[] {
  if (!grundkartaDoc) return [];
  const items: GrundkartaLayerRenderItem[] = [];
  for (const ls of grundkartaLayers) {
    if (ls.isCadUnderlay) continue;
    const raw = grundkartaDoc.layers[ls.tableName];
    if (!raw) continue;
    const allFeatures = getCachedEngineFeaturesForGpkgLayer(raw);
    items.push({
      tableName: ls.tableName,
      sourceDxfLayer: ls.sourceDxfLayer,
      visible: ls.visible,
      opacity: ls.opacity,
      features: getFilteredGkSublayerFeatures(allFeatures, ls.sourceDxfLayer),
    });
  }
  return items;
}

export function buildEffectiveDisplayOptions(
  display: SheetDisplayOptions,
  toggles?: ExtraLayerToggles,
  sectionLines?: readonly SectionLineDef[],
  activeSectionId?: string | null,
): SheetDisplayOptions {
  const entries: LegendEntry[] = [...(display.grans_entries ?? [])];
  if (toggles?.administrativGrans && !entries.some((e) => e.kind === 'administrativ_grans')) {
    entries.push({
      kind: 'administrativ_grans',
      label: 'Administrativ gräns',
      enabled: true,
    });
  }
  if (toggles?.sekundarEgenskapsgrans && !entries.some((e) => e.kind === 'sekundar_egenskapsgrans')) {
    entries.push({
      kind: 'sekundar_egenskapsgrans',
      label: 'Sekundär egenskapsgräns',
      enabled: true,
    });
  }
  return {
    ...display,
    show_administrativ_grans: toggles?.administrativGrans ?? display.show_administrativ_grans,
    show_sekundar_egenskapsgrans:
      toggles?.sekundarEgenskapsgrans ?? display.show_sekundar_egenskapsgrans,
    show_illustration_linje: toggles?.illustrationLinjer ?? display.show_illustration_linje,
    show_illustration_text: toggles?.illustrationText ?? display.show_illustration_text,
    section_lines: sectionLines ? [...sectionLines] : display.section_lines,
    active_section_id:
      activeSectionId !== undefined ? (activeSectionId ?? undefined) : display.active_section_id,
    grans_entries: entries.length > 0 ? entries : display.grans_entries,
  };
}

export function attachSheetPreviewZoom(
  viewport: HTMLElement,
  canvas: HTMLCanvasElement,
  signal?: AbortSignal,
): { setBaseSize: (cssW: number, cssH: number) => void; reset: () => void } {
  let zoom = 1.0;
  let baseCssW = 0;
  let baseCssH = 0;

  const applyZoom = (): void => {
    if (baseCssW <= 0 || baseCssH <= 0) return;
    const minScale = Math.max(100 / baseCssW, 80 / baseCssH);
    const effScale = Math.max(zoom, Math.min(1, minScale));
    const w = Math.max(1, Math.round(baseCssW * effScale));
    const h = Math.max(1, Math.round(baseCssH * effScale));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    if (zoom > 1.001) {
      canvas.style.maxWidth = 'none';
      canvas.style.maxHeight = 'none';
      canvas.style.margin = 'auto';
      canvas.style.flexShrink = '0';
      viewport.style.justifyContent = 'flex-start';
      viewport.style.alignItems = 'flex-start';
    } else {
      canvas.style.maxWidth = '';
      canvas.style.maxHeight = '';
      canvas.style.margin = '';
      canvas.style.flexShrink = '';
      viewport.style.justifyContent = '';
      viewport.style.alignItems = '';
    }
    viewport.dataset.previewZoom = zoom.toFixed(3);
  };

  viewport.addEventListener(
    'wheel',
    (ev) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      const action = classifyWheelNav(ev);
      if (action.kind !== 'zoom') return;
      const nextZoom = Math.max(0.4, Math.min(4.0, zoom / action.scaleFactor));
      if (Math.abs(nextZoom - zoom) < 1e-4) return;
      const prevZoom = zoom;
      zoom = nextZoom;
      applyZoom();
      const ratio = zoom / prevZoom;
      const rect = viewport.getBoundingClientRect();
      const relX = ev.clientX - rect.left;
      const relY = ev.clientY - rect.top;
      viewport.scrollLeft = Math.max(0, (viewport.scrollLeft + relX) * ratio - relX);
      viewport.scrollTop = Math.max(0, (viewport.scrollTop + relY) * ratio - relY);
    },
    signal ? { passive: false, signal } : { passive: false },
  );

  return {
    setBaseSize: (cssW: number, cssH: number) => {
      baseCssW = cssW;
      baseCssH = cssH;
      applyZoom();
    },
    reset: () => {
      zoom = 1.0;
      applyZoom();
    },
  };
}

export function observeViewportResize(
  viewport: HTMLElement,
  signal: AbortSignal,
  onResize: () => void,
): void {
  if (typeof ResizeObserver === 'undefined') return;
  let prevW = viewport.clientWidth;
  let prevH = viewport.clientHeight;
  const ro = new ResizeObserver(() => {
    if (signal.aborted) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w === prevW && h === prevH) return;
    prevW = w;
    prevH = h;
    onResize();
  });
  ro.observe(viewport);
  signal.addEventListener('abort', () => ro.disconnect(), { once: true });
}

export function buildTabStrip(
  activeTab: Step4TabId,
  onSelect: (tab: Step4TabId) => void,
): HTMLElement {
  const tabs: ReadonlyArray<readonly [Step4TabId, string]> = [
    ['plankarta', I18N_SV.step4.tabPlankarta],
    ['illustrationsplan', I18N_SV.step4.tabIllustrationsplan],
    ['volymstudie', I18N_SV.step4.tabVolymstudie],
    ['solstudie', I18N_SV.step4.tabSolstudie],
    ['sektioner', I18N_SV.step4.tabSektioner],
    ['fysisk_modell', I18N_SV.step4.tabFysiskModell],
  ];
  const bar = document.createElement('div');
  bar.className = 'pv-blad-tabs';
  bar.setAttribute('role', 'tablist');
  for (const [id, label] of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.setAttribute('aria-selected', id === activeTab ? 'true' : 'false');
    btn.setAttribute('data-testid', `step4-tab-${id}`);
    btn.className = id === activeTab ? 'pv-blad-tab is-active' : 'pv-blad-tab';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      if (id !== activeTab) onSelect(id);
    });
    bar.appendChild(btn);
  }
  return bar;
}

export function computePlanGeometryFingerprint(
  project: PlanProject,
  gkItems: readonly GrundkartaLayerRenderItem[],
): string {
  const summarizeLayer = (
    feats: readonly { geometry: unknown; properties: Record<string, unknown> }[],
  ): string => {
    const raw = feats.length;
    if (raw === 0) return '0';
    let propHash = '';
    for (let i = 0; i < Math.min(raw, 24); i++) {
      const p = feats[i].properties;
      propHash += `${String(p.primar_beteckning ?? p.beteckning ?? '')}:${String(p.symbol_typ ?? '')}:${String(p.hojd_m ?? p.h_max ?? p.vaningsantal ?? p.extrusion_m ?? '')};`;
    }
    return `${raw}:${propHash}`;
  };
  const rawBounds = computePlanRawBounds(project.layers);
  const boundsSig = rawBounds
    ? rawBounds.map((v) => (Number.isFinite(v) ? v.toFixed(2) : 'x')).join(',')
    : 'none';
  const gkSig = gkItems
    .filter((g) => g.visible && g.opacity > 0)
    .map((g) => `${g.tableName}:${g.sourceDxfLayer ?? ''}:${g.opacity.toFixed(2)}:${g.features.length}`)
    .join(',');
  return [
    boundsSig,
    summarizeLayer(project.layers.planomrade),
    summarizeLayer(project.layers.anvandningsomrade),
    summarizeLayer(project.layers.egenskapsomrade),
    summarizeLayer(project.layers.byggratt_3d),
    gkSig,
  ].join('#');
}

function isSectionLineFinite(l: SectionLineDef): boolean {
  return (
    Number.isFinite(l.a[0]) &&
    Number.isFinite(l.a[1]) &&
    Number.isFinite(l.b[0]) &&
    Number.isFinite(l.b[1])
  );
}

function isSectionLineNearBounds(
  l: SectionLineDef,
  bounds: readonly [number, number, number, number],
): boolean {
  const span = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
  const pad = Math.max(2000, span * 10);
  const minX = Math.min(l.a[0], l.b[0]);
  const maxX = Math.max(l.a[0], l.b[0]);
  const minY = Math.min(l.a[1], l.b[1]);
  const maxY = Math.max(l.a[1], l.b[1]);
  return (
    maxX >= bounds[0] - pad &&
    minX <= bounds[2] + pad &&
    maxY >= bounds[1] - pad &&
    minY <= bounds[3] + pad
  );
}

export function resolveSessionSectionLines(
  session: BladSessionState,
  project: PlanProject,
): SectionLineDef[] {
  session.currentSectionLines = session.currentSectionLines.filter(isSectionLineFinite);
  const rawBounds = computePlanRawBounds(project.layers);
  if (
    rawBounds &&
    session.currentSectionLines.length > 0 &&
    !session.currentSectionLines.some((l) => isSectionLineNearBounds(l, rawBounds))
  ) {
    session.currentSectionLines = [];
  }
  if (session.currentSectionLines.length === 0) {
    const def = computeDefaultSectionLine(project);
    session.currentSectionLines = [def];
    session.currentActiveSectionId = def.id;
  } else if (
    !session.currentActiveSectionId ||
    !session.currentSectionLines.some((l) => l.id === session.currentActiveSectionId)
  ) {
    session.currentActiveSectionId = session.currentSectionLines[0].id;
  }
  return session.currentSectionLines;
}

function navigateToStep(callbacks: Step4Callbacks, step: 1 | 2 | 3): void {
  if (callbacks.onNavigateStep) {
    callbacks.onNavigateStep(step);
    return;
  }
  const navBtn = document.querySelector<HTMLButtonElement>(
    `nav[aria-label="Arbetssteg"] button[data-step="${step}"]`,
  );
  navBtn?.click();
}

export function buildEmptyGuidanceBanner(
  state: Step4State,
  callbacks: Step4Callbacks,
  project: PlanProject,
  tab: Step4TabId,
): HTMLElement | null {
  const hasPlanomrade = project.layers.planomrade.length > 0;
  const hasAnvandning = project.layers.anvandningsomrade.length > 0;
  const hasEgenskap = project.layers.egenskapsomrade.length > 0;
  const hasByggratt = project.layers.byggratt_3d.length > 0;
  const hasGrundkarta = state.grundkartaDoc !== null;

  let msg: string | null = null;
  let showUnderlag = !hasGrundkarta || !state.planDoc;
  const showRita = true;

  if (!state.planDoc) {
    msg = I18N_SV.step4.noProjectWarning;
    showUnderlag = true;
  } else if (!hasPlanomrade && !hasAnvandning && !hasEgenskap) {
    msg = hasGrundkarta
      ? 'Planen saknar ännu planområde och ritade kvarter. Gå till Rita plan för att rita ytor och lägga på bestämmelser.'
      : 'Planen är tom och saknar både grundkarta och ritade kvarter. Börja i Underlag eller rita direkt i Rita plan.';
  } else if (
    !hasAnvandning &&
    !hasByggratt &&
    (tab === 'volymstudie' || tab === 'solstudie' || tab === 'sektioner' || tab === 'fysisk_modell')
  ) {
    msg =
      'Inga kvarter/användningsområden ritade ännu — volymer, skuggor och byggnader visas först när du ritat ytor i Rita plan.';
  }

  if (!msg) return null;

  const banner = document.createElement('div');
  banner.className = 'pv-banner pv-banner-ok pv-blad-empty-banner';
  banner.setAttribute('data-testid', 'step4-empty-guidance');

  const textSpan = document.createElement('span');
  textSpan.textContent = msg;
  banner.appendChild(textSpan);

  const actions = document.createElement('div');
  actions.className = 'pv-blad-empty-actions';

  if (showUnderlag) {
    const underlagBtn = document.createElement('button');
    underlagBtn.type = 'button';
    underlagBtn.className = 'pv-btn pv-btn-sm';
    underlagBtn.setAttribute('data-testid', 'step4-goto-underlag-btn');
    underlagBtn.textContent = 'Öppna Underlag';
    underlagBtn.addEventListener('click', () => navigateToStep(callbacks, 1));
    actions.appendChild(underlagBtn);
  }
  if (showRita) {
    const ritaBtn = document.createElement('button');
    ritaBtn.type = 'button';
    ritaBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
    ritaBtn.setAttribute('data-testid', 'step4-goto-rita-btn');
    ritaBtn.textContent = 'Gå till Rita plan';
    ritaBtn.addEventListener('click', () => navigateToStep(callbacks, 3));
    actions.appendChild(ritaBtn);
  }

  banner.appendChild(actions);
  return banner;
}
