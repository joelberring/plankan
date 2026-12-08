import { createElement, FileJson, FilePlus2, FolderOpen, Layers, Maximize2, Save, Timer, ZoomIn, ZoomOut } from 'lucide';
import {
  NEUTRAL_PROFILE_ID,
  BoverketCatalog,
  CATALOG_ATTRIBUTION,
  extractPlanMetadata,
  formatProvisions,
  getProfile,
  gpkgLayersToEngineLayers,
  isSweref99Epsg,
  parseEpsgCode,
  SWEREF99_ZONER,
  validateDetaljplan,
  type PlanLayersMap,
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
import startImageUrl from '../../assets/plankan-start.webp';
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
  feedback: { kind: 'ok' | 'err'; message: string } | null;
}

export interface Step1Callbacks {
  onAutoFitApplied?: () => void;
  onToggleDetailCollapsed?: (collapsed: boolean) => void;
  onCreateNewPlan: () => void;
  onPlanLoaded: (doc: GpkgDocument, fileName: string, rawBytes: Uint8Array) => void;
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

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '16');
  el.setAttribute('height', '16');
  el.setAttribute('aria-hidden', 'true');
  return el;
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
    callbacks.onPlanLoaded(result.doc, outName, gpkgBytes);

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

  // Left rail quick buttons
  const railNewBtn = document.createElement('button');
  railNewBtn.type = 'button';
  railNewBtn.className = 'pv-rail-badge';
  setElementTooltip(railNewBtn, { title: I18N_SV.step2.newPlanBtn, side: 'right' });
  railNewBtn.setAttribute('aria-label', I18N_SV.step2.newPlanBtn);
  railNewBtn.appendChild(makeIcon(FilePlus2));
  railNewBtn.addEventListener('click', () => callbacks.onCreateNewPlan());

  const railOpenBtn = document.createElement('button');
  railOpenBtn.type = 'button';
  railOpenBtn.className = 'pv-rail-badge';
  setElementTooltip(railOpenBtn, { title: I18N_SV.step1.openPlanBtn, side: 'right' });
  railOpenBtn.setAttribute('aria-label', I18N_SV.step1.openPlanBtn);
  railOpenBtn.appendChild(makeIcon(FolderOpen));
  railOpenBtn.addEventListener('click', () => void handleOpenPlan());

  const railSaveBtn = document.createElement('button');
  railSaveBtn.type = 'button';
  railSaveBtn.className = 'pv-rail-badge';
  setElementTooltip(railSaveBtn, { title: I18N_SV.step1.savePlanBtn, side: 'right' });
  railSaveBtn.setAttribute('aria-label', I18N_SV.step1.savePlanBtn);
  railSaveBtn.disabled = !state.planDoc;
  railSaveBtn.appendChild(makeIcon(Save));
  railSaveBtn.addEventListener('click', () => void handleSavePlan());

  const railGkBtn = document.createElement('button');
  railGkBtn.type = 'button';
  railGkBtn.className = 'pv-rail-badge';
  setElementTooltip(railGkBtn, { title: I18N_SV.step1.openGrundkartaBtn, side: 'right' });
  railGkBtn.setAttribute('aria-label', I18N_SV.step1.openGrundkartaBtn);
  railGkBtn.appendChild(makeIcon(Layers));
  railGkBtn.addEventListener('click', () => void handleOpenGrundkarta());

  railEl.append(railNewBtn, railOpenBtn, railSaveBtn, railGkBtn);

  // Center stage: Interactive Map Canvas Card
  const mapCard = document.createElement('section');
  mapCard.className = 'pv-card pv-map-card';

  const toolbar = document.createElement('div');
  toolbar.className = 'pv-map-toolbar';

  const leftTools = document.createElement('div');
  leftTools.className = 'pv-map-toolbar-group';

  const mapTitle = document.createElement('strong');
  mapTitle.textContent = I18N_SV.step1.mapHeading;
  leftTools.appendChild(mapTitle);

  const scaleLabel = document.createElement('label');
  scaleLabel.htmlFor = 'pv-scale-select';
  scaleLabel.className = 'pv-muted';
  scaleLabel.textContent = I18N_SV.step1.scaleLabel;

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

  const crsLabel = document.createElement('label');
  crsLabel.htmlFor = 'pv-crs-select';
  crsLabel.className = 'pv-muted';
  crsLabel.textContent = I18N_SV.step1.crsLabel;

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

  leftTools.append(scaleLabel, scaleSelect, crsLabel, crsSelect);

  const rightTools = document.createElement('div');
  rightTools.className = 'pv-map-toolbar-group';

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'pv-btn pv-btn-sm';
  zoomInBtn.setAttribute('aria-label', I18N_SV.step1.zoomIn);
  setElementTooltip(zoomInBtn, { title: I18N_SV.step1.zoomIn, side: 'bottom' });
  zoomInBtn.setAttribute('data-testid', 'zoom-in-btn');
  zoomInBtn.appendChild(makeIcon(ZoomIn));

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'pv-btn pv-btn-sm';
  zoomOutBtn.setAttribute('aria-label', I18N_SV.step1.zoomOut);
  setElementTooltip(zoomOutBtn, { title: I18N_SV.step1.zoomOut, side: 'bottom' });
  zoomOutBtn.setAttribute('data-testid', 'zoom-out-btn');
  zoomOutBtn.appendChild(makeIcon(ZoomOut));

  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'pv-btn pv-btn-sm';
  fitBtn.setAttribute('data-testid', 'fit-plan-btn');
  fitBtn.append(makeIcon(Maximize2), document.createTextNode(I18N_SV.step1.fitToPlan));

  rightTools.append(zoomInBtn, zoomOutBtn, fitBtn);
  toolbar.append(leftTools, rightTools);

  const viewportEl = document.createElement('div');
  viewportEl.className = 'pv-map-viewport';

  const canvas = document.createElement('canvas');
  canvas.className = 'pv-map-canvas';
  canvas.setAttribute('data-testid', 'map-canvas');
  viewportEl.appendChild(canvas);

  mapCard.append(toolbar, viewportEl);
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
          const [minX, minY, maxX, maxY] = robust.bounds;
          localCenterE = 0.5 * (minX + maxX);
          localCenterN = 0.5 * (minY + maxY);
          localScale = chooseMapFitScale(
            maxX - minX,
            maxY - minY,
            cssW / CSS_PX_PER_MM,
            cssH / CSS_PX_PER_MM,
          );
          syncScaleSelect(scaleSelect, localScale);
          callbacks.onViewChanged(localCenterE, localCenterN, localScale);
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
    ctx.fillStyle = '#FFFFFF';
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
      isZooming = false;
      gkCache.invalidate();
      localCenterE = 0.5 * (bounds[0] + bounds[2]);
      localCenterN = 0.5 * (bounds[1] + bounds[3]);
      const vp = currentViewport();
      localScale = chooseMapFitScale(
        bounds[2] - bounds[0],
        bounds[3] - bounds[1],
        vp.boxMm[2],
        vp.boxMm[3],
      );
      syncScaleSelect(scaleSelect, localScale);
      callbacks.onViewChanged(localCenterE, localCenterN, localScale);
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
    ? 'pv-detail-drawer is-collapsed'
    : 'pv-detail-drawer';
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
  title.textContent = I18N_SV.step1.title;
  const { card: actionCard, body: actionBody } = makeCollapsibleCard(
    title,
    'step1:actions',
    state.collapsedPanelSections,
  );

  const intro = document.createElement('p');
  intro.className = 'pv-muted';
  intro.textContent = I18N_SV.step1.intro;

  const btnRow = document.createElement('div');
  btnRow.className = 'pv-btn-row pv-mt-md';

  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'pv-btn pv-btn-primary';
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

  actionBody.append(intro, btnRow, dxfBox);
  panelEl.appendChild(actionCard);

  // Start view: shown over the empty map until a plan, grundkarta, or CAD underlay is open
  if (!state.planDoc && !state.grundkartaDoc && (state.cadUnderlays?.length ?? 0) === 0) {
    const start = document.createElement('div');
    start.className = 'pv-start';
    start.setAttribute('data-testid', 'start-view');

    const fig = document.createElement('div');
    fig.className = 'pv-start-bild';
    const img = document.createElement('img');
    img.src = startImageUrl;
    img.alt = I18N_SV.step1.startImageAlt;
    fig.appendChild(img);

    const body = document.createElement('div');
    body.className = 'pv-start-text';
    const h = document.createElement('h1');
    h.className = 'pv-start-titel';
    h.textContent = I18N_SV.appName;
    const tag = document.createElement('p');
    tag.className = 'pv-start-ingress';
    tag.textContent = I18N_SV.step1.startTagline;

    const actions = document.createElement('div');
    actions.className = 'pv-start-val';
    const proxy = (
      label: string,
      icon: Parameters<typeof makeIcon>[0],
      target: HTMLButtonElement,
      testId: string,
      primary = false,
    ): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = primary ? 'pv-btn pv-btn-primary' : 'pv-btn';
      b.setAttribute('data-testid', testId);
      b.append(makeIcon(icon), document.createTextNode(label));
      b.addEventListener('click', () => target.click());
      return b;
    };
    actions.append(
      proxy(I18N_SV.step2.newPlanBtn, FilePlus2, newBtn, 'start-new-plan-btn', true),
      proxy(I18N_SV.step1.openPlanBtn, FolderOpen, openBtn, 'start-open-gpkg-btn'),
      proxy(I18N_SV.step1.openGrundkartaBtn, Layers, gkBtn, 'start-open-grundkarta-btn'),
    );

    const taraWrap = document.createElement('div');
    taraWrap.className = 'pv-start-tara-wrap';
    const taraBtn = document.createElement('button');
    taraBtn.type = 'button';
    taraBtn.className = 'pv-btn pv-start-tara-btn';
    taraBtn.setAttribute('data-testid', 'start-tara-challenge-btn');
    taraBtn.append(makeIcon(Timer), document.createTextNode('Öva på tid — Taras utmaning'));
    setElementTooltip(taraBtn, {
      title: 'Taras utmaning (ca 2 min)',
      desc: 'Lär dig plankarteflödet på ett övningskvarter och försök slå Taras rekord.',
      side: 'right',
    });
    taraBtn.addEventListener('click', () => {
      callbacks.onStartTaraChallenge?.();
    });
    taraWrap.appendChild(taraBtn);

    const note = document.createElement('p');
    note.className = 'pv-start-not';
    note.textContent = I18N_SV.step1.startNote;

    const credit = document.createElement('p');
    credit.className = 'pv-start-kredit';
    credit.setAttribute('data-testid', 'start-painting-credit');
    credit.textContent = I18N_SV.step1.startPaintingCredit;
    credit.hidden = !I18N_SV.step1.startPaintingCredit;

    body.append(h, tag, actions, taraWrap, note, credit);
    start.append(fig, body);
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
    const crs = getDocumentCrsString(state.planDoc);

    const kv = document.createElement('div');
    kv.className = 'pv-kv-grid';
    const pairs: Array<[string, string]> = [
      [I18N_SV.metadataLabels.plannamn, formatMetaValue(planProps.plannamn)],
      [I18N_SV.metadataLabels.aktbeteckning, formatMetaValue(planProps.aktbeteckning)],
      [I18N_SV.metadataLabels.diarienummer, formatMetaValue(planProps.diarienummer)],
      [I18N_SV.metadataLabels.kommunnamn, formatMetaValue(planProps.kommunnamn)],
      [I18N_SV.metadataLabels.skede, formatMetaValue(planProps.skede)],
      [I18N_SV.metadataLabels.status, formatMetaValue(planProps.status)],
      [I18N_SV.metadataLabels.crs_plan, formatMetaValue(planProps.crs_plan ?? crs)],
      [I18N_SV.metadataLabels.crs_hojd, formatMetaValue(planProps.crs_hojd ?? 'RH 2000')],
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
