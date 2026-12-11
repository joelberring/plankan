import { createElement, FileJson, FilePlus2, FolderOpen, Layers, Maximize2, Plus, Save, Timer, ZoomIn, ZoomOut } from 'lucide';
import {
  NEUTRAL_PROFILE_ID,
  BoverketCatalog,
  CATALOG_ATTRIBUTION,
  CRS_FRIENDLY_NAMES,
  KOMMUNER,
  defaultCrsForKommun,
  defaultProfileForKommun,
  extractPlanMetadata,
  findKommun,
  formatProvisions,
  getProfile,
  gpkgLayersToEngineLayers,
  isSweref99Epsg,
  parseEpsgCode,
  SWEREF99_ZONER,
  validateDetaljplan,
  type Kommun,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanTemplateId,
} from '../../engine';
import {
  DEFAULT_ARC_MAX_SAGITTA_M,
} from '../../io/dxf';
import {
  exportGpkg,
  getCachedEngineFeaturesForGpkgLayer,
  getDocumentCrsString,
  getLayerSummary,
  isGrundkartaGpkg,
  isPlanGpkg,
  loadGpkg,
  type GpkgDocument,
} from '../../io/gpkg';
import { importDetaljplanNgpV4 } from '../../io/ngpImport';
import { openBinaryFile, saveBinaryFile, usesDownloadFallback } from '../../io/files';
import { setElementTooltip } from '../tooltip';
import {
  isDwgBytesHeader,
  parseDwgToGpkgInWorker,
  parseDxfToGpkgInWorker,
} from '../../io/workerRunner';
import { CanvasBackend } from '../../render/canvasBackend';
import { GrundkartaBitmapCache } from '../../render/grundkartaCache';
import {
  chooseMapFitScale,
  computePlanBounds,
  computeRobustGrundkartaBounds,
  getFilteredGkSublayerFeatures,
  MAP_SCALE_CHOICES,
  paperMmToWorld,
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type MapViewport,
} from '../../render/mapView';
import { getSwedishLayerLabel, I18N_SV } from '../i18n-sv';
import { makeCollapsibleCard } from '../panels/collapsible';
import {
  renderGrundkartaLayerPanel,
  type GrundkartaLayerState,
} from '../panels/layerPanel';
import { syncScaleSelect } from '../scaleSelect';
import { classifyWheelNav } from '../tools/wheelNav';

export interface CadUnderlayRef {
  readonly fileName: string;
  readonly doc: GpkgDocument;
  readonly colorOverride: string;
}

export interface Step1State {
  planDoc: GpkgDocument | null;
  planFileName: string | null;
  grundkartaDoc: GpkgDocument | null;
  grundkartaFileName: string | null;
  cadUnderlays?: readonly CadUnderlayRef[];
  grundkartaLayers: GrundkartaLayerState[];
  collapsedGkGroups: Set<string>;
  viewCenter: { e: number; n: number };
  viewOrigin: { e: number; n: number };
  scaleDenominator: number;
  crs: string;
  catalog?: BoverketCatalog;
  profileId?: string;
  autoFitGrundkarta?: boolean;
  isDetailCollapsed?: boolean;
  collapsedPanelSections?: Set<string>;
  planMetadata?: PlanMetadata;
  feedback: { kind: 'ok' | 'err'; message: string } | null;
}

export interface Step1Callbacks {
  onAutoFitApplied?: () => void;
  onToggleDetailCollapsed?: (collapsed: boolean) => void;
  onCreateNewPlan: (templateId?: PlanTemplateId) => void;
  onOpenAbout?: () => void;
  onMetadataChanged?: (patch: Partial<PlanMetadata>) => void;
  onProfileChanged?: (profileId: string) => void;
  onOpenPlanMetadataModal?: () => void;
  shouldConfirmUnsavedFileChanges?: () => boolean;
  onConfirmUnsavedBeforeOpen?: () => Promise<boolean>;
  onPlanLoaded: (doc: GpkgDocument, fileName: string, rawBytes: Uint8Array, opts?: { readonly fromImport?: boolean }) => void;
  onPlanSaved: (fileName: string, savedBytes: Uint8Array) => void;
  onGrundkartaLoaded: (doc: GpkgDocument, fileName: string, rawBytes: Uint8Array) => void;
  onCadUnderlayAdded?: (doc: GpkgDocument, fileName: string) => void;
  onRemoveCadUnderlay?: (fileName: string) => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onViewChanged: (centerE: number, centerN: number, scaleDenominator: number) => void;
  onCrsChanged: (crs: string) => void;
  onCursorMoved: (n: number, e: number) => void;
  onGrundkartaLayersChanged: () => void;
  onStartTaraChallenge?: () => void;
}

const CSS_PX_PER_MM = 96.0 / 25.4;

