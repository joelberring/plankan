import { X } from 'lucide';
import {
  CRS_FRIENDLY_NAMES,
  defaultCrsForKommun,
  defaultProfileForKommun,
  findKommun,
  formatSwerefDisplayName,
  getProfile,
  KOMMUNER,
  listProfiles,
  NEUTRAL_PROFILE_ID,
  PLAN_TEMPLATES,
  type Kommun,
  type PlanTemplateId,
} from '../../engine';
import { I18N_SV } from '../i18n-sv';
import { makeIcon } from './helpers';
import type { AppHost } from './types';

function createField(labelText: string, control: HTMLElement, id: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pv-field';
  const lbl = document.createElement('label');
  lbl.htmlFor = id;
  lbl.textContent = labelText;
  control.id = id;
  wrap.append(lbl, control);
  return wrap;
}

function populateKommunSelectOptions(kommunSel: HTMLSelectElement): void {
  const byLan = new Map<string, Kommun[]>();
  for (const k of KOMMUNER) {
    const list = byLan.get(k.lan) ?? [];
    list.push(k);
    byLan.set(k.lan, list);
  }
  for (const [lan, list] of byLan) {
    const group = document.createElement('optgroup');
    group.label = lan;
    for (const k of [...list].sort((a, b) => a.namn.localeCompare(b.namn, 'sv'))) {
      const opt = document.createElement('option');
      opt.value = k.kod;
      opt.textContent = `${k.namn} (${k.kod})`;
      group.appendChild(opt);
    }
    kommunSel.appendChild(group);
  }
}

/**
 * Dialog där användaren väljer kommun (och för en ny plan även koordinatsystem och kartstil).
 * Inget är förvalt: planen får ingen kommun förrän användaren valt en.
 */
