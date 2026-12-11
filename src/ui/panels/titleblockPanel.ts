import {
  SBK_LEAD_TEXT,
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
import { renderBoundarySwatchSvg } from '../legend/legendSwatch';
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
    // Visa kommunen («Stockholms stad»), hela namnet med förvaltning som tips
    const full = getProfile(id).displayName;
    opt.textContent = full.split(/\s+[—–-]\s+/)[0] ?? full;
    opt.title = full;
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

  // Sheet overlay toggles: Section lines & 3D inset
  const displayChecks = document.createElement('div');
  displayChecks.className = 'pv-sheet-display-checks';

  const secLineLbl = document.createElement('label');
  secLineLbl.className = 'pv-sheet-check-row';
  const secLineCb = document.createElement('input');
  secLineCb.type = 'checkbox';
  secLineCb.checked = Boolean(state.displayOptions.show_section_lines);
  secLineCb.setAttribute('data-testid', 'sheet-show-section-lines');
  secLineCb.addEventListener('change', () => {
    callbacks.onDisplayOptionsChanged({ show_section_lines: secLineCb.checked });
  });
  const secLineText = document.createElement('span');
  secLineText.textContent = I18N_SV.step4.showSectionLinesLabel;
  secLineLbl.append(secLineCb, renderBoundarySwatchSvg('snittlinje'), secLineText);
  displayChecks.appendChild(secLineLbl);

  const insetLbl = document.createElement('label');
  insetLbl.className = 'pv-sheet-check-row';
  const insetCb = document.createElement('input');
  insetCb.type = 'checkbox';
  insetCb.checked = Boolean(state.displayOptions.show_3d_inset);
  insetCb.setAttribute('data-testid', 'sheet-show-3d-inset');
  insetCb.addEventListener('change', () => {
    callbacks.onDisplayOptionsChanged({ show_3d_inset: insetCb.checked });
  });
  const insetText = document.createElement('span');
  insetText.textContent = I18N_SV.step4.show3dInsetLabel;
  insetLbl.append(insetCb, insetText);
  displayChecks.appendChild(insetLbl);

  sheetBody.appendChild(displayChecks);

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

  // Collapsible card: Standardtexter & upplysningar (collapsed by default)
  const stTitle = document.createElement('h3');
  stTitle.className = 'pv-card-title';
  stTitle.textContent = 'Standardtexter & upplysningar';
  const { card: stCard, body: stBody } = makeCollapsibleCard(
    stTitle,
    'step4:standardtexts',
    state.collapsedSections,
    { testId: 'standardtexts-card' },
  );

  const stForm = document.createElement('div');
  stForm.className = 'pv-form-grid';

  const addTextareaField = (
    id: string,
    testId: string,
    label: string,
    value: string,
    rows: number,
    placeholder: string,
    onChange: (val: string) => void,
  ): HTMLTextAreaElement => {
    const field = document.createElement('div');
    field.className = 'pv-field';
    const lbl = document.createElement('label');
    lbl.htmlFor = id;
    lbl.textContent = label;
    const ta = document.createElement('textarea');
    ta.id = id;
    ta.rows = rows;
    ta.className = 'pv-input pv-textarea';
    ta.setAttribute('data-testid', testId);
    ta.placeholder = placeholder;
    ta.value = value;
    ta.addEventListener('input', () => {
      onChange(ta.value);
    });
    field.append(lbl, ta);
    stForm.appendChild(field);
    return ta;
  };

  const leadTa = addTextareaField(
    'pv-st-lead',
    'sheet-lead-text',
    'Ingress (PLANBESTÄMMELSER)',
    state.displayOptions.lead_text ?? SBK_LEAD_TEXT,
    4,
    SBK_LEAD_TEXT,
    (v) => callbacks.onDisplayOptionsChanged({ lead_text: v }),
  );

  const genomfArField = document.createElement('div');
  genomfArField.className = 'pv-field';
  const genomfArLbl = document.createElement('label');
  genomfArLbl.htmlFor = 'pv-st-genomf-ar';
  genomfArLbl.textContent = 'Genomförandetid (år, 5–15)';
  const genomfArInp = document.createElement('input');
  genomfArInp.id = 'pv-st-genomf-ar';
  genomfArInp.type = 'number';
  genomfArInp.min = '5';
  genomfArInp.max = '15';
  genomfArInp.className = 'pv-input';
  genomfArInp.setAttribute('data-testid', 'sheet-genomforandetid-ar');
  genomfArInp.value = String(state.metadata?.genomforandetid_ar ?? 10);
  const autoGenomfPlaceholder = (): string =>
    `Genomförandetiden är ${genomfArInp.value || '10'} år och börjar gälla från den dag planen vinner laga kraft.`;
  let genomfTextTa: HTMLTextAreaElement | null = null;
  genomfArInp.addEventListener('input', () => {
    const num = Number(genomfArInp.value);
    if (Number.isFinite(num)) {
      const clamped = Math.max(5, Math.min(15, Math.trunc(num)));
      callbacks.onMetadataChanged({ genomforandetid_ar: clamped });
      if (genomfTextTa) genomfTextTa.placeholder = autoGenomfPlaceholder();
    }
  });
  genomfArField.append(genomfArLbl, genomfArInp);
  stForm.appendChild(genomfArField);

  genomfTextTa = addTextareaField(
    'pv-st-genomf-text',
    'sheet-genomforandetid-text',
    'Genomförandetidstext (valfri egen)',
    state.displayOptions.genomforandetid_text ?? '',
    2,
    autoGenomfPlaceholder(),
    (v) => callbacks.onDisplayOptionsChanged({ genomforandetid_text: v }),
  );

  const consistsTa = addTextareaField(
    'pv-st-consists',
    'sheet-consists-of',
    'Planen består av (en rad/handling)',
    state.displayOptions.planen_bestar_av ?? '- plankarta med bestämmelser',
    2,
    '- plankarta med bestämmelser',
    (v) => callbacks.onDisplayOptionsChanged({ planen_bestar_av: v }),
  );

  const attachedTa = addTextareaField(
    'pv-st-attached',
    'sheet-attached',
    'Till planen hör (en rad/handling)',
    state.displayOptions.till_planen_hor ?? '- planbeskrivning',
    2,
    '- planbeskrivning',
    (v) => callbacks.onDisplayOptionsChanged({ till_planen_hor: v }),
  );

  const forfarandeField = document.createElement('div');
  forfarandeField.className = 'pv-field';
  const forfarandeLbl = document.createElement('label');
  forfarandeLbl.htmlFor = 'pv-st-forfarande';
  forfarandeLbl.textContent = 'Förfarande';
  const forfarandeSel = document.createElement('select');
  forfarandeSel.id = 'pv-st-forfarande';
  forfarandeSel.className = 'pv-select';
  forfarandeSel.setAttribute('data-testid', 'sheet-forfarande-select');
  const FORFARANDEN = [
    'standardförfarande',
    'utökat förfarande',
    'begränsat standardförfarande',
    'samordnat förfarande',
  ] as const;
  const curForf = state.displayOptions.forfarande ?? 'standardförfarande';
  for (const ff of FORFARANDEN) {
    const opt = document.createElement('option');
    opt.value = ff;
    opt.textContent = ff;
    if (curForf === ff) opt.selected = true;
    forfarandeSel.appendChild(opt);
  }
  const autoPblPlaceholder = (): string =>
    `Planen är upprättad enligt plan- och bygglagen (PBL 2010:900), ${forfarandeSel.value || 'standardförfarande'}.`;
  let pblTa: HTMLTextAreaElement | null = null;
  forfarandeSel.addEventListener('change', () => {
    callbacks.onDisplayOptionsChanged({ forfarande: forfarandeSel.value });
    if (pblTa) pblTa.placeholder = autoPblPlaceholder();
  });
  forfarandeField.append(forfarandeLbl, forfarandeSel);
  stForm.appendChild(forfarandeField);

  pblTa = addTextareaField(
    'pv-st-pbl',
    'sheet-pbl-text',
    'Lagrum / förfaranderad (valfri egen)',
    state.displayOptions.pbl_text ?? '',
    2,
    autoPblPlaceholder(),
    (v) => callbacks.onDisplayOptionsChanged({ pbl_text: v }),
  );

  const extraUppTa = addTextareaField(
    'pv-st-extra',
    'sheet-extra-upplysningar',
    'Extra upplysningar',
    state.displayOptions.upplysningar ?? '',
    2,
    'Valfritt tillägg längst ned under UPPLYSNINGAR',
    (v) => callbacks.onDisplayOptionsChanged({ upplysningar: v }),
  );

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'pv-btn pv-btn-sm';
  resetBtn.setAttribute('data-testid', 'sheet-reset-standardtexts-btn');
  resetBtn.textContent = 'Återställ standardtexter';
  resetBtn.addEventListener('click', () => {
    leadTa.value = SBK_LEAD_TEXT;
    genomfTextTa!.value = '';
    consistsTa.value = '- plankarta med bestämmelser';
    attachedTa.value = '- planbeskrivning';
    forfarandeSel.value = 'standardförfarande';
    pblTa!.value = '';
    pblTa!.placeholder = autoPblPlaceholder();
    extraUppTa.value = '';
    callbacks.onDisplayOptionsChanged({
      lead_text: undefined,
      genomforandetid_text: undefined,
      planen_bestar_av: undefined,
      till_planen_hor: undefined,
      forfarande: undefined,
      pbl_text: undefined,
      upplysningar: undefined,
    });
  });

  stForm.appendChild(resetBtn);
  stBody.appendChild(stForm);

  container.replaceChildren(sheetCard, tbCard, stCard);
}
