import { BoverketCatalog, parseDecimal } from '../../../engine';
import {
  extractInitialParamsFromFormulering,
  extractSubscriptIndexFromBeteckning,
  updateLegendItemFromEdit,
  type PlanLegendItem,
} from '../../legend/planLegend';
import type {
  Step2LegendBrowserUiState,
  Step2TeckenforklaringCallbacks,
} from './types';

export function renderLegendItemEditForm(
  cardEl: HTMLElement,
  item: PlanLegendItem,
  usedCount: number,
  catalog: BoverketCatalog,
  uiState: Step2LegendBrowserUiState,
  callbacks: Step2TeckenforklaringCallbacks,
  onCancelRender: () => void,
): void {
  const entry = item.katalogUuid
    ? catalog.getByUuid(item.katalogUuid)
    : catalog.getByCode(item.bestammelsekod);
  const specs = entry ? catalog.extractPlaceholders(entry) : [];
  const hasSub = Boolean(entry?.beteckning.includes('#')) || item.subscriptIndex !== null;
  const basePrefix = entry
    ? entry.beteckning.split('#')[0]
    : item.beteckning.replace(/[₀₁₂₃₄₅₆₇₈₉\d]+$/, '');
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
    inp.placeholder =
      sp.valueType === 'decimaltal'
        ? 't.ex. 16,5'
        : sp.valueType === 'heltal'
          ? 't.ex. 10'
          : 'Ange text';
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
  betInp.placeholder =
    item.targetLayer === 'anvandningsomrade' ? 't.ex. B' : 'Valfri beteckning (t.ex. h₁)';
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
    onCancelRender();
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
}
