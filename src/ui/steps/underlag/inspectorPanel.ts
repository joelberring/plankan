import { FileJson, FilePlus2, FolderOpen, Layers, Save } from 'lucide';
import {
  CRS_FRIENDLY_NAMES,
  defaultCrsForKommun,
  defaultProfileForKommun,
  findKommun,
  getProfile,
  KOMMUNER,
  NEUTRAL_PROFILE_ID,
  SWEREF99_ZONER,
  type Kommun,
  type PlanMetadata,
} from '../../../engine';
import { getDocumentCrsString } from '../../../io/gpkg';
import { I18N_SV } from '../../i18n-sv';
import { makeCollapsibleCard } from '../../panels/collapsible';
import type { Step1FileIoHandlers } from './fileIo';
import {
  formatMetaValue,
  makeIcon,
  type DxfImportUiState,
  type Step1Callbacks,
  type Step1State,
} from './types';

export function buildActionCard(
  state: Step1State,
  callbacks: Step1Callbacks,
  fileIo: Step1FileIoHandlers,
  crsSelect: HTMLSelectElement,
  dxfUi: DxfImportUiState,
): HTMLElement {
  const title = document.createElement('h2');
  title.className = 'pv-card-title';
  title.textContent = 'Underlag & Koordinatsystem';
  const { card: actionCard, body: actionBody } = makeCollapsibleCard(
    title,
    'step1:actions',
    state.collapsedPanelSections,
  );

  const crsField = document.createElement('div');
  crsField.className = 'pv-field';
  const crsFieldLbl = document.createElement('label');
  crsFieldLbl.htmlFor = 'pv-crs-select';
  crsFieldLbl.textContent = I18N_SV.step1.crsLabel;
  crsField.append(crsFieldLbl, crsSelect);

  const intro = document.createElement('p');
  intro.className = 'pv-muted pv-mt-sm';
  intro.textContent = I18N_SV.step1.intro;

  const btnRow = document.createElement('div');
  btnRow.className = 'pv-btn-row pv-mt-md';

  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = state.planDoc ? 'pv-btn' : 'pv-btn pv-btn-primary';
  newBtn.setAttribute('data-testid', 'new-plan-btn');
  newBtn.append(makeIcon(FilePlus2), document.createTextNode(I18N_SV.step2.newPlanBtn));
  newBtn.addEventListener('click', () => callbacks.onCreateNewPlan());

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'pv-btn';
  openBtn.setAttribute('data-testid', 'open-gpkg-btn');
  openBtn.append(makeIcon(FolderOpen), document.createTextNode(I18N_SV.step1.openPlanBtn));
  openBtn.addEventListener('click', () => void fileIo.handleOpenPlan());

  const ngpBtn = document.createElement('button');
  ngpBtn.type = 'button';
  ngpBtn.className = 'pv-btn';
  ngpBtn.setAttribute('data-testid', 'open-ngp-btn');
  ngpBtn.append(makeIcon(FileJson), document.createTextNode(I18N_SV.step1.importNgpBtn));
  ngpBtn.addEventListener('click', () => void fileIo.handleOpenNgp());

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pv-btn';
  saveBtn.setAttribute('data-testid', 'save-gpkg-btn');
  saveBtn.disabled = !state.planDoc;
  saveBtn.append(makeIcon(Save), document.createTextNode(I18N_SV.step1.savePlanBtn));
  saveBtn.addEventListener('click', () => void fileIo.handleSavePlan());

  const gkBtn = document.createElement('button');
  gkBtn.type = 'button';
  gkBtn.className = 'pv-btn';
  gkBtn.setAttribute('data-testid', 'open-grundkarta-btn');
  gkBtn.append(makeIcon(Layers), document.createTextNode(I18N_SV.step1.openGrundkartaBtn));
  gkBtn.addEventListener('click', () => void fileIo.handleOpenGrundkarta());

  const addUnderlayBtn = document.createElement('button');
  addUnderlayBtn.type = 'button';
  addUnderlayBtn.className = 'pv-btn';
  addUnderlayBtn.setAttribute('data-testid', 'add-cad-underlay-btn');
  addUnderlayBtn.title = 'Lägg till extra CAD-ritning (t.ex. situationsplan från A/L) utöver grundkartan';
  addUnderlayBtn.append(makeIcon(Layers), document.createTextNode('Lägg till CAD-underlag (A/L)'));
  addUnderlayBtn.addEventListener('click', () => void fileIo.handleAddCadUnderlay());

  const saveGkBtn = document.createElement('button');
  saveGkBtn.type = 'button';
  saveGkBtn.className = 'pv-btn';
  saveGkBtn.setAttribute('data-testid', 'save-grundkarta-btn');
  saveGkBtn.disabled = !state.grundkartaDoc;
  saveGkBtn.append(makeIcon(Save), document.createTextNode('Spara grundkarta (.gpkg)'));
  saveGkBtn.addEventListener('click', () => void fileIo.handleSaveGrundkarta());

  btnRow.append(newBtn, openBtn, ngpBtn, saveBtn, gkBtn, addUnderlayBtn, saveGkBtn);

  // CAD Grundkarta import controls (DWG/DXF/GPKG, SWEREF 99 + RT 90 source CRS, Web Worker progress)
  const dxfBox = document.createElement('div');
  dxfBox.className = 'pv-form-grid pv-dxf-box';

  const dxfCrsField = document.createElement('div');
  dxfCrsField.className = 'pv-field';
  const dxfCrsLbl = document.createElement('label');
  dxfCrsLbl.htmlFor = 'pv-dxf-crs-select';
  dxfCrsLbl.textContent = 'CAD källkoordinatsystem (DWG/DXF)';

  const dxfCrsSelect = document.createElement('select');
  dxfCrsSelect.id = 'pv-dxf-crs-select';
  dxfCrsSelect.className = 'pv-select';
  dxfCrsSelect.setAttribute('data-testid', 'dxf-crs-select');
  for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
    const epsg = `EPSG:${epsgStr}`;
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = `${zon.name} (${epsg})`;
    if (epsg === dxfUi.sourceCrs.toUpperCase()) opt.selected = true;
    dxfCrsSelect.appendChild(opt);
  }
  for (const [epsg, label] of [
    ['EPSG:3019', 'RT 90 7,5 gon V (EPSG:3019)'],
    ['EPSG:3020', 'RT 90 5 gon V (EPSG:3020)'],
    ['EPSG:3021', 'RT 90 2,5 gon V (EPSG:3021)'],
    ['EPSG:3022', 'RT 90 0 gon (EPSG:3022)'],
    ['EPSG:3023', 'RT 90 2,5 gon O (EPSG:3023)'],
    ['EPSG:3024', 'RT 90 5 gon O (EPSG:3024)'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = label;
    dxfCrsSelect.appendChild(opt);
  }
  dxfCrsSelect.addEventListener('change', () => {
    dxfUi.sourceCrs = dxfCrsSelect.value;
  });
  dxfCrsField.append(dxfCrsLbl, dxfCrsSelect);

  const dxfInputField = document.createElement('div');
  dxfInputField.className = 'pv-field';
  const dxfInputLbl = document.createElement('label');
  dxfInputLbl.htmlFor = 'pv-open-dxf-input';
  dxfInputLbl.textContent = 'Importera CAD-grundkarta (.dwg / .dxf / .gpkg)';

  const dxfFileInput = document.createElement('input');
  dxfFileInput.id = 'pv-open-dxf-input';
  dxfFileInput.type = 'file';
  dxfFileInput.accept = '.dwg,.dxf,.gpkg';
  dxfFileInput.className = 'pv-input pv-file-input';
  dxfFileInput.setAttribute('data-testid', 'open-grundkarta-dxf-input');
  dxfFileInput.addEventListener('change', () => {
    const file = dxfFileInput.files?.[0];
    if (!file) return;
    void (async () => {
      try {
        const buf = await file.arrayBuffer();
        await fileIo.processGrundkartaBytes(new Uint8Array(buf), file.name);
      } catch (err: unknown) {
        if (dxfUi.progressEl) dxfUi.progressEl.hidden = true;
        if (dxfUi.progressTextEl) dxfUi.progressTextEl.hidden = true;
        const msg = err instanceof Error ? err.message : String(err);
        callbacks.onFeedback({
          kind: 'err',
          message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
        });
      } finally {
        dxfFileInput.value = '';
      }
    })();
  });
  dxfInputField.append(dxfInputLbl, dxfFileInput);

  const dxfProgressBar = document.createElement('progress');
  dxfProgressBar.className = 'pv-progress';
  dxfProgressBar.max = 100;
  dxfProgressBar.value = 0;
  dxfProgressBar.hidden = true;
  dxfProgressBar.setAttribute('data-testid', 'dxf-progress');
  dxfUi.progressEl = dxfProgressBar;

  const dxfProgressText = document.createElement('span');
  dxfProgressText.className = 'pv-muted';
  dxfProgressText.hidden = true;
  dxfProgressText.setAttribute('data-testid', 'dxf-progress-text');
  dxfUi.progressTextEl = dxfProgressText;

  dxfBox.append(dxfCrsField, dxfInputField, dxfProgressBar, dxfProgressText);

  actionBody.append(crsField, intro, btnRow, dxfBox);
  return actionCard;
}

export function buildMetadataCard(
  state: Step1State,
  callbacks: Step1Callbacks,
  crsSelect: HTMLSelectElement,
): HTMLElement | null {
  if (!state.planDoc) return null;

  const metaTitle = document.createElement('h2');
  metaTitle.className = 'pv-card-title';
  metaTitle.textContent = I18N_SV.step1.metadataHeading;
  const { card: metaCard, body: metaBody } = makeCollapsibleCard(
    metaTitle,
    'step1:meta',
    state.collapsedPanelSections,
  );

  const planProps = state.planDoc.layers['planomrade']?.features[0]?.properties ?? {};
  const liveMeta = state.planMetadata;
  const crs = getDocumentCrsString(state.planDoc) ?? liveMeta?.crs_plan ?? state.crs;
  const metaVal = (key: keyof PlanMetadata): string => {
    const fromLive = liveMeta?.[key];
    if (fromLive !== undefined && fromLive !== null && String(fromLive) !== '') {
      return String(fromLive);
    }
    const fromLayer = planProps[key as string];
    return fromLayer !== undefined && fromLayer !== null ? String(fromLayer) : '';
  };

  if (callbacks.onMetadataChanged) {
    const formGrid = document.createElement('div');
    formGrid.className = 'pv-form-grid';

    const makeMetaInput = (
      labelText: string,
      testId: string,
      initialValue: string,
      placeholder: string,
      onCommit: (val: string) => void,
    ): HTMLElement => {
      const field = document.createElement('div');
      field.className = 'pv-field';
      const lbl = document.createElement('label');
      lbl.textContent = labelText;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-input';
      inp.placeholder = placeholder;
      inp.setAttribute('data-testid', testId);
      inp.value = initialValue;
      inp.addEventListener('input', () => onCommit(inp.value.trim()));
      inp.addEventListener('change', () => onCommit(inp.value.trim()));
      field.append(lbl, inp);
      return field;
    };

    const makeMetaSelect = (
      labelText: string,
      testId: string,
      currentValue: string,
      choices: readonly string[],
      onCommit: (val: string) => void,
    ): HTMLElement => {
      const field = document.createElement('div');
      field.className = 'pv-field';
      const lbl = document.createElement('label');
      lbl.textContent = labelText;
      const sel = document.createElement('select');
      sel.className = 'pv-select';
      sel.setAttribute('data-testid', testId);
      const allChoices =
        currentValue && !choices.includes(currentValue)
          ? [currentValue, ...choices]
          : choices;
      for (const c of allChoices) {
        const opt = document.createElement('option');
        opt.value = c;
        opt.textContent = c;
        if (c === currentValue) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => onCommit(sel.value));
      field.append(lbl, sel);
      return field;
    };

    const kommunField = document.createElement('div');
    kommunField.className = 'pv-field';
    const kommunLbl = document.createElement('label');
    kommunLbl.textContent = I18N_SV.metadataLabels.kommunnamn;
    const kommunSel = document.createElement('select');
    kommunSel.className = 'pv-select';
    kommunSel.setAttribute('data-testid', 'step1-meta-kommun');

    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = 'Välj kommun …';
    kommunSel.appendChild(emptyOpt);

    const byLan = new Map<string, Kommun[]>();
    for (const k of KOMMUNER) {
      const list = byLan.get(k.lan) ?? [];
      list.push(k);
      byLan.set(k.lan, list);
    }
    for (const [lan, list] of byLan) {
      const grp = document.createElement('optgroup');
      grp.label = lan;
      for (const k of [...list].sort((a, b) => a.namn.localeCompare(b.namn, 'sv'))) {
        const opt = document.createElement('option');
        opt.value = k.kod;
        opt.textContent = `${k.namn} (${k.kod})`;
        grp.appendChild(opt);
      }
      kommunSel.appendChild(grp);
    }
    const currentKommunkod = metaVal('kommunkod');
    const matchedKommun = findKommun(currentKommunkod);
    if (matchedKommun) {
      kommunSel.value = matchedKommun.kod;
    }

    const kommunHintWrap = document.createElement('div');
    kommunHintWrap.className = 'pv-mt-sm';
    kommunHintWrap.setAttribute('data-testid', 'step1-kommun-crs-hint');

    const metaCrsField = document.createElement('div');
    metaCrsField.className = 'pv-field';
    const metaCrsLbl = document.createElement('label');
    metaCrsLbl.textContent = I18N_SV.metadataLabels.crs_plan;
    const metaCrsSel = document.createElement('select');
    metaCrsSel.className = 'pv-select';
    metaCrsSel.setAttribute('data-testid', 'step1-meta-crs');
    for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
      const epsg = `EPSG:${epsgStr}`;
      const opt = document.createElement('option');
      opt.value = epsg;
      opt.textContent = `${zon.name} (${epsg})`;
      if (epsg === state.crs.toUpperCase()) opt.selected = true;
      metaCrsSel.appendChild(opt);
    }
    metaCrsSel.addEventListener('change', () => {
      crsSelect.value = metaCrsSel.value;
      callbacks.onCrsChanged(metaCrsSel.value);
    });
    metaCrsField.append(metaCrsLbl, metaCrsSel);

    const refreshKommunHint = (): void => {
      kommunHintWrap.replaceChildren();
      const k = findKommun(kommunSel.value);
      if (!k) {
        kommunHintWrap.hidden = true;
        return;
      }
      const suggestedCrs = defaultCrsForKommun(k.kod);
      const suggestedProfile = defaultProfileForKommun(k.kod);
      const activeCrsUpper = (metaCrsSel.value || state.crs).toUpperCase();
      const activeProfile = state.profileId ?? NEUTRAL_PROFILE_ID;
      const needCrsBtn = suggestedCrs.toUpperCase() !== activeCrsUpper;
      const needProfileBtn =
        Boolean(callbacks.onProfileChanged) && suggestedProfile !== activeProfile;
      if (!needCrsBtn && !needProfileBtn) {
        kommunHintWrap.hidden = true;
        return;
      }
      kommunHintWrap.hidden = false;
      const hintP = document.createElement('p');
      hintP.className = 'pv-muted';
      const crsFriendly = CRS_FRIENDLY_NAMES[suggestedCrs] ?? suggestedCrs;
      hintP.textContent = needCrsBtn
        ? `Förvalt för ${k.namn}: ${crsFriendly} (${suggestedCrs}).`
        : `Förvald kartstil för ${k.namn}: ${getProfile(suggestedProfile).displayName}.`;
      kommunHintWrap.appendChild(hintP);

      const hintBtns = document.createElement('div');
      hintBtns.className = 'pv-btn-row pv-mt-sm';
      if (needCrsBtn) {
        const applyCrsBtn = document.createElement('button');
        applyCrsBtn.type = 'button';
        applyCrsBtn.className = 'pv-btn pv-btn-sm';
        applyCrsBtn.setAttribute('data-testid', 'step1-apply-kommun-crs-btn');
        applyCrsBtn.textContent = `Byt CRS till ${suggestedCrs}`;
        applyCrsBtn.addEventListener('click', () => {
          callbacks.onCrsChanged(suggestedCrs);
        });
        hintBtns.appendChild(applyCrsBtn);
      }
      if (needProfileBtn && callbacks.onProfileChanged) {
        const applyProfBtn = document.createElement('button');
        applyProfBtn.type = 'button';
        applyProfBtn.className = 'pv-btn pv-btn-sm';
        applyProfBtn.setAttribute('data-testid', 'step1-apply-kommun-profile-btn');
        applyProfBtn.textContent = `Byt kartstil (${getProfile(suggestedProfile).displayName})`;
        applyProfBtn.addEventListener('click', () => {
          callbacks.onProfileChanged?.(suggestedProfile);
        });
        hintBtns.appendChild(applyProfBtn);
      }
      kommunHintWrap.appendChild(hintBtns);
    };

    kommunField.append(kommunLbl, kommunSel, kommunHintWrap);

    kommunSel.addEventListener('change', () => {
      const k = findKommun(kommunSel.value);
      callbacks.onMetadataChanged?.({
        kommunkod: k ? k.kod : null,
        kommunnamn: k ? k.namn : null,
      });
      refreshKommunHint();
    });
    refreshKommunHint();

    formGrid.append(
      makeMetaInput(
        I18N_SV.metadataLabels.plannamn,
        'step1-meta-plannamn',
        metaVal('plannamn'),
        'T.ex. Kvarteret Solen',
        (v) => callbacks.onMetadataChanged?.({ plannamn: v || 'Ny detaljplan' }),
      ),
      makeMetaInput(
        I18N_SV.metadataLabels.diarienummer,
        'step1-meta-diarienummer',
        metaVal('diarienummer'),
        'T.ex. Dnr 2026-001',
        (v) => callbacks.onMetadataChanged?.({ diarienummer: v || null }),
      ),
      makeMetaInput(
        I18N_SV.metadataLabels.aktbeteckning,
        'step1-meta-aktbeteckning',
        metaVal('aktbeteckning'),
        'Valfri aktbeteckning',
        (v) => callbacks.onMetadataChanged?.({ aktbeteckning: v || null }),
      ),
      kommunField,
      metaCrsField,
      makeMetaSelect(
        I18N_SV.metadataLabels.skede,
        'step1-meta-skede',
        metaVal('skede') || 'Samråd',
        ['Samråd', 'Granskning', 'Antagande', 'Laga kraft'],
        (v) => callbacks.onMetadataChanged?.({ skede: v }),
      ),
      makeMetaSelect(
        I18N_SV.metadataLabels.status,
        'step1-meta-status',
        metaVal('status') || 'Påbörjad',
        ['Påbörjad', 'Samråd', 'Granskning', 'Antagen', 'Laga kraft'],
        (v) => callbacks.onMetadataChanged?.({ status: v }),
      ),
    );

    metaBody.appendChild(formGrid);

    if (callbacks.onOpenPlanMetadataModal) {
      const modalBtnRow = document.createElement('div');
      modalBtnRow.className = 'pv-btn-row pv-mt-sm';
      const openMetaModalBtn = document.createElement('button');
      openMetaModalBtn.type = 'button';
      openMetaModalBtn.className = 'pv-btn pv-btn-sm';
      openMetaModalBtn.setAttribute('data-testid', 'step1-open-meta-modal-btn');
      openMetaModalBtn.textContent = 'Avancerade planuppgifter & koordinatbyte…';
      openMetaModalBtn.addEventListener('click', () => callbacks.onOpenPlanMetadataModal?.());
      modalBtnRow.appendChild(openMetaModalBtn);
      metaBody.appendChild(modalBtnRow);
    }
  } else {
    const kv = document.createElement('div');
    kv.className = 'pv-kv-grid';
    const pairs: Array<[string, string]> = [
      [I18N_SV.metadataLabels.plannamn, formatMetaValue(metaVal('plannamn'))],
      [I18N_SV.metadataLabels.aktbeteckning, formatMetaValue(metaVal('aktbeteckning'))],
      [I18N_SV.metadataLabels.diarienummer, formatMetaValue(metaVal('diarienummer'))],
      [I18N_SV.metadataLabels.kommunnamn, formatMetaValue(metaVal('kommunnamn'))],
      [I18N_SV.metadataLabels.skede, formatMetaValue(metaVal('skede'))],
      [I18N_SV.metadataLabels.status, formatMetaValue(metaVal('status'))],
      [I18N_SV.metadataLabels.crs_plan, formatMetaValue(metaVal('crs_plan') || crs)],
      [I18N_SV.metadataLabels.crs_hojd, formatMetaValue(metaVal('crs_hojd') || 'RH 2000')],
    ];

    for (const [k, v] of pairs) {
      const kEl = document.createElement('div');
      kEl.className = 'pv-kv-key';
      kEl.textContent = k;
      const vEl = document.createElement('div');
      vEl.className = 'pv-kv-val';
      vEl.textContent = v;
      kv.append(kEl, vEl);
    }

    metaBody.appendChild(kv);
  }

  return metaCard;
}
