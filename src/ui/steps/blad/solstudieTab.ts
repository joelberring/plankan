import { FileDown } from 'lucide';
import {
  build3dEnvelope,
  computePlanCentroid,
  computePlanRawBounds,
  computeSunHoursGrid,
  extractExistingBuildings,
  extractGkBuildingFeatures,
  formatera,
  pageDimensionsMm,
  pointInPolygon2D,
  pointToPolygonDistance2D,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  type Envelope3DResult,
  type ExistingBuildingSpec,
  type PlanProject,
  type ShadowOverrides,
  type SunHoursGridResult,
} from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import { resolveUniformCellScale } from '../../../sheet/sol/helpers';
import { DEFAULT_SOL_DATES } from '../../../sheet/sol/types';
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

function getActiveEnvelope(proj: PlanProject): Envelope3DResult {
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
}

function resolveSolCanvasWorldPoint(
  ev: MouseEvent,
  solCanvas: HTMLCanvasElement,
  proj: PlanProject,
  session: BladTabContext['session'],
): { wx: number; wy: number; mmPerM: number } | null {
  const rect = solCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const [pageW, pageH] = pageDimensionsMm(session.currentConfig);
  const pageMmX = ((ev.clientX - rect.left) / rect.width) * pageW;
  const pageMmY = ((ev.clientY - rect.top) / rect.height) * pageH;
  const m = Math.min(pageW, pageH) <= 310 ? 8.0 : 10.0;
  const headerH = 14.0;
  const rawBounds = computePlanRawBounds(proj.layers) ?? [142330, 6582345, 142470, 6582455];

  if (session.currentSolMode === 'sunhours') {
    const mapTop = m + headerH;
    const mapW = pageW - 2 * m;
    const mapH = pageH - m - 26.0 - mapTop;
    if (pageMmX < m || pageMmX > m + mapW || pageMmY < mapTop || pageMmY > mapTop + mapH) {
      return null;
    }
    const mmPerM = 1000.0 / Math.max(1, resolveUniformCellScale(rawBounds, mapW, mapH));
    const cx = 0.5 * (rawBounds[0] + rawBounds[2]);
    const cy = 0.5 * (rawBounds[1] + rawBounds[3]);
    return {
      wx: cx + (pageMmX - (m + mapW * 0.5)) / mmPerM,
      wy: cy - (pageMmY - (mapTop + mapH * 0.5)) / mmPerM,
      mmPerM,
    };
  }

  const gridTop = m + headerH;
  const gridLeft = m + 16.0;
  const gridW = pageW - m - gridLeft;
  const gridH = pageH - m - 22.0 - gridTop;
  const activeDates = (
    session.currentSolDates.length > 0 ? session.currentSolDates : DEFAULT_SOL_DATES
  ).slice(0, 6);
  const activeHours = (
    session.currentSolHours.length > 0 ? session.currentSolHours : SOL_DEFAULT_HOURS
  ).slice(0, 6);
  const nRows = Math.max(1, activeDates.length);
  const nCols = Math.max(1, activeHours.length);
  const cellGap = 3.0;
  const cellW = (gridW - (nCols - 1) * cellGap) / nCols;
  const cellTotalH = (gridH - (nRows - 1) * cellGap) / nRows;
  const cellMapH = Math.max(12.0, cellTotalH - 4.6);
  const mmPerM = 1000.0 / Math.max(1, resolveUniformCellScale(rawBounds, cellW, cellMapH));
  const crs = proj.metadata?.crs_plan || proj.crs || 'EPSG:3011';
  const centroid = computePlanCentroid(proj.layers, crs);

  for (let r = 0; r < nRows; r++) {
    const rowY = gridTop + r * (cellTotalH + cellGap);
    if (pageMmY < rowY || pageMmY > rowY + cellMapH) continue;
    for (let c = 0; c < nCols; c++) {
      const cellX = gridLeft + c * (cellW + cellGap);
      if (pageMmX < cellX || pageMmX > cellX + cellW) continue;
      return {
        wx: centroid.easting + (pageMmX - (cellX + cellW * 0.5)) / mmPerM,
        wy: centroid.northing - (pageMmY - (rowY + cellMapH * 0.5)) / mmPerM,
        mmPerM,
      };
    }
  }
  return null;
}

