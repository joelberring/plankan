import {
  ArrowLeftRight,
  Box,
  Camera,
  createElement,
  FileCode2,
  FileDown,
  Image as ImageIcon,
  Maximize2,
  PenTool,
  Scissors,
  Sun,
  X,
} from 'lucide';
import {
  build3dEnvelope,
  computeDefaultSectionLine,
  computePlanRawBounds,
  computeSectionProfile,
  computeVolumeKeyFigures,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  extractExistingBuildings,
  extractGkBuildingFeatures,
  extractPlanMetadata,
  extractPolygons2D,
  formatera,
  getIllustrationStyle,
  getVolumeStyle,
  gpkgLayersToEngineLayers,
  legendSwatches,
  listIllustrationStyles,
  listVolumeStyles,
  NON_BINDING_BANNER,
  NON_BINDING_SUBTITLE,
  resolveFillColor,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  volumeLegend,
  type LegendEntry,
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
} from '../../engine';
import type { ExtraLayerToggles, SolstudieOverridesRecord } from '../../io/draftStore';
import { saveBinaryFile } from '../../io/files';
import { setElementTooltip } from '../tooltip';
import {
  getCachedEngineFeaturesForGpkgLayer,
  type GpkgDocument,
} from '../../io/gpkg';
import {
  getFilteredGkSublayerFeatures,
  type GrundkartaLayerRenderItem,
  type LabelPositionOverrides,
} from '../../render/mapView';
import {
  exportIllustrationsplanPdfBytes,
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
  renderSolstudieSheetToCanvas,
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

export type Step4TabId =
  | 'plankarta'
  | 'illustrationsplan'
  | 'volymstudie'
  | 'solstudie'
  | 'sektioner';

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
  readonly volumeStyleId?: string;
  readonly volumeCameraPreset?: CameraPresetId;
  readonly solstudieDates?: readonly string[];
  readonly solstudieHours?: readonly (number | string)[];
  readonly solstudieOverrides?: SolstudieOverridesRecord;
  readonly sectionLines?: readonly SectionLineDef[];
  readonly activeSectionId?: string | null;
}

