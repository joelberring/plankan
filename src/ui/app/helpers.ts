import { createElement } from 'lucide';
import {
  createDefaultPhysicalModelConfig,
  createDefaultStudioDocument,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  DEFAULT_STUDIO_STYLE_ID,
  defaultOriginForCrs,
  NEUTRAL_PROFILE_ID,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  type PlanLayersMap,
  type PlanMetadata,
} from '../../engine';
import { createDefaultExtraLayerToggles } from '../../io/draftStore';
import { createDefaultLegendBrowserUiState } from '../steps/step2Teckenforklaring';
import type { AppState } from './types';

export function emptyPlanLayersMap(): PlanLayersMap {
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

export function createUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = (): string => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function createDefaultPlanMetadata(crs = 'EPSG:3011'): PlanMetadata {
  return {
    plan_uuid: createUuid(),
    kommunkod: null,
    kommunnamn: null,
    plannamn: 'Ny detaljplan',
    diarienummer: null,
    aktbeteckning: null,
    lagrum: 'PBL (2010:900)',
    status: 'Påbörjad',
    skede: 'Samråd',
    datum_paborjad: null,
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: 'Kommunalt',
    crs_plan: crs,
    crs_hojd: 'RH 2000',
    grundkarta_datum: null,
    upprattad_av: null,
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };
}

export function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '15');
  el.setAttribute('height', '15');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function formatTimeHHMM(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

const AUTOSAVE_PREF_KEY = 'plankan_autosave_enabled';

export function loadAutosavePref(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(AUTOSAVE_PREF_KEY) !== '0';
    }
  } catch {
    // Ignore storage restrictions
  }
  return true;
}

export function saveAutosavePref(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(AUTOSAVE_PREF_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function createInitialAppState(): AppState {
  const [initE, initN] = defaultOriginForCrs('EPSG:3011');
  return {
    activeStep: 1,
    step4Tab: 'plankarta',
    illustrationStyleId: DEFAULT_STUDIO_STYLE_ID,
    illustrationStudio: createDefaultStudioDocument(),
    volumeStyleId: 'material',
    volumeCameraPreset: 'sw',
    solstudieDates: SOL_DATE_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.dateIso),
    solstudieHours: [...SOL_DEFAULT_HOURS],
    solstudieOverrides: {
      defaultExistingHeightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
      buildingHeightById: {},
      demolishedBuildingIds: [],
    },
    solstudieMode: 'matrix',
    solstudieSunHoursDate: '2027-06-21',
    physicalModelConfig: createDefaultPhysicalModelConfig(),
    planbeskrivningState: null,
    planDoc: null,
    planFileName: null,
    planMetadata: createDefaultPlanMetadata('EPSG:3011'),
    grundkartaDoc: null,
    grundkartaFileName: null,
    cadUnderlays: [],
    grundkartaLayers: [],
    collapsedGkGroups: new Set<string>(),
    viewCenter: { e: initE, n: initN },
    viewOrigin: { e: initE, n: initN },
    cursorCoord: { n: initN, e: initE },
    scaleDenominator: 500,
    crs: 'EPSG:3011',
    sheetConfig: {
      pageFormat: 'B2',
      orientation: 'landscape',
      scale: 500,
      autoScale: true,
      profileId: NEUTRAL_PROFILE_ID,
      columns: 'auto',
    },
    sheetDisplayOptions: {},
    focusedIssue: null,
    draftSavedAt: null,
    fileSavedAt: null,
    hasUnsavedFileChanges: false,
    isOmModalOpen: false,
    isPlanMetaModalOpen: false,
    kommunDialog: null,
    isHelpModalOpen: false,
    isPanelCollapsed: false,
    isUnderlagDetailCollapsed: false,
    collapsedPanelSections: new Set<string>(['step4:standardtexts']),
    planLegend: [],
    extraLayerToggles: createDefaultExtraLayerToggles(),
    legendBrowserUi: createDefaultLegendBrowserUiState(),
    activeLegendItemId: null,
    labelPositions: {},
    sectionLines: [],
    activeSectionId: null,
    autosaveEnabled: loadAutosavePref(),
    isAutosavePopoverOpen: false,
    pendingDraft: null,
    feedback: null,
  };
}
