import { ArrowLeftRight, FileCode2, FileDown, Image as ImageIcon } from 'lucide';
import {
  computeSectionProfile,
  formatera,
  pageDimensionsMm,
  type PlanProject,
  type SectionLineDef,
  type SectionMode,
  type SectionProfile,
} from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import {
  computeSectionSheetScale,
  exportSectionPdfBytes,
  exportSectionPngBytes,
  exportSectionSvg,
  renderSectionCanvas,
} from '../../../sheet/sectionSheet';
import { I18N_SV } from '../../i18n-sv';
import { fitSheetCanvasToViewport } from '../physicalModelView';
import {
  buildSectionGrundkartaInput,
  createSectionKeymapController,
  sanitizeFileSlug,
  type SectionKeymapController,
} from './sektionerKeymap';
import {
  attachSheetPreviewZoom,
  buildPlanProjectForSheet,
  makeIcon,
  observeViewportResize,
} from './shared';
import type { BladTabContext } from './types';

export function renderSektionerTab(ctx: BladTabContext): void {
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
    setResizeHandler,
    resolveSectionLinesForProject,
  } = ctx;

  const latestForInit = buildPlanProjectForSheet(state.planDoc);
  resolveSectionLinesForProject(latestForInit.project);

  const getActiveLine = (): SectionLineDef => {
    const found = session.currentSectionLines.find(
      (l) => l.id === session.currentActiveSectionId,
    );
    if (found) return found;
    return session.currentSectionLines[0];
  };

  const commitLines = (): void => {
    callbacks.onSectionLinesChanged?.(
      session.currentSectionLines.map((l) => ({
        ...l,
        a: [l.a[0], l.a[1]],
        b: [l.b[0], l.b[1]],
      })),
      session.currentActiveSectionId,
    );
  };

  const secCanvas = document.createElement('canvas');
  secCanvas.className = 'pv-sheet-canvas';
  secCanvas.setAttribute('data-testid', 'sektion-preview-canvas');

  const viewport = document.createElement('div');
  viewport.className = 'pv-sheet-viewport';
  viewport.appendChild(secCanvas);
  const secZoomCtl = attachSheetPreviewZoom(viewport, secCanvas, signal);
  let lastSecPageW = 0;
  let lastSecPageH = 0;
  const hScaleBySectionId = new Map<string, number>();

  const getActiveHorizontalScale = (lineId: string): number | 'auto' =>
    hScaleBySectionId.get(lineId) ?? 'auto';

  const metaEl = document.createElement('span');
  metaEl.className = 'pv-sheet-meta';
  metaEl.setAttribute('data-testid', 'sektion-summary-meta');

  const computeActiveProfile = (): {
    project: PlanProject;
    line: SectionLineDef;
    profile: SectionProfile;
  } => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const line = getActiveLine();
    const gkInput = buildSectionGrundkartaInput(gkItems, latest.project);
    const profile = computeSectionProfile(latest.project, line, gkInput, {
      profileId: session.currentConfig.profileId,
      shadowOverrides: {
        defaultExistingHeightM: session.currentSolOverrides.defaultExistingHeightM,
        buildingHeightById: session.currentSolOverrides.buildingHeightById,
        demolishedBuildingIds: session.currentSolOverrides.demolishedBuildingIds,
      },
    });
    return { project: latest.project, line, profile };
  };

  const redrawSection = (): void => {
    try {
      const { project: proj, line, profile } = computeActiveProfile();
      const mode: SectionMode = line.mode ?? 'combined';
      const vScale = line.verticalScale ?? 1;
      const hScaleOpt = getActiveHorizontalScale(line.id);
      const pageFmt = session.currentConfig.pageFormat === 'A4' ? 'A4' : 'A3';
      const orient = 'landscape' as const;
      const [pageW, pageH] = pageDimensionsMm({ pageFormat: pageFmt, orientation: orient });
      lastSecPageW = pageW;
      lastSecPageH = pageH;
      const fit = fitSheetCanvasToViewport(secCanvas, viewport, pageW, pageH);
      const renderPxPerMm = Math.min(2.4, Math.max(2.0, fit.cssPxPerMm));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const resolvedHScale = computeSectionSheetScale(profile, {
        horizontalScale: hScaleOpt,
        verticalScale: vScale,
        pageFormat: pageFmt,
        orientation: orient,
      });

      renderSectionCanvas(secCanvas, profile, {
        mode,
        horizontalScale: hScaleOpt,
        verticalScale: vScale,
        project: proj,
        pageFormat: pageFmt,
        orientation: orient,
        profileId: session.currentConfig.profileId,
        pxPerMm: renderPxPerMm * dpr,
        showGrid: true,
        showDimensions: true,
        showLegend: true,
        showKeymap: true,
      });
      secZoomCtl.setBaseSize(fit.cssW, fit.cssH);
      secCanvas.dataset.sectionLabel = line.label;
      secCanvas.dataset.sectionMode = mode;
      secCanvas.dataset.sectionHscale = String(resolvedHScale);
      secCanvas.dataset.sectionVscale = String(vScale);
      secCanvas.dataset.sectionFlip = String(Boolean(line.flip));
      metaEl.textContent = `${line.label} · ${formatera(profile.lengthM, 1)} m · Skala 1:${resolvedHScale} · V-skala ${formatera(vScale, 1)}×`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `Kunde inte rendera sektion: ${msg}`,
      });
    }
  };

  const secSelect = document.createElement('select');
  secSelect.className = 'pv-select';
  secSelect.setAttribute('data-testid', 'sektion-select');

  const syncSectionSelect = (): void => {
    secSelect.replaceChildren();
    for (const l of session.currentSectionLines) {
      const opt = document.createElement('option');
      opt.value = l.id;
      opt.textContent = l.label;
      if (l.id === session.currentActiveSectionId) opt.selected = true;
      secSelect.appendChild(opt);
    }
  };

  const flipBtn = document.createElement('button');
  flipBtn.type = 'button';
  flipBtn.className = 'pv-btn pv-btn-sm';
  flipBtn.setAttribute('data-testid', 'sektion-flip-btn');
  flipBtn.append(makeIcon(ArrowLeftRight), document.createTextNode(I18N_SV.step4.sektionFlipBtn));

  const modeGroup = document.createElement('div');
  modeGroup.className = 'pv-btn-group';
  const modeButtons = new Map<SectionMode, HTMLButtonElement>();
  for (const [mId, mLabel] of [
    ['legal', I18N_SV.step4.sektionModeLegal],
    ['illustrative', I18N_SV.step4.sektionModeIllustrative],
    ['combined', I18N_SV.step4.sektionModeCombined],
  ] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-testid', `sektion-mode-${mId}`);
    btn.textContent = mLabel;
    modeButtons.set(mId, btn);
    modeGroup.appendChild(btn);
  }

  const hScaleSel = document.createElement('select');
  hScaleSel.className = 'pv-select';
  hScaleSel.setAttribute('data-testid', 'sektion-scale-select');
  const autoScaleOpt = document.createElement('option');
  autoScaleOpt.value = 'auto';
  autoScaleOpt.textContent = I18N_SV.step4.scaleAuto;
  hScaleSel.appendChild(autoScaleOpt);
  for (const sVal of [100, 150, 200, 250, 300, 400, 500, 750, 1000, 1250, 1500, 2000, 2500, 5000]) {
    const opt = document.createElement('option');
    opt.value = String(sVal);
    opt.textContent = `1:${sVal}`;
    hScaleSel.appendChild(opt);
  }

  const vScaleSel = document.createElement('select');
  vScaleSel.className = 'pv-select';
  vScaleSel.setAttribute('data-testid', 'sektion-vscale-select');
  for (const [val, lbl] of [
    ['1', '1×'],
    ['1.5', '1,5×'],
    ['2', '2×'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = lbl;
    vScaleSel.appendChild(opt);
  }

  const syncControlsFromActiveLine = (): void => {
    const line = getActiveLine();
    const mode: SectionMode = line.mode ?? 'combined';
    const vScale = line.verticalScale ?? 1;
    const explicitH = hScaleBySectionId.get(line.id);
    syncSectionSelect();
    for (const [mId, btn] of modeButtons) {
      btn.className = mId === mode ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
    }
    hScaleSel.value = explicitH ? String(explicitH) : 'auto';
    vScaleSel.value = String(vScale);
    flipBtn.setAttribute('aria-pressed', String(Boolean(line.flip)));
  };

  const keymapCtl: SectionKeymapController = createSectionKeymapController({
    panelEl,
    state,
    session,
    gkItems,
    signal,
    getActiveLine,
    commitLines,
    updateActiveLine: (patch, commit = true) => updateActiveLine(patch, commit),
    syncControlsFromActiveLine,
    redrawSection,
  });

  const updateActiveLine = (patch: Partial<SectionLineDef>, commit = true): void => {
    const activeId = getActiveLine().id;
    session.currentSectionLines = session.currentSectionLines.map((l) =>
      l.id === activeId ? { ...l, ...patch } : l,
    );
    if (commit) commitLines();
    syncControlsFromActiveLine();
    redrawSection();
    keymapCtl.redrawKeymap();
    keymapCtl.renderPanelSectionList();
  };

  secSelect.addEventListener('change', () => {
    session.currentActiveSectionId = secSelect.value;
    commitLines();
    syncControlsFromActiveLine();
    redrawSection();
    keymapCtl.redrawKeymap();
    keymapCtl.renderPanelSectionList();
  });

  flipBtn.addEventListener('click', () => {
    const cur = getActiveLine();
    updateActiveLine({ flip: !cur.flip });
  });

  for (const [mId, btn] of modeButtons) {
    btn.addEventListener('click', () => {
      updateActiveLine({ mode: mId });
    });
  }

  hScaleSel.addEventListener('change', () => {
    const activeId = getActiveLine().id;
    if (hScaleSel.value === 'auto') {
      hScaleBySectionId.delete(activeId);
    } else {
      const n = Number(hScaleSel.value);
      if (Number.isFinite(n) && n > 0) {
        hScaleBySectionId.set(activeId, n);
      }
    }
    redrawSection();
  });

  vScaleSel.addEventListener('change', () => {
    const v = Number(vScaleSel.value);
    updateActiveLine({ verticalScale: Number.isFinite(v) && v > 0 ? v : 1 });
  });

  const exportSvgBtn = document.createElement('button');
  exportSvgBtn.type = 'button';
  exportSvgBtn.className = 'pv-btn';
  exportSvgBtn.setAttribute('data-testid', 'export-sektion-svg-btn');
  exportSvgBtn.append(
    makeIcon(FileCode2),
    document.createTextNode(I18N_SV.step4.sektionExportSvgBtn),
  );
  exportSvgBtn.addEventListener('click', async () => {
    const { project: proj, line, profile } = computeActiveProfile();
    const mode = line.mode ?? 'combined';
    const svg = exportSectionSvg(profile, {
      mode,
      horizontalScale: getActiveHorizontalScale(line.id),
      verticalScale: line.verticalScale ?? 1,
      project: proj,
      pageFormat: session.currentConfig.pageFormat === 'A4' ? 'A4' : 'A3',
      orientation: 'landscape',
      profileId: session.currentConfig.profileId,
    });
    const slug = sanitizeFileSlug(line.label);
    const fname = `${baseName}_sektion_${slug}_${mode}.svg`;
    await saveBinaryFile(new TextEncoder().encode(svg), fname, 'SVG-vektorbild', '.svg');
    callbacks.onFeedback({
      kind: 'ok',
      message: `${I18N_SV.step4.sektionSvgExportedPrefix}${fname}`,
    });
  });

  const exportPngBtn = document.createElement('button');
  exportPngBtn.type = 'button';
  exportPngBtn.className = 'pv-btn';
  exportPngBtn.setAttribute('data-testid', 'export-sektion-png-btn');
  exportPngBtn.append(
    makeIcon(ImageIcon),
    document.createTextNode(I18N_SV.step4.sektionExportPngBtn),
  );
  exportPngBtn.addEventListener('click', async () => {
    const { project: proj, line, profile } = computeActiveProfile();
    const mode = line.mode ?? 'combined';
    const pngBytes = exportSectionPngBytes(profile, {
      mode,
      horizontalScale: getActiveHorizontalScale(line.id),
      verticalScale: line.verticalScale ?? 1,
      project: proj,
      pageFormat: session.currentConfig.pageFormat === 'A4' ? 'A4' : 'A3',
      orientation: 'landscape',
      profileId: session.currentConfig.profileId,
      pxPerMm: 4.0,
    });
    const slug = sanitizeFileSlug(line.label);
    const fname = `${baseName}_sektion_${slug}_${mode}.png`;
    await saveBinaryFile(pngBytes, fname, 'PNG-bild', '.png');
    callbacks.onFeedback({
      kind: 'ok',
      message: `${I18N_SV.step4.sektionPngExportedPrefix}${fname}`,
    });
  });

  const exportPdfBtn = document.createElement('button');
  exportPdfBtn.type = 'button';
  exportPdfBtn.className = 'pv-btn pv-btn-primary';
  exportPdfBtn.setAttribute('data-testid', 'export-sektion-pdf-btn');
  exportPdfBtn.append(makeIcon(FileDown), document.createTextNode(I18N_SV.step4.sektionExportPdfBtn));
  exportPdfBtn.addEventListener('click', async () => {
    exportPdfBtn.disabled = true;
    try {
      const { project: proj, line, profile } = computeActiveProfile();
      const mode = line.mode ?? 'combined';
      const pdfBytes = await exportSectionPdfBytes(profile, proj, {
        mode,
        horizontalScale: getActiveHorizontalScale(line.id),
        verticalScale: line.verticalScale ?? 1,
        pageFormat: session.currentConfig.pageFormat === 'A4' ? 'A4' : 'A3',
        orientation: 'landscape',
        profileId: session.currentConfig.profileId,
      });
      const slug = sanitizeFileSlug(line.label);
      const fname = `${baseName}_sektion_${slug}_${mode}.pdf`;
      await saveBinaryFile(pdfBytes, fname, 'PDF-dokument', '.pdf');
      callbacks.onFeedback({
        kind: 'ok',
        message: `${I18N_SV.step4.sektionPdfExportedPrefix}${fname}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({ kind: 'err', message: `${I18N_SV.step4.pdfErrorPrefix}${msg}` });
    } finally {
      exportPdfBtn.disabled = false;
    }
  });

  railEl.replaceChildren();

  const card = document.createElement('section');
  card.className = 'pv-card pv-map-card';
  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar pv-ill-toolbar';

  const leftGrp = document.createElement('div');
  leftGrp.className = 'pv-map-toolbar-group';
  const heading = document.createElement('strong');
  heading.textContent = I18N_SV.step4.sektionerHeading;
  const hScaleLbl = document.createElement('label');
  hScaleLbl.className = 'pv-toolbar-field';
  hScaleLbl.textContent = `${I18N_SV.step4.scaleLabel}: `;
  hScaleLbl.appendChild(hScaleSel);
  const vScaleLbl = document.createElement('label');
  vScaleLbl.className = 'pv-toolbar-field';
  vScaleLbl.textContent = `${I18N_SV.step4.sektionVerticalScaleLabel}: `;
  vScaleLbl.appendChild(vScaleSel);
  leftGrp.append(heading, secSelect, flipBtn, modeGroup, hScaleLbl, vScaleLbl, metaEl);

  const rightGrp = document.createElement('div');
  rightGrp.className = 'pv-map-toolbar-group';
  rightGrp.append(exportSvgBtn, exportPngBtn, exportPdfBtn);
  toolbar.append(leftGrp, rightGrp);

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.textContent = `SEKTION \u2014 EJ JURIDISKT BINDANDE \u00b7 ${I18N_SV.step4.catalogAttribution}`;

  if (guidanceBanner) {
    card.append(toolbar, guidanceBanner, viewport, attrib);
  } else {
    card.append(toolbar, viewport, attrib);
  }
  stageNodes.push(card);
  stageEl.replaceChildren(...stageNodes);

  bindCardClearance(card);
  observeViewportResize(viewport, signal, () => {
    if (isDisposed() || session.activeTab !== 'sektioner' || lastSecPageW <= 0 || lastSecPageH <= 0) {
      return;
    }
    const fit = fitSheetCanvasToViewport(secCanvas, viewport, lastSecPageW, lastSecPageH);
    secZoomCtl.setBaseSize(fit.cssW, fit.cssH);
  });

  setResizeHandler(() => {
    if (!isDisposed() && session.activeTab === 'sektioner') {
      keymapCtl.redrawKeymap();
    }
  });

  scheduleRaf(() => {
    if (isDisposed() || session.activeTab !== 'sektioner') return;
    redrawSection();
    keymapCtl.redrawKeymap();
  });
}
