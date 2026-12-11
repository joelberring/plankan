import { X } from 'lucide';
import { formatera } from '../../engine';
import type { PlanDraftRecord } from '../../io/draftStore';
import { I18N_SV } from '../i18n-sv';
import { formatTimeHHMM, makeIcon } from './helpers';
import type {
  AppHost,
  RelocatePlanDialogState,
  UnsavedConfirmState,
} from './types';

export function renderAboutModal(host: AppHost): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'om-planverktyget-title');
  backdrop.setAttribute('data-testid', 'om-planverktyget-modal');

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      host.state.isOmModalOpen = false;
      host.render();
    }
  });

  const modal = document.createElement('div');
  modal.className = 'pv-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';

  const title = document.createElement('h2');
  title.id = 'om-planverktyget-title';
  title.className = 'pv-modal-title';
  title.textContent = I18N_SV.aboutModal.title;

  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'pv-btn pv-btn-sm';
  closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
  closeIconBtn.appendChild(makeIcon(X));
  closeIconBtn.addEventListener('click', () => {
    host.state.isOmModalOpen = false;
    host.render();
  });

  header.append(title, closeIconBtn);

  const body = document.createElement('div');
  body.className = 'pv-modal-body pv-about-body';

  const desc = document.createElement('p');
  desc.className = 'pv-about-desc';
  desc.textContent = I18N_SV.aboutModal.description;

  const kv = document.createElement('div');
  kv.className = 'pv-kv-grid pv-about-kv';

  const addAboutRow = (label: string, valueEl: HTMLElement | string): void => {
    const kEl = document.createElement('div');
    kEl.className = 'pv-kv-key';
    kEl.textContent = label.replace(/:$/, '');
    const vEl = document.createElement('div');
    vEl.className = 'pv-kv-val';
    if (typeof valueEl === 'string') {
      vEl.textContent = valueEl;
    } else {
      vEl.appendChild(valueEl);
    }
    kv.append(kEl, vEl);
  };

  addAboutRow(I18N_SV.aboutModal.licenseLabel, I18N_SV.aboutModal.licenseValue);

  const srcWrap = document.createElement('span');
  const srcSpan = document.createElement('span');
  srcSpan.className = 'pv-link-text';
  srcSpan.textContent = I18N_SV.aboutModal.sourceUrl;
  srcWrap.append(
    srcSpan,
    document.createTextNode(
      ` (${I18N_SV.aboutModal.flodenLabel} ${I18N_SV.aboutModal.flodenUrl} ${I18N_SV.aboutModal.otidLabel} ${I18N_SV.aboutModal.otidUrl})`,
    ),
  );
  addAboutRow(I18N_SV.aboutModal.sourceLabel, srcWrap);

  const notes = document.createElement('div');
  notes.className = 'pv-about-notes';
  const catP = document.createElement('p');
  catP.className = 'pv-attrib';
  catP.textContent = I18N_SV.aboutModal.catalogAttribution;
  const fontP = document.createElement('p');
  fontP.className = 'pv-attrib';
  fontP.textContent = I18N_SV.aboutModal.fontNotice;
  notes.append(catP, fontP);

  body.append(desc, kv, notes);

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pv-btn pv-btn-primary';
  closeBtn.setAttribute('data-testid', 'om-planverktyget-close');
  closeBtn.textContent = I18N_SV.aboutModal.close;
  closeBtn.addEventListener('click', () => {
    host.state.isOmModalOpen = false;
    host.render();
  });
  footer.appendChild(closeBtn);

  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  return backdrop;
}

export function renderRelocatePlanModal(
  host: AppHost,
  dialog: RelocatePlanDialogState,
): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'pv-relocate-plan-title');
  backdrop.setAttribute('data-testid', 'relocate-plan-dialog');

  const closeKeep = (): void => {
    host.relocatePlanDialog = null;
    host.render();
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      closeKeep();
    }
  });

  const modal = document.createElement('div');
  modal.className = 'pv-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';

  const title = document.createElement('h2');
  title.id = 'pv-relocate-plan-title';
  title.className = 'pv-modal-title';
  title.textContent = 'Grundkartan ligger långt från planen';

  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'pv-btn pv-btn-sm';
  closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
  closeIconBtn.appendChild(makeIcon(X));
  closeIconBtn.addEventListener('click', closeKeep);
  header.append(title, closeIconBtn);

  const body = document.createElement('div');
  body.className = 'pv-modal-body';

  const distKmText = `${formatera(dialog.distM / 1000, 1)} km`;
  const msg = document.createElement('p');
  msg.className = 'pv-modal-intro';
  msg.textContent = `Den inlästa grundkartan ligger ${distKmText} från planens nuvarande geometri. Vill du flytta planen till grundkartans läge?`;

  const hint = document.createElement('p');
  hint.className = 'pv-muted';
  hint.textContent =
    'Om du flyttar planen behålls alla ritade ytor, linjer, punkter och bestämmelser med oförändrad form, men placeras centrerat över grundkartan.';

  body.append(msg, hint);

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';

  const keepBtn = document.createElement('button');
  keepBtn.type = 'button';
  keepBtn.className = 'pv-btn';
  keepBtn.setAttribute('data-testid', 'relocate-plan-keep-btn');
  keepBtn.textContent = 'Behåll nuvarande läge';
  keepBtn.addEventListener('click', closeKeep);

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'pv-btn pv-btn-primary';
  confirmBtn.setAttribute('data-testid', 'relocate-plan-confirm-btn');
  confirmBtn.textContent = 'Flytta planen till grundkartan';
  confirmBtn.addEventListener('click', () => {
    host.relocatePlanDialog = null;
    const dx = dialog.gkCenter[0] - dialog.planCenter[0];
    const dy = dialog.gkCenter[1] - dialog.planCenter[1];
    host.relocatePlanToGrundkarta(dx, dy, dialog.gkCenter);
  });

  footer.append(keepBtn, confirmBtn);
  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  queueMicrotask(() => confirmBtn.focus());
  return backdrop;
}

