/**
 * Vector PDF, SVG & Canvas sheet renderer for Illustrationsplan (classic 5 styles + German/Nordic studio styles).
 *
 * Supports:
 * - `layoutMode === 'frameless'`: full-bleed warm/themed paper with wide edge-to-edge map
 *   above an editorial German competition-style caption strip (editable title, subtitle,
 *   compact visual mini-legend, scalebar, minimal north arrow, and mandatory attribution).
 * - `layoutMode === 'classic'` (or when `studioDoc` is omitted): preserves the classic
 *   sidebar municipal sheet layout for 100% parity with `f6VisualVariants.spec.ts`.
 */

import { PDFDocument } from 'pdf-lib';
import {
  createDefaultStudioDocument,
  generateIllustrationsplan,
  getIllustrationStyle,
  NON_BINDING_BANNER,
  pageDimensionsMm,
  resolveStudioTheme,
  type IllustrationStudioDocument,
  type PlanProject,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
} from '../engine';
import { CanvasBackend } from '../render/canvasBackend';
import {
  renderIllustrationStudioMapToPainter,
  type StudioInteractiveOverlay,
} from '../render/illustrationStudioRenderer';
import type { MapPainter } from '../render/mapPainter';
import {
  renderIllustrationsplanToPainter,
  type GrundkartaLayerRenderItem,
} from '../render/mapView';
import { embedArimoFontSet, PdfBackend, PT_PER_MM, PT_TO_MM } from '../render/pdfBackend';
import { SvgBackend } from '../render/svgBackend';
import { drawClassicIllustrationChrome } from './ill/classicSheet';
import { drawFramelessEditorialCaptionStrip } from './ill/framelessStrip';
import { computeIllustrationSheetMapViewport, LEGACY_STYLE_IDS } from './ill/viewport';

export {
  computeIllustrationSheetMapViewport,
  type IllustrationSheetViewportResult,
} from './ill/viewport';

export function renderIllustrationsplanSheetToPainter(
  painter: MapPainter,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId?: string,
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
  interactiveOverlay?: StudioInteractiveOverlay,
): void {
  const effectiveStyleId = styleId ?? studioDoc?.studioStyleId ?? 'arkitekt';
  const layoutMode = studioDoc?.layoutMode ?? 'classic';
  const theme = resolveStudioTheme(effectiveStyleId);
  const st = LEGACY_STYLE_IDS.has(effectiveStyleId)
    ? getIllustrationStyle(effectiveStyleId)
    : theme.baseIllustrationStyle;
  const vpInfo = computeIllustrationSheetMapViewport(project, config, studioDoc);
  const { pageW, pageH, mapBox, mapVp, effectiveScale, rawBounds } = vpInfo;

  // Synthesize illustration features deterministically if absent on project layers
  let planLayers = project.layers;
  let rotationByUuid: Record<string, number> = {};
  if (planLayers.illustration_yta.length === 0 && planLayers.anvandningsomrade.length > 0) {
    const synth = generateIllustrationsplan(planLayers);
    planLayers = {
      ...planLayers,
      illustration_yta: synth.illustration_yta,
      illustration_linje: synth.illustration_linje,
      illustration_punkt: synth.illustration_punkt,
    };
    rotationByUuid = synth.rotationByUuid;
  }

  // Sheet background
  painter.save();
  painter.setFill(layoutMode === 'frameless' ? theme.paper : '#FFFFFF', 1.0);
  painter.beginPath();
  painter.rect(0, 0, pageW, pageH);
  painter.fill('nonzero');
  painter.restore();

  // 1. Main Illustrationsplan map
  const useLegacyClassicMap =
    !studioDoc && LEGACY_STYLE_IDS.has(effectiveStyleId) && !interactiveOverlay;

  if (useLegacyClassicMap) {
    renderIllustrationsplanToPainter(
      painter,
      { planLayers, grundkartaLayers, profileId: config.profileId },
      mapVp,
      st.style_id,
      { rotationByUuid, showGrid: true, showGrundkartaLabels: true },
    );
  } else {
    const renderDoc: IllustrationStudioDocument = studioDoc
      ? { ...studioDoc, studioStyleId: effectiveStyleId }
      : {
          ...createDefaultStudioDocument(project.metadata?.plannamn),
          layoutMode: 'classic',
          studioStyleId: effectiveStyleId,
        };
    renderIllustrationStudioMapToPainter(
      painter,
      {
        planLayers,
        grundkartaLayers,
        profileId: config.profileId,
        showGrid: layoutMode === 'classic',
        showGrundkartaLabels: true,
        rotationByUuid,
      },
      mapVp,
      renderDoc,
      interactiveOverlay,
    );
  }

  if (layoutMode === 'frameless') {
    const capDoc = studioDoc ?? createDefaultStudioDocument(project.metadata?.plannamn);
    drawFramelessEditorialCaptionStrip(
      painter,
      pageW,
      pageH,
      mapBox,
      effectiveScale,
      config,
      project,
      theme,
      capDoc,
    );
    return;
  }

  drawClassicIllustrationChrome({
    painter,
    project,
    planLayers,
    grundkartaLayers,
    config,
    effectiveStyleId,
    theme,
    st,
    mapBox,
    mapVp,
    effectiveScale,
    rawBounds,
    displayOptions,
  });
}

