import {
  ArrowLeftRight,
  Box,
  Camera,
  createElement,
  Eraser,
  Fence,
  FileCode2,
  FileDown,
  FolderOpen,
  Image as ImageIcon,
  MapPin,
  MousePointer,
  PenTool,
  Redo2,
  Save,
  Sparkles,
  Spline,
  Sprout,
  Square,
  Trash2,
  TreeDeciduous,
  Trees,
  Type,
  Undo2,
  X,
} from 'lucide';
import {
  autoPopulateStudioGreenery,
  build3dEnvelope,
  computeDefaultSectionLine,
  computePlanCentroid,
  computePlanRawBounds,
  computeSectionProfile,
  computeSunHoursGrid,
  computeVolumeKeyFigures,
  createDefaultPhysicalModelConfig,
  createDefaultStudioDocument,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  extractExistingBuildings,
  extractGkBuildingFeatures,
  extractPlanMetadata,
  extractPolygons2D,
  formatera,
  generateAlleyTrees,
  getVolumeStyle,
  gpkgLayersToEngineLayers,
  hitTestStudioItem,
  legendSwatches,
  listStudioAreaMaterials,
  listStudioStylePresets,
  listVolumeStyles,
  NON_BINDING_BANNER,
  pageDimensionsMm,
  parseStudioDocument,
  resolveFillColor,
  resolveStudioTheme,
  serializeStudioDocument,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  STUDIO_AREA_MATERIALS,
  STUDIO_DETAIL_KIND_LABELS,
  STUDIO_HATCH_LABELS,
  STUDIO_LINE_KIND_LABELS,
  STUDIO_TEXT_STYLE_LABELS,
  STUDIO_TREE_KIND_LABELS,
  volumeLegend,
  type Coord2D,
  type Envelope3DResult,
  type IllustrationStudioDocument,
  type LegendEntry,
  type PhysicalModelConfig,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanProject,
  type SectionGrundkartaInput,
  type SectionLineDef,
  type SectionMode,
  type SectionProfile,
  type ShadowOverrides,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
  type StudioAreaItem,
  type StudioAreaMaterial,
  type StudioDetailItem,
  type StudioDetailKind,
  type StudioHatchPattern,
  type StudioItemCategory,
  type StudioLineItem,
  type StudioLineKind,
  type StudioTextItem,
  type StudioTextStyle,
  type StudioTreeItem,
  type StudioTreeKind,
  type SunHoursGridResult,
} from '../../engine';
import type { ExtraLayerToggles, SolstudieOverridesRecord } from '../../io/draftStore';
import { openBinaryFile, saveBinaryFile } from '../../io/files';
import { setElementTooltip } from '../tooltip';
import {
  getCachedEngineFeaturesForGpkgLayer,
  type GpkgDocument,
} from '../../io/gpkg';
import {
  getFilteredGkSublayerFeatures,
  paperMmToWorld,
  type GrundkartaLayerRenderItem,
  type LabelPositionOverrides,
} from '../../render/mapView';
import type { StudioInteractiveOverlay } from '../../render/illustrationStudioRenderer';
import {
  computeIllustrationSheetMapViewport,
  exportIllustrationsplanPdfBytes,
  exportIllustrationsplanSvgString,
  renderIllustrationsplanPngDataUrl,
  renderIllustrationsplanSheetToCanvas,
} from '../../sheet/illustrationSheet';
import {
  exportSectionPdfBytes,
  exportSectionPngBytes,
  exportSectionSvg,
  renderSectionCanvas,
} from '../../sheet/sectionSheet';
import { createSbkSheetModel } from '../../sheet/sheetModel';
import {
  exportPlankartaPdfBytes,
  renderSheetToCanvas,
  type SheetRenderExtras,
} from '../../sheet/sheetPdf';
import {
  exportSolstudiePdfBytes,
  exportSunHoursPdfBytes,
  renderSolstudieSheetToCanvas,
  renderSunHoursSheetToCanvas,
  type SunHoursSheetOptions,
} from '../../sheet/solSheet';
import { exportVolymstudiePdfBytes } from '../../sheet/volumeSheet';
import { buildVolumeObjMtl } from '../../three/objExport';
import {
  mountVolumeScene,
  renderVolumeSnapshot,
  type CameraPresetId,
  type VolumeSceneController,
} from '../../three/volumeScene';
import { I18N_SV } from '../i18n-sv';
import type { GrundkartaLayerState } from '../panels/layerPanel';
import { renderTitleblockPanel } from '../panels/titleblockPanel';
import { classifyWheelNav } from '../tools/wheelNav';
import {
  fitSheetCanvasToViewport,
  renderPhysicalModelView,
  type PhysicalModelViewHandle,
  type SheetFitResult,
} from './physicalModelView';

export { fitSheetCanvasToViewport, type SheetFitResult };

export type Step4TabId =
  | 'plankarta'
  | 'illustrationsplan'
  | 'volymstudie'
  | 'solstudie'
  | 'sektioner'
  | 'fysisk_modell';

export type SolstudieMode = 'matrix' | 'sunhours';

export interface Step4State {
  readonly planDoc: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly grundkartaDoc: GpkgDocument | null;
  readonly grundkartaLayers: readonly GrundkartaLayerState[];
  readonly sheetConfig: SheetLayoutConfig;
  readonly displayOptions: SheetDisplayOptions;
  readonly extraLayerToggles?: ExtraLayerToggles;
  readonly collapsedPanelSections?: Set<string>;
  readonly labelPositions?: LabelPositionOverrides;
  readonly feedback: { kind: 'ok' | 'err'; message: string } | null;
  readonly activeTab?: Step4TabId;
  readonly illustrationStyleId?: string;
  readonly illustrationStudio?: IllustrationStudioDocument;
  readonly volumeStyleId?: string;
  readonly volumeCameraPreset?: CameraPresetId;
  readonly solstudieDates?: readonly string[];
  readonly solstudieHours?: readonly (number | string)[];
  readonly solstudieOverrides?: SolstudieOverridesRecord;
  readonly solstudieMode?: SolstudieMode;
  readonly solstudieSunHoursDate?: string;
  readonly sectionLines?: readonly SectionLineDef[];
  readonly activeSectionId?: string | null;
  readonly physicalModelConfig?: PhysicalModelConfig;
}

export interface Step4Callbacks {
  onSheetConfigChanged: (next: SheetLayoutConfig) => void;
  onMetadataChanged: (patch: Partial<PlanMetadata>) => void;
  onDisplayOptionsChanged: (patch: Partial<SheetDisplayOptions>) => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onTabChanged?: (tab: Step4TabId) => void;
  onIllustrationStyleChanged?: (styleId: string) => void;
  onIllustrationStudioChanged?: (studio: IllustrationStudioDocument) => void;
  onVolumeStyleChanged?: (styleId: string) => void;
  onVolumeCameraChanged?: (preset: CameraPresetId) => void;
  onSolstudieDatesChanged?: (dates: string[]) => void;
  onSolstudieHoursChanged?: (hours: Array<number | string>) => void;
  onSolstudieOverridesChanged?: (overrides: SolstudieOverridesRecord) => void;
  onSolstudieModeChanged?: (mode: SolstudieMode) => void;
  onSolstudieSunHoursDateChanged?: (dateIso: string) => void;
  onSectionLinesChanged?: (lines: SectionLineDef[], activeId: string | null) => void;
  onPhysicalModelConfigChanged?: (cfg: PhysicalModelConfig) => void;
  onNavigateStep?: (step: 1 | 2 | 3) => void;
}

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '16');
  el.setAttribute('height', '16');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function formatSweInt(val: number): string {
  return formatera(Math.round(val), 0);
}

export function buildPlanProjectForSheet(
  planDoc: GpkgDocument | null,
): { project: PlanProject; metadata: PlanMetadata | null } {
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

  if (!planDoc) {
    return {
      project: { crs: 'EPSG:3011', metadata: null, layers: emptyLayers },
      metadata: null,
    };
  }

  const layers = gpkgLayersToEngineLayers(planDoc.layers);
  const metadata = extractPlanMetadata(layers.planomrade);
  return {
    project: {
      crs: metadata?.crs_plan ?? 'EPSG:3011',
      metadata,
      layers,
    },
    metadata,
  };
}

export function buildGrundkartaItemsForSheet(
  grundkartaDoc: GpkgDocument | null,
  grundkartaLayers: readonly GrundkartaLayerState[],
): GrundkartaLayerRenderItem[] {
  if (!grundkartaDoc) return [];
  const items: GrundkartaLayerRenderItem[] = [];
  for (const ls of grundkartaLayers) {
    if (ls.isCadUnderlay) continue;
    const raw = grundkartaDoc.layers[ls.tableName];
    if (!raw) continue;
    const allFeatures = getCachedEngineFeaturesForGpkgLayer(raw);
    items.push({
      tableName: ls.tableName,
      sourceDxfLayer: ls.sourceDxfLayer,
      visible: ls.visible,
      opacity: ls.opacity,
      features: getFilteredGkSublayerFeatures(allFeatures, ls.sourceDxfLayer),
    });
  }
  return items;
}

function attachSheetPreviewZoom(
  viewport: HTMLElement,
  canvas: HTMLCanvasElement,
  signal?: AbortSignal,
): { setBaseSize: (cssW: number, cssH: number) => void; reset: () => void } {
  let zoom = 1.0;
  let baseCssW = 0;
  let baseCssH = 0;

  const applyZoom = (): void => {
    if (baseCssW <= 0 || baseCssH <= 0) return;
    const minScale = Math.max(100 / baseCssW, 80 / baseCssH);
    const effScale = Math.max(zoom, Math.min(1, minScale));
    const w = Math.max(1, Math.round(baseCssW * effScale));
    const h = Math.max(1, Math.round(baseCssH * effScale));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    if (zoom > 1.001) {
      canvas.style.maxWidth = 'none';
      canvas.style.maxHeight = 'none';
      canvas.style.margin = 'auto';
      canvas.style.flexShrink = '0';
      viewport.style.justifyContent = 'flex-start';
      viewport.style.alignItems = 'flex-start';
    } else {
      canvas.style.maxWidth = '';
      canvas.style.maxHeight = '';
      canvas.style.margin = '';
      canvas.style.flexShrink = '';
      viewport.style.justifyContent = '';
      viewport.style.alignItems = '';
    }
    viewport.dataset.previewZoom = zoom.toFixed(3);
  };

  viewport.addEventListener(
    'wheel',
    (ev) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      const action = classifyWheelNav(ev);
      if (action.kind !== 'zoom') return;
      const nextZoom = Math.max(0.4, Math.min(4.0, zoom / action.scaleFactor));
      if (Math.abs(nextZoom - zoom) < 1e-4) return;
      const prevZoom = zoom;
      zoom = nextZoom;
      applyZoom();
      const ratio = zoom / prevZoom;
      const rect = viewport.getBoundingClientRect();
      const relX = ev.clientX - rect.left;
      const relY = ev.clientY - rect.top;
      viewport.scrollLeft = Math.max(0, (viewport.scrollLeft + relX) * ratio - relX);
      viewport.scrollTop = Math.max(0, (viewport.scrollTop + relY) * ratio - relY);
    },
    signal ? { passive: false, signal } : { passive: false },
  );

  return {
    setBaseSize: (cssW: number, cssH: number) => {
      baseCssW = cssW;
      baseCssH = cssH;
      applyZoom();
    },
    reset: () => {
      zoom = 1.0;
      applyZoom();
    },
  };
}

function observeViewportResize(
  viewport: HTMLElement,
  signal: AbortSignal,
  onResize: () => void,
): void {
  if (typeof ResizeObserver === 'undefined') return;
  let prevW = viewport.clientWidth;
  let prevH = viewport.clientHeight;
  const ro = new ResizeObserver(() => {
    if (signal.aborted) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w === prevW && h === prevH) return;
    prevW = w;
    prevH = h;
    onResize();
  });
  ro.observe(viewport);
  signal.addEventListener('abort', () => ro.disconnect(), { once: true });
}

function buildTabStrip(
  activeTab: Step4TabId,
  onSelect: (tab: Step4TabId) => void,
): HTMLElement {
  const tabs: ReadonlyArray<readonly [Step4TabId, string]> = [
    ['plankarta', I18N_SV.step4.tabPlankarta],
    ['illustrationsplan', I18N_SV.step4.tabIllustrationsplan],
    ['volymstudie', I18N_SV.step4.tabVolymstudie],
    ['solstudie', I18N_SV.step4.tabSolstudie],
    ['sektioner', I18N_SV.step4.tabSektioner],
    ['fysisk_modell', I18N_SV.step4.tabFysiskModell],
  ];
  const bar = document.createElement('div');
  bar.className = 'pv-blad-tabs';
  bar.setAttribute('role', 'tablist');
  for (const [id, label] of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.setAttribute('aria-selected', id === activeTab ? 'true' : 'false');
    btn.setAttribute('data-testid', `step4-tab-${id}`);
    btn.className = id === activeTab ? 'pv-blad-tab is-active' : 'pv-blad-tab';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      if (id !== activeTab) onSelect(id);
    });
    bar.appendChild(btn);
  }
  return bar;
}

type IllStudioTool =
  | 'select'
  | 'tree'
  | 'alley'
  | 'shrub'
  | 'hedge'
  | 'area'
  | 'line'
  | 'text'
  | 'detail'
  | 'delete';

interface StudioToolDefaults {
  treeKind: StudioTreeKind;
  treeRadiusM: number;
  alleySpacingM: number;
  areaMaterial: StudioAreaMaterial;
  areaHatch: StudioHatchPattern;
  areaOpacity: number;
  lineKind: StudioLineKind;
  lineWidthM: number;
  textStyle: StudioTextStyle;
  textSizePt: number;
  textRotationDeg: number;
  textDefault: string;
  detailKind: StudioDetailKind;
}

const STUDIO_CATEGORY_LABELS: Readonly<Record<StudioItemCategory, string>> = {
  tree: 'Träd / buske',
  area: 'Skrafferad yta',
  line: 'Stråk / linje',
  text: 'Text',
  detail: 'Detalj',
};

let studioIdSeq = 1;
function nextStudioId(prefix: string): string {
  studioIdSeq += 1;
  return `studio_${prefix}_${Date.now().toString(36)}_${studioIdSeq}`;
}

function cloneStudioDoc(doc: IllustrationStudioDocument): IllustrationStudioDocument {
  return {
    ...doc,
    caption: { ...doc.caption },
    shadow: { ...doc.shadow },
    trees: doc.trees.map((t) => ({ ...t })),
    areas: doc.areas.map((a) => ({
      ...a,
      ring: a.ring.map((p) => [p[0], p[1]] as Coord2D),
    })),
    lines: doc.lines.map((l) => ({
      ...l,
      points: l.points.map((p) => [p[0], p[1]] as Coord2D),
    })),
    texts: doc.texts.map((x) => ({ ...x })),
    details: doc.details.map((d) => ({ ...d })),
  };
}

function translateStudioItem(
  doc: IllustrationStudioDocument,
  kind: StudioItemCategory,
  id: string,
  dx: number,
  dy: number,
): IllustrationStudioDocument {
  if (kind === 'tree') {
    return {
      ...doc,
      trees: doc.trees.map((t) => (t.id === id ? { ...t, x: t.x + dx, y: t.y + dy } : t)),
    };
  }
  if (kind === 'text') {
    return {
      ...doc,
      texts: doc.texts.map((t) => (t.id === id ? { ...t, x: t.x + dx, y: t.y + dy } : t)),
    };
  }
  if (kind === 'detail') {
    return {
      ...doc,
      details: doc.details.map((d) => (d.id === id ? { ...d, x: d.x + dx, y: d.y + dy } : d)),
    };
  }
  if (kind === 'line') {
    return {
      ...doc,
      lines: doc.lines.map((l) =>
        l.id === id
          ? { ...l, points: l.points.map((p) => [p[0] + dx, p[1] + dy] as Coord2D) }
          : l,
      ),
    };
  }
  return {
    ...doc,
    areas: doc.areas.map((a) =>
      a.id === id
        ? { ...a, ring: a.ring.map((p) => [p[0] + dx, p[1] + dy] as Coord2D) }
        : a,
    ),
  };
}

function removeStudioItem(
  doc: IllustrationStudioDocument,
  kind: StudioItemCategory,
  id: string,
): IllustrationStudioDocument {
  if (kind === 'tree') return { ...doc, trees: doc.trees.filter((t) => t.id !== id) };
  if (kind === 'area') return { ...doc, areas: doc.areas.filter((a) => a.id !== id) };
  if (kind === 'line') return { ...doc, lines: doc.lines.filter((l) => l.id !== id) };
  if (kind === 'text') return { ...doc, texts: doc.texts.filter((t) => t.id !== id) };
  return { ...doc, details: doc.details.filter((d) => d.id !== id) };
}

