import {
  ArrowRight,
  createElement,
  FilePlus2,
  Plus,
  Search,
  X,
} from 'lucide';
import {
  BoverketCatalog,
  CATALOG_ATTRIBUTION,
  inferEgenskapSymbol,
  KVARTERSMARK_CATEGORY_ORDER,
  parseDecimal,
  type PlanLayersMap,
  type ProvisionEntry,
} from '../../engine';
import {
  createDefaultExtraLayerToggles,
  type ExtraLayerToggles,
} from '../../io/draftStore';
import { I18N_SV } from '../i18n-sv';
import {
  renderBoundarySwatchSvg,
  renderLegendSwatchSvg,
  type BoundarySwatchKind,
} from '../legend/legendSwatch';
import {
  classifyEntryTargetLayer,
  countLegendItemUsage,
  createLegendItemFromEntry,
  extractInitialParamsFromFormulering,
  extractSubscriptIndexFromBeteckning,
  legendItemDisplayTitle,
  nextSubscriptIndex,
  updateLegendItemFromEdit,
  type PlanLegendItem,
} from '../legend/planLegend';
import { isAdminCatalogEntry } from '../panels/provisionPanel';
import { setElementTooltip } from '../tooltip';
import { createArchitecturalGroundBackdropSvg } from './step1Underlag';

/**
 * Katalogens formuleringar kan innehålla platshållare som «[användning:text]».
 * Visa dem som ‹användning› och en formulering som bara är en platshållare
 * som «Egen formulering (‹användning›)».
 */
function displayFormulering(f: string): string {
  const trimmed = f.trim();
  const only = /^\[([^:\]]+):[^\]]*\]$/.exec(trimmed);
  if (only) return `Egen formulering (‹${only[1]}›)`;
  return trimmed.replace(/\[([^:\]]+):[^\]]*\]/g, '‹$1›');
}

export type CatalogFilterKind = 'all' | 'anvandning' | 'egenskap' | 'linje' | 'punkt' | 'admin';
type ProvisionGroupKind = 'anvandning' | 'egenskap' | 'admin';

export interface Step2LegendBrowserUiState {
  filterKind: CatalogFilterKind;
  searchQuery: string;
  openGroups: Set<string>;
  listScrollTop: number;
  panelScrollTop: number;
  editingItemId: string | null;
}

export function createDefaultLegendBrowserUiState(): Step2LegendBrowserUiState {
  return {
    filterKind: 'all',
    searchQuery: '',
    openGroups: new Set<string>([
      'anvandning:Kvartersmark',
      'anvandning:Allmän plats',
      'egenskap:Begränsning av markens utnyttjande',
      'egenskap:Höjd på byggnadsverk',
      'egenskap:Utnyttjandegrad',
      'egenskap:Utformning',
      'egenskap:Skydd mot störningar',
      'admin:Genomförandetid',
    ]),
    listScrollTop: 0,
    panelScrollTop: 0,
    editingItemId: null,
  };
}

export interface Step2TeckenforklaringState {
  readonly planLegend: readonly PlanLegendItem[];
  readonly planLayers: PlanLayersMap;
  readonly profileId: string;
  readonly hasPlan: boolean;
  readonly extraLayerToggles?: ExtraLayerToggles;
  readonly uiState?: Step2LegendBrowserUiState;
  readonly feedback: { readonly kind: 'ok' | 'err'; readonly message: string } | null;
}

export interface Step2TeckenforklaringCallbacks {
  readonly onAddLegendItem: (item: PlanLegendItem) => void;
  readonly onUpdateLegendItem?: (id: string, updated: PlanLegendItem) => void;
  readonly onRemoveLegendItem: (
    id: string,
    opts?: { readonly removeDrawnReferences?: boolean },
  ) => void;
  readonly onAddStarterLegend: () => void;
  readonly onExtraLayerTogglesChanged?: (next: ExtraLayerToggles) => void;
  readonly onGoToRita: () => void;
  readonly onCreateNewPlan: () => void;
}

const PRIORITY_USE_CODES = new Set([
  'B',
  'C',
  'H',
  'K',
  'E',
  'P',
  'S',
  'Z',
  'GATA',
  'PARK',
  'NATUR',
  'TORG',
  'VÄG',
  'GCVÄG',
  'W',
]);

const KVARTERSMARK_ORDER_MAP = new Map<string, number>(
  KVARTERSMARK_CATEGORY_ORDER.map((c, i) => [c.toLowerCase(), i]),
);

const ADMIN_CAT_ORDER = [
  'genomförandetid',
  'huvudmannaskap',
  'fastighetsindelningsbestämmelser',
  'fastighetsindelning',
  'upphävande av strandskydd',
  'villkor för lov',
  'villkor för startbesked',
  'utökad bygglovsplikt',
];

function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 16): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function classifyFilterKind(entry: ProvisionEntry): ProvisionGroupKind {
  if (isAdminCatalogEntry(entry)) return 'admin';
  if (entry.bestammelsetyp === 'Användningsbestämmelse') return 'anvandning';
  return 'egenskap';
}

function sortCategories(
  cats: string[],
  kind: ProvisionGroupKind,
): string[] {
  if (kind === 'anvandning') {
    const order = ['Kvartersmark', 'Allmän plats', 'Vattenområde'];
    return [...cats].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      }
      return a.localeCompare(b, 'sv');
    });
  }
  if (kind === 'admin') {
    return [...cats].sort((a, b) => {
      const ia = ADMIN_CAT_ORDER.indexOf(a.toLowerCase());
      const ib = ADMIN_CAT_ORDER.indexOf(b.toLowerCase());
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      }
      return a.localeCompare(b, 'sv');
    });
  }
  return [...cats].sort((a, b) => {
    const ia = KVARTERSMARK_ORDER_MAP.get(a.toLowerCase());
    const ib = KVARTERSMARK_ORDER_MAP.get(b.toLowerCase());
    if (ia !== undefined || ib !== undefined) {
      return (ia ?? 999) - (ib ?? 999);
    }
    return a.localeCompare(b, 'sv');
  });
}

const CANONICAL_BEGRANSNING_CODE_ORDER: Readonly<Record<string, number>> = {
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark: 0,
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark: 1,
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_ByggnadsverkUnderMark_Ringmark: 2,
  DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_EjByggnadsverkPrickmark: 3,
};

