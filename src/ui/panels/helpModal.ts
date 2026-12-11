import { createElement, HelpCircle, Timer, X } from 'lucide';
import { I18N_SV } from '../i18n-sv';

export type HelpStepId = 1 | 2 | 3 | 4 | 5 | 6;

interface StepHelpEntry {
  readonly title: string;
  readonly summary: string;
  readonly bullets: readonly string[];
}

const STEP_HELP: Record<HelpStepId, StepHelpEntry> = {
  1: {
    title: 'Steg 1 — Underlag och projekt',
    summary:
      'Öppna ett befintligt planprojekt (.gpkg), skapa en ny plan, eller läs in grundkarta och extra CAD-underlag (t.ex. från A/L) i .dwg / .dxf / .gpkg.',
    bullets: [
      'Planprojekt och grundkarta hålls alltid strikt åtskilda — grundkartans lager sparas aldrig i planens .gpkg.',
      'Med «Lägg till CAD-underlag (A/L)» kan du lägga in arkitekt- eller parkritningar utöver grundkartan och hämta enskilda linjer/ytor i Steg 3 utan att de hamnar i NGP eller på plankartan.',
      'Vid DWG- eller DXF-import väljs koordinatsystem (t.ex. SWEREF 99 18 00 eller RT 90) och tolkning sker 100 % offline i bakgrunden.',
    ],
  },
  2: {
    title: 'Steg 2 — Teckenförklaring',
    summary:
      'Välj planens användnings-, egenskaps- och administrativa bestämmelser ur Boverkets katalog sorterad på kategorier och bygg planens teckenförklaring.',
    bullets: [
      'Bläddra eller sök bland 671 aktiva bestämmelser under Användning, Egenskapsbestämmelser (t.ex. Utformning, Skydd mot störningar, Höjd) och Administrativa.',
      'Bestämmelser med värden (t.ex. nockhöjd h₁) fylls i direkt innan de läggs till i planens teckenförklaring till höger.',
      'Klicka sedan på «Rita på kartan →» för att rita områden direkt utifrån symbolerna i teckenförklaringen.',
    ],
  },
  3: {
    title: 'Steg 3 — Rita plan',
    summary:
      'Rita eller hämta gränser från CAD, välj sedan en bestämmelse i teckenförklaringen till höger och klicka på de ytor där den ska gälla.',
    bullets: [
      'Välj först bestämmelse (t.ex. B, GATA, Prickmark, Korsmark eller h₁) och klicka på ytorna — flera egenskapsbestämmelser kan läggas på samma yta; klicka igen för att ta bort eller stansa ur.',
      'Växla enkelt i toppbandet mellan «Klicka på ytor», «Rita ny yta» och «Rektangel» — eller använd «Hämta från CAD» för att föra över linjer/ytor direkt från synliga CAD-lager.',
      'Använd Pipett (I) för att hämta bestämmelser direkt från ett ritat objekt, Objektfokus-ikonen i teckenförklaringen för att markera och zooma till alla objekt med vald bestämmelse, och Höjdskikt för 3D-fastigheter i RH 2000.',
      'Dra beteckningar (B, GATA, h₁) direkt på kartan eller med verktyget «Flytta text»; använd OSNAP (F3), OTRACK (F11 / T), Orto (F8) och Polär spårning (F10) för CAD-precision.',
    ],
  },
  4: {
    title: 'Steg 4 — Granska',
    summary:
      'Kontrollera planens PBL- och NGP v4.1-krav innan export: täckning utan luckor/överlapp, 1-till-1-tabell, genomförandetid och metadata.',
    bullets: [
      'Klicka på ett fel i listan för att zooma direkt till objektet eller hoppa in i «Rita plan» för att rätta.',
      'Alla fel (röd ikon) bör vara 0 innan slutlig leverans i NGP v4.1.',
    ],
  },
  5: {
    title: 'Steg 5 — Blad (Plankarta, Illustrationsplan, Volymstudie & Solstudie)',
    summary:
      'Förhandsgranska, stilsätt och exportera ritningsblad i skala 1:200–1:5000 samt kompletterande underlag.',
    bullets: [
      'Plankarta: välj pappersformat (A0–A4, B1–B3), riktning, kommunal stilprofil, automatisk skala och fyll i namnrutan.',
      'Illustrationsplan: välj bland 5 icke-bindande arkitektstilar och exportera separat blad märkt «EJ JURIDISKT BINDANDE».',
      'Volymstudie: inspektera 3D maximal byggrätt, byt kameravy/volymstil och exportera 3-vy PDF eller .obj/.mtl.',
      'Solstudie: välj datum, klockslag (svensk tid) och befintliga byggnadshöjder eller rivning och exportera vektor-PDF.',
    ],
  },
  6: {
    title: 'Steg 6 — Leverera',
    summary:
      'Samlad leveransvy för färdig detaljplan: kontrollera beredskap, spara GeoPackage-filer, ritningsblad, NGP v4.1 GeoJSON eller komplett leveranspaket (.zip).',
    bullets: [
      'NGP v4.1 (.geojson) innehåller enbart juridiskt bindande planlager (aldrig illustration_*, byggratt_3d eller gk_*).',
      'Leveranspaketet (.zip) samlar detaljplan.gpkg, detaljplan_ngp_v4.geojson, plankarta.pdf och manifest.json med SHA-256-kontrollsummor.',
      'Utkast sparas automatiskt i webbläsaren så att arbete kan återställas efter omladdning.',
    ],
  },
};