function buildIllustrationStyleSelect(currentStyleId: string): HTMLSelectElement {
  const styleSel = document.createElement('select');
  styleSel.className = 'pv-select';
  styleSel.setAttribute('data-testid', 'illustration-style-select');

  const grpGer = document.createElement('optgroup');
  grpGer.label = I18N_SV.step4.illStudio.groupGermanNordic;
  for (const preset of listStudioStylePresets('tysk_nordisk')) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    opt.selected = preset.id === currentStyleId;
    grpGer.appendChild(opt);
  }

  const grpClassic = document.createElement('optgroup');
  grpClassic.label = I18N_SV.step4.illStudio.groupClassic;
  for (const preset of listStudioStylePresets('klassisk')) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    opt.selected = preset.id === currentStyleId;
    grpClassic.appendChild(opt);
  }

  styleSel.append(grpGer, grpClassic);
  return styleSel;
}

function makeLabeledCheckbox(
  label: string,
  checked: boolean,
  testId: string,
  onChange: (next: boolean) => void,
): HTMLLabelElement {
  const lbl = document.createElement('label');
  lbl.className = 'pv-ill-check-row';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = checked;
  cb.setAttribute('data-testid', testId);
  cb.addEventListener('change', () => onChange(cb.checked));
  lbl.append(cb, document.createTextNode(label));
  return lbl;
}

function makeSelectField(
  label: string,
  testId: string,
  options: ReadonlyArray<readonly [string, string]>,
  selectedValue: string,
  onChange: (value: string) => void,
): HTMLLabelElement {
  const wrap = document.createElement('label');
  wrap.className = 'pv-ill-field';
  const title = document.createElement('span');
  title.textContent = label;
  const sel = document.createElement('select');
  sel.className = 'pv-select';
  sel.setAttribute('data-testid', testId);
  for (const [val, txt] of options) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = txt;
    opt.selected = val === selectedValue;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.append(title, sel);
  return wrap;
}

function makeSliderField(
  label: string,
  testId: string,
  min: number,
  max: number,
  step: number,
  value: number,
  formatVal: (v: number) => string,
  onLive: (v: number) => void,
  onCommit: (v: number) => void,
): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'pv-ill-field';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  const row = document.createElement('div');
  row.className = 'pv-ill-slider-row';
  const range = document.createElement('input');
  range.type = 'range';
  range.min = String(min);
  range.max = String(max);
  range.step = String(step);
  range.value = String(value);
  range.setAttribute('data-testid', testId);
  const valSpan = document.createElement('span');
  valSpan.className = 'pv-ill-slider-val';
  valSpan.textContent = formatVal(value);
  range.addEventListener('input', () => {
    const num = Number(range.value);
    valSpan.textContent = formatVal(num);
    onLive(num);
  });
  range.addEventListener('change', () => {
    const num = Number(range.value);
    valSpan.textContent = formatVal(num);
    onCommit(num);
  });
  row.append(range, valSpan);
  wrap.append(lbl, row);
  return wrap;
}

interface StudioInspectorCallbacks {
  getDoc: () => IllustrationStudioDocument;
  onLiveChange: (next: IllustrationStudioDocument) => void;
  onCommitChange: (next: IllustrationStudioDocument, resyncPanel?: boolean) => void;
  onDeselect: () => void;
  onDeleteSelected: () => void;
}

function renderStudioInspectorPanel(
  panelEl: HTMLElement,
  doc: IllustrationStudioDocument,
  activeTool: IllStudioTool,
  selectedItem: { kind: StudioItemCategory; id: string } | null,
  defaults: StudioToolDefaults,
  cb: StudioInspectorCallbacks,
): void {
  const sv = I18N_SV.step4.illStudio;
  const sec = document.createElement('section');
  sec.className = 'pv-card pv-panel-section';

  // 1) Rubrik under illustrationen
  const gCap = document.createElement('div');
  gCap.className = 'pv-ill-panel-group';
  const hCap = document.createElement('h4');
  hCap.className = 'pv-ill-panel-heading';
  hCap.textContent = sv.captionHeading;

  const titleWrap = document.createElement('label');
  titleWrap.className = 'pv-ill-field';
  titleWrap.textContent = sv.captionTitleLabel;
  const titleInp = document.createElement('input');
  titleInp.type = 'text';
  titleInp.className = 'pv-input';
  titleInp.setAttribute('data-testid', 'ill-caption-title-input');
  titleInp.value = doc.caption.title;
  titleInp.addEventListener('input', () => {
    const cur = cb.getDoc();
    cb.onLiveChange({ ...cur, caption: { ...cur.caption, title: titleInp.value } });
  });
  titleInp.addEventListener('change', () => {
    const cur = cb.getDoc();
    cb.onCommitChange({ ...cur, caption: { ...cur.caption, title: titleInp.value } }, false);
  });
  titleWrap.appendChild(titleInp);

  const subWrap = document.createElement('label');
  subWrap.className = 'pv-ill-field';
  subWrap.textContent = sv.captionSubtitleLabel;
  const subInp = document.createElement('input');
  subInp.type = 'text';
  subInp.className = 'pv-input';
  subInp.setAttribute('data-testid', 'ill-caption-subtitle-input');
  subInp.value = doc.caption.subtitle;
  subInp.addEventListener('input', () => {
    const cur = cb.getDoc();
    cb.onLiveChange({ ...cur, caption: { ...cur.caption, subtitle: subInp.value } });
  });
  subInp.addEventListener('change', () => {
    const cur = cb.getDoc();
    cb.onCommitChange({ ...cur, caption: { ...cur.caption, subtitle: subInp.value } }, false);
  });
  subWrap.appendChild(subInp);

  gCap.append(
    hCap,
    titleWrap,
    subWrap,
    makeLabeledCheckbox(sv.showScalebarLabel, doc.caption.showScalebar, 'ill-caption-scalebar-check', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, caption: { ...cur.caption, showScalebar: v } }, false);
    }),
    makeLabeledCheckbox(sv.showNorthArrowLabel, doc.caption.showNorthArrow, 'ill-caption-north-check', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, caption: { ...cur.caption, showNorthArrow: v } }, false);
    }),
    makeLabeledCheckbox(sv.showMiniLegendLabel, doc.caption.showMiniLegend, 'ill-caption-legend-check', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, caption: { ...cur.caption, showMiniLegend: v } }, false);
    }),
    makeLabeledCheckbox(
      sv.showNonBindingNoteLabel,
      doc.caption.showNonBindingNote,
      'ill-caption-nonbinding-check',
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, caption: { ...cur.caption, showNonBindingNote: v } }, false);
      },
    ),
  );

  // 2) Sol, skugga & skraffering
  const gShadow = document.createElement('div');
  gShadow.className = 'pv-ill-panel-group';
  const hShadow = document.createElement('h4');
  hShadow.className = 'pv-ill-panel-heading';
  hShadow.textContent = sv.shadowHeading;

  const compassGrid = document.createElement('div');
  compassGrid.className = 'pv-ill-compass-grid';
  for (const [deg, lbl] of [
    [225, 'SV 225°'],
    [180, 'S 180°'],
    [135, 'SÖ 135°'],
    [270, 'V 270°'],
  ] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      Math.round(doc.shadow.azimuthDeg) === deg
        ? 'pv-ill-compass-btn is-active'
        : 'pv-ill-compass-btn';
    btn.setAttribute('data-testid', `ill-shadow-az-${deg}`);
    btn.textContent = lbl;
    btn.addEventListener('click', () => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, azimuthDeg: deg } }, true);
    });
    compassGrid.appendChild(btn);
  }

  gShadow.append(
    hShadow,
    makeLabeledCheckbox(sv.shadowEnabledLabel, doc.shadow.enabled, 'ill-shadow-enabled', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, enabled: v } }, false);
    }),
    compassGrid,
    makeSliderField(
      sv.shadowAzimuthLabel,
      'ill-shadow-azimuth-range',
      0,
      360,
      5,
      doc.shadow.azimuthDeg,
      (v) => `${Math.round(v)}°`,
      (v) => {
        const cur = cb.getDoc();
        cb.onLiveChange({ ...cur, shadow: { ...cur.shadow, azimuthDeg: v } });
      },
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, azimuthDeg: v } }, true);
      },
    ),
    makeSliderField(
      sv.shadowLengthLabel,
      'ill-shadow-length-range',
      0.2,
      1.6,
      0.05,
      doc.shadow.lengthFactor,
      (v) => `${v.toFixed(2)}×`,
      (v) => {
        const cur = cb.getDoc();
        cb.onLiveChange({ ...cur, shadow: { ...cur.shadow, lengthFactor: v } });
      },
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, lengthFactor: v } }, false);
      },
    ),
    makeSliderField(
      sv.shadowOpacityLabel,
      'ill-shadow-opacity-range',
      0.05,
      0.6,
      0.02,
      doc.shadow.opacity,
      (v) => `${Math.round(v * 100)}%`,
      (v) => {
        const cur = cb.getDoc();
        cb.onLiveChange({ ...cur, shadow: { ...cur.shadow, opacity: v } });
      },
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, opacity: v } }, false);
      },
    ),
    makeLabeledCheckbox(sv.autoHatchLabel, doc.autoSurfaceHatching, 'ill-auto-hatch', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, autoSurfaceHatching: v }, false);
    }),
  );

  // 3) Verktyg & markerat objekt
  const gProps = document.createElement('div');
  gProps.className = 'pv-ill-panel-group';
  const hProps = document.createElement('h4');
  hProps.className = 'pv-ill-panel-heading';
  hProps.textContent = sv.toolPropsHeading;
  gProps.appendChild(hProps);

  const selTree =
    selectedItem?.kind === 'tree' ? doc.trees.find((t) => t.id === selectedItem.id) ?? null : null;
  const selArea =
    selectedItem?.kind === 'area' ? doc.areas.find((a) => a.id === selectedItem.id) ?? null : null;
  const selLine =
    selectedItem?.kind === 'line' ? doc.lines.find((l) => l.id === selectedItem.id) ?? null : null;
  const selText =
    selectedItem?.kind === 'text' ? doc.texts.find((t) => t.id === selectedItem.id) ?? null : null;
  const selDetail =
    selectedItem?.kind === 'detail'
      ? doc.details.find((d) => d.id === selectedItem.id) ?? null
      : null;

  if (selectedItem) {
    const badge = document.createElement('div');
    badge.className = 'pv-ill-selection-badge';
    const lbl = document.createElement('span');
    lbl.textContent = `${sv.selectedPrefix}${STUDIO_CATEGORY_LABELS[selectedItem.kind]}`;
    const btns = document.createElement('div');
    btns.className = 'pv-map-toolbar-group';
    const deselBtn = document.createElement('button');
    deselBtn.type = 'button';
    deselBtn.className = 'pv-btn pv-btn-sm';
    deselBtn.textContent = sv.deselectBtn;
    deselBtn.addEventListener('click', () => cb.onDeselect());
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'pv-btn pv-btn-sm';
    delBtn.setAttribute('data-testid', 'ill-delete-selected-btn');
    delBtn.textContent = sv.deleteSelectedBtn;
    delBtn.addEventListener('click', () => cb.onDeleteSelected());
    btns.append(deselBtn, delBtn);
    badge.append(lbl, btns);
    gProps.appendChild(badge);
  }

  const showTreeControls =
    Boolean(selTree) ||
    activeTool === 'tree' ||
    activeTool === 'alley' ||
    activeTool === 'shrub' ||
    (activeTool === 'select' && !selectedItem);
  const showAreaControls =
    Boolean(selArea) || activeTool === 'area' || (activeTool === 'select' && !selectedItem);
  const showLineControls =
    Boolean(selLine) || activeTool === 'line' || activeTool === 'hedge';
  const showTextControls = Boolean(selText) || activeTool === 'text';
  const showDetailControls = Boolean(selDetail) || activeTool === 'detail';

  if (showTreeControls) {
    const curKind = selTree?.kind ?? defaults.treeKind;
    const curRadius = selTree?.radiusM ?? defaults.treeRadiusM;
    gProps.appendChild(
      makeSelectField(
        sv.treeKindLabel,
        'ill-tree-kind-select',
        Object.entries(STUDIO_TREE_KIND_LABELS),
        curKind,
        (val) => {
          const k = val as StudioTreeKind;
          defaults.treeKind = k;
          if (selTree) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, trees: cur.trees.map((t) => (t.id === selTree.id ? { ...t, kind: k } : t)) },
              true,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.treeRadiusLabel,
        'ill-tree-radius-range',
        1.0,
        10.0,
        0.2,
        curRadius,
        (v) => `${v.toFixed(1)} m`,
        (v) => {
          defaults.treeRadiusM = v;
          if (selTree) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              trees: cur.trees.map((t) => (t.id === selTree.id ? { ...t, radiusM: v } : t)),
            });
          }
        },
        (v) => {
          defaults.treeRadiusM = v;
          if (selTree) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, trees: cur.trees.map((t) => (t.id === selTree.id ? { ...t, radiusM: v } : t)) },
              false,
            );
          }
        },
      ),
    );
    if (activeTool === 'alley') {
      gProps.appendChild(
        makeSliderField(
          sv.alleySpacingLabel,
          'ill-alley-spacing-range',
          3.5,
          24.0,
          0.5,
          defaults.alleySpacingM,
          (v) => `${v.toFixed(1)} m`,
          (v) => {
            defaults.alleySpacingM = v;
          },
          (v) => {
            defaults.alleySpacingM = v;
          },
        ),
      );
    }
  }

  if (showAreaControls) {
    const curMat = selArea?.material ?? defaults.areaMaterial;
    const curHatch = selArea?.hatch ?? defaults.areaHatch;
    const curOpacity = selArea?.opacity ?? defaults.areaOpacity;

    const matLbl = document.createElement('span');
    matLbl.className = 'pv-ill-field';
    matLbl.textContent = sv.areaMaterialLabel;
    const matGrid = document.createElement('div');
    matGrid.className = 'pv-ill-swatch-grid';
    for (const spec of listStudioAreaMaterials()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        spec.id === curMat ? 'pv-ill-swatch-btn is-active' : 'pv-ill-swatch-btn';
      btn.setAttribute('data-testid', `ill-material-${spec.id}`);
      const chip = document.createElement('span');
      chip.className = 'pv-ill-swatch-chip';
      chip.style.background = spec.fillHex;
      chip.style.borderColor = spec.strokeHex;
      btn.append(chip, document.createTextNode(spec.label));
      btn.addEventListener('click', () => {
        defaults.areaMaterial = spec.id;
        defaults.areaHatch = spec.hatch;
        defaults.areaOpacity = spec.opacity;
        if (selArea) {
          const cur = cb.getDoc();
          cb.onCommitChange(
            {
              ...cur,
              areas: cur.areas.map((a) =>
                a.id === selArea.id
                  ? {
                      ...a,
                      material: spec.id,
                      hatch: spec.hatch,
                      fillHex: spec.fillHex,
                      strokeHex: spec.strokeHex,
                      opacity: spec.opacity,
                      hatchSpacingMm: spec.hatchSpacingMm,
                    }
                  : a,
              ),
            },
            true,
          );
        } else {
          renderStudioInspectorPanel(panelEl, cb.getDoc(), activeTool, selectedItem, defaults, cb);
        }
      });
      matGrid.appendChild(btn);
    }

    gProps.append(
      matLbl,
      matGrid,
      makeSelectField(
        sv.areaHatchLabel,
        'ill-hatch-select',
        Object.entries(STUDIO_HATCH_LABELS),
        curHatch,
        (val) => {
          const h = val as StudioHatchPattern;
          defaults.areaHatch = h;
          if (selArea) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, areas: cur.areas.map((a) => (a.id === selArea.id ? { ...a, hatch: h } : a)) },
              false,
            );
          }
        },
      ),
      makeSliderField(
        sv.areaOpacityLabel,
        'ill-area-opacity-range',
        0.15,
        1.0,
        0.05,
        curOpacity,
        (v) => `${Math.round(v * 100)}%`,
        (v) => {
          defaults.areaOpacity = v;
          if (selArea) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              areas: cur.areas.map((a) => (a.id === selArea.id ? { ...a, opacity: v } : a)),
            });
          }
        },
        (v) => {
          defaults.areaOpacity = v;
          if (selArea) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, areas: cur.areas.map((a) => (a.id === selArea.id ? { ...a, opacity: v } : a)) },
              false,
            );
          }
        },
      ),
    );
  }

  if (showLineControls) {
    const curLineKind = selLine?.kind ?? (activeTool === 'hedge' ? 'hack' : defaults.lineKind);
    const curLineW = selLine?.widthM ?? defaults.lineWidthM;
    gProps.appendChild(
      makeSelectField(
        sv.lineKindLabel,
        'ill-line-kind-select',
        Object.entries(STUDIO_LINE_KIND_LABELS),
        curLineKind,
        (val) => {
          const k = val as StudioLineKind;
          defaults.lineKind = k;
          if (selLine) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, lines: cur.lines.map((l) => (l.id === selLine.id ? { ...l, kind: k } : l)) },
              false,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.lineWidthLabel,
        'ill-line-width-range',
        0.5,
        6.0,
        0.2,
        curLineW,
        (v) => `${v.toFixed(1)} m`,
        (v) => {
          defaults.lineWidthM = v;
          if (selLine) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              lines: cur.lines.map((l) => (l.id === selLine.id ? { ...l, widthM: v } : l)),
            });
          }
        },
        (v) => {
          defaults.lineWidthM = v;
          if (selLine) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, lines: cur.lines.map((l) => (l.id === selLine.id ? { ...l, widthM: v } : l)) },
              false,
            );
          }
        },
      ),
    );
  }

  if (showTextControls) {
    const curTextVal = selText?.text ?? defaults.textDefault;
    const curTextStyle = selText?.style ?? defaults.textStyle;
    const curTextSize = selText?.fontSizePt ?? defaults.textSizePt;
    const curTextRot = selText?.rotationDeg ?? defaults.textRotationDeg;

    const txtWrap = document.createElement('label');
    txtWrap.className = 'pv-ill-field';
    txtWrap.textContent = sv.textValueLabel;
    const txtInp = document.createElement('input');
    txtInp.type = 'text';
    txtInp.className = 'pv-input';
    txtInp.setAttribute('data-testid', 'ill-prop-text-input');
    txtInp.value = curTextVal;
    txtInp.addEventListener('input', () => {
      defaults.textDefault = txtInp.value;
      if (selText) {
        const cur = cb.getDoc();
        cb.onLiveChange({
          ...cur,
          texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, text: txtInp.value } : t)),
        });
      }
    });
    txtInp.addEventListener('change', () => {
      defaults.textDefault = txtInp.value;
      if (selText) {
        const cur = cb.getDoc();
        cb.onCommitChange(
          {
            ...cur,
            texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, text: txtInp.value } : t)),
          },
          false,
        );
      }
    });
    txtWrap.appendChild(txtInp);
    gProps.appendChild(txtWrap);

    gProps.appendChild(
      makeSelectField(
        sv.textStyleLabel,
        'ill-text-style-select',
        Object.entries(STUDIO_TEXT_STYLE_LABELS),
        curTextStyle,
        (val) => {
          const st = val as StudioTextStyle;
          defaults.textStyle = st;
          if (selText) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, style: st } : t)) },
              false,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.textSizeLabel,
        'ill-text-size-range',
        5,
        24,
        0.5,
        curTextSize,
        (v) => `${v.toFixed(1)} pt`,
        (v) => {
          defaults.textSizePt = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, fontSizePt: v } : t)),
            });
          }
        },
        (v) => {
          defaults.textSizePt = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, fontSizePt: v } : t)) },
              false,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.textRotationLabel,
        'ill-text-rotation-range',
        -180,
        180,
        5,
        curTextRot,
        (v) => `${Math.round(v)}°`,
        (v) => {
          defaults.textRotationDeg = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, rotationDeg: v } : t)),
            });
          }
        },
        (v) => {
          defaults.textRotationDeg = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, rotationDeg: v } : t)) },
              false,
            );
          }
        },
      ),
    );
  }

  if (showDetailControls) {
    const curDetKind = selDetail?.kind ?? defaults.detailKind;
    gProps.appendChild(
      makeSelectField(
        sv.detailKindLabel,
        'ill-detail-kind-select',
        Object.entries(STUDIO_DETAIL_KIND_LABELS),
        curDetKind,
        (val) => {
          const dk = val as StudioDetailKind;
          defaults.detailKind = dk;
          if (selDetail) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              {
                ...cur,
                details: cur.details.map((d) => (d.id === selDetail.id ? { ...d, kind: dk } : d)),
              },
              false,
            );
          }
        },
      ),
    );
  }

  // 4) Lager i illustration
  const gLayers = document.createElement('div');
  gLayers.className = 'pv-ill-panel-group';
  const hLayers = document.createElement('h4');
  hLayers.className = 'pv-ill-panel-heading';
  hLayers.textContent = sv.layersHeading;
  gLayers.append(
    hLayers,
    makeLabeledCheckbox(
      sv.layerAutoBuildings,
      doc.showAutoIllustration,
      'ill-layer-auto-buildings',
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, showAutoIllustration: v }, false);
      },
    ),
    makeLabeledCheckbox(sv.layerAutoTrees, doc.showAutoTrees, 'ill-layer-auto-trees', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, showAutoTrees: v }, false);
    }),
    makeLabeledCheckbox(sv.layerPlanBorder, doc.showPlanBorder, 'ill-layer-plan-border', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, showPlanBorder: v }, false);
    }),
  );

  // 5) Kompakt stil-teckenförklaring (alltid tillgänglig längst ner)
  const theme = resolveStudioTheme(doc.studioStyleId);
  const swatches = legendSwatches(theme.baseIllustrationStyle.style_id);
  const legDetails = document.createElement('details');
  legDetails.open = doc.layoutMode === 'classic';
  const legSummary = document.createElement('summary');
  legSummary.className = 'pv-ill-panel-heading';
  legSummary.style.cursor = 'pointer';
  legSummary.textContent = `Teckenförklaring (${theme.label})`;
  const legList = document.createElement('div');
  legList.style.marginTop = '6px';
  const items: ReadonlyArray<readonly [string, string]> = [
    ['building_pitched', 'Byggnad, tak och skugga'],
    ['accessory', 'Komplementbyggnad'],
    ['street_curb', 'Gata, trottoar och kantsten'],
    ['plaza', 'Torg / hårdgjord yta'],
    ['courtyard', 'Gård / grönyta'],
    ['park', 'Park / naturmark'],
    ['tree', 'Träd'],
    ['water', 'Vatten'],
    ['entrance', 'Entré'],
  ];
  for (const [key, label] of items) {
    const row = document.createElement('div');
    row.className = 'pv-legend-swatch-row';
    const svg = swatches[key];
    if (svg) {
      const img = document.createElement('img');
      img.className = 'pv-legend-swatch-img';
      img.width = 34;
      img.height = 16;
      img.alt = label;
      img.style.background = theme.paper;
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      row.appendChild(img);
    }
    const span = document.createElement('span');
    span.textContent = label;
    row.appendChild(span);
    legList.appendChild(row);
  }
  legDetails.append(legSummary, legList);

  sec.append(gCap, gShadow, gProps, gLayers, legDetails);
  panelEl.replaceChildren(sec);
}