export function renderUnsavedConfirmModal(
  host: AppHost,
  pending: UnsavedConfirmState,
): HTMLElement {
  const settle = (choice: 'save' | 'discard' | 'cancel'): void => {
    if (host.unsavedConfirmState === pending) {
      host.unsavedConfirmState = null;
      host.render();
    }
    pending.resolve(choice);
  };

  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'pv-unsaved-confirm-title');
  backdrop.setAttribute('data-testid', 'unsaved-confirm-dialog');

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      settle('cancel');
    }
  });

  const modal = document.createElement('div');
  modal.className = 'pv-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';

  const title = document.createElement('h2');
  title.id = 'pv-unsaved-confirm-title';
  title.className = 'pv-modal-title';
  title.textContent = 'Osparade ändringar i fil';

  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'pv-btn pv-btn-sm';
  closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
  closeIconBtn.appendChild(makeIcon(X));
  closeIconBtn.addEventListener('click', () => settle('cancel'));
  header.append(title, closeIconBtn);

  const body = document.createElement('div');
  body.className = 'pv-modal-body';

  const msg = document.createElement('p');
  msg.className = 'pv-modal-intro';
  msg.textContent = `Planen har ändringar som inte har sparats till en .gpkg-fil ännu. Vill du spara innan du fortsätter med att ${pending.actionLabel}?`;

  const hint = document.createElement('p');
  hint.className = 'pv-muted';
  hint.textContent =
    'Webbläsarutkast sparas tillfälligt i din webbläsare, men sparas inte permanent på datorn förrän du sparar en .gpkg-fil.';

  body.append(msg, hint);

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'pv-btn';
  cancelBtn.setAttribute('data-testid', 'unsaved-cancel-btn');
  cancelBtn.textContent = 'Avbryt';
  cancelBtn.addEventListener('click', () => settle('cancel'));

  const discardBtn = document.createElement('button');
  discardBtn.type = 'button';
  discardBtn.className = 'pv-btn';
  discardBtn.setAttribute('data-testid', 'unsaved-discard-btn');
  discardBtn.textContent = 'Fortsätt utan att spara';
  discardBtn.addEventListener('click', () => settle('discard'));

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pv-btn pv-btn-primary';
  saveBtn.setAttribute('data-testid', 'unsaved-save-btn');
  saveBtn.textContent = 'Spara först';
  saveBtn.addEventListener('click', () => settle('save'));

  footer.append(cancelBtn, discardBtn, saveBtn);
  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  queueMicrotask(() => saveBtn.focus());
  return backdrop;
}

export function renderDraftRecoveryBanner(
  host: AppHost,
  draft: PlanDraftRecord,
): HTMLElement {
  const banner = document.createElement('div');
  banner.className = 'pv-draft-banner';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', I18N_SV.draftRecovery.titlePrefix);
  banner.setAttribute('data-testid', 'draft-recovery-banner');

  const dt = new Date(draft.savedAt);
  const timeLabel = Number.isFinite(dt.getTime()) ? formatTimeHHMM(dt) : '';
  const nameLabel = draft.fileName || 'ny_detaljplan.gpkg';
  const text = document.createElement('span');
  text.textContent = `${I18N_SV.draftRecovery.titlePrefix}: ${nameLabel}${timeLabel ? ` (sparat ${timeLabel})` : ''}. Vill du återställa arbetet?`;

  const actions = document.createElement('div');
  actions.className = 'pv-draft-banner-actions';

  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  restoreBtn.setAttribute('data-testid', 'restore-draft-btn');
  restoreBtn.textContent = I18N_SV.draftRecovery.restoreBtn;
  restoreBtn.addEventListener('click', () => {
    void host.restorePendingDraft();
  });

  const discardBtn = document.createElement('button');
  discardBtn.type = 'button';
  discardBtn.className = 'pv-btn pv-btn-sm';
  discardBtn.setAttribute('data-testid', 'discard-draft-btn');
  discardBtn.textContent = I18N_SV.draftRecovery.discardBtn;
  discardBtn.addEventListener('click', () => {
    void host.discardPendingDraft();
  });

  actions.append(restoreBtn, discardBtn);
  banner.append(text, actions);
  return banner;
}
