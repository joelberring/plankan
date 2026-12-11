import { FileDown } from 'lucide';
import {
  build3dEnvelope,
  computePlanCentroid,
  computeSunHoursGrid,
  extractExistingBuildings,
  extractGkBuildingFeatures,
  formatera,
  pageDimensionsMm,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  type Envelope3DResult,
  type PlanProject,
  type ShadowOverrides,
  type SunHoursGridResult,
} from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import {
  exportSolstudiePdfBytes,
  exportSunHoursPdfBytes,
  renderSolstudieSheetToCanvas,
  renderSunHoursSheetToCanvas,
  type SunHoursSheetOptions,
} from '../../../sheet/solSheet';
import { I18N_SV } from '../../i18n-sv';
import { fitSheetCanvasToViewport } from '../physicalModelView';
import {
  attachSheetPreviewZoom,
  buildPlanProjectForSheet,
  makeIcon,
  observeViewportResize,
} from './shared';
import type { BladTabContext, SolstudieMode } from './types';

export const DEFAULT_SUN_HOURS_DATE = '2027-06-21';

export function renderSolstudieTab(ctx: BladTabContext): void {
  const {
    railEl,
    stageEl,
    panelEl,
    state,
    callbacks,
    session,
    project,
    gkItems,
    baseName,
    stageNodes,
    guidanceBanner,
    signal,
    isDisposed,
    bindCardClearance,
    scheduleRaf,
  } = ctx;

  const solCanvas = document.createElement('canvas');
  solCanvas.className = 'pv-sheet-canvas';
  solCanvas.setAttribute('data-testid', 'solstudie-preview-canvas');

  const toShadowOverrides = (): ShadowOverrides => ({
    defaultExistingHeightM: session.currentSolOverrides.defaultExistingHeightM,
    buildingHeightById: session.currentSolOverrides.buildingHeightById,
    demolishedBuildingIds: session.currentSolOverrides.demolishedBuildingIds,
  });

  const getActiveEnvelope = (proj: PlanProject): Envelope3DResult => {
    if (proj.layers.byggratt_3d.length > 0) {
      const feats = proj.layers.byggratt_3d as Envelope3DResult['features'];
      let fp = 0;
      let vol = 0;
      for (const f of feats) {
        const pt = String(f.properties.part_type ?? 'facade');
        if (pt !== 'facade' && pt !== 'korsmark_accessory') continue;
        const area = Number(f.properties.footprint_area_m2 ?? 0);
        const ext = Number(f.properties.extrusion_m ?? 0);
        if (Number.isFinite(area) && area > 0) {
          fp += area;
          if (Number.isFinite(ext) && ext > 0) vol += area * ext;
        }
      }
      return {
        features: feats,
        featureCount: feats.length,
        totalFootprintM2: Math.round(fp * 100) / 100,
        totalVolumeM3: Math.round(vol * 100) / 100,
      };
    }
    return build3dEnvelope(proj.layers);
  };

  const computeSunHoursBundle = (): {
    project: PlanProject;
    grid: SunHoursGridResult;
    options: SunHoursSheetOptions;
  } => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const crs = latest.project.metadata?.crs_plan || latest.project.crs || 'EPSG:3011';
    const centroid = computePlanCentroid(latest.project.layers, crs);
    const envelope = getActiveEnvelope(latest.project);
    const gkBuildFeats = extractGkBuildingFeatures(gkItems, latest.project.layers);
    const overrides = toShadowOverrides();
    const grid = computeSunHoursGrid(
      latest.project.layers,
      envelope,
      centroid.latDeg,
      centroid.lonDeg,
      {
        dateIso: session.currentSunHoursDate,
        startHour: 7,
        endHour: 19,
        stepMinutes: 30,
        thresholdHours: 5.0,
        existingBuildingFeatures: gkBuildFeats,
        overrides,
      },
    );
    const options: SunHoursSheetOptions = {
      dateIso: session.currentSunHoursDate,
      startHour: 7,
      endHour: 19,
      stepMinutes: 30,
      thresholdHours: 5.0,
      overrides,
      precomputedGrid: grid,
    };
    return { project: latest.project, grid, options };
  };

  const viewport = document.createElement('div');
  viewport.className = 'pv-sheet-viewport';
  viewport.appendChild(solCanvas);
  const solZoomCtl = attachSheetPreviewZoom(viewport, solCanvas, signal);
  let lastSolPageW = 0;
  let lastSolPageH = 0;

  const kpisGrid = document.createElement('div');
  kpisGrid.className = 'pv-kpi-grid';
  kpisGrid.setAttribute('data-testid', 'sol-sunhours-kpis');

  const makeKpiCard = (
    label: string,
    testId: string,
  ): { card: HTMLDivElement; valueEl: HTMLDivElement; subEl: HTMLDivElement } => {
    const kpiCard = document.createElement('div');
    kpiCard.className = 'pv-kpi-card';
    kpiCard.setAttribute('data-testid', testId);
    const lblEl = document.createElement('div');
    lblEl.className = 'pv-kpi-label';
    lblEl.textContent = label;
    const valEl = document.createElement('div');
    valEl.className = 'pv-kpi-value';
    valEl.textContent = '—';
    const subEl = document.createElement('div');
    subEl.className = 'pv-kpi-sub';
    kpiCard.append(lblEl, valEl, subEl);
    return { card: kpiCard, valueEl: valEl, subEl };
  };

  const kpiOpenArea = makeKpiCard(
    I18N_SV.step4.solstudieKpiOpenArea,
    'sol-kpi-open-area',
  );
  const kpiAreaGe5h = makeKpiCard(
    I18N_SV.step4.solstudieKpiAreaGe5h,
    'sol-kpi-area-ge5h',
  );
  const kpiShareGe5h = makeKpiCard(
    I18N_SV.step4.solstudieKpiShareGe5h,
    'sol-kpi-share-ge5h',
  );
  kpisGrid.append(kpiOpenArea.card, kpiAreaGe5h.card, kpiShareGe5h.card);

  const updateSunHoursKpis = (grid: SunHoursGridResult): void => {
    kpiOpenArea.valueEl.textContent = `${formatera(grid.openAreaM2, 0)} m\u00b2`;
    kpiOpenArea.subEl.textContent =
      grid.openAreaM2 > 0
        ? '\u00d6ppen yta inom planomr\u00e5de'
        : 'Ingen \u00f6ppen yta i planomr\u00e5det';
    kpiAreaGe5h.valueEl.textContent = `${formatera(grid.areaGe5hM2, 0)} m\u00b2`;
    kpiAreaGe5h.subEl.textContent = 'Boverkets riktv\u00e4rde \u2265 5 h';
    kpiShareGe5h.valueEl.textContent = `${formatera(grid.shareGe5hPct, 1)} %`;
    kpiShareGe5h.subEl.textContent = `Max ${formatera(grid.maxHours, 1)} h \u00b7 ${grid.dateIso}`;
  };

  const modeTabs = document.createElement('div');
  modeTabs.className = 'pv-mode-tabs';
  modeTabs.setAttribute('role', 'tablist');
  modeTabs.setAttribute('aria-label', I18N_SV.step4.solstudieModeLabel);

  const matrixModeBtn = document.createElement('button');
  matrixModeBtn.type = 'button';
  matrixModeBtn.role = 'tab';
  matrixModeBtn.setAttribute('data-testid', 'sol-mode-matrix');
  matrixModeBtn.textContent = I18N_SV.step4.solstudieModeMatrix;

  const sunHoursModeBtn = document.createElement('button');
  sunHoursModeBtn.type = 'button';
  sunHoursModeBtn.role = 'tab';
  sunHoursModeBtn.setAttribute('data-testid', 'sol-mode-sunhours');
  sunHoursModeBtn.textContent = I18N_SV.step4.solstudieModeSunHours;

  modeTabs.append(matrixModeBtn, sunHoursModeBtn);

  const exportSolPdfBtn = document.createElement('button');
  exportSolPdfBtn.type = 'button';
  exportSolPdfBtn.className = 'pv-btn pv-btn-primary';
  exportSolPdfBtn.setAttribute('data-testid', 'export-solstudie-pdf-btn');
  exportSolPdfBtn.append(
    makeIcon(FileDown),
    document.createTextNode(I18N_SV.step4.solstudieExportPdfBtn),
  );
  exportSolPdfBtn.addEventListener('click', async () => {
    exportSolPdfBtn.disabled = true;
    try {
      const latest = buildPlanProjectForSheet(state.planDoc);
      const bytes = await exportSolstudiePdfBytes(
        latest.project,
        gkItems,
        session.currentConfig,
        {
          dates: session.currentSolDates,
          hours: session.currentSolHours,
          overrides: toShadowOverrides(),
        },
      );
      const fname = `${baseName}_solstudie_${session.currentConfig.pageFormat}.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      callbacks.onFeedback({
        kind: 'ok',
        message: `${I18N_SV.step4.solstudiePdfExportedPrefix}${fname}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({ kind: 'err', message: `${I18N_SV.step4.pdfErrorPrefix}${msg}` });
    } finally {
      exportSolPdfBtn.disabled = false;
    }
  });

  const exportSunHoursPdfBtn = document.createElement('button');
  exportSunHoursPdfBtn.type = 'button';
  exportSunHoursPdfBtn.className = 'pv-btn pv-btn-primary';
  exportSunHoursPdfBtn.setAttribute('data-testid', 'sol-sunhours-export-pdf-btn');
  exportSunHoursPdfBtn.append(
    makeIcon(FileDown),
    document.createTextNode(I18N_SV.step4.solstudieExportSunHoursPdfBtn),
  );
  exportSunHoursPdfBtn.addEventListener('click', async () => {
    exportSunHoursPdfBtn.disabled = true;
    try {
      const { project: latestProject, options } = computeSunHoursBundle();
      const bytes = await exportSunHoursPdfBytes(
        latestProject,
        gkItems,
        session.currentConfig,
        options,
      );
      const fname = `${baseName}_soltimmeskarta_${session.currentSunHoursDate}_${session.currentConfig.pageFormat}.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      callbacks.onFeedback({
        kind: 'ok',
        message: `${I18N_SV.step4.solstudieSunHoursPdfExportedPrefix}${fname}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({ kind: 'err', message: `${I18N_SV.step4.pdfErrorPrefix}${msg}` });
    } finally {
      exportSunHoursPdfBtn.disabled = false;
    }
  });

  railEl.replaceChildren();

  const matrixControlsEl = document.createElement('div');
  const sunHoursControlsEl = document.createElement('div');

  const syncModeUi = (): void => {
    const isSunHours = session.currentSolMode === 'sunhours';
    matrixModeBtn.className = !isSunHours ? 'pv-mode-tab is-active' : 'pv-mode-tab';
    matrixModeBtn.setAttribute('aria-selected', String(!isSunHours));
    sunHoursModeBtn.className = isSunHours ? 'pv-mode-tab is-active' : 'pv-mode-tab';
    sunHoursModeBtn.setAttribute('aria-selected', String(isSunHours));

    exportSolPdfBtn.hidden = isSunHours;
    exportSunHoursPdfBtn.hidden = !isSunHours;
    matrixControlsEl.hidden = isSunHours;
    sunHoursControlsEl.hidden = !isSunHours;
  };

  const redrawSolstudie = (): void => {
    try {
      const [pageW, pageH] = pageDimensionsMm(session.currentConfig);
      lastSolPageW = pageW;
      lastSolPageH = pageH;
      const fit = fitSheetCanvasToViewport(solCanvas, viewport, pageW, pageH);
      const renderPxPerMm =
        session.currentConfig.pageFormat === 'A0' || session.currentConfig.pageFormat === 'A1'
          ? Math.min(2.0, Math.max(1.0, fit.cssPxPerMm))
          : Math.min(2.4, Math.max(2.0, fit.cssPxPerMm));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      if (session.currentSolMode === 'sunhours') {
        const { project: latestProject, grid, options } = computeSunHoursBundle();
        updateSunHoursKpis(grid);
        renderSunHoursSheetToCanvas(
          solCanvas,
          latestProject,
          gkItems,
          session.currentConfig,
          renderPxPerMm * dpr,
          options,
        );
      } else {
        const latest = buildPlanProjectForSheet(state.planDoc);
        renderSolstudieSheetToCanvas(
          solCanvas,
          latest.project,
          gkItems,
          session.currentConfig,
          renderPxPerMm * dpr,
          {
            dates: session.currentSolDates,
            hours: session.currentSolHours,
            overrides: toShadowOverrides(),
          },
        );
      }

      solCanvas.dataset.solMode = session.currentSolMode;
      solZoomCtl.setBaseSize(fit.cssW, fit.cssH);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `Kunde inte rendera solstudie: ${msg}`,
      });
    }
  };

  const setSolMode = (nextMode: SolstudieMode): void => {
    if (session.currentSolMode === nextMode) return;
    session.currentSolMode = nextMode;
    callbacks.onSolstudieModeChanged?.(nextMode);
    syncModeUi();
    redrawSolstudie();
  };

  matrixModeBtn.addEventListener('click', () => setSolMode('matrix'));
  sunHoursModeBtn.addEventListener('click', () => setSolMode('sunhours'));

  const card = document.createElement('section');
  card.className = 'pv-card pv-map-card';
  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar pv-ill-toolbar';
  const leftGrp = document.createElement('div');
  leftGrp.className = 'pv-map-toolbar-group';
  const heading = document.createElement('strong');
  heading.textContent = I18N_SV.step4.solstudieHeading;
  leftGrp.append(heading, modeTabs);

  const rightGrp = document.createElement('div');
  rightGrp.className = 'pv-map-toolbar-group';
  rightGrp.append(exportSolPdfBtn, exportSunHoursPdfBtn);
  toolbar.append(leftGrp, rightGrp);

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.setAttribute('data-testid', 'solstudie-footer-attrib');
  attrib.textContent = `SOLSTUDIE \u2014 EJ JURIDISKT BINDANDE \u00b7 ${I18N_SV.step4.catalogAttribution}`;

  if (guidanceBanner) {
    card.append(toolbar, guidanceBanner, viewport, attrib);
  } else {
    card.append(toolbar, viewport, attrib);
  }
  stageNodes.push(card);
  stageEl.replaceChildren(...stageNodes);

  // Right panel controls: Matrix (Dates, Hours, Custom Date/Time) + SunHours (Date, KPIs) + Shared Overrides
  const panelSec = document.createElement('section');
  panelSec.className = 'pv-card pv-panel-section';

  const dateTitle = document.createElement('h3');
  dateTitle.className = 'pv-card-title';
  dateTitle.textContent = I18N_SV.step4.solstudieDatesLabel;
  const dateGrid = document.createElement('div');
  dateGrid.className = 'pv-sol-check-grid';

  for (const preset of SOL_DATE_PRESETS) {
    const lbl = document.createElement('label');
    lbl.className = 'pv-sol-check-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = session.currentSolDates.includes(preset.dateIso);
    cb.setAttribute('data-testid', `sol-date-${preset.id}`);
    cb.addEventListener('change', () => {
      if (cb.checked) {
        if (!session.currentSolDates.includes(preset.dateIso)) {
          session.currentSolDates = [...session.currentSolDates, preset.dateIso];
        }
      } else if (session.currentSolDates.length > 1) {
        session.currentSolDates = session.currentSolDates.filter((d) => d !== preset.dateIso);
      } else {
        cb.checked = true;
        return;
      }
      callbacks.onSolstudieDatesChanged?.(session.currentSolDates);
      redrawSolstudie();
    });
    lbl.append(cb, document.createTextNode(preset.label));
    dateGrid.appendChild(lbl);
  }

  const customDateRow = document.createElement('div');
  customDateRow.className = 'pv-sol-inline-row';
  const customDateInput = document.createElement('input');
  customDateInput.type = 'date';
  customDateInput.className = 'pv-input';
  customDateInput.value = '2027-08-01';
  customDateInput.setAttribute('data-testid', 'sol-custom-date-input');
  const customDateBtn = document.createElement('button');
  customDateBtn.type = 'button';
  customDateBtn.className = 'pv-btn pv-btn-sm';
  customDateBtn.setAttribute('data-testid', 'sol-custom-date-add');
  customDateBtn.textContent = I18N_SV.step4.solstudieAddBtn;
  customDateBtn.addEventListener('click', () => {
    const v = customDateInput.value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !session.currentSolDates.includes(v)) {
      session.currentSolDates = [...session.currentSolDates, v];
      callbacks.onSolstudieDatesChanged?.(session.currentSolDates);
      redrawSolstudie();
    }
  });
  customDateRow.append(customDateInput, customDateBtn);

  const hoursTitle = document.createElement('h4');
  hoursTitle.className = 'pv-panel-subheading';
  hoursTitle.textContent = I18N_SV.step4.solstudieHoursLabel;
  const hoursGrid = document.createElement('div');
  hoursGrid.className = 'pv-sol-inline-row pv-sol-hours-grid';

  for (const hVal of SOL_DEFAULT_HOURS) {
    const lbl = document.createElement('label');
    lbl.className = 'pv-sol-check-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = session.currentSolHours.some((x) => Number(x) === hVal);
    cb.setAttribute('data-testid', `sol-hour-${String(hVal).padStart(2, '0')}`);
    cb.addEventListener('change', () => {
      if (cb.checked) {
        if (!session.currentSolHours.some((x) => Number(x) === hVal)) {
          session.currentSolHours = [...session.currentSolHours, hVal].sort(
            (a, b) => Number(a) - Number(b),
          );
        }
      } else if (session.currentSolHours.length > 1) {
        session.currentSolHours = session.currentSolHours.filter((x) => Number(x) !== hVal);
      } else {
        cb.checked = true;
        return;
      }
      callbacks.onSolstudieHoursChanged?.(session.currentSolHours);
      redrawSolstudie();
    });
    lbl.append(cb, document.createTextNode(`${String(hVal).padStart(2, '0')}:00`));
    hoursGrid.appendChild(lbl);
  }

  const customTimeRow = document.createElement('div');
  customTimeRow.className = 'pv-sol-inline-row';
  const customTimeInput = document.createElement('input');
  customTimeInput.type = 'time';
  customTimeInput.className = 'pv-input';
  customTimeInput.value = '10:30';
  customTimeInput.setAttribute('data-testid', 'sol-custom-time-input');
  const customTimeBtn = document.createElement('button');
  customTimeBtn.type = 'button';
  customTimeBtn.className = 'pv-btn pv-btn-sm';
  customTimeBtn.setAttribute('data-testid', 'sol-custom-time-add');
  customTimeBtn.textContent = I18N_SV.step4.solstudieAddBtn;
  customTimeBtn.addEventListener('click', () => {
    const v = customTimeInput.value.trim();
    if (/^\d{2}:\d{2}$/.test(v) && !session.currentSolHours.includes(v)) {
      session.currentSolHours = [...session.currentSolHours, v];
      callbacks.onSolstudieHoursChanged?.(session.currentSolHours);
      redrawSolstudie();
    }
  });
  customTimeRow.append(customTimeInput, customTimeBtn);

  matrixControlsEl.append(
    dateTitle,
    dateGrid,
    customDateRow,
    hoursTitle,
    hoursGrid,
    customTimeRow,
  );

  // SunHours controls: Date select + Boverket >= 5 h KPI cards
  const sunHoursTitle = document.createElement('h3');
  sunHoursTitle.className = 'pv-card-title';
  sunHoursTitle.textContent = I18N_SV.step4.solstudieModeSunHours;

  const sunDateField = document.createElement('div');
  sunDateField.className = 'pv-field';
  const sunDateLbl = document.createElement('label');
  sunDateLbl.setAttribute('for', 'pv-sol-sunhours-date-select');
  sunDateLbl.textContent = I18N_SV.step4.solstudieSunHoursDateLabel;
  const sunDateSel = document.createElement('select');
  sunDateSel.id = 'pv-sol-sunhours-date-select';
  sunDateSel.className = 'pv-select';
  sunDateSel.setAttribute('data-testid', 'sol-sunhours-date');
  for (const preset of SOL_DATE_PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.dateIso;
    opt.textContent = preset.label;
    opt.selected = preset.dateIso === session.currentSunHoursDate;
    sunDateSel.appendChild(opt);
  }
  if (!SOL_DATE_PRESETS.some((p) => p.dateIso === session.currentSunHoursDate)) {
    const opt = document.createElement('option');
    opt.value = session.currentSunHoursDate;
    opt.textContent = session.currentSunHoursDate;
    opt.selected = true;
    sunDateSel.appendChild(opt);
  }
  sunDateSel.addEventListener('change', () => {
    session.currentSunHoursDate = sunDateSel.value;
    callbacks.onSolstudieSunHoursDateChanged?.(session.currentSunHoursDate);
    redrawSolstudie();
  });
  sunDateField.append(sunDateLbl, sunDateSel);

  const sunHoursNote = document.createElement('p');
  sunHoursNote.className = 'pv-hint';
  sunHoursNote.textContent =
    'Ackumulerat direkt solljus kl 07:00\u201319:00 (30 min steg) \u00f6ver friyta exklusive byggnadsfotavtryck. Boverkets riktv\u00e4rde f\u00f6r bostads- och f\u00f6rskoleg\u00e5rd: minst 5 h.';

  sunHoursControlsEl.append(sunHoursTitle, sunDateField, kpisGrid, sunHoursNote);

  const defHeightRow = document.createElement('div');
  defHeightRow.className = 'pv-field pv-mt-md';
  const defHeightLbl = document.createElement('label');
  defHeightLbl.textContent = I18N_SV.step4.solstudieExistingHeightLabel;
  const defHeightInp = document.createElement('input');
  defHeightInp.type = 'number';
  defHeightInp.min = '1';
  defHeightInp.max = '120';
  defHeightInp.step = '0.5';
  defHeightInp.className = 'pv-input';
  defHeightInp.value = String(session.currentSolOverrides.defaultExistingHeightM);
  defHeightInp.setAttribute('data-testid', 'sol-existing-height-input');
  defHeightInp.addEventListener('change', () => {
    const n = Number(defHeightInp.value);
    if (Number.isFinite(n) && n > 0) {
      session.currentSolOverrides = {
        ...session.currentSolOverrides,
        defaultExistingHeightM: n,
      };
      callbacks.onSolstudieOverridesChanged?.(session.currentSolOverrides);
      redrawSolstudie();
    }
  });
  defHeightRow.append(defHeightLbl, defHeightInp);

  const bldgTitle = document.createElement('h4');
  bldgTitle.className = 'pv-panel-subheading';
  bldgTitle.textContent = I18N_SV.step4.solstudieExistingBuildingsHeading;

  const bldgList = document.createElement('div');
  bldgList.className = 'pv-sol-buildings-list';
  const gkBuildFeats = extractGkBuildingFeatures(gkItems, project.layers);
  const existingSpecs = extractExistingBuildings(gkBuildFeats, toShadowOverrides());

  if (existingSpecs.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'pv-hint';
    empty.textContent = I18N_SV.step4.solstudieNoExistingBuildings;
    bldgList.appendChild(empty);
  } else {
    for (const spec of existingSpecs.slice(0, 40)) {
      const row = document.createElement('div');
      row.className = 'pv-sol-building-row';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${spec.label} (${Math.round(spec.heightM)} m)`;

      const demLbl = document.createElement('label');
      demLbl.className = 'pv-sol-check-row';
      const demCb = document.createElement('input');
      demCb.type = 'checkbox';
      demCb.checked = spec.demolished;
      demCb.setAttribute('data-testid', `sol-demolish-${spec.id}`);
      demCb.addEventListener('change', () => {
        const nextDem = demCb.checked
          ? Array.from(new Set([...session.currentSolOverrides.demolishedBuildingIds, spec.id]))
          : session.currentSolOverrides.demolishedBuildingIds.filter((id) => id !== spec.id);
        session.currentSolOverrides = {
          ...session.currentSolOverrides,
          demolishedBuildingIds: nextDem,
        };
        callbacks.onSolstudieOverridesChanged?.(session.currentSolOverrides);
        redrawSolstudie();
      });
      demLbl.append(demCb, document.createTextNode(I18N_SV.step4.solstudieDemolishLabel));
      row.append(nameSpan, demLbl);
      bldgList.appendChild(row);
    }
    if (existingSpecs.length > 40) {
      const more = document.createElement('p');
      more.className = 'pv-hint';
      more.textContent = `Visar de 40 första av ${existingSpecs.length} befintliga byggnader.`;
      bldgList.appendChild(more);
    }
  }

  panelSec.append(
    matrixControlsEl,
    sunHoursControlsEl,
    defHeightRow,
    bldgTitle,
    bldgList,
  );
  panelEl.replaceChildren(panelSec);
  bindCardClearance(card);
  observeViewportResize(viewport, signal, () => {
    if (isDisposed() || session.activeTab !== 'solstudie' || lastSolPageW <= 0 || lastSolPageH <= 0) {
      return;
    }
    const fit = fitSheetCanvasToViewport(solCanvas, viewport, lastSolPageW, lastSolPageH);
    solZoomCtl.setBaseSize(fit.cssW, fit.cssH);
  });

  syncModeUi();

  scheduleRaf(() => {
    if (isDisposed() || session.activeTab !== 'solstudie') return;
    redrawSolstudie();
  });
}
