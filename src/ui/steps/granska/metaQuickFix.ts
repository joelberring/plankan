import type { PlanLayersMap, PlanMetadata, ValidationIssue } from '../../../engine';
import type { MetaQuickFixField } from './types';

export function isMetadataIssue(issue: ValidationIssue | null | undefined): boolean {
  return Boolean(issue && issue.code.startsWith('META_'));
}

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

export function buildInlineMetaQuickFix(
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
