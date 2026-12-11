import {
  build3dEnvelope,
  exportDetaljplanNgpV4,
  gpkgLayersToEngineLayers,
  listIllustrationStyles,
  type IllustrationStudioDocument,
  type PlanLayersMap,
  type SheetLayoutConfig,
} from '../../engine';
import { CanvasBackend } from '../../render/canvasBackend';
import { computePlanBounds, renderMapToPainter } from '../../render/mapView';
import {
  exportIllustrationsplanPdfBytes,
  renderIllustrationsplanPngDataUrl,
} from '../../sheet/illustrationSheet';
import { createSbkSheetModel } from '../../sheet/sheetModel';
import { exportPlankartaPdfBytes } from '../../sheet/sheetPdf';
import { exportSolstudiePdfBytes } from '../../sheet/solSheet';
import { exportVolymstudiePdfBytes } from '../../sheet/volumeSheet';
import { buildVolumeObjMtl, type ObjMtlResult } from '../../three/objExport';
import {
  renderVolumeSnapshot,
  type VolumeSnapshotOptions,
  type VolumeSnapshotResult,
} from '../../three/volumeScene';
import {
  buildEffectiveDisplayOptions,
  buildGrundkartaItemsForSheet,
  buildPlanProjectForSheet,
} from '../steps/step4Blad';
import { buildDeliveryZipBytes } from '../steps/step5Leverera';
import type {
  AppHost,
  ExportPdfHookOptions,
  ExportSolstudiePdfHookOptions,
} from './types';

interface WindowWithRefHelper extends Window {
  __planverktygetRenderReference1500?: () => string;
  __planverktygetExportSheetPdf?: (opts?: ExportPdfHookOptions) => Promise<Uint8Array>;
  __planverktygetRenderIllustrationPng?: (
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ) => string;
  __planverktygetExportIllustrationPdf?: (
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ) => Promise<Uint8Array>;
  __planverktygetRenderVolumeSnapshot?: (
    styleId?: string,
    opts?: VolumeSnapshotOptions,
  ) => VolumeSnapshotResult;
  __planverktygetExportVolumePdf?: (
    styleId?: string,
    opts?: ExportPdfHookOptions,
  ) => Promise<Uint8Array>;
  __planverktygetBuildVolumeObjMtl?: (styleId?: string) => ObjMtlResult;
  __planverktygetExportSolstudiePdf?: (
    opts?: ExportSolstudiePdfHookOptions,
  ) => Promise<Uint8Array>;
  __planverktygetExportNgpV4?: () => string;
  __planverktygetExportDeliveryZip?: () => Promise<Uint8Array>;
}

function resolveHookSheetConfig(host: AppHost, opts?: ExportPdfHookOptions): SheetLayoutConfig {
  return {
    ...host.state.sheetConfig,
    pageFormat: opts?.pageFormat ?? host.state.sheetConfig.pageFormat,
    orientation: opts?.orientation ?? host.state.sheetConfig.orientation,
    scale: opts?.scale ?? host.state.sheetConfig.scale,
    autoScale: opts?.autoScale ?? host.state.sheetConfig.autoScale,
    columns: opts?.columns ?? host.state.sheetConfig.columns,
  };
}

export function legacyIllustrationStyleId(host: AppHost): string {
  const sid = host.state.illustrationStyleId;
  return (listIllustrationStyles() as readonly string[]).includes(sid) ? sid : 'arkitekt';
}

function ensureHookSynced(host: AppHost): void {
  if (host.state.activeStep === 3 && (host.state.planDoc !== null || host.hasControllerContent())) {
    host.syncControllerToPlanDoc();
  }
}

export function renderIllustrationPngForHook(
  host: AppHost,
  styleId?: string,
  opts?: ExportPdfHookOptions,
): string {
  ensureHookSynced(host);
  const cfg = resolveHookSheetConfig(host, opts);
  const { project } = buildPlanProjectForSheet(host.state.planDoc);
  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );
  const effectiveStyle = styleId ?? host.state.illustrationStudio.studioStyleId;
  const studioForHook: IllustrationStudioDocument = {
    ...host.state.illustrationStudio,
    studioStyleId: effectiveStyle,
  };
  return renderIllustrationsplanPngDataUrl(
    project,
    gkItems,
    cfg,
    effectiveStyle,
    2.5,
    host.state.sheetDisplayOptions,
    studioForHook,
  ).dataUrl;
}

export async function exportIllustrationPdfForHook(
  host: AppHost,
  styleId?: string,
  opts?: ExportPdfHookOptions,
): Promise<Uint8Array> {
  ensureHookSynced(host);
  const cfg = resolveHookSheetConfig(host, opts);
  const { project } = buildPlanProjectForSheet(host.state.planDoc);
  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );
  const effectiveStyle = styleId ?? host.state.illustrationStudio.studioStyleId;
  const studioForHook: IllustrationStudioDocument = {
    ...host.state.illustrationStudio,
    studioStyleId: effectiveStyle,
  };
  return exportIllustrationsplanPdfBytes(
    project,
    gkItems,
    cfg,
    effectiveStyle,
    host.state.sheetDisplayOptions,
    studioForHook,
  );
}

