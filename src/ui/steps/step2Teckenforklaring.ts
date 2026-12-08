import {
  ArrowRight,
  CheckSquare,
  createElement,
  FilePlus2,
  Layers,
  ListChecks,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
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
import { renderBoundarySwatchSvg, renderLegendSwatchSvg } from '../legend/legendSwatch';
import {
  classifyEntryTargetLayer,
  countLegendItemUsage,
  createLegendItemFromEntry,
  legendItemDisplayTitle,
  nextSubscriptIndex,
  type PlanLegendItem,
} from '../legend/planLegend';
import { isAdminCatalogEntry } from '../panels/provisionPanel';

export interface Step2TeckenforklaringState {
  readonly planLegend: readonly PlanLegendItem[];
  readonly planLayers: PlanLayersMap;
  readonly profileId: string;
  readonly hasPlan: boolean;
  readonly feedback: { readonly kind: 'ok' | 'err'; readonly message: string } | null;
}

export interface Step2TeckenforklaringCallbacks {
  readonly onAddLegendItem: (item: PlanLegendItem) => void;
  readonly onRemoveLegendItem: (id: string) => void;
  readonly onAddStarterLegend: () => void;
  readonly onGoToRita: () => void;
  readonly onCreateNewPlan: () => void;
}

type CatalogFilterKind = 'all' | 'anvandning' | 'egenskap' | 'admin';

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

function classifyFilterKind(entry: ProvisionEntry): Exclude<CatalogFilterKind, 'all'> {
  if (isAdminCatalogEntry(entry)) return 'admin';
  if (entry.bestammelsetyp === 'Användningsbestämmelse') return 'anvandning';
  return 'egenskap';
}

function geometryBadgeLabel(entry: ProvisionEntry): string {
  const layer = classifyEntryTargetLayer(entry);
  if (layer === 'administrativ_bestammelse') {
    return (entry.geometrityp ?? '').toLowerCase().includes('yta') ? 'Admin (yta)' : 'Hela planen';
  }
  if (layer === 'egenskapslinje') return 'Linje';
  if (layer === 'egenskapspunkt') return 'Punkt';
  return 'Yta';
}

function sortCategories(
  cats: string[],
  kind: Exclude<CatalogFilterKind, 'all'>,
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

function sortEntriesInGroup(
  entries: ProvisionEntry[],
  kind: Exclude<CatalogFilterKind, 'all'>,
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

  let filterKind: CatalogFilterKind = 'all';
  let searchQuery = '';
  let expandedEntryCode: string | null = null;
  const openGroups = new Set<string>([
    'anvandning:Kvartersmark',
    'anvandning:Allmän plats',
    'egenskap:Begränsning av markens utnyttjande',
    'egenskap:Höjd på byggnadsverk',
    'egenskap:Utnyttjandegrad',
    'egenskap:Utformning',
    'egenskap:Skydd mot störningar',
    'admin:Genomförandetid',
  ]);

  // Left tool rail: quick filter shortcuts & "Rita på kartan" button
  railEl.replaceChildren();
  const makeRailBtn = (
    label: string,
    iconNode: Parameters<typeof createElement>[0],
    onClick: () => void,
    isActive = false,
  ): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = isActive ? 'pv-rail-badge is-active' : 'pv-rail-badge';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.appendChild(makeIcon(iconNode, 18));
    b.addEventListener('click', onClick);
    return b;
  };

  // Stage container
  const browser = document.createElement('div');
  browser.className = 'pv-legend-browser';
  browser.setAttribute('data-testid', 'legend-catalog-browser');

  const toolbar = document.createElement('div');
  toolbar.className = 'pv-legend-toolbar';

  const toolTop = document.createElement('div');
  toolTop.className = 'pv-legend-toolbar-top';

  const headingWrap = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'pv-legend-heading';
  h1.textContent = 'Välj planbestämmelser till teckenförklaringen';
  const sub = document.createElement('p');
  sub.className = 'pv-muted';
  sub.textContent =
    'Välj de användnings-, egenskaps- och administrativa bestämmelser som ska ingå i detaljplanen. Teckenförklaringen byggs till höger och blir din ritpalett i nästa steg.';
  headingWrap.append(h1, sub);

  const searchWrap = document.createElement('div');
  searchWrap.className = 'pv-legend-search-wrap';
  searchWrap.appendChild(makeIcon(Search, 15));
  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.className = 'pv-input';
  searchInput.placeholder = 'Sök i alla 671 aktiva bestämmelser (t.ex. bostäder, nockhöjd, buller, prick)…';
  searchInput.setAttribute('data-testid', 'legend-catalog-search');
  searchWrap.appendChild(searchInput);

  toolTop.append(headingWrap, searchWrap);

  const filterBar = document.createElement('div');
  filterBar.className = 'pv-legend-filter-tabs';
  filterBar.setAttribute('role', 'tablist');

  const filterButtons = new Map<CatalogFilterKind, HTMLButtonElement>();
  const FILTER_SPECS: ReadonlyArray<readonly [CatalogFilterKind, string, string]> = [
    ['all', 'Alla kategorier', 'legend-filter-all'],
    ['anvandning', 'Användning', 'legend-filter-anvandning'],
    ['egenskap', 'Egenskapsbestämmelser', 'legend-filter-egenskap'],
    ['admin', 'Administrativa', 'legend-filter-admin'],
  ];

  const listWrap = document.createElement('div');
  listWrap.className = 'pv-legend-catalog-list';

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib pv-legend-attrib';
  attrib.textContent = CATALOG_ATTRIBUTION;

  const syncRail = (): void => {
    railEl.replaceChildren(
      makeRailBtn('Alla kategorier', ListChecks, () => setFilter('all'), filterKind === 'all'),
      makeRailBtn('Användningsbestämmelser', Layers, () => setFilter('anvandning'), filterKind === 'anvandning'),
      makeRailBtn('Egenskapsbestämmelser', CheckSquare, () => setFilter('egenskap'), filterKind === 'egenskap'),
      makeRailBtn('Administrativa bestämmelser', ShieldAlert, () => setFilter('admin'), filterKind === 'admin'),
      makeRailBtn('Rita på kartan →', Pencil, () => callbacks.onGoToRita()),
    );
  };

  const setFilter = (kind: CatalogFilterKind): void => {
    filterKind = kind;
    for (const [k, btn] of filterButtons) {
      btn.classList.toggle('is-active', k === kind);
      btn.setAttribute('aria-selected', String(k === kind));
    }
    syncRail();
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
  stageEl.replaceChildren(browser);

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
      if (filterKind !== 'all' && kind !== filterKind) return false;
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

    const byKind: Record<Exclude<CatalogFilterKind, 'all'>, Map<string, ProvisionEntry[]>> = {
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

    const sectionsOrder: ReadonlyArray<readonly [Exclude<CatalogFilterKind, 'all'>, string]> = [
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
          if (cleanBet) {
            const codeBadge = document.createElement('strong');
            codeBadge.className = 'pv-legend-code';
            codeBadge.textContent = cleanBet;
            titleLine.appendChild(codeBadge);
          }
          const formSpan = document.createElement('span');
          formSpan.textContent = entry.bestammelseformulering;
          titleLine.appendChild(formSpan);

          const metaLine = document.createElement('div');
          metaLine.className = 'pv-legend-row-meta';
          metaLine.textContent = `${geometryBadgeLabel(entry)}${entry.underkategori ? ` · ${entry.underkategori}` : ''}`;

          textCol.append(titleLine, metaLine);

          const hasParams = catalog.extractPlaceholders(entry).length > 0 || entry.beteckning.includes('#');
          const alreadyAdded = !hasParams && state.planLegend.some((li) => li.katalogUuid === entry.uuid);

          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = alreadyAdded ? 'pv-btn pv-btn-sm' : 'pv-btn pv-btn-sm';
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
    renderCatalogList();
  });

  syncRail();
  renderCatalogList();

  // Right panel: Live "Planens teckenförklaring"
  panelEl.replaceChildren();
  panelEl.setAttribute('data-testid', 'plan-legend-panel');

  const panelWrap = document.createElement('div');
  panelWrap.className = 'pv-legend-preview';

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
  panelWrap.appendChild(topCta);

  if (state.feedback) {
    const banner = document.createElement('div');
    banner.className =
      state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
    banner.setAttribute('role', state.feedback.kind === 'err' ? 'alert' : 'status');
    banner.textContent = state.feedback.message;
    panelWrap.appendChild(banner);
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
    panelWrap.appendChild(noPlanBox);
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
    panelWrap.appendChild(emptyBox);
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
  panelWrap.appendChild(boundarySec);

  const addPreviewSection = (heading: string, items: readonly PlanLegendItem[]): void => {
    if (items.length === 0) return;
    const sec = document.createElement('section');
    sec.className = 'pv-legend-preview-section';
    const h = document.createElement('h3');
    h.className = 'pv-panel-subheading';
    h.textContent = heading;
    sec.appendChild(h);

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'pv-legend-preview-row';
      row.setAttribute('data-testid', `legend-preview-item-${item.id}`);

      const swatch = renderLegendSwatchSvg(item, state.profileId);

      const textCol = document.createElement('div');
      textCol.className = 'pv-legend-preview-text';
      const titleLine = document.createElement('div');
      const displayTitle = legendItemDisplayTitle(item);
      if (displayTitle) {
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
      subLine.textContent =
        item.isPlanWide
          ? 'Gäller hela planområdet'
          : usedCount > 0
            ? `${item.kategori} · ${usedCount} st ritade`
            : item.kategori;

      textCol.append(titleLine, subLine);

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'pv-btn pv-btn-sm pv-legend-remove-btn';
      rmBtn.setAttribute('data-testid', `legend-remove-${item.id}`);
      rmBtn.title = 'Ta bort från teckenförklaringen';
      rmBtn.setAttribute('aria-label', `Ta bort ${item.beteckning || item.formulering}`);
      rmBtn.appendChild(makeIcon(X, 13));
      rmBtn.addEventListener('click', () => callbacks.onRemoveLegendItem(item.id));

      row.append(swatch, textCol, rmBtn);
      sec.appendChild(row);
    }

    panelWrap.appendChild(sec);
  };

  addPreviewSection(
    'Användning av mark och vatten',
    state.planLegend.filter((i) => i.targetLayer === 'anvandningsomrade'),
  );
  addPreviewSection(
    'Egenskapsbestämmelser',
    state.planLegend.filter(
      (i) =>
        i.targetLayer === 'egenskapsomrade' ||
        i.targetLayer === 'egenskapslinje' ||
        i.targetLayer === 'egenskapspunkt',
    ),
  );
  addPreviewSection(
    'Administrativa bestämmelser',
    state.planLegend.filter((i) => i.targetLayer === 'administrativ_bestammelse'),
  );

  const panelAttrib = document.createElement('p');
  panelAttrib.className = 'pv-attrib pv-mt-md';
  panelAttrib.textContent = CATALOG_ATTRIBUTION;
  panelWrap.appendChild(panelAttrib);

  panelEl.appendChild(panelWrap);

  return () => {};
}