const KEYBOARD_SHORTCUTS: ReadonlyArray<readonly [string, string]> = [
  ['Q', 'Markera / välj objekt (Alt+dra kopierar)'],
  ['I', 'Pipett — hämta användning och bestämmelser från ett ritat objekt'],
  ['W', 'Rita användningsgräns'],
  ['E', 'Rita egenskapslinje'],
  ['M', 'Mät sträcka, bäring och area (utan att ändra planen)'],
  ['Shift+M', 'Mittpunkt (2 pkt) — mittpunkt mellan 2 valda punkter'],
  ['A', 'Lägg till brytpunkt på linje'],
  ['S', 'Ta bort brytpunkt från linje eller yta'],
  ['F3', 'Växla objektfästning (OSNAP)'],
  ['F8 / R', 'Växla Orto-lås (0°/90°/180°/270°)'],
  ['F10', 'Växla Polär spårning (15°/30°/45°/90°)'],
  ['F11 / T', 'Växla OTRACK / sätt eller ta bort spårpunkt vid markör'],
  ['Shift (håll)', 'Tillfälligt 45°/90°-vinkellås under ritning'],
  ['F', 'Växla följ kant'],
  ['Del', 'Ta bort markerat objekt'],
  ['Enter', 'Slutför pågående linje, båge eller yta'],
  ['Backspace', 'Ta bort senaste punkt under ritning'],
  ['Esc', 'Avbryt aktivt ritverktyg eller rensa spårpunkter'],
  ['Z / Ctrl+Z', 'Ångra senaste ändring'],
  ['Shift+Z / Ctrl+Y', 'Gör om ångrad ändring'],
  ['Hjul', 'Zooma kring markören'],
  ['Nyp (styrplatta)', 'Zooma kring markören'],
  ['Två fingrar (styrplatta)', 'Panorera (efter första sidledsrörelsen)'],
  ['Mittenknapp / Space+dra', 'Panorera'],
];

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const plat = navigator.platform ?? '';
  const ua = navigator.userAgent ?? '';
  return /mac/i.test(plat) || /macintosh|mac os x/i.test(ua);
}