function hitTestExistingBuilding(
  wx: number,
  wy: number,
  mmPerM: number,
  specs: readonly ExistingBuildingSpec[],
): ExistingBuildingSpec | null {
  for (const spec of specs) {
    for (const poly of spec.polygons) {
      if (pointInPolygon2D(wx, wy, poly)) return spec;
    }
  }
  const tolM = Math.max(1.0, 2.0 / Math.max(0.05, mmPerM));
  let best: ExistingBuildingSpec | null = null;
  let bestDist = tolM;
  for (const spec of specs) {
    for (const poly of spec.polygons) {
      const d = pointToPolygonDistance2D(wx, wy, poly);
      if (d <= bestDist) {
        bestDist = d;
        best = spec;
      }
    }
  }
  return best;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  textContent?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent !== undefined) node.textContent = textContent;
  return node;
}

export function renderSolstudieTab(ctx: BladTabContext): void {
  const {
    railEl,
    stageEl,
    panelEl,
    state,
    callbacks,
    session,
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

  const makeKpiCard = (label: string, testId: string) => {
    const kpiCard = el('div', 'pv-kpi-card');
    kpiCard.setAttribute('data-testid', testId);
    const lblEl = el('div', 'pv-kpi-label', label);
    const valEl = el('div', 'pv-kpi-value', '—');
    const subEl = el('div', 'pv-kpi-sub');
    kpiCard.append(lblEl, valEl, subEl);
    return { card: kpiCard, valueEl: valEl, subEl };
  };
  const kpiOpenArea = makeKpiCard(I18N_SV.step4.solstudieKpiOpenArea, 'sol-kpi-open-area');
  const kpiAreaGe5h = makeKpiCard(I18N_SV.step4.solstudieKpiAreaGe5h, 'sol-kpi-area-ge5h');
  const kpiShareGe5h = makeKpiCard(I18N_SV.step4.solstudieKpiShareGe5h, 'sol-kpi-share-ge5h');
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

  const exportSolPdfBtn = el('button', 'pv-btn pv-btn-primary');
  exportSolPdfBtn.type = 'button';
  exportSolPdfBtn.setAttribute('data-testid', 'export-solstudie-pdf-btn');
  exportSolPdfBtn.append(makeIcon(FileDown), document.createTextNode(I18N_SV.step4.solstudieExportPdfBtn));
  exportSolPdfBtn.addEventListener('click', async () => {
    exportSolPdfBtn.disabled = true;
    try {
      const latest = buildPlanProjectForSheet(state.planDoc);
      const bytes = await exportSolstudiePdfBytes(latest.project, gkItems, session.currentConfig, {
        dates: session.currentSolDates,
        hours: session.currentSolHours,
        overrides: toShadowOverrides(),
      });
      const fname = `${baseName}_solstudie_${session.currentConfig.pageFormat}.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      callbacks.onFeedback({ kind: 'ok', message: `${I18N_SV.step4.solstudiePdfExportedPrefix}${fname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({ kind: 'err', message: `${I18N_SV.step4.pdfErrorPrefix}${msg}` });
    } finally {
      exportSolPdfBtn.disabled = false;
    }
  });

  const exportSunHoursPdfBtn = el('button', 'pv-btn pv-btn-primary');
  exportSunHoursPdfBtn.type = 'button';
  exportSunHoursPdfBtn.setAttribute('data-testid', 'sol-sunhours-export-pdf-btn');
  exportSunHoursPdfBtn.append(makeIcon(FileDown), document.createTextNode(I18N_SV.step4.solstudieExportSunHoursPdfBtn));
  exportSunHoursPdfBtn.addEventListener('click', async () => {
    exportSunHoursPdfBtn.disabled = true;
    try {
      const { project: latestProject, options } = computeSunHoursBundle();
      const bytes = await exportSunHoursPdfBytes(latestProject, gkItems, session.currentConfig, options);
      const fname = `${baseName}_soltimmeskarta_${session.currentSunHoursDate}_${session.currentConfig.pageFormat}.pdf`;
      await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      callbacks.onFeedback({ kind: 'ok', message: `${I18N_SV.step4.solstudieSunHoursPdfExportedPrefix}${fname}` });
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

  const card = el('section', 'pv-card pv-map-card');
  const toolbar = el('div', 'pv-map-toolbar pv-ill-toolbar');
  const leftGrp = el('div', 'pv-map-toolbar-group');
  leftGrp.append(el('strong', '', I18N_SV.step4.solstudieHeading), modeTabs);
  const rightGrp = el('div', 'pv-map-toolbar-group');
  rightGrp.append(exportSolPdfBtn, exportSunHoursPdfBtn);
  toolbar.append(leftGrp, rightGrp);

  const attrib = el('p', 'pv-attrib', `SOLSTUDIE \u2014 EJ JURIDISKT BINDANDE \u00b7 ${I18N_SV.step4.catalogAttribution}`);
  attrib.setAttribute('data-testid', 'solstudie-footer-attrib');

  if (guidanceBanner) card.append(toolbar, guidanceBanner, viewport, attrib);
  else card.append(toolbar, viewport, attrib);
  stageNodes.push(card);
  stageEl.replaceChildren(...stageNodes);

  // Right panel controls: Matrix (Dates, Hours, Custom Date/Time) + SunHours (Date, KPIs) + Shared Overrides
  const panelSec = el('section', 'pv-card pv-panel-section');
  const dateTitle = el('h3', 'pv-card-title', I18N_SV.step4.solstudieDatesLabel);
  const dateGrid = el('div', 'pv-sol-check-grid');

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
      renderBldgList();
    }
  });
  defHeightRow.append(defHeightLbl, defHeightInp);

  const bldgTitle = el('h4', 'pv-panel-subheading', I18N_SV.step4.solstudieExistingBuildingsHeading);
  const bldgSearchInp = el('input', 'pv-input pv-sol-bldg-search');
  bldgSearchInp.type = 'search';
  bldgSearchInp.placeholder = 'Sök byggnad…';
  bldgSearchInp.setAttribute('aria-label', 'Sök befintlig byggnad');
  bldgSearchInp.setAttribute('data-testid', 'sol-bldg-search');

  const bldgCountMeta = el('p', 'pv-hint pv-sol-bldg-meta');
  bldgCountMeta.setAttribute('data-testid', 'sol-bldg-count');
  const bldgList = el('div', 'pv-sol-buildings-list');

  let bldgSearchQuery = '';
  let selectedBldgId: string | null = null;
  const rowByBldgId = new Map<string, HTMLDivElement>();

  const getExistingSpecs = (): { project: PlanProject; specs: ExistingBuildingSpec[] } => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const gkBuildFeats = extractGkBuildingFeatures(gkItems, latest.project.layers);
    return {
      project: latest.project,
      specs: extractExistingBuildings(gkBuildFeats, toShadowOverrides()),
    };
  };

  const syncSelectedRowClasses = (): void => {
    for (const [id, row] of rowByBldgId.entries()) {
      const isSel = id === selectedBldgId;
      row.classList.toggle('is-selected', isSel);
      if (isSel) row.setAttribute('data-selected', 'true');
      else row.removeAttribute('data-selected');
    }
    if (selectedBldgId) solCanvas.dataset.selectedBuildingId = selectedBldgId;
    else delete solCanvas.dataset.selectedBuildingId;
  };

  function renderBldgList(): void {
    const { specs: allSpecs } = getExistingSpecs();
    rowByBldgId.clear();
    bldgList.replaceChildren();

    if (allSpecs.length === 0) {
      bldgSearchInp.hidden = true;
      bldgCountMeta.hidden = true;
      bldgList.appendChild(el('p', 'pv-hint', I18N_SV.step4.solstudieNoExistingBuildings));
      return;
    }

    bldgSearchInp.hidden = false;
    bldgCountMeta.hidden = false;
    const q = bldgSearchQuery.trim().toLowerCase();
    const filtered = q
      ? allSpecs.filter((s) => s.label.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
      : allSpecs;

    bldgCountMeta.textContent = q
      ? `Visar ${filtered.length} av ${allSpecs.length} byggnader`
      : `${allSpecs.length} byggnader · Klicka i kartan eller listan`;

    if (filtered.length === 0) {
      bldgList.appendChild(el('p', 'pv-hint', `Inga byggnader matchar «${bldgSearchQuery.trim()}».`));
      return;
    }

    for (const spec of filtered) {
      const row = el('div', 'pv-sol-building-row');
      if (spec.id === selectedBldgId) {
        row.classList.add('is-selected');
        row.setAttribute('data-selected', 'true');
      }
      if (spec.demolished) row.classList.add('is-demolished');
      row.setAttribute('data-testid', `sol-bldg-row-${spec.id}`);

      const nameSpan = el('span', '', `${spec.label} (${Math.round(spec.heightM)} m)`);
      const demLbl = el('label', 'pv-sol-check-row');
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
        row.classList.toggle('is-demolished', demCb.checked);
        callbacks.onSolstudieOverridesChanged?.(session.currentSolOverrides);
        redrawSolstudie();
      });
      demLbl.append(demCb, document.createTextNode(I18N_SV.step4.solstudieDemolishLabel));

      row.addEventListener('click', (ev) => {
        if (ev.target instanceof Node && demLbl.contains(ev.target)) return;
        selectedBldgId = spec.id;
        syncSelectedRowClasses();
      });

      row.append(nameSpan, demLbl);
      bldgList.appendChild(row);
      rowByBldgId.set(spec.id, row);
    }
  }

  bldgSearchInp.addEventListener('input', () => {
    bldgSearchQuery = bldgSearchInp.value;
    renderBldgList();
  });

  solCanvas.addEventListener(
    'mousemove',
    (ev) => {
      const { project: latestProj, specs } = getExistingSpecs();
      const worldPt = specs.length > 0 ? resolveSolCanvasWorldPoint(ev, solCanvas, latestProj, session) : null;
      const hit = worldPt ? hitTestExistingBuilding(worldPt.wx, worldPt.wy, worldPt.mmPerM, specs) : null;
      solCanvas.style.cursor = hit ? 'pointer' : '';
    },
    { signal },
  );

  solCanvas.addEventListener(
    'click',
    (ev) => {
      const { project: latestProj, specs } = getExistingSpecs();
      if (specs.length === 0) return;
      const worldPt = resolveSolCanvasWorldPoint(ev, solCanvas, latestProj, session);
      if (!worldPt) return;
      const hit = hitTestExistingBuilding(worldPt.wx, worldPt.wy, worldPt.mmPerM, specs);
      if (hit) {
        selectedBldgId = hit.id;
        const q = bldgSearchQuery.trim().toLowerCase();
        if (q !== '' && !hit.label.toLowerCase().includes(q) && !hit.id.toLowerCase().includes(q)) {
          bldgSearchQuery = '';
          bldgSearchInp.value = '';
        }
        renderBldgList();
        syncSelectedRowClasses();
        const row = rowByBldgId.get(hit.id);
        if (row && typeof row.scrollIntoView === 'function') {
          row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      } else if (selectedBldgId !== null) {
        selectedBldgId = null;
        syncSelectedRowClasses();
      }
    },
    { signal },
  );

  renderBldgList();

  panelSec.append(
    matrixControlsEl,
    sunHoursControlsEl,
    defHeightRow,
    bldgTitle,
    bldgSearchInp,
    bldgCountMeta,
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