export function renderKommunDialog(
  host: AppHost,
  mode: 'new' | 'complete',
  preselectedTemplateId?: PlanTemplateId,
): HTMLElement {
  const isNew = mode === 'new';
  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'pv-kommun-title');
  backdrop.setAttribute('data-testid', 'kommun-dialog');

  const modal = document.createElement('div');
  modal.className = 'pv-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';
  const title = document.createElement('h2');
  title.id = 'pv-kommun-title';
  title.className = 'pv-modal-title';
  title.textContent = isNew ? 'Ny detaljplan' : 'Välj kommun för planen';
  header.appendChild(title);

  const body = document.createElement('div');
  body.className = 'pv-modal-body';
  const intro = document.createElement('p');
  intro.className = 'pv-muted pv-modal-intro';
  intro.textContent = isNew
    ? 'Välj kommun och koordinatsystem. Kartstilen föreslås utifrån kommunen och kan ändras senare under Blad.'
    : 'Planen saknar kommun. Välj vilken kommun planen gäller och kontrollera kartstilen.';
  body.appendChild(intro);

  const kommunSel = document.createElement('select');
  kommunSel.className = 'pv-select';
  kommunSel.setAttribute('data-testid', 'kommun-select');
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Välj kommun …';
  kommunSel.appendChild(placeholder);
  populateKommunSelectOptions(kommunSel);
  body.appendChild(createField('Kommun', kommunSel, 'pv-kommun-select'));

  let crsSel: HTMLSelectElement | null = null;
  let crsHintEl: HTMLDivElement | null = null;
  let crsTouched = false;
  let nameInp: HTMLInputElement | null = null;
  let selectedTemplateId: PlanTemplateId = preselectedTemplateId ?? 'tom';
  let selectedStartMode: 'underlag' | 'rita' = selectedTemplateId === 'tom' ? 'underlag' : 'rita';
  if (isNew) {
    nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'pv-input';
    nameInp.value = 'Ny detaljplan';
    nameInp.setAttribute('data-testid', 'new-plan-name');
    body.appendChild(createField('Plannamn', nameInp, 'pv-new-plan-name'));

    crsSel = document.createElement('select');
    crsSel.className = 'pv-select';
    crsSel.setAttribute('data-testid', 'new-plan-crs-select');
    const crsPh = document.createElement('option');
    crsPh.value = '';
    crsPh.textContent = 'Välj koordinatsystem …';
    crsSel.appendChild(crsPh);
    for (const [code, name] of Object.entries(CRS_FRIENDLY_NAMES)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = `${formatSwerefDisplayName(name)} (${code})`;
      crsSel.appendChild(opt);
    }
    const crsField = createField('Koordinatsystem', crsSel, 'pv-new-plan-crs');
    crsHintEl = document.createElement('div');
    crsHintEl.className = 'pv-hint pv-kommun-crs-hint';
    crsHintEl.setAttribute('data-testid', 'new-plan-crs-hint');
    crsField.appendChild(crsHintEl);
    body.appendChild(crsField);

    const tplWrap = document.createElement('div');
    tplWrap.className = 'pv-field';
    const tplLbl = document.createElement('label');
    tplLbl.textContent = I18N_SV.step1.templateLabel;

    const tplGrid = document.createElement('div');
    tplGrid.className = 'pv-template-grid';
    tplGrid.setAttribute('role', 'radiogroup');
    tplGrid.setAttribute('aria-label', I18N_SV.step1.templatesHeading);
    tplGrid.setAttribute('data-testid', 'new-plan-template-grid');

    let startModeTouched = false;
    const startModeButtons: Array<{ id: 'underlag' | 'rita'; btn: HTMLButtonElement }> = [];
    const syncStartModeSelection = (): void => {
      for (const entry of startModeButtons) {
        const active = entry.id === selectedStartMode;
        entry.btn.className = active ? 'pv-template-card is-selected' : 'pv-template-card';
        entry.btn.setAttribute('aria-checked', String(active));
      }
    };

    const tplButtons: Array<{ id: PlanTemplateId; btn: HTMLButtonElement }> = [];
    const syncTemplateSelection = (): void => {
      for (const entry of tplButtons) {
        const active = entry.id === selectedTemplateId;
        entry.btn.className = active ? 'pv-template-card is-selected' : 'pv-template-card';
        entry.btn.setAttribute('aria-checked', String(active));
      }
    };

    for (const tpl of PLAN_TEMPLATES) {
      const cardBtn = document.createElement('button');
      cardBtn.type = 'button';
      cardBtn.className =
        tpl.id === selectedTemplateId ? 'pv-template-card is-selected' : 'pv-template-card';
      cardBtn.setAttribute('role', 'radio');
      cardBtn.setAttribute('aria-checked', String(tpl.id === selectedTemplateId));
      cardBtn.setAttribute('data-testid', `new-plan-template-${tpl.id}`);

      const cardTitle = document.createElement('span');
      cardTitle.className = 'pv-template-card-title';
      cardTitle.textContent = tpl.label;

      const cardDesc = document.createElement('span');
      cardDesc.className = 'pv-template-card-desc';
      cardDesc.textContent = tpl.description;

      cardBtn.append(cardTitle, cardDesc);
      cardBtn.addEventListener('click', () => {
        selectedTemplateId = tpl.id;
        syncTemplateSelection();
        if (!startModeTouched) {
          selectedStartMode = tpl.id === 'tom' ? 'underlag' : 'rita';
          syncStartModeSelection();
        }
      });

      tplButtons.push({ id: tpl.id, btn: cardBtn });
      tplGrid.appendChild(cardBtn);
    }

    tplWrap.append(tplLbl, tplGrid);
    body.appendChild(tplWrap);

    const startWrap = document.createElement('div');
    startWrap.className = 'pv-field';
    const startLbl = document.createElement('label');
    startLbl.textContent = 'Hur vill du börja?';

    const startGrid = document.createElement('div');
    startGrid.className = 'pv-template-grid';
    startGrid.setAttribute('role', 'radiogroup');
    startGrid.setAttribute('aria-label', 'Hur vill du börja?');
    startGrid.setAttribute('data-testid', 'new-plan-start-mode-grid');

    const startChoices: ReadonlyArray<{
      id: 'underlag' | 'rita';
      title: string;
      desc: string;
    }> = [
      {
        id: 'underlag',
        title: 'Lägg in underlagsfiler först',
        desc: 'Öppna Underlag för att ladda grundkarta (DWG/DXF/GPKG) och arkitektfiler.',
      },
      {
        id: 'rita',
        title: 'Börja rita / skissa direkt',
        desc: 'Öppna Rita plan direkt — du kan lägga till underlag och bestämmelser när som helst.',
      },
    ];

    for (const sc of startChoices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        sc.id === selectedStartMode ? 'pv-template-card is-selected' : 'pv-template-card';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(sc.id === selectedStartMode));
      btn.setAttribute('data-testid', `new-plan-start-${sc.id}`);

      const titleEl = document.createElement('span');
      titleEl.className = 'pv-template-card-title';
      titleEl.textContent = sc.title;

      const descEl = document.createElement('span');
      descEl.className = 'pv-template-card-desc';
      descEl.textContent = sc.desc;

      btn.append(titleEl, descEl);
      btn.addEventListener('click', () => {
        startModeTouched = true;
        selectedStartMode = sc.id;
        syncStartModeSelection();
      });

      startModeButtons.push({ id: sc.id, btn });
      startGrid.appendChild(btn);
    }

    startWrap.append(startLbl, startGrid);
    body.appendChild(startWrap);
  }

  const profileSel = document.createElement('select');
  profileSel.className = 'pv-select';
  profileSel.setAttribute('data-testid', 'kommun-profile-select');
  for (const id of listProfiles()) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = getProfile(id).displayName;
    profileSel.appendChild(opt);
  }
  profileSel.value = NEUTRAL_PROFILE_ID;
  let profileTouched = false;
  profileSel.addEventListener('change', () => {
    profileTouched = true;
  });
  body.appendChild(createField('Kartstil', profileSel, 'pv-kommun-profile'));

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';
  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'pv-btn pv-btn-primary';
  okBtn.setAttribute('data-testid', 'kommun-confirm-btn');
  okBtn.textContent = isNew ? 'Skapa plan' : 'Spara kommun';

  const refresh = (): void => {
    okBtn.disabled = !kommunSel.value || (crsSel !== null && !crsSel.value);
    if (crsHintEl && crsSel) {
      const kommun = findKommun(kommunSel.value);
      if (!kommun) {
        crsHintEl.textContent =
          'Välj kommun ovan så föreslås kommunens SWEREF 99-zon automatiskt.';
      } else {
        const suggested = defaultCrsForKommun(kommun.kod);
        const suggestedName = formatSwerefDisplayName(CRS_FRIENDLY_NAMES[suggested] ?? suggested);
        if (!crsTouched || crsSel.value === suggested) {
          crsHintEl.textContent = `Förvalt för ${kommun.namn}: ${suggestedName} (${suggested}) — ändra fritt vid behov`;
        } else {
          const chosenName = formatSwerefDisplayName(CRS_FRIENDLY_NAMES[crsSel.value] ?? crsSel.value);
          crsHintEl.textContent = `Manuellt valt: ${chosenName} (${crsSel.value}) · Förvalt för ${kommun.namn}: ${suggestedName} (${suggested})`;
        }
      }
    }
  };
  kommunSel.addEventListener('change', () => {
    if (!profileTouched) profileSel.value = defaultProfileForKommun(kommunSel.value);
    if (!crsTouched && crsSel) {
      crsSel.value = kommunSel.value ? defaultCrsForKommun(kommunSel.value) : '';
    }
    refresh();
  });
  crsSel?.addEventListener('change', () => {
    crsTouched = Boolean(crsSel?.value);
    refresh();
  });
  refresh();

  okBtn.addEventListener('click', () => {
    const kommun = findKommun(kommunSel.value);
    if (!kommun) return;
    host.state.kommunDialog = null;
    if (isNew && crsSel) {
      if (!crsSel.value) return;
      host.createNewPlanFromTemplate({
        templateId: selectedTemplateId,
        kommun,
        crs: crsSel.value,
        profileId: profileSel.value,
        plannamn: nameInp?.value ?? '',
        startMode: selectedStartMode,
      });
      return;
    }
    host.applyMetadataPatch({ kommunkod: kommun.kod, kommunnamn: kommun.namn });
    host.state.sheetConfig = { ...host.state.sheetConfig, profileId: profileSel.value };
    host.syncControllerToPlanDoc();
    host.markUnsavedFileChanges();
    host.scheduleDraftSave();
    host.render();
  });

  if (isNew) {
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pv-btn';
    cancelBtn.setAttribute('data-testid', 'kommun-cancel-btn');
    cancelBtn.textContent = 'Avbryt';
    cancelBtn.addEventListener('click', () => {
      host.state.kommunDialog = null;
      host.render();
    });
    footer.append(cancelBtn, okBtn);
  } else {
    footer.appendChild(okBtn);
  }

  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  queueMicrotask(() => kommunSel.focus());
  return backdrop;
}