function geometryBadgeLabel(entry: ProvisionEntry): string {
  const layer = classifyEntryTargetLayer(entry);
  if (layer === 'administrativ_bestammelse') {
    return (entry.geometrityp ?? '').toLowerCase().includes('yta') ? 'Admin (yta)' : 'Hela planen';
  }
  if (layer === 'egenskapslinje') return 'Linje';
  if (layer === 'egenskapspunkt') return 'Punkt';
  return 'Yta';
}

function sortEntriesInGroup(
  entries: ProvisionEntry[],
  kind: ProvisionGroupKind,
  catalog: BoverketCatalog,
): ProvisionEntry[] {
  const paramRank = (e: ProvisionEntry): number => {
    const hasPlaceholders = catalog.extractPlaceholders(e).length > 0;
    const hasHash = e.beteckning.includes('#');
    if (!hasPlaceholders && !hasHash) return 0;
    if (!hasPlaceholders && hasHash) return 1;
    const startsWithBracket = e.bestammelseformulering.trim().startsWith('[');
    return startsWithBracket ? 3 : 2;
  };

  const canonicalRank = (e: ProvisionEntry): number => {
    const explicit = CANONICAL_BEGRANSNING_CODE_ORDER[e.bestammelsekod];
    if (explicit !== undefined) return explicit;
    const hasPlaceholders = catalog.extractPlaceholders(e).length > 0;
    const hasHash = e.beteckning.includes('#');
    if (!hasPlaceholders && !hasHash && e.symbol) return 10;
    if (!hasPlaceholders && !hasHash) return 20;
    if (!hasPlaceholders && hasHash) return 30;
    return e.bestammelseformulering.trim().startsWith('[') ? 50 : 40;
  };

  return [...entries].sort((a, b) => {
    if (kind === 'anvandning') {
      const ba = a.beteckning.replace(/#/g, '').trim();
      const bb = b.beteckning.replace(/#/g, '').trim();
      const pa = PRIORITY_USE_CODES.has(ba) ? 0 : 1;
      const pb = PRIORITY_USE_CODES.has(bb) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (ba !== bb) return ba.localeCompare(bb, 'sv');
      const ra = paramRank(a);
      const rb = paramRank(b);
      if (ra !== rb) return ra - rb;
      return a.bestammelseformulering.localeCompare(b.bestammelseformulering, 'sv');
    }
    const ca = canonicalRank(a);
    const cb = canonicalRank(b);
    if (ca !== cb) return ca - cb;
    return a.bestammelseformulering.localeCompare(b.bestammelseformulering, 'sv');
  });
}

export function renderStep2Teckenforklaring(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step2TeckenforklaringState,
  callbacks: Step2TeckenforklaringCallbacks,
): () => void {
  const catalog = BoverketCatalog.load();
  const allEntries = catalog.allEntries();
  const uiState = state.uiState ?? createDefaultLegendBrowserUiState();

  let filterKind: CatalogFilterKind = uiState.filterKind;
  let searchQuery = uiState.searchQuery;
  let expandedEntryCode: string | null = null;
  let confirmingRemoveId: string | null = null;
  const openGroups = uiState.openGroups;
  let extraToggles: ExtraLayerToggles = state.extraLayerToggles
    ? { ...state.extraLayerToggles }
    : createDefaultExtraLayerToggles();
  let destroyed = false;

  // Leave railEl and panelEl empty so Steg 2 renders two balanced pearl-glass cards in .pv-dual-grid
  railEl.replaceChildren();
  panelEl.replaceChildren();

  const backdrop = createArchitecturalGroundBackdropSvg('pv-step2-backdrop');
  const dualGrid = document.createElement('div');
  dualGrid.className = 'pv-dual-grid';

  // Left floating glass card: Catalog Browser
  const browser = document.createElement('div');
  browser.className = 'pv-glass-card pv-legend-browser';
  browser.setAttribute('data-testid', 'legend-catalog-browser');

  const toolbar = document.createElement('div');
  toolbar.className = 'pv-legend-toolbar';

  const toolTop = document.createElement('div');
  toolTop.className = 'pv-legend-toolbar-top';

  const headingWrap = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'pv-legend-heading';
  h1.textContent = 'Boverkets planbestämmelsekatalog';
  const sub = document.createElement('p');
  sub.className = 'pv-muted';
  sub.textContent =
    'Välj bestämmelser till planens teckenförklaring och din ritpalett.';
  headingWrap.append(h1, sub);

  const searchWrap = document.createElement('div');
  searchWrap.className = 'pv-legend-search-wrap';
  searchWrap.appendChild(makeIcon(Search, 15));
  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.className = 'pv-input';
  searchInput.value = searchQuery;
  searchInput.placeholder = `Sök i alla ${allEntries.length} aktiva bestämmelser (t.ex. bostäder, nockhöjd, prick)…`;
  searchInput.setAttribute('data-testid', 'legend-catalog-search');
  searchWrap.appendChild(searchInput);

  toolTop.append(headingWrap, searchWrap);

  const filterBar = document.createElement('div');
  filterBar.className = 'pv-legend-filter-tabs';
  filterBar.setAttribute('role', 'tablist');

  const filterButtons = new Map<CatalogFilterKind, HTMLButtonElement>();
  const FILTER_SPECS: ReadonlyArray<readonly [CatalogFilterKind, string, string]> = [
    ['all', 'Alla', 'legend-filter-all'],
    ['anvandning', 'Användning', 'legend-filter-anvandning'],
    ['egenskap', 'Egenskap', 'legend-filter-egenskap'],
    ['linje', 'Linje', 'legend-filter-linje'],
    ['punkt', 'Punkt', 'legend-filter-punkt'],
    ['admin', 'Adm.', 'legend-filter-admin'],
  ];

  const listWrap = document.createElement('div');
  listWrap.className = 'pv-legend-catalog-list';

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib pv-legend-attrib';
  attrib.textContent = CATALOG_ATTRIBUTION;

  const setFilter = (kind: CatalogFilterKind): void => {
    filterKind = kind;
    uiState.filterKind = kind;
    uiState.listScrollTop = 0;
    for (const [k, btn] of filterButtons) {
      btn.classList.toggle('is-active', k === kind);
      btn.setAttribute('aria-selected', String(k === kind));
    }
    renderCatalogList();
    listWrap.scrollTop = 0;
  };

  for (const [kind, label, testId] of FILTER_SPECS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('data-testid', testId);
    b.className = kind === filterKind ? 'pv-legend-filter-tab is-active' : 'pv-legend-filter-tab';
    b.setAttribute('aria-selected', String(kind === filterKind));
    b.textContent = label;
    b.addEventListener('click', () => setFilter(kind));
    filterButtons.set(kind, b);
    filterBar.appendChild(b);
  }

  toolbar.append(toolTop, filterBar);
  browser.append(toolbar, listWrap, attrib);

  // Right floating glass card: Planens teckenförklaring
  const rightCard = document.createElement('div');
  rightCard.className = 'pv-glass-card';

  const legendPanel = document.createElement('div');
  legendPanel.className = 'pv-legend-preview';
  legendPanel.setAttribute('data-testid', 'plan-legend-panel');
  rightCard.appendChild(legendPanel);

  dualGrid.append(browser, rightCard);
  stageEl.replaceChildren(backdrop, dualGrid);

  const renderParamForm = (rowEl: HTMLElement, entry: ProvisionEntry): void => {
    const specs = catalog.extractPlaceholders(entry);
    const hasSub = entry.beteckning.includes('#');
    const basePrefix = entry.beteckning.split('#')[0];
    const initialIdx = hasSub ? nextSubscriptIndex(state.planLegend, state.planLayers, basePrefix) : null;

    const form = document.createElement('div');
    form.className = 'pv-legend-param-form';
    form.setAttribute('data-testid', 'legend-param-form');

    const previewBox = document.createElement('div');
    previewBox.className = 'pv-legend-param-preview';
    previewBox.setAttribute('data-testid', 'legend-param-preview');

    const paramInputs = new Map<string, HTMLInputElement>();
    const grid = document.createElement('div');
    grid.className = 'pv-legend-param-grid';

    for (const sp of specs) {
      const field = document.createElement('div');
      field.className = 'pv-field';
      const lbl = document.createElement('label');
      lbl.textContent = `${sp.name} (${sp.valueType})`;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-input';
      inp.setAttribute('data-testid', `legend-param-${sp.name}`);
      inp.placeholder = sp.valueType === 'decimaltal' ? 't.ex. 16,5' : sp.valueType === 'heltal' ? 't.ex. 10' : 'Ange text';
      paramInputs.set(sp.raw, inp);
      field.append(lbl, inp);
      grid.appendChild(field);
    }

    let idxInp: HTMLInputElement | null = null;
    if (hasSub) {
      const idxField = document.createElement('div');
      idxField.className = 'pv-field';
      const idxLbl = document.createElement('label');
      idxLbl.textContent = 'Index (nedsänkt siffra)';
      idxInp = document.createElement('input');
      idxInp.type = 'number';
      idxInp.min = '1';
      idxInp.className = 'pv-input';
      idxInp.setAttribute('data-testid', 'legend-param-index');
      idxInp.value = String(initialIdx ?? 1);
      idxField.append(idxLbl, idxInp);
      grid.appendChild(idxField);
    }

    const errBox = document.createElement('div');
    errBox.className = 'pv-banner pv-banner-err';
    errBox.hidden = true;

    const collectParams = (): {
      params: Record<string, string | number | null>;
      idx: number | null;
      previewItem: PlanLegendItem | null;
      error: string | null;
    } => {
      const params: Record<string, string | number | null> = {};
      for (const sp of specs) {
        const val = paramInputs.get(sp.raw)?.value.trim() ?? '';
        if (!val) {
          return { params, idx: null, previewItem: null, error: `Fyll i värde för ${sp.name}.` };
        }
        if (sp.valueType === 'decimaltal' || sp.valueType === 'heltal') {
          try {
            const num = parseDecimal(val);
            if (sp.valueType === 'heltal' && !Number.isInteger(num)) {
              return { params, idx: null, previewItem: null, error: `${sp.name} måste vara ett heltal.` };
            }
          } catch {
            return { params, idx: null, previewItem: null, error: `Ogiltigt tal i ${sp.name}: «${val}».` };
          }
        }
        params[sp.raw] = val;
      }
      const idxRaw = idxInp?.value.trim() ?? '';
      const parsedIdx = idxRaw !== '' && Number.isFinite(Number(idxRaw)) ? Math.trunc(Number(idxRaw)) : initialIdx;
      const previewItem = createLegendItemFromEntry(entry, catalog, params, hasSub ? parsedIdx : null);
      return { params, idx: hasSub ? parsedIdx : null, previewItem, error: null };
    };

    const updatePreviewText = (): void => {
      try {
        const params: Record<string, string | number | null> = {};
        for (const sp of specs) {
          const val = paramInputs.get(sp.raw)?.value.trim() ?? '';
          params[sp.raw] = val || `[${sp.name}]`;
        }
        const idxRaw = idxInp?.value.trim() ?? '';
        const idx = idxRaw !== '' && Number.isFinite(Number(idxRaw)) ? Math.trunc(Number(idxRaw)) : initialIdx;
        const resolved = catalog.resolveProvision(entry.uuid, params, hasSub ? idx : null);
        previewBox.textContent = `${resolved.beteckning}: ${resolved.formulering}`;
      } catch {
        previewBox.textContent = entry.bestammelseformulering;
      }
    };

    const submitParamForm = (): void => {
      const res = collectParams();
      if (res.error || !res.previewItem) {
        errBox.hidden = false;
        errBox.textContent = res.error ?? 'Kunde inte lösa bestämmelsen.';
        return;
      }
      errBox.hidden = true;
      expandedEntryCode = null;
      callbacks.onAddLegendItem(res.previewItem);
    };

    for (const inp of paramInputs.values()) {
      inp.addEventListener('input', updatePreviewText);
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          submitParamForm();
        }
      });
    }
    idxInp?.addEventListener('input', updatePreviewText);
    idxInp?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submitParamForm();
      }
    });
    updatePreviewText();

    const btnRow = document.createElement('div');
    btnRow.className = 'pv-btn-row';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'pv-btn pv-btn-primary pv-btn-sm';
    confirmBtn.setAttribute('data-testid', 'legend-confirm-add');
    confirmBtn.textContent = 'Lägg till i teckenförklaring';
    confirmBtn.addEventListener('click', submitParamForm);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pv-btn pv-btn-sm';
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.addEventListener('click', () => {
      expandedEntryCode = null;
      renderCatalogList();
    });

    btnRow.append(confirmBtn, cancelBtn);
    form.append(previewBox, grid, errBox, btnRow);
    rowEl.appendChild(form);
  };

  const renderCatalogList = (): void => {
    listWrap.replaceChildren();
    const q = searchQuery.trim().toLowerCase();

    const filtered = allEntries.filter((e) => {
      const kind = classifyFilterKind(e);
      const targetLayer = classifyEntryTargetLayer(e);
      if (filterKind === 'linje') {
        if (
          targetLayer !== 'egenskapslinje' &&
          (e.geometrityp ?? '').toLowerCase() !== 'linje'
        ) {
          return false;
        }
      } else if (filterKind === 'punkt') {
        if (
          targetLayer !== 'egenskapspunkt' &&
          (e.geometrityp ?? '').toLowerCase() !== 'punkt'
        ) {
          return false;
        }
      } else if (filterKind !== 'all' && kind !== filterKind) {
        return false;
      }
      if (!q) return true;
      return (
        e.beteckning.toLowerCase().includes(q) ||
        e.bestammelseformulering.toLowerCase().includes(q) ||
        e.kategori.toLowerCase().includes(q) ||
        (e.underkategori ?? '').toLowerCase().includes(q) ||
        (e.anvandningsform ?? '').toLowerCase().includes(q) ||
        e.bestammelsekod.toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pv-muted pv-mt-md';
      empty.textContent = 'Inga bestämmelser matchar sökningen.';
      listWrap.appendChild(empty);
      return;
    }

    const byKind: Record<ProvisionGroupKind, Map<string, ProvisionEntry[]>> = {
      anvandning: new Map(),
      egenskap: new Map(),
      admin: new Map(),
    };

    for (const e of filtered) {
      const k = classifyFilterKind(e);
      const groupName =
        k === 'anvandning'
          ? e.anvandningsform || e.kategori || 'Användning'
          : e.kategori || 'Övriga';
      const arr = byKind[k].get(groupName);
      if (arr) arr.push(e);
      else byKind[k].set(groupName, [e]);
    }

    const sectionsOrder: ReadonlyArray<readonly [ProvisionGroupKind, string]> = [
      ['anvandning', 'Användningsbestämmelser'],
      ['egenskap', 'Egenskapsbestämmelser'],
      ['admin', 'Administrativa bestämmelser'],
    ];

    for (const [kind, kindTitle] of sectionsOrder) {
      const groupMap = byKind[kind];
      if (groupMap.size === 0) continue;

      if (filterKind === 'all') {
        const secHeading = document.createElement('h2');
        secHeading.className = 'pv-legend-section-heading';
        secHeading.textContent = kindTitle;
        listWrap.appendChild(secHeading);
      }

      const sortedCats = sortCategories(Array.from(groupMap.keys()), kind);
      for (const catName of sortedCats) {
        const groupKey = `${kind}:${catName}`;
        const entries = sortEntriesInGroup(groupMap.get(catName) ?? [], kind, catalog);
        const isOpen = q.length > 0 || filterKind !== 'all' || openGroups.has(groupKey);

        const groupEl = document.createElement('section');
        groupEl.className = 'pv-legend-cat-group';
        groupEl.setAttribute('data-testid', `legend-category-${groupKey}`);

        const catBtn = document.createElement('button');
        catBtn.type = 'button';
        catBtn.className = 'pv-legend-cat-btn';
        catBtn.setAttribute('aria-expanded', String(isOpen));
        const catTitleSpan = document.createElement('span');
        catTitleSpan.textContent = `${catName} (${entries.length})`;
        const catInd = document.createElement('span');
        catInd.className = 'pv-card-toggle-ind';
        catInd.textContent = isOpen ? '−' : '+';
        catBtn.append(catTitleSpan, catInd);

        const rowsEl = document.createElement('div');
        rowsEl.className = 'pv-legend-cat-rows';
        rowsEl.hidden = !isOpen;

        catBtn.addEventListener('click', () => {
          const nextOpen = rowsEl.hidden;
          if (nextOpen) openGroups.add(groupKey);
          else openGroups.delete(groupKey);
          rowsEl.hidden = !nextOpen;
          catBtn.setAttribute('aria-expanded', String(nextOpen));
          catInd.textContent = nextOpen ? '−' : '+';
        });

        for (const entry of entries) {
          const rowEl = document.createElement('div');
          rowEl.className = 'pv-legend-row';
          rowEl.setAttribute('data-testid', `legend-catalog-row-${entry.bestammelsekod}`);

          const mainRow = document.createElement('div');
          mainRow.className = 'pv-legend-row-main';

          const cleanBet = entry.beteckning.replace(/#/g, '');
          const inferredSym = inferEgenskapSymbol({
            symbol_typ: entry.symbol,
            bestammelsekod: entry.bestammelsekod,
            formulering: entry.bestammelseformulering,
            kategori: entry.kategori,
            beteckning: cleanBet,
          });
          const swatch = renderLegendSwatchSvg(
            {
              targetLayer: classifyEntryTargetLayer(entry),
              beteckning: cleanBet,
              fargNamn: entry.farg,
              symbolTyp: inferredSym || entry.symbol,
            },
            state.profileId,
          );

          const textCol = document.createElement('div');
          textCol.className = 'pv-legend-row-text';
          const titleLine = document.createElement('div');
          titleLine.className = 'pv-legend-row-title';
          // Användningsrutan visar redan beteckningen; upprepa den inte
          if (cleanBet && classifyEntryTargetLayer(entry) !== 'anvandningsomrade') {
            const codeBadge = document.createElement('strong');
            codeBadge.className = 'pv-legend-code';
            codeBadge.textContent = cleanBet;
            titleLine.appendChild(codeBadge);
          }
          const formSpan = document.createElement('span');
          formSpan.textContent = displayFormulering(entry.bestammelseformulering);
          titleLine.appendChild(formSpan);

          const metaLine = document.createElement('div');
          metaLine.className = 'pv-legend-row-meta';
          metaLine.textContent = `${geometryBadgeLabel(entry)}${entry.underkategori ? ` · ${entry.underkategori}` : ''}`;

          textCol.append(titleLine, metaLine);

          const hasParams = catalog.extractPlaceholders(entry).length > 0 || entry.beteckning.includes('#');
          const alreadyAdded = !hasParams && state.planLegend.some((li) => li.katalogUuid === entry.uuid);

          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = alreadyAdded ? 'pv-btn pv-btn-sm is-added' : 'pv-btn pv-btn-sm';
          addBtn.setAttribute('data-testid', `legend-add-${entry.bestammelsekod}`);
          addBtn.append(
            makeIcon(Plus, 13),
            document.createTextNode(hasParams ? 'Värde…' : alreadyAdded ? 'Lägg till igen' : 'Lägg till'),
          );
          addBtn.addEventListener('click', () => {
            if (!hasParams) {
              callbacks.onAddLegendItem(createLegendItemFromEntry(entry, catalog));
            } else {
              expandedEntryCode =
                expandedEntryCode === entry.bestammelsekod ? null : entry.bestammelsekod;
              renderCatalogList();
            }
          });

          mainRow.append(swatch, textCol, addBtn);
          rowEl.appendChild(mainRow);

          if (expandedEntryCode === entry.bestammelsekod) {
            renderParamForm(rowEl, entry);
          }

          rowsEl.appendChild(rowEl);
        }

        groupEl.append(catBtn, rowsEl);
        listWrap.appendChild(groupEl);
      }
    }
  };

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    uiState.searchQuery = searchQuery;
    renderCatalogList();
  });

  const onListScroll = (): void => {
    uiState.listScrollTop = listWrap.scrollTop;
  };
  listWrap.addEventListener('scroll', onListScroll);

  const onPanelScroll = (): void => {
    uiState.panelScrollTop = legendPanel.scrollTop;
  };
  legendPanel.addEventListener('scroll', onPanelScroll);

  renderCatalogList();

  // Right panel: Live "Planens teckenförklaring" with inline click-to-edit
  const renderEditForm = (cardEl: HTMLElement, item: PlanLegendItem, usedCount: number): void => {
    const entry = item.katalogUuid
      ? catalog.getByUuid(item.katalogUuid)
      : catalog.getByCode(item.bestammelsekod);
    const specs = entry ? catalog.extractPlaceholders(entry) : [];
    const hasSub = Boolean(entry?.beteckning.includes('#')) || item.subscriptIndex !== null;
    const basePrefix = entry ? entry.beteckning.split('#')[0] : item.beteckning.replace(/[₀₁₂₃₄₅₆₇₈₉\d]+$/, '');
    const initialIdx = hasSub
      ? (item.subscriptIndex ?? extractSubscriptIndexFromBeteckning(item.beteckning, basePrefix) ?? 1)
      : null;

    const extractedParams =
      Object.keys(item.params).length > 0
        ? item.params
        : entry
          ? extractInitialParamsFromFormulering(entry, item.formulering, catalog)
          : {};

    const form = document.createElement('div');
    form.className = 'pv-legend-edit-form';
    form.setAttribute('data-testid', 'legend-edit-form');

    const previewBox = document.createElement('div');
    previewBox.className = 'pv-legend-param-preview';
    previewBox.setAttribute('data-testid', 'legend-edit-preview');

    const grid = document.createElement('div');
    grid.className = 'pv-legend-param-grid';

    const paramInputs = new Map<string, HTMLInputElement>();
    for (const sp of specs) {
      const field = document.createElement('div');
      field.className = 'pv-field';
      const lbl = document.createElement('label');
      lbl.textContent = `${sp.name} (${sp.valueType})`;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-input';
      inp.setAttribute('data-testid', `legend-edit-param-${sp.name}`);
      inp.value = extractedParams[sp.raw] ?? '';
      inp.placeholder = sp.valueType === 'decimaltal' ? 't.ex. 16,5' : sp.valueType === 'heltal' ? 't.ex. 10' : 'Ange text';
      paramInputs.set(sp.raw, inp);
      field.append(lbl, inp);
      grid.appendChild(field);
    }

    let idxInp: HTMLInputElement | null = null;
    if (hasSub) {
      const idxField = document.createElement('div');
      idxField.className = 'pv-field';
      const idxLbl = document.createElement('label');
      idxLbl.textContent = 'Index (nedsänkt siffra)';
      idxInp = document.createElement('input');
      idxInp.type = 'number';
      idxInp.min = '1';
      idxInp.className = 'pv-input';
      idxInp.setAttribute('data-testid', 'legend-edit-index');
      idxInp.value = String(initialIdx ?? 1);
      idxField.append(idxLbl, idxInp);
      grid.appendChild(idxField);
    }

    const betField = document.createElement('div');
    betField.className = 'pv-field';
    const betLbl = document.createElement('label');
    betLbl.textContent = 'Beteckning';
    const betInp = document.createElement('input');
    betInp.type = 'text';
    betInp.className = 'pv-input';
    betInp.setAttribute('data-testid', 'legend-edit-beteckning');
    betInp.value = item.beteckning;
    betInp.placeholder = item.targetLayer === 'anvandningsomrade' ? 't.ex. B' : 'Valfri beteckning (t.ex. h₁)';
    betField.append(betLbl, betInp);
    grid.appendChild(betField);

    const formField = document.createElement('div');
    formField.className = 'pv-field pv-legend-edit-form-field';
    const formLbl = document.createElement('label');
    formLbl.textContent = 'Bestämmelseformulering';
    const formInp = document.createElement('textarea');
    formInp.rows = 2;
    formInp.className = 'pv-input pv-legend-edit-textarea';
    formInp.setAttribute('data-testid', 'legend-edit-formulering');
    formInp.value = item.formulering;
    formField.append(formLbl, formInp);

    let sekundarCb: HTMLInputElement | null = null;
    if (item.targetLayer === 'egenskapsomrade') {
      const secLbl = document.createElement('label');
      secLbl.className = 'pv-osnap-item pv-legend-edit-check';
      sekundarCb = document.createElement('input');
      sekundarCb.type = 'checkbox';
      sekundarCb.checked = item.sekundarGrans;
      sekundarCb.setAttribute('data-testid', 'legend-edit-sekundar');
      secLbl.append(sekundarCb, document.createTextNode('Sekundär egenskapsgräns (+-kryss)'));
      formField.appendChild(secLbl);
    }

    let formuleringTouched = false;
    let paramsTouched = false;
    let beteckningTouched = false;
    const readParamsMap = (): Record<string, string | number | null> => {
      const out: Record<string, string | number | null> = {};
      for (const sp of specs) {
        const val = paramInputs.get(sp.raw)?.value.trim() ?? '';
        out[sp.raw] = val || `[${sp.name}]`;
      }
      return out;
    };

    const readIdxValue = (): number | null => {
      if (!hasSub) return null;
      const raw = idxInp?.value.trim() ?? '';
      return raw !== '' && Number.isFinite(Number(raw)) ? Math.trunc(Number(raw)) : initialIdx;
    };

    const syncLivePreview = (syncFormuleringFromTemplate = false): void => {
      const idx = readIdxValue();
      let betText = beteckningTouched ? betInp.value.trim() : item.beteckning;
      let resolvedForm = formInp.value.trim() || item.formulering;
      if (entry) {
        try {
          const resolved = catalog.resolveProvision(entry.uuid, readParamsMap(), idx);
          if (!beteckningTouched) {
            betText = resolved.beteckning;
            betInp.value = resolved.beteckning;
          }
          if (syncFormuleringFromTemplate && !formuleringTouched) {
            formInp.value = resolved.formulering;
            resolvedForm = resolved.formulering;
          }
        } catch {
          // Keep current form text
        }
      } else if (idx !== null && !beteckningTouched) {
        betText = `${basePrefix}${idx}`;
        betInp.value = betText;
      }
      previewBox.textContent = betText ? `${betText}: ${resolvedForm}` : resolvedForm;
    };

    const errBox = document.createElement('div');
    errBox.className = 'pv-banner pv-banner-err';
    errBox.hidden = true;

    const saveEdit = (): void => {
      const nextFormulering = formInp.value.trim();
      if (!nextFormulering) {
        errBox.hidden = false;
        errBox.textContent = 'Formulering kan inte vara tom.';
        return;
      }

      if (hasSub && idxInp) {
        const rawIdx = idxInp.value.trim();
        if (rawIdx !== '' && (!Number.isFinite(Number(rawIdx)) || Math.trunc(Number(rawIdx)) < 1)) {
          errBox.hidden = false;
          errBox.textContent = 'Index måste vara ett heltal minst 1.';
          return;
        }
      }

      const nextBeteckning = betInp.value.trim();
      if (item.targetLayer === 'anvandningsomrade' && !nextBeteckning) {
        errBox.hidden = false;
        errBox.textContent = 'Beteckning kan inte vara tom för en användningsbestämmelse.';
        return;
      }

      let params: Record<string, string | number | null> = {};
      for (const sp of specs) {
        const val = paramInputs.get(sp.raw)?.value.trim() ?? '';
        if (!val) {
          errBox.hidden = false;
          errBox.textContent = `Fyll i värde för ${sp.name}.`;
          return;
        }
        if (sp.valueType === 'decimaltal' || sp.valueType === 'heltal') {
          try {
            const num = parseDecimal(val);
            if (sp.valueType === 'heltal' && !Number.isInteger(num)) {
              errBox.hidden = false;
              errBox.textContent = `${sp.name} måste vara ett heltal.`;
              return;
            }
          } catch {
            errBox.hidden = false;
            errBox.textContent = `Ogiltigt tal i ${sp.name}: «${val}».`;
            return;
          }
        }
        params[sp.raw] = val;
      }

      if (formuleringTouched && !paramsTouched && entry && specs.length > 0) {
        const fromText = extractInitialParamsFromFormulering(entry, nextFormulering, catalog);
        if (Object.keys(fromText).length === specs.length) {
          params = { ...params, ...fromText };
        }
      }

      errBox.hidden = true;
      const updatedRaw = updateLegendItemFromEdit(item, catalog, {
        params,
        subscriptIndex: readIdxValue(),
        formuleringOverride: nextFormulering,
        sekundarGrans: sekundarCb ? sekundarCb.checked : item.sekundarGrans,
      });
      const updated: PlanLegendItem = beteckningTouched
        ? { ...updatedRaw, beteckning: nextBeteckning }
        : updatedRaw;
      uiState.editingItemId = null;
      callbacks.onUpdateLegendItem?.(item.id, updated);
    };

    const cancelEdit = (): void => {
      uiState.editingItemId = null;
      renderPreviewPanel();
    };

    const attachEditKeys = (el: HTMLElement, isTextarea = false): void => {
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          cancelEdit();
        } else if (ev.key === 'Enter' && (!isTextarea || ev.metaKey || ev.ctrlKey)) {
          ev.preventDefault();
          saveEdit();
        }
      });
    };

    for (const inp of paramInputs.values()) {
      inp.addEventListener('input', () => {
        paramsTouched = true;
        syncLivePreview(true);
      });
      attachEditKeys(inp);
    }
    if (idxInp) {
      idxInp.addEventListener('input', () => syncLivePreview(true));
      attachEditKeys(idxInp);
    }
    betInp.addEventListener('input', () => {
      beteckningTouched = true;
      syncLivePreview(false);
    });
    attachEditKeys(betInp);
    formInp.addEventListener('input', () => {
      formuleringTouched = true;
      syncLivePreview(false);
    });
    attachEditKeys(formInp, true);
    syncLivePreview(false);

    if (grid.childElementCount > 0) {
      form.appendChild(grid);
    }
    form.append(formField, previewBox, errBox);

    if (usedCount > 0) {
      const note = document.createElement('div');
      note.className = 'pv-legend-row-meta';
      note.textContent = `Uppdaterar även ${usedCount} ritade objekt på kartan.`;
      form.appendChild(note);
    }

    const btnRow = document.createElement('div');
    btnRow.className = 'pv-btn-row';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'pv-btn pv-btn-primary pv-btn-sm';
    saveBtn.setAttribute('data-testid', 'legend-edit-save-btn');
    saveBtn.textContent = 'Spara ändring';
    saveBtn.addEventListener('click', saveEdit);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pv-btn pv-btn-sm';
    cancelBtn.setAttribute('data-testid', 'legend-edit-cancel-btn');
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.addEventListener('click', cancelEdit);

    btnRow.append(saveBtn, cancelBtn);
    form.appendChild(btnRow);
    cardEl.appendChild(form);
  };

  const renderPreviewPanel = (): void => {
    const savedScroll = legendPanel.scrollTop || uiState.panelScrollTop;
    legendPanel.replaceChildren();

    const topCta = document.createElement('div');
    topCta.className = 'pv-legend-preview-top';

    const panelTitle = document.createElement('h2');
    panelTitle.className = 'pv-card-title';
    panelTitle.textContent = `Planens teckenförklaring (${state.planLegend.length})`;

    const goDrawBtn = document.createElement('button');
    goDrawBtn.type = 'button';
    goDrawBtn.className = 'pv-btn pv-btn-primary';
    goDrawBtn.setAttribute('data-testid', 'legend-go-to-draw-btn');
    goDrawBtn.append(document.createTextNode('Rita på kartan'), makeIcon(ArrowRight, 15));
    goDrawBtn.addEventListener('click', () => callbacks.onGoToRita());

    topCta.append(panelTitle, goDrawBtn);
    legendPanel.appendChild(topCta);

    if (state.feedback) {
      const banner = document.createElement('div');
      banner.className =
        state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
      banner.setAttribute('role', state.feedback.kind === 'err' ? 'alert' : 'status');
      banner.textContent = state.feedback.message;
      legendPanel.appendChild(banner);
    }

    if (!state.hasPlan) {
      const noPlanBox = document.createElement('div');
      noPlanBox.className = 'pv-legend-empty-plan';
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent = 'Du kan förbereda teckenförklaringen nu, eller skapa en ny plan direkt.';
      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.className = 'pv-btn pv-btn-sm';
      newBtn.setAttribute('data-testid', 'new-plan-btn');
      newBtn.append(makeIcon(FilePlus2, 14), document.createTextNode('Ny plan'));
      newBtn.addEventListener('click', () => callbacks.onCreateNewPlan());
      noPlanBox.append(p, newBtn);
      legendPanel.appendChild(noPlanBox);
    }

    if (state.planLegend.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'pv-legend-empty-box';
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent =
        'Välj bestämmelser i listan till vänster för att bygga planens teckenförklaring, eller börja med vanliga standardbestämmelser.';
      const starterBtn = document.createElement('button');
      starterBtn.type = 'button';
      starterBtn.className = 'pv-btn pv-btn-sm pv-mt-sm';
      starterBtn.setAttribute('data-testid', 'legend-add-defaults-btn');
      starterBtn.textContent = 'Lägg till vanliga (B, C, GATA, PARK, NATUR, Prickmark, Korsmark)';
      starterBtn.addEventListener('click', () => callbacks.onAddStarterLegend());
      emptyBox.append(p, starterBtn);
      legendPanel.appendChild(emptyBox);
    }

    // BFS Section 1: Gränsbeteckningar (always included)
    const boundarySec = document.createElement('section');
    boundarySec.className = 'pv-legend-preview-section';
    const bh = document.createElement('h3');
    bh.className = 'pv-panel-subheading';
    bh.textContent = 'Gränsbeteckningar';
    boundarySec.appendChild(bh);
    for (const [kind, lbl] of [
      ['planomradesgrans', 'Planområdesgräns'],
      ['anvandningsgrans', 'Användningsgräns'],
      ['egenskapsgrans', 'Egenskapsgräns'],
    ] as const) {
      const row = document.createElement('div');
      row.className = 'pv-legend-preview-row';
      const t = document.createElement('span');
      t.textContent = lbl;
      row.append(renderBoundarySwatchSvg(kind), t);
      boundarySec.appendChild(row);
    }
    legendPanel.appendChild(boundarySec);

    // Optional extra boundaries & illustration layers (persisted in draftStore & passed to Step 3 / Step 5)
    const extraSec = document.createElement('section');
    extraSec.className = 'pv-legend-preview-section';
    extraSec.setAttribute('data-testid', 'legend-extra-toggles');
    const eh = document.createElement('h3');
    eh.className = 'pv-panel-subheading';
    eh.textContent = I18N_SV.step2.extraLayersHeading;
    extraSec.appendChild(eh);

    const extraGrid = document.createElement('div');
    extraGrid.className = 'pv-legend-extra-grid';

    const extraSpecs: ReadonlyArray<{
      readonly key: keyof ExtraLayerToggles;
      readonly testId: string;
      readonly swatch: BoundarySwatchKind;
      readonly label: string;
    }> = [
      {
        key: 'administrativGrans',
        testId: 'legend-toggle-administrativ-grans',
        swatch: 'administrativ_grans',
        label: I18N_SV.step2.administrativGransLabel,
      },
      {
        key: 'sekundarEgenskapsgrans',
        testId: 'legend-toggle-sekundar-egenskapsgrans',
        swatch: 'sekundar_egenskapsgrans',
        label: I18N_SV.step2.sekundarEgenskapsgransLabel,
      },
      {
        key: 'illustrationLinjer',
        testId: 'legend-toggle-illustration-linjer',
        swatch: 'illustration_linje',
        label: I18N_SV.step2.illustrationLinjerLabel,
      },
      {
        key: 'illustrationText',
        testId: 'legend-toggle-illustration-text',
        swatch: 'illustration_text',
        label: I18N_SV.step2.illustrationTextLabel,
      },
    ];
    for (const spec of extraSpecs) {
      const row = document.createElement('label');
      row.className = 'pv-legend-preview-row pv-legend-toggle-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = extraToggles[spec.key];
      cb.setAttribute('data-testid', spec.testId);
      cb.addEventListener('change', () => {
        extraToggles = {
          ...extraToggles,
          [spec.key]: cb.checked,
        };
        callbacks.onExtraLayerTogglesChanged?.({ ...extraToggles });
      });
      const lblSpan = document.createElement('span');
      lblSpan.textContent = spec.label;
      row.append(cb, renderBoundarySwatchSvg(spec.swatch), lblSpan);
      extraGrid.appendChild(row);
    }
    extraSec.appendChild(extraGrid);
    legendPanel.appendChild(extraSec);

    const addPreviewSection = (heading: string, items: readonly PlanLegendItem[]): void => {
      if (items.length === 0) return;
      const sec = document.createElement('section');
      sec.className = 'pv-legend-preview-section';
      const h = document.createElement('h3');
      h.className = 'pv-panel-subheading';
      h.textContent = heading;
      sec.appendChild(h);

      for (const item of items) {
        const isEditing = uiState.editingItemId === item.id;
        const card = document.createElement('div');
        card.className = isEditing ? 'pv-legend-preview-card is-editing' : 'pv-legend-preview-card';
        card.setAttribute('data-testid', `legend-preview-item-${item.id}`);

        const row = document.createElement('div');
        row.className = 'pv-legend-preview-row pv-legend-preview-row-clickable';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'pv-legend-preview-main';
        editBtn.setAttribute('data-testid', `legend-edit-trigger-${item.id}`);
        editBtn.setAttribute('aria-expanded', String(isEditing));
        setElementTooltip(editBtn, {
          title: legendItemDisplayTitle(item) || item.kategori,
          desc: `${item.formulering} — Klicka för att ändra`,
          side: 'left',
        });

        const swatch = renderLegendSwatchSvg(item, state.profileId);

        const textCol = document.createElement('div');
        textCol.className = 'pv-legend-preview-text';
        const titleLine = document.createElement('div');
        const displayTitle = legendItemDisplayTitle(item);
        if (displayTitle && item.targetLayer !== 'anvandningsomrade') {
          const b = document.createElement('strong');
          b.className = 'pv-legend-code';
          b.textContent = displayTitle;
          titleLine.appendChild(b);
        }
        const f = document.createElement('span');
        f.textContent = item.formulering;
        titleLine.appendChild(f);

        const usedCount = countLegendItemUsage(item, state.planLayers);
        const subLine = document.createElement('div');
        subLine.className = 'pv-legend-row-meta';
        // Kategorin bara när den säger något nytt; «klicka för att ändra» står i verktygstipset
        const kat =
          item.kategori && item.kategori.trim().toLowerCase() !== item.formulering.trim().toLowerCase()
            ? item.kategori
            : '';
        const parts = item.isPlanWide
          ? ['Gäller hela planområdet']
          : [kat, usedCount > 0 ? `${usedCount} st ritade` : 'inte ritad än'].filter(Boolean);
        subLine.textContent = parts.join(' · ');

        textCol.append(titleLine, subLine);
        editBtn.append(swatch, textCol);
        editBtn.addEventListener('click', () => {
          confirmingRemoveId = null;
          uiState.editingItemId = isEditing ? null : item.id;
          renderPreviewPanel();
        });

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pv-btn pv-btn-sm pv-legend-remove-btn';
        rmBtn.setAttribute('data-testid', `legend-remove-${item.id}`);
        setElementTooltip(rmBtn, {
          title:
            !item.isPlanWide && usedCount > 0
              ? `Ta bort (${usedCount} ritade objekt använder denna bestämmelse)`
              : 'Ta bort från teckenförklaringen',
          side: 'left',
        });
        rmBtn.setAttribute('aria-label', `Ta bort ${item.beteckning || item.formulering}`);
        rmBtn.appendChild(makeIcon(X, 13));
        rmBtn.addEventListener('click', () => {
          if (!item.isPlanWide && usedCount > 0) {
            uiState.editingItemId = null;
            confirmingRemoveId = confirmingRemoveId === item.id ? null : item.id;
            renderPreviewPanel();
            return;
          }
          if (uiState.editingItemId === item.id) uiState.editingItemId = null;
          confirmingRemoveId = null;
          callbacks.onRemoveLegendItem(item.id, { removeDrawnReferences: item.isPlanWide });
        });

        row.append(editBtn, rmBtn);
        card.appendChild(row);

        if (isEditing) {
          renderEditForm(card, item, usedCount);
        }

        if (confirmingRemoveId === item.id && !item.isPlanWide && usedCount > 0) {
          const confirmBox = document.createElement('div');
          confirmBox.className = 'pv-legend-edit-form';
          confirmBox.setAttribute('data-testid', 'legend-remove-confirm');

          const warn = document.createElement('div');
          warn.className = 'pv-banner pv-banner-err';
          warn.setAttribute('role', 'alert');
          warn.textContent = `Denna bestämmelse används på ${usedCount} ritade objekt på kartan. Om du tar bort den rensas bestämmelsen från dessa objekt så inga föräldralösa beteckningar blir kvar.`;

          const btnRow = document.createElement('div');
          btnRow.className = 'pv-btn-row';

          const confirmBtn = document.createElement('button');
          confirmBtn.type = 'button';
          confirmBtn.className = 'pv-btn pv-btn-danger pv-btn-sm';
          confirmBtn.setAttribute('data-testid', 'legend-remove-confirm-btn');
          confirmBtn.textContent = `Ta bort & rensa (${usedCount} objekt)`;
          confirmBtn.addEventListener('click', () => {
            confirmingRemoveId = null;
            callbacks.onRemoveLegendItem(item.id, { removeDrawnReferences: true });
          });

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'pv-btn pv-btn-sm';
          cancelBtn.setAttribute('data-testid', 'legend-remove-cancel-btn');
          cancelBtn.textContent = 'Avbryt';
          cancelBtn.addEventListener('click', () => {
            confirmingRemoveId = null;
            renderPreviewPanel();
          });

          btnRow.append(confirmBtn, cancelBtn);
          confirmBox.append(warn, btnRow);
          card.appendChild(confirmBox);
        }

        sec.appendChild(card);
      }

      legendPanel.appendChild(sec);
    };

    addPreviewSection(
      'ANVÄNDNING',
      state.planLegend.filter((i) => i.targetLayer === 'anvandningsomrade'),
    );
    addPreviewSection(
      'EGENSKAPER',
      state.planLegend.filter(
        (i) =>
          i.targetLayer === 'egenskapsomrade' ||
          i.targetLayer === 'egenskapslinje' ||
          i.targetLayer === 'egenskapspunkt',
      ),
    );
    addPreviewSection(
      'ADMINISTRATIVA',
      state.planLegend.filter((i) => i.targetLayer === 'administrativ_bestammelse'),
    );

    const panelAttrib = document.createElement('p');
    panelAttrib.className = 'pv-attrib pv-mt-md';
    panelAttrib.textContent = CATALOG_ATTRIBUTION;
    legendPanel.appendChild(panelAttrib);

    legendPanel.scrollTop = savedScroll;
  };

  renderPreviewPanel();

  if (uiState.listScrollTop > 0 || uiState.panelScrollTop > 0) {
    window.requestAnimationFrame(() => {
      if (destroyed) return;
      if (uiState.listScrollTop > 0) listWrap.scrollTop = uiState.listScrollTop;
      if (uiState.panelScrollTop > 0) legendPanel.scrollTop = uiState.panelScrollTop;
    });
  }

  return () => {
    destroyed = true;
    listWrap.removeEventListener('scroll', onListScroll);
    legendPanel.removeEventListener('scroll', onPanelScroll);
  };
}