export interface Step4Callbacks {
  onSheetConfigChanged: (next: SheetLayoutConfig) => void;
  onMetadataChanged: (patch: Partial<PlanMetadata>) => void;
  onDisplayOptionsChanged: (patch: Partial<SheetDisplayOptions>) => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onTabChanged?: (tab: Step4TabId) => void;
  onIllustrationStyleChanged?: (styleId: string) => void;
  onVolumeStyleChanged?: (styleId: string) => void;
  onVolumeCameraChanged?: (preset: CameraPresetId) => void;
  onSolstudieDatesChanged?: (dates: string[]) => void;
  onSolstudieHoursChanged?: (hours: Array<number | string>) => void;
  onSolstudieOverridesChanged?: (overrides: SolstudieOverridesRecord) => void;
  onSectionLinesChanged?: (lines: SectionLineDef[], activeId: string | null) => void;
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
): { setBaseSize: (cssW: number, cssH: number) => void; reset: () => void } {
  let zoom = 1.0;
  let baseCssW = 0;
  let baseCssH = 0;

  const applyZoom = (): void => {
    if (baseCssW <= 0 || baseCssH <= 0) return;
    const w = Math.max(100, Math.round(baseCssW * zoom));
    const h = Math.max(80, Math.round(baseCssH * zoom));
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
    { passive: false },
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

function renderIllustrationLegendPanel(panelEl: HTMLElement, styleId: string): void {
  const st = getIllustrationStyle(styleId);
  const swatches = legendSwatches(st.style_id);

  const sec = document.createElement('section');
  sec.className = 'pv-panel-section';

  const h = document.createElement('h3');
  h.textContent = `${I18N_SV.step4.tabIllustrationsplan} \u2014 ${st.label}`;

  const desc = document.createElement('p');
  desc.className = 'pv-hint';
  desc.textContent = st.description;

  const stamp = document.createElement('div');
  stamp.className = 'pv-non-binding-stamp';
  stamp.textContent = NON_BINDING_BANNER;

  const subNote = document.createElement('p');
  subNote.className = 'pv-hint';
  subNote.textContent = NON_BINDING_SUBTITLE;

  const legTitle = document.createElement('h4');
  legTitle.className = 'pv-panel-subheading';
  legTitle.textContent = 'Teckenförklaring';

  const legList = document.createElement('div');
  const items: ReadonlyArray<readonly [string, string]> = [
    ['building_pitched', 'Byggnad, tak med nock och skugga'],
    ['accessory', 'Komplementbyggnad'],
    ['street_curb', 'Körbana, trottoar och kantsten'],
    ['plaza', 'Torg / hårdgjord plats'],
    ['footpath', 'Gång- och cykelväg'],
    ['courtyard', 'Gård / grönyta'],
    ['park', 'Park / naturmark'],
    ['tree', 'Träd'],
    ['water', 'Vatten'],
    ['entrance', 'Entré'],
    ['plan_border', 'Planområdesgräns (orienterande)'],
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
      img.style.background = st.paper;
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      row.appendChild(img);
    }
    const span = document.createElement('span');
    span.textContent = label;
    row.appendChild(span);
    legList.appendChild(row);
  }

  sec.append(h, desc, stamp, subNote, legTitle, legList);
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
  sec.className = 'pv-panel-section';

  const h = document.createElement('h3');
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

  const note = document.createElement('p');
  note.className = 'pv-hint pv-mt-md';
  note.textContent =
    'Volymerna visar största möjliga byggrätt enligt planbestämmelserna (byggnadsarea, höjd och takform). Illustration – ej juridiskt bindande. Volym är ungefärlig.';

  sec.append(h, desc, legTitle, legList, figTitle, table, note);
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

export function renderStep4Blad(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step4State,
  callbacks: Step4Callbacks,
): () => void {
  let activeTab: Step4TabId = state.activeTab ?? 'plankarta';
  let currentConfig = state.sheetConfig;
  let currentDisplay = state.displayOptions;
  let currentIllStyle = state.illustrationStyleId ?? 'arkitekt';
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

  let disposed = false;
  let rafId: number | null = null;
  let volController: VolumeSceneController | null = null;
  let resizeHandler: (() => void) | null = null;
  let subViewAbort: AbortController | null = null;

  let cached3dInset: {
    signature: string;
    pngBytes: Uint8Array;
    image: HTMLImageElement;
    loaded: boolean;
  } | null = null;

  const resolveSectionLinesForProject = (project: PlanProject): SectionLineDef[] => {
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
      project.layers.anvandningsomrade.length,
      project.layers.egenskapsomrade.length,
      project.layers.byggratt_3d.length,
      gkItems.filter((g) => g.visible).length,
      state.planFileName ?? '',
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
    if (subViewAbort) {
      subViewAbort.abort();
      subViewAbort = null;
    }
    if (volController) {
      volController.dispose();
      volController = null;
    }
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
    if (!state.planDoc) {
      const warn = document.createElement('div');
      warn.className = 'pv-banner pv-banner-ok';
      warn.textContent = I18N_SV.step4.noProjectWarning;
      stageNodes.push(warn);
    }
    stageNodes.push(tabStrip);

    // -----------------------------------------------------------------
    // Tab 1: Plankarta
    // -----------------------------------------------------------------
    if (activeTab === 'plankarta') {
      const previewCanvas = document.createElement('canvas');
      previewCanvas.className = 'pv-sheet-canvas';
      previewCanvas.setAttribute('data-testid', 'sheet-preview-canvas');

      const metaEl = document.createElement('span');
      metaEl.className = 'pv-sheet-meta';
      metaEl.setAttribute('data-testid', 'sheet-summary-meta');

      const viewport = document.createElement('div');
      viewport.className = 'pv-sheet-viewport';
      viewport.appendChild(previewCanvas);
      const previewZoomCtl = attachSheetPreviewZoom(viewport, previewCanvas);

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
        const orientLabel =
          currentConfig.orientation === 'portrait'
            ? I18N_SV.step4.portrait
            : I18N_SV.step4.landscape;
        metaEl.textContent = `${model.pageFormatLabel} ${orientLabel} · Skala 1:${model.effectiveScale} · ${model.nCols} ${model.nCols === 1 ? 'spalt' : 'spalter'} · ${Math.round(pageW)} × ${Math.round(pageH)} mm`;

        const cssPxPerMm = Math.min(2.2, Math.max(0.75, 960 / Math.max(pageW, pageH)));
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cssW = Math.max(200, Math.round(pageW * cssPxPerMm));
        const cssH = Math.max(150, Math.round(pageH * cssPxPerMm));
        previewCanvas.width = Math.round(cssW * dpr);
        previewCanvas.height = Math.round(cssH * dpr);
        previewZoomCtl.setBaseSize(cssW, cssH);

        const extras = buildPlankartaExtras(latest.project, redrawPreview);
        previewCanvas.dataset.showSectionLines = String(Boolean(extras.showSectionLines));
        previewCanvas.dataset.show3dInset = String(Boolean(extras.show3dInset));
        previewCanvas.dataset.has3dInsetImage = String(Boolean(extras.inset3dImage));

        renderSheetToCanvas(
          previewCanvas,
          model,
          latest.project,
          gkItems,
          cssPxPerMm * dpr,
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

      const railExportBtn = document.createElement('button');
      railExportBtn.type = 'button';
      railExportBtn.className = 'pv-rail-badge';
      setElementTooltip(railExportBtn, { title: I18N_SV.step4.exportPdfBtn, side: 'right' });
      railExportBtn.setAttribute('aria-label', I18N_SV.step4.exportPdfBtn);
      railExportBtn.appendChild(makeIcon(FileDown));
      railExportBtn.addEventListener('click', () => {
        void triggerPdfExport();
      });

      const railRedrawBtn = document.createElement('button');
      railRedrawBtn.type = 'button';
      railRedrawBtn.className = 'pv-rail-badge';
      setElementTooltip(railRedrawBtn, { title: I18N_SV.step1.fitToPlan, side: 'right' });
      railRedrawBtn.setAttribute('aria-label', I18N_SV.step1.fitToPlan);
      railRedrawBtn.appendChild(makeIcon(Maximize2));
      railRedrawBtn.addEventListener('click', () => {
        previewZoomCtl.reset();
        redrawPreview();
      });

      railEl.replaceChildren(railExportBtn, railRedrawBtn);

      const card = document.createElement('section');
      card.className = 'pv-card pv-map-card';

      const toolbar = document.createElement('div');
      toolbar.className = 'pv-map-toolbar';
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

      card.append(toolbar, viewport, attrib);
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

      rafId = requestAnimationFrame(() => {
        rafId = null;
        redrawPreview();
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 2: Illustrationsplan
    // -----------------------------------------------------------------
    if (activeTab === 'illustrationsplan') {
      const illCanvas = document.createElement('canvas');
      illCanvas.className = 'pv-sheet-canvas';
      illCanvas.setAttribute('data-testid', 'illustration-preview-canvas');

      const styleSel = document.createElement('select');
      styleSel.className = 'pv-select';
      styleSel.setAttribute('data-testid', 'illustration-style-select');
      for (const sid of listIllustrationStyles()) {
        const st = getIllustrationStyle(sid);
        const opt = document.createElement('option');
        opt.value = sid;
        opt.textContent = st.label;
        opt.selected = sid === currentIllStyle;
        styleSel.appendChild(opt);
      }

      const viewport = document.createElement('div');
      viewport.className = 'pv-sheet-viewport';
      viewport.appendChild(illCanvas);
      const illZoomCtl = attachSheetPreviewZoom(viewport, illCanvas);

      const redrawIllustration = (): void => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const pageFormat = currentConfig.pageFormat;
        const cssPxPerMm = pageFormat === 'A0' || pageFormat === 'A1' ? 1.0 : 2.1;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        renderIllustrationsplanSheetToCanvas(
          illCanvas,
          latest.project,
          gkItems,
          currentConfig,
          currentIllStyle,
          cssPxPerMm * dpr,
          currentDisplay,
        );
        illZoomCtl.setBaseSize(
          Math.round(illCanvas.width / dpr),
          Math.round(illCanvas.height / dpr),
        );
        renderIllustrationLegendPanel(panelEl, currentIllStyle);
      };

      styleSel.addEventListener('change', () => {
        currentIllStyle = styleSel.value;
        callbacks.onIllustrationStyleChanged?.(currentIllStyle);
        redrawIllustration();
      });

      const exportPngBtn = document.createElement('button');
      exportPngBtn.type = 'button';
      exportPngBtn.className = 'pv-btn';
      exportPngBtn.setAttribute('data-testid', 'export-illustration-png-btn');
      exportPngBtn.append(makeIcon(ImageIcon), document.createTextNode(I18N_SV.step4.exportPngBtn));
      exportPngBtn.addEventListener('click', async () => {
        const latest = buildPlanProjectForSheet(state.planDoc);
        const png = renderIllustrationsplanPngDataUrl(
          latest.project,
          gkItems,
          currentConfig,
          currentIllStyle,
          4.0,
          currentDisplay,
        );
        const fname = `${baseName}_illustrationsplan_${currentIllStyle}.png`;
        await saveBinaryFile(png.pngBytes, fname, 'PNG-bild', '.png');
        callbacks.onFeedback({
          kind: 'ok',
          message: `${I18N_SV.step4.illPngExportedPrefix}${fname}`,
        });
      });

      const exportPdfBtn = document.createElement('button');
      exportPdfBtn.type = 'button';
      exportPdfBtn.className = 'pv-btn pv-btn-primary';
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
            currentIllStyle,
            currentDisplay,
          );
          const fname = `${baseName}_illustrationsplan_${currentIllStyle}.pdf`;
          await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
          callbacks.onFeedback({
            kind: 'ok',
            message: `${I18N_SV.step4.illPdfExportedPrefix}${fname}`,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          callbacks.onFeedback({ kind: 'err', message: `${I18N_SV.step4.pdfErrorPrefix}${msg}` });
        } finally {
          exportPdfBtn.disabled = false;
        }
      });

      const railIllPdf = document.createElement('button');
      railIllPdf.type = 'button';
      railIllPdf.className = 'pv-rail-badge';
      setElementTooltip(railIllPdf, { title: I18N_SV.step4.exportIllPdfBtn, side: 'right' });
      railIllPdf.setAttribute('aria-label', I18N_SV.step4.exportIllPdfBtn);
      railIllPdf.appendChild(makeIcon(FileDown));
      railIllPdf.addEventListener('click', () => exportPdfBtn.click());
      railEl.replaceChildren(railIllPdf);

      const card = document.createElement('section');
      card.className = 'pv-card pv-map-card';
      const toolbar = document.createElement('div');
      toolbar.className = 'pv-map-toolbar';

      const leftGrp = document.createElement('div');
      leftGrp.className = 'pv-map-toolbar-group';
      const heading = document.createElement('strong');
      heading.textContent = I18N_SV.step4.illustrationTitle;
      const styleLbl = document.createElement('label');
      styleLbl.className = 'pv-toolbar-field';
      styleLbl.textContent = `${I18N_SV.step4.illustrationStyleLabel}: `;
      styleLbl.appendChild(styleSel);
      leftGrp.append(heading, styleLbl);

      const rightGrp = document.createElement('div');
      rightGrp.className = 'pv-map-toolbar-group';
      rightGrp.append(exportPngBtn, exportPdfBtn);

      toolbar.append(leftGrp, rightGrp);
      const attrib = document.createElement('p');
      attrib.className = 'pv-attrib';
      attrib.textContent = `${NON_BINDING_BANNER} · ${I18N_SV.step4.catalogAttribution}`;

      card.append(toolbar, viewport, attrib);
      stageNodes.push(card);
      stageEl.replaceChildren(...stageNodes);

      rafId = requestAnimationFrame(() => {
        rafId = null;
        redrawIllustration();
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 3: Volymstudie (Interactive 3D WebGL + PNG + 3-vy PDF + OBJ/MTL)
    // -----------------------------------------------------------------
    if (activeTab === 'volymstudie') {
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

      const railBoxBtn = document.createElement('button');
      railBoxBtn.type = 'button';
      railBoxBtn.className = 'pv-rail-badge';
      setElementTooltip(railBoxBtn, { title: I18N_SV.step4.exportVolPdfBtn, side: 'right' });
      railBoxBtn.setAttribute('aria-label', I18N_SV.step4.exportVolPdfBtn);
      railBoxBtn.appendChild(makeIcon(FileDown));
      railBoxBtn.addEventListener('click', () => exportPdfBtn.click());
      railEl.replaceChildren(railBoxBtn);

      const card = document.createElement('section');
      card.className = 'pv-card pv-map-card';

      const toolbar = document.createElement('div');
      toolbar.className = 'pv-map-toolbar';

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
      attrib.textContent = `${NON_BINDING_BANNER} · ${I18N_SV.step4.catalogAttribution}`;

      card.append(toolbar, viewport3d, attrib);
      stageNodes.push(card);
      stageEl.replaceChildren(...stageNodes);

      renderVolumeInfoPanel(panelEl, project, currentVolStyle, currentConfig.profileId);

      styleSel.addEventListener('change', () => {
        currentVolStyle = styleSel.value;
        callbacks.onVolumeStyleChanged?.(currentVolStyle);
        volController?.setStyle(currentVolStyle);
        renderVolumeInfoPanel(panelEl, project, currentVolStyle, currentConfig.profileId);
      });

      rafId = requestAnimationFrame(() => {
        rafId = null;
        volController = mountVolumeScene(viewport3d, {
          planLayers: project.layers,
          grundkartaLayers: gkItems,
          profileId: currentConfig.profileId,
          styleId: currentVolStyle,
        });
        volController.setCameraPreset(currentCamPreset);
        resizeHandler = () => volController?.resize();
        window.addEventListener('resize', resizeHandler);
      });
      return;
    }

    // -----------------------------------------------------------------
    // Tab 4: Solstudie (F6S)
    // -----------------------------------------------------------------
    if (activeTab === 'solstudie') {
      const solCanvas = document.createElement('canvas');
    solCanvas.className = 'pv-sheet-canvas';
    solCanvas.setAttribute('data-testid', 'solstudie-preview-canvas');

    const toShadowOverrides = (): ShadowOverrides => ({
      defaultExistingHeightM: currentSolOverrides.defaultExistingHeightM,
      buildingHeightById: currentSolOverrides.buildingHeightById,
      demolishedBuildingIds: currentSolOverrides.demolishedBuildingIds,
    });

    const viewport = document.createElement('div');
    viewport.className = 'pv-sheet-viewport';
    viewport.appendChild(solCanvas);
    const solZoomCtl = attachSheetPreviewZoom(viewport, solCanvas);

    const redrawSolstudie = (): void => {
      const latest = buildPlanProjectForSheet(state.planDoc);
      const cssPxPerMm =
        currentConfig.pageFormat === 'A0' || currentConfig.pageFormat === 'A1' ? 1.0 : 2.0;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      renderSolstudieSheetToCanvas(
        solCanvas,
        latest.project,
        gkItems,
        currentConfig,
        cssPxPerMm * dpr,
        {
          dates: currentSolDates,
          hours: currentSolHours,
          overrides: toShadowOverrides(),
        },
      );
      solZoomCtl.setBaseSize(
        Math.round(solCanvas.width / dpr),
        Math.round(solCanvas.height / dpr),
      );
    };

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

    const railSun = document.createElement('button');
    railSun.type = 'button';
    railSun.className = 'pv-rail-badge is-active';
    setElementTooltip(railSun, { title: I18N_SV.step4.solstudieExportPdfBtn, side: 'right' });
    railSun.setAttribute('aria-label', I18N_SV.step4.solstudieExportPdfBtn);
    railSun.appendChild(makeIcon(Sun));
    railSun.addEventListener('click', () => exportSolPdfBtn.click());
    railEl.replaceChildren(railSun);

    const card = document.createElement('section');
    card.className = 'pv-card pv-map-card';
    const toolbar = document.createElement('div');
    toolbar.className = 'pv-map-toolbar';
    const leftGrp = document.createElement('div');
    leftGrp.className = 'pv-map-toolbar-group';
    const heading = document.createElement('strong');
    heading.textContent = I18N_SV.step4.solstudieHeading;
    leftGrp.appendChild(heading);

    const rightGrp = document.createElement('div');
    rightGrp.className = 'pv-map-toolbar-group';
    rightGrp.appendChild(exportSolPdfBtn);
    toolbar.append(leftGrp, rightGrp);

    const attrib = document.createElement('p');
    attrib.className = 'pv-attrib';
    attrib.textContent = `${NON_BINDING_BANNER} · ${I18N_SV.step4.catalogAttribution}`;

    card.append(toolbar, viewport, attrib);
    stageNodes.push(card);
    stageEl.replaceChildren(...stageNodes);

    // Right panel controls: Dates, Hours, Custom Date/Time, Existing Height, Demolished Toggle
    const panelSec = document.createElement('section');
    panelSec.className = 'pv-panel-section';

    const dateTitle = document.createElement('h3');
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
    }

    panelSec.append(
      dateTitle,
      dateGrid,
      customDateRow,
      hoursTitle,
      hoursGrid,
      customTimeRow,
      defHeightRow,
      bldgTitle,
      bldgList,
    );
    panelEl.replaceChildren(panelSec);

    rafId = requestAnimationFrame(() => {
      rafId = null;
      redrawSolstudie();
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
    const secZoomCtl = attachSheetPreviewZoom(viewport, secCanvas);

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
      const { project: proj, line, profile } = computeActiveProfile();
      const mode: SectionMode = line.mode ?? 'combined';
      const vScale = line.verticalScale ?? 1;
      const pageFmt = currentConfig.pageFormat === 'A4' ? 'A4' : 'A3';
      const orient = 'landscape' as const;
      const cssPxPerMm = 2.0;
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      renderSectionCanvas(secCanvas, profile, {
        mode,
        verticalScale: vScale,
        project: proj,
        pageFormat: pageFmt,
        orientation: orient,
        profileId: currentConfig.profileId,
        pxPerMm: cssPxPerMm * dpr,
        showGrid: true,
        showDimensions: true,
        showLegend: true,
        showKeymap: true,
      });
      secZoomCtl.setBaseSize(
        Math.round(secCanvas.width / dpr),
        Math.round(secCanvas.height / dpr),
      );
      secCanvas.dataset.sectionLabel = line.label;
      secCanvas.dataset.sectionMode = mode;
      secCanvas.dataset.sectionVscale = String(vScale);
      secCanvas.dataset.sectionFlip = String(Boolean(line.flip));
      metaEl.textContent = `${line.label} · ${formatera(profile.lengthM, 1)} m · V-skala ${formatera(vScale, 1)}×`;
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

    const railSecPdf = document.createElement('button');
    railSecPdf.type = 'button';
    railSecPdf.className = 'pv-rail-badge';
    setElementTooltip(railSecPdf, { title: I18N_SV.step4.sektionExportPdfBtn, side: 'right' });
    railSecPdf.setAttribute('aria-label', I18N_SV.step4.sektionExportPdfBtn);
    railSecPdf.appendChild(makeIcon(Scissors));
    railSecPdf.addEventListener('click', () => exportPdfBtn.click());
    railEl.replaceChildren(railSecPdf);

    const card = document.createElement('section');
    card.className = 'pv-card pv-map-card';
    const toolbar = document.createElement('div');
    toolbar.className = 'pv-map-toolbar';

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
    attrib.textContent = `${NON_BINDING_BANNER} · ${I18N_SV.step4.catalogAttribution}`;

    card.append(toolbar, viewport, attrib);
    stageNodes.push(card);
    stageEl.replaceChildren(...stageNodes);

    // Right panel: Interactive Nyckelkarta + Section List
    const panelSec = document.createElement('section');
    panelSec.className = 'pv-panel-section';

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
      ctx.fillStyle = '#EAE6DC';
      ctx.strokeStyle = '#BDB7AA';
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
        ctx.strokeStyle = '#57534E';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#5a3a28';
      ctx.lineWidth = 0.8;
      for (const ef of proj.layers.egenskapsomrade) {
        const polys = extractPolygons2D(ef.geometry);
        if (polys.length === 0) continue;
        traceRings(polys);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = '#2b1a12';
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
        ctx.fillStyle = '#9a4a2c';
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fill();
        if (hoverWorld) {
          const [hx, hy] = toPx(hoverWorld[0], hoverWorld[1]);
          ctx.save();
          ctx.strokeStyle = '#9a4a2c';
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
      if (activeTab === 'sektioner') {
        redrawKeymap();
      }
    };
    window.addEventListener('resize', resizeHandler);

    rafId = requestAnimationFrame(() => {
      rafId = null;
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