export function renderVolumeSnapshotForHook(
  host: AppHost,
  styleId?: string,
  opts?: VolumeSnapshotOptions,
): VolumeSnapshotResult {
  ensureHookSynced(host);
  const { project } = buildPlanProjectForSheet(host.state.planDoc);
  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );
  return renderVolumeSnapshot(
    {
      planLayers: project.layers,
      grundkartaLayers: gkItems,
      profileId: host.state.sheetConfig.profileId,
      styleId: styleId ?? host.state.volumeStyleId,
    },
    opts,
  );
}

export async function exportVolumePdfForHook(
  host: AppHost,
  styleId?: string,
  opts?: ExportPdfHookOptions,
): Promise<Uint8Array> {
  ensureHookSynced(host);
  const cfg = resolveHookSheetConfig(host, {
    pageFormat: opts?.pageFormat ?? 'A3',
    orientation: opts?.orientation ?? 'landscape',
    ...opts,
  });
  const { project } = buildPlanProjectForSheet(host.state.planDoc);
  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );
  return exportVolymstudiePdfBytes(
    project,
    gkItems,
    cfg,
    styleId ?? host.state.volumeStyleId,
  );
}

export function buildVolumeObjMtlForHook(host: AppHost, styleId?: string): ObjMtlResult {
  ensureHookSynced(host);
  const { project } = buildPlanProjectForSheet(host.state.planDoc);
  const feats =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;
  return buildVolumeObjMtl(feats, {
    styleId: styleId ?? host.state.volumeStyleId,
    profileId: host.state.sheetConfig.profileId,
  });
}

export async function exportSheetPdfForHook(
  host: AppHost,
  opts?: ExportPdfHookOptions,
): Promise<Uint8Array> {
  ensureHookSynced(host);
  const cfg: SheetLayoutConfig = {
    ...host.state.sheetConfig,
    pageFormat: opts?.pageFormat ?? host.state.sheetConfig.pageFormat,
    orientation: opts?.orientation ?? host.state.sheetConfig.orientation,
    scale: opts?.scale ?? host.state.sheetConfig.scale,
    autoScale: opts?.autoScale ?? host.state.sheetConfig.autoScale,
    columns: opts?.columns ?? host.state.sheetConfig.columns,
  };
  const { project } = buildPlanProjectForSheet(host.state.planDoc);
  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );
  const effDisplay = buildEffectiveDisplayOptions(
    host.state.sheetDisplayOptions,
    host.state.extraLayerToggles,
    host.state.sectionLines,
    host.state.activeSectionId,
  );
  const model = createSbkSheetModel(project, cfg, effDisplay);
  const show3d = Boolean(effDisplay.show_3d_inset);
  const insetSnap = show3d
    ? renderVolumeSnapshot(
        {
          planLayers: project.layers,
          grundkartaLayers: gkItems,
          profileId: cfg.profileId,
          styleId: host.state.volumeStyleId,
        },
        { widthPx: 960, heightPx: 600, preset: 'sw' },
      )
    : null;
  return exportPlankartaPdfBytes(
    model,
    project,
    gkItems,
    { labelPositions: host.state.labelPositions },
    {
      showSectionLines: Boolean(effDisplay.show_section_lines),
      sectionLines: host.state.sectionLines.length > 0 ? host.state.sectionLines : undefined,
      show3dInset: show3d,
      inset3dPngBytes: insetSnap?.pngBytes,
    },
  );
}

export function exportNgpV4ForHook(host: AppHost): string {
  ensureHookSynced(host);
  const { project, metadata } = buildPlanProjectForSheet(host.state.planDoc);
  const ngp = exportDetaljplanNgpV4(project.layers, metadata, {
    sourceCrs: project.crs,
  });
  return JSON.stringify(ngp, null, 2);
}

export async function exportDeliveryZipForHook(host: AppHost): Promise<Uint8Array> {
  ensureHookSynced(host);
  const res = await buildDeliveryZipBytes({
    planDoc: host.state.planDoc,
    planFileName: host.state.planFileName,
    crs: host.state.crs,
    grundkartaDoc: host.state.grundkartaDoc,
    grundkartaFileName: host.state.grundkartaFileName,
    grundkartaLayers: host.state.grundkartaLayers,
    sheetConfig: host.state.sheetConfig,
    displayOptions: host.state.sheetDisplayOptions,
    illustrationStyleId: legacyIllustrationStyleId(host),
    volumeStyleId: host.state.volumeStyleId,
    solstudieDates: host.state.solstudieDates,
    solstudieHours: host.state.solstudieHours,
    solstudieOverrides: host.state.solstudieOverrides,
    sectionLines: host.state.sectionLines,
    activeSectionId: host.state.activeSectionId,
    illustrationStudio: host.state.illustrationStudio,
    planbeskrivningState: host.state.planbeskrivningState,
    feedback: host.state.feedback,
  });
  return res.zipBytes;
}

