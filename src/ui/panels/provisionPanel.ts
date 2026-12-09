import {
  BoverketCatalog,
  CATALOG_ATTRIBUTION,
  getOverlappingFacesForFace,
  inferEgenskapSymbol,
  parseDecimal,
  toSubscript,
  type FeatureProperties,
  type PlanMetadata,
  type ProvisionEntry,
} from '../../engine';
import type { CadSelection, DrawController } from '../tools/drawController';
import { makeCollapsibleCard } from './collapsible';

export interface ProvisionPanelCallbacks {
  onGraphMutated: () => void;
  onMetadataChanged: (patch: Partial<PlanMetadata>) => void;
}

const ADMIN_CATEGORIES = new Set<string>([
  'genomförandetid',
  'huvudmannaskap',
  'fastighetsindelningsbestämmelser',
  'fastighetsindelning',
  'upphävande av strandskydd',
  'villkor för lov',
  'villkor för startbesked',
  'utökad bygglovsplikt',
  'administrativa bestämmelser',
]);

export function isAdminCatalogEntry(entry: ProvisionEntry): boolean {
  if (entry.bestammelsetyp === 'Administrativ bestämmelse') return true;
  if (entry.beteckning.trim().startsWith('a')) return true;
  if (ADMIN_CATEGORIES.has(entry.kategori.trim().toLowerCase())) return true;
  return false;
}

const USE_PRESETS: ReadonlyArray<{
  readonly label: string;
  readonly kod: string;
  readonly uuid: string;
}> = [
  { label: 'B (Bostäder)', kod: 'DP_KM_B2', uuid: 'f9e056a6-cda8-4b92-a15d-dc70d61dfa36' },
  { label: 'C (Centrum)', kod: 'DP_KM_C2', uuid: '5df5c910-50b0-4b57-80a4-d139115c3b73' },
  { label: 'GATA', kod: 'DP_AP_Gata', uuid: '7f46c19a-343d-433e-9ff8-59679eed36d8' },
  { label: 'PARK', kod: 'DP_AP_Park', uuid: '72d5f850-eae5-4cdc-afff-6bf8e1042d52' },
  { label: 'NATUR', kod: 'DP_AP_Natur', uuid: '494ba693-e059-4557-8004-2a5363ea0804' },
];

