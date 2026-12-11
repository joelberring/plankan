import { makeCollapsibleCard } from '../collapsible';
import {
  createUuid,
  findNextSubscriptIndex,
  isAdminCatalogEntry,
  propText,
  type ProvisionPanelContext,
} from './helpers';

export function buildAdminSection(ctx: ProvisionPanelContext): HTMLElement {
  const { controller, catalog, metadata, callbacks, collapsedSections, state } = ctx;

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
      (state.chosenEntry && isAdminCatalogEntry(state.chosenEntry) ? state.chosenEntry : null) ??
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
  return adminCard;
}