function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 16): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function createArchitecturalGroundBackdropSvg(className: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 1440 900');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  svg.setAttribute('aria-hidden', 'true');

  const el = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number>,
  ): SVGElementTagNameMap[K] => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  // Light drawing paper ground
  svg.appendChild(el('rect', { x: 0, y: 0, width: 1440, height: 900, fill: '#F8F9FA' }));

  const mapGroup = el('g', { transform: 'rotate(-16 720 450)' });

  // Soft muted amber/sage/slate lot fills behind the centered card
  mapGroup.append(
    el('polygon', {
      points: '520,255 685,255 685,485 520,485',
      fill: '#F7EAC4',
      'fill-opacity': '0.58',
    }),
    el('polygon', {
      points: '685,255 880,255 880,435 685,435',
      fill: '#DCE6DF',
      'fill-opacity': '0.68',
    }),
    el('polygon', {
      points: '685,435 880,435 880,585 685,585',
      fill: '#F2D6CB',
      'fill-opacity': '0.50',
    }),
    el('polygon', {
      points: '520,485 685,485 685,585 520,585',
      fill: '#E5E9ED',
      'fill-opacity': '0.62',
    }),
  );

  // Subtle topographic contour arcs
  for (const d of [
    'M -120 180 Q 180 120 420 220 T 940 160 T 1520 210',
    'M -120 220 Q 190 165 430 260 T 950 195 T 1520 245',
    'M -120 680 Q 240 620 510 700 T 1060 640 T 1560 700',
    'M -120 725 Q 260 665 530 740 T 1080 680 T 1560 745',
    'M 940 110 C 1030 160, 1080 260, 1010 340 C 950 400, 1080 490, 1210 470',
    'M 975 135 C 1045 180, 1085 260, 1030 325 C 980 378, 1080 455, 1190 440',
  ]) {
    mapGroup.appendChild(
      el('path', {
        d,
        fill: 'none',
        stroke: '#D3D9DF',
        'stroke-width': '1',
      }),
    );
  }

  // Street grid corridors (primary + dashed centerlines)
  const streetLines = [
    [470, -120, 470, 1020],
    [520, -120, 520, 1020],
    [880, -120, 880, 1020],
    [930, -120, 930, 1020],
    [-120, 205, 1560, 205],
    [-120, 255, 1560, 255],
    [-120, 585, 1560, 585],
    [-120, 635, 1560, 635],
  ];
  for (const [x1, y1, x2, y2] of streetLines) {
    mapGroup.appendChild(
      el('line', { x1, y1, x2, y2, stroke: '#CBD2D9', 'stroke-width': '1.2' }),
    );
  }

  // Dashed street centerlines
  for (const [x1, y1, x2, y2] of [
    [495, -120, 495, 1020],
    [905, -120, 905, 1020],
    [-120, 230, 1560, 230],
    [-120, 610, 1560, 610],
  ]) {
    mapGroup.appendChild(
      el('line', {
        x1,
        y1,
        x2,
        y2,
        stroke: '#D5DCE2',
        'stroke-width': '1',
        'stroke-dasharray': '8 6',
      }),
    );
  }

  // Property parcel boundaries
  for (const [x1, y1, x2, y2] of [
    [160, -80, 160, 205],
    [320, 255, 320, 585],
    [220, 415, 470, 415],
    [685, 255, 685, 585],
    [520, 435, 880, 435],
    [1110, 255, 1110, 585],
    [930, 410, 1460, 410],
    [660, 635, 660, 960],
    [1080, 635, 1080, 960],
  ]) {
    mapGroup.appendChild(
      el('line', { x1, y1, x2, y2, stroke: '#C6CED6', 'stroke-width': '1' }),
    );
  }

  // Outer plan boundary emphasis around central quarter
  mapGroup.appendChild(
    el('rect', {
      x: 520,
      y: 255,
      width: 360,
      height: 330,
      fill: 'none',
      stroke: '#9AA5B1',
      'stroke-width': '1.6',
      'stroke-dasharray': '10 4 2 4',
    }),
  );

  // Architectural building footprints with subtle ridge diagonals
  const buildings: ReadonlyArray<readonly [number, number, number, number]> = [
    [190, 65, 110, 64],
    [335, 95, 95, 72],
    [555, 75, 145, 78],
    [735, 95, 105, 58],
    [1010, 75, 130, 68],
    [235, 295, 175, 80],
    [260, 445, 140, 92],
    [555, 295, 100, 110],
    [715, 290, 125, 78],
    [710, 465, 130, 82],
    [975, 295, 95, 80],
    [1145, 285, 145, 76],
    [985, 445, 110, 95],
    [1165, 455, 105, 80],
    [535, 675, 95, 125],
    [715, 680, 135, 86],
    [965, 680, 88, 115],
  ];
  for (const [bx, by, bw, bh] of buildings) {
    mapGroup.appendChild(
      el('rect', {
        x: bx,
        y: by,
        width: bw,
        height: bh,
        fill: '#EDF1F5',
        stroke: '#BDC6D0',
        'stroke-width': '1',
      }),
    );
    mapGroup.appendChild(
      el('line', {
        x1: bx + 8,
        y1: by + bh * 0.5,
        x2: bx + bw - 8,
        y2: by + bh * 0.5,
        stroke: '#D2DAE2',
        'stroke-width': '0.8',
      }),
    );
  }

  // Subtle SWEREF coordinate crosses
  for (const [cx, cy] of [
    [240, 170],
    [600, 170],
    [1020, 170],
    [240, 520],
    [1020, 520],
    [600, 760],
  ]) {
    mapGroup.append(
      el('line', { x1: cx - 7, y1: cy, x2: cx + 7, y2: cy, stroke: '#B8C2CC', 'stroke-width': '1' }),
      el('line', { x1: cx, y1: cy - 7, x2: cx, y2: cy + 7, stroke: '#B8C2CC', 'stroke-width': '1' }),
    );
  }

  svg.appendChild(mapGroup);
  return svg;
}

function formatMetaValue(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  return String(val);
}

function emptyPlanLayers(): PlanLayersMap {
  return {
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
}

function tryNormalizeSweref99(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /EPSG[:/]+(?:\d+[:/]+)?(\d{4,6})$/i.exec(trimmed);
  const normalized = match ? `EPSG:${match[1]}` : trimmed.toUpperCase();
  try {
    const code = parseEpsgCode(normalized);
    return isSweref99Epsg(code) ? `EPSG:${code}` : null;
  } catch {
    return null;
  }
}

function detectNgpTargetCrs(jsonText: string, activeCrs: string): string {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const crsObj = parsed.crs as { properties?: { name?: unknown } } | undefined;
      const fromCrs = tryNormalizeSweref99(crsObj?.properties?.name);
      if (fromCrs) return fromCrs;

      const metaObj = parsed.planmetadata as { crs_plan?: unknown } | undefined;
      const fromMeta = tryNormalizeSweref99(metaObj?.crs_plan);
      if (fromMeta) return fromMeta;

      if (Array.isArray(parsed.features)) {
        for (const f of parsed.features) {
          if (!f || typeof f !== 'object') continue;
          const props = (f as { properties?: Record<string, unknown> }).properties;
          if (!props) continue;
          const typ = String(props.objekt_typ ?? props.featureType ?? props.objekttyp ?? '').toLowerCase();
          if (typ.includes('planomr') || props.plan_uuid) {
            const fromFeature = tryNormalizeSweref99(props.crs_plan);
            if (fromFeature) return fromFeature;
          }
        }
      }
    }
  } catch {
    // Let importDetaljplanNgpV4 surface JSON parse errors clearly
  }
  return tryNormalizeSweref99(activeCrs) ?? 'EPSG:3011';
}

