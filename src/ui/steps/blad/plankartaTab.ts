import { FileDown } from 'lucide';
import type { PlanProject } from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import type { GrundkartaLayerRenderItem } from '../../../render/mapView';
import { createSbkSheetModel } from '../../../sheet/sheetModel';
import {
  exportPlankartaPdfBytes,
  renderSheetToCanvas,
  type SheetRenderExtras,
} from '../../../sheet/sheetPdf';
import { renderVolumeSnapshot } from '../../../three/volumeScene';
import { I18N_SV } from '../../i18n-sv';
import { renderTitleblockPanel } from '../../panels/titleblockPanel';
import { fitSheetCanvasToViewport } from '../physicalModelView';
import {
  attachSheetPreviewZoom,
  buildEffectiveDisplayOptions,
  buildPlanProjectForSheet,
  computePlanGeometryFingerprint,
  makeIcon,
  observeViewportResize,
} from './shared';
import type { BladTabContext } from './types';

interface Cached3dInset {
  signature: string;
  pngBytes: Uint8Array;
  image: HTMLImageElement;
  loaded: boolean;
}

export function renderPlankartaTab(ctx: BladTabContext): void {
  const {
    railEl,
    stageEl,
    panelEl,
    state,
    callbacks,
    session,
    metadata,
    gkItems,
    baseName,
    stageNodes,
    guidanceBanner,
    signal,
    isDisposed,
    bindCardClearance,
    scheduleRaf,
    resolveSectionLinesForProject,
  } = ctx;

  let cached3dInset: Cached3dInset | null = null;
  signal.addEventListener(
    'abort',
    () => {
      cached3dInset = null;
    },
    { once: true },
  );

  const ensure3dInsetSnapshot = (
    project: PlanProject,
    items: readonly GrundkartaLayerRenderItem[],
    onImageReady: () => void,
  ): { pngBytes: Uint8Array; image: HTMLImageElement | undefined } => {
    const sig = [
      session.currentConfig.profileId,
      session.currentVolStyle,
      session.currentCamPreset,
      state.planFileName ?? '',
      computePlanGeometryFingerprint(project, items),
    ].join('|');

    if (cached3dInset && cached3dInset.signature === sig) {
      return {
        pngBytes: cached3dInset.pngBytes,
        image:
          cached3dInset.loaded &&
          cached3dInset.image.complete &&
          cached3dInset.image.naturalWidth > 0
            ? cached3dInset.image
            : undefined,
      };
    }

    const snap = renderVolumeSnapshot(
      {
        planLayers: project.layers,
        grundkartaLayers: items,
        profileId: session.currentConfig.profileId,
        styleId: session.currentVolStyle,
      },
      {
        widthPx: 960,
        heightPx: 600,
        preset: session.currentCamPreset === 'top' ? 'sw' : session.currentCamPreset,
      },
    );

    const img = new Image();
    const entry: Cached3dInset = {
      signature: sig,
      pngBytes: snap.pngBytes,
      image: img,
      loaded: false,
    };
    cached3dInset = entry;
    img.onload = () => {
      entry.loaded = true;
      if (!isDisposed() && session.activeTab === 'plankarta') {
        onImageReady();
      }
    };
    img.src = snap.dataUrl;

    if (img.complete && img.naturalWidth > 0) {
      entry.loaded = true;
    }

    return {
      pngBytes: snap.pngBytes,
      image: entry.loaded ? img : undefined,
    };
  };

  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'pv-sheet-canvas';
  previewCanvas.setAttribute('data-testid', 'sheet-preview-canvas');

  const metaEl = document.createElement('span');
  metaEl.className = 'pv-sheet-meta';
  metaEl.setAttribute('data-testid', 'sheet-summary-meta');

  const viewport = document.createElement('div');
  viewport.className = 'pv-sheet-viewport';
  viewport.appendChild(previewCanvas);
  const previewZoomCtl = attachSheetPreviewZoom(viewport, previewCanvas, signal);
  let lastPageW = 0;
  let lastPageH = 0;

  const buildPlankartaExtras = (
    latestProject: PlanProject,
    redrawCb: () => void,
  ): SheetRenderExtras => {
    const showSec = Boolean(session.currentDisplay.show_section_lines);
    const show3d = Boolean(session.currentDisplay.show_3d_inset);
    const lines = showSec ? resolveSectionLinesForProject(latestProject) : undefined;
    let inset3dPngBytes: Uint8Array | undefined;
    let inset3dImage: HTMLImageElement | undefined;
    if (show3d) {
      const snap = ensure3dInsetSnapshot(latestProject, gkItems, redrawCb);
      inset3dPngBytes = snap.pngBytes;
      inset3dImage = snap.image;
    }
    return {
      showSectionLines: showSec,
      sectionLines: lines,
      show3dInset: show3d,
      inset3dPngBytes,
      inset3dImage,
    };
  };

  const redrawPreview = (): void => {
    const latest = buildPlanProjectForSheet(state.planDoc);
    const effDisplay = buildEffectiveDisplayOptions(
      session.currentDisplay,
      state.extraLayerToggles,
      session.currentSectionLines,
      session.currentActiveSectionId,
    );
    const model = createSbkSheetModel(latest.project, session.currentConfig, effDisplay);
    const [pageW, pageH] = model.pageMm;
    lastPageW = pageW;
    lastPageH = pageH;
    const orientLabel =
      session.currentConfig.orientation === 'portrait'
        ? I18N_SV.step4.portrait
        : I18N_SV.step4.landscape;
    metaEl.textContent = `${model.pageFormatLabel} ${orientLabel} · Skala 1:${model.effectiveScale} · ${model.nCols} ${model.nCols === 1 ? 'spalt' : 'spalter'} · ${Math.round(pageW)} × ${Math.round(pageH)} mm`;

    const fit = fitSheetCanvasToViewport(previewCanvas, viewport, pageW, pageH);
    const renderPxPerMm = Math.min(2.2, Math.max(1.2, fit.cssPxPerMm));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    previewCanvas.width = Math.max(1, Math.round(pageW * renderPxPerMm * dpr));
    previewCanvas.height = Math.max(1, Math.round(pageH * renderPxPerMm * dpr));
    previewZoomCtl.setBaseSize(fit.cssW, fit.cssH);

    const extras = buildPlankartaExtras(latest.project, redrawPreview);
    previewCanvas.dataset.showSectionLines = String(Boolean(extras.showSectionLines));
    previewCanvas.dataset.show3dInset = String(Boolean(extras.show3dInset));
    previewCanvas.dataset.has3dInsetImage = String(Boolean(extras.inset3dImage));

    renderSheetToCanvas(
      previewCanvas,
      model,
      latest.project,
      gkItems,
      renderPxPerMm * dpr,
      {
        labelPositions: state.labelPositions,
      },
      extras,
    );
  };

  let isExporting = false;
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'pv-btn pv-btn-primary';
  exportBtn.setAttribute('data-testid', 'export-sheet-pdf-btn');
  exportBtn.append(makeIcon(FileDown), document.createTextNode(I18N_SV.step4.exportPdfBtn));

  const triggerPdfExport = async (): Promise<void> => {
    if (isExporting) return;
    isExporting = true;
    exportBtn.disabled = true;
    exportBtn.textContent = I18N_SV.step4.exportingPdf;
    try {
      const latest = buildPlanProjectForSheet(state.planDoc);
      const effDisplay = buildEffectiveDisplayOptions(
        session.currentDisplay,
        state.extraLayerToggles,
        session.currentSectionLines,
        session.currentActiveSectionId,
      );
      const model = createSbkSheetModel(latest.project, session.currentConfig, effDisplay);
      const extras = buildPlankartaExtras(latest.project, redrawPreview);
      const bytes = await exportPlankartaPdfBytes(
        model,
        latest.project,
        gkItems,
        {
          labelPositions: state.labelPositions,
        },
        extras,
      );
      const filename = `${baseName}_${model.pageFormatLabel}_${session.currentConfig.orientation}.pdf`;
      await saveBinaryFile(bytes, filename, 'PDF-dokument', '.pdf');
      callbacks.onFeedback({
        kind: 'ok',
        message: `${I18N_SV.step4.pdfExportedPrefix}${filename}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step4.pdfErrorPrefix}${msg}`,
      });
    } finally {
      isExporting = false;
      exportBtn.disabled = false;
      exportBtn.replaceChildren(
        makeIcon(FileDown),
        document.createTextNode(I18N_SV.step4.exportPdfBtn),
      );
    }
  };
  exportBtn.addEventListener('click', () => {
    void triggerPdfExport();
  });

  railEl.replaceChildren();

  const card = document.createElement('section');
  card.className = 'pv-card pv-map-card';

  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar pv-ill-toolbar';
  const leftGrp = document.createElement('div');
  leftGrp.className = 'pv-map-toolbar-group';
  const heading = document.createElement('strong');
  heading.textContent = I18N_SV.step4.title;
  leftGrp.append(heading, metaEl);
  const rightGrp = document.createElement('div');
  rightGrp.className = 'pv-map-toolbar-group';
  rightGrp.appendChild(exportBtn);
  toolbar.append(leftGrp, rightGrp);

  const attrib = document.createElement('p');
  attrib.className = 'pv-attrib';
  attrib.textContent = I18N_SV.step4.catalogAttribution;

  if (guidanceBanner) {
    card.append(toolbar, guidanceBanner, viewport, attrib);
  } else {
    card.append(toolbar, viewport, attrib);
  }
  stageNodes.push(card);
  stageEl.replaceChildren(...stageNodes);

  renderTitleblockPanel(
    panelEl,
    {
      config: session.currentConfig,
      metadata,
      displayOptions: session.currentDisplay,
      collapsedSections: state.collapsedPanelSections,
    },
    {
      onConfigChanged: (next) => {
        session.currentConfig = next;
        callbacks.onSheetConfigChanged(next);
        redrawPreview();
      },
      onMetadataChanged: (patch) => {
        callbacks.onMetadataChanged(patch);
        redrawPreview();
      },
      onDisplayOptionsChanged: (patch) => {
        session.currentDisplay = { ...session.currentDisplay, ...patch };
        callbacks.onDisplayOptionsChanged(patch);
        redrawPreview();
      },
    },
  );
  bindCardClearance(card);
  observeViewportResize(viewport, signal, () => {
    if (isDisposed() || session.activeTab !== 'plankarta' || lastPageW <= 0 || lastPageH <= 0) {
      return;
    }
    const fit = fitSheetCanvasToViewport(previewCanvas, viewport, lastPageW, lastPageH);
    previewZoomCtl.setBaseSize(fit.cssW, fit.cssH);
  });

  scheduleRaf(() => {
    if (isDisposed() || session.activeTab !== 'plankarta') return;
    redrawPreview();
  });
}