function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function formatCatalogBeteckning(beteckning: string, index?: number | null): string {
  if (!beteckning) return '';
  if (index !== undefined && index !== null && Number.isFinite(index) && index >= 0) {
    return beteckning.replace(/#/g, toSubscript(String(Math.trunc(index))));
  }
  return beteckning.replace(/#/g, '');
}

function propText(p: FeatureProperties, key: string): string {
  const v = p[key];
  return v === null || v === undefined ? '' : String(v);
}

function findNextSubscriptIndex(controller: DrawController, basePrefix: string): number {
  let count = 0;
  for (const f of controller.graph.faces.values()) {
    const b = propText(f.properties, 'beteckning');
    if (b.startsWith(basePrefix)) count += 1;
  }
  for (const e of controller.graph.edges.values()) {
    const b = propText(e.properties, 'beteckning');
    if (b.startsWith(basePrefix)) count += 1;
  }
  for (const af of controller.graph.adminFeatures.values()) {
    const b = propText(af.properties, 'beteckning');
    if (b.startsWith(basePrefix)) count += 1;
  }
  return count + 1;
}

export function renderProvisionPanel(
  container: HTMLElement,
  controller: DrawController,
  metadata: PlanMetadata | null,
  callbacks: ProvisionPanelCallbacks,
  collapsedSections?: Set<string>,
): void {
  const catalog = BoverketCatalog.load();
  const sel = controller.getSelection();
  container.replaceChildren();

  let chosenEntry: ProvisionEntry | null = null;
  let searchQuery = '';
  let typeFilter = '';
  let lastAssignError: string | null = null;

  const root = document.createElement('div');
  root.className = 'pv-provision-panel';
  root.setAttribute('data-testid', 'provision-panel');

  // -------------------------------------------------------------------------
  // 1. Selected object details
  // -------------------------------------------------------------------------
  const selTitle = document.createElement('h3');
  selTitle.className = 'pv-card-title';
  selTitle.textContent = 'Valt objekt & bestämmelse';
  const { card: selCard, body: selBody } = makeCollapsibleCard(
    selTitle,
    'step2:sel',
    collapsedSections,
  );

  const renderSelectionCard = (selection: CadSelection | null): void => {
    selBody.replaceChildren();

    if (!selection) {
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent =
        'Markera en yta, egenskapslinje eller punkt på kartan för att koppla eller redigera Boverket-bestämmelser.';
      selBody.appendChild(p);
      return;
    }

    if (selection.kind === 'face') {
      const face = controller.graph.faces.get(selection.id);
      if (!face) return;
      const badge = document.createElement('div');
      badge.className = 'pv-kv-grid';
      const addKv = (k: string, v: string): void => {
        const ke = document.createElement('span');
        ke.className = 'pv-kv-key';
        ke.textContent = k;
        const ve = document.createElement('span');
        ve.className = 'pv-kv-val';
        ve.textContent = v || '—';
        badge.append(ke, ve);
      };
      addKv('Lager', face.layer);
      if (face.layer === 'anvandningsomrade') {
        addKv(
          'Beteckning',
          propText(face.properties, 'kombinerad_beteckning') ||
            propText(face.properties, 'primar_beteckning'),
        );
        addKv('Formulering', propText(face.properties, 'formulering'));
        addKv('Katalog-UUID', propText(face.properties, 'katalog_uuid'));
        addKv('Sekundär anv.', propText(face.properties, 'sekundar_anvandning'));
      } else {
        addKv('Beteckning', propText(face.properties, 'beteckning'));
        addKv('Formulering', propText(face.properties, 'formulering'));
        addKv('Symbol', propText(face.properties, 'symbol_typ'));
      }
      selBody.appendChild(badge);

      // Show ALL overlapping provisions genuinely overlapping this face (safe for rings with holes & concave polygons)
      const stacked = getOverlappingFacesForFace(controller.graph, face.id);
      if (stacked.length > 1) {
        const stackBox = document.createElement('div');
        stackBox.className = 'pv-stacked-provisions pv-mt-sm';
        stackBox.setAttribute('data-testid', 'stacked-provisions-list');
        const sh = document.createElement('h4');
        sh.className = 'pv-panel-subheading';
        sh.textContent = `Bestämmelser på denna plats (${stacked.length})`;
        stackBox.appendChild(sh);
        const ul = document.createElement('ul');
        ul.className = 'pv-stacked-list';
        for (const sf of stacked) {
          const li = document.createElement('li');
          li.className =
            sf.id === face.id ? 'pv-stacked-item is-current' : 'pv-stacked-item';
          const selBtn = document.createElement('button');
          selBtn.type = 'button';
          selBtn.className = 'pv-stacked-select-btn';
          const tag = sf.beteckning || sf.symbolTyp || (sf.layer === 'anvandningsomrade' ? 'Användning' : 'Egenskap');
          selBtn.textContent = sf.formulering ? `${tag} — ${sf.formulering}` : tag;
          selBtn.addEventListener('click', () => {
            controller.setSelection({ kind: 'face', id: sf.id });
          });
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'pv-btn pv-btn-sm';
          rmBtn.textContent = '×';
          rmBtn.title = 'Ta bort denna bestämmelse från ytan';
          rmBtn.addEventListener('click', () => {
            controller.recordMutation(`Ta bort ${tag}`, () => controller.graph.deleteFace(sf.id));
            if (sf.id === face.id) {
              const next = stacked.find((o) => o.id !== sf.id);
              controller.setSelection(next ? { kind: 'face', id: next.id } : null);
            }
            callbacks.onGraphMutated();
          });
          li.append(selBtn, rmBtn);
          ul.appendChild(li);
        }
        stackBox.appendChild(ul);
        selBody.appendChild(stackBox);
      }

      // Quick presets for anvandningsomrade & egenskapsomrade
      if (face.layer === 'anvandningsomrade') {
        const presetRow = document.createElement('div');
        presetRow.className = 'pv-btn-row pv-mt-sm';
        for (const pr of USE_PRESETS) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pv-btn pv-btn-sm';
          b.setAttribute('data-testid', `preset-use-${pr.label.split(' ')[0]}`);
          b.textContent = pr.label.split(' ')[0];
          b.title = pr.label;
          b.addEventListener('click', () => {
            const entry = catalog.getByUuid(pr.uuid) ?? catalog.getByCode(pr.kod);
            if (!entry) return;
            const resolved = catalog.resolveProvision(entry.uuid);
            const secBet = propText(face.properties, 'sekundar_anvandning');
            const komb = secBet ? `${resolved.beteckning}${secBet}` : resolved.beteckning;
            controller.recordMutation(`Sätt användning ${resolved.beteckning}`, () => {
              return controller.graph.updateFaceProperties(face.id, {
                objekt_uuid: propText(face.properties, 'objekt_uuid') || createUuid(),
                anvandningsform: entry.anvandningsform,
                primar_beteckning: resolved.beteckning,
                kombinerad_beteckning: komb,
                katalog_uuid: entry.uuid,
                bestammelsekod: entry.bestammelsekod,
                formulering: resolved.formulering,
                farg_namn: entry.farg,
              });
            });
            callbacks.onGraphMutated();
          });
          presetRow.appendChild(b);
        }
        selBody.appendChild(presetRow);

        // Secondary anvandning & vertical bounds
        const secWrap = document.createElement('div');
        secWrap.className = 'pv-form-grid pv-mt-md';

        const secLabel = document.createElement('h4');
        secLabel.className = 'pv-panel-subheading';
        secLabel.textContent = 'Sekundär användning & vertikal avgränsning';
        secWrap.appendChild(secLabel);

        const secRow = document.createElement('div');
        secRow.className = 'pv-btn-row';
        const setSecBtn = document.createElement('button');
        setSecBtn.type = 'button';
        setSecBtn.className = 'pv-btn pv-btn-sm';
        setSecBtn.setAttribute('data-testid', 'assign-secondary-use-btn');
        setSecBtn.textContent = 'Sätt vald katalogpost som sekundär';
        setSecBtn.addEventListener('click', () => {
          if (!chosenEntry || chosenEntry.bestammelsetyp !== 'Användningsbestämmelse') {
            lastAssignError = 'Välj en användningsbestämmelse i katalogen nedan först.';
            renderCatalogResults();
            return;
          }
          const resolved = catalog.resolveProvision(chosenEntry.uuid);
          const prim = propText(face.properties, 'primar_beteckning');
          const komb = prim ? `${prim}${resolved.beteckning}` : resolved.beteckning;
          controller.recordMutation('Sätt sekundär användning', () =>
            controller.graph.updateFaceProperties(face.id, {
              sekundar_anvandning: resolved.beteckning,
              sekundar_katalog_uuid: chosenEntry!.uuid,
              kombinerad_beteckning: komb,
            }),
          );
          callbacks.onGraphMutated();
        });

        const clrSecBtn = document.createElement('button');
        clrSecBtn.type = 'button';
        clrSecBtn.className = 'pv-btn pv-btn-sm';
        clrSecBtn.textContent = 'Rensa sekundär';
        clrSecBtn.addEventListener('click', () => {
          const prim = propText(face.properties, 'primar_beteckning');
          controller.recordMutation('Rensa sekundär användning', () =>
            controller.graph.updateFaceProperties(face.id, {
              sekundar_anvandning: null,
              sekundar_katalog_uuid: null,
              kombinerad_beteckning: prim || null,
            }),
          );
          callbacks.onGraphMutated();
        });
        secRow.append(setSecBtn, clrSecBtn);
        secWrap.appendChild(secRow);

        const vertRow = document.createElement('div');
        vertRow.className = 'pv-btn-row';
        const minInp = document.createElement('input');
        minInp.type = 'text';
        minInp.className = 'pv-num-input';
        minInp.placeholder = 'Min höjd (m)';
        minInp.setAttribute('data-testid', 'vertikal-min-input');
        minInp.value = propText(face.properties, 'vertikal_avgransning_min');

        const maxInp = document.createElement('input');
        maxInp.type = 'text';
        maxInp.className = 'pv-num-input';
        maxInp.placeholder = 'Max höjd (m)';
        maxInp.setAttribute('data-testid', 'vertikal-max-input');
        maxInp.value = propText(face.properties, 'vertikal_avgransning_max');

        const vertErr = document.createElement('div');
        vertErr.className = 'pv-banner pv-banner-err';
        vertErr.hidden = true;

        const applyVertBtn = document.createElement('button');
        applyVertBtn.type = 'button';
        applyVertBtn.className = 'pv-btn pv-btn-sm';
        applyVertBtn.textContent = 'Spara höjdgräns';
        applyVertBtn.addEventListener('click', () => {
          vertErr.hidden = true;
          let vMin: number | null = null;
          let vMax: number | null = null;
          try {
            vMin = minInp.value.trim() ? parseDecimal(minInp.value) : null;
            vMax = maxInp.value.trim() ? parseDecimal(maxInp.value) : null;
          } catch {
            vertErr.hidden = false;
            vertErr.textContent = 'Ogiltigt höjdvärde. Ange tal i meter (t.ex. 12,5).';
            return;
          }
          if (vMin !== null && vMax !== null && vMin > vMax) {
            vertErr.hidden = false;
            vertErr.textContent = 'Min höjd får inte vara högre än Max höjd.';
            return;
          }
          controller.recordMutation('Uppdatera vertikal avgränsning', () =>
            controller.graph.updateFaceProperties(face.id, {
              vertikal_avgransning_min: vMin,
              vertikal_avgransning_max: vMax,
            }),
          );
          callbacks.onGraphMutated();
        });
        vertRow.append(minInp, maxInp, applyVertBtn);
        secWrap.append(vertRow, vertErr);
        selBody.appendChild(secWrap);
      }

      if (face.layer === 'egenskapsomrade') {
        const secCheckWrap = document.createElement('label');
        secCheckWrap.className = 'pv-layer-name pv-check-inline pv-mt-sm';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.setAttribute('data-testid', 'egenskap-sekundar-grans');
        cb.checked = Number(face.properties['sekundar_grans'] ?? 0) === 1;
        cb.addEventListener('change', () => {
          controller.recordMutation('Ändra sekundär egenskapsgräns', () =>
            controller.graph.updateFaceProperties(face.id, {
              sekundar_grans: cb.checked ? 1 : 0,
            }),
          );
          callbacks.onGraphMutated();
        });
        secCheckWrap.append(cb, document.createTextNode('Sekundär egenskapsgräns (+-kryss)'));
        selBody.appendChild(secCheckWrap);
      }
    } else if (selection.kind === 'edge') {
      const edge = controller.graph.edges.get(selection.id);
      if (!edge) return;
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent = `Kant (${edge.roles.join(', ')}): ${propText(edge.properties, 'beteckning') || propText(edge.properties, 'formulering') || 'Ingen bestämmelse kopplad'}`;
      selBody.appendChild(p);
    } else if (selection.kind === 'point') {
      const pt = controller.graph.points.get(selection.id);
      if (!pt) return;
      const p = document.createElement('p');
      p.className = 'pv-muted';
      p.textContent = `Punkt (${pt.layer}): ${propText(pt.properties, 'formulering') || 'Ingen bestämmelse kopplad'}`;
      selBody.appendChild(p);
    }
  };

  renderSelectionCard(sel);
  root.appendChild(selCard);

  // -------------------------------------------------------------------------
  // 2. Boverket catalog search (671 active provisions) & placeholder form
  // -------------------------------------------------------------------------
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

  const assignToSelection = (entry: ProvisionEntry, resolved: { beteckning: string; formulering: string }, rawNum: number | null): void => {
    const currentSel = controller.getSelection();
    if (!currentSel) {
      lastAssignError = 'Markera en yta, egenskapslinje eller punkt på kartan först.';
      renderPlaceholderForm();
      return;
    }

    if (currentSel.kind === 'face') {
      const face = controller.graph.faces.get(currentSel.id);
      if (!face) return;
      if (face.layer === 'anvandningsomrade') {
        if (entry.bestammelsetyp !== 'Användningsbestämmelse') {
          lastAssignError =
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
          lastAssignError = 'Välj en egenskapsbestämmelse för ett egenskapsområde.';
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
    if (!chosenEntry) return;
    const entry = chosenEntry;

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

    if (lastAssignError) {
      const errBanner = document.createElement('div');
      errBanner.className = 'pv-banner pv-banner-err';
      errBanner.textContent = lastAssignError;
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
      lastAssignError = null;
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
        lastAssignError = err instanceof Error ? err.message : String(err);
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
        lastAssignError = null;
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
          lastAssignError = err instanceof Error ? err.message : String(err);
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
      typeFilter === 'Administrativ bestämmelse'
        ? catalog.search({ query: searchQuery }).filter(isAdminCatalogEntry)
        : catalog.search({
            query: searchQuery,
            bestammelsetyp: typeFilter || null,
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
        chosenEntry?.uuid === entry.uuid
          ? 'pv-catalog-item is-selected'
          : 'pv-catalog-item';
      itemBtn.setAttribute('data-testid', `catalog-item-${entry.bestammelsekod}`);

      const codeSpan = document.createElement('strong');
      codeSpan.textContent = formatCatalogBeteckning(entry.beteckning) || entry.bestammelsekod;
      const textSpan = document.createElement('span');
      textSpan.textContent = `${entry.bestammelseformulering} (${entry.kategori})`;
      itemBtn.append(codeSpan, textSpan);

      itemBtn.addEventListener('click', () => {
        chosenEntry = entry;
        lastAssignError = null;
        renderCatalogResults();
        renderPlaceholderForm();
      });
      resultsBox.appendChild(itemBtn);
    }
  };

  qInput.addEventListener('input', () => {
    searchQuery = qInput.value;
    renderCatalogResults();
  });
  typSel.addEventListener('change', () => {
    typeFilter = typSel.value;
    renderCatalogResults();
  });

  renderCatalogResults();

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib pv-mt-sm';
  attrib.textContent = CATALOG_ATTRIBUTION;
  catBody.appendChild(attrib);
  root.appendChild(catCard);

  // -------------------------------------------------------------------------
  // 3. Planegenskaper (metadata) & Plan-wide administrative provisions
  // -------------------------------------------------------------------------
  const adminTitle = document.createElement('h3');
  adminTitle.className = 'pv-card-title';
  adminTitle.textContent = 'Planegenskaper & administrativa bestämmelser';
  const { card: adminCard, body: adminBody } = makeCollapsibleCard(
    adminTitle,
    'step2:admin',
    collapsedSections,
    { testId: 'admin-provisions-section' },
  );

  const planMetaGrid = document.createElement('div');
  planMetaGrid.className = 'pv-form-grid pv-mb-sm';

  const makeMetaTextField = (
    label: string,
    testId: string,
    value: string | null | undefined,
    placeholder: string,
    onChangeVal: (val: string | null) => void,
    maxLength?: number,
  ): HTMLElement => {
    const field = document.createElement('div');
    field.className = 'pv-field';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'pv-input';
    inp.placeholder = placeholder;
    if (maxLength) inp.maxLength = maxLength;
    inp.setAttribute('data-testid', testId);
    inp.value = value ?? '';
    const commit = (): void => {
      const trimmed = inp.value.trim();
      onChangeVal(trimmed === '' ? null : trimmed);
    };
    inp.addEventListener('input', commit);
    inp.addEventListener('change', commit);
    field.append(lbl, inp);
    return field;
  };

  planMetaGrid.append(
    makeMetaTextField(
      'Plannamn',
      'meta-plannamn-input',
      metadata?.plannamn ?? '',
      'T.ex. Kvarteret Solen',
      (v) => callbacks.onMetadataChanged({ plannamn: v ?? '' }),
    ),
    makeMetaTextField(
      'Kommunkod (4 siffror)',
      'meta-kommunkod-input',
      metadata?.kommunkod,
      '4 siffror (t.ex. 0180)',
      (v) => callbacks.onMetadataChanged({ kommunkod: v }),
      4,
    ),
    makeMetaTextField(
      'Kommunnamn',
      'meta-kommunnamn-input',
      metadata?.kommunnamn,
      'Kommunnamn',
      (v) => callbacks.onMetadataChanged({ kommunnamn: v }),
    ),
    makeMetaTextField(
      'Diarienummer',
      'meta-diarienummer-input',
      metadata?.diarienummer,
      'T.ex. Dnr 2026-001',
      (v) => callbacks.onMetadataChanged({ diarienummer: v }),
    ),
  );
  adminBody.appendChild(planMetaGrid);

  const metaGrid = document.createElement('div');
  metaGrid.className = 'pv-btn-row';
  const genField = document.createElement('div');
  genField.className = 'pv-field';
  const genLbl = document.createElement('label');
  genLbl.textContent = 'Genomförandetid (5–15 år)';
  const genInp = document.createElement('input');
  genInp.type = 'number';
  genInp.min = '5';
  genInp.max = '15';
  genInp.className = 'pv-num-input';
  genInp.setAttribute('data-testid', 'genomforandetid-input');
  genInp.value = String(metadata?.genomforandetid_ar ?? 10);
  genInp.addEventListener('change', () => {
    const val = Math.trunc(Number(genInp.value));
    if (Number.isFinite(val)) {
      callbacks.onMetadataChanged({ genomforandetid_ar: val });
    }
  });
  genField.append(genLbl, genInp);

  const huvField = document.createElement('div');
  huvField.className = 'pv-field';
  const huvLbl = document.createElement('label');
  huvLbl.textContent = 'Huvudmannaskap';
  const huvSel = document.createElement('select');
  huvSel.className = 'pv-select';
  huvSel.setAttribute('data-testid', 'huvudmannaskap-select');
  for (const val of ['Kommunalt', 'Enskilt'] as const) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = val;
    if ((metadata?.huvudmannaskap ?? 'Kommunalt').toLowerCase() === val.toLowerCase()) {
      o.selected = true;
    }
    huvSel.appendChild(o);
  }
  huvSel.addEventListener('change', () => {
    callbacks.onMetadataChanged({ huvudmannaskap: huvSel.value });
  });
  huvField.append(huvLbl, huvSel);
  metaGrid.append(genField, huvField);
  adminBody.appendChild(metaGrid);

  const addPlanWideBtn = document.createElement('button');
  addPlanWideBtn.type = 'button';
  addPlanWideBtn.className = 'pv-btn pv-btn-sm pv-mt-sm';
  addPlanWideBtn.setAttribute('data-testid', 'add-planwide-admin-btn');
  addPlanWideBtn.textContent = 'Lägg till planövergripande administrativ bestämmelse (utan geometri)';
  addPlanWideBtn.addEventListener('click', () => {
    const adminMatches = catalog.allEntries().filter(isAdminCatalogEntry);
    const entry =
      (chosenEntry && isAdminCatalogEntry(chosenEntry) ? chosenEntry : null) ??
      adminMatches.find(
        (e) => !e.bestammelseformulering.includes('[') && e.beteckning.trim().startsWith('a'),
      ) ??
      adminMatches.find((e) => !e.bestammelseformulering.includes('[')) ??
      adminMatches[0];
    if (!entry) return;
    let resolved: { beteckning: string; formulering: string };
    try {
      const subIdx = entry.beteckning.includes('#')
        ? findNextSubscriptIndex(controller, entry.beteckning.split('#')[0])
        : null;
      const genYears = metadata?.genomforandetid_ar ?? 10;
      const fallbackParams: Record<string, string | number | null> = {};
      for (const sp of catalog.extractPlaceholders(entry)) {
        fallbackParams[sp.raw] = sp.valueType === 'heltal' ? genYears : '10';
      }
      resolved = catalog.resolveProvision(entry.uuid, fallbackParams, subIdx);
    } catch {
      resolved = { beteckning: entry.beteckning, formulering: entry.bestammelseformulering };
    }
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
  });
  adminBody.appendChild(addPlanWideBtn);

  const adminList = document.createElement('ul');
  adminList.className = 'pv-layer-list pv-mt-sm';
  for (const af of controller.graph.adminFeatures.values()) {
    const li = document.createElement('li');
    li.className = 'pv-layer-row';
    const top = document.createElement('div');
    top.className = 'pv-layer-top pv-justify-between';
    const lbl = document.createElement('span');
    lbl.className = 'pv-layer-name';
    const bet = propText(af.properties, 'beteckning');
    const form = propText(af.properties, 'formulering');
    const scope = af.geometry === null ? 'Hela planområdet (utan geometri)' : 'Avgränsad yta';
    lbl.textContent = `${bet ? `${bet}: ` : ''}${form} [${scope}]`;
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'pv-btn pv-btn-sm';
    delBtn.textContent = 'Ta bort';
    delBtn.addEventListener('click', () => {
      controller.recordMutation('Ta bort administrativ bestämmelse', () =>
        controller.graph.deleteAdminFeature(af.id),
      );
      callbacks.onGraphMutated();
    });
    top.append(lbl, delBtn);
    li.appendChild(top);
    adminList.appendChild(li);
  }
  adminBody.appendChild(adminList);
  root.appendChild(adminCard);

  container.appendChild(root);
}
