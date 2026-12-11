import { Copy, Download } from 'lucide';
import {
  CATALOG_ATTRIBUTION,
  computePlanKeyFigures,
  formatera,
  formateraHogst,
  formatKeyFiguresClipboardTable,
  formatKeyFiguresCsv,
  type PlanKeyFiguresReport,
} from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import { I18N_SV } from '../../i18n-sv';
import { setElementTooltip, type TooltipSpec } from '../../tooltip';
import {
  collectGrundkartaTableFeatures,
  makeIcon,
  type GranskaSession,
  type Step3Callbacks,
  type Step3State,
} from './types';

export interface KeyFiguresSectionHandle {
  readonly element: HTMLElement;
  readonly renderKeyFiguresContent: () => void;
}

export function createKeyFiguresSection(
  state: Step3State,
  session: GranskaSession,
  callbacks: Step3Callbacks,
): KeyFiguresSectionHandle {
  let floorHeightM = 3.0;
  let apartmentSizeM2 = 70;
  let adjacentBufferM = 25;

  const gkFastighetsgranser = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_fastighetsgranser',
  );
  const gkFastighetstexter = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_fastighetstexter',
  );
  const gkOvrigtText = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_ovrigt',
  );
  const gkHojdkurvor = collectGrundkartaTableFeatures(
    state.grundkartaDoc,
    state.grundkartaLayers,
    'gk_hojdkurvor',
  );

  const kfCard = document.createElement('section');
  kfCard.className = 'pv-mt-sm';
  kfCard.style.borderTop = 'var(--border-subtle)';
  kfCard.style.paddingTop = '12px';
  kfCard.setAttribute('data-testid', 'granska-key-figures');

  const kfHeader = document.createElement('div');
  kfHeader.className = 'pv-layer-header-row';

  const kfTitle = document.createElement('h3');
  kfTitle.className = 'pv-panel-subheading';
  kfTitle.style.margin = '0';
  kfTitle.textContent = I18N_SV.step3.keyFiguresHeading;

  const kfHeaderActions = document.createElement('div');
  kfHeaderActions.className = 'pv-btn-row';

  const copyTableBtn = document.createElement('button');
  copyTableBtn.type = 'button';
  copyTableBtn.className = 'pv-btn pv-btn-sm';
  copyTableBtn.setAttribute('data-testid', 'kf-copy-table-btn');
  copyTableBtn.append(makeIcon(Copy, 14), document.createTextNode(I18N_SV.step3.copyTableBtn));

  const downloadCsvBtn = document.createElement('button');
  downloadCsvBtn.type = 'button';
  downloadCsvBtn.className = 'pv-btn pv-btn-sm';
  downloadCsvBtn.setAttribute('data-testid', 'kf-download-csv-btn');
  downloadCsvBtn.append(
    makeIcon(Download, 14),
    document.createTextNode(I18N_SV.step3.downloadCsvBtn),
  );

  let kfCollapsed = state.collapsedPanelSections?.has('step3:keyfigures') ?? false;
  const kfToggleBtn = document.createElement('button');
  kfToggleBtn.type = 'button';
  kfToggleBtn.className = 'pv-btn pv-btn-sm';
  kfToggleBtn.setAttribute('data-testid', 'kf-collapse-btn');

  kfHeaderActions.append(copyTableBtn, downloadCsvBtn, kfToggleBtn);
  kfHeader.append(kfTitle, kfHeaderActions);
  kfCard.appendChild(kfHeader);

  const kfBody = document.createElement('div');

  const syncKfCollapse = (): void => {
    kfToggleBtn.setAttribute('aria-expanded', String(!kfCollapsed));
    kfToggleBtn.textContent = kfCollapsed ? 'Visa ▼' : 'Fäll in ▲';
    kfBody.hidden = kfCollapsed;
  };
  syncKfCollapse();
  kfToggleBtn.addEventListener('click', () => {
    kfCollapsed = !kfCollapsed;
    if (state.collapsedPanelSections) {
      if (kfCollapsed) state.collapsedPanelSections.add('step3:keyfigures');
      else state.collapsedPanelSections.delete('step3:keyfigures');
    }
    syncKfCollapse();
  });

  const controlsBar = document.createElement('div');
  controlsBar.className = 'pv-controls-inline';

  const makeNumericControl = (
    id: string,
    labelText: string,
    testId: string,
    initialValue: number,
    min: number,
    max: number,
    step: number,
    onValue: (n: number) => void,
  ): HTMLInputElement => {
    const field = document.createElement('div');
    field.className = 'pv-field';
    const lbl = document.createElement('label');
    lbl.htmlFor = id;
    lbl.textContent = labelText;
    const inp = document.createElement('input');
    inp.id = id;
    inp.type = 'number';
    inp.className = 'pv-num-input';
    inp.setAttribute('data-testid', testId);
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(initialValue);
    const handle = (): void => {
      const parsed = Number(inp.value);
      if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
        onValue(parsed);
      }
    };
    inp.addEventListener('input', handle);
    inp.addEventListener('change', handle);
    field.append(lbl, inp);
    controlsBar.appendChild(field);
    return inp;
  };

  const kpiGridEl = document.createElement('div');
  kpiGridEl.className = 'pv-kpi-grid';
  kpiGridEl.setAttribute('data-testid', 'kf-kpi-grid');

  const kfFeedbackEl = document.createElement('div');
  kfFeedbackEl.hidden = true;
  kfFeedbackEl.setAttribute('role', 'status');

  const usageWrapEl = document.createElement('div');
  const affectedWrapEl = document.createElement('div');

  const kfAttrib = document.createElement('p');
  kfAttrib.className = 'pv-attrib pv-mt-sm';
  kfAttrib.textContent = CATALOG_ATTRIBUTION;

  let currentKfReport: PlanKeyFiguresReport = computePlanKeyFigures(session.activeLayers, {
    floorHeightM,
    apartmentSizeM2,
    adjacentBufferM,
    gkFastighetsgranser,
    gkFastighetstexter,
    gkOvrigtText,
    gkHojdkurvor,
  });

  const renderKeyFiguresContent = (): void => {
    currentKfReport = computePlanKeyFigures(session.activeLayers, {
      floorHeightM,
      apartmentSizeM2,
      adjacentBufferM,
      gkFastighetsgranser,
      gkFastighetstexter,
      gkOvrigtText,
      gkHojdkurvor,
    });
    const r = currentKfReport;

    // 1. KPI cards
    kpiGridEl.replaceChildren();
    const kpiItems: ReadonlyArray<{
      readonly label: string;
      readonly value: string;
      readonly sub?: string;
      readonly tooltip?: TooltipSpec;
      readonly testId?: string;
    }> = [
      {
        label: 'Planområde',
        value: `${formatera(r.planAreaM2, 1)} m²`,
        sub: `${formatera(r.planAreaHa, 4)} ha`,
      },
      { label: 'Max BYA', value: `${formatera(r.allowedByaM2, 1)} m²` },
      {
        label: 'Uppskattad BTA',
        value: `${formatera(r.estimatedBtaM2, 1)} m²`,
        sub: `Volym ${formatera(r.estimatedVolumeM3, 0)} m³`,
      },
      {
        label: 'e-tal (BTA / BYA)',
        value: `${r.exploateringstalBta !== null ? formatera(r.exploateringstalBta, 2) : '–'} / ${r.exploateringstalBya !== null ? formatera(r.exploateringstalBya, 2) : '–'}`,
        sub: 'Bruttoarea (BTA) resp. byggnadsarea (BYA) i förhållande till planområdets totala area',
        tooltip: {
          title: 'Exploateringstal (e-tal): BTA / BYA',
          desc: 'Visar uppskattad bruttoarea (BTA) respektive tillåten byggnadsarea (BYA) delat med planområdets totala area. Exempel: 0,32 / 0,12 betyder att BTA motsvarar 32 % och BYA 12 % av planområdet.',
          side: 'top',
        },
        testId: 'kf-etal-card',
      },
      {
        label: 'Uppskattade bostäder',
        value: `${r.estimatedDwellingCount} st`,
        sub: `à ${formateraHogst(r.apartmentSizeM2, 0)} m²`,
      },
      { label: 'Kvartersmark', value: `${formatera(r.kvartersmarkM2, 1)} m²` },
      { label: 'Allmän plats', value: `${formatera(r.allmanPlatsM2, 1)} m²` },
      { label: 'Byggbar yta', value: `${formatera(r.buildableAreaM2, 1)} m²` },
      { label: 'Prickmark', value: `${formatera(r.prickmarkM2, 1)} m²` },
      { label: 'Korsmark', value: `${formatera(r.korsmarkM2, 1)} m²` },
      { label: 'Grönyteandel', value: `${formatera(r.greenSharePct, 1)} %` },
    ];

    for (const item of kpiItems) {
      const cardEl = document.createElement('div');
      cardEl.className = 'pv-kpi-card';
      if (item.testId) {
        cardEl.setAttribute('data-testid', item.testId);
      }
      if (item.tooltip) {
        cardEl.tabIndex = 0;
        setElementTooltip(cardEl, item.tooltip);
      }
      const lblEl = document.createElement('span');
      lblEl.className = 'pv-kpi-label';
      lblEl.textContent = item.label;
      const valEl = document.createElement('span');
      valEl.className = 'pv-kpi-value';
      valEl.textContent = item.value;
      cardEl.append(lblEl, valEl);
      if (item.sub) {
        const subEl = document.createElement('span');
        subEl.className = 'pv-kpi-sub';
        subEl.textContent = item.sub;
        cardEl.appendChild(subEl);
      }
      kpiGridEl.appendChild(cardEl);
    }

    // 2. Usage breakdown table
    usageWrapEl.replaceChildren();
    const usageHeading = document.createElement('h4');
    usageHeading.className = 'pv-panel-subheading';
    usageHeading.textContent = I18N_SV.step3.usageBreakdownHeading;
    usageWrapEl.appendChild(usageHeading);

    if (r.usageBreakdown.length === 0) {
      const emptyUsage = document.createElement('p');
      emptyUsage.className = 'pv-muted';
      emptyUsage.setAttribute('data-testid', 'kf-empty-plan-note');
      emptyUsage.textContent =
        r.planAreaM2 <= 0
          ? 'Planområdet och användningsområden är tomma. Rita planen i Rita plan för att beräkna nyckeltal.'
          : 'Inga ritade användningsområden ännu.';
      usageWrapEl.appendChild(emptyUsage);
    } else {
      const table = document.createElement('table');
      table.className = 'pv-table-compact';
      table.setAttribute('data-testid', 'kf-usage-table');
      const thead = document.createElement('thead');
      const hTr = document.createElement('tr');
      for (const [colLabel, isNum] of [
        ['Beteckning', false],
        ['Användningsform', false],
        ['Area (m²)', true],
        ['Area (ha)', true],
        ['Andel (%)', true],
      ] as const) {
        const th = document.createElement('th');
        th.textContent = colLabel;
        if (isNum) th.className = 'is-num';
        hTr.appendChild(th);
      }
      thead.appendChild(hTr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const u of r.usageBreakdown) {
        const tr = document.createElement('tr');
        const tdBet = document.createElement('td');
        tdBet.className = 'pv-mono';
        tdBet.textContent = u.beteckning;
        const tdForm = document.createElement('td');
        tdForm.textContent = u.anvandningsform;
        const tdM2 = document.createElement('td');
        tdM2.className = 'is-num';
        tdM2.textContent = formatera(u.areaM2, 1);
        const tdHa = document.createElement('td');
        tdHa.className = 'is-num';
        tdHa.textContent = formatera(u.areaHa, 4);
        const tdPct = document.createElement('td');
        tdPct.className = 'is-num';
        tdPct.textContent = `${formatera(u.sharePct, 1)} %`;
        tr.append(tdBet, tdForm, tdM2, tdHa, tdPct);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      usageWrapEl.appendChild(table);
    }

    // 3. Affected properties table (5 kap. 9 § PBL)
    affectedWrapEl.replaceChildren();
    const affectedHeading = document.createElement('h4');
    affectedHeading.className = 'pv-panel-subheading';
    affectedHeading.textContent = `${I18N_SV.step3.affectedPropertiesHeading} (5 kap. 9 § PBL)`;
    affectedWrapEl.appendChild(affectedHeading);

    if (r.affectedProperties.length === 0) {
      const emptyProps = document.createElement('p');
      emptyProps.className = 'pv-muted';
      emptyProps.textContent = I18N_SV.step3.noAffectedProperties;
      affectedWrapEl.appendChild(emptyProps);
    } else {
      const table = document.createElement('table');
      table.className = 'pv-table-compact';
      table.setAttribute('data-testid', 'kf-affected-table');
      const thead = document.createElement('thead');
      const hTr = document.createElement('tr');
      for (const [colLabel, isNum] of [
        [I18N_SV.step3.affectedColProperty, false],
        [I18N_SV.step3.affectedColRelation, false],
        ['Avstånd (m)', true],
        [I18N_SV.step3.affectedColArea, true],
        [I18N_SV.step3.affectedColShare, true],
        [I18N_SV.step3.affectedColUsage, false],
      ] as const) {
        const th = document.createElement('th');
        th.textContent = colLabel;
        if (isNum) th.className = 'is-num';
        hTr.appendChild(th);
      }
      thead.appendChild(hTr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const p of r.affectedProperties) {
        const tr = document.createElement('tr');
        const tdProp = document.createElement('td');
        tdProp.className = 'pv-mono';
        tdProp.textContent = p.fastighetsbeteckning;
        const tdRel = document.createElement('td');
        tdRel.textContent =
          p.relation === 'inom_planomrade'
            ? I18N_SV.step3.relationInside
            : I18N_SV.step3.relationNeighbor;
        const tdDist = document.createElement('td');
        tdDist.className = 'is-num';
        tdDist.textContent =
          p.relation === 'inom_planomrade' ? '0' : formateraHogst(p.minDistanceM, 1);
        const tdArea = document.createElement('td');
        tdArea.className = 'is-num';
        tdArea.textContent = formatera(p.affectedAreaM2, 1);
        const tdShare = document.createElement('td');
        tdShare.className = 'is-num';
        tdShare.textContent = `${formatera(p.shareOfPlanPct, 1)} %`;
        const tdUsage = document.createElement('td');
        tdUsage.className = 'pv-mono';
        tdUsage.textContent = p.usageCodes.length > 0 ? p.usageCodes.join(', ') : '–';
        tr.append(tdProp, tdRel, tdDist, tdArea, tdShare, tdUsage);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      affectedWrapEl.appendChild(table);
    }
  };

  makeNumericControl(
    'pv-kf-floor-height',
    I18N_SV.step3.floorHeightLabel,
    'kf-floor-height',
    floorHeightM,
    1.5,
    10,
    0.1,
    (val) => {
      floorHeightM = val;
      renderKeyFiguresContent();
    },
  );
  makeNumericControl(
    'pv-kf-apartment-size',
    I18N_SV.step3.apartmentSizeLabel,
    'kf-apartment-size',
    apartmentSizeM2,
    15,
    500,
    5,
    (val) => {
      apartmentSizeM2 = val;
      renderKeyFiguresContent();
    },
  );
  makeNumericControl(
    'pv-kf-adjacent-buffer',
    I18N_SV.step3.adjacentBufferLabel,
    'kf-adjacent-buffer',
    adjacentBufferM,
    0,
    500,
    5,
    (val) => {
      adjacentBufferM = val;
      renderKeyFiguresContent();
    },
  );

  renderKeyFiguresContent();
  kfBody.append(controlsBar, kfFeedbackEl, kpiGridEl, usageWrapEl, affectedWrapEl, kfAttrib);
  kfCard.appendChild(kfBody);

  const setKfFeedback = (kind: 'ok' | 'err' | null, message: string | null): void => {
    if (!kind || !message) {
      kfFeedbackEl.hidden = true;
      kfFeedbackEl.textContent = '';
      kfFeedbackEl.className = '';
      return;
    }
    kfFeedbackEl.hidden = false;
    kfFeedbackEl.className =
      kind === 'ok' ? 'pv-workflow-tip pv-mt-sm' : 'pv-non-binding-stamp pv-mt-sm';
    kfFeedbackEl.textContent = message;
  };

  copyTableBtn.addEventListener('click', () => {
    void (async () => {
      const { html, tsv } = formatKeyFiguresClipboardTable(currentKfReport);
      try {
        if (
          typeof navigator !== 'undefined' &&
          navigator.clipboard &&
          typeof navigator.clipboard.write === 'function' &&
          typeof ClipboardItem !== 'undefined'
        ) {
          const htmlBlob = new Blob([html], { type: 'text/html' });
          const textBlob = new Blob([tsv], { type: 'text/plain' });
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/html': htmlBlob,
              'text/plain': textBlob,
            }),
          ]);
        } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(tsv);
        } else {
          throw new Error('Urklipp saknas i webbläsaren.');
        }
        setKfFeedback('ok', I18N_SV.step3.copyTableSuccess);
        callbacks.onFeedback?.({ kind: 'ok', message: I18N_SV.step3.copyTableSuccess });
      } catch (err: unknown) {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(tsv);
            setKfFeedback('ok', I18N_SV.step3.copyTableSuccess);
            callbacks.onFeedback?.({ kind: 'ok', message: I18N_SV.step3.copyTableSuccess });
            return;
          }
        } catch {
          // Fall through
        }
        const msg = err instanceof Error ? err.message : String(err);
        setKfFeedback('err', `${I18N_SV.step3.copyTableErrorPrefix}${msg}`);
        callbacks.onFeedback?.({
          kind: 'err',
          message: `${I18N_SV.step3.copyTableErrorPrefix}${msg}`,
        });
      }
    })();
  });

  downloadCsvBtn.addEventListener('click', () => {
    void (async () => {
      try {
        const csvText = `\uFEFF${formatKeyFiguresCsv(currentKfReport)}`;
        const bytes = new TextEncoder().encode(csvText);
        const baseName = (state.planFileName ?? 'detaljplan').replace(/\.(gpkg|geojson|json)$/i, '');
        const fname = `${baseName}_nyckeltal.csv`;
        const saved = await saveBinaryFile(bytes, fname, 'CSV-tabell (.csv)', '.csv');
        if (saved) {
          setKfFeedback('ok', `Nyckeltal sparad som CSV: ${fname}`);
          callbacks.onFeedback?.({ kind: 'ok', message: `Nyckeltal sparad som CSV: ${fname}` });
        } else {
          setKfFeedback('err', 'CSV-export avbröts.');
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setKfFeedback('err', `Kunde inte exportera CSV: ${msg}`);
        callbacks.onFeedback?.({ kind: 'err', message: `Kunde inte exportera CSV: ${msg}` });
      }
    })();
  });

  return {
    element: kfCard,
    renderKeyFiguresContent,
  };
}
