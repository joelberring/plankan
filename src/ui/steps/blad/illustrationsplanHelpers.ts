import {
  listStudioStylePresets,
  type Coord2D,
  type IllustrationStudioDocument,
  type StudioItemCategory,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';

export const STUDIO_CATEGORY_LABELS: Readonly<Record<StudioItemCategory, string>> = {
  tree: 'Träd / buske',
  area: 'Skrafferad yta',
  line: 'Stråk / linje',
  text: 'Text',
  detail: 'Detalj',
};

let studioIdSeq = 1;
export function nextStudioId(prefix: string): string {
  studioIdSeq += 1;
  return `studio_${prefix}_${Date.now().toString(36)}_${studioIdSeq}`;
}

export function cloneStudioDoc(doc: IllustrationStudioDocument): IllustrationStudioDocument {
  return {
    ...doc,
    caption: { ...doc.caption },
    shadow: { ...doc.shadow },
    trees: doc.trees.map((t) => ({ ...t })),
    areas: doc.areas.map((a) => ({
      ...a,
      ring: a.ring.map((p) => [p[0], p[1]] as Coord2D),
    })),
    lines: doc.lines.map((l) => ({
      ...l,
      points: l.points.map((p) => [p[0], p[1]] as Coord2D),
    })),
    texts: doc.texts.map((x) => ({ ...x })),
    details: doc.details.map((d) => ({ ...d })),
  };
}

export function translateStudioItem(
  doc: IllustrationStudioDocument,
  kind: StudioItemCategory,
  id: string,
  dx: number,
  dy: number,
): IllustrationStudioDocument {
  if (kind === 'tree') {
    return {
      ...doc,
      trees: doc.trees.map((t) => (t.id === id ? { ...t, x: t.x + dx, y: t.y + dy } : t)),
    };
  }
  if (kind === 'text') {
    return {
      ...doc,
      texts: doc.texts.map((t) => (t.id === id ? { ...t, x: t.x + dx, y: t.y + dy } : t)),
    };
  }
  if (kind === 'detail') {
    return {
      ...doc,
      details: doc.details.map((d) => (d.id === id ? { ...d, x: d.x + dx, y: d.y + dy } : d)),
    };
  }
  if (kind === 'line') {
    return {
      ...doc,
      lines: doc.lines.map((l) =>
        l.id === id
          ? { ...l, points: l.points.map((p) => [p[0] + dx, p[1] + dy] as Coord2D) }
          : l,
      ),
    };
  }
  return {
    ...doc,
    areas: doc.areas.map((a) =>
      a.id === id
        ? { ...a, ring: a.ring.map((p) => [p[0] + dx, p[1] + dy] as Coord2D) }
        : a,
    ),
  };
}

export function removeStudioItem(
  doc: IllustrationStudioDocument,
  kind: StudioItemCategory,
  id: string,
): IllustrationStudioDocument {
  if (kind === 'tree') return { ...doc, trees: doc.trees.filter((t) => t.id !== id) };
  if (kind === 'area') return { ...doc, areas: doc.areas.filter((a) => a.id !== id) };
  if (kind === 'line') return { ...doc, lines: doc.lines.filter((l) => l.id !== id) };
  if (kind === 'text') return { ...doc, texts: doc.texts.filter((t) => t.id !== id) };
  return { ...doc, details: doc.details.filter((d) => d.id !== id) };
}

export function buildIllustrationStyleSelect(currentStyleId: string): HTMLSelectElement {
  const styleSel = document.createElement('select');
  styleSel.className = 'pv-select';
  styleSel.setAttribute('data-testid', 'illustration-style-select');

  const grpGer = document.createElement('optgroup');
  grpGer.label = I18N_SV.step4.illStudio.groupGermanNordic;
  for (const preset of listStudioStylePresets('tysk_nordisk')) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    opt.selected = preset.id === currentStyleId;
    grpGer.appendChild(opt);
  }

  const grpClassic = document.createElement('optgroup');
  grpClassic.label = I18N_SV.step4.illStudio.groupClassic;
  for (const preset of listStudioStylePresets('klassisk')) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    opt.selected = preset.id === currentStyleId;
    grpClassic.appendChild(opt);
  }

  styleSel.append(grpGer, grpClassic);
  return styleSel;
}

export function makeLabeledCheckbox(
  label: string,
  checked: boolean,
  testId: string,
  onChange: (next: boolean) => void,
): HTMLLabelElement {
  const lbl = document.createElement('label');
  lbl.className = 'pv-ill-check-row';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = checked;
  cb.setAttribute('data-testid', testId);
  cb.addEventListener('change', () => onChange(cb.checked));
  lbl.append(cb, document.createTextNode(label));
  return lbl;
}

export function makeSelectField(
  label: string,
  testId: string,
  options: ReadonlyArray<readonly [string, string]>,
  selectedValue: string,
  onChange: (value: string) => void,
): HTMLLabelElement {
  const wrap = document.createElement('label');
  wrap.className = 'pv-ill-field';
  const title = document.createElement('span');
  title.textContent = label;
  const sel = document.createElement('select');
  sel.className = 'pv-select';
  sel.setAttribute('data-testid', testId);
  for (const [val, txt] of options) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = txt;
    opt.selected = val === selectedValue;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.append(title, sel);
  return wrap;
}

export function makeSliderField(
  label: string,
  testId: string,
  min: number,
  max: number,
  step: number,
  value: number,
  formatVal: (v: number) => string,
  onLive: (v: number) => void,
  onCommit: (v: number) => void,
): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'pv-ill-field';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  const row = document.createElement('div');
  row.className = 'pv-ill-slider-row';
  const range = document.createElement('input');
  range.type = 'range';
  range.min = String(min);
  range.max = String(max);
  range.step = String(step);
  range.value = String(value);
  range.setAttribute('data-testid', testId);
  const valSpan = document.createElement('span');
  valSpan.className = 'pv-ill-slider-val';
  valSpan.textContent = formatVal(value);
  range.addEventListener('input', () => {
    const num = Number(range.value);
    valSpan.textContent = formatVal(num);
    onLive(num);
  });
  range.addEventListener('change', () => {
    const num = Number(range.value);
    valSpan.textContent = formatVal(num);
    onCommit(num);
  });
  row.append(range, valSpan);
  wrap.append(lbl, row);
  return wrap;
}