function renderVolumeInfoPanel(
  panelEl: HTMLElement,
  project: PlanProject,
  styleId: string,
  profileId: string,
): void {
  const st = getVolumeStyle(styleId);
  const feats =
    project.layers.byggratt_3d.length > 0
      ? project.layers.byggratt_3d
      : build3dEnvelope(project.layers).features;

  const sec = document.createElement('section');
  sec.className = 'pv-card pv-panel-section';

  const h = document.createElement('h3');
  h.className = 'pv-card-title';
  h.textContent = `${I18N_SV.step4.tabVolymstudie} \u2014 ${st.label}`;

  const desc = document.createElement('p');
  desc.className = 'pv-hint';
  desc.textContent = st.description;

  const legTitle = document.createElement('h4');
  legTitle.className = 'pv-panel-subheading';
  legTitle.textContent = 'Teckenförklaring';

  const legList = document.createElement('div');
  for (const [label, colHex, op] of volumeLegend(feats, st.style_id, profileId)) {
    const row = document.createElement('div');
    row.className = 'pv-legend-swatch-row';
    const box = document.createElement('span');
    box.className = 'pv-legend-swatch-box';
    box.style.background = colHex;
    box.style.opacity = `${Math.max(0.45, op).toFixed(2)}`;
    const txt = document.createElement('span');
    txt.textContent = label;
    row.append(box, txt);
    legList.appendChild(row);
  }

  const figTitle = document.createElement('h4');
  figTitle.className = 'pv-panel-subheading';
  figTitle.textContent = I18N_SV.step4.keyFiguresHeading;

  const table = document.createElement('table');
  table.className = 'pv-table pv-volume-figs-table';
  table.setAttribute('data-testid', 'volume-key-figures-table');
  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  for (const [lbl, isNum] of [
    ['Bet.', false],
    ['Del', false],
    ['BYA m²', true],
    ['Höjd m', true],
    ['Volym m³', true],
  ] as const) {
    const th = document.createElement('th');
    if (isNum) th.className = 'is-num num';
    th.textContent = lbl;
    htr.appendChild(th);
  }
  thead.appendChild(htr);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  const figs = computeVolumeKeyFigures(feats);
  let totBya = 0;
  let totVol = 0;
  for (const row of figs) {
    totBya += row.byggnadsarea_m2;
    totVol += row.volym_m3;
    const tr = document.createElement('tr');
    const cells: ReadonlyArray<readonly [string, boolean]> = [
      [row.beteckning, false],
      [row.del, false],
      [formatSweInt(row.byggnadsarea_m2), true],
      [formatera(row.hojd_m, 1), true],
      [formatSweInt(row.volym_m3), true],
    ];
    for (const [val, isNum] of cells) {
      const td = document.createElement('td');
      if (isNum) td.className = 'is-num num';
      td.textContent = val;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  const totTr = document.createElement('tr');
  totTr.className = 'pv-volume-figs-total';
  for (const [val, isNum] of [
    ['Totalt', false],
    ['', false],
    [formatSweInt(totBya), true],
    ['', true],
    [formatSweInt(totVol), true],
  ] as const) {
    const td = document.createElement('td');
    if (isNum) td.className = 'is-num num';
    td.textContent = val;
    totTr.appendChild(td);
  }
  tbody.appendChild(totTr);
  table.appendChild(tbody);

  if (figs.length === 0) {
    const emptyNote = document.createElement('p');
    emptyNote.className = 'pv-hint pv-mt-sm';
    emptyNote.setAttribute('data-testid', 'volume-empty-hint');
    emptyNote.textContent =
      'Inga 3D-volymer ännu. Rita ett användningsområde (t.ex. B) med höjd- eller våningsbestämmelse i Rita plan.';
    sec.append(h, desc, legTitle, legList, figTitle, table, emptyNote);
  } else {
    const note = document.createElement('p');
    note.className = 'pv-hint pv-mt-md';
    note.textContent =
      'Volymerna visar största möjliga byggrätt enligt planbestämmelserna (byggnadsarea, höjd och takform). Illustration – ej juridiskt bindande. Volym är ungefärlig.';
    sec.append(h, desc, legTitle, legList, figTitle, table, note);
  }
  panelEl.replaceChildren(sec);
}

export function buildEffectiveDisplayOptions(
  display: SheetDisplayOptions,
  toggles?: ExtraLayerToggles,
  sectionLines?: readonly SectionLineDef[],
  activeSectionId?: string | null,
): SheetDisplayOptions {
  const entries: LegendEntry[] = [...(display.grans_entries ?? [])];
  if (toggles?.administrativGrans && !entries.some((e) => e.kind === 'administrativ_grans')) {
    entries.push({
      kind: 'administrativ_grans',
      label: 'Administrativ gräns',
      enabled: true,
    });
  }
  if (toggles?.sekundarEgenskapsgrans && !entries.some((e) => e.kind === 'sekundar_egenskapsgrans')) {
    entries.push({
      kind: 'sekundar_egenskapsgrans',
      label: 'Sekundär egenskapsgräns',
      enabled: true,
    });
  }
  return {
    ...display,
    show_administrativ_grans: toggles?.administrativGrans ?? display.show_administrativ_grans,
    show_sekundar_egenskapsgrans:
      toggles?.sekundarEgenskapsgrans ?? display.show_sekundar_egenskapsgrans,
    show_illustration_linje: toggles?.illustrationLinjer ?? display.show_illustration_linje,
    show_illustration_text: toggles?.illustrationText ?? display.show_illustration_text,
    section_lines: sectionLines ? [...sectionLines] : display.section_lines,
    active_section_id:
      activeSectionId !== undefined ? (activeSectionId ?? undefined) : display.active_section_id,
    grans_entries: entries.length > 0 ? entries : display.grans_entries,
  };
}

function buildSectionGrundkartaInput(
  gkItems: readonly GrundkartaLayerRenderItem[],
  project: PlanProject,
): SectionGrundkartaInput {
  const layers = gkItems
    .filter((l) => l.visible && l.opacity > 0)
    .map((l) => ({
      tableName: l.tableName,
      kind: l.tableName,
      features: l.features,
    }));
  const existingBuildings = extractGkBuildingFeatures(gkItems, project.layers);
  return {
    layers,
    existingBuildings,
  };
}

function nextSectionLabel(existing: readonly SectionLineDef[]): { id: string; label: string } {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const usedLetters = new Set(
    existing.map((l) => l.label.trim().charAt(0).toUpperCase()).filter(Boolean),
  );
  let letter = '';
  for (let i = 0; i < alphabet.length; i++) {
    if (!usedLetters.has(alphabet[i])) {
      letter = alphabet[i];
      break;
    }
  }
  if (!letter) {
    letter = `S${existing.length + 1}`;
  }
  return {
    id: `sec-${letter.toLowerCase()}-${Date.now().toString(36)}`,
    label: `${letter}\u2013${letter}'`,
  };
}

function sanitizeFileSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'sektion';
}

const DEFAULT_SUN_HOURS_DATE = '2027-06-21';

function computePlanGeometryFingerprint(
  project: PlanProject,
  gkItems: readonly GrundkartaLayerRenderItem[],
): string {
  const summarizeLayer = (feats: readonly { geometry: unknown; properties: Record<string, unknown> }[]): string => {
    const raw = feats.length;
    if (raw === 0) return '0';
    let propHash = '';
    for (let i = 0; i < Math.min(raw, 24); i++) {
      const p = feats[i].properties;
      propHash += `${String(p.primar_beteckning ?? p.beteckning ?? '')}:${String(p.symbol_typ ?? '')}:${String(p.hojd_m ?? p.h_max ?? p.vaningsantal ?? p.extrusion_m ?? '')};`;
    }
    return `${raw}:${propHash}`;
  };
  const rawBounds = computePlanRawBounds(project.layers);
  const boundsSig = rawBounds
    ? rawBounds.map((v) => (Number.isFinite(v) ? v.toFixed(2) : 'x')).join(',')
    : 'none';
  const gkSig = gkItems
    .filter((g) => g.visible && g.opacity > 0)
    .map((g) => `${g.tableName}:${g.sourceDxfLayer ?? ''}:${g.opacity.toFixed(2)}:${g.features.length}`)
    .join(',');
  return [
    boundsSig,
    summarizeLayer(project.layers.planomrade),
    summarizeLayer(project.layers.anvandningsomrade),
    summarizeLayer(project.layers.egenskapsomrade),
    summarizeLayer(project.layers.byggratt_3d),
    gkSig,
  ].join('#');
}

export function renderStep4Blad(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step4State,
  callbacks: Step4Callbacks,
): () => void {
  let activeTab: Step4TabId = state.activeTab ?? 'plankarta';
  let currentSolMode: SolstudieMode = state.solstudieMode ?? 'matrix';
  let currentSunHoursDate: string = state.solstudieSunHoursDate ?? DEFAULT_SUN_HOURS_DATE;
  let currentConfig = state.sheetConfig;
  let currentDisplay = state.displayOptions;
  let currentStudio: IllustrationStudioDocument = state.illustrationStudio
    ? cloneStudioDoc(state.illustrationStudio)
    : createDefaultStudioDocument(buildPlanProjectForSheet(state.planDoc).metadata?.plannamn);
  let currentIllStyle = state.illustrationStyleId ?? currentStudio.studioStyleId;
  if (currentStudio.studioStyleId !== currentIllStyle && state.illustrationStudio) {
    currentIllStyle = currentStudio.studioStyleId;
  }
  const illUndoStack: IllustrationStudioDocument[] = [];
  const illRedoStack: IllustrationStudioDocument[] = [];
  let activeIllTool: IllStudioTool = 'select';
  let selectedIllItem: { kind: StudioItemCategory; id: string } | null = null;
  const studioToolDefaults: StudioToolDefaults = {
    treeKind: 'lovtrad_tysk',
    treeRadiusM: 3.2,
    alleySpacingM: 9.0,
    areaMaterial: 'torgsten',
    areaHatch: STUDIO_AREA_MATERIALS.torgsten.hatch,
    areaOpacity: STUDIO_AREA_MATERIALS.torgsten.opacity,
    lineKind: 'gangstrak',
    lineWidthM: 1.8,
    textStyle: 'platsnamn',
    textSizePt: 9.5,
    textRotationDeg: 0,
    textDefault: 'Gårdsrum',
    detailKind: 'entre',
  };
  let currentVolStyle = state.volumeStyleId ?? 'material';
  let currentCamPreset: CameraPresetId = state.volumeCameraPreset ?? 'sw';
  let currentSolDates: string[] = [
    ...(state.solstudieDates ??
      SOL_DATE_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.dateIso)),
  ];
  let currentSolHours: Array<number | string> = [
    ...(state.solstudieHours ?? SOL_DEFAULT_HOURS),
  ];
  let currentSolOverrides: SolstudieOverridesRecord = state.solstudieOverrides
    ? {
        defaultExistingHeightM: state.solstudieOverrides.defaultExistingHeightM,
        buildingHeightById: { ...state.solstudieOverrides.buildingHeightById },
        demolishedBuildingIds: [...state.solstudieOverrides.demolishedBuildingIds],
      }
    : {
        defaultExistingHeightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
        buildingHeightById: {},
        demolishedBuildingIds: [],
      };
  let currentSectionLines: SectionLineDef[] = state.sectionLines
    ? state.sectionLines.map((l) => ({
        ...l,
        a: [l.a[0], l.a[1]],
        b: [l.b[0], l.b[1]],
      }))
    : [];
  let currentActiveSectionId: string | null = state.activeSectionId ?? null;
  let currentPhysicalModelConfig: PhysicalModelConfig = createDefaultPhysicalModelConfig(
    state.physicalModelConfig,
  );

  let disposed = false;
  let rafId: number | null = null;
  let volController: VolumeSceneController | null = null;
  let physicalModelHandle: PhysicalModelViewHandle | null = null;
  let resizeHandler: (() => void) | null = null;
  let subViewAbort: AbortController | null = null;
  let panelCollapseObserver: MutationObserver | null = null;

  const bindCardClearance = (card: HTMLElement, onPanelToggled?: () => void): void => {
    if (panelCollapseObserver) {
      panelCollapseObserver.disconnect();
      panelCollapseObserver = null;
    }
    const workspaceEl = stageEl.parentElement;
    const apply = (): void => {
      const collapsed = workspaceEl?.classList.contains('is-panel-collapsed') ?? false;
      card.style.paddingLeft = railEl.childElementCount > 0 ? '68px' : '0px';
      card.style.paddingRight =
        !collapsed && panelEl.childElementCount > 0 ? 'calc(var(--pv-panel-w) + 28px)' : '0px';
    };
    apply();
    if (workspaceEl) {
      panelCollapseObserver = new MutationObserver(() => {
        if (disposed) return;
        apply();
        onPanelToggled?.();
      });
      panelCollapseObserver.observe(workspaceEl, { attributes: true, attributeFilter: ['class'] });
    }
  };

  let cached3dInset: {
    signature: string;
    pngBytes: Uint8Array;
    image: HTMLImageElement;
    loaded: boolean;
  } | null = null;

  const isSectionLineFinite = (l: SectionLineDef): boolean =>
    Number.isFinite(l.a[0]) &&
    Number.isFinite(l.a[1]) &&
    Number.isFinite(l.b[0]) &&
    Number.isFinite(l.b[1]);

  const isSectionLineNearBounds = (
    l: SectionLineDef,
    bounds: readonly [number, number, number, number],
  ): boolean => {
    const span = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
    const pad = Math.max(2000, span * 10);
    const minX = Math.min(l.a[0], l.b[0]);
    const maxX = Math.max(l.a[0], l.b[0]);
    const minY = Math.min(l.a[1], l.b[1]);
    const maxY = Math.max(l.a[1], l.b[1]);
    return (
      maxX >= bounds[0] - pad &&
      minX <= bounds[2] + pad &&
      maxY >= bounds[1] - pad &&
      minY <= bounds[3] + pad
    );
  };

  const resolveSectionLinesForProject = (project: PlanProject): SectionLineDef[] => {
    currentSectionLines = currentSectionLines.filter(isSectionLineFinite);
    const rawBounds = computePlanRawBounds(project.layers);
    if (
      rawBounds &&
      currentSectionLines.length > 0 &&
      !currentSectionLines.some((l) => isSectionLineNearBounds(l, rawBounds))
    ) {
      currentSectionLines = [];
    }
    if (currentSectionLines.length === 0) {
      const def = computeDefaultSectionLine(project);
      currentSectionLines = [def];
      currentActiveSectionId = def.id;
    } else if (
      !currentActiveSectionId ||
      !currentSectionLines.some((l) => l.id === currentActiveSectionId)
    ) {
      currentActiveSectionId = currentSectionLines[0].id;
    }
    return currentSectionLines;
  };

  const ensure3dInsetSnapshot = (
    project: PlanProject,
    gkItems: readonly GrundkartaLayerRenderItem[],
    onImageReady: () => void,
  ): { pngBytes: Uint8Array; image: HTMLImageElement | undefined } => {
    const sig = [
      currentConfig.profileId,
      currentVolStyle,
      currentCamPreset,
      state.planFileName ?? '',
      computePlanGeometryFingerprint(project, gkItems),
    ].join('|');

    if (cached3dInset && cached3dInset.signature === sig) {
      return {
        pngBytes: cached3dInset.pngBytes,
        image:
          cached3dInset.loaded && cached3dInset.image.complete && cached3dInset.image.naturalWidth > 0
            ? cached3dInset.image
            : undefined,
      };
    }

    const snap = renderVolumeSnapshot(
      {
        planLayers: project.layers,
        grundkartaLayers: gkItems,
        profileId: currentConfig.profileId,
        styleId: currentVolStyle,
      },
      {
        widthPx: 960,
        heightPx: 600,
        preset: currentCamPreset === 'top' ? 'sw' : currentCamPreset,
      },
    );

    const img = new Image();
    const entry = {
      signature: sig,
      pngBytes: snap.pngBytes,
      image: img,
      loaded: false,
    };
    cached3dInset = entry;
    img.onload = () => {
      entry.loaded = true;
      if (!disposed && activeTab === 'plankarta') {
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

  const disposeActiveSubView = (): void => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
    if (panelCollapseObserver) {
      panelCollapseObserver.disconnect();
      panelCollapseObserver = null;
    }
    if (subViewAbort) {
      subViewAbort.abort();
      subViewAbort = null;
    }
    if (volController) {
      volController.dispose();
      volController = null;
    }
    if (physicalModelHandle) {
      physicalModelHandle.dispose();
      physicalModelHandle = null;
    }
    cached3dInset = null;
  };

  const navigateToStep = (step: 1 | 2 | 3): void => {
    if (callbacks.onNavigateStep) {
      callbacks.onNavigateStep(step);
      return;
    }
    const navBtn = document.querySelector<HTMLButtonElement>(
      `nav[aria-label="Arbetssteg"] button[data-step="${step}"]`,
    );
    navBtn?.click();
  };

  const buildEmptyGuidanceBanner = (
    project: PlanProject,
    tab: Step4TabId,
  ): HTMLElement | null => {
    const hasPlanomrade = project.layers.planomrade.length > 0;
    const hasAnvandning = project.layers.anvandningsomrade.length > 0;
    const hasEgenskap = project.layers.egenskapsomrade.length > 0;
    const hasByggratt = project.layers.byggratt_3d.length > 0;
    const hasGrundkarta = state.grundkartaDoc !== null;

    let msg: string | null = null;
    let showUnderlag = !hasGrundkarta || !state.planDoc;
    const showRita = true;

    if (!state.planDoc) {
      msg = I18N_SV.step4.noProjectWarning;
      showUnderlag = true;
    } else if (!hasPlanomrade && !hasAnvandning && !hasEgenskap) {
      msg = hasGrundkarta
        ? 'Planen saknar ännu planområde och ritade kvarter. Gå till Rita plan för att rita ytor och lägga på bestämmelser.'
        : 'Planen är tom och saknar både grundkarta och ritade kvarter. Börja i Underlag eller rita direkt i Rita plan.';
    } else if (
      !hasAnvandning &&
      !hasByggratt &&
      (tab === 'volymstudie' || tab === 'solstudie' || tab === 'sektioner' || tab === 'fysisk_modell')
    ) {
      msg =
        'Inga kvarter/användningsområden ritade ännu — volymer, skuggor och byggnader visas först när du ritat ytor i Rita plan.';
    }

    if (!msg) return null;

    const banner = document.createElement('div');
    banner.className = 'pv-banner pv-banner-ok pv-blad-empty-banner';
    banner.setAttribute('data-testid', 'step4-empty-guidance');

    const textSpan = document.createElement('span');
    textSpan.textContent = msg;
    banner.appendChild(textSpan);

    const actions = document.createElement('div');
    actions.className = 'pv-blad-empty-actions';

    if (showUnderlag) {
      const underlagBtn = document.createElement('button');
      underlagBtn.type = 'button';
      underlagBtn.className = 'pv-btn pv-btn-sm';
      underlagBtn.setAttribute('data-testid', 'step4-goto-underlag-btn');
      underlagBtn.textContent = 'Öppna Underlag';
      underlagBtn.addEventListener('click', () => navigateToStep(1));
      actions.appendChild(underlagBtn);
    }
    if (showRita) {
      const ritaBtn = document.createElement('button');
      ritaBtn.type = 'button';
      ritaBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
      ritaBtn.setAttribute('data-testid', 'step4-goto-rita-btn');
      ritaBtn.textContent = 'Gå till Rita plan';
      ritaBtn.addEventListener('click', () => navigateToStep(3));
      actions.appendChild(ritaBtn);
    }

    banner.appendChild(actions);
    return banner;
  };

  const renderActiveTab = (): void => {
    disposeActiveSubView();

    const { project, metadata } = buildPlanProjectForSheet(state.planDoc);
    const gkItems = buildGrundkartaItemsForSheet(state.grundkartaDoc, state.grundkartaLayers);
    const baseName = (state.planFileName ?? 'plan').replace(/\.gpkg$/i, '');

    const tabStrip = buildTabStrip(activeTab, (nextTab) => {
      activeTab = nextTab;
      callbacks.onTabChanged?.(nextTab);
      renderActiveTab();
    });

    const stageNodes: HTMLElement[] = [];
    if (state.feedback) {
      const banner = document.createElement('div');
      banner.className =
        state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
      banner.textContent = state.feedback.message;
      stageNodes.push(banner);
    }
    stageNodes.push(tabStrip);
    const guidanceBanner = buildEmptyGuidanceBanner(project, activeTab);

    // -----------------------------------------------------------------
    // Tab 1: Plankarta
    // -----------------------------------------------------------------
    if (activeTab === 'plankarta') {
      subViewAbort = new AbortController();
      const { signal } = subViewAbort;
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
        const showSec = Boolean(currentDisplay.show_section_lines);
        const show3d = Boolean(currentDisplay.show_3d_inset);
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
          currentDisplay,
          state.extraLayerToggles,
          currentSectionLines,
          currentActiveSectionId,
        );
        const model = createSbkSheetModel(latest.project, currentConfig, effDisplay);
        const [pageW, pageH] = model.pageMm;
        lastPageW = pageW;
        lastPageH = pageH;
        const orientLabel =
          currentConfig.orientation === 'portrait'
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
            currentDisplay,
            state.extraLayerToggles,
            currentSectionLines,
            currentActiveSectionId,
          );
          const model = createSbkSheetModel(latest.project, currentConfig, effDisplay);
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
          const filename = `${baseName}_${model.pageFormatLabel}_${currentConfig.orientation}.pdf`;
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
          config: currentConfig,
          metadata,
          displayOptions: currentDisplay,
          collapsedSections: state.collapsedPanelSections,
        },
        {
          onConfigChanged: (next) => {
            currentConfig = next;
            callbacks.onSheetConfigChanged(next);
            redrawPreview();
          },
          onMetadataChanged: (patch) => {
            callbacks.onMetadataChanged(patch);
            redrawPreview();
          },
          onDisplayOptionsChanged: (patch) => {
            currentDisplay = { ...currentDisplay, ...patch };
            callbacks.onDisplayOptionsChanged(patch);
            redrawPreview();
          },
        },
      );
      bindCardClearance(card);
      observeViewportResize(viewport, signal, () => {
        if (disposed || activeTab !== 'plankarta' || lastPageW <= 0 || lastPageH <= 0) return;
        const fit = fitSheetCanvasToViewport(previewCanvas, viewport, lastPageW, lastPageH);
        previewZoomCtl.setBaseSize(fit.cssW, fit.cssH);
      });

      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || activeTab !== 'plankarta') return;
        redrawPreview();
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 2: Illustrationsplan-studio
    // -----------------------------------------------------------------
    if (activeTab === 'illustrationsplan') {
      subViewAbort = new AbortController();
      const { signal } = subViewAbort;
      const sv = I18N_SV.step4.illStudio;

      const illCanvas = document.createElement('canvas');
      illCanvas.className = 'pv-sheet-canvas';
      illCanvas.setAttribute('data-testid', 'illustration-preview-canvas');

      const canvasWrap = document.createElement('div');
      canvasWrap.className = 'pv-ill-canvas-wrap';
      canvasWrap.appendChild(illCanvas);

      const viewport = document.createElement('div');
      viewport.className = 'pv-sheet-viewport pv-ill-viewport';
      viewport.appendChild(canvasWrap);
      const illZoomCtl = attachSheetPreviewZoom(viewport, illCanvas, signal);
      let lastIllPageW = 0;
      let lastIllPageH = 0;
      let lastIllRenderPxPerMm = 0;

      let draftPoints: Coord2D[] = [];
      let hoverWorld: Coord2D | null = null;
      let hoverIllItem: { kind: StudioItemCategory; id: string } | null = null;
      let dragState: {
        kind: StudioItemCategory;
        id: string;
        startWorld: Coord2D;
        beforeDoc: IllustrationStudioDocument;
        moved: boolean;
      } | null = null;
      let inlineTextBoxEl: HTMLDivElement | null = null;
      let seedCounter = 100;
      const nextSeed = (): number => {
        seedCounter += 37;
        return seedCounter;
      };

      const styleSel = buildIllustrationStyleSelect(currentStudio.studioStyleId);

      const layoutFramelessBtn = document.createElement('button');
      layoutFramelessBtn.type = 'button';
      layoutFramelessBtn.setAttribute('data-testid', 'illustration-layout-frameless');
      layoutFramelessBtn.textContent = sv.layoutFrameless;

      const layoutClassicBtn = document.createElement('button');
      layoutClassicBtn.type = 'button';
      layoutClassicBtn.setAttribute('data-testid', 'illustration-layout-classic');
      layoutClassicBtn.textContent = sv.layoutClassic;

      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'pv-btn pv-btn-sm';
      undoBtn.setAttribute('data-testid', 'ill-undo-btn');
      setElementTooltip(undoBtn, { title: `${sv.undoBtn} (⌘Z / Ctrl+Z)`, side: 'bottom' });
      undoBtn.append(makeIcon(Undo2), document.createTextNode(sv.undoBtn));

      const redoBtn = document.createElement('button');
      redoBtn.type = 'button';
      redoBtn.className = 'pv-btn pv-btn-sm';
      redoBtn.setAttribute('data-testid', 'ill-redo-btn');
      setElementTooltip(redoBtn, { title: `${sv.redoBtn} (⌘⇧Z / Ctrl+Y)`, side: 'bottom' });
      redoBtn.append(makeIcon(Redo2), document.createTextNode(sv.redoBtn));

      const statusHintEl = document.createElement('div');
      statusHintEl.className = 'pv-ill-status-hint';
      const statusHintText = document.createElement('span');
      const statusCountsEl = document.createElement('span');
      statusCountsEl.className = 'pv-sheet-meta';
      statusHintEl.append(statusHintText, statusCountsEl);

      const closeInlineTextBox = (): void => {
        if (inlineTextBoxEl) {
          inlineTextBoxEl.remove();
          inlineTextBoxEl = null;
        }
      };
      signal.addEventListener('abort', closeInlineTextBox);

      const syncToolbarUi = (): void => {
        styleSel.value = currentStudio.studioStyleId;
        layoutFramelessBtn.className =
          currentStudio.layoutMode === 'frameless'
            ? 'pv-ill-layout-btn is-active'
            : 'pv-ill-layout-btn';
        layoutClassicBtn.className =
          currentStudio.layoutMode === 'classic'
            ? 'pv-ill-layout-btn is-active'
            : 'pv-ill-layout-btn';
        undoBtn.disabled = illUndoStack.length === 0;
        redoBtn.disabled = illRedoStack.length === 0;

        illCanvas.classList.remove(
          'is-tool-select',
          'is-tool-draw',
          'is-tool-move',
          'is-tool-text',
          'is-tool-delete',
        );
        if (dragState) illCanvas.classList.add('is-tool-move');
        else if (activeIllTool === 'select') illCanvas.classList.add('is-tool-select');
        else if (activeIllTool === 'text') illCanvas.classList.add('is-tool-text');
        else if (activeIllTool === 'delete') illCanvas.classList.add('is-tool-delete');
        else illCanvas.classList.add('is-tool-draw');

        const hintMap: Record<IllStudioTool, string> = {
          select: sv.hintSelect,
          tree: sv.hintTree,
          alley: draftPoints.length === 0 ? sv.hintAlleyFirst : sv.hintAlleySecond,
          shrub: sv.hintShrub,
          hedge: sv.hintHedge,
          area: sv.hintArea,
          line: sv.hintLine,
          text: sv.hintText,
          detail: sv.hintDetail,
          delete: sv.hintDelete,
        };
        statusHintText.textContent = hintMap[activeIllTool];
        statusCountsEl.textContent = `Träd: ${currentStudio.trees.length} · Ytor: ${currentStudio.areas.length} · Linjer: ${currentStudio.lines.length} · Text: ${currentStudio.texts.length}`;
      };

      const buildInteractiveOverlay = (): StudioInteractiveOverlay => {
        const previewPts: (readonly [number, number])[] =
          draftPoints.length > 0
            ? [
                ...draftPoints.map((p) => [p[0], p[1]] as const),
                ...(hoverWorld ? [[hoverWorld[0], hoverWorld[1]] as const] : []),
              ]
            : [];
        return {
          selectedItem: selectedIllItem
            ? { kind: selectedIllItem.kind, id: selectedIllItem.id }
            : null,
          hoverItem: hoverIllItem
            ? { kind: hoverIllItem.kind, id: hoverIllItem.id }
            : null,
          previewPoints: previewPts.length > 0 ? previewPts : undefined,
          previewKind:
            activeIllTool === 'area'
              ? 'area'
              : activeIllTool === 'alley'
                ? 'alley'
                : 'line',
          previewRadiusM: studioToolDefaults.treeRadiusM,
        };
      };

      const syncPanel = (): void => {
        renderStudioInspectorPanel(
          panelEl,
          currentStudio,
          activeIllTool,
          selectedIllItem,
          studioToolDefaults,
          {
            getDoc: () => currentStudio,
            onLiveChange: (next) => {
              currentStudio = next;
              currentIllStyle = next.studioStyleId;
              callbacks.onIllustrationStudioChanged?.(currentStudio);
              redrawIllustration(false);
            },
            onCommitChange: (next, resyncPanel = false) => {
              commitStudio(next, true, resyncPanel);
            },
            onDeselect: () => {
              selectedIllItem = null;
              redrawIllustration(true);
            },
            onDeleteSelected: () => {
              deleteSelectedItem();
            },
          },
        );
      };

      const redrawIllustration = (resyncPanel = true): void => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const vpInfo = computeIllustrationSheetMapViewport(
          latest.project,
          currentConfig,
          currentStudio,
        );
        const fit = fitSheetCanvasToViewport(illCanvas, viewport, vpInfo.pageW, vpInfo.pageH);
        const renderPxPerMm = Math.min(2.4, Math.max(2.0, fit.cssPxPerMm));
        lastIllPageW = vpInfo.pageW;
        lastIllPageH = vpInfo.pageH;
        lastIllRenderPxPerMm = renderPxPerMm;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        renderIllustrationsplanSheetToCanvas(
          illCanvas,
          latest.project,
          gkItems,
          currentConfig,
          currentStudio.studioStyleId,
          renderPxPerMm * dpr,
          currentDisplay,
          currentStudio,
          buildInteractiveOverlay(),
        );
        illZoomCtl.setBaseSize(fit.cssW, fit.cssH);
        syncToolbarUi();
        if (resyncPanel) syncPanel();
      };

      const commitStudio = (
        next: IllustrationStudioDocument,
        recordUndo = true,
        resyncPanel = true,
      ): void => {
        if (recordUndo) {
          illUndoStack.push(cloneStudioDoc(currentStudio));
          if (illUndoStack.length > 50) illUndoStack.shift();
          illRedoStack.length = 0;
        }
        currentStudio = next;
        currentIllStyle = next.studioStyleId;
        callbacks.onIllustrationStudioChanged?.(currentStudio);
        redrawIllustration(resyncPanel);
      };

      const performUndo = (): void => {
        const prev = illUndoStack.pop();
        if (!prev) return;
        illRedoStack.push(cloneStudioDoc(currentStudio));
        currentStudio = prev;
        currentIllStyle = prev.studioStyleId;
        selectedIllItem = null;
        callbacks.onIllustrationStudioChanged?.(currentStudio);
        redrawIllustration(true);
      };

      const performRedo = (): void => {
        const next = illRedoStack.pop();
        if (!next) return;
        illUndoStack.push(cloneStudioDoc(currentStudio));
        currentStudio = next;
        currentIllStyle = next.studioStyleId;
        selectedIllItem = null;
        callbacks.onIllustrationStudioChanged?.(currentStudio);
        redrawIllustration(true);
      };

      const deleteSelectedItem = (): void => {
        if (!selectedIllItem) return;
        const next = removeStudioItem(currentStudio, selectedIllItem.kind, selectedIllItem.id);
        selectedIllItem = null;
        commitStudio(next, true, true);
      };

      const railButtons = new Map<IllStudioTool, HTMLButtonElement>();
      const setIllTool = (tool: IllStudioTool): void => {
        activeIllTool = tool;
        draftPoints = [];
        hoverWorld = null;
        closeInlineTextBox();
        for (const [t, btn] of railButtons) {
          btn.classList.toggle('is-active', t === tool);
        }
        redrawIllustration(true);
      };

      const toolSpecs: ReadonlyArray<{
        readonly id: IllStudioTool;
        readonly label: string;
        readonly testId: string;
        readonly kbd: string;
        readonly icon: Parameters<typeof createElement>[0];
      }> = [
        { id: 'select', label: sv.toolSelect, testId: 'ill-tool-select', kbd: 'V', icon: MousePointer },
        { id: 'tree', label: sv.toolTree, testId: 'ill-tool-tree', kbd: 'T', icon: TreeDeciduous },
        { id: 'alley', label: sv.toolAlley, testId: 'ill-tool-alley', kbd: 'A', icon: Trees },
        { id: 'shrub', label: sv.toolShrub, testId: 'ill-tool-shrub', kbd: 'B', icon: Sprout },
        { id: 'hedge', label: sv.toolHedge, testId: 'ill-tool-hedge', kbd: 'H', icon: Fence },
        { id: 'area', label: sv.toolArea, testId: 'ill-tool-area', kbd: 'Y', icon: Square },
        { id: 'line', label: sv.toolLine, testId: 'ill-tool-line', kbd: 'L', icon: Spline },
        { id: 'text', label: sv.toolText, testId: 'ill-tool-text', kbd: 'X', icon: Type },
        { id: 'detail', label: sv.toolDetail, testId: 'ill-tool-detail', kbd: 'D', icon: MapPin },
        { id: 'delete', label: sv.toolDelete, testId: 'ill-tool-delete', kbd: 'Del', icon: Trash2 },
      ];

      const railNodes: HTMLElement[] = [];
      for (const spec of toolSpecs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = spec.id === activeIllTool ? 'pv-rail-tool is-active' : 'pv-rail-tool';
        btn.setAttribute('data-testid', spec.testId);
        btn.setAttribute('aria-label', spec.label);
        setElementTooltip(btn, { title: spec.label, side: 'right' });
        const kbdEl = document.createElement('span');
        kbdEl.className = 'pv-rail-kbd';
        kbdEl.textContent = spec.kbd;
        btn.append(makeIcon(spec.icon), kbdEl);
        btn.addEventListener('click', () => setIllTool(spec.id));
        railButtons.set(spec.id, btn);
        railNodes.push(btn);
      }

      const railDiv = document.createElement('div');
      railDiv.className = 'pv-rail-divider';
      const railPdfBtn = document.createElement('button');
      railPdfBtn.type = 'button';
      railPdfBtn.className = 'pv-rail-badge';
      setElementTooltip(railPdfBtn, { title: I18N_SV.step4.exportIllPdfBtn, side: 'right' });
      railPdfBtn.setAttribute('aria-label', I18N_SV.step4.exportIllPdfBtn);
      railPdfBtn.appendChild(makeIcon(FileDown));
      railNodes.push(railDiv, railPdfBtn);
      railEl.replaceChildren(...railNodes);

      const finishPolyTool = (): void => {
        if (activeIllTool === 'area') {
          if (draftPoints.length < 3) return;
          const spec = STUDIO_AREA_MATERIALS[studioToolDefaults.areaMaterial];
          const newArea: StudioAreaItem = {
            id: nextStudioId('area'),
            material: studioToolDefaults.areaMaterial,
            ring: draftPoints.map((p) => [p[0], p[1]] as Coord2D),
            hatch: studioToolDefaults.areaHatch,
            fillHex: spec.fillHex,
            strokeHex: spec.strokeHex,
            opacity: studioToolDefaults.areaOpacity,
            hatchSpacingMm: spec.hatchSpacingMm,
          };
          draftPoints = [];
          hoverWorld = null;
          selectedIllItem = { kind: 'area', id: newArea.id };
          commitStudio({ ...currentStudio, areas: [...currentStudio.areas, newArea] }, true, true);
          return;
        }
        if (activeIllTool === 'line' || activeIllTool === 'hedge') {
          if (draftPoints.length < 2) return;
          const kind: StudioLineKind =
            activeIllTool === 'hedge' ? 'hack' : studioToolDefaults.lineKind;
          const newLine: StudioLineItem = {
            id: nextStudioId('line'),
            kind,
            points: draftPoints.map((p) => [p[0], p[1]] as Coord2D),
            widthM: studioToolDefaults.lineWidthM,
          };
          draftPoints = [];
          hoverWorld = null;
          selectedIllItem = { kind: 'line', id: newLine.id };
          commitStudio({ ...currentStudio, lines: [...currentStudio.lines, newLine] }, true, true);
        }
      };

      const canvasEventToMap = (ev: MouseEvent) => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const vpInfo = computeIllustrationSheetMapViewport(
          latest.project,
          currentConfig,
          currentStudio,
        );
        const rect = illCanvas.getBoundingClientRect();
        const xMm = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * vpInfo.pageW;
        const yMm = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * vpInfo.pageH;
        const [mx, my, mw, mh] = vpInfo.mapBox;
        const insideMap = xMm >= mx && xMm <= mx + mw && yMm >= my && yMm <= my + mh;
        const [worldX, worldY] = paperMmToWorld(xMm, yMm, vpInfo.mapVp);
        const mmPerPx = vpInfo.pageW / Math.max(1, rect.width);
        const tolM = Math.max(1.5, (6 * mmPerPx * vpInfo.effectiveScale) / 1000.0);
        return { insideMap, worldX, worldY, tolM };
      };

      const openInlineTextEditor = (ev: PointerEvent, worldX: number, worldY: number): void => {
        closeInlineTextBox();
        const wrapRect = canvasWrap.getBoundingClientRect();
        const box = document.createElement('div');
        box.className = 'pv-ill-inline-text-box';
        const leftPx = Math.max(4, Math.min(wrapRect.width - 260, ev.clientX - wrapRect.left));
        const topPx = Math.max(4, Math.min(wrapRect.height - 44, ev.clientY - wrapRect.top));
        box.style.left = `${Math.round(leftPx)}px`;
        box.style.top = `${Math.round(topPx)}px`;

        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'pv-input';
        inp.setAttribute('data-testid', 'ill-inline-text-input');
        inp.placeholder = 'Skriv text…';
        inp.value = studioToolDefaults.textDefault;

        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
        okBtn.setAttribute('data-testid', 'ill-inline-text-ok');
        okBtn.textContent = 'OK';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'pv-btn pv-btn-sm';
        cancelBtn.textContent = 'Avbryt';

        const submitText = (): void => {
          const val = inp.value.trim();
          closeInlineTextBox();
          if (!val) return;
          studioToolDefaults.textDefault = val;
          const item: StudioTextItem = {
            id: nextStudioId('text'),
            x: worldX,
            y: worldY,
            text: val,
            style: studioToolDefaults.textStyle,
            fontSizePt: studioToolDefaults.textSizePt,
            rotationDeg: studioToolDefaults.textRotationDeg,
          };
          selectedIllItem = { kind: 'text', id: item.id };
          commitStudio({ ...currentStudio, texts: [...currentStudio.texts, item] }, true, true);
        };

        okBtn.addEventListener('click', submitText);
        cancelBtn.addEventListener('click', () => closeInlineTextBox());
        inp.addEventListener('keydown', (kev) => {
          if (kev.key === 'Enter') {
            kev.preventDefault();
            submitText();
          } else if (kev.key === 'Escape') {
            kev.preventDefault();
            closeInlineTextBox();
          }
        });

        box.append(inp, okBtn, cancelBtn);
        canvasWrap.appendChild(box);
        inlineTextBoxEl = box;
        queueMicrotask(() => {
          inp.focus();
          inp.select();
        });
      };

      illCanvas.addEventListener(
        'pointerdown',
        (ev) => {
          if (ev.button !== 0) return;
          const { insideMap, worldX, worldY, tolM } = canvasEventToMap(ev);
          if (!insideMap) return;

          if (activeIllTool === 'select') {
            const hit = hitTestStudioItem(currentStudio, worldX, worldY, tolM);
            if (hit) {
              selectedIllItem = { kind: hit.kind, id: hit.id };
              dragState = {
                kind: hit.kind,
                id: hit.id,
                startWorld: [worldX, worldY],
                beforeDoc: cloneStudioDoc(currentStudio),
                moved: false,
              };
              illCanvas.setPointerCapture(ev.pointerId);
              redrawIllustration(true);
            } else {
              selectedIllItem = null;
              redrawIllustration(true);
            }
            return;
          }

          if (activeIllTool === 'delete') {
            const hit = hitTestStudioItem(currentStudio, worldX, worldY, tolM);
            if (hit) {
              const next = removeStudioItem(currentStudio, hit.kind, hit.id);
              if (selectedIllItem?.id === hit.id) selectedIllItem = null;
              hoverIllItem = null;
              commitStudio(next, true, true);
            }
            return;
          }

          if (activeIllTool === 'tree' || activeIllTool === 'shrub') {
            const isShrub = activeIllTool === 'shrub';
            const item: StudioTreeItem = {
              id: nextStudioId(isShrub ? 'shrub' : 'tree'),
              kind: isShrub ? 'buske' : studioToolDefaults.treeKind,
              x: worldX,
              y: worldY,
              radiusM: isShrub ? 1.45 : studioToolDefaults.treeRadiusM,
              seed: nextSeed(),
            };
            selectedIllItem = { kind: 'tree', id: item.id };
            commitStudio({ ...currentStudio, trees: [...currentStudio.trees, item] }, true, true);
            return;
          }

          if (activeIllTool === 'alley') {
            if (draftPoints.length === 0) {
              draftPoints = [[worldX, worldY]];
              hoverWorld = [worldX, worldY];
              redrawIllustration(false);
            } else {
              const a = draftPoints[0];
              const b: Coord2D = [worldX, worldY];
              if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 1.5) {
                const alleyTrees = generateAlleyTrees(
                  a,
                  b,
                  studioToolDefaults.alleySpacingM,
                  studioToolDefaults.treeKind,
                  studioToolDefaults.treeRadiusM,
                  nextSeed(),
                );
                draftPoints = [];
                hoverWorld = null;
                selectedIllItem =
                  alleyTrees.length > 0
                    ? { kind: 'tree', id: alleyTrees[alleyTrees.length - 1].id }
                    : null;
                commitStudio(
                  { ...currentStudio, trees: [...currentStudio.trees, ...alleyTrees] },
                  true,
                  true,
                );
              }
            }
            return;
          }

          if (activeIllTool === 'area' || activeIllTool === 'line' || activeIllTool === 'hedge') {
            const last = draftPoints[draftPoints.length - 1];
            if (!last || Math.hypot(worldX - last[0], worldY - last[1]) >= 0.15) {
              draftPoints = [...draftPoints, [worldX, worldY]];
            }
            hoverWorld = [worldX, worldY];
            redrawIllustration(false);
            return;
          }

          if (activeIllTool === 'text') {
            openInlineTextEditor(ev, worldX, worldY);
            return;
          }

          if (activeIllTool === 'detail') {
            const item: StudioDetailItem = {
              id: nextStudioId('detail'),
              kind: studioToolDefaults.detailKind,
              x: worldX,
              y: worldY,
              rotationDeg: 0,
              scale: 1.0,
            };
            selectedIllItem = { kind: 'detail', id: item.id };
            commitStudio(
              { ...currentStudio, details: [...currentStudio.details, item] },
              true,
              true,
            );
          }
        },
        { signal },
      );

      illCanvas.addEventListener(
        'pointermove',
        (ev) => {
          const { insideMap, worldX, worldY, tolM } = canvasEventToMap(ev);
          if (dragState) {
            const dx = worldX - dragState.startWorld[0];
            const dy = worldY - dragState.startWorld[1];
            if (Math.hypot(dx, dy) > 0.05) dragState.moved = true;
            currentStudio = translateStudioItem(
              dragState.beforeDoc,
              dragState.kind,
              dragState.id,
              dx,
              dy,
            );
            redrawIllustration(false);
            return;
          }
          if (draftPoints.length > 0 && insideMap) {
            hoverWorld = [worldX, worldY];
            redrawIllustration(false);
            return;
          }
          if ((activeIllTool === 'select' || activeIllTool === 'delete') && insideMap) {
            const hit = hitTestStudioItem(currentStudio, worldX, worldY, tolM);
            const nextHover = hit ? { kind: hit.kind, id: hit.id } : null;
            if (nextHover?.id !== hoverIllItem?.id || nextHover?.kind !== hoverIllItem?.kind) {
              hoverIllItem = nextHover;
              redrawIllustration(false);
            }
          }
        },
        { signal },
      );

      const endCanvasDrag = (ev: PointerEvent): void => {
        if (!dragState) return;
        if (illCanvas.hasPointerCapture(ev.pointerId)) {
          illCanvas.releasePointerCapture(ev.pointerId);
        }
        if (dragState.moved) {
          illUndoStack.push(dragState.beforeDoc);
          if (illUndoStack.length > 50) illUndoStack.shift();
          illRedoStack.length = 0;
          callbacks.onIllustrationStudioChanged?.(currentStudio);
        }
        dragState = null;
        redrawIllustration(true);
      };
      illCanvas.addEventListener('pointerup', endCanvasDrag, { signal });
      illCanvas.addEventListener('pointercancel', endCanvasDrag, { signal });
      illCanvas.addEventListener(
        'dblclick',
        (ev) => {
          if (activeIllTool === 'area' || activeIllTool === 'line' || activeIllTool === 'hedge') {
            ev.preventDefault();
            finishPolyTool();
          }
        },
        { signal },
      );

      window.addEventListener(
        'keydown',
        (ev) => {
          if (disposed || activeTab !== 'illustrationsplan') return;
          const target = ev.target;
          if (
            target instanceof HTMLInputElement ||
            target instanceof HTMLTextAreaElement ||
            target instanceof HTMLSelectElement ||
            (target instanceof HTMLElement && target.isContentEditable)
          ) {
            return;
          }
          if (document.querySelector('.pv-modal-backdrop') !== null) return;

          const keyLower = ev.key.toLowerCase();
          if ((ev.metaKey || ev.ctrlKey) && keyLower === 'z') {
            ev.preventDefault();
            if (ev.shiftKey) performRedo();
            else performUndo();
            return;
          }
          if ((ev.metaKey || ev.ctrlKey) && keyLower === 'y') {
            ev.preventDefault();
            performRedo();
            return;
          }
          if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

          const shortcutMap: Record<string, IllStudioTool> = {
            v: 'select',
            t: 'tree',
            a: 'alley',
            b: 'shrub',
            h: 'hedge',
            y: 'area',
            l: 'line',
            x: 'text',
            d: 'detail',
          };
          if (keyLower in shortcutMap) {
            ev.preventDefault();
            setIllTool(shortcutMap[keyLower]);
            return;
          }
          if (ev.key === 'Enter' && draftPoints.length > 0) {
            ev.preventDefault();
            finishPolyTool();
            return;
          }
          if (ev.key === 'Escape') {
            if (inlineTextBoxEl) {
              closeInlineTextBox();
              return;
            }
            if (draftPoints.length > 0) {
              draftPoints = [];
              hoverWorld = null;
              redrawIllustration(false);
              return;
            }
            if (selectedIllItem) {
              selectedIllItem = null;
              redrawIllustration(true);
            }
            return;
          }
          if ((ev.key === 'Backspace' || ev.key === 'Delete') && selectedIllItem) {
            ev.preventDefault();
            deleteSelectedItem();
          }
        },
        { signal },
      );

      styleSel.addEventListener('change', () => {
        commitStudio({ ...currentStudio, studioStyleId: styleSel.value }, true, true);
      });

      layoutFramelessBtn.addEventListener('click', () => {
        if (currentStudio.layoutMode !== 'frameless') {
          commitStudio({ ...currentStudio, layoutMode: 'frameless' }, true, true);
        }
      });
      layoutClassicBtn.addEventListener('click', () => {
        if (currentStudio.layoutMode !== 'classic') {
          commitStudio({ ...currentStudio, layoutMode: 'classic' }, true, true);
        }
      });

      undoBtn.addEventListener('click', () => {
        undoBtn.blur();
        performUndo();
      });
      redoBtn.addEventListener('click', () => {
        redoBtn.blur();
        performRedo();
      });

      const autoPopulateBtn = document.createElement('button');
      autoPopulateBtn.type = 'button';
      autoPopulateBtn.className = 'pv-btn pv-btn-sm';
      autoPopulateBtn.setAttribute('data-testid', 'ill-autopopulate-btn');
      autoPopulateBtn.setAttribute('aria-label', sv.autopopulateBtn);
      setElementTooltip(autoPopulateBtn, { title: sv.autopopulateBtn, side: 'bottom' });
      autoPopulateBtn.append(makeIcon(Sparkles), document.createTextNode('Auto-grönska'));
      autoPopulateBtn.addEventListener('click', () => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const added = autoPopulateStudioGreenery(latest.project.layers, currentStudio.trees);
        if (added.trees.length === 0 && added.lines.length === 0) {
          statusHintText.textContent = 'Inga nya fria ytor att befolka med grönska.';
          return;
        }
        commitStudio(
          {
            ...currentStudio,
            trees: [...currentStudio.trees, ...added.trees],
            lines: [...currentStudio.lines, ...added.lines],
          },
          true,
          true,
        );
        statusHintText.textContent = `Lade till ${added.trees.length} träd och ${added.lines.length} häckar/stråk.`;
      });

      const clearStudioBtn = document.createElement('button');
      clearStudioBtn.type = 'button';
      clearStudioBtn.className = 'pv-btn pv-btn-sm';
      clearStudioBtn.setAttribute('data-testid', 'ill-clear-studio-btn');
      clearStudioBtn.setAttribute('aria-label', sv.clearStudioBtn);
      setElementTooltip(clearStudioBtn, { title: sv.clearStudioBtn, side: 'bottom' });
      clearStudioBtn.append(makeIcon(Eraser), document.createTextNode('Rensa tillägg'));
      clearStudioBtn.addEventListener('click', () => {
        selectedIllItem = null;
        draftPoints = [];
        hoverWorld = null;
        closeInlineTextBox();
        commitStudio(
          { ...currentStudio, trees: [], areas: [], lines: [], texts: [], details: [] },
          true,
          true,
        );
      });

      const exportSvgBtn = document.createElement('button');
      exportSvgBtn.type = 'button';
      exportSvgBtn.className = 'pv-btn pv-btn-sm';
      exportSvgBtn.setAttribute('data-testid', 'export-illustration-svg-btn');
      exportSvgBtn.append(makeIcon(FileCode2), document.createTextNode(I18N_SV.step4.exportSvgBtn));
      exportSvgBtn.addEventListener('click', async () => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const svgStr = exportIllustrationsplanSvgString(
          latest.project,
          gkItems,
          currentConfig,
          currentStudio.studioStyleId,
          currentDisplay,
          currentStudio,
        );
        const fname = `${baseName}_illustrationsplan_${currentStudio.studioStyleId}.svg`;
        await saveBinaryFile(new TextEncoder().encode(svgStr), fname, 'SVG-vektorgrafik', '.svg');
        statusHintText.textContent = `${I18N_SV.step4.illSvgExportedPrefix}${fname}`;
      });

      const exportPngBtn = document.createElement('button');
      exportPngBtn.type = 'button';
      exportPngBtn.className = 'pv-btn pv-btn-sm';
      exportPngBtn.setAttribute('data-testid', 'export-illustration-png-btn');
      exportPngBtn.append(makeIcon(ImageIcon), document.createTextNode(I18N_SV.step4.exportPngBtn));
      exportPngBtn.addEventListener('click', async () => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const png = renderIllustrationsplanPngDataUrl(
          latest.project,
          gkItems,
          currentConfig,
          currentStudio.studioStyleId,
          4.0,
          currentDisplay,
          currentStudio,
        );
        const fname = `${baseName}_illustrationsplan_${currentStudio.studioStyleId}.png`;
        await saveBinaryFile(png.pngBytes, fname, 'PNG-bild', '.png');
        statusHintText.textContent = `${I18N_SV.step4.illPngExportedPrefix}${fname}`;
      });

      const exportPdfBtn = document.createElement('button');
      exportPdfBtn.type = 'button';
      exportPdfBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
      exportPdfBtn.setAttribute('data-testid', 'export-illustration-pdf-btn');
      exportPdfBtn.append(
        makeIcon(FileDown),
        document.createTextNode(I18N_SV.step4.exportIllPdfBtn),
      );
      exportPdfBtn.addEventListener('click', async () => {
        exportPdfBtn.disabled = true;
        try {
          const latest = buildPlanProjectForSheet(state.planDoc);
          const bytes = await exportIllustrationsplanPdfBytes(
            latest.project,
            gkItems,
            currentConfig,
            currentStudio.studioStyleId,
            currentDisplay,
            currentStudio,
          );
          const fname = `${baseName}_illustrationsplan_${currentStudio.studioStyleId}.pdf`;
          await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
          statusHintText.textContent = `${I18N_SV.step4.illPdfExportedPrefix}${fname}`;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          statusHintText.textContent = `${I18N_SV.step4.pdfErrorPrefix}${msg}`;
        } finally {
          exportPdfBtn.disabled = false;
        }
      });
      railPdfBtn.addEventListener('click', () => exportPdfBtn.click());

      const saveJsonBtn = document.createElement('button');
      saveJsonBtn.type = 'button';
      saveJsonBtn.className = 'pv-btn pv-btn-sm';
      saveJsonBtn.setAttribute('data-testid', 'save-illustration-json-btn');
      saveJsonBtn.setAttribute('aria-label', sv.saveJsonBtn);
      setElementTooltip(saveJsonBtn, { title: sv.saveJsonBtn, side: 'bottom' });
      saveJsonBtn.append(makeIcon(Save), document.createTextNode('Spara .json'));
      saveJsonBtn.addEventListener('click', async () => {
        const json = serializeStudioDocument(currentStudio);
        const fname = `${baseName}_illustration.json`;
        await saveBinaryFile(new TextEncoder().encode(json), fname, 'Illustrationsplan (.json)', '.json');
        statusHintText.textContent = `${I18N_SV.step4.illJsonSavedPrefix}${fname}`;
      });

      const loadJsonBtn = document.createElement('button');
      loadJsonBtn.type = 'button';
      loadJsonBtn.className = 'pv-btn pv-btn-sm';
      loadJsonBtn.setAttribute('data-testid', 'load-illustration-json-btn');
      loadJsonBtn.setAttribute('aria-label', sv.loadJsonBtn);
      setElementTooltip(loadJsonBtn, { title: sv.loadJsonBtn, side: 'bottom' });
      loadJsonBtn.append(makeIcon(FolderOpen), document.createTextNode('Öppna .json'));
      loadJsonBtn.addEventListener('click', async () => {
        const opened = await openBinaryFile(['.json'], 'Illustrationsplan (.json)');
        if (!opened) return;
        try {
          const raw = new TextDecoder().decode(opened.bytes);
          const parsed = parseStudioDocument(raw);
          selectedIllItem = null;
          draftPoints = [];
          hoverWorld = null;
          commitStudio(parsed, true, true);
          statusHintText.textContent = `${I18N_SV.step4.illJsonLoadedPrefix}${opened.name}`;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          statusHintText.textContent = `${I18N_SV.step4.illJsonErrorPrefix}${msg}`;
        }
      });

      const layoutGroup = document.createElement('div');
      layoutGroup.className = 'pv-ill-layout-group';
      layoutGroup.append(layoutFramelessBtn, layoutClassicBtn);

      const card = document.createElement('section');
      card.className = 'pv-card pv-map-card';
      const toolbar = document.createElement('div');
      toolbar.className = 'pv-map-toolbar pv-ill-toolbar';

      const leftGrp = document.createElement('div');
      leftGrp.className = 'pv-map-toolbar-group';
      const styleLbl = document.createElement('label');
      styleLbl.className = 'pv-toolbar-field';
      styleLbl.textContent = `${I18N_SV.step4.illustrationStyleLabel}: `;
      styleLbl.appendChild(styleSel);
      leftGrp.append(styleLbl, layoutGroup, undoBtn, redoBtn, autoPopulateBtn, clearStudioBtn);

      const rightGrp = document.createElement('div');
      rightGrp.className = 'pv-map-toolbar-group';
      rightGrp.append(saveJsonBtn, loadJsonBtn, exportSvgBtn, exportPngBtn, exportPdfBtn);

      toolbar.append(leftGrp, rightGrp);
      const attrib = document.createElement('p');
      attrib.className = 'pv-attrib';
      attrib.textContent = `${NON_BINDING_BANNER} · ${I18N_SV.step4.catalogAttribution}`;

      if (guidanceBanner) {
        card.append(toolbar, guidanceBanner, viewport, statusHintEl, attrib);
      } else {
        card.append(toolbar, viewport, statusHintEl, attrib);
      }
      stageNodes.push(card);
      stageEl.replaceChildren(...stageNodes);
      syncPanel();
      const refitIllustration = (): void => {
        if (disposed || activeTab !== 'illustrationsplan' || lastIllPageW <= 0 || lastIllPageH <= 0) {
          return;
        }
        const fit = fitSheetCanvasToViewport(illCanvas, viewport, lastIllPageW, lastIllPageH);
        illZoomCtl.setBaseSize(fit.cssW, fit.cssH);
        if (Math.min(2.4, fit.cssPxPerMm) > lastIllRenderPxPerMm * 1.15) {
          redrawIllustration(false);
        }
      };

      bindCardClearance(card, refitIllustration);
      observeViewportResize(viewport, signal, refitIllustration);

      resizeHandler = () => {
        refitIllustration();
      };
      window.addEventListener('resize', resizeHandler);

      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || activeTab !== 'illustrationsplan') return;
        redrawIllustration(true);
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 3: Volymstudie (Interactive 3D WebGL + PNG + 3-vy PDF + OBJ/MTL)
    // -----------------------------------------------------------------
    if (activeTab === 'volymstudie') {
      subViewAbort = new AbortController();
      const { signal } = subViewAbort;
      const styleSel = document.createElement('select');
      styleSel.className = 'pv-select';
      styleSel.setAttribute('data-testid', 'volume-style-select');
      for (const sid of listVolumeStyles()) {
        const st = getVolumeStyle(sid);
        const opt = document.createElement('option');
        opt.value = sid;
        opt.textContent = st.label;
        opt.selected = sid === currentVolStyle;
        styleSel.appendChild(opt);
      }

      const camGroup = document.createElement('div');
      camGroup.className = 'pv-btn-group';
      const camButtons = new Map<CameraPresetId, HTMLButtonElement>();
      for (const [preset, lbl] of [
        ['sw', I18N_SV.step4.cameraSw],
        ['ne', I18N_SV.step4.cameraNe],
        ['top', I18N_SV.step4.cameraTop],
      ] as const) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = preset === currentCamPreset ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
        btn.setAttribute('data-testid', `volume-camera-${preset}`);
        btn.textContent = lbl;
        btn.addEventListener('click', () => {
          currentCamPreset = preset;
          callbacks.onVolumeCameraChanged?.(preset);
          for (const [pId, b] of camButtons) {
            b.className = pId === preset ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
          }
          volController?.setCameraPreset(preset);
        });
        camButtons.set(preset, btn);
        camGroup.appendChild(btn);
      }

      const viewport3d = document.createElement('div');
      viewport3d.className = 'pv-3d-viewport';
      viewport3d.setAttribute('data-testid', 'volume-3d-viewport');

      const exportPngBtn = document.createElement('button');
      exportPngBtn.type = 'button';
      exportPngBtn.className = 'pv-btn';
      exportPngBtn.setAttribute('data-testid', 'export-volume-png-btn');
      exportPngBtn.append(makeIcon(Camera), document.createTextNode(I18N_SV.step4.exportVolPngBtn));
      exportPngBtn.addEventListener('click', async () => {
        if (!volController) return;
        const snap = volController.renderSnapshot({
          styleId: currentVolStyle,
          preset: currentCamPreset,
          widthPx: 1440,
          heightPx: 960,
        });
        const fname = `${baseName}_volym_${currentVolStyle}_${currentCamPreset}.png`;
        await saveBinaryFile(snap.pngBytes, fname, 'PNG-bild', '.png');
        callbacks.onFeedback({
          kind: 'ok',
          message: `${I18N_SV.step4.volPngExportedPrefix}${fname}`,
        });
      });

      const exportPdfBtn = document.createElement('button');
      exportPdfBtn.type = 'button';
      exportPdfBtn.className = 'pv-btn pv-btn-primary';
      exportPdfBtn.setAttribute('data-testid', 'export-volume-pdf-btn');
      exportPdfBtn.append(makeIcon(FileDown), document.createTextNode(I18N_SV.step4.exportVolPdfBtn));
      exportPdfBtn.addEventListener('click', async () => {
        exportPdfBtn.disabled = true;
        try {
          const latest = buildPlanProjectForSheet(state.planDoc);
          const bytes = await exportVolymstudiePdfBytes(
            latest.project,
            gkItems,
            currentConfig,
            currentVolStyle,
            volController,
          );
          const fname = `${baseName}_volymstudie_${currentVolStyle}.pdf`;
          await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
          callbacks.onFeedback({
            kind: 'ok',
            message: `${I18N_SV.step4.volPdfExportedPrefix}${fname}`,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          callbacks.onFeedback({ kind: 'err', message: `${I18N_SV.step4.pdfErrorPrefix}${msg}` });
        } finally {
          exportPdfBtn.disabled = false;
        }
      });

      const exportObjBtn = document.createElement('button');
      exportObjBtn.type = 'button';
      exportObjBtn.className = 'pv-btn';
      exportObjBtn.setAttribute('data-testid', 'export-volume-obj-btn');
      exportObjBtn.append(makeIcon(Box), document.createTextNode(I18N_SV.step4.exportVolObjBtn));
      exportObjBtn.addEventListener('click', async () => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const feats =
          latest.project.layers.byggratt_3d.length > 0
            ? latest.project.layers.byggratt_3d
            : build3dEnvelope(latest.project.layers).features;
        const { obj, mtl, objFilename, mtlFilename } = buildVolumeObjMtl(feats, {
          styleId: currentVolStyle,
          profileId: currentConfig.profileId,
        });
        const enc = new TextEncoder();
        await saveBinaryFile(enc.encode(obj), objFilename, 'Wavefront OBJ', '.obj');
        await saveBinaryFile(enc.encode(mtl), mtlFilename, 'Wavefront MTL', '.mtl');
        callbacks.onFeedback({
          kind: 'ok',
          message: `${I18N_SV.step4.volObjExportedPrefix}${objFilename} + ${mtlFilename}`,
        });
      });

      railEl.replaceChildren();

      const card = document.createElement('section');
      card.className = 'pv-card pv-map-card';

      const toolbar = document.createElement('div');
      toolbar.className = 'pv-map-toolbar pv-ill-toolbar';

      const leftGrp = document.createElement('div');
      leftGrp.className = 'pv-map-toolbar-group';
      const heading = document.createElement('strong');
      heading.textContent = I18N_SV.step4.volumeTitle;
      const styleLbl = document.createElement('label');
      styleLbl.className = 'pv-toolbar-field';
      styleLbl.textContent = `${I18N_SV.step4.volumeStyleLabel}: `;
      styleLbl.appendChild(styleSel);
      leftGrp.append(heading, styleLbl, camGroup);

      const rightGrp = document.createElement('div');
      rightGrp.className = 'pv-map-toolbar-group';
      rightGrp.append(exportPngBtn, exportPdfBtn, exportObjBtn);
      toolbar.append(leftGrp, rightGrp);

      const attrib = document.createElement('p');
      attrib.className = 'pv-attrib';
      attrib.textContent = `VOLYMSTUDIE \u2014 EJ JURIDISKT BINDANDE \u00b7 ${I18N_SV.step4.catalogAttribution}`;

      const viewport3dWrap = document.createElement('div');
      viewport3dWrap.style.flex = '1 1 auto';
      viewport3dWrap.style.minHeight = '0';
      viewport3dWrap.style.display = 'flex';
      viewport3dWrap.style.padding = '12px 16px 4px';
      viewport3dWrap.appendChild(viewport3d);

      if (guidanceBanner) {
        card.append(toolbar, guidanceBanner, viewport3dWrap, attrib);
      } else {
        card.append(toolbar, viewport3dWrap, attrib);
      }
      stageNodes.push(card);
      stageEl.replaceChildren(...stageNodes);

      renderVolumeInfoPanel(panelEl, project, currentVolStyle, currentConfig.profileId);
      bindCardClearance(card, () => volController?.resize());
      observeViewportResize(viewport3d, signal, () => {
        if (!disposed && activeTab === 'volymstudie') volController?.resize();
      });

      styleSel.addEventListener('change', () => {
        currentVolStyle = styleSel.value;
        callbacks.onVolumeStyleChanged?.(currentVolStyle);
        volController?.setStyle(currentVolStyle);
        const latestProj = buildPlanProjectForSheet(state.planDoc).project;
        renderVolumeInfoPanel(panelEl, latestProj, currentVolStyle, currentConfig.profileId);
      });

      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || activeTab !== 'volymstudie') return;
        const latestProj = buildPlanProjectForSheet(state.planDoc).project;
        volController = mountVolumeScene(viewport3d, {
          planLayers: latestProj.layers,
          grundkartaLayers: gkItems,
          profileId: currentConfig.profileId,
          styleId: currentVolStyle,
        });
        volController.setCameraPreset(currentCamPreset);
        resizeHandler = () => {
          if (!disposed && activeTab === 'volymstudie') volController?.resize();
        };
        window.addEventListener('resize', resizeHandler);
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 4: Solstudie (F6S: Skuggmatris + Soltimmeskarta >= 5 h)
    // -----------------------------------------------------------------
    if (activeTab === 'solstudie') {
      subViewAbort = new AbortController();
      const { signal } = subViewAbort;
      const solCanvas = document.createElement('canvas');
      solCanvas.className = 'pv-sheet-canvas';
      solCanvas.setAttribute('data-testid', 'solstudie-preview-canvas');

      const toShadowOverrides = (): ShadowOverrides => ({
        defaultExistingHeightM: currentSolOverrides.defaultExistingHeightM,
        buildingHeightById: currentSolOverrides.buildingHeightById,
        demolishedBuildingIds: currentSolOverrides.demolishedBuildingIds,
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
            dateIso: currentSunHoursDate,
            startHour: 7,
            endHour: 19,
            stepMinutes: 30,
            thresholdHours: 5.0,
            existingBuildingFeatures: gkBuildFeats,
            overrides,
          },
        );
        const options: SunHoursSheetOptions = {
          dateIso: currentSunHoursDate,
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
            currentConfig,
            {
              dates: currentSolDates,
              hours: currentSolHours,
              overrides: toShadowOverrides(),
            },
          );
          const fname = `${baseName}_solstudie_${currentConfig.pageFormat}.pdf`;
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
            currentConfig,
            options,
          );
          const fname = `${baseName}_soltimmeskarta_${currentSunHoursDate}_${currentConfig.pageFormat}.pdf`;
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
        const isSunHours = currentSolMode === 'sunhours';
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
          const [pageW, pageH] = pageDimensionsMm(currentConfig);
          lastSolPageW = pageW;
          lastSolPageH = pageH;
          const fit = fitSheetCanvasToViewport(solCanvas, viewport, pageW, pageH);
          const renderPxPerMm =
            currentConfig.pageFormat === 'A0' || currentConfig.pageFormat === 'A1'
              ? Math.min(2.0, Math.max(1.0, fit.cssPxPerMm))
              : Math.min(2.4, Math.max(2.0, fit.cssPxPerMm));
          const dpr = Math.min(2, window.devicePixelRatio || 1);

          if (currentSolMode === 'sunhours') {
            const { project: latestProject, grid, options } = computeSunHoursBundle();
            updateSunHoursKpis(grid);
            renderSunHoursSheetToCanvas(
              solCanvas,
              latestProject,
              gkItems,
              currentConfig,
              renderPxPerMm * dpr,
              options,
            );
          } else {
            const latest = buildPlanProjectForSheet(state.planDoc);
            renderSolstudieSheetToCanvas(
              solCanvas,
              latest.project,
              gkItems,
              currentConfig,
              renderPxPerMm * dpr,
              {
                dates: currentSolDates,
                hours: currentSolHours,
                overrides: toShadowOverrides(),
              },
            );
          }

          solCanvas.dataset.solMode = currentSolMode;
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
        if (currentSolMode === nextMode) return;
        currentSolMode = nextMode;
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
        cb.checked = currentSolDates.includes(preset.dateIso);
        cb.setAttribute('data-testid', `sol-date-${preset.id}`);
        cb.addEventListener('change', () => {
          if (cb.checked) {
            if (!currentSolDates.includes(preset.dateIso)) {
              currentSolDates = [...currentSolDates, preset.dateIso];
            }
          } else if (currentSolDates.length > 1) {
            currentSolDates = currentSolDates.filter((d) => d !== preset.dateIso);
          } else {
            cb.checked = true;
            return;
          }
          callbacks.onSolstudieDatesChanged?.(currentSolDates);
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
        if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !currentSolDates.includes(v)) {
          currentSolDates = [...currentSolDates, v];
          callbacks.onSolstudieDatesChanged?.(currentSolDates);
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
        cb.checked = currentSolHours.some((x) => Number(x) === hVal);
        cb.setAttribute('data-testid', `sol-hour-${String(hVal).padStart(2, '0')}`);
        cb.addEventListener('change', () => {
          if (cb.checked) {
            if (!currentSolHours.some((x) => Number(x) === hVal)) {
              currentSolHours = [...currentSolHours, hVal].sort((a, b) => Number(a) - Number(b));
            }
          } else if (currentSolHours.length > 1) {
            currentSolHours = currentSolHours.filter((x) => Number(x) !== hVal);
          } else {
            cb.checked = true;
            return;
          }
          callbacks.onSolstudieHoursChanged?.(currentSolHours);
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
        if (/^\d{2}:\d{2}$/.test(v) && !currentSolHours.includes(v)) {
          currentSolHours = [...currentSolHours, v];
          callbacks.onSolstudieHoursChanged?.(currentSolHours);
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
        opt.selected = preset.dateIso === currentSunHoursDate;
        sunDateSel.appendChild(opt);
      }
      if (!SOL_DATE_PRESETS.some((p) => p.dateIso === currentSunHoursDate)) {
        const opt = document.createElement('option');
        opt.value = currentSunHoursDate;
        opt.textContent = currentSunHoursDate;
        opt.selected = true;
        sunDateSel.appendChild(opt);
      }
      sunDateSel.addEventListener('change', () => {
        currentSunHoursDate = sunDateSel.value;
        callbacks.onSolstudieSunHoursDateChanged?.(currentSunHoursDate);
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
      defHeightInp.value = String(currentSolOverrides.defaultExistingHeightM);
      defHeightInp.setAttribute('data-testid', 'sol-existing-height-input');
      defHeightInp.addEventListener('change', () => {
        const n = Number(defHeightInp.value);
        if (Number.isFinite(n) && n > 0) {
          currentSolOverrides = { ...currentSolOverrides, defaultExistingHeightM: n };
          callbacks.onSolstudieOverridesChanged?.(currentSolOverrides);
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
              ? Array.from(new Set([...currentSolOverrides.demolishedBuildingIds, spec.id]))
              : currentSolOverrides.demolishedBuildingIds.filter((id) => id !== spec.id);
            currentSolOverrides = { ...currentSolOverrides, demolishedBuildingIds: nextDem };
            callbacks.onSolstudieOverridesChanged?.(currentSolOverrides);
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
        if (disposed || activeTab !== 'solstudie' || lastSolPageW <= 0 || lastSolPageH <= 0) return;
        const fit = fitSheetCanvasToViewport(solCanvas, viewport, lastSolPageW, lastSolPageH);
        solZoomCtl.setBaseSize(fit.cssW, fit.cssH);
      });

      syncModeUi();

      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (disposed || activeTab !== 'solstudie') return;
        redrawSolstudie();
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 6: Fysisk modell (3D Hus & Mark, Frigolitskivor 1 m, Papp & Fräs)
    // -----------------------------------------------------------------
    if (activeTab === 'fysisk_modell') {
      physicalModelHandle = renderPhysicalModelView({
        stageEl,
        railEl,
        panelEl,
        stageNodesPrefix: stageNodes,
        emptyGuidanceBanner: guidanceBanner,
        project,
        metadata,
        gkItems,
        baseName,
        config: currentPhysicalModelConfig,
        solOverrides: currentSolOverrides,
        bindCardClearance,
        onConfigChanged: (nextCfg) => {
          currentPhysicalModelConfig = nextCfg;
          callbacks.onPhysicalModelConfigChanged?.(nextCfg);
        },
        onSolOverridesChanged: (nextSol) => {
          currentSolOverrides = {
            defaultExistingHeightM: nextSol.defaultExistingHeightM,
            buildingHeightById: { ...nextSol.buildingHeightById },
            demolishedBuildingIds: [...nextSol.demolishedBuildingIds],
          };
          callbacks.onSolstudieOverridesChanged?.(currentSolOverrides);
        },
        onFeedback: (fb) => callbacks.onFeedback(fb),
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 5: Sektioner (Interaktiv nyckelkarta + live sektion + PDF/PNG/SVG)
    // -----------------------------------------------------------------
    subViewAbort = new AbortController();
    const signal = subViewAbort.signal;

    const latestForInit = buildPlanProjectForSheet(state.planDoc);
    resolveSectionLinesForProject(latestForInit.project);

    const getActiveLine = (): SectionLineDef => {
      const found = currentSectionLines.find((l) => l.id === currentActiveSectionId);
      if (found) return found;
      return currentSectionLines[0];
    };

    const commitLines = (): void => {
      callbacks.onSectionLinesChanged?.(
        currentSectionLines.map((l) => ({
          ...l,
          a: [l.a[0], l.a[1]],
          b: [l.b[0], l.b[1]],
        })),
        currentActiveSectionId,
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

    const metaEl = document.createElement('span');
    metaEl.className = 'pv-sheet-meta';
    metaEl.setAttribute('data-testid', 'sektion-summary-meta');

    let lastProfile: SectionProfile | null = null;

    const computeActiveProfile = (): {
      project: PlanProject;
      line: SectionLineDef;
      profile: SectionProfile;
    } => {
      const latest = buildPlanProjectForSheet(state.planDoc);
      const line = getActiveLine();
      const gkInput = buildSectionGrundkartaInput(gkItems, latest.project);
      const profile = computeSectionProfile(latest.project, line, gkInput, {
        profileId: currentConfig.profileId,
        shadowOverrides: {
          defaultExistingHeightM: currentSolOverrides.defaultExistingHeightM,
          buildingHeightById: currentSolOverrides.buildingHeightById,
          demolishedBuildingIds: currentSolOverrides.demolishedBuildingIds,
        },
      });
      lastProfile = profile;
      return { project: latest.project, line, profile };
    };

    const redrawSection = (): void => {
      try {
        const { project: proj, line, profile } = computeActiveProfile();
        const mode: SectionMode = line.mode ?? 'combined';
        const vScale = line.verticalScale ?? 1;
        const pageFmt = currentConfig.pageFormat === 'A4' ? 'A4' : 'A3';
        const orient = 'landscape' as const;
        const [pageW, pageH] = pageDimensionsMm({ pageFormat: pageFmt, orientation: orient });
        lastSecPageW = pageW;
        lastSecPageH = pageH;
        const fit = fitSheetCanvasToViewport(secCanvas, viewport, pageW, pageH);
        const renderPxPerMm = Math.min(2.4, Math.max(2.0, fit.cssPxPerMm));
        const dpr = Math.min(2, window.devicePixelRatio || 1);

        renderSectionCanvas(secCanvas, profile, {
          mode,
          verticalScale: vScale,
          project: proj,
          pageFormat: pageFmt,
          orientation: orient,
          profileId: currentConfig.profileId,
          pxPerMm: renderPxPerMm * dpr,
          showGrid: true,
          showDimensions: true,
          showLegend: true,
          showKeymap: true,
        });
        secZoomCtl.setBaseSize(fit.cssW, fit.cssH);
        secCanvas.dataset.sectionLabel = line.label;
        secCanvas.dataset.sectionMode = mode;
        secCanvas.dataset.sectionVscale = String(vScale);
        secCanvas.dataset.sectionFlip = String(Boolean(line.flip));
        metaEl.textContent = `${line.label} · ${formatera(profile.lengthM, 1)} m · V-skala ${formatera(vScale, 1)}×`;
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
      for (const l of currentSectionLines) {
        const opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = l.label;
        if (l.id === currentActiveSectionId) opt.selected = true;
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
      syncSectionSelect();
      for (const [mId, btn] of modeButtons) {
        btn.className = mId === mode ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
      }
      vScaleSel.value = String(vScale);
      flipBtn.setAttribute('aria-pressed', String(Boolean(line.flip)));
    };

    const updateActiveLine = (patch: Partial<SectionLineDef>, commit = true): void => {
      const activeId = getActiveLine().id;
      currentSectionLines = currentSectionLines.map((l) =>
        l.id === activeId ? { ...l, ...patch } : l,
      );
      if (commit) commitLines();
      syncControlsFromActiveLine();
      redrawSection();
      redrawKeymap();
      renderPanelSectionList();
    };

    secSelect.addEventListener('change', () => {
      currentActiveSectionId = secSelect.value;
      commitLines();
      syncControlsFromActiveLine();
      redrawSection();
      redrawKeymap();
      renderPanelSectionList();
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

    vScaleSel.addEventListener('change', () => {
      const v = Number(vScaleSel.value);
      updateActiveLine({ verticalScale: Number.isFinite(v) && v > 0 ? v : 1 });
    });

    const exportSvgBtn = document.createElement('button');
    exportSvgBtn.type = 'button';
    exportSvgBtn.className = 'pv-btn';
    exportSvgBtn.setAttribute('data-testid', 'export-sektion-svg-btn');
    exportSvgBtn.append(makeIcon(FileCode2), document.createTextNode(I18N_SV.step4.sektionExportSvgBtn));
    exportSvgBtn.addEventListener('click', async () => {
      const { project: proj, line, profile } = computeActiveProfile();
      const mode = line.mode ?? 'combined';
      const svg = exportSectionSvg(profile, {
        mode,
        verticalScale: line.verticalScale ?? 1,
        project: proj,
        pageFormat: currentConfig.pageFormat === 'A4' ? 'A4' : 'A3',
        orientation: 'landscape',
        profileId: currentConfig.profileId,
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
    exportPngBtn.append(makeIcon(ImageIcon), document.createTextNode(I18N_SV.step4.sektionExportPngBtn));
    exportPngBtn.addEventListener('click', async () => {
      const { project: proj, line, profile } = computeActiveProfile();
      const mode = line.mode ?? 'combined';
      const pngBytes = exportSectionPngBytes(profile, {
        mode,
        verticalScale: line.verticalScale ?? 1,
        project: proj,
        pageFormat: currentConfig.pageFormat === 'A4' ? 'A4' : 'A3',
        orientation: 'landscape',
        profileId: currentConfig.profileId,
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
          verticalScale: line.verticalScale ?? 1,
          pageFormat: currentConfig.pageFormat === 'A4' ? 'A4' : 'A3',
          orientation: 'landscape',
          profileId: currentConfig.profileId,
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
    const vScaleLbl = document.createElement('label');
    vScaleLbl.className = 'pv-toolbar-field';
    vScaleLbl.textContent = `${I18N_SV.step4.sektionVerticalScaleLabel}: `;
    vScaleLbl.appendChild(vScaleSel);
    leftGrp.append(heading, secSelect, flipBtn, modeGroup, vScaleLbl, metaEl);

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

    // Right panel: Interactive Nyckelkarta + Section List
    const panelSec = document.createElement('section');
    panelSec.className = 'pv-card pv-panel-section';

    const kmHeading = document.createElement('h3');
    kmHeading.className = 'pv-card-title';
    kmHeading.textContent = I18N_SV.step4.sektionKeyMapHeading;

    const actionRow = document.createElement('div');
    actionRow.className = 'pv-sektion-actions-row';

    const drawNewBtn = document.createElement('button');
    drawNewBtn.type = 'button';
    drawNewBtn.className = 'pv-btn pv-btn-sm';
    drawNewBtn.setAttribute('data-testid', 'sektion-draw-new-btn');

    const panelFlipBtn = document.createElement('button');
    panelFlipBtn.type = 'button';
    panelFlipBtn.className = 'pv-btn pv-btn-sm';
    panelFlipBtn.setAttribute('data-testid', 'sektion-panel-flip-btn');
    panelFlipBtn.append(makeIcon(ArrowLeftRight), document.createTextNode(I18N_SV.step4.sektionFlipBtn));
    panelFlipBtn.addEventListener('click', () => {
      const cur = getActiveLine();
      updateActiveLine({ flip: !cur.flip });
    });

    actionRow.append(drawNewBtn, panelFlipBtn);

    const kmWrap = document.createElement('div');
    kmWrap.className = 'pv-sektion-keymap-wrap';
    const kmCanvas = document.createElement('canvas');
    kmCanvas.className = 'pv-sektion-keymap-canvas';
    kmCanvas.setAttribute('data-testid', 'sektion-keymap-canvas');
    kmWrap.appendChild(kmCanvas);

    const kmHint = document.createElement('p');
    kmHint.className = 'pv-sektion-keymap-hint';

    const listTitle = document.createElement('h4');
    listTitle.className = 'pv-panel-subheading';
    listTitle.textContent = 'Snittlinjer i planen';

    const secListEl = document.createElement('div');
    secListEl.className = 'pv-sektion-list';
    secListEl.setAttribute('data-testid', 'sektion-list');

    panelSec.append(kmHeading, actionRow, kmWrap, kmHint, listTitle, secListEl);
    panelEl.replaceChildren(panelSec);
    bindCardClearance(card);
    observeViewportResize(viewport, signal, () => {
      if (disposed || activeTab !== 'sektioner' || lastSecPageW <= 0 || lastSecPageH <= 0) return;
      const fit = fitSheetCanvasToViewport(secCanvas, viewport, lastSecPageW, lastSecPageH);
      secZoomCtl.setBaseSize(fit.cssW, fit.cssH);
    });

    let isDrawingNew = false;
    let drawStartWorld: [number, number] | null = null;
    let hoverWorld: [number, number] | null = null;
    let draggingEndpoint: 'a' | 'b' | null = null;

    const syncDrawModeUi = (): void => {
      drawNewBtn.className = isDrawingNew ? 'pv-btn pv-btn-sm is-active' : 'pv-btn pv-btn-sm';
      drawNewBtn.replaceChildren(
        makeIcon(PenTool),
        document.createTextNode(
          isDrawingNew ? I18N_SV.step4.sektionCancelDrawBtn : I18N_SV.step4.sektionDrawNewBtn,
        ),
      );
      kmCanvas.classList.toggle('is-drawing', isDrawingNew);
      kmCanvas.classList.toggle('is-dragging', draggingEndpoint !== null);
      kmHint.textContent = isDrawingNew
        ? I18N_SV.step4.sektionDrawingHint
        : 'Dra ändpunkterna A och A\u2032 direkt i kartan, eller klicka «Rita ny snittlinje».';
    };

    drawNewBtn.addEventListener('click', () => {
      isDrawingNew = !isDrawingNew;
      drawStartWorld = null;
      hoverWorld = null;
      draggingEndpoint = null;
      syncDrawModeUi();
      redrawKeymap();
    });

    const getKeymapTransform = (cssW: number, cssH: number) => {
      const latest = buildPlanProjectForSheet(state.planDoc);
      let raw = computePlanRawBounds(latest.project.layers);
      if (!raw) {
        const activeLine = getActiveLine();
        const minE = Math.min(activeLine.a[0], activeLine.b[0]) - 20;
        const maxE = Math.max(activeLine.a[0], activeLine.b[0]) + 20;
        const minN = Math.min(activeLine.a[1], activeLine.b[1]) - 20;
        const maxN = Math.max(activeLine.a[1], activeLine.b[1]) + 20;
        raw = [minE, minN, maxE, maxN];
      }
      let [minE, minN, maxE, maxN] = raw;
      for (const l of currentSectionLines) {
        minE = Math.min(minE, l.a[0], l.b[0]);
        maxE = Math.max(maxE, l.a[0], l.b[0]);
        minN = Math.min(minN, l.a[1], l.b[1]);
        maxN = Math.max(maxN, l.a[1], l.b[1]);
      }
      const spanE = Math.max(20, maxE - minE);
      const spanN = Math.max(20, maxN - minN);
      const pad = 0.16;
      const wE = spanE * (1 + 2 * pad);
      const wN = spanN * (1 + 2 * pad);
      const pxPerM = Math.min(cssW / wE, cssH / wN);
      const cxE = 0.5 * (minE + maxE);
      const cyN = 0.5 * (minN + maxN);

      const toPx = (e: number, n: number): [number, number] => [
        cssW * 0.5 + (e - cxE) * pxPerM,
        cssH * 0.5 - (n - cyN) * pxPerM,
      ];
      const toWorld = (px: number, py: number): [number, number] => [
        cxE + (px - cssW * 0.5) / pxPerM,
        cyN - (py - cssH * 0.5) / pxPerM,
      ];
      return { project: latest.project, pxPerM, toPx, toWorld };
    };

    function redrawKeymap(): void {
      const cssW = Math.max(240, kmCanvas.clientWidth || 300);
      const cssH = Math.max(180, kmCanvas.clientHeight || 240);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      kmCanvas.width = Math.round(cssW * dpr);
      kmCanvas.height = Math.round(cssH * dpr);
      const ctx = kmCanvas.getContext('2d');
      if (!ctx) return;

      const { project: proj, toPx } = getKeymapTransform(cssW, cssH);
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cssW, cssH);

      const traceRings = (polys: ReturnType<typeof extractPolygons2D>): void => {
        ctx.beginPath();
        for (const poly of polys) {
          for (const ring of poly) {
            if (ring.length < 2) continue;
            const [x0, y0] = toPx(ring[0][0], ring[0][1]);
            ctx.moveTo(x0, y0);
            for (let i = 1; i < ring.length; i++) {
              const [xi, yi] = toPx(ring[i][0], ring[i][1]);
              ctx.lineTo(xi, yi);
            }
            ctx.closePath();
          }
        }
      };

      const gkBldgs = extractGkBuildingFeatures(gkItems, proj.layers);
      ctx.fillStyle = '#EAECEF';
      ctx.strokeStyle = '#B8C0C8';
      ctx.lineWidth = 0.75;
      for (const bf of gkBldgs) {
        const polys = extractPolygons2D(bf.geometry);
        if (polys.length === 0) continue;
        traceRings(polys);
        ctx.fill('evenodd');
        ctx.stroke();
      }

      for (const af of proj.layers.anvandningsomrade) {
        const polys = extractPolygons2D(af.geometry);
        if (polys.length === 0) continue;
        const bet = String(af.properties.primar_beteckning ?? af.properties.beteckning ?? '').trim();
        const farg = af.properties.farg_namn ? String(af.properties.farg_namn) : null;
        const spec = resolveFillColor(farg, bet, currentConfig.profileId);
        traceRings(polys);
        ctx.fillStyle = spec.hexFill;
        ctx.globalAlpha = 0.58;
        ctx.fill('evenodd');
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#525C65';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#525C65';
      ctx.lineWidth = 0.8;
      for (const ef of proj.layers.egenskapsomrade) {
        const polys = extractPolygons2D(ef.geometry);
        if (polys.length === 0) continue;
        traceRings(polys);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = '#181A1C';
      ctx.lineWidth = 1.6;
      for (const pf of proj.layers.planomrade) {
        const polys = extractPolygons2D(pf.geometry);
        if (polys.length === 0) continue;
        traceRings(polys);
        ctx.stroke();
      }

      const activeId = getActiveLine().id;
      for (const line of currentSectionLines) {
        if (line.id === activeId) continue;
        const [ax, ay] = toPx(line.a[0], line.a[1]);
        const [bx, by] = toPx(line.b[0], line.b[1]);
        ctx.save();
        ctx.strokeStyle = '#78716C';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([6, 3, 2, 3]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.restore();
      }

      const activeLine = getActiveLine();
      const [ax, ay] = toPx(activeLine.a[0], activeLine.a[1]);
      const [bx, by] = toPx(activeLine.b[0], activeLine.b[1]);
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);

      ctx.save();
      ctx.strokeStyle = '#B91C1C';
      ctx.lineWidth = 2.0;
      ctx.setLineDash([8, 3, 2, 3]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.restore();

      if (len >= 2) {
        const ux = dx / len;
        const uy = dy / len;
        const dirSign = activeLine.flip ? 1 : -1;
        const vx = -uy * dirSign;
        const vy = ux * dirSign;
        ctx.strokeStyle = '#B91C1C';
        ctx.fillStyle = '#B91C1C';
        ctx.lineWidth = 1.5;
        for (const [px, py] of [
          [ax, ay],
          [bx, by],
        ] as const) {
          const tipX = px + vx * 12;
          const tipY = py + vy * 12;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(tipX, tipY);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(tipX - vx * 5 + ux * 3, tipY - vy * 5 + uy * 3);
          ctx.lineTo(tipX - vx * 5 - ux * 3, tipY - vy * 5 - uy * 3);
          ctx.closePath();
          ctx.fill();
        }
      }

      const parts = activeLine.label.split(/[–—-]/).map((s) => s.trim()).filter(Boolean);
      const lblA = activeLine.flip ? (parts[1] ?? "A'") : (parts[0] ?? 'A');
      const lblB = activeLine.flip ? (parts[0] ?? 'A') : (parts[1] ?? "A'");

      for (const [px, py, lbl, isDrag] of [
        [ax, ay, lblA, draggingEndpoint === 'a'],
        [bx, by, lblB, draggingEndpoint === 'b'],
      ] as const) {
        ctx.fillStyle = isDrag ? '#B91C1C' : '#FFFFFF';
        ctx.strokeStyle = '#B91C1C';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(px, py, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.font = 'bold 11px Arimo, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(px - 9, py - 21, 18, 13);
        ctx.fillStyle = '#B91C1C';
        ctx.fillText(lbl, px, py - 14.5);
      }

      if (isDrawingNew && drawStartWorld) {
        const [sx, sy] = toPx(drawStartWorld[0], drawStartWorld[1]);
        ctx.fillStyle = '#2E6B55';
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fill();
        if (hoverWorld) {
          const [hx, hy] = toPx(hoverWorld[0], hoverWorld[1]);
          ctx.save();
          ctx.strokeStyle = '#2E6B55';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([5, 3]);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.restore();
        }
      }

      ctx.restore();
    }

    function renderPanelSectionList(): void {
      secListEl.replaceChildren();
      const activeId = getActiveLine().id;
      for (const line of currentSectionLines) {
        const row = document.createElement('div');
        row.className = 'pv-rita-legend-row';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = line.id === activeId ? 'pv-sektion-item is-active' : 'pv-sektion-item';
        btn.style.flex = '1 1 auto';
        btn.setAttribute('data-testid', `sektion-list-item-${line.id}`);
        const lenM = Math.hypot(line.b[0] - line.a[0], line.b[1] - line.a[1]);
        const titleSpan = document.createElement('span');
        titleSpan.textContent = line.label;
        const metaSpan = document.createElement('span');
        metaSpan.className = 'pv-sektion-item-meta';
        metaSpan.textContent = `${formatera(lenM, 0)} m`;
        btn.append(titleSpan, metaSpan);
        btn.addEventListener('click', () => {
          currentActiveSectionId = line.id;
          commitLines();
          syncControlsFromActiveLine();
          redrawSection();
          redrawKeymap();
          renderPanelSectionList();
        });
        row.appendChild(btn);

        if (currentSectionLines.length > 1) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'pv-btn pv-btn-sm';
          delBtn.setAttribute('aria-label', `Ta bort sektion ${line.label}`);
          delBtn.setAttribute('data-testid', `sektion-delete-${line.id}`);
          delBtn.appendChild(makeIcon(X));
          delBtn.addEventListener('click', () => {
            currentSectionLines = currentSectionLines.filter((l) => l.id !== line.id);
            if (currentActiveSectionId === line.id) {
              currentActiveSectionId = currentSectionLines[0]?.id ?? null;
            }
            commitLines();
            syncControlsFromActiveLine();
            redrawSection();
            redrawKeymap();
            renderPanelSectionList();
          });
          row.appendChild(delBtn);
        }
        secListEl.appendChild(row);
      }
    }

    const clientToKeymapPx = (clientX: number, clientY: number): [number, number] => {
      const rect = kmCanvas.getBoundingClientRect();
      return [clientX - rect.left, clientY - rect.top];
    };

    kmCanvas.addEventListener(
      'pointerdown',
      (ev) => {
        if (ev.button !== 0) return;
        const cssW = Math.max(240, kmCanvas.clientWidth || 300);
        const cssH = Math.max(180, kmCanvas.clientHeight || 240);
        const [px, py] = clientToKeymapPx(ev.clientX, ev.clientY);
        const { toPx, toWorld } = getKeymapTransform(cssW, cssH);
        const worldPt = toWorld(px, py);

        if (isDrawingNew) {
          if (!drawStartWorld) {
            drawStartWorld = worldPt;
            hoverWorld = worldPt;
            redrawKeymap();
          } else {
            const distM = Math.hypot(worldPt[0] - drawStartWorld[0], worldPt[1] - drawStartWorld[1]);
            if (distM >= 2.0) {
              const { id, label } = nextSectionLabel(currentSectionLines);
              const cur = getActiveLine();
              const newLine: SectionLineDef = {
                id,
                label,
                a: [drawStartWorld[0], drawStartWorld[1]],
                b: [worldPt[0], worldPt[1]],
                flip: false,
                mode: cur.mode ?? 'combined',
                verticalScale: cur.verticalScale ?? 1,
                enabled: true,
              };
              currentSectionLines = [...currentSectionLines, newLine];
              currentActiveSectionId = id;
              isDrawingNew = false;
              drawStartWorld = null;
              hoverWorld = null;
              commitLines();
              syncDrawModeUi();
              syncControlsFromActiveLine();
              redrawSection();
              redrawKeymap();
              renderPanelSectionList();
            }
          }
          return;
        }

        const activeLine = getActiveLine();
        const [ax, ay] = toPx(activeLine.a[0], activeLine.a[1]);
        const [bx, by] = toPx(activeLine.b[0], activeLine.b[1]);
        const distA = Math.hypot(px - ax, py - ay);
        const distB = Math.hypot(px - bx, py - by);
        if (distA <= 14 || distB <= 14) {
          draggingEndpoint = distA <= distB ? 'a' : 'b';
          syncDrawModeUi();
          kmCanvas.setPointerCapture(ev.pointerId);
          redrawKeymap();
        }
      },
      { signal },
    );

    kmCanvas.addEventListener(
      'pointermove',
      (ev) => {
        const cssW = Math.max(240, kmCanvas.clientWidth || 300);
        const cssH = Math.max(180, kmCanvas.clientHeight || 240);
        const [px, py] = clientToKeymapPx(ev.clientX, ev.clientY);
        const { toWorld } = getKeymapTransform(cssW, cssH);
        const worldPt = toWorld(px, py);

        if (isDrawingNew && drawStartWorld) {
          hoverWorld = worldPt;
          redrawKeymap();
          return;
        }
        if (draggingEndpoint) {
          const patch: Partial<SectionLineDef> =
            draggingEndpoint === 'a' ? { a: worldPt } : { b: worldPt };
          updateActiveLine(patch, false);
        }
      },
      { signal },
    );

    const endKeymapDrag = (ev: PointerEvent): void => {
      if (!draggingEndpoint) return;
      draggingEndpoint = null;
      if (kmCanvas.hasPointerCapture(ev.pointerId)) {
        kmCanvas.releasePointerCapture(ev.pointerId);
      }
      commitLines();
      syncDrawModeUi();
      redrawKeymap();
    };
    kmCanvas.addEventListener('pointerup', endKeymapDrag, { signal });
    kmCanvas.addEventListener('pointercancel', endKeymapDrag, { signal });

    syncDrawModeUi();
    syncControlsFromActiveLine();
    renderPanelSectionList();

    resizeHandler = () => {
      if (!disposed && activeTab === 'sektioner') {
        redrawKeymap();
      }
    };
    window.addEventListener('resize', resizeHandler);

    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (disposed || activeTab !== 'sektioner') return;
      void lastProfile;
      redrawSection();
      redrawKeymap();
    });
  };

  renderActiveTab();

  return () => {
    disposed = true;
    disposeActiveSubView();
  };
}
