import {
  STANDARD_SCALES,
  getProfile,
  listProfiles,
  type PageFormat,
  type PageOrientation,
  type PlanMetadata,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
} from '../../engine';
import { I18N_SV } from '../i18n-sv';
import { makeCollapsibleCard } from './collapsible';

export interface TitleblockPanelState {
  readonly config: SheetLayoutConfig;
  readonly metadata: PlanMetadata | null;
  readonly displayOptions: SheetDisplayOptions;
  readonly collapsedSections?: Set<string>;
}

export interface TitleblockPanelCallbacks {
  onConfigChanged: (next: SheetLayoutConfig) => void;
  onMetadataChanged: (patch: Partial<PlanMetadata>) => void;
  onDisplayOptionsChanged: (patch: Partial<SheetDisplayOptions>) => void;
}

const PAGE_FORMATS: readonly PageFormat[] = ['A0', 'A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3'];
const SKEDE_OPTIONS = ['Samråd', 'Granskning', 'Utställning', 'Antagande', 'Laga kraft'] as const;

export function renderTitleblockPanel(
  container: HTMLElement,
  state: TitleblockPanelState,
  callbacks: TitleblockPanelCallbacks,
): void {
  let currentConfig: SheetLayoutConfig = { ...state.config };

  const sheetTitle = document.createElement('h3');
  sheetTitle.className = 'pv-card-title';
  sheetTitle.textContent = I18N_SV.step4.sheetSettingsHeading;
  const { card: sheetCard, body: sheetBody } = makeCollapsibleCard(
    sheetTitle,
    'step4:sheet',
    state.collapsedSections,
  );

  const sheetForm = document.createElement('div');
  sheetForm.className = 'pv-form-grid';

  // Format selector (A0..A4, B1..B3)
  const formatField = document.createElement('div');
  formatField.className = 'pv-field';
  const formatLbl = document.createElement('label');
  formatLbl.htmlFor = 'pv-sheet-format';
  formatLbl.textContent = I18N_SV.step4.formatLabel;
  const formatSel = document.createElement('select');
  formatSel.id = 'pv-sheet-format';
  formatSel.className = 'pv-select';
  formatSel.setAttribute('data-testid', 'sheet-format-select');
  for (const fmt of PAGE_FORMATS) {
    const opt = document.createElement('option');
    opt.value = fmt;
    opt.textContent = fmt;
    if (state.config.pageFormat === fmt) opt.selected = true;
    formatSel.appendChild(opt);
  }
  formatSel.addEventListener('change', () => {
    currentConfig = {
      ...currentConfig,
      pageFormat: formatSel.value as PageFormat,
    };
    callbacks.onConfigChanged(currentConfig);
  });
  formatField.append(formatLbl, formatSel);
  sheetForm.appendChild(formatField);

  // Orientation selector
  const orientField = document.createElement('div');
  orientField.className = 'pv-field';
  const orientLbl = document.createElement('label');
  orientLbl.htmlFor = 'pv-sheet-orientation';
  orientLbl.textContent = I18N_SV.step4.orientationLabel;
  const orientSel = document.createElement('select');
  orientSel.id = 'pv-sheet-orientation';
  orientSel.className = 'pv-select';
  orientSel.setAttribute('data-testid', 'sheet-orientation-select');
  for (const [val, txt] of [
    ['landscape', I18N_SV.step4.landscape],
    ['portrait', I18N_SV.step4.portrait],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = txt;
    if (state.config.orientation === val) opt.selected = true;
    orientSel.appendChild(opt);
  }
  orientSel.addEventListener('change', () => {
    currentConfig = {
      ...currentConfig,
      orientation: orientSel.value as PageOrientation,
    };
    callbacks.onConfigChanged(currentConfig);
  });
  orientField.append(orientLbl, orientSel);
  sheetForm.appendChild(orientField);

  // Scale selector
  const scaleField = document.createElement('div');
  scaleField.className = 'pv-field';
  const scaleLbl = document.createElement('label');
  scaleLbl.htmlFor = 'pv-sheet-scale';
  scaleLbl.textContent = I18N_SV.step4.scaleLabel;
  const scaleSel = document.createElement('select');
  scaleSel.id = 'pv-sheet-scale';
  scaleSel.className = 'pv-select';
  scaleSel.setAttribute('data-testid', 'sheet-scale-select');

  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = I18N_SV.step4.scaleAuto;
  if (state.config.autoScale !== false) autoOpt.selected = true;
  scaleSel.appendChild(autoOpt);

  for (const s of STANDARD_SCALES) {
    const opt = document.createElement('option');
    opt.value = String(s);
    opt.textContent = `1:${s}`;
    if (state.config.autoScale === false && state.config.scale === s) opt.selected = true;
    scaleSel.appendChild(opt);
  }
  scaleSel.addEventListener('change', () => {
    if (scaleSel.value === 'auto') {
      currentConfig = {
        ...currentConfig,
        autoScale: true,
      };
    } else {
      currentConfig = {
        ...currentConfig,
        autoScale: false,
        scale: Number(scaleSel.value) || 500,
      };
    }
    callbacks.onConfigChanged(currentConfig);
  });
  scaleField.append(scaleLbl, scaleSel);
  sheetForm.appendChild(scaleField);

  // Columns selector
  const colField = document.createElement('div');
  colField.className = 'pv-field';
  const colLbl = document.createElement('label');
  colLbl.htmlFor = 'pv-sheet-columns';
  colLbl.textContent = I18N_SV.step4.columnsLabel;
  const colSel = document.createElement('select');
  colSel.id = 'pv-sheet-columns';
  colSel.className = 'pv-select';
  colSel.setAttribute('data-testid', 'sheet-columns-select');
  const curCols = state.config.columns ?? 'auto';
  for (const [val, txt] of [
    ['auto', I18N_SV.step4.columnsAuto],
    ['1', '1 spalt'],
    ['2', '2 spalter'],
    ['3', '3 spalter'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = txt;
    if (String(curCols) === val) opt.selected = true;
    colSel.appendChild(opt);
  }
  colSel.addEventListener('change', () => {
    const raw = colSel.value;
    currentConfig = {
      ...currentConfig,
      columns: raw === 'auto' ? 'auto' : (Number(raw) as 1 | 2 | 3),
    };
    callbacks.onConfigChanged(currentConfig);
  });
  colField.append(colLbl, colSel);
  sheetForm.appendChild(colField);

  // Kartstil (municipal profile)
  const profField = document.createElement('div');
  profField.className = 'pv-field';
  const profLbl = document.createElement('label');
  profLbl.htmlFor = 'pv-sheet-profile';
  profLbl.textContent = 'Kartstil';
  const profSel = document.createElement('select');
  profSel.id = 'pv-sheet-profile';
  profSel.className = 'pv-select';
  profSel.setAttribute('data-testid', 'sheet-profile-select');
  for (const id of listProfiles()) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = getProfile(id).displayName;
    if (state.config.profileId === id) opt.selected = true;
    profSel.appendChild(opt);
  }
  profSel.addEventListener('change', () => {
    currentConfig = { ...currentConfig, profileId: profSel.value };
    callbacks.onConfigChanged(currentConfig);
  });
  profField.append(profLbl, profSel);
  sheetForm.appendChild(profField);

  sheetBody.appendChild(sheetForm);

  // Titleblock metadata card
  const tbTitle = document.createElement('h3');
  tbTitle.className = 'pv-card-title';
  tbTitle.textContent = I18N_SV.step4.titleblockHeading;
  const { card: tbCard, body: tbBody } = makeCollapsibleCard(
    tbTitle,
    'step4:tb',
    state.collapsedSections,
  );

  const tbForm = document.createElement('div');
  tbForm.className = 'pv-form-grid';

  // Skede select
  const skedeField = document.createElement('div');
  skedeField.className = 'pv-field';
  const skedeLbl = document.createElement('label');
  skedeLbl.htmlFor = 'pv-tb-skede';
  skedeLbl.textContent = I18N_SV.step4.skedeLabel;
  const skedeSel = document.createElement('select');
  skedeSel.id = 'pv-tb-skede';
  skedeSel.className = 'pv-select';
  skedeSel.setAttribute('data-testid', 'titleblock-skede');
  const curSkede = state.metadata?.skede ?? 'Samråd';
  for (const sk of SKEDE_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = sk;
    opt.textContent = sk;
    if (curSkede.toLowerCase() === sk.toLowerCase()) opt.selected = true;
    skedeSel.appendChild(opt);
  }
  skedeSel.addEventListener('change', () => {
    callbacks.onMetadataChanged({ skede: skedeSel.value });
  });
  skedeField.append(skedeLbl, skedeSel);
  tbForm.appendChild(skedeField);

  const addTextField = (
    id: string,
    testId: string,
    label: string,
    value: string,
    onChange: (val: string) => void,
  ): void => {
    const field = document.createElement('div');
    field.className = 'pv-field';
    const lbl = document.createElement('label');
    lbl.htmlFor = id;
    lbl.textContent = label;
    const inp = document.createElement('input');
    inp.id = id;
    inp.type = 'text';
    inp.className = 'pv-input';
    inp.setAttribute('data-testid', testId);
    inp.value = value;
    inp.addEventListener('input', () => {
      onChange(inp.value);
    });
    field.append(lbl, inp);
    tbForm.appendChild(field);
  };

  addTextField(
    'pv-tb-plannamn',
    'titleblock-plannamn',
    I18N_SV.step4.plannamnLabel,
    state.metadata?.plannamn ?? '',
    (v) => callbacks.onMetadataChanged({ plannamn: v }),
  );
  addTextField(
    'pv-tb-stadsdel',
    'titleblock-stadsdel',
    I18N_SV.step4.stadsdelLabel,
    state.metadata?.stadsdel ?? '',
    (v) => callbacks.onMetadataChanged({ stadsdel: v || null }),
  );
  addTextField(
    'pv-tb-dnr',
    'titleblock-diarienummer',
    I18N_SV.step4.diarienummerLabel,
    state.metadata?.diarienummer ?? '',
    (v) => callbacks.onMetadataChanged({ diarienummer: v || null }),
  );
  addTextField(
    'pv-tb-planchef',
    'titleblock-planchef',
    I18N_SV.step4.planchefLabel,
    state.metadata?.planchef ?? '',
    (v) => callbacks.onMetadataChanged({ planchef: v || null }),
  );
  addTextField(
    'pv-tb-handl',
    'titleblock-planhandlaggare',
    I18N_SV.step4.planhandlaggareLabel,
    state.metadata?.planhandlaggare ?? state.displayOptions.stadsplanerare ?? '',
    (v) => callbacks.onMetadataChanged({ planhandlaggare: v || null }),
  );
  addTextField(
    'pv-tb-karting',
    'titleblock-kartingenjor',
    I18N_SV.step4.kartingenjorLabel,
    state.metadata?.kartingenjor ?? '',
    (v) => callbacks.onMetadataChanged({ kartingenjor: v || null }),
  );
  addTextField(
    'pv-tb-datum',
    'titleblock-datum',
    I18N_SV.step4.datumLabel,
    state.displayOptions.datum_handling ?? state.metadata?.datum_beslut ?? '',
    (v) => callbacks.onDisplayOptionsChanged({ datum_handling: v }),
  );

  tbBody.appendChild(tbForm);
  container.replaceChildren(sheetCard, tbCard);
}