function formatShortcutCombo(combo: string, isMac: boolean): string {
  return isMac ? combo.replace(/\bCtrl\+/g, '⌘') : combo;
}

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '16');
  el.setAttribute('height', '16');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function renderHelpModal(
  activeStep: HelpStepId,
  onClose: () => void,
  onOpenAbout: () => void,
  onStartTaraChallenge?: () => void,
): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'help-modal-title');
  backdrop.setAttribute('data-testid', 'help-modal');

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  const modal = document.createElement('div');
  modal.className = 'pv-modal pv-help-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'pv-help-title-wrap';
  const title = document.createElement('h2');
  title.id = 'help-modal-title';
  title.className = 'pv-modal-title';
  title.textContent = 'Hjälp — Plankan';
  titleWrap.append(makeIcon(HelpCircle), title);

  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'pv-btn pv-btn-sm';
  closeIconBtn.setAttribute('aria-label', I18N_SV.aboutModal.close);
  closeIconBtn.appendChild(makeIcon(X));
  closeIconBtn.addEventListener('click', onClose);
  header.append(titleWrap, closeIconBtn);

  const body = document.createElement('div');
  body.className = 'pv-modal-body';

  const stepInfo = STEP_HELP[activeStep];
  const stepBox = document.createElement('section');
  stepBox.className = 'pv-help-section';

  const stepHeading = document.createElement('h3');
  stepHeading.className = 'pv-panel-subheading';
  stepHeading.textContent = stepInfo.title;

  const stepSummary = document.createElement('p');
  stepSummary.className = 'pv-help-summary';
  stepSummary.textContent = stepInfo.summary;

  const list = document.createElement('ul');
  list.className = 'pv-help-list';
  for (const item of stepInfo.bullets) {
    const li = document.createElement('li');
    li.textContent = item;
    list.appendChild(li);
  }
  stepBox.append(stepHeading, stepSummary, list);

  const keysSection = document.createElement('section');
  keysSection.className = 'pv-help-section';
  const keysHeading = document.createElement('h3');
  keysHeading.className = 'pv-panel-subheading';
  keysHeading.textContent = 'Snabbtangenter';

  const isMac = isMacPlatform();
  const keysTable = document.createElement('table');
  keysTable.className = 'pv-table pv-help-keys-table';
  const tbody = document.createElement('tbody');
  for (const [keyCombo, desc] of KEYBOARD_SHORTCUTS) {
    const tr = document.createElement('tr');
    const tdKey = document.createElement('td');
    const kbd = document.createElement('kbd');
    kbd.className = 'pv-kbd';
    kbd.textContent = formatShortcutCombo(keyCombo, isMac);
    tdKey.appendChild(kbd);
    const tdDesc = document.createElement('td');
    tdDesc.textContent = desc;
    tr.append(tdKey, tdDesc);
    tbody.appendChild(tr);
  }
  keysTable.appendChild(tbody);
  keysSection.append(keysHeading, keysTable);

  const attrNote = document.createElement('p');
  attrNote.className = 'pv-muted pv-help-attrib';
  attrNote.textContent = `${I18N_SV.aboutModal.catalogAttribution} · 100 % offline i webbläsaren.`;

  if (onStartTaraChallenge) {
    const taraBox = document.createElement('section');
    taraBox.className = 'pv-help-section pv-help-tara-box';
    const taraHeading = document.createElement('h3');
    taraHeading.className = 'pv-panel-subheading';
    taraHeading.textContent = 'Öva på tid — Taras utmaning';
    const taraDesc = document.createElement('p');
    taraDesc.className = 'pv-help-summary';
    taraDesc.textContent =
      'Rita en komplett övningsplankarta (Kv. Soluret) i 6 steg på tid — lär dig flödet och försök slå Taras rekord!';
    const taraBtn = document.createElement('button');
    taraBtn.type = 'button';
    taraBtn.className = 'pv-btn pv-btn-primary';
    taraBtn.setAttribute('data-testid', 'help-tara-challenge-btn');
    taraBtn.append(makeIcon(Timer), document.createTextNode('Starta Taras utmaning'));
    taraBtn.addEventListener('click', onStartTaraChallenge);
    taraBox.append(taraHeading, taraDesc, taraBtn);
    body.append(stepBox, keysSection, taraBox, attrNote);
  } else {
    body.append(stepBox, keysSection, attrNote);
  }

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';

  const aboutBtn = document.createElement('button');
  aboutBtn.type = 'button';
  aboutBtn.className = 'pv-btn';
  aboutBtn.textContent = I18N_SV.status.aboutButton;
  aboutBtn.addEventListener('click', onOpenAbout);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pv-btn pv-btn-primary';
  closeBtn.setAttribute('data-testid', 'help-modal-close');
  closeBtn.textContent = I18N_SV.aboutModal.close;
  closeBtn.addEventListener('click', onClose);

  footer.append(aboutBtn, closeBtn);

  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  return backdrop;
}
