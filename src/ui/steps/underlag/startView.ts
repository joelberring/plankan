import { FolderOpen, Layers, Plus, Timer } from 'lucide';
import type { PlanTemplateId } from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import { setElementTooltip } from '../../tooltip';
import { createArchitecturalGroundBackdropSvg } from './backdropSvg';
import type { Step1FileIoHandlers } from './fileIo';
import { makeIcon, type Step1Callbacks } from './types';

export function createStartView(
  callbacks: Step1Callbacks,
  fileIo: Step1FileIoHandlers,
): HTMLElement {
  const start = document.createElement('div');
  start.className = 'pv-start';
  start.setAttribute('data-testid', 'start-view');

  const backdrop = createArchitecturalGroundBackdropSvg('pv-start-backdrop');

  const card = document.createElement('div');
  card.className = 'pv-start-card';

  const logoRow = document.createElement('div');
  logoRow.className = 'pv-start-logo-row';
  const ns = 'http://www.w3.org/2000/svg';
  const logoSvg = document.createElementNS(ns, 'svg');
  logoSvg.setAttribute('viewBox', '0 0 28 28');
  logoSvg.setAttribute('width', '28');
  logoSvg.setAttribute('height', '28');
  logoSvg.setAttribute('aria-hidden', 'true');
  const lr1 = document.createElementNS(ns, 'rect');
  lr1.setAttribute('x', '3.5');
  lr1.setAttribute('y', '4.5');
  lr1.setAttribute('width', '12');
  lr1.setAttribute('height', '18');
  lr1.setAttribute('rx', '2');
  lr1.setAttribute('fill', '#DCE6DF');
  lr1.setAttribute('stroke', '#1F2933');
  lr1.setAttribute('stroke-width', '1.6');
  const lr2 = document.createElementNS(ns, 'rect');
  lr2.setAttribute('x', '12.5');
  lr2.setAttribute('y', '10.5');
  lr2.setAttribute('width', '12');
  lr2.setAttribute('height', '12');
  lr2.setAttribute('rx', '2');
  lr2.setAttribute('fill', '#FFFFFF');
  lr2.setAttribute('stroke', '#1F2933');
  lr2.setAttribute('stroke-width', '1.6');
  const lp1 = document.createElementNS(ns, 'path');
  lp1.setAttribute('d', 'M7 10h5M7 14.5h3.5');
  lp1.setAttribute('stroke', '#2E6B55');
  lp1.setAttribute('stroke-width', '1.6');
  lp1.setAttribute('stroke-linecap', 'round');
  logoSvg.append(lr1, lr2, lp1);

  const h = document.createElement('h1');
  h.className = 'pv-start-titel';
  h.textContent = I18N_SV.appName;
  logoRow.append(logoSvg, h);

  const tag = document.createElement('p');
  tag.className = 'pv-start-ingress';
  tag.textContent = I18N_SV.step1.startTagline;

  const actions = document.createElement('div');
  actions.className = 'pv-start-val';

  const newPlanPrimary = document.createElement('button');
  newPlanPrimary.type = 'button';
  newPlanPrimary.className = 'pv-btn pv-btn-primary pv-start-primary-btn';
  newPlanPrimary.setAttribute('data-testid', 'start-new-plan-btn');
  newPlanPrimary.append(makeIcon(Plus, 16), document.createTextNode('Ny detaljplan'));
  newPlanPrimary.addEventListener('click', () => callbacks.onCreateNewPlan());

  const chipsWrap = document.createElement('div');
  chipsWrap.className = 'pv-start-chips-wrap';
  const chipsLabel = document.createElement('span');
  chipsLabel.className = 'pv-start-chips-label';
  chipsLabel.textContent = 'Snabbstart från planmall:';

  const chipsRow = document.createElement('div');
  chipsRow.className = 'pv-start-chips';
  const QUICK_TEMPLATES: ReadonlyArray<{
    readonly id: PlanTemplateId;
    readonly label: string;
    readonly swatch: string;
  }> = [
    { id: 'bostadskvarter_gata', label: 'Bostadskvarter', swatch: '#F5E6A3' },
    { id: 'blandstad_bc', label: 'Blandstad B+C', swatch: 'linear-gradient(135deg, #F5E6A3 50%, #EAB8A8 50%)' },
    { id: 'skola_park', label: 'Skola/Park', swatch: '#CBE2CC' },
  ];
  for (const tpl of QUICK_TEMPLATES) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'pv-template-chip';
    chip.setAttribute('data-testid', `start-template-chip-${tpl.id}`);
    const sw = document.createElement('span');
    sw.className = 'pv-template-swatch';
    sw.style.background = tpl.swatch;
    sw.setAttribute('aria-hidden', 'true');
    chip.append(sw, document.createTextNode(tpl.label));
    chip.addEventListener('click', () => callbacks.onCreateNewPlan(tpl.id));
    chipsRow.appendChild(chip);
  }
  chipsWrap.append(chipsLabel, chipsRow);
  actions.append(newPlanPrimary, chipsWrap);

  const divider = document.createElement('div');
  divider.className = 'pv-start-divider';
  divider.setAttribute('aria-hidden', 'true');

  const secondary = document.createElement('div');
  secondary.className = 'pv-start-secondary';
  const openPlanStartBtn = document.createElement('button');
  openPlanStartBtn.type = 'button';
  openPlanStartBtn.className = 'pv-btn';
  openPlanStartBtn.setAttribute('data-testid', 'start-open-gpkg-btn');
  openPlanStartBtn.append(makeIcon(FolderOpen, 15), document.createTextNode('Öppna plan (.gpkg / NGP)'));
  openPlanStartBtn.addEventListener('click', () => void fileIo.handleOpenPlan());

  const openGkStartBtn = document.createElement('button');
  openGkStartBtn.type = 'button';
  openGkStartBtn.className = 'pv-btn';
  openGkStartBtn.setAttribute('data-testid', 'start-open-grundkarta-btn');
  openGkStartBtn.append(makeIcon(Layers, 15), document.createTextNode('Öppna grundkarta'));
  openGkStartBtn.addEventListener('click', () => void fileIo.handleOpenGrundkarta());

  secondary.append(openPlanStartBtn, openGkStartBtn);

  const note = document.createElement('p');
  note.className = 'pv-start-not';
  note.textContent = I18N_SV.step1.startNote;

  const footer = document.createElement('div');
  footer.className = 'pv-start-footer';

  const taraBtn = document.createElement('button');
  taraBtn.type = 'button';
  taraBtn.className = 'pv-btn pv-start-tara-btn';
  taraBtn.setAttribute('data-testid', 'start-tara-challenge-btn');
  taraBtn.append(makeIcon(Timer, 14), document.createTextNode('Öva på tid — Taras utmaning'));
  setElementTooltip(taraBtn, {
    title: 'Taras utmaning (ca 2 min)',
    desc: 'Lär dig plankarteflödet på ett övningskvarter och försök slå Taras rekord.',
    side: 'top',
  });
  taraBtn.addEventListener('click', () => {
    callbacks.onStartTaraChallenge?.();
  });

  const aboutBtn = document.createElement('button');
  aboutBtn.type = 'button';
  aboutBtn.className = 'pv-btn pv-btn-sm pv-btn-ghost';
  aboutBtn.setAttribute('data-testid', 'om-planverktyget-btn');
  aboutBtn.textContent = I18N_SV.status.aboutButton;
  aboutBtn.addEventListener('click', () => {
    if (callbacks.onOpenAbout) {
      callbacks.onOpenAbout();
    } else {
      const statusbarOm = document.querySelector<HTMLButtonElement>('.pv-statusbar .pv-status-right > button:last-of-type');
      statusbarOm?.click();
    }
  });

  footer.append(taraBtn, aboutBtn);

  card.append(logoRow, tag, actions, divider, secondary, note, footer);
  start.append(backdrop, card);
  return start;
}
