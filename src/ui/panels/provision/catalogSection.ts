import {
  CATALOG_ATTRIBUTION,
  inferEgenskapSymbol,
  parseDecimal,
  type FeatureProperties,
  type ProvisionEntry,
} from '../../../engine';
import { makeCollapsibleCard } from '../collapsible';
import {
  createUuid,
  findNextSubscriptIndex,
  formatCatalogBeteckning,
  isAdminCatalogEntry,
  propText,
  type ProvisionPanelContext,
} from './helpers';

export function buildCatalogSection(ctx: ProvisionPanelContext): HTMLElement {
  const { controller, catalog, callbacks, collapsedSections, state } = ctx;

  const catTitle = document.createElement('h3');
  catTitle.className = 'pv-card-title';
  catTitle.textContent = `Boverkets katalog (${catalog.allEntries().length} aktiva)`;
  const { card: catCard, body: catBody } = makeCollapsibleCard(
    catTitle,
    'step2:cat',
    collapsedSections,
  );

  const searchRow = document.createElement('div');
  searchRow.className = 'pv-form-grid';

  const qInput = document.createElement('input');
  qInput.type = 'text';
  qInput.className = 'pv-input';
  qInput.placeholder = 'Sök t.ex. bostäder, nockhöjd, prickmark, gata…';
  qInput.setAttribute('data-testid', 'catalog-search-input');

  const typSel = document.createElement('select');
  typSel.className = 'pv-select';
  typSel.setAttribute('data-testid', 'catalog-type-filter');
  for (const [val, lbl] of [
    ['', 'Alla bestämmelsetyper'],
    ['Användningsbestämmelse', 'Användningsbestämmelse'],
    ['Egenskapsbestämmelse', 'Egenskapsbestämmelse'],
    ['Administrativ bestämmelse', 'Administrativ bestämmelse'],
  ] as const) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = lbl;
    typSel.appendChild(o);
  }
  searchRow.append(qInput, typSel);
  catBody.appendChild(searchRow);

  const resultsBox = document.createElement('div');
  resultsBox.className = 'pv-catalog-results';
  resultsBox.setAttribute('data-testid', 'catalog-results');
  catBody.appendChild(resultsBox);

  const placeholderBox = document.createElement('div');
  placeholderBox.className = 'pv-form-grid pv-mt-sm';
  catBody.appendChild(placeholderBox);

  const assignToSelection = (
    entry: ProvisionEntry,
    resolved: { beteckning: string; formulering: string },
    rawNum: number | null,
  ): void => {
    const currentSel = controller.getSelection();
    if (!currentSel) {
      state.lastAssignError = 'Markera en yta, egenskapslinje eller punkt på kartan först.';
      renderPlaceholderForm();
      return;
    }

    if (currentSel.kind === 'face') {
      const face = controller.graph.faces.get(currentSel.id);
      if (!face) return;
      if (face.layer === 'anvandningsomrade') {
        if (entry.bestammelsetyp !== 'Användningsbestämmelse') {
          state.lastAssignError =
            'Välj en användningsbestämmelse för ett användningsområde (egenskapsbestämmelser placeras som egenskapsytor).';
          renderPlaceholderForm();
          return;
        }
        const secBet = propText(face.properties, 'sekundar_anvandning');
        const komb = secBet ? `${resolved.beteckning}${secBet}` : resolved.beteckning;
        controller.recordMutation(`Koppla ${resolved.beteckning}`, () =>
          controller.graph.updateFaceProperties(face.id, {
            objekt_uuid: propText(face.properties, 'objekt_uuid') || createUuid(),
            anvandningsform: entry.anvandningsform,
            primar_beteckning: resolved.beteckning,
            kombinerad_beteckning: komb,
            katalog_uuid: entry.uuid,
            bestammelsekod: entry.bestammelsekod,
            formulering: resolved.formulering,
            farg_namn: entry.farg,
          }),
        );
      } else {
        if (entry.bestammelsetyp === 'Användningsbestämmelse') {
          state.lastAssignError = 'Välj en egenskapsbestämmelse för ett egenskapsområde.';
          renderPlaceholderForm();
          return;
        }
        const sym = inferEgenskapSymbol({
          symbol_typ: entry.symbol,
          bestammelsekod: entry.bestammelsekod,
          formulering: resolved.formulering,
          kategori: entry.kategori,
          beteckning: resolved.beteckning,
        });
        controller.recordMutation(`Koppla ${resolved.beteckning || entry.bestammelsekod}`, () =>
          controller.graph.updateFaceProperties(face.id, {
            objekt_uuid: propText(face.properties, 'objekt_uuid') || createUuid(),
            anvandningsform: entry.anvandningsform,
            kategori: entry.kategori,
            beteckning: resolved.beteckning,
            katalog_uuid: entry.uuid,
            bestammelsekod: entry.bestammelsekod,
            formulering: resolved.formulering,
            symbol_typ: sym || entry.symbol,
          }),
        );
      }
      callbacks.onGraphMutated();
    } else if (currentSel.kind === 'edge') {
      const edge = controller.graph.edges.get(currentSel.id);
      if (!edge) return;
      const sym = inferEgenskapSymbol({
        symbol_typ: entry.symbol,
        bestammelsekod: entry.bestammelsekod,
        formulering: resolved.formulering,
        kategori: entry.kategori,
        beteckning: resolved.beteckning,
      });
      controller.recordMutation(`Koppla ${resolved.beteckning || entry.bestammelsekod}`, () => {
        const nextProps: FeatureProperties = {
          objekt_uuid: createUuid(),
          anvandningsform: entry.anvandningsform,
          kategori: entry.kategori,
          beteckning: resolved.beteckning,
          katalog_uuid: entry.uuid,
          bestammelsekod: entry.bestammelsekod,
          formulering: resolved.formulering,
          symbol_typ: sym || entry.symbol,
        };
        return controller.graph.addEdgeLineProvision(edge.id, nextProps);
      });
      callbacks.onGraphMutated();
    } else if (currentSel.kind === 'point') {
      const pt = controller.graph.points.get(currentSel.id);
      if (!pt) return;
      const sym = inferEgenskapSymbol({
        symbol_typ: entry.symbol,
        bestammelsekod: entry.bestammelsekod,
        formulering: resolved.formulering,
        kategori: entry.kategori,
        beteckning: resolved.beteckning,
      });
      controller.recordMutation(`Koppla punktbestämmelse`, () => {
        pt.properties = {
          ...pt.properties,
          objekt_uuid: propText(pt.properties, 'objekt_uuid') || createUuid(),
          anvandningsform: entry.anvandningsform,
          kategori: entry.kategori,
          beteckning: resolved.beteckning,
          katalog_uuid: entry.uuid,
          bestammelsekod: entry.bestammelsekod,
          formulering: resolved.formulering,
          symbol_typ: sym || entry.symbol || 'hojd_rh2000',
          varde_numeriskt: rawNum,
        };
        return true;
      });
      callbacks.onGraphMutated();
    }
  };

  const renderPlaceholderForm = (): void => {
    placeholderBox.replaceChildren();
    if (!state.chosenEntry) return;
    const entry = state.chosenEntry;

    const specs = catalog.extractPlaceholders(entry);
    const initialIdx = entry.beteckning.includes('#')
      ? findNextSubscriptIndex(controller, entry.beteckning.split('#')[0])
      : null;

    const chosenInfo = document.createElement('div');
    chosenInfo.className = 'pv-banner pv-banner-ok';
    chosenInfo.textContent = `${formatCatalogBeteckning(entry.beteckning, initialIdx) || entry.bestammelsekod}: ${entry.bestammelseformulering}`;
    placeholderBox.appendChild(chosenInfo);

    const paramInputs = new Map<string, HTMLInputElement>();
    for (const sp of specs) {
      const field = document.createElement('div');
      field.className = 'pv-field';
      const lbl = document.createElement('label');
      lbl.textContent = `${sp.name} (${sp.valueType})`;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-input';
      inp.setAttribute('data-testid', `placeholder-input-${sp.name}`);
      inp.placeholder = sp.valueType === 'decimaltal' ? 't.ex. 16,5' : 'Ange värde';
      paramInputs.set(sp.raw, inp);
      field.append(lbl, inp);
      placeholderBox.appendChild(field);
    }

    let idxInp: HTMLInputElement | null = null;
    if (entry.beteckning.includes('#')) {
      const idxField = document.createElement('div');
      idxField.className = 'pv-field';
      const idxLbl = document.createElement('label');
      idxLbl.textContent = 'Index (# -> nedsänkt siffra)';
      idxInp = document.createElement('input');
      idxInp.type = 'number';
      idxInp.min = '1';
      idxInp.className = 'pv-input';
      idxInp.setAttribute('data-testid', 'placeholder-index-input');
      idxInp.value = String(initialIdx ?? 1);
      idxInp.addEventListener('input', () => {
        const raw = idxInp?.value.trim() ?? '';
        const n = Number(raw);
        const validIdx = raw !== '' && Number.isFinite(n) && n >= 0 ? n : null;
        chosenInfo.textContent = `${formatCatalogBeteckning(entry.beteckning, validIdx) || entry.bestammelsekod}: ${entry.bestammelseformulering}`;
      });
      idxField.append(idxLbl, idxInp);
      placeholderBox.appendChild(idxField);
    }

    if (state.lastAssignError) {
      const errBanner = document.createElement('div');
      errBanner.className = 'pv-banner pv-banner-err';
      errBanner.textContent = state.lastAssignError;
      placeholderBox.appendChild(errBanner);
    }

    const btnRow = document.createElement('div');
    btnRow.className = 'pv-btn-row';

    const assignBtn = document.createElement('button');
    assignBtn.type = 'button';
    assignBtn.className = 'pv-btn pv-btn-primary';
    assignBtn.setAttribute('data-testid', 'assign-provision-btn');
    assignBtn.textContent = 'Koppla till markerat objekt';
    assignBtn.addEventListener('click', () => {
      state.lastAssignError = null;
      try {
        const params: Record<string, string | number | null> = {};
        let firstNum: number | null = null;
        for (const [rawKey, inp] of paramInputs.entries()) {
          const val = inp.value.trim();
          if (val) {
            params[rawKey] = val;
            if (firstNum === null) {
              try {
                firstNum = parseDecimal(val);
              } catch {
                // Non-numeric text parameter
              }
            }
          }
        }
        const subIdx = idxInp ? Number(idxInp.value || '1') : null;
        const resolved = catalog.resolveProvision(entry.uuid, params, subIdx);
        assignToSelection(entry, resolved, firstNum);
      } catch (err) {
        state.lastAssignError = err instanceof Error ? err.message : String(err);
        renderPlaceholderForm();
      }
    });

    btnRow.appendChild(assignBtn);

    if (isAdminCatalogEntry(entry)) {
      const adminBtn = document.createElement('button');
      adminBtn.type = 'button';
      adminBtn.className = 'pv-btn';
      adminBtn.setAttribute('data-testid', 'add-selected-admin-btn');
      adminBtn.textContent = 'Lägg till för hela planområdet';
      adminBtn.addEventListener('click', () => {
        state.lastAssignError = null;
        try {
          const params: Record<string, string | number | null> = {};
          for (const [rawKey, inp] of paramInputs.entries()) {
            if (inp.value.trim()) params[rawKey] = inp.value.trim();
          }
          const subIdx = idxInp
            ? Number(idxInp.value || '1')
            : entry.beteckning.includes('#')
              ? findNextSubscriptIndex(controller, entry.beteckning.split('#')[0])
              : null;
          const resolved = catalog.resolveProvision(entry.uuid, params, subIdx);
          controller.recordMutation('Lägg till planövergripande administrativ bestämmelse', () => {
            controller.graph.addAdminFeature(
              {
                objekt_uuid: createUuid(),
                anvandningsform: entry.anvandningsform,
                kategori: entry.kategori,
                beteckning: resolved.beteckning,
                katalog_uuid: entry.uuid,
                bestammelsekod: entry.bestammelsekod,
                formulering: resolved.formulering,
                galler_hela_planomradet: 1,
              },
              null,
            );
            return true;
          });
          callbacks.onGraphMutated();
        } catch (err) {
          state.lastAssignError = err instanceof Error ? err.message : String(err);
          renderPlaceholderForm();
        }
      });
      btnRow.appendChild(adminBtn);
    }

    placeholderBox.appendChild(btnRow);
  };

  const renderCatalogResults = (): void => {
    resultsBox.replaceChildren();
    const rawMatches =
      state.typeFilter === 'Administrativ bestämmelse'
        ? catalog.search({ query: state.searchQuery }).filter(isAdminCatalogEntry)
        : catalog.search({
            query: state.searchQuery,
            bestammelsetyp: state.typeFilter || null,
          });
    const matches = rawMatches.slice(0, 12);

    if (matches.length === 0) {
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent = 'Inga matchande bestämmelser i katalogen.';
      resultsBox.appendChild(p);
      return;
    }

    for (const entry of matches) {
      const itemBtn = document.createElement('button');
      itemBtn.type = 'button';
      itemBtn.className =
        state.chosenEntry?.uuid === entry.uuid
          ? 'pv-catalog-item is-selected'
          : 'pv-catalog-item';
      itemBtn.setAttribute('data-testid', `catalog-item-${entry.bestammelsekod}`);

      const codeSpan = document.createElement('strong');
      codeSpan.textContent = formatCatalogBeteckning(entry.beteckning) || entry.bestammelsekod;
      const textSpan = document.createElement('span');
      textSpan.textContent = `${entry.bestammelseformulering} (${entry.kategori})`;
      itemBtn.append(codeSpan, textSpan);

      itemBtn.addEventListener('click', () => {
        state.chosenEntry = entry;
        state.lastAssignError = null;
        renderCatalogResults();
        renderPlaceholderForm();
      });
      resultsBox.appendChild(itemBtn);
    }
  };

  ctx.renderCatalogResults = renderCatalogResults;

  qInput.addEventListener('input', () => {
    state.searchQuery = qInput.value;
    renderCatalogResults();
  });
  typSel.addEventListener('change', () => {
    state.typeFilter = typSel.value;
    renderCatalogResults();
  });

  renderCatalogResults();

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib pv-mt-sm';
  attrib.textContent = CATALOG_ATTRIBUTION;
  catBody.appendChild(attrib);
  return catCard;
}