export function renderPlanMetadataModal(host: AppHost): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'pv-plan-meta-title');
  backdrop.setAttribute('data-testid', 'plan-meta-modal');

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      host.state.isPlanMetaModalOpen = false;
      host.render();
    }
  });

  const modal = document.createElement('div');
  modal.className = 'pv-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';
  const title = document.createElement('h2');
  title.id = 'pv-plan-meta-title';
  title.className = 'pv-modal-title';
  title.textContent = I18N_SV.step1.metadataModalTitle;
  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'pv-btn pv-btn-sm';
  closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
  closeIconBtn.appendChild(makeIcon(X));
  closeIconBtn.addEventListener('click', () => {
    host.state.isPlanMetaModalOpen = false;
    host.render();
  });
  header.append(title, closeIconBtn);

  const body = document.createElement('div');
  body.className = 'pv-modal-body';
  const intro = document.createElement('p');
  intro.className = 'pv-muted pv-modal-intro';
  intro.textContent =
    'Ändra plannamn, diarienummer, kommun och koordinatsystem utan att börja om. Ritad geometri och teckenförklaring bevaras.';
  body.appendChild(intro);

  const meta = host.state.planMetadata;

  const nameInp = document.createElement('input');
  nameInp.type = 'text';
  nameInp.className = 'pv-input';
  nameInp.value = meta.plannamn ?? '';
  nameInp.placeholder = 'T.ex. Kvarteret Solen';
  nameInp.setAttribute('data-testid', 'plan-meta-modal-plannamn');

  const dnrInp = document.createElement('input');
  dnrInp.type = 'text';
  dnrInp.className = 'pv-input';
  dnrInp.value = meta.diarienummer ?? '';
  dnrInp.placeholder = 'T.ex. Dnr 2026-001';
  dnrInp.setAttribute('data-testid', 'plan-meta-modal-diarienummer');

  const aktInp = document.createElement('input');
  aktInp.type = 'text';
  aktInp.className = 'pv-input';
  aktInp.value = meta.aktbeteckning ?? '';
  aktInp.placeholder = 'Valfri aktbeteckning';
  aktInp.setAttribute('data-testid', 'plan-meta-modal-aktbeteckning');

  const kommunSel = document.createElement('select');
  kommunSel.className = 'pv-select';
  kommunSel.setAttribute('data-testid', 'plan-meta-modal-kommun');
  const emptyOpt = document.createElement('option');
  emptyOpt.value = '';
  emptyOpt.textContent = 'Välj kommun …';
  kommunSel.appendChild(emptyOpt);
  populateKommunSelectOptions(kommunSel);
  const existingKommun = findKommun(meta.kommunkod);
  if (existingKommun) {
    kommunSel.value = existingKommun.kod;
  }

  const crsSel = document.createElement('select');
  crsSel.className = 'pv-select';
  crsSel.setAttribute('data-testid', 'plan-meta-modal-crs');
  for (const [code, name] of Object.entries(CRS_FRIENDLY_NAMES)) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = `${formatSwerefDisplayName(name)} (${code})`;
    if (code === host.state.crs.toUpperCase()) opt.selected = true;
    crsSel.appendChild(opt);
  }

  const profileSel = document.createElement('select');
  profileSel.className = 'pv-select';
  profileSel.setAttribute('data-testid', 'plan-meta-modal-profile');
  for (const id of listProfiles()) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = getProfile(id).displayName;
    if (id === host.state.sheetConfig.profileId) opt.selected = true;
    profileSel.appendChild(opt);
  }

  const kommunSuggestionWrap = document.createElement('div');
  kommunSuggestionWrap.className = 'pv-mt-sm';
  kommunSuggestionWrap.setAttribute('data-testid', 'plan-meta-modal-kommun-hint');

  const reprojectRow = document.createElement('label');
  reprojectRow.className = 'pv-osnap-item';
  const reprojectCb = document.createElement('input');
  reprojectCb.type = 'checkbox';
  reprojectCb.setAttribute('data-testid', 'plan-meta-modal-reproject');
  const reprojectText = document.createElement('span');
  reprojectRow.append(reprojectCb, reprojectText);

  const hasGeom = host.hasControllerContent();
  const refreshModalHints = (): void => {
    kommunSuggestionWrap.replaceChildren();
    const k = findKommun(kommunSel.value);
    if (k) {
      const sugCrs = defaultCrsForKommun(k.kod);
      const sugProfile = defaultProfileForKommun(k.kod);
      const needCrs = sugCrs.toUpperCase() !== crsSel.value.toUpperCase();
      const needProf = sugProfile !== profileSel.value;
      if (needCrs || needProf) {
        kommunSuggestionWrap.hidden = false;
        const p = document.createElement('p');
        p.className = 'pv-muted';
        p.textContent = `Förvalt för ${k.namn}: ${formatSwerefDisplayName(CRS_FRIENDLY_NAMES[sugCrs] ?? sugCrs)} (${sugCrs}) · ${getProfile(sugProfile).displayName}.`;
        const btnRow = document.createElement('div');
        btnRow.className = 'pv-btn-row pv-mt-sm';
        if (needCrs) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pv-btn pv-btn-sm';
          b.setAttribute('data-testid', 'plan-meta-modal-apply-kommun-crs');
          b.textContent = `Byt CRS till ${sugCrs}`;
          b.addEventListener('click', () => {
            crsSel.value = sugCrs;
            refreshModalHints();
          });
          btnRow.appendChild(b);
        }
        if (needProf) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pv-btn pv-btn-sm';
          b.setAttribute('data-testid', 'plan-meta-modal-apply-kommun-profile');
          b.textContent = `Byt kartstil (${getProfile(sugProfile).displayName})`;
          b.addEventListener('click', () => {
            profileSel.value = sugProfile;
            refreshModalHints();
          });
          btnRow.appendChild(b);
        }
        kommunSuggestionWrap.append(p, btnRow);
      } else {
        kommunSuggestionWrap.hidden = true;
      }
    } else {
      kommunSuggestionWrap.hidden = true;
    }

    const crsChanged = crsSel.value.toUpperCase() !== host.state.crs.toUpperCase();
    reprojectRow.hidden = !(hasGeom && crsChanged);
    if (!reprojectRow.hidden) {
      reprojectText.textContent = `Transformera ritade plankoordinater (${host.state.crs} → ${crsSel.value})`;
    } else {
      reprojectCb.checked = false;
    }
  };

  kommunSel.addEventListener('change', refreshModalHints);
  crsSel.addEventListener('change', refreshModalHints);
  profileSel.addEventListener('change', refreshModalHints);
  refreshModalHints();

  const skedeSel = document.createElement('select');
  skedeSel.className = 'pv-select';
  skedeSel.setAttribute('data-testid', 'plan-meta-modal-skede');
  const currentSkede = meta.skede || 'Samråd';
  const skedeChoices = ['Samråd', 'Granskning', 'Antagande', 'Laga kraft'];
  for (const s of skedeChoices.includes(currentSkede) ? skedeChoices : [currentSkede, ...skedeChoices]) {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = s;
    if (s === currentSkede) opt.selected = true;
    skedeSel.appendChild(opt);
  }

  const statusSel = document.createElement('select');
  statusSel.className = 'pv-select';
  statusSel.setAttribute('data-testid', 'plan-meta-modal-status');
  const currentStatus = meta.status || 'Påbörjad';
  const statusChoices = ['Påbörjad', 'Samråd', 'Granskning', 'Antagen', 'Laga kraft'];
  for (const s of statusChoices.includes(currentStatus) ? statusChoices : [currentStatus, ...statusChoices]) {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = s;
    if (s === currentStatus) opt.selected = true;
    statusSel.appendChild(opt);
  }

  const genInp = document.createElement('input');
  genInp.type = 'number';
  genInp.min = '5';
  genInp.max = '15';
  genInp.className = 'pv-input';
  genInp.value = String(meta.genomforandetid_ar ?? 10);
  genInp.setAttribute('data-testid', 'plan-meta-modal-genomforandetid');

  const huvSel = document.createElement('select');
  huvSel.className = 'pv-select';
  huvSel.setAttribute('data-testid', 'plan-meta-modal-huvudmannaskap');
  for (const val of ['Kommunalt', 'Enskilt'] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    if ((meta.huvudmannaskap ?? 'Kommunalt').toLowerCase() === val.toLowerCase()) {
      opt.selected = true;
    }
    huvSel.appendChild(opt);
  }

  const kommunWrap = createField('Kommun', kommunSel, 'pv-plan-meta-kommun');
  kommunWrap.appendChild(kommunSuggestionWrap);

  const crsWrap = createField('Koordinatsystem', crsSel, 'pv-plan-meta-crs');
  crsWrap.appendChild(reprojectRow);

  body.append(
    createField('Plannamn', nameInp, 'pv-plan-meta-name'),
    createField('Diarienummer', dnrInp, 'pv-plan-meta-dnr'),
    createField('Aktbeteckning', aktInp, 'pv-plan-meta-akt'),
    kommunWrap,
    crsWrap,
    createField('Kartstil', profileSel, 'pv-plan-meta-profile'),
    createField('Skede', skedeSel, 'pv-plan-meta-skede'),
    createField('Status', statusSel, 'pv-plan-meta-status'),
    createField('Genomförandetid (5–15 år)', genInp, 'pv-plan-meta-genomforandetid'),
    createField('Huvudmannaskap', huvSel, 'pv-plan-meta-huvudmannaskap'),
  );

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'pv-btn';
  cancelBtn.setAttribute('data-testid', 'plan-meta-modal-cancel');
  cancelBtn.textContent = 'Avbryt';
  cancelBtn.addEventListener('click', () => {
    host.state.isPlanMetaModalOpen = false;
    host.render();
  });

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pv-btn pv-btn-primary';
  saveBtn.setAttribute('data-testid', 'plan-meta-modal-save');
  saveBtn.textContent = 'Spara ändringar';
  saveBtn.addEventListener('click', () => {
    const kommun = findKommun(kommunSel.value);
    const genParsed = Math.trunc(Number(genInp.value));
    const genAr = Number.isFinite(genParsed) && genParsed >= 1 ? genParsed : meta.genomforandetid_ar;
    host.applyMetadataPatch({
      plannamn: nameInp.value.trim() || 'Ny detaljplan',
      diarienummer: dnrInp.value.trim() || null,
      aktbeteckning: aktInp.value.trim() || null,
      kommunkod: kommun ? kommun.kod : null,
      kommunnamn: kommun ? kommun.namn : null,
      skede: skedeSel.value,
      status: statusSel.value,
      genomforandetid_ar: genAr,
      huvudmannaskap: huvSel.value,
    });
    host.state.sheetConfig = { ...host.state.sheetConfig, profileId: profileSel.value };
    const nextCrs = crsSel.value || host.state.crs;
    host.applyCrsChange(nextCrs, { reprojectCoordinates: reprojectCb.checked });
    host.markUnsavedFileChanges();
    host.state.isPlanMetaModalOpen = false;
    host.state.feedback = {
      kind: 'ok',
      message: `Planuppgifter uppdaterade (${host.state.planMetadata.plannamn}, ${host.state.crs}).`,
      step: host.state.activeStep,
    };
    host.render();
  });

  footer.append(cancelBtn, saveBtn);
  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  queueMicrotask(() => nameInp.focus());
  return backdrop;
}
