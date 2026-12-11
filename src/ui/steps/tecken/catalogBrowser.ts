import { Plus, Search } from 'lucide';
import {
  BoverketCatalog,
  CATALOG_ATTRIBUTION,
  inferEgenskapSymbol,
  parseDecimal,
  type ProvisionEntry,
} from '../../../engine';
import { renderLegendSwatchSvg } from '../../legend/legendSwatch';
import {
  classifyEntryTargetLayer,
  createLegendItemFromEntry,
  nextSubscriptIndex,
  type PlanLegendItem,
} from '../../legend/planLegend';
import {
  classifyFilterKind,
  displayFormulering,
  geometryBadgeLabel,
  makeIcon,
  sortCategories,
  sortEntriesInGroup,
  type CatalogFilterKind,
  type ProvisionGroupKind,
  type Step2LegendBrowserUiState,
  type Step2TeckenforklaringCallbacks,
  type Step2TeckenforklaringState,
} from './types';

export interface CatalogBrowserHandle {
  readonly element: HTMLElement;
  readonly listWrap: HTMLElement;
  readonly cleanup: () => void;
}

export function createCatalogBrowser(
  catalog: BoverketCatalog,
  state: Step2TeckenforklaringState,
  callbacks: Step2TeckenforklaringCallbacks,
  uiState: Step2LegendBrowserUiState,
): CatalogBrowserHandle {
  const allEntries = catalog.allEntries();
  let filterKind: CatalogFilterKind = uiState.filterKind;
  let searchQuery = uiState.searchQuery;
  let expandedEntryCode: string | null = null;
  const openGroups = uiState.openGroups;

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

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    uiState.searchQuery = searchQuery;
    renderCatalogList();
  });

  const onListScroll = (): void => {
    uiState.listScrollTop = listWrap.scrollTop;
  };
  listWrap.addEventListener('scroll', onListScroll);

  renderCatalogList();

  return {
    element: browser,
    listWrap,
    cleanup: () => {
      listWrap.removeEventListener('scroll', onListScroll);
    },
  };
}
