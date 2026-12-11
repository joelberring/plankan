import {
  BoverketCatalog,
  CATALOG_ATTRIBUTION,
  extractPlanMetadata,
  formatProvisions,
  getProfile,
  NEUTRAL_PROFILE_ID,
  validateDetaljplan,
  type PlanLayersMap,
} from '../../../engine';
import { getDocumentCrsString, getLayerSummary } from '../../../io/gpkg';
import { getSwedishLayerLabel, I18N_SV } from '../../i18n-sv';
import type { Step1Callbacks, Step1State } from './types';

export function createDetailDrawer(
  state: Step1State,
  callbacks: Step1Callbacks,
  planLayers: PlanLayersMap,
  onToggled: () => void,
): HTMLElement {
  let isDetailCollapsed = Boolean(state.isDetailCollapsed);
  const planTotalCount = state.planDoc
    ? getLayerSummary(state.planDoc).reduce((acc, item) => acc + item.count, 0)
    : 0;
  const gkTotalCount = state.grundkartaDoc
    ? getLayerSummary(state.grundkartaDoc).reduce((acc, item) => acc + item.count, 0)
    : 0;

  const detailDrawer = document.createElement('div');
  detailDrawer.className = isDetailCollapsed
    ? 'pv-detail-drawer pv-underlag-drawer is-collapsed'
    : 'pv-detail-drawer pv-underlag-drawer';
  detailDrawer.setAttribute('data-testid', 'underlag-detail-drawer');

  const detailBar = document.createElement('div');
  detailBar.className = 'pv-detail-drawer-bar';

  const detailSummary = document.createElement('span');
  detailSummary.className = 'pv-detail-drawer-summary';
  const summaryParts: string[] = [];
  if (state.planDoc) summaryParts.push(`Planobjekt: ${planTotalCount}`);
  if (state.grundkartaDoc) summaryParts.push(`Grundkarta: ${gkTotalCount} objekt`);
  detailSummary.textContent =
    summaryParts.length > 0 ? summaryParts.join(' · ') : 'Lager och motorkontroll';

  const detailToggleBtn = document.createElement('button');
  detailToggleBtn.type = 'button';
  detailToggleBtn.className = 'pv-btn pv-btn-sm pv-detail-toggle-btn';
  detailToggleBtn.setAttribute('data-testid', 'underlag-detail-toggle');

  const syncDetailToggle = (): void => {
    detailDrawer.classList.toggle('is-collapsed', isDetailCollapsed);
    detailToggleBtn.setAttribute('aria-expanded', String(!isDetailCollapsed));
    detailToggleBtn.textContent = isDetailCollapsed ? 'Visa tabeller ▼' : 'Fäll in ▲';
  };
  syncDetailToggle();

  detailToggleBtn.addEventListener('click', () => {
    isDetailCollapsed = !isDetailCollapsed;
    syncDetailToggle();
    callbacks.onToggleDetailCollapsed?.(isDetailCollapsed);
    onToggled();
  });

  detailBar.append(detailSummary, detailToggleBtn);

  const detailEl = document.createElement('div');
  detailEl.className = 'pv-stage-detail';
  detailEl.setAttribute('data-testid', 'underlag-detail');
  detailDrawer.append(detailBar, detailEl);

  if (!state.planDoc) {
    const emptyCard = document.createElement('section');
    emptyCard.className = 'pv-card';
    const h2 = document.createElement('h2');
    h2.className = 'pv-card-title';
    h2.textContent = I18N_SV.step1.noProjectTitle;
    const p = document.createElement('p');
    p.className = 'pv-muted';
    p.textContent = I18N_SV.step1.noProjectHint;
    emptyCard.append(h2, p);
    detailEl.appendChild(emptyCard);
  } else {
    const summaryCard = document.createElement('section');
    summaryCard.className = 'pv-card';
    const h2 = document.createElement('h2');
    h2.className = 'pv-card-title';
    h2.textContent = `${I18N_SV.step1.layersHeading} — ${state.planFileName ?? 'detaljplan.gpkg'}`;
    summaryCard.appendChild(h2);

    const layers = getLayerSummary(state.planDoc);
    const totalCount = layers.reduce((acc, item) => acc + item.count, 0);

    const table = document.createElement('table');
    table.className = 'pv-table';
    table.setAttribute('data-testid', 'plan-layers-table');

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const [text, isNum] of [
      [I18N_SV.step1.layerColName, false],
      [I18N_SV.step1.layerColTable, false],
      [I18N_SV.step1.layerColType, false],
      [I18N_SV.step1.layerColCount, true],
    ] as const) {
      const th = document.createElement('th');
      th.textContent = text;
      if (isNum) th.className = 'is-num';
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const item of layers) {
      const tr = document.createElement('tr');
      tr.setAttribute('data-layer', item.tableName);

      const tdLabel = document.createElement('td');
      tdLabel.textContent = getSwedishLayerLabel(item.tableName);

      const tdTable = document.createElement('td');
      tdTable.className = 'pv-mono';
      tdTable.textContent = item.tableName;

      const tdType = document.createElement('td');
      tdType.textContent = item.geometryType ?? I18N_SV.step1.attributesTable;

      const tdCount = document.createElement('td');
      tdCount.className = 'is-num';
      tdCount.textContent = String(item.count);

      tr.append(tdLabel, tdTable, tdType, tdCount);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);

    const tfoot = document.createElement('tfoot');
    const footRow = document.createElement('tr');
    const tdTotalLabel = document.createElement('td');
    tdTotalLabel.colSpan = 3;
    const strongLabel = document.createElement('strong');
    strongLabel.textContent = I18N_SV.step1.totalFeatures;
    tdTotalLabel.appendChild(strongLabel);

    const tdTotalVal = document.createElement('td');
    tdTotalVal.className = 'is-num';
    const strongCount = document.createElement('strong');
    strongCount.textContent = String(totalCount);
    tdTotalVal.appendChild(strongCount);

    footRow.append(tdTotalLabel, tdTotalVal);
    tfoot.appendChild(footRow);
    table.appendChild(tfoot);

    summaryCard.appendChild(table);
    detailEl.appendChild(summaryCard);
  }

  if (state.grundkartaDoc) {
    const gkCard = document.createElement('section');
    gkCard.className = 'pv-card';
    const gkTitle = document.createElement('h2');
    gkTitle.className = 'pv-card-title';
    gkTitle.textContent = `${I18N_SV.step1.grundkartaLayersHeading} — ${state.grundkartaFileName ?? 'grundkarta.gpkg'}`;
    gkCard.appendChild(gkTitle);

    const gkLayers = getLayerSummary(state.grundkartaDoc);
    const gkTable = document.createElement('table');
    gkTable.className = 'pv-table';
    gkTable.setAttribute('data-testid', 'grundkarta-layers-table');
    const tbody = document.createElement('tbody');
    for (const item of gkLayers) {
      const tr = document.createElement('tr');
      const tdLabel = document.createElement('td');
      tdLabel.textContent = getSwedishLayerLabel(item.tableName);
      const tdTable = document.createElement('td');
      tdTable.className = 'pv-mono';
      tdTable.textContent = item.tableName;
      const tdCount = document.createElement('td');
      tdCount.className = 'is-num';
      tdCount.textContent = String(item.count);
      tr.append(tdLabel, tdTable, tdCount);
      tbody.appendChild(tr);
    }
    gkTable.appendChild(tbody);
    gkCard.appendChild(gkTable);
    detailEl.appendChild(gkCard);
  }

  if (state.planDoc) {
    // F1 Engine Summary Card
    const cat = state.catalog ?? BoverketCatalog.load();
    const profile = getProfile(state.profileId ?? NEUTRAL_PROFILE_ID);
    const planMeta = extractPlanMetadata(planLayers.planomrade);
    const docCrs = getDocumentCrsString(state.planDoc) ?? planMeta?.crs_plan ?? 'EPSG:3011';
    const formatted = formatProvisions(planLayers, planMeta, docCrs, cat);
    const report = validateDetaljplan(
      planLayers,
      docCrs,
      state.planFileName ?? 'detaljplan.gpkg',
      cat,
    );

    const engineCard = document.createElement('section');
    engineCard.className = 'pv-card';
    engineCard.setAttribute('data-testid', 'engine-summary-card');

    const engineTitle = document.createElement('h2');
    engineTitle.className = 'pv-card-title';
    engineTitle.textContent = I18N_SV.step1.engineHeading;
    engineCard.appendChild(engineTitle);

    const engineKv = document.createElement('div');
    engineKv.className = 'pv-kv-grid pv-mb-md';

    const statusBadgeText = report.is_valid
      ? `${I18N_SV.step1.validOk} (${report.error_count} fel, ${report.warning_count} varningar, ${report.info_count} info)`
      : `${I18N_SV.step1.validFail} (${report.error_count} fel, ${report.warning_count} varningar)`;

    const enginePairs: Array<[string, string]> = [
      [
        I18N_SV.step1.catalogLabel,
        `${cat.allEntries().length} aktiva bestämmelser (${CATALOG_ATTRIBUTION})`,
      ],
      [I18N_SV.step1.profileLabel, profile.displayName],
      [I18N_SV.step1.validationLabel, statusBadgeText],
      [
        I18N_SV.step1.oneToOneLabel,
        formatted.is1To1Consistent
          ? `${I18N_SV.step1.consistentYes} (${formatted.mapSignatures.length}/${formatted.tableSignatures.length})`
          : I18N_SV.step1.consistentNo,
      ],
    ];

    for (const [k, v] of enginePairs) {
      const kEl = document.createElement('div');
      kEl.className = 'pv-kv-key';
      kEl.textContent = k;
      const vEl = document.createElement('div');
      vEl.className = 'pv-kv-val';
      vEl.textContent = v;
      engineKv.append(kEl, vEl);
    }
    engineCard.appendChild(engineKv);

    const secHeading = document.createElement('h3');
    secHeading.className = 'pv-card-title pv-mt-md';
    secHeading.textContent = I18N_SV.step1.provisionsSectionsHeading;
    engineCard.appendChild(secHeading);

    const secTable = document.createElement('table');
    secTable.className = 'pv-table';
    secTable.setAttribute('data-testid', 'provisions-sections-table');
    const secBody = document.createElement('tbody');
    for (const sec of formatted.sections) {
      const tr = document.createElement('tr');
      const tdNum = document.createElement('td');
      tdNum.className = 'pv-mono pv-col-num-narrow';
      tdNum.textContent = String(sec.num);
      const tdTitle = document.createElement('td');
      tdTitle.textContent = sec.title;
      const tdCnt = document.createElement('td');
      tdCnt.className = 'is-num';
      tdCnt.textContent = String(sec.items.length);
      tr.append(tdNum, tdTitle, tdCnt);
      secBody.appendChild(tr);
    }
    secTable.appendChild(secBody);
    engineCard.appendChild(secTable);
    detailEl.appendChild(engineCard);
  }

  return detailDrawer;
}