export function renderStep1Underlag(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step1State,
  callbacks: Step1Callbacks,
): () => void {
  railEl.replaceChildren();
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  const importNgpGeojsonBytes = async (bytes: Uint8Array, fileName: string): Promise<void> => {
    const rawText = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    const catalog = state.catalog ?? BoverketCatalog.load();
    const targetCrs = detectNgpTargetCrs(rawText, state.crs);
    const result = importDetaljplanNgpV4(rawText, { targetCrs, catalog });
    const gpkgBytes = await exportGpkg(result.doc);
    const lowerName = fileName.toLowerCase();
    const outName = lowerName.endsWith('.geojson')
      ? fileName.replace(/\.geojson$/i, '.gpkg')
      : lowerName.endsWith('.json')
        ? fileName.replace(/\.json$/i, '.gpkg')
        : `${fileName}.gpkg`;
    callbacks.onPlanLoaded(result.doc, outName, gpkgBytes, { fromImport: true });

    const unknownPart =
      result.unknownProvisionCodes.length > 0
        ? ` ${I18N_SV.step1.importNgpUnknownCodesPrefix}${result.unknownProvisionCodes.join(', ')}.`
        : '';
    const extraWarning =
      result.unknownProvisionCodes.length === 0 && result.warnings.length > 0
        ? ` (${result.warnings[0]})`
        : '';
    callbacks.onFeedback({
      kind: 'ok',
      message: `${I18N_SV.step1.importNgpSuccessPrefix}${fileName} (${result.importedCount} objekt, ${result.targetCrs}).${unknownPart}${extraWarning}`,
    });
  };

  const handleOpenPlan = async (): Promise<void> => {
    if (callbacks.shouldConfirmUnsavedFileChanges?.() && callbacks.onConfirmUnsavedBeforeOpen) {
      const proceed = await callbacks.onConfirmUnsavedBeforeOpen();
      if (!proceed) return;
    }
    let isNgpFile = false;
    try {
      const opened = await openBinaryFile(
        ['.gpkg', '.geojson', '.json'],
        'Planprojekt (.gpkg, .geojson)',
      );
      if (!opened) return;
      const lower = opened.name.toLowerCase();
      if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
        isNgpFile = true;
        await importNgpGeojsonBytes(opened.bytes, opened.name);
        return;
      }
      const doc = await loadGpkg(opened.bytes);
      if (isGrundkartaGpkg(doc) && !isPlanGpkg(doc)) {
        callbacks.onFeedback({ kind: 'err', message: I18N_SV.step1.wrongFileGrundkarta });
        return;
      }
      callbacks.onPlanLoaded(doc, opened.name, opened.bytes);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const prefix = isNgpFile ? I18N_SV.step1.importNgpErrorPrefix : I18N_SV.step1.loadErrorPrefix;
      callbacks.onFeedback({
        kind: 'err',
        message: `${prefix}${msg}`,
      });
    }
  };

  const handleOpenNgp = async (): Promise<void> => {
    try {
      const opened = await openBinaryFile(
        ['.geojson', '.json'],
        'NGP v4.1 Detaljplan (.geojson, .json)',
      );
      if (!opened) return;
      await importNgpGeojsonBytes(opened.bytes, opened.name);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.importNgpErrorPrefix}${msg}`,
      });
    }
  };

  const handleSavePlan = async (): Promise<void> => {
    if (!state.planDoc) return;
    try {
      const bytes = await exportGpkg(state.planDoc);
      const outName = state.planFileName ?? 'detaljplan.gpkg';
      const saved = await saveBinaryFile(bytes, outName, 'GeoPackage (.gpkg)', '.gpkg');
      if (saved) {
        callbacks.onPlanSaved(outName, bytes);
        const suffix = usesDownloadFallback() ? ' (sparad i Hämtade filer)' : '';
        callbacks.onFeedback({ kind: 'ok', message: `${I18N_SV.step1.saveSuccess}${suffix}` });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.saveErrorPrefix}${msg}`,
      });
    }
  };

  let dxfSourceCrs = state.crs;
  let dxfProgressEl: HTMLProgressElement | null = null;
  let dxfProgressTextEl: HTMLElement | null = null;

  const processGrundkartaBytes = async (
    bytes: Uint8Array,
    fileName: string,
    asUnderlay = false,
  ): Promise<void> => {
    const lowerName = fileName.toLowerCase();
    const looksLikeDwg = lowerName.endsWith('.dwg') || isDwgBytesHeader(bytes);
    if (looksLikeDwg) {
      if (dxfProgressEl) {
        dxfProgressEl.hidden = false;
        dxfProgressEl.value = 0;
      }
      if (dxfProgressTextEl) {
        dxfProgressTextEl.hidden = false;
        dxfProgressTextEl.textContent = 'Läser DWG i bakgrundstråd… 0 %';
      }
      const { doc, gpkgBytes, stats } = await parseDwgToGpkgInWorker(bytes, {
        sourceCrs: dxfSourceCrs,
        targetCrs: state.crs,
        arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
        onProgress: (phase, percent) => {
          if (dxfProgressEl) dxfProgressEl.value = percent;
          if (dxfProgressTextEl) dxfProgressTextEl.textContent = `${phase} ${percent} %`;
        },
      });
      const outName = lowerName.endsWith('.dwg')
        ? fileName.replace(/\.dwg$/i, '.gpkg')
        : `${fileName}.gpkg`;
      if (dxfProgressEl) dxfProgressEl.hidden = true;
      if (dxfProgressTextEl) dxfProgressTextEl.hidden = true;
      if (asUnderlay && callbacks.onCadUnderlayAdded) {
        callbacks.onCadUnderlayAdded(doc, fileName);
      } else {
        callbacks.onGrundkartaLoaded(doc, outName, gpkgBytes);
      }
      if (stats.skipped > 0) {
        callbacks.onFeedback({
          kind: 'ok',
          message: `DWG inläst (${stats.totalFeatures} objekt). ${stats.skipped} specialobjekt kunde inte tolkas och hoppades över — spara som ASCII DXF i CAD som reserv om något saknas.`,
        });
      }
      return;
    }

    const looksLikeDxf = lowerName.endsWith('.dxf');
    if (looksLikeDxf) {
      if (dxfProgressEl) {
        dxfProgressEl.hidden = false;
        dxfProgressEl.value = 0;
      }
      if (dxfProgressTextEl) {
        dxfProgressTextEl.hidden = false;
        dxfProgressTextEl.textContent = 'Läser DXF i bakgrundstråd… 0 %';
      }
      const { doc, gpkgBytes, stats } = await parseDxfToGpkgInWorker(bytes, {
        sourceCrs: dxfSourceCrs,
        targetCrs: state.crs,
        arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
        onProgress: (phase, percent) => {
          if (dxfProgressEl) dxfProgressEl.value = percent;
          if (dxfProgressTextEl) dxfProgressTextEl.textContent = `${phase} ${percent} %`;
        },
      });
      const outName = fileName.replace(/\.dxf$/i, '.gpkg');
      if (dxfProgressEl) dxfProgressEl.hidden = true;
      if (dxfProgressTextEl) dxfProgressTextEl.hidden = true;
      if (asUnderlay && callbacks.onCadUnderlayAdded) {
        callbacks.onCadUnderlayAdded(doc, fileName);
      } else {
        callbacks.onGrundkartaLoaded(doc, outName, gpkgBytes);
      }
      if (stats.skipped > 0) {
        callbacks.onFeedback({
          kind: 'ok',
          message: `DXF inläst (${stats.totalFeatures} objekt, ${stats.skipped} okända objekt hoppades över).`,
        });
      }
      return;
    }

    const doc = await loadGpkg(bytes);
    if (isPlanGpkg(doc) && !isGrundkartaGpkg(doc)) {
      callbacks.onFeedback({ kind: 'err', message: I18N_SV.step1.wrongFilePlan });
      return;
    }
    if (asUnderlay && callbacks.onCadUnderlayAdded) {
      callbacks.onCadUnderlayAdded(doc, fileName);
    } else {
      callbacks.onGrundkartaLoaded(doc, fileName, bytes);
    }
  };

  const handleOpenGrundkarta = async (): Promise<void> => {
    try {
      const opened = await openBinaryFile(['.gpkg', '.dxf', '.dwg'], 'Grundkarta (.gpkg, .dxf, .dwg)');
      if (!opened) return;
      await processGrundkartaBytes(opened.bytes, opened.name, false);
    } catch (err: unknown) {
      if (dxfProgressEl) dxfProgressEl.hidden = true;
      if (dxfProgressTextEl) dxfProgressTextEl.hidden = true;
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
      });
    }
  };

  const handleAddCadUnderlay = async (): Promise<void> => {
    try {
      const opened = await openBinaryFile(
        ['.dwg', '.dxf', '.gpkg'],
        'CAD-underlag från A/L (.dwg, .dxf, .gpkg)',
      );
      if (!opened) return;
      await processGrundkartaBytes(opened.bytes, opened.name, true);
    } catch (err: unknown) {
      if (dxfProgressEl) dxfProgressEl.hidden = true;
      if (dxfProgressTextEl) dxfProgressTextEl.hidden = true;
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
      });
    }
  };

  const handleSaveGrundkarta = async (): Promise<void> => {
    if (!state.grundkartaDoc) return;
    try {
      const bytes = await exportGpkg(state.grundkartaDoc);
      const outName = state.grundkartaFileName?.endsWith('.gpkg')
        ? state.grundkartaFileName
        : 'grundkarta.gpkg';
      const saved = await saveBinaryFile(bytes, outName, 'Grundkarta (.gpkg)', '.gpkg');
      if (saved) {
        const suffix = usesDownloadFallback() ? ' (sparad i Hämtade filer)' : '';
        callbacks.onFeedback({
          kind: 'ok',
          message: `Grundkarta (.gpkg) sparad separat.${suffix}`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({
        kind: 'err',
        message: `${I18N_SV.step1.saveErrorPrefix}${msg}`,
      });
    }
  };

  // Prepare engine layers once for this render
  const planLayers: PlanLayersMap = state.planDoc
    ? gpkgLayersToEngineLayers(state.planDoc.layers)
    : emptyPlanLayers();

  const convertedGkByTable = new Map<string, readonly PlanLayersMap['planomrade'][number][]>();
  if (state.grundkartaDoc) {
    for (const [tName, raw] of Object.entries(state.grundkartaDoc.layers)) {
      convertedGkByTable.set(tName, getCachedEngineFeaturesForGpkgLayer(raw));
    }
  }
  const convertedUnderlayByFile = new Map<
    string,
    Map<string, readonly PlanLayersMap['planomrade'][number][]>
  >();
  for (const ul of state.cadUnderlays ?? []) {
    const byTbl = new Map<string, readonly PlanLayersMap['planomrade'][number][]>();
    for (const [tName, raw] of Object.entries(ul.doc.layers)) {
      byTbl.set(tName, getCachedEngineFeaturesForGpkgLayer(raw));
    }
    convertedUnderlayByFile.set(ul.fileName, byTbl);
  }

  const buildGkRenderItems = (): GrundkartaLayerRenderItem[] => {
    const items: GrundkartaLayerRenderItem[] = [];
    for (const lState of state.grundkartaLayers) {
      const sourceMap = lState.isCadUnderlay && lState.sourceFileName
        ? convertedUnderlayByFile.get(lState.sourceFileName)
        : convertedGkByTable;
      const converted = sourceMap?.get(lState.tableName);
      if (!converted) continue;
      items.push({
        tableName: lState.tableName,
        sourceDxfLayer: lState.sourceDxfLayer,
        sourceFileName: lState.sourceFileName,
        visible: lState.visible,
        opacity: lState.opacity,
        colorOverride: lState.colorOverride,
        features: getFilteredGkSublayerFeatures(converted, lState.sourceDxfLayer),
      });
    }
    return items;
  };
  const cachedGkRenderItems = buildGkRenderItems();

  // Left rail kept empty in Steg 1 (full-bleed map + floating right inspector + bottom-left drawer)

  // Center stage: Full-bleed interactive map viewport + floating bottom-right zoom pill
  const mapCard = document.createElement('section');
  mapCard.className = 'pv-card pv-map-card';

  const scaleSelect = document.createElement('select');
  scaleSelect.id = 'pv-scale-select';
  scaleSelect.className = 'pv-select';
  scaleSelect.setAttribute('data-testid', 'scale-select');
  const scaleChoices = Array.from(
    new Set([...MAP_SCALE_CHOICES, Math.round(state.scaleDenominator)]),
  ).sort((a, b) => a - b);
  for (const s of scaleChoices) {
    const opt = document.createElement('option');
    opt.value = String(s);
    opt.textContent = `1:${s}`;
    if (s === Math.round(state.scaleDenominator)) opt.selected = true;
    scaleSelect.appendChild(opt);
  }

  const crsSelect = document.createElement('select');
  crsSelect.id = 'pv-crs-select';
  crsSelect.className = 'pv-select';
  crsSelect.setAttribute('data-testid', 'crs-select');
  for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
    const epsg = `EPSG:${epsgStr}`;
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = `${zon.name} (${epsg})`;
    if (epsg === state.crs.toUpperCase()) opt.selected = true;
    crsSelect.appendChild(opt);
  }
  crsSelect.addEventListener('change', () => {
    callbacks.onCrsChanged(crsSelect.value);
  });

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'pv-btn pv-btn-sm';
  zoomInBtn.setAttribute('aria-label', I18N_SV.step1.zoomIn);
  setElementTooltip(zoomInBtn, { title: I18N_SV.step1.zoomIn, side: 'top' });
  zoomInBtn.setAttribute('data-testid', 'zoom-in-btn');
  zoomInBtn.appendChild(makeIcon(ZoomIn));

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'pv-btn pv-btn-sm';
  zoomOutBtn.setAttribute('aria-label', I18N_SV.step1.zoomOut);
  setElementTooltip(zoomOutBtn, { title: I18N_SV.step1.zoomOut, side: 'top' });
  zoomOutBtn.setAttribute('data-testid', 'zoom-out-btn');
  zoomOutBtn.appendChild(makeIcon(ZoomOut));

  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'pv-btn pv-btn-sm';
  fitBtn.setAttribute('data-testid', 'fit-plan-btn');
  fitBtn.setAttribute('aria-label', I18N_SV.step1.fitToPlan);
  setElementTooltip(fitBtn, { title: I18N_SV.step1.fitToPlan, side: 'top' });
  fitBtn.append(makeIcon(Maximize2), document.createTextNode('Anpassa'));

  const zoomPill = document.createElement('div');
  zoomPill.className = 'pv-zoom-pill';
  zoomPill.append(zoomOutBtn, scaleSelect, zoomInBtn, fitBtn);

  const viewportEl = document.createElement('div');
  viewportEl.className = 'pv-map-viewport';

  const canvas = document.createElement('canvas');
  canvas.className = 'pv-map-canvas';
  canvas.setAttribute('data-testid', 'map-canvas');
  viewportEl.appendChild(canvas);

  mapCard.append(viewportEl, zoomPill);
  stageEl.appendChild(mapCard);

  // Interactive pan/zoom state (kept local for 60 fps redraws without DOM rebuilds)
  let localCenterE = state.viewCenter.e;
  let localCenterN = state.viewCenter.n;
  let localScale = state.scaleDenominator;
  let rafId = 0;
  let destroyed = false;
  let pendingAutoFit = Boolean(state.autoFitGrundkarta);
  let isZooming = false;
  let zoomDebounceTimer: number | null = null;
  const gkCache = new GrundkartaBitmapCache();

  const currentViewport = (): MapViewport => {
    const rect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, rect.width || 900);
    const cssH = Math.max(240, rect.height || 500);
    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;
    return {
      boxMm: [0, 0, wMm, hMm],
      centerE: localCenterE,
      centerN: localCenterN,
      scale: localScale,
      originE: state.viewOrigin.e,
      originN: state.viewOrigin.n,
      fs: 1.0,
    };
  };

  const fitBoundsInSafeViewport = (
    bounds: readonly [number, number, number, number],
  ): void => {
    const vpRect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, vpRect.width || 1440);
    const cssH = Math.max(240, vpRect.height || 900);

    const panelRect = panelEl.getBoundingClientRect();
    const padRight =
      panelRect.width > 0 && panelRect.height > 0
        ? Math.max(16, vpRect.right - panelRect.left + 12)
        : 16;

    const headerEl = document.querySelector<HTMLElement>('.pv-header');
    const headerRect = headerEl?.getBoundingClientRect();
    const padTop =
      headerRect && headerRect.height > 0
        ? Math.max(72, headerRect.bottom - vpRect.top + 12)
        : 76;

    const drawerEl = stageEl.querySelector<HTMLElement>('[data-testid="underlag-detail-drawer"]');
    const drawerRect = drawerEl?.getBoundingClientRect();
    const sbEl = document.querySelector<HTMLElement>('.pv-statusbar');
    const sbRect = sbEl?.getBoundingClientRect();
    let padBottom = 64;
    if (sbRect && sbRect.height > 0) {
      padBottom = Math.max(padBottom, vpRect.bottom - sbRect.top + 12);
    }
    if (drawerRect && drawerRect.height > 0 && !drawerEl?.classList.contains('is-collapsed')) {
      padBottom = Math.max(padBottom, Math.min(280, vpRect.bottom - drawerRect.top + 12));
    }

    const padLeft = 16;
    const safeW = Math.max(200, cssW - padLeft - padRight);
    const safeH = Math.max(180, cssH - padTop - padBottom);

    isZooming = false;
    gkCache.invalidate();
    localScale = chooseMapFitScale(
      Math.max(10, bounds[2] - bounds[0]),
      Math.max(10, bounds[3] - bounds[1]),
      safeW / CSS_PX_PER_MM,
      safeH / CSS_PX_PER_MM,
    );

    const bCenterE = 0.5 * (bounds[0] + bounds[2]);
    const bCenterN = 0.5 * (bounds[1] + bounds[3]);
    const safeCenterXPx = padLeft + safeW * 0.5;
    const safeCenterYPx = padTop + safeH * 0.5;
    const offsetXMm = (safeCenterXPx - cssW * 0.5) / CSS_PX_PER_MM;
    const offsetYMm = (safeCenterYPx - cssH * 0.5) / CSS_PX_PER_MM;
    const mmPerM = 1000.0 / localScale;
    localCenterE = bCenterE - offsetXMm / mmPerM;
    localCenterN = bCenterN + offsetYMm / mmPerM;

    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
  };

  const drawNow = (): void => {
    if (destroyed) return;
    const rect = viewportEl.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || 900));
    const cssH = Math.max(240, Math.round(rect.height || 500));
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (pendingAutoFit) {
      pendingAutoFit = false;
      callbacks.onAutoFitApplied?.();
      if (!computePlanBounds(planLayers) && cachedGkRenderItems.length > 0) {
        const robust = computeRobustGrundkartaBounds(cachedGkRenderItems);
        if (robust) {
          fitBoundsInSafeViewport(robust.bounds);
        }
      }
    }

    const vp = currentViewport();
    canvas.dataset.scale = String(Math.round(localScale));
    canvas.dataset.centerE = String(localCenterE);
    canvas.dataset.centerN = String(localCenterN);
    canvas.dataset.pxPerMm = String(CSS_PX_PER_MM * dpr);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const pxPerMm = CSS_PX_PER_MM * dpr;
    gkCache.drawToContext(ctx, {
      layers: cachedGkRenderItems,
      vp,
      viewPxW: targetW,
      viewPxH: targetH,
      dpr,
      pxPerMm,
      showLabels: true,
      isZooming,
    });

    const painter = new CanvasBackend(ctx, pxPerMm);
    renderMapToPainter(
      painter,
      {
        planLayers,
        grundkartaLayers: cachedGkRenderItems,
        profileId: state.profileId ?? NEUTRAL_PROFILE_ID,
        showGrid: true,
        showGridLabels: true,
        showPlanLabels: true,
        showGrundkartaLabels: true,
        skipBackground: true,
        skipGrundkarta: true,
      },
      vp,
    );
  };

  const scheduleDraw = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      drawNow();
    });
  };

  scaleSelect.addEventListener('change', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Number(scaleSelect.value) || 500;
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  zoomInBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.max(20, localScale / 1.25);
    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  zoomOutBtn.addEventListener('click', () => {
    isZooming = false;
    gkCache.invalidate();
    localScale = Math.min(20000, localScale * 1.25);
    syncScaleSelect(scaleSelect, localScale);
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
    scheduleDraw();
  });

  fitBtn.addEventListener('click', () => {
    let bounds = computePlanBounds(planLayers);
    if (!bounds && cachedGkRenderItems.length > 0) {
      bounds = computeRobustGrundkartaBounds(cachedGkRenderItems)?.bounds ?? null;
    }
    if (bounds) {
      fitBoundsInSafeViewport(bounds);
      scheduleDraw();
    }
  });

  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartCenterE = localCenterE;
  let dragStartCenterN = localCenterN;

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    isDragging = true;
    viewportEl.classList.add('is-panning');
    canvas.setPointerCapture(ev.pointerId);
    dragStartX = ev.clientX;
    dragStartY = ev.clientY;
    dragStartCenterE = localCenterE;
    dragStartCenterN = localCenterN;
  });

  canvas.addEventListener('pointermove', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const xMm = (ev.clientX - rect.left) / CSS_PX_PER_MM;
    const yMm = (ev.clientY - rect.top) / CSS_PX_PER_MM;
    const vp = currentViewport();
    const [we, wn] = paperMmToWorld(xMm, yMm, vp);
    callbacks.onCursorMoved(wn, we);

    if (!isDragging) return;
    const dxMm = (ev.clientX - dragStartX) / CSS_PX_PER_MM;
    const dyMm = (ev.clientY - dragStartY) / CSS_PX_PER_MM;
    const mPerMm = localScale / 1000.0;
    localCenterE = dragStartCenterE - dxMm * mPerMm;
    localCenterN = dragStartCenterN + dyMm * mPerMm;
    scheduleDraw();
  });

  const endDrag = (): void => {
    if (!isDragging) return;
    isDragging = false;
    viewportEl.classList.remove('is-panning');
    callbacks.onViewChanged(localCenterE, localCenterN, localScale);
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const action = classifyWheelNav(ev);
      if (action.kind === 'pan') {
        const mPerMm = localScale / 1000.0;
        localCenterE += (action.deltaXPx / CSS_PX_PER_MM) * mPerMm;
        localCenterN -= (action.deltaYPx / CSS_PX_PER_MM) * mPerMm;
        callbacks.onViewChanged(localCenterE, localCenterN, localScale);
        scheduleDraw();
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const xMm = (ev.clientX - rect.left) / CSS_PX_PER_MM;
      const yMm = (ev.clientY - rect.top) / CSS_PX_PER_MM;
      const vpBefore = currentViewport();
      const [cursorE, cursorN] = paperMmToWorld(xMm, yMm, vpBefore);

      const nextScale = Math.max(20, Math.min(20000, localScale * action.scaleFactor));
      localScale = nextScale;

      const [, , wMm, hMm] = vpBefore.boxMm;
      const mmPerM = 1000.0 / localScale;
      localCenterE = cursorE - (xMm - wMm * 0.5) / mmPerM;
      localCenterN = cursorN + (yMm - hMm * 0.5) / mmPerM;

      isZooming = true;
      if (zoomDebounceTimer !== null) {
        window.clearTimeout(zoomDebounceTimer);
      }
      zoomDebounceTimer = window.setTimeout(() => {
        zoomDebounceTimer = null;
        isZooming = false;
        gkCache.invalidate();
        scheduleDraw();
      }, 140);

      syncScaleSelect(scaleSelect, localScale);
      callbacks.onViewChanged(localCenterE, localCenterN, localScale);
      scheduleDraw();
    },
    { passive: false },
  );

  const resizeObserver = new ResizeObserver(() => {
    scheduleDraw();
  });
  resizeObserver.observe(viewportEl);
  scheduleDraw();

  // Below the map: collapsible drawer with the layer tables and the engine summary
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
    scheduleDraw();
  });

  detailBar.append(detailSummary, detailToggleBtn);

  const detailEl = document.createElement('div');
  detailEl.className = 'pv-stage-detail';
  detailEl.setAttribute('data-testid', 'underlag-detail');
  detailDrawer.append(detailBar, detailEl);
  stageEl.appendChild(detailDrawer);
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

  // Right inspector panel
  const title = document.createElement('h2');
  title.className = 'pv-card-title';
  title.textContent = 'Underlag & Koordinatsystem';
  const { card: actionCard, body: actionBody } = makeCollapsibleCard(
    title,
    'step1:actions',
    state.collapsedPanelSections,
  );

  const crsField = document.createElement('div');
  crsField.className = 'pv-field';
  const crsFieldLbl = document.createElement('label');
  crsFieldLbl.htmlFor = 'pv-crs-select';
  crsFieldLbl.textContent = I18N_SV.step1.crsLabel;
  crsField.append(crsFieldLbl, crsSelect);

  const intro = document.createElement('p');
  intro.className = 'pv-muted pv-mt-sm';
  intro.textContent = I18N_SV.step1.intro;

  const btnRow = document.createElement('div');
  btnRow.className = 'pv-btn-row pv-mt-md';

  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = state.planDoc ? 'pv-btn' : 'pv-btn pv-btn-primary';
  newBtn.setAttribute('data-testid', 'new-plan-btn');
  newBtn.append(makeIcon(FilePlus2), document.createTextNode(I18N_SV.step2.newPlanBtn));
  newBtn.addEventListener('click', () => callbacks.onCreateNewPlan());

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'pv-btn';
  openBtn.setAttribute('data-testid', 'open-gpkg-btn');
  openBtn.append(makeIcon(FolderOpen), document.createTextNode(I18N_SV.step1.openPlanBtn));
  openBtn.addEventListener('click', () => void handleOpenPlan());

  const ngpBtn = document.createElement('button');
  ngpBtn.type = 'button';
  ngpBtn.className = 'pv-btn';
  ngpBtn.setAttribute('data-testid', 'open-ngp-btn');
  ngpBtn.append(makeIcon(FileJson), document.createTextNode(I18N_SV.step1.importNgpBtn));
  ngpBtn.addEventListener('click', () => void handleOpenNgp());

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'pv-btn';
  saveBtn.setAttribute('data-testid', 'save-gpkg-btn');
  saveBtn.disabled = !state.planDoc;
  saveBtn.append(makeIcon(Save), document.createTextNode(I18N_SV.step1.savePlanBtn));
  saveBtn.addEventListener('click', () => void handleSavePlan());

  const gkBtn = document.createElement('button');
  gkBtn.type = 'button';
  gkBtn.className = 'pv-btn';
  gkBtn.setAttribute('data-testid', 'open-grundkarta-btn');
  gkBtn.append(makeIcon(Layers), document.createTextNode(I18N_SV.step1.openGrundkartaBtn));
  gkBtn.addEventListener('click', () => void handleOpenGrundkarta());

  const addUnderlayBtn = document.createElement('button');
  addUnderlayBtn.type = 'button';
  addUnderlayBtn.className = 'pv-btn';
  addUnderlayBtn.setAttribute('data-testid', 'add-cad-underlay-btn');
  addUnderlayBtn.title = 'Lägg till extra CAD-ritning (t.ex. situationsplan från A/L) utöver grundkartan';
  addUnderlayBtn.append(makeIcon(Layers), document.createTextNode('Lägg till CAD-underlag (A/L)'));
  addUnderlayBtn.addEventListener('click', () => void handleAddCadUnderlay());

  const saveGkBtn = document.createElement('button');
  saveGkBtn.type = 'button';
  saveGkBtn.className = 'pv-btn';
  saveGkBtn.setAttribute('data-testid', 'save-grundkarta-btn');
  saveGkBtn.disabled = !state.grundkartaDoc;
  saveGkBtn.append(makeIcon(Save), document.createTextNode('Spara grundkarta (.gpkg)'));
  saveGkBtn.addEventListener('click', () => void handleSaveGrundkarta());

  btnRow.append(newBtn, openBtn, ngpBtn, saveBtn, gkBtn, addUnderlayBtn, saveGkBtn);

  // CAD Grundkarta import controls (DWG/DXF/GPKG, SWEREF 99 + RT 90 source CRS, Web Worker progress)
  const dxfBox = document.createElement('div');
  dxfBox.className = 'pv-form-grid pv-dxf-box';

  const dxfCrsField = document.createElement('div');
  dxfCrsField.className = 'pv-field';
  const dxfCrsLbl = document.createElement('label');
  dxfCrsLbl.htmlFor = 'pv-dxf-crs-select';
  dxfCrsLbl.textContent = 'CAD källkoordinatsystem (DWG/DXF)';

  const dxfCrsSelect = document.createElement('select');
  dxfCrsSelect.id = 'pv-dxf-crs-select';
  dxfCrsSelect.className = 'pv-select';
  dxfCrsSelect.setAttribute('data-testid', 'dxf-crs-select');
  for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
    const epsg = `EPSG:${epsgStr}`;
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = `${zon.name} (${epsg})`;
    if (epsg === dxfSourceCrs.toUpperCase()) opt.selected = true;
    dxfCrsSelect.appendChild(opt);
  }
  for (const [epsg, label] of [
    ['EPSG:3019', 'RT 90 7,5 gon V (EPSG:3019)'],
    ['EPSG:3020', 'RT 90 5 gon V (EPSG:3020)'],
    ['EPSG:3021', 'RT 90 2,5 gon V (EPSG:3021)'],
    ['EPSG:3022', 'RT 90 0 gon (EPSG:3022)'],
    ['EPSG:3023', 'RT 90 2,5 gon O (EPSG:3023)'],
    ['EPSG:3024', 'RT 90 5 gon O (EPSG:3024)'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = epsg;
    opt.textContent = label;
    dxfCrsSelect.appendChild(opt);
  }
  dxfCrsSelect.addEventListener('change', () => {
    dxfSourceCrs = dxfCrsSelect.value;
  });
  dxfCrsField.append(dxfCrsLbl, dxfCrsSelect);

  const dxfInputField = document.createElement('div');
  dxfInputField.className = 'pv-field';
  const dxfInputLbl = document.createElement('label');
  dxfInputLbl.htmlFor = 'pv-open-dxf-input';
  dxfInputLbl.textContent = 'Importera CAD-grundkarta (.dwg / .dxf / .gpkg)';

  const dxfFileInput = document.createElement('input');
  dxfFileInput.id = 'pv-open-dxf-input';
  dxfFileInput.type = 'file';
  dxfFileInput.accept = '.dwg,.dxf,.gpkg';
  dxfFileInput.className = 'pv-input pv-file-input';
  dxfFileInput.setAttribute('data-testid', 'open-grundkarta-dxf-input');
  dxfFileInput.addEventListener('change', () => {
    const file = dxfFileInput.files?.[0];
    if (!file) return;
    void (async () => {
      try {
        const buf = await file.arrayBuffer();
        await processGrundkartaBytes(new Uint8Array(buf), file.name);
      } catch (err: unknown) {
        if (dxfProgressEl) dxfProgressEl.hidden = true;
        if (dxfProgressTextEl) dxfProgressTextEl.hidden = true;
        const msg = err instanceof Error ? err.message : String(err);
        callbacks.onFeedback({
          kind: 'err',
          message: `${I18N_SV.step1.loadErrorPrefix}${msg}`,
        });
      } finally {
        dxfFileInput.value = '';
      }
    })();
  });
  dxfInputField.append(dxfInputLbl, dxfFileInput);

  const dxfProgressBar = document.createElement('progress');
  dxfProgressBar.className = 'pv-progress';
  dxfProgressBar.max = 100;
  dxfProgressBar.value = 0;
  dxfProgressBar.hidden = true;
  dxfProgressBar.setAttribute('data-testid', 'dxf-progress');
  dxfProgressEl = dxfProgressBar;

  const dxfProgressText = document.createElement('span');
  dxfProgressText.className = 'pv-muted';
  dxfProgressText.hidden = true;
  dxfProgressText.setAttribute('data-testid', 'dxf-progress-text');
  dxfProgressTextEl = dxfProgressText;

  dxfBox.append(dxfCrsField, dxfInputField, dxfProgressBar, dxfProgressText);

  actionBody.append(crsField, intro, btnRow, dxfBox);
  panelEl.appendChild(actionCard);

  // Start view: shown over the empty map until a plan, grundkarta, or CAD underlay is open
  if (!state.planDoc && !state.grundkartaDoc && (state.cadUnderlays?.length ?? 0) === 0) {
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
    openPlanStartBtn.addEventListener('click', () => void handleOpenPlan());

    const openGkStartBtn = document.createElement('button');
    openGkStartBtn.type = 'button';
    openGkStartBtn.className = 'pv-btn';
    openGkStartBtn.setAttribute('data-testid', 'start-open-grundkarta-btn');
    openGkStartBtn.append(makeIcon(Layers, 15), document.createTextNode('Öppna grundkarta'));
    openGkStartBtn.addEventListener('click', () => void handleOpenGrundkarta());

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

    const credit = document.createElement('p');
    credit.className = 'pv-start-kredit';
    credit.setAttribute('data-testid', 'start-painting-credit');
    credit.textContent = I18N_SV.step1.startPaintingCredit;
    credit.hidden = true;

    card.append(logoRow, tag, actions, divider, secondary, note, footer, credit);
    start.append(backdrop, card);
    stageEl.appendChild(start);
  }

  if (state.feedback) {
    const banner = document.createElement('div');
    banner.className =
      state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
    banner.setAttribute('role', state.feedback.kind === 'err' ? 'alert' : 'status');
    banner.textContent = state.feedback.message;
    panelEl.appendChild(banner);
  }

  // Grundkarta layer panel
  const gkPanelCard = document.createElement('section');
  gkPanelCard.className = 'pv-card';
  gkPanelCard.setAttribute('data-testid', 'layer-panel');
  const rerenderGkPanel = (): void => {
    renderGrundkartaLayerPanel(
      gkPanelCard,
      state.grundkartaLayers,
      state.collapsedGkGroups,
      () => {
        // Refresh cached layer list and redraw canvas smoothly
        const fresh = buildGkRenderItems();
        cachedGkRenderItems.splice(0, cachedGkRenderItems.length, ...fresh);
        isZooming = false;
        gkCache.invalidate();
        scheduleDraw();
        callbacks.onGrundkartaLayersChanged();
      },
      {
        collapsedSections: state.collapsedPanelSections,
        sectionId: 'step1:gk',
        onRemoveUnderlay: callbacks.onRemoveCadUnderlay,
      },
    );
  };
  rerenderGkPanel();
  panelEl.appendChild(gkPanelCard);

  if (state.planDoc) {
    const metaTitle = document.createElement('h2');
    metaTitle.className = 'pv-card-title';
    metaTitle.textContent = I18N_SV.step1.metadataHeading;
    const { card: metaCard, body: metaBody } = makeCollapsibleCard(
      metaTitle,
      'step1:meta',
      state.collapsedPanelSections,
    );

    const planProps = state.planDoc.layers['planomrade']?.features[0]?.properties ?? {};
    const liveMeta = state.planMetadata;
    const crs = getDocumentCrsString(state.planDoc) ?? liveMeta?.crs_plan ?? state.crs;
    const metaVal = (key: keyof PlanMetadata): string => {
      const fromLive = liveMeta?.[key];
      if (fromLive !== undefined && fromLive !== null && String(fromLive) !== '') {
        return String(fromLive);
      }
      const fromLayer = planProps[key as string];
      return fromLayer !== undefined && fromLayer !== null ? String(fromLayer) : '';
    };

    if (callbacks.onMetadataChanged) {
      const formGrid = document.createElement('div');
      formGrid.className = 'pv-form-grid';

      const makeMetaInput = (
        labelText: string,
        testId: string,
        initialValue: string,
        placeholder: string,
        onCommit: (val: string) => void,
      ): HTMLElement => {
        const field = document.createElement('div');
        field.className = 'pv-field';
        const lbl = document.createElement('label');
        lbl.textContent = labelText;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'pv-input';
        inp.placeholder = placeholder;
        inp.setAttribute('data-testid', testId);
        inp.value = initialValue;
        inp.addEventListener('input', () => onCommit(inp.value.trim()));
        inp.addEventListener('change', () => onCommit(inp.value.trim()));
        field.append(lbl, inp);
        return field;
      };

      const makeMetaSelect = (
        labelText: string,
        testId: string,
        currentValue: string,
        choices: readonly string[],
        onCommit: (val: string) => void,
      ): HTMLElement => {
        const field = document.createElement('div');
        field.className = 'pv-field';
        const lbl = document.createElement('label');
        lbl.textContent = labelText;
        const sel = document.createElement('select');
        sel.className = 'pv-select';
        sel.setAttribute('data-testid', testId);
        const allChoices =
          currentValue && !choices.includes(currentValue)
            ? [currentValue, ...choices]
            : choices;
        for (const c of allChoices) {
          const opt = document.createElement('option');
          opt.value = c;
          opt.textContent = c;
          if (c === currentValue) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener('change', () => onCommit(sel.value));
        field.append(lbl, sel);
        return field;
      };

      const kommunField = document.createElement('div');
      kommunField.className = 'pv-field';
      const kommunLbl = document.createElement('label');
      kommunLbl.textContent = I18N_SV.metadataLabels.kommunnamn;
      const kommunSel = document.createElement('select');
      kommunSel.className = 'pv-select';
      kommunSel.setAttribute('data-testid', 'step1-meta-kommun');

      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = 'Välj kommun …';
      kommunSel.appendChild(emptyOpt);

      const byLan = new Map<string, Kommun[]>();
      for (const k of KOMMUNER) {
        const list = byLan.get(k.lan) ?? [];
        list.push(k);
        byLan.set(k.lan, list);
      }
      for (const [lan, list] of byLan) {
        const grp = document.createElement('optgroup');
        grp.label = lan;
        for (const k of [...list].sort((a, b) => a.namn.localeCompare(b.namn, 'sv'))) {
          const opt = document.createElement('option');
          opt.value = k.kod;
          opt.textContent = `${k.namn} (${k.kod})`;
          grp.appendChild(opt);
        }
        kommunSel.appendChild(grp);
      }
      const currentKommunkod = metaVal('kommunkod');
      const matchedKommun = findKommun(currentKommunkod);
      if (matchedKommun) {
        kommunSel.value = matchedKommun.kod;
      }

      const kommunHintWrap = document.createElement('div');
      kommunHintWrap.className = 'pv-mt-sm';
      kommunHintWrap.setAttribute('data-testid', 'step1-kommun-crs-hint');

      const refreshKommunHint = (): void => {
        kommunHintWrap.replaceChildren();
        const k = findKommun(kommunSel.value);
        if (!k) {
          kommunHintWrap.hidden = true;
          return;
        }
        const suggestedCrs = defaultCrsForKommun(k.kod);
        const suggestedProfile = defaultProfileForKommun(k.kod);
        const activeCrsUpper = (metaCrsSel.value || state.crs).toUpperCase();
        const activeProfile = state.profileId ?? NEUTRAL_PROFILE_ID;
        const needCrsBtn = suggestedCrs.toUpperCase() !== activeCrsUpper;
        const needProfileBtn =
          Boolean(callbacks.onProfileChanged) && suggestedProfile !== activeProfile;
        if (!needCrsBtn && !needProfileBtn) {
          kommunHintWrap.hidden = true;
          return;
        }
        kommunHintWrap.hidden = false;
        const hintP = document.createElement('p');
        hintP.className = 'pv-muted';
        const crsFriendly = CRS_FRIENDLY_NAMES[suggestedCrs] ?? suggestedCrs;
        hintP.textContent = needCrsBtn
          ? `Förvalt för ${k.namn}: ${crsFriendly} (${suggestedCrs}).`
          : `Förvald kartstil för ${k.namn}: ${getProfile(suggestedProfile).displayName}.`;
        kommunHintWrap.appendChild(hintP);

        const hintBtns = document.createElement('div');
        hintBtns.className = 'pv-btn-row pv-mt-sm';
        if (needCrsBtn) {
          const applyCrsBtn = document.createElement('button');
          applyCrsBtn.type = 'button';
          applyCrsBtn.className = 'pv-btn pv-btn-sm';
          applyCrsBtn.setAttribute('data-testid', 'step1-apply-kommun-crs-btn');
          applyCrsBtn.textContent = `Byt CRS till ${suggestedCrs}`;
          applyCrsBtn.addEventListener('click', () => {
            callbacks.onCrsChanged(suggestedCrs);
          });
          hintBtns.appendChild(applyCrsBtn);
        }
        if (needProfileBtn && callbacks.onProfileChanged) {
          const applyProfBtn = document.createElement('button');
          applyProfBtn.type = 'button';
          applyProfBtn.className = 'pv-btn pv-btn-sm';
          applyProfBtn.setAttribute('data-testid', 'step1-apply-kommun-profile-btn');
          applyProfBtn.textContent = `Byt kartstil (${getProfile(suggestedProfile).displayName})`;
          applyProfBtn.addEventListener('click', () => {
            callbacks.onProfileChanged?.(suggestedProfile);
          });
          hintBtns.appendChild(applyProfBtn);
        }
        kommunHintWrap.appendChild(hintBtns);
      };

      kommunField.append(kommunLbl, kommunSel, kommunHintWrap);

      const metaCrsField = document.createElement('div');
      metaCrsField.className = 'pv-field';
      const metaCrsLbl = document.createElement('label');
      metaCrsLbl.textContent = I18N_SV.metadataLabels.crs_plan;
      const metaCrsSel = document.createElement('select');
      metaCrsSel.className = 'pv-select';
      metaCrsSel.setAttribute('data-testid', 'step1-meta-crs');
      for (const [epsgStr, zon] of Object.entries(SWEREF99_ZONER)) {
        const epsg = `EPSG:${epsgStr}`;
        const opt = document.createElement('option');
        opt.value = epsg;
        opt.textContent = `${zon.name} (${epsg})`;
        if (epsg === state.crs.toUpperCase()) opt.selected = true;
        metaCrsSel.appendChild(opt);
      }
      metaCrsSel.addEventListener('change', () => {
        crsSelect.value = metaCrsSel.value;
        callbacks.onCrsChanged(metaCrsSel.value);
      });
      metaCrsField.append(metaCrsLbl, metaCrsSel);

      kommunSel.addEventListener('change', () => {
        const k = findKommun(kommunSel.value);
        callbacks.onMetadataChanged?.({
          kommunkod: k ? k.kod : null,
          kommunnamn: k ? k.namn : null,
        });
        refreshKommunHint();
      });
      refreshKommunHint();

      formGrid.append(
        makeMetaInput(
          I18N_SV.metadataLabels.plannamn,
          'step1-meta-plannamn',
          metaVal('plannamn'),
          'T.ex. Kvarteret Solen',
          (v) => callbacks.onMetadataChanged?.({ plannamn: v || 'Ny detaljplan' }),
        ),
        makeMetaInput(
          I18N_SV.metadataLabels.diarienummer,
          'step1-meta-diarienummer',
          metaVal('diarienummer'),
          'T.ex. Dnr 2026-001',
          (v) => callbacks.onMetadataChanged?.({ diarienummer: v || null }),
        ),
        makeMetaInput(
          I18N_SV.metadataLabels.aktbeteckning,
          'step1-meta-aktbeteckning',
          metaVal('aktbeteckning'),
          'Valfri aktbeteckning',
          (v) => callbacks.onMetadataChanged?.({ aktbeteckning: v || null }),
        ),
        kommunField,
        metaCrsField,
        makeMetaSelect(
          I18N_SV.metadataLabels.skede,
          'step1-meta-skede',
          metaVal('skede') || 'Samråd',
          ['Samråd', 'Granskning', 'Antagande', 'Laga kraft'],
          (v) => callbacks.onMetadataChanged?.({ skede: v }),
        ),
        makeMetaSelect(
          I18N_SV.metadataLabels.status,
          'step1-meta-status',
          metaVal('status') || 'Påbörjad',
          ['Påbörjad', 'Samråd', 'Granskning', 'Antagen', 'Laga kraft'],
          (v) => callbacks.onMetadataChanged?.({ status: v }),
        ),
      );

      metaBody.appendChild(formGrid);

      if (callbacks.onOpenPlanMetadataModal) {
        const modalBtnRow = document.createElement('div');
        modalBtnRow.className = 'pv-btn-row pv-mt-sm';
        const openMetaModalBtn = document.createElement('button');
        openMetaModalBtn.type = 'button';
        openMetaModalBtn.className = 'pv-btn pv-btn-sm';
        openMetaModalBtn.setAttribute('data-testid', 'step1-open-meta-modal-btn');
        openMetaModalBtn.textContent = 'Avancerade planuppgifter & koordinatbyte…';
        openMetaModalBtn.addEventListener('click', () => callbacks.onOpenPlanMetadataModal?.());
        modalBtnRow.appendChild(openMetaModalBtn);
        metaBody.appendChild(modalBtnRow);
      }
    } else {
      const kv = document.createElement('div');
      kv.className = 'pv-kv-grid';
      const pairs: Array<[string, string]> = [
        [I18N_SV.metadataLabels.plannamn, formatMetaValue(metaVal('plannamn'))],
        [I18N_SV.metadataLabels.aktbeteckning, formatMetaValue(metaVal('aktbeteckning'))],
        [I18N_SV.metadataLabels.diarienummer, formatMetaValue(metaVal('diarienummer'))],
        [I18N_SV.metadataLabels.kommunnamn, formatMetaValue(metaVal('kommunnamn'))],
        [I18N_SV.metadataLabels.skede, formatMetaValue(metaVal('skede'))],
        [I18N_SV.metadataLabels.status, formatMetaValue(metaVal('status'))],
        [I18N_SV.metadataLabels.crs_plan, formatMetaValue(metaVal('crs_plan') || crs)],
        [I18N_SV.metadataLabels.crs_hojd, formatMetaValue(metaVal('crs_hojd') || 'RH 2000')],
      ];

      for (const [k, v] of pairs) {
        const kEl = document.createElement('div');
        kEl.className = 'pv-kv-key';
        kEl.textContent = k;
        const vEl = document.createElement('div');
        vEl.className = 'pv-kv-val';
        vEl.textContent = v;
        kv.append(kEl, vEl);
      }

      metaBody.appendChild(kv);
    }
    panelEl.appendChild(metaCard);
  }

  return () => {
    destroyed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    if (zoomDebounceTimer !== null) {
      window.clearTimeout(zoomDebounceTimer);
      zoomDebounceTimer = null;
    }
    gkCache.dispose();
    resizeObserver.disconnect();
  };
}