export function renderIllustrationsplanSheetToCanvas(
  canvas: HTMLCanvasElement,
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  pxPerMm = 3.0,
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
  interactiveOverlay?: StudioInteractiveOverlay,
): void {
  const [pageW, pageH] = pageDimensionsMm(config);
  canvas.width = Math.max(100, Math.round(pageW * pxPerMm));
  canvas.height = Math.max(100, Math.round(pageH * pxPerMm));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const backend = new CanvasBackend(ctx, pxPerMm);
  renderIllustrationsplanSheetToPainter(
    backend,
    project,
    grundkartaLayers,
    config,
    styleId,
    displayOptions,
    studioDoc,
    interactiveOverlay,
  );
}

export function renderIllustrationsplanPngDataUrl(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  pxPerMm = 3.0,
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
): { dataUrl: string; pngBytes: Uint8Array; widthPx: number; heightPx: number } {
  const canvas = document.createElement('canvas');
  renderIllustrationsplanSheetToCanvas(
    canvas,
    project,
    grundkartaLayers,
    config,
    styleId,
    pxPerMm,
    displayOptions,
    studioDoc,
  );
  const dataUrl = canvas.toDataURL('image/png');
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const pngBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) pngBytes[i] = bin.charCodeAt(i);
  return {
    dataUrl,
    pngBytes,
    widthPx: canvas.width,
    heightPx: canvas.height,
  };
}

export async function exportIllustrationsplanPdfBytes(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
): Promise<Uint8Array> {
  const effectiveStyleId = styleId || studioDoc?.studioStyleId || 'arkitekt';
  const theme = resolveStudioTheme(effectiveStyleId);
  const [pageW, pageH] = pageDimensionsMm(config);
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  const titleLabel =
    studioDoc?.caption.title.trim() ||
    `${project.metadata?.plannamn || 'Detaljplan'} \u2014 Illustrationsplan (${theme.label})`;
  doc.setTitle(titleLabel);
  doc.setProducer('Planverktyget (pdf-lib)');
  doc.setCreator('Planverktyget');
  doc.setSubject(
    `Illustrationsplan (${theme.label}), ${config.pageFormat} ${config.orientation}. ${NON_BINDING_BANNER}. K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen`,
  );
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const page = doc.addPage([pageW * PT_PER_MM, pageH * PT_PER_MM]);
  const fonts = await embedArimoFontSet(doc, page);
  const backend = new PdfBackend(doc, page, fonts, pageH);

  renderIllustrationsplanSheetToPainter(
    backend,
    project,
    grundkartaLayers,
    config,
    effectiveStyleId,
    displayOptions,
    studioDoc,
  );
  backend.flush();
  return doc.save();
}

export function exportIllustrationsplanSvgString(
  project: PlanProject,
  grundkartaLayers: readonly GrundkartaLayerRenderItem[],
  config: SheetLayoutConfig,
  styleId = 'arkitekt',
  displayOptions: SheetDisplayOptions = {},
  studioDoc?: IllustrationStudioDocument,
): string {
  const effectiveStyleId = styleId || studioDoc?.studioStyleId || 'arkitekt';
  const [pageW, pageH] = pageDimensionsMm(config);
  const backend = new SvgBackend(pageW, pageH, 'ill_clip');
  renderIllustrationsplanSheetToPainter(
    backend,
    project,
    grundkartaLayers,
    config,
    effectiveStyleId,
    displayOptions,
    studioDoc,
  );
  return backend.toSvgString();
}

export { PT_TO_MM };