export async function exportSolstudiePdfForHook(
  host: AppHost,
  opts?: ExportSolstudiePdfHookOptions,
): Promise<Uint8Array> {
  ensureHookSynced(host);
  const cfg = resolveHookSheetConfig(host, {
    pageFormat: opts?.pageFormat ?? 'A3',
    orientation: opts?.orientation ?? 'landscape',
    ...opts,
  });
  const { project } = buildPlanProjectForSheet(host.state.planDoc);
  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );
  const baseOv = host.state.solstudieOverrides;
  return exportSolstudiePdfBytes(project, gkItems, cfg, {
    dates: opts?.dates ?? host.state.solstudieDates,
    hours: opts?.hours ?? host.state.solstudieHours,
    overrides: {
      defaultExistingHeightM:
        opts?.defaultExistingHeightM ?? baseOv.defaultExistingHeightM,
      buildingHeightById:
        opts?.buildingHeightById ?? baseOv.buildingHeightById,
      demolishedBuildingIds:
        opts?.demolishedBuildingIds ?? baseOv.demolishedBuildingIds,
    },
  });
}

export function renderReference1500Png(host: AppHost): string {
  const pxPerMm = 150.0 / 25.4;
  const widthPx = 2280;
  const heightPx = 2430;
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const emptyLayers: PlanLayersMap = {
    planomrade: [],
    anvandningsomrade: [],
    egenskapsomrade: [],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };
  const planLayers = host.state.planDoc
    ? gpkgLayersToEngineLayers(host.state.planDoc.layers)
    : emptyLayers;
  const bounds = computePlanBounds(planLayers);
  const baseE = bounds ? 0.5 * (bounds[0] + bounds[2]) : host.state.viewCenter.e;
  const baseN = bounds ? 0.5 * (bounds[1] + bounds[3]) : host.state.viewCenter.n;

  // Match reference/provtryck/karta_1_500.png (crop x=60..2340, y=60..2490 of B2 150 dpi)
  const cropCenterXMm = 1200.0 / pxPerMm;
  const cropCenterYMm = 1275.0 / pxPerMm;
  const centerE = baseE + (cropCenterXMm - 203.0) * 0.5;
  const centerN = baseN - (cropCenterYMm - 217.0) * 0.5;

  const gkItems = buildGrundkartaItemsForSheet(
    host.state.grundkartaDoc,
    host.state.grundkartaLayers,
  );

  const painter = new CanvasBackend(ctx, pxPerMm);
  renderMapToPainter(
    painter,
    {
      planLayers,
      grundkartaLayers: gkItems,
      profileId: host.state.sheetConfig.profileId,
      showGrid: true,
      showGridLabels: false,
      showPlanLabels: true,
      showGrundkartaLabels: true,
    },
    {
      boxMm: [0, 0, widthPx / pxPerMm, heightPx / pxPerMm],
      centerE,
      centerN,
      scale: 500,
      originE: baseE,
      originN: baseN,
      fs: 1.0,
    },
  );
  return canvas.toDataURL('image/png');
}

export function installWindowHooks(host: AppHost): void {
  const winHelper = window as WindowWithRefHelper;
  winHelper.__planverktygetRenderReference1500 = () => renderReference1500Png(host);
  winHelper.__planverktygetExportSheetPdf = (opts) => exportSheetPdfForHook(host, opts);
  winHelper.__planverktygetRenderIllustrationPng = (styleId, opts) =>
    renderIllustrationPngForHook(host, styleId, opts);
  winHelper.__planverktygetExportIllustrationPdf = (styleId, opts) =>
    exportIllustrationPdfForHook(host, styleId, opts);
  winHelper.__planverktygetRenderVolumeSnapshot = (styleId, opts) =>
    renderVolumeSnapshotForHook(host, styleId, opts);
  winHelper.__planverktygetExportVolumePdf = (styleId, opts) =>
    exportVolumePdfForHook(host, styleId, opts);
  winHelper.__planverktygetBuildVolumeObjMtl = (styleId) =>
    buildVolumeObjMtlForHook(host, styleId);
  winHelper.__planverktygetExportSolstudiePdf = (opts) =>
    exportSolstudiePdfForHook(host, opts);
  winHelper.__planverktygetExportNgpV4 = () => exportNgpV4ForHook(host);
  winHelper.__planverktygetExportDeliveryZip = () => exportDeliveryZipForHook(host);
}
