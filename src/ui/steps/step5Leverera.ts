import { zipSync } from 'fflate';
import {
  Archive,
  Box,
  CheckCircle2,
  Compass,
  createElement,
  Database,
  FileCode2,
  FileDown,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  Scissors,
  Sparkles,
  Sun,
  TriangleAlert,
  Upload,
} from 'lucide';
import {
  BoverketCatalog,
  build3dEnvelope,
  buildDeliveryManifest,
  CATALOG_ATTRIBUTION,
  chooseBestScale,
  classifySectionsOffline,
  computePlanKeyFigures,
  computeSectionProfile,
  createDefaultStudioDocument,
  exportDetaljplanNgpV4,
  exportPlanbeskrivningNgpV2,
  extractActivePlanProvisions,
  extractGkBuildingFeatures,
  formatCrossValidationMarkdown,
  formateraHogst,
  formatKeyFiguresCsv,
  generatePlanbeskrivningDraftSections,
  getBfs20208Taxonomy,
  getIllustrationStyle,
  getProfile,
  getVolumeStyle,
  gpkgLayersToEngineLayers,
  LAYER_SPECS,
  pageDimensionsMm,
  validateDetaljplan,
  validateNgpReadiness,
  type ActivePlanProvision,
  type Envelope3DResult,
  type IllustrationStudioDocument,
  type NgpReadinessReport,
  type PageFormat,
  type PlanKeyFiguresReport,
  type PlanLayersMap,
  type PlanMetadata,
  type PlanProject,
  type PlanSection,
  type ProvisionLink,
  type SectionGrundkartaInput,
  type SectionLineDef,
  type SectionProfile,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
  type ValidationReport,
} from '../../engine';
import type { SolstudieOverridesRecord } from '../../io/draftStore';
import {
  buildPlanbeskrivningDraftDocxBytes,
  parseUntaggedDocx,
  readTaggedDocx,
  writeTaggedDocx,
} from '../../io/docxPlanbeskrivning';
import { exportPlanToDxfString } from '../../io/dxfExport';
import { saveBinaryFile, usesDownloadFallback } from '../../io/files';
import {
  exportGpkg,
  getCachedEngineFeaturesForGpkgLayer,
  getDocumentCrsString,
  syncEngineLayersToGpkgDoc,
  type GpkgDocument,
} from '../../io/gpkg';
import {
  classifySectionsWithOptionalAi,
  scrubApiKeyFromMessage,
  type AIClassifierConfig,
} from '../../io/planbeskrivningAi';
import { buildSamradsvyHtml } from '../../io/samradsvyExport';
import { CanvasBackend } from '../../render/canvasBackend';
import {
  computePlanBounds,
  computeRobustGrundkartaBounds,
  getFilteredGkSublayerFeatures,
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type LabelPositionOverrides,
  type MapViewport,
} from '../../render/mapView';
import {
  exportIllustrationsplanPdfBytes,
  exportIllustrationsplanSvgString,
  renderIllustrationsplanPngDataUrl,
} from '../../sheet/illustrationSheet';
import { exportSectionPdfBytes, exportSectionSvg } from '../../sheet/sectionSheet';
import { createSbkSheetModel } from '../../sheet/sheetModel';
import { exportPlankartaPdfBytes, renderSheetToCanvas } from '../../sheet/sheetPdf';
import { exportSolstudiePdfBytes } from '../../sheet/solSheet';
import { exportVolymstudiePdfBytes } from '../../sheet/volumeSheet';
import { buildVolumeObjMtl } from '../../three/objExport';
import { renderVolumeSnapshot } from '../../three/volumeScene';
import { I18N_SV } from '../i18n-sv';
import type { GrundkartaLayerState } from '../panels/layerPanel';
import { buildGrundkartaItemsForSheet, buildPlanProjectForSheet } from './step4Blad';

export interface PlanbeskrivningUiState {
  readonly sections: readonly PlanSection[];
  readonly sourceDocxBytes: Uint8Array | null;
  readonly sourceFileName: string | null;
  readonly readinessReport: NgpReadinessReport | null;
  readonly docMeta?: Record<string, unknown> | null;
}

export interface DeliveryAttachmentSelection {
  readonly sections?: boolean;
  readonly illustrationStudio?: boolean;
  readonly keyFigures?: boolean;
  readonly dxf?: boolean;
  readonly samradsvy?: boolean;
  readonly planbeskrivning?: boolean;
}

export interface Step5State {
  readonly planDoc: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly crs?: string;
  readonly grundkartaDoc?: GpkgDocument | null;
  readonly grundkartaFileName: string | null;
  readonly grundkartaLayers: readonly GrundkartaLayerState[];
  readonly sheetConfig: SheetLayoutConfig;
  readonly displayOptions: SheetDisplayOptions;
  readonly illustrationStyleId: string;
  readonly illustrationStudio?: IllustrationStudioDocument | null;
  readonly volumeStyleId: string;
  readonly volumeCameraPreset?: string;
  readonly solstudieDates: readonly string[];
  readonly solstudieHours: readonly (number | string)[];
  readonly solstudieOverrides: SolstudieOverridesRecord;
  readonly labelPositions?: LabelPositionOverrides;
  readonly sectionLines?: readonly SectionLineDef[];
  readonly activeSectionId?: string | null;
  readonly planbeskrivningState?: PlanbeskrivningUiState | null;
  readonly attachments?: DeliveryAttachmentSelection;
  readonly feedback: { kind: 'ok' | 'err'; message: string } | null;
}

export interface Step5Callbacks {
  onGoToGranska: () => void;
  onGoToTeckenforklaring?: () => void;
  onGoToRita?: () => void;
  onGoToUnderlag?: () => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onPlanSaved?: (fileName: string, savedBytes: Uint8Array) => void;
  onPlanbeskrivningChanged?: (next: PlanbeskrivningUiState | null) => void;
}

const FORBIDDEN_NGP_TOKEN_RE = /(?:^|[_-])(illustration|byggratt|gk_)/i;
const AI_DISABLED = typeof __PLANKAN_DISABLE_AI__ !== 'undefined' && __PLANKAN_DISABLE_AI__;

/**
 * Defense-in-depth invariant: guarantees that `detaljplan_ngp_v4.geojson` never contains
 * `illustration_*`, `byggratt_3d`, or `gk_*` features.
 */
export function assertLegalOnlyNgpCollection<
  T extends {
    readonly features: ReadonlyArray<{
      readonly id?: string;
      readonly properties?: Record<string, unknown>;
    }>;
  },
>(ngp: T): T {
  for (const feat of ngp.features) {
    const id = String(feat.id ?? '');
    const objTyp = String(feat.properties?.objekt_typ ?? '');
    const objTypLow = objTyp.toLowerCase();
    if (
      FORBIDDEN_NGP_TOKEN_RE.test(id) ||
      FORBIDDEN_NGP_TOKEN_RE.test(objTyp) ||
      objTypLow.includes('illustration') ||
      objTypLow.includes('byggratt')
    ) {
      throw new Error(
        `Otillåtet icke-juridiskt objekt upptäcktes i NGP v4.1-export (${objTyp || id}).`,
      );
    }
  }
  return ngp;
}

function navigateToStep(stepNum: 1 | 2 | 3 | 4, cb?: () => void): void {
  if (cb) {
    cb();
    return;
  }
  if (typeof document !== 'undefined') {
    document.querySelector<HTMLButtonElement>(`.pv-step-btn[data-step="${stepNum}"]`)?.click();
  }
}

function makeShortcutBtn(
  label: string,
  testId: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pv-btn pv-btn-sm';
  btn.setAttribute('data-testid', testId);
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

// Session-only memory state: AI key is NEVER persisted to draftStore, localStorage, sessionStorage, or exports.
let sessionAiEndpoint = '';
let sessionAiModel = '';
let sessionAiApiKey = '';

// In-memory UI persistence across step re-renders when host has not wired planbeskrivningState yet
let fallbackPbCache: { planKey: string; state: PlanbeskrivningUiState | null } | null = null;
let sessionAttachmentState: Required<DeliveryAttachmentSelection> = {
  sections: false,
  illustrationStudio: false,
  keyFigures: false,
  dxf: false,
  samradsvy: false,
  planbeskrivning: false,
};

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '16');
  el.setAttribute('height', '16');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function sanitizeBaseName(raw: string | null | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/\.(gpkg|geojson|pdf|png|zip|docx|dxf|html)$/i, '')
    .trim()
    .replace(/[^\w\-åäöÅÄÖ]+/g, '_');
  return cleaned || fallback;
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'sektion';
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Pure TypeScript SHA-256 so manifest checksums work identically offline & on file://.
 */
export function sha256Hex(bytes: Uint8Array): string {
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 8) >> 6) * 64 + 64;
  const padded = new Uint8Array(padLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  view.setUint32(padLen - 8, hi, false);
  view.setUint32(padLen - 4, lo, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + k[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let hex = '';
  for (let i = 0; i < 8; i++) {
    hex += h[i].toString(16).padStart(8, '0');
  }
  return hex;
}

export function buildPurePlanGpkgDoc(planDoc: GpkgDocument): GpkgDocument {
  const crs = getDocumentCrsString(planDoc) || 'EPSG:3011';
  const layers = gpkgLayersToEngineLayers(planDoc.layers);
  return syncEngineLayersToGpkgDoc(null, layers, crs);
}

function computeKeyFiguresForState(
  state: Pick<Step5State, 'grundkartaDoc' | 'grundkartaLayers'>,
  project: PlanProject,
): PlanKeyFiguresReport {
  const gkDoc = state.grundkartaDoc ?? null;
  const gkFastighetsgranser = [
    ...(gkDoc?.layers.gk_fastighetsgranser
      ? getCachedEngineFeaturesForGpkgLayer(gkDoc.layers.gk_fastighetsgranser)
      : []),
  ];
  const gkFastighetstexter = gkDoc?.layers.gk_fastighetstexter
    ? getCachedEngineFeaturesForGpkgLayer(gkDoc.layers.gk_fastighetstexter)
    : [];
  const gkOvrigtText = gkDoc?.layers.gk_ovrigt
    ? getCachedEngineFeaturesForGpkgLayer(gkDoc.layers.gk_ovrigt)
    : [];
  const gkHojdkurvor = gkDoc?.layers.gk_hojdkurvor
    ? getCachedEngineFeaturesForGpkgLayer(gkDoc.layers.gk_hojdkurvor)
    : [];

  // Include filtered CAD underlay text if any
  for (const ls of state.grundkartaLayers) {
    if (!ls.isCadUnderlay || !gkDoc) continue;
    const raw = gkDoc.layers[ls.tableName];
    if (!raw) continue;
    const feats = getFilteredGkSublayerFeatures(
      getCachedEngineFeaturesForGpkgLayer(raw),
      ls.sourceDxfLayer,
    );
    if (ls.tableName === 'gk_fastighetsgranser') gkFastighetsgranser.push(...feats);
  }

  return computePlanKeyFigures(project.layers, {
    adjacentBufferM: 25,
    gkFastighetsgranser,
    gkFastighetstexter,
    gkOvrigtText,
    gkHojdkurvor,
  });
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

function computeSectionProfilesForState(
  state: Pick<Step5State, 'sectionLines' | 'sheetConfig' | 'solstudieOverrides'>,
  project: PlanProject,
  gkItems: readonly GrundkartaLayerRenderItem[],
): SectionProfile[] {
  const lines = state.sectionLines ?? [];
  if (lines.length === 0) return [];
  const gkInput = buildSectionGrundkartaInput(gkItems, project);
  return lines.map((line) =>
    computeSectionProfile(project, line, gkInput, {
      profileId: state.sheetConfig.profileId,
      shadowOverrides: {
        defaultExistingHeightM: state.solstudieOverrides.defaultExistingHeightM,
        buildingHeightById: state.solstudieOverrides.buildingHeightById,
        demolishedBuildingIds: state.solstudieOverrides.demolishedBuildingIds,
      },
    }),
  );
}

function getFramelessStudioDoc(
  state: Pick<Step5State, 'illustrationStudio' | 'illustrationStyleId'>,
  plannamn: string | null | undefined,
): IllustrationStudioDocument {
  const base = state.illustrationStudio ?? createDefaultStudioDocument(plannamn ?? undefined);
  return {
    ...base,
    layoutMode: 'frameless',
    studioStyleId: state.illustrationStudio?.studioStyleId ?? state.illustrationStyleId ?? base.studioStyleId,
  };
}

function resolveEnvelopeForState(project: PlanProject): Envelope3DResult {
  if (project.layers.byggratt_3d.length > 0) {
    const feats = project.layers.byggratt_3d as Envelope3DResult['features'];
    let totalFootprintM2 = 0;
    let totalVolumeM3 = 0;
    for (const f of feats) {
      const pt = String(f.properties.part_type ?? 'facade');
      if (pt !== 'facade' && pt !== 'korsmark_accessory') continue;
      const area = Number(f.properties.footprint_area_m2 ?? 0);
      const ext = Number(f.properties.extrusion_m ?? 0);
      if (Number.isFinite(area) && area > 0) {
        totalFootprintM2 += area;
        if (Number.isFinite(ext) && ext > 0) totalVolumeM3 += area * ext;
      }
    }
    return {
      features: feats,
      featureCount: feats.length,
      totalFootprintM2: Math.round(totalFootprintM2 * 100) / 100,
      totalVolumeM3: Math.round(totalVolumeM3 * 100) / 100,
    };
  }
  return build3dEnvelope(project.layers);
}

export function buildNgpManifestPayload(args: {
  readonly metadata: PlanMetadata | null;
  readonly readiness: NgpReadinessReport | null;
  readonly entries: ReadonlyArray<readonly [string, Uint8Array]>;
}): Record<string, unknown> {
  const filesMap: Record<string, { readonly sha256: string; readonly size_bytes: number }> = {};
  const sorted = [...args.entries].sort(([a], [b]) => a.localeCompare(b));
  for (const [path, bytes] of sorted) {
    if (path === 'ngp_manifest.json') continue;
    filesMap[path] = {
      sha256: sha256Hex(bytes),
      size_bytes: bytes.byteLength,
    };
  }

  const planmetadata: Record<string, unknown> = {
    ...(args.metadata ?? {}),
    kalla: CATALOG_ATTRIBUTION,
  };

  const r = args.readiness;
  const status = r ? r.status : 'INCOMPLETE';
  const readinessSummary: Record<string, unknown> = r
    ? {
        status: r.status,
        plankarta_valid: r.plankartaValid,
        plankarta_error_count: r.plankartaErrorCount,
        missing_mandatory_themes: [...r.missingMandatoryThemes],
        unmotivated_provisions_count: r.unmotivatedProvisions.length,
        unmatched_planbeskrivning_refs_count: r.unmatchedPlanbeskrivningRefs.length,
        metadata_mismatches_count: r.metadataMismatches.length,
        coverage_ratio: r.coverageRatio,
        error_count: r.issues.filter((i) => i.severity === 'ERROR').length,
        warning_count: r.issues.filter((i) => i.severity === 'WARNING').length,
      }
    : {};

  return {
    manifest_version: '1.0',
    generated_at_utc: new Date().toISOString(),
    status,
    kalla: CATALOG_ATTRIBUTION,
    planmetadata,
    readiness: readinessSummary,
    files: filesMap,
  };
}

export async function buildDeliveryZipBytes(
  state: Step5State,
  attachmentsOverride?: DeliveryAttachmentSelection,
): Promise<{
  readonly zipBytes: Uint8Array;
  readonly manifestJson: string;
  readonly ngpGeoJson: string;
  readonly report: ValidationReport;
}> {
  if (!state.planDoc) {
    throw new Error('Ingen detaljplan öppen att paketera.');
  }

  const att = attachmentsOverride ?? state.attachments ?? {};
  const encoder = new TextEncoder();
  const purePlanDoc = buildPurePlanGpkgDoc(state.planDoc);
  const gpkgBytes = await exportGpkg(purePlanDoc);

  const { project, metadata } = buildPlanProjectForSheet(purePlanDoc);
  if (project.layers.planomrade.length === 0 && project.layers.anvandningsomrade.length === 0) {
    throw new Error(
      'Kan inte skapa leveranspaket (.zip): planen saknar ritat planområde och användningsområden. Rita planen i Rita plan först.',
    );
  }
  const gkItems = buildGrundkartaItemsForSheet(
    state.grundkartaDoc ?? null,
    state.grundkartaLayers,
  );
  const effectiveCrs = state.crs ?? project.crs;
  const report = validateDetaljplan(
    project.layers,
    effectiveCrs,
    state.planFileName ?? 'detaljplan.gpkg',
  );

  const ngpObj = assertLegalOnlyNgpCollection(
    exportDetaljplanNgpV4(project.layers, metadata, {
      sourceCrs: project.crs,
    }),
  );
  const ngpGeoJson = JSON.stringify(ngpObj, null, 2);
  const ngpBytes = encoder.encode(ngpGeoJson);

  const model = createSbkSheetModel(project, state.sheetConfig, state.displayOptions);
  const plankartaPdfBytes = await exportPlankartaPdfBytes(model, project, gkItems, {
    labelPositions: state.labelPositions,
  });

  const entries: Array<readonly [string, Uint8Array]> = [
    ['detaljplan.gpkg', gpkgBytes],
    ['detaljplan_ngp_v4.geojson', ngpBytes],
    ['plankarta.pdf', plankartaPdfBytes],
  ];

  // Optional attachments (strictly opt-in so default ZIP preserves exact 4-entry contract)
  if (att.sections) {
    const profiles = computeSectionProfilesForState(state, project, gkItems);
    const secPageFormat: PageFormat = state.sheetConfig.pageFormat === 'A4' ? 'A4' : 'A3';
    for (const profile of profiles) {
      const slug = sanitizeSlug(profile.line.label);
      const secPdf = await exportSectionPdfBytes(profile, project, {
        mode: profile.mode,
        verticalScale: profile.verticalScale,
        pageFormat: secPageFormat,
        orientation: 'landscape',
        profileId: state.sheetConfig.profileId,
        showLegend: true,
        showKeymap: true,
      });
      const secSvg = exportSectionSvg(profile, {
        mode: profile.mode,
        verticalScale: profile.verticalScale,
        project,
        pageFormat: secPageFormat,
        orientation: 'landscape',
        profileId: state.sheetConfig.profileId,
        showLegend: true,
        showKeymap: true,
      });
      entries.push([`sektion_${slug}.pdf`, secPdf]);
      entries.push([`sektion_${slug}.svg`, encoder.encode(secSvg)]);
    }
  }

  if (att.illustrationStudio) {
    const studioDoc = getFramelessStudioDoc(state, metadata?.plannamn);
    const illStyleId = studioDoc.studioStyleId;
    const illPdf = await exportIllustrationsplanPdfBytes(
      project,
      gkItems,
      state.sheetConfig,
      illStyleId,
      state.displayOptions,
      studioDoc,
    );
    const illSvg = exportIllustrationsplanSvgString(
      project,
      gkItems,
      state.sheetConfig,
      illStyleId,
      state.displayOptions,
      studioDoc,
    );
    entries.push(['illustrationsplan_studio.pdf', illPdf]);
    entries.push(['illustrationsplan_studio.svg', encoder.encode(illSvg)]);
    if (typeof document !== 'undefined') {
      const illPng = renderIllustrationsplanPngDataUrl(
        project,
        gkItems,
        state.sheetConfig,
        illStyleId,
        2.5,
        state.displayOptions,
        studioDoc,
      );
      entries.push(['illustrationsplan_studio.png', dataUrlToBytes(illPng.dataUrl)]);
    }
  }

  const needsKeyFigures = Boolean(att.keyFigures || att.samradsvy);
  const keyFigures = needsKeyFigures ? computeKeyFiguresForState(state, project) : null;

  if (att.keyFigures && keyFigures) {
    entries.push(['nyckeltal.csv', encoder.encode(formatKeyFiguresCsv(keyFigures))]);
    entries.push(['nyckeltal.json', encoder.encode(JSON.stringify(keyFigures, null, 2))]);
  }

  if (att.dxf) {
    const dxfString = exportPlanToDxfString(project.layers, metadata, {
      profileId: state.sheetConfig.profileId,
      include3dEnvelope: true,
      includeIllustrations: false,
    });
    entries.push(['plankarta.dxf', encoder.encode(dxfString)]);
  }

  if (att.samradsvy && keyFigures) {
    const envelope = resolveEnvelopeForState(project);
    const studioDoc = getFramelessStudioDoc(state, metadata?.plannamn);
    const sectionProfiles = computeSectionProfilesForState(state, project, gkItems);
    const existingBuildings = extractGkBuildingFeatures(gkItems, project.layers);
    const samradHtml = buildSamradsvyHtml({
      project,
      profileId: state.sheetConfig.profileId,
      keyFigures,
      envelope,
      illustrationStyleId: state.illustrationStyleId,
      studioDoc,
      sectionProfiles,
      planbeskrivningSections: state.planbeskrivningState?.sections,
      existingBuildings,
    });
    entries.push(['samradsvy.html', encoder.encode(samradHtml)]);
  }

  if (att.planbeskrivning) {
    const catalog = BoverketCatalog.load();
    const pbState = state.planbeskrivningState;
    const pbSections = pbState?.sections ?? [];
    const readiness = validateNgpReadiness(project.layers, metadata, pbSections, catalog, {
      docMeta: pbState?.docMeta ?? undefined,
      crs: effectiveCrs,
    });

    if (pbSections.length > 0) {
      const docxBytes = pbState?.sourceDocxBytes
        ? writeTaggedDocx(pbState.sourceDocxBytes, pbSections, metadata, {
            reorganizeToStandard: false,
          })
        : buildPlanbeskrivningDraftDocxBytes(pbSections, metadata);
      entries.push(['planbeskrivning_taggad.docx', docxBytes]);

      const ngpV2 = exportPlanbeskrivningNgpV2(pbSections, metadata, {
        catalog,
        docMeta: pbState?.docMeta ?? undefined,
      });
      entries.push(['planbeskrivning_ngp_v2.json', encoder.encode(JSON.stringify(ngpV2, null, 2))]);
    }

    entries.push(['korsvalidering_ngp.md', encoder.encode(formatCrossValidationMarkdown(readiness))]);
    entries.push(['korsvalidering_ngp.json', encoder.encode(JSON.stringify(readiness, null, 2))]);

    const ngpManifest = buildNgpManifestPayload({
      metadata,
      readiness,
      entries,
    });
    entries.push(['ngp_manifest.json', encoder.encode(JSON.stringify(ngpManifest, null, 2))]);
  }

  const manifestFiles = entries.map(([path, bytes]) => ({
    path,
    bytes: bytes.byteLength,
    sha256: sha256Hex(bytes),
  }));

  const manifest = buildDeliveryManifest(
    metadata,
    project.crs,
    {
      isValid: report.is_valid,
      errorCount: report.error_count,
      warningCount: report.warning_count,
    },
    manifestFiles,
  );
  const manifestJson = JSON.stringify(manifest, null, 2);
  const manifestBytes = encoder.encode(manifestJson);

  const zipRecord: Record<string, Uint8Array> = {};
  for (const [path, bytes] of entries) {
    zipRecord[path] = bytes;
  }
  zipRecord['manifest.json'] = manifestBytes;

  const zipBytes = zipSync(zipRecord, { level: 6 });

  return { zipBytes, manifestJson, ngpGeoJson, report };
}

function provisionDisplayLabel(prov: ActivePlanProvision): string {
  const code = prov.beteckning || prov.symbolTyp || prov.bestammelsekod || prov.kategori || 'Bestämmelse';
  const shortForm =
    prov.formulering.length > 56 ? `${prov.formulering.slice(0, 56)}…` : prov.formulering;
  return `${code} — ${shortForm}`;
}

function mountStep6Backdrop(
  stageEl: HTMLElement,
  planLayers: PlanLayersMap | null,
  gkItems: readonly GrundkartaLayerRenderItem[],
  profileId: string,
): () => void {
  if (!planLayers && gkItems.length === 0) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'pv-step6-backdrop');
    svg.setAttribute('viewBox', '0 0 1440 900');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    svg.setAttribute('aria-hidden', 'true');
    const paths: Array<{ d: string; fill?: string; stroke?: string; sw?: string }> = [
      { d: 'M0 0h1440v900H0z', fill: '#F8F9FA' },
      { d: 'M120 140l380-40 240 220-340 160z', fill: '#F1F3F5', stroke: '#CBD5E1', sw: '1.2' },
      { d: 'M520 100l420-30 180 280-360 120z', fill: '#ECEFF2', stroke: '#CBD5E1', sw: '1.2' },
      { d: 'M400 480l360-140 310 240-390 190z', fill: '#E8ECEF', stroke: '#CBD5E1', sw: '1.2' },
      { d: 'M40 420l340-120M780 60l190 780M240 820l980-340', stroke: '#CBD5E1', sw: '1' },
    ];
    for (const p of paths) {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      el.setAttribute('d', p.d);
      if (p.fill) el.setAttribute('fill', p.fill);
      else el.setAttribute('fill', 'none');
      if (p.stroke) el.setAttribute('stroke', p.stroke);
      if (p.sw) el.setAttribute('stroke-width', p.sw);
      svg.appendChild(el);
    }
    stageEl.appendChild(svg);
    return () => {};
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'pv-step6-backdrop';
  canvas.setAttribute('aria-hidden', 'true');
  stageEl.appendChild(canvas);

  let rafId = 0;
  let destroyed = false;
  const CSS_PX_PER_MM = 96.0 / 25.4;

  const draw = (): void => {
    if (destroyed) return;
    const rect = stageEl.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || window.innerWidth || 1200));
    const cssH = Math.max(240, Math.round(rect.height || window.innerHeight || 800));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#F8F9FA';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.restore();

    const wMm = cssW / CSS_PX_PER_MM;
    const hMm = cssH / CSS_PX_PER_MM;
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
    const effectivePlan = planLayers ?? emptyLayers;
    const planBounds = computePlanBounds(effectivePlan);
    const gkBounds =
      !planBounds && gkItems.length > 0
        ? computeRobustGrundkartaBounds(gkItems)?.bounds ?? null
        : null;
    const bounds = planBounds ?? gkBounds;

    let centerE = 142400;
    let centerN = 6582400;
    let scale = 1000;
    if (bounds) {
      centerE = 0.5 * (bounds[0] + bounds[2]);
      centerN = 0.5 * (bounds[1] + bounds[3]);
      scale = chooseBestScale(
        Math.max(20, bounds[2] - bounds[0]),
        Math.max(20, bounds[3] - bounds[1]),
        wMm * 0.52,
        hMm * 0.62,
      );
    }

    const vp: MapViewport = {
      boxMm: [0, 0, wMm, hMm],
      centerE,
      centerN,
      scale,
      originE: centerE,
      originN: centerN,
      fs: 0.9,
    };

    const painter = new CanvasBackend(ctx, CSS_PX_PER_MM * dpr);
    renderMapToPainter(
      painter,
      {
        planLayers: effectivePlan,
        grundkartaLayers: gkItems,
        profileId,
        showGrid: false,
        showGridLabels: false,
        showPlanLabels: true,
        showGrundkartaLabels: false,
        skipBackground: true,
      },
      vp,
    );
  };

  const scheduleDraw = (): void => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      draw();
    });
  };

  const ro = new ResizeObserver(() => scheduleDraw());
  ro.observe(stageEl);
  scheduleDraw();

  return () => {
    destroyed = true;
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    ro.disconnect();
  };
}

export function renderStep5Leverera(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step5State,
  callbacks: Step5Callbacks,
): () => void {
  railEl.replaceChildren();
  railEl.classList.remove('pv-tool-rail-wide');
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  let disposed = false;

  const gkItems = buildGrundkartaItemsForSheet(
    state.grundkartaDoc ?? null,
    state.grundkartaLayers,
  );

  if (!state.planDoc) {
    const cleanupBackdrop = mountStep6Backdrop(stageEl, null, gkItems, state.sheetConfig.profileId);
    const dualGrid = document.createElement('div');
    dualGrid.className = 'pv-dual-grid';

    const leftCard = document.createElement('section');
    leftCard.className = 'pv-glass-card pv-step5-card';
    leftCard.style.overflowY = 'auto';
    if (state.feedback) {
      const banner = document.createElement('div');
      banner.className =
        state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
      banner.setAttribute('data-testid', 'step5-feedback');
      banner.textContent = state.feedback.message;
      leftCard.appendChild(banner);
    }
    const title = document.createElement('h2');
    title.className = 'pv-card-title';
    title.textContent = I18N_SV.step5.title;
    const msg = document.createElement('p');
    msg.className = 'pv-muted';
    msg.textContent = I18N_SV.step5.noProjectWarning;
    const emptyActions = document.createElement('div');
    emptyActions.className = 'pv-btn-row pv-mt-sm';
    emptyActions.append(
      makeShortcutBtn('Öppna Underlag →', 'step5-shortcut-underlag', () =>
        navigateToStep(1, callbacks.onGoToUnderlag),
      ),
      makeShortcutBtn('Öppna Rita plan →', 'step5-shortcut-rita', () =>
        navigateToStep(3, callbacks.onGoToRita),
      ),
    );
    leftCard.append(title, msg, emptyActions);

    const pbEmpty = document.createElement('section');
    pbEmpty.className = 'pv-glass-card pv-pb-panel';
    pbEmpty.setAttribute('data-testid', 'pb-panel');
    const pbTitle = document.createElement('h2');
    pbTitle.className = 'pv-card-title';
    pbTitle.textContent = I18N_SV.step5.planbeskrivning.heading;
    const pbMsg = document.createElement('p');
    pbMsg.className = 'pv-muted';
    pbMsg.textContent = I18N_SV.step5.noProjectWarning;
    pbEmpty.append(pbTitle, pbMsg);

    dualGrid.append(leftCard, pbEmpty);
    stageEl.appendChild(dualGrid);
    return () => {
      disposed = true;
      cleanupBackdrop();
    };
  }

  const { project, metadata } = buildPlanProjectForSheet(state.planDoc);
  const cleanupBackdrop = mountStep6Backdrop(
    stageEl,
    project.layers,
    gkItems,
    state.sheetConfig.profileId,
  );

  const dualGrid = document.createElement('div');
  dualGrid.className = 'pv-dual-grid';

  // Left Card: Leveranspaket & Exporter
  const leftCard = document.createElement('section');
  leftCard.className = 'pv-glass-card pv-step5-card';
  leftCard.style.overflowY = 'auto';

  const effectiveCrs = state.crs ?? project.crs;
  const report = validateDetaljplan(
    project.layers,
    effectiveCrs,
    state.planFileName ?? 'detaljplan.gpkg',
  );
  const baseName = sanitizeBaseName(metadata?.plannamn ?? state.planFileName, 'detaljplan');
  const pureTableCount = Object.keys(state.planDoc.layers).filter((k) => k in LAYER_SPECS).length;
  const gkInPlanCount = Object.keys(state.planDoc.layers).filter((k) => k.startsWith('gk_')).length;

  const hasPlanGeometry =
    project.layers.planomrade.length > 0 || project.layers.anvandningsomrade.length > 0;
  const hasAnyLegalFeature =
    hasPlanGeometry ||
    project.layers.egenskapsomrade.length > 0 ||
    project.layers.egenskapslinje.length > 0 ||
    project.layers.egenskapspunkt.length > 0 ||
    project.layers.administrativ_bestammelse.length > 0;

  const ensurePlanGeometry = (exportLabel: string): void => {
    if (!hasPlanGeometry) {
      throw new Error(
        `Kan inte exportera ${exportLabel}: planen saknar ritat planområde och användningsområden. Öppna Rita plan för att rita planen först.`,
      );
    }
  };

  const catalog = BoverketCatalog.load();
  const taxonomy = getBfs20208Taxonomy();
  const activeProvisions = extractActivePlanProvisions(project.layers, catalog);
  const planCacheKey = `${metadata?.plan_uuid ?? state.planFileName ?? 'plan'}`;

  let currentPbState: PlanbeskrivningUiState | null =
    state.planbeskrivningState !== undefined
      ? state.planbeskrivningState
      : fallbackPbCache && fallbackPbCache.planKey === planCacheKey
        ? fallbackPbCache.state
        : null;

  const currentAttachments: {
    sections: boolean;
    illustrationStudio: boolean;
    keyFigures: boolean;
    dxf: boolean;
    samradsvy: boolean;
    planbeskrivning: boolean;
  } = {
    sections: state.attachments?.sections ?? sessionAttachmentState.sections,
    illustrationStudio:
      state.attachments?.illustrationStudio ?? sessionAttachmentState.illustrationStudio,
    keyFigures: state.attachments?.keyFigures ?? sessionAttachmentState.keyFigures,
    dxf: state.attachments?.dxf ?? sessionAttachmentState.dxf,
    samradsvy: state.attachments?.samradsvy ?? sessionAttachmentState.samradsvy,
    planbeskrivning:
      state.attachments?.planbeskrivning ?? sessionAttachmentState.planbeskrivning,
  };

  const syncAttachmentPref = (): void => {
    sessionAttachmentState = { ...currentAttachments };
  };

  const updatePbState = (next: PlanbeskrivningUiState | null): void => {
    currentPbState = next;
    if (state.planbeskrivningState === undefined) {
      fallbackPbCache = { planKey: planCacheKey, state: next };
    }
    callbacks.onPlanbeskrivningChanged?.(next);
  };

  const computeReadiness = (pb: PlanbeskrivningUiState | null): NgpReadinessReport | null => {
    if (!pb) return null;
    return validateNgpReadiness(project.layers, metadata, pb.sections, catalog, {
      docMeta: pb.docMeta ?? undefined,
      crs: effectiveCrs,
      taxonomy,
    });
  };

  // Recompute readiness immediately against current planDoc/metadata when returning to Leverera
  if (currentPbState) {
    const prevReadiness = currentPbState.readinessReport;
    const freshReadiness = computeReadiness(currentPbState);
    currentPbState = {
      ...currentPbState,
      readinessReport: freshReadiness,
    };
    if (state.planbeskrivningState === undefined) {
      fallbackPbCache = { planKey: planCacheKey, state: currentPbState };
    } else if (
      prevReadiness &&
      freshReadiness &&
      (prevReadiness.status !== freshReadiness.status ||
        prevReadiness.coverageRatio !== freshReadiness.coverageRatio ||
        prevReadiness.plankartaErrorCount !== freshReadiness.plankartaErrorCount ||
        prevReadiness.unmotivatedProvisions.length !== freshReadiness.unmotivatedProvisions.length ||
        prevReadiness.unmatchedPlanbeskrivningRefs.length !==
          freshReadiness.unmatchedPlanbeskrivningRefs.length ||
        prevReadiness.metadataMismatches.length !== freshReadiness.metadataMismatches.length)
    ) {
      callbacks.onPlanbeskrivningChanged?.(currentPbState);
    }
  }

  // Left Card Header + Readiness
  const readinessCard = document.createElement('div');
  readinessCard.className = 'pv-step5-actions';
  readinessCard.setAttribute('data-testid', 'step5-readiness-card');

  const readyHeader = document.createElement('div');
  readyHeader.className = 'pv-step5-ready-header';

  const headerTitleGroup = document.createElement('div');
  headerTitleGroup.className = 'pv-map-toolbar-group';
  const headerTitle = document.createElement('h2');
  headerTitle.className = 'pv-card-title';
  headerTitle.textContent = 'Leveranspaket & Exporter';
  const zipTag = document.createElement('span');
  zipTag.className = 'pv-pb-badge';
  zipTag.textContent = 'leveranspaket.zip';
  headerTitleGroup.append(headerTitle, zipTag);

  const statusPill = document.createElement('div');
  statusPill.className =
    report.error_count === 0 ? 'pv-pill pv-pill-ok' : 'pv-pill pv-pill-err';
  statusPill.setAttribute('data-testid', 'step5-readiness-badge');
  statusPill.append(
    makeIcon(report.error_count === 0 ? CheckCircle2 : TriangleAlert),
    document.createTextNode(
      report.error_count === 0
        ? I18N_SV.step5.readyOk
        : `${I18N_SV.step5.readyBlockedPrefix}${report.error_count} fel`,
    ),
  );

  readyHeader.append(headerTitleGroup, statusPill);
  readinessCard.appendChild(readyHeader);

  if (state.feedback) {
    const banner = document.createElement('div');
    banner.className =
      state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
    banner.setAttribute('data-testid', 'step5-feedback');
    banner.textContent = state.feedback.message;
    readinessCard.appendChild(banner);
  }

  const checksGrid = document.createElement('div');
  checksGrid.className = 'pv-step5-checks';

  const addCheckRow = (label: string, val: string, ok: boolean): void => {
    const row = document.createElement('div');
    row.className = 'pv-step5-check-row';
    const kEl = document.createElement('span');
    kEl.className = 'pv-muted';
    kEl.textContent = label;
    const vEl = document.createElement('span');
    vEl.className = ok ? 'pv-check-ok' : 'pv-check-warn';
    vEl.textContent = val;
    row.append(kEl, vEl);
    checksGrid.appendChild(row);
  };

  addCheckRow(
    'PBL & NGP v4.1-granskning',
    `${report.error_count} fel · ${report.warning_count} varningar`,
    report.error_count === 0,
  );
  addCheckRow(
    '1-till-1-synkronisering',
    report.summary.is_1to1_consistent ? 'Synkroniserad (1-till-1)' : 'Avvikelse i 1-till-1',
    report.summary.is_1to1_consistent,
  );
  addCheckRow(
    'Planlager (11 kanoniska)',
    `${pureTableCount}/11 tabeller · ${gkInPlanCount} gk_* i plan`,
    gkInPlanCount === 0,
  );
  addCheckRow(
    'Separat grundkarta',
    state.grundkartaDoc
      ? `${state.grundkartaFileName ?? 'grundkarta.gpkg'} (${state.grundkartaLayers.length} lager)`
      : 'Ingen grundkarta inläst (valfritt)',
    true,
  );
  if (!hasPlanGeometry) {
    addCheckRow(
      'Ritade planobjekt',
      'Saknar planområde och användningsområden',
      false,
    );
  }
  readinessCard.appendChild(checksGrid);

  if (report.error_count > 0 || !report.summary.is_1to1_consistent || !hasPlanGeometry) {
    const shortcutRow = document.createElement('div');
    shortcutRow.className = 'pv-btn-row';
    shortcutRow.setAttribute('data-testid', 'step5-blocking-shortcuts');

    if (report.error_count > 0 || !report.summary.is_1to1_consistent) {
      shortcutRow.appendChild(
        makeShortcutBtn('Öppna Granska →', 'step5-shortcut-granska', () =>
          callbacks.onGoToGranska(),
        ),
      );
    }

    const hasMetaOrCatalogIssue =
      !report.summary.is_1to1_consistent ||
      report.issues.some(
        (i) =>
          i.code === 'META_REQUIRED_FIELD' ||
          i.code === 'META_GENOMFORANDETID' ||
          i.code.startsWith('CATALOG_') ||
          i.code === 'PBL_FORM_MISMATCH' ||
          i.code === 'PROVISION_UNRESOLVED_PLACEHOLDER',
      );
    if (hasMetaOrCatalogIssue) {
      shortcutRow.appendChild(
        makeShortcutBtn('Teckenförklaring →', 'step5-shortcut-teckenforklaring', () =>
          navigateToStep(2, callbacks.onGoToTeckenforklaring),
        ),
      );
    }

    const hasGeomOrDrawIssue =
      !hasPlanGeometry ||
      report.issues.some(
        (i) =>
          i.code === 'META_MISSING_PLANOMRADE' ||
          i.code === 'GEOM_INVALID' ||
          i.code === 'HIERARCHY_OUTSIDE_PLANOMRADE' ||
          i.code === 'TOPOLOGY_GAP' ||
          i.code === 'TOPOLOGY_OVERLAP',
      );
    if (hasGeomOrDrawIssue) {
      shortcutRow.appendChild(
        makeShortcutBtn('Rita plan →', 'step5-shortcut-rita', () =>
          navigateToStep(3, callbacks.onGoToRita),
        ),
      );
    }

    readinessCard.appendChild(shortcutRow);
  }
  leftCard.appendChild(readinessCard);

  const runExport = async (
    btn: HTMLButtonElement,
    fn: () => Promise<string>,
  ): Promise<void> => {
    const prevNodes = Array.from(btn.childNodes);
    btn.disabled = true;
    btn.textContent = 'Exporterar…';
    try {
      const msg = await fn();
      if (!disposed) callbacks.onFeedback({ kind: 'ok', message: msg });
    } catch (err: unknown) {
      if (!disposed) {
        const raw = err instanceof Error ? err.message : String(err);
        const safe = AI_DISABLED ? raw : scrubApiKeyFromMessage(raw, sessionAiApiKey);
        callbacks.onFeedback({ kind: 'err', message: `Exportfel: ${safe}` });
      }
    } finally {
      if (!disposed) {
        btn.disabled = false;
        btn.replaceChildren(...prevNodes);
      }
    }
  };

  const withDownloadNote = (msg: string): string =>
    `${msg}${usesDownloadFallback() ? ' (sparad i Hämtade filer)' : ''}`;

  const makeActionBtn = (
    label: string,
    testId: string,
    primary: boolean,
    iconNode: Parameters<typeof createElement>[0],
    onClick: (btn: HTMLButtonElement) => Promise<string>,
    small = false,
  ): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = primary
      ? small
        ? 'pv-btn pv-btn-sm pv-btn-primary'
        : 'pv-btn pv-btn-primary'
      : small
        ? 'pv-btn pv-btn-sm'
        : 'pv-btn';
    btn.setAttribute('data-testid', testId);
    btn.append(makeIcon(iconNode), document.createTextNode(label));
    btn.addEventListener('click', () => {
      void runExport(btn, () => onClick(btn));
    });
    return btn;
  };

  // Group A: GeoPackage & NGP v4.1 + DXF + Selectable ZIP Attachments
  const groupData = document.createElement('div');
  groupData.className = 'pv-step5-actions';
  const titleData = document.createElement('h3');
  titleData.className = 'pv-panel-subheading';
  titleData.textContent = I18N_SV.step5.groupDataHeading;
  const descData = document.createElement('p');
  descData.className = 'pv-muted';
  descData.textContent =
    'Detaljplan (.gpkg) och NGP v4.1 GeoJSON exkluderar strikt illustration_*, byggratt_3d och gk_*.';
  const actionsData = document.createElement('div');
  actionsData.className = 'pv-export-group';

  const exportPlanBtn = makeActionBtn(
    'Spara detaljplan (.gpkg)',
    'export-plan-gpkg-btn',
    false,
    Database,
    async () => {
      if (!state.planDoc) throw new Error('Ingen plan öppen.');
      const pureDoc = buildPurePlanGpkgDoc(state.planDoc);
      const bytes = await exportGpkg(pureDoc);
      const fname = `${baseName}.gpkg`;
      const saved = await saveBinaryFile(bytes, fname, 'GeoPackage (.gpkg)', '.gpkg');
      if (saved) callbacks.onPlanSaved?.(fname, bytes);
      return saved ? withDownloadNote(`Detaljplan sparad: ${fname}`) : 'Sparande avbröts.';
    },
    true,
  );

  const exportGkBtn = makeActionBtn(
    'Spara grundkarta (.gpkg)',
    'export-grundkarta-gpkg-btn',
    false,
    Database,
    async () => {
      if (!state.grundkartaDoc) {
        throw new Error('Ingen grundkarta är inläst.');
      }
      const bytes = await exportGpkg(state.grundkartaDoc);
      const fname = sanitizeBaseName(state.grundkartaFileName, 'grundkarta') + '.gpkg';
      const saved = await saveBinaryFile(bytes, fname, 'GeoPackage (.gpkg)', '.gpkg');
      return saved ? withDownloadNote(`Grundkarta sparad: ${fname}`) : 'Sparande avbröts.';
    },
    true,
  );
  if (!state.grundkartaDoc) exportGkBtn.disabled = true;

  const exportNgpBtn = makeActionBtn(
    'Exportera NGP v4.1 (.geojson)',
    'export-ngp-btn',
    false,
    FileCode2,
    async () => {
      ensurePlanGeometry('NGP v4.1 GeoJSON');
      const ngp = assertLegalOnlyNgpCollection(
        exportDetaljplanNgpV4(project.layers, metadata, { sourceCrs: project.crs }),
      );
      const bytes = new TextEncoder().encode(JSON.stringify(ngp, null, 2));
      const fname = `${baseName}_ngp_v4.geojson`;
      const saved = await saveBinaryFile(bytes, fname, 'NGP v4.1 GeoJSON', '.geojson');
      if (!saved) return 'Export avbröts.';
      const warnNote =
        report.error_count > 0
          ? ` (Obs: ${report.error_count} granskningsfel återstår i Granska)`
          : '';
      return withDownloadNote(
        `NGP v4.1 GeoJSON exporterad (${ngp.features.length} objekt): ${fname}${warnNote}`,
      );
    },
    true,
  );

  const exportDxfBtn = makeActionBtn(
    I18N_SV.step5.exportDxfBtn,
    'export-dxf-btn',
    false,
    Compass,
    async () => {
      if (!hasAnyLegalFeature) {
        throw new Error(
          'Kan inte exportera AutoCAD DXF: planen saknar ritade objekt. Rita planområde eller bestämmelser i Rita plan först.',
        );
      }
      const dxfStr = exportPlanToDxfString(project.layers, metadata, {
        profileId: state.sheetConfig.profileId,
        include3dEnvelope: true,
        includeIllustrations: false,
      });
      const bytes = new TextEncoder().encode(dxfStr);
      const fname = `${baseName}_plankarta.dxf`;
      const saved = await saveBinaryFile(bytes, fname, 'AutoCAD DXF (.dxf)', '.dxf');
      return saved ? withDownloadNote(`AutoCAD DXF exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportZipBtn = makeActionBtn(
    'Skapa leveranspaket (.zip)',
    'export-delivery-zip-btn',
    true,
    Archive,
    async () => {
      ensurePlanGeometry('leveranspaket (.zip)');
      const stateForZip: Step5State = {
        ...state,
        planbeskrivningState: currentPbState,
      };
      const { zipBytes } = await buildDeliveryZipBytes(stateForZip, currentAttachments);
      const fname = `${baseName}_leveranspaket.zip`;
      const saved = await saveBinaryFile(zipBytes, fname, 'ZIP-leveranspaket', '.zip');
      if (!saved) return 'Export avbröts.';
      const notes: string[] = [];
      if (currentAttachments.sections && (state.sectionLines?.length ?? 0) === 0) {
        notes.push('inga snittlinjer ritade under Blad → Sektioner');
      }
      if (currentAttachments.planbeskrivning && (!currentPbState || currentPbState.sections.length === 0)) {
        notes.push('ingen planbeskrivning inläst (endast korsvalidering inkluderad)');
      }
      const noteSuffix = notes.length > 0 ? ` (Obs: ${notes.join('; ')})` : '';
      return withDownloadNote(`Leveranspaket skapat: ${fname}${noteSuffix}`);
    },
  );
  exportZipBtn.classList.add('pv-btn-full');

  actionsData.append(exportPlanBtn, exportNgpBtn, exportDxfBtn, exportGkBtn);

  // Selectable ZIP attachments checklist (unchecked by default)
  const attachHeading = document.createElement('h4');
  attachHeading.className = 'pv-panel-subheading';
  attachHeading.textContent = I18N_SV.step5.attachmentsHeading;

  const attachList = document.createElement('div');
  attachList.className = 'pv-attachment-list';
  attachList.style.display = 'grid';
  attachList.style.gridTemplateColumns = 'repeat(auto-fit, minmax(220px, 1fr))';
  attachList.style.gap = '6px';
  attachList.setAttribute('data-testid', 'zip-attachments-list');

  const attachDefs: ReadonlyArray<{
    key: keyof Required<DeliveryAttachmentSelection>;
    testId: string;
    label: string;
  }> = [
    { key: 'sections', testId: 'attach-sections', label: I18N_SV.step5.attachSectionsLabel },
    {
      key: 'illustrationStudio',
      testId: 'attach-illustration-studio',
      label: I18N_SV.step5.attachIllustrationStudioLabel,
    },
    { key: 'keyFigures', testId: 'attach-key-figures', label: I18N_SV.step5.attachKeyFiguresLabel },
    { key: 'dxf', testId: 'attach-dxf', label: I18N_SV.step5.attachDxfLabel },
    { key: 'samradsvy', testId: 'attach-samradsvy', label: I18N_SV.step5.attachSamradsvyLabel },
    {
      key: 'planbeskrivning',
      testId: 'attach-planbeskrivning',
      label: I18N_SV.step5.attachPlanbeskrivningLabel,
    },
  ];

  for (const def of attachDefs) {
    const lbl = document.createElement('label');
    lbl.className = 'pv-attachment-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = currentAttachments[def.key];
    cb.setAttribute('data-testid', def.testId);
    cb.addEventListener('change', () => {
      currentAttachments[def.key] = cb.checked;
      syncAttachmentPref();
    });
    lbl.append(cb, document.createTextNode(def.label));
    attachList.appendChild(lbl);
  }

  groupData.append(exportZipBtn, attachHeading, attachList, titleData, descData, actionsData);

  // Group B: Plankarta, Illustrationsplan-studio (kantfri) & Sektioner
  const groupSheets = document.createElement('div');
  groupSheets.className = 'pv-step5-actions';
  const titleSheets = document.createElement('h3');
  titleSheets.className = 'pv-panel-subheading';
  titleSheets.textContent = I18N_SV.step5.groupSheetsHeading;
  const descSheets = document.createElement('p');
  descSheets.className = 'pv-muted';
  const profileName = getProfile(state.sheetConfig.profileId).displayName;
  const illStyleLabel = getIllustrationStyle(state.illustrationStyleId).label;
  descSheets.textContent = `Bladformat: ${state.sheetConfig.pageFormat} · Kartstil: ${profileName} · Illustrationsstil: ${illStyleLabel}.`;
  const actionsSheets = document.createElement('div');
  actionsSheets.className = 'pv-export-group';

  const exportPlankartaPdfBtn = makeActionBtn(
    'Plankarta (PDF)',
    'export-plankarta-pdf-btn',
    false,
    FileDown,
    async () => {
      ensurePlanGeometry('Plankarta (PDF)');
      const model = createSbkSheetModel(project, state.sheetConfig, state.displayOptions);
      const bytes = await exportPlankartaPdfBytes(model, project, gkItems, {
        labelPositions: state.labelPositions,
      });
      const fname = `${baseName}_plankarta.pdf`;
      const saved = await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      return saved ? withDownloadNote(`Plankarta PDF exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportPlankartaPngBtn = makeActionBtn(
    'Plankarta (PNG)',
    'export-plankarta-png-btn',
    false,
    ImageIcon,
    async () => {
      ensurePlanGeometry('Plankarta (PNG)');
      const model = createSbkSheetModel(project, state.sheetConfig, state.displayOptions);
      const [pageWidthMm, pageHeightMm] = pageDimensionsMm(state.sheetConfig);
      const canvas = document.createElement('canvas');
      const pxPerMm = 150.0 / 25.4;
      canvas.width = Math.max(1, Math.round(pageWidthMm * pxPerMm));
      canvas.height = Math.max(1, Math.round(pageHeightMm * pxPerMm));
      renderSheetToCanvas(canvas, model, project, gkItems, pxPerMm, {
        labelPositions: state.labelPositions,
      });
      const bytes = dataUrlToBytes(canvas.toDataURL('image/png'));
      if (bytes.byteLength === 0) {
        throw new Error('Kunde inte rendera Plankarta (PNG).');
      }
      const fname = `${baseName}_plankarta.png`;
      const saved = await saveBinaryFile(bytes, fname, 'PNG-bild', '.png');
      return saved ? withDownloadNote(`Plankarta PNG exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportIllPdfBtn = makeActionBtn(
    'Illustrationsplan (PDF)',
    'export-illustration-pdf-btn',
    false,
    FileDown,
    async () => {
      ensurePlanGeometry('Illustrationsplan (PDF)');
      const bytes = await exportIllustrationsplanPdfBytes(
        project,
        gkItems,
        state.sheetConfig,
        state.illustrationStyleId,
        state.displayOptions,
      );
      const fname = `${baseName}_illustrationsplan.pdf`;
      const saved = await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      return saved ? withDownloadNote(`Illustrationsplan PDF exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportIllPngBtn = makeActionBtn(
    'Illustrationsplan (PNG)',
    'export-illustration-png-btn',
    false,
    ImageIcon,
    async () => {
      ensurePlanGeometry('Illustrationsplan (PNG)');
      const res = renderIllustrationsplanPngDataUrl(
        project,
        gkItems,
        state.sheetConfig,
        state.illustrationStyleId,
        2.5,
        state.displayOptions,
      );
      const bytes = dataUrlToBytes(res.dataUrl);
      if (bytes.byteLength === 0) {
        throw new Error('Kunde inte rendera Illustrationsplan (PNG).');
      }
      const fname = `${baseName}_illustrationsplan_${state.illustrationStyleId}.png`;
      const saved = await saveBinaryFile(bytes, fname, 'PNG-bild', '.png');
      return saved ? withDownloadNote(`Illustrationsplan PNG exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportIllStudioPdfBtn = makeActionBtn(
    I18N_SV.step5.exportIllStudioFramelessBtn,
    'export-ill-studio-pdf-btn',
    false,
    Layers,
    async () => {
      ensurePlanGeometry('Illustrationsplan-studio (PDF)');
      const studioDoc = getFramelessStudioDoc(state, metadata?.plannamn);
      const bytes = await exportIllustrationsplanPdfBytes(
        project,
        gkItems,
        state.sheetConfig,
        studioDoc.studioStyleId,
        state.displayOptions,
        studioDoc,
      );
      const fname = `${baseName}_illustrationsplan_studio.pdf`;
      const saved = await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      return saved
        ? withDownloadNote(`Illustrationsplan-studio (kantfri PDF) exporterad: ${fname}`)
        : 'Export avbröts.';
    },
    true,
  );

  const exportIllStudioSvgBtn = makeActionBtn(
    'Illustrationsplan-studio (kantfri SVG)',
    'export-ill-studio-svg-btn',
    false,
    FileCode2,
    async () => {
      ensurePlanGeometry('Illustrationsplan-studio (SVG)');
      const studioDoc = getFramelessStudioDoc(state, metadata?.plannamn);
      const svgStr = exportIllustrationsplanSvgString(
        project,
        gkItems,
        state.sheetConfig,
        studioDoc.studioStyleId,
        state.displayOptions,
        studioDoc,
      );
      const bytes = new TextEncoder().encode(svgStr);
      const fname = `${baseName}_illustrationsplan_studio.svg`;
      const saved = await saveBinaryFile(bytes, fname, 'SVG-vektorbild', '.svg');
      return saved
        ? withDownloadNote(`Illustrationsplan-studio (kantfri SVG) exporterad: ${fname}`)
        : 'Export avbröts.';
    },
    true,
  );

  const exportIllStudioPngBtn = makeActionBtn(
    'Illustrationsplan-studio (kantfri PNG)',
    'export-ill-studio-png-btn',
    false,
    ImageIcon,
    async () => {
      ensurePlanGeometry('Illustrationsplan-studio (PNG)');
      const studioDoc = getFramelessStudioDoc(state, metadata?.plannamn);
      const res = renderIllustrationsplanPngDataUrl(
        project,
        gkItems,
        state.sheetConfig,
        studioDoc.studioStyleId,
        2.5,
        state.displayOptions,
        studioDoc,
      );
      const bytes = dataUrlToBytes(res.dataUrl);
      if (bytes.byteLength === 0) {
        throw new Error('Kunde inte rendera Illustrationsplan-studio (PNG).');
      }
      const fname = `${baseName}_illustrationsplan_studio.png`;
      const saved = await saveBinaryFile(bytes, fname, 'PNG-bild', '.png');
      return saved
        ? withDownloadNote(`Illustrationsplan-studio (kantfri PNG) exporterad: ${fname}`)
        : 'Export avbröts.';
    },
    true,
  );

  const getActiveSectionProfile = (): SectionProfile | null => {
    const profiles = computeSectionProfilesForState(state, project, gkItems);
    if (profiles.length === 0) return null;
    if (state.activeSectionId) {
      const match = profiles.find((p) => p.line.id === state.activeSectionId);
      if (match) return match;
    }
    return profiles[0];
  };

  const exportSectionsPdfBtn = makeActionBtn(
    I18N_SV.step5.exportSectionsPdfBtn,
    'export-sections-pdf-btn',
    false,
    Scissors,
    async () => {
      ensurePlanGeometry('Sektioner (PDF)');
      const profile = getActiveSectionProfile();
      if (!profile) {
        throw new Error(
          'Ingen snittlinje finns ännu — rita en snittlinje under Blad → Sektioner för att exportera sektioner.',
        );
      }
      const secFmt: PageFormat = state.sheetConfig.pageFormat === 'A4' ? 'A4' : 'A3';
      const bytes = await exportSectionPdfBytes(profile, project, {
        mode: profile.mode,
        verticalScale: profile.verticalScale,
        pageFormat: secFmt,
        orientation: 'landscape',
        profileId: state.sheetConfig.profileId,
        showLegend: true,
        showKeymap: true,
      });
      const slug = sanitizeSlug(profile.line.label);
      const fname = `${baseName}_sektion_${slug}.pdf`;
      const saved = await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      return saved ? withDownloadNote(`Sektion PDF exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportSectionsSvgBtn = makeActionBtn(
    I18N_SV.step5.exportSectionsSvgBtn,
    'export-sections-svg-btn',
    false,
    Scissors,
    async () => {
      ensurePlanGeometry('Sektioner (SVG)');
      const profile = getActiveSectionProfile();
      if (!profile) {
        throw new Error(
          'Ingen snittlinje finns ännu — rita en snittlinje under Blad → Sektioner för att exportera sektioner.',
        );
      }
      const secFmt: PageFormat = state.sheetConfig.pageFormat === 'A4' ? 'A4' : 'A3';
      const svg = exportSectionSvg(profile, {
        mode: profile.mode,
        verticalScale: profile.verticalScale,
        project,
        pageFormat: secFmt,
        orientation: 'landscape',
        profileId: state.sheetConfig.profileId,
        showLegend: true,
        showKeymap: true,
      });
      const slug = sanitizeSlug(profile.line.label);
      const fname = `${baseName}_sektion_${slug}.svg`;
      const saved = await saveBinaryFile(new TextEncoder().encode(svg), fname, 'SVG-vektorbild', '.svg');
      return saved ? withDownloadNote(`Sektion SVG exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  actionsSheets.append(
    exportPlankartaPdfBtn,
    exportPlankartaPngBtn,
    exportIllPdfBtn,
    exportIllPngBtn,
    exportIllStudioPdfBtn,
    exportIllStudioSvgBtn,
    exportIllStudioPngBtn,
    exportSectionsPdfBtn,
    exportSectionsSvgBtn,
  );
  groupSheets.append(titleSheets, descSheets, actionsSheets);

  // Group C: 3D Volymstudie, Solstudie, Nyckeltal & Samrådsvy
  const groupStudies = document.createElement('div');
  groupStudies.className = 'pv-step5-actions';
  const titleStudies = document.createElement('h3');
  titleStudies.className = 'pv-panel-subheading';
  titleStudies.textContent = I18N_SV.step5.groupStudiesHeading;
  const descStudies = document.createElement('p');
  descStudies.className = 'pv-muted';
  const volStyleLabel = getVolumeStyle(state.volumeStyleId).label;
  descStudies.textContent = `Volymstil: ${volStyleLabel} · Solstudie: ${state.solstudieDates.length} datum × ${state.solstudieHours.length} klockslag.`;
  const actionsStudies = document.createElement('div');
  actionsStudies.className = 'pv-export-group';

  const exportVolPdfBtn = makeActionBtn(
    'Volymstudie (PDF)',
    'export-volume-pdf-btn',
    false,
    FileDown,
    async () => {
      ensurePlanGeometry('Volymstudie (PDF)');
      const volCfg: SheetLayoutConfig = {
        ...state.sheetConfig,
        pageFormat: (state.sheetConfig.pageFormat === 'B2' ? 'A3' : state.sheetConfig.pageFormat) as PageFormat,
        orientation: 'landscape',
      };
      const bytes = await exportVolymstudiePdfBytes(project, gkItems, volCfg, state.volumeStyleId);
      const fname = `${baseName}_volymstudie.pdf`;
      const saved = await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      return saved ? withDownloadNote(`Volymstudie PDF exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportVolPngBtn = makeActionBtn(
    'Volymstudie (3D PNG)',
    'export-volume-png-btn',
    false,
    ImageIcon,
    async () => {
      ensurePlanGeometry('Volymstudie (3D PNG)');
      const snap = renderVolumeSnapshot({
        planLayers: project.layers,
        grundkartaLayers: gkItems,
        profileId: state.sheetConfig.profileId,
        styleId: state.volumeStyleId,
      });
      const fname = `${baseName}_volymstudie_${state.volumeStyleId}.png`;
      const saved = await saveBinaryFile(snap.pngBytes, fname, 'PNG-bild', '.png');
      return saved ? withDownloadNote(`Volymstudie 3D PNG exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportObjBtn = makeActionBtn(
    'OBJ/MTL (volymer)',
    'export-volume-obj-btn',
    false,
    Box,
    async () => {
      const feats =
        project.layers.byggratt_3d.length > 0
          ? project.layers.byggratt_3d
          : build3dEnvelope(project.layers).features;
      if (feats.length === 0) {
        throw new Error(
          'Ingen 3D-byggrätt finns att exportera (planen saknar kvartersmark eller byggbar yta).',
        );
      }
      const res = buildVolumeObjMtl(feats, {
        styleId: state.volumeStyleId,
        profileId: state.sheetConfig.profileId,
      });
      const enc = new TextEncoder();
      const savedObj = await saveBinaryFile(enc.encode(res.obj), 'volymer.obj', 'Wavefront OBJ', '.obj');
      const savedMtl = await saveBinaryFile(enc.encode(res.mtl), 'volymer.mtl', 'Wavefront MTL', '.mtl');
      return savedObj || savedMtl
        ? withDownloadNote('Exporterade volymer.obj och volymer.mtl.')
        : 'Export avbröts.';
    },
    true,
  );

  const exportGeo3dBtn = makeActionBtn(
    '3D GeoJSON (byggratt_3d)',
    'export-byggratt-3d-btn',
    false,
    Box,
    async () => {
      const feats =
        project.layers.byggratt_3d.length > 0
          ? project.layers.byggratt_3d
          : build3dEnvelope(project.layers).features;
      if (feats.length === 0) {
        throw new Error(
          'Ingen 3D-byggrätt finns att exportera (planen saknar kvartersmark eller byggbar yta).',
        );
      }
      const fc = {
        type: 'FeatureCollection',
        crs: { type: 'name', properties: { name: project.crs } },
        features: feats,
      };
      const bytes = new TextEncoder().encode(JSON.stringify(fc, null, 2));
      const fname = 'byggratt_3d.geojson';
      const saved = await saveBinaryFile(bytes, fname, 'GeoJSON', '.geojson');
      return saved ? withDownloadNote(`3D GeoJSON exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportSolPdfBtn = makeActionBtn(
    'Solstudie (PDF)',
    'export-solstudie-pdf-btn',
    false,
    Sun,
    async () => {
      ensurePlanGeometry('Solstudie (PDF)');
      const solCfg: SheetLayoutConfig = {
        ...state.sheetConfig,
        pageFormat: (state.sheetConfig.pageFormat === 'B2' ? 'A3' : state.sheetConfig.pageFormat) as PageFormat,
        orientation: 'landscape',
      };
      const bytes = await exportSolstudiePdfBytes(project, gkItems, solCfg, {
        dates: state.solstudieDates,
        hours: state.solstudieHours,
        overrides: state.solstudieOverrides,
      });
      const fname = `${baseName}_solstudie.pdf`;
      const saved = await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      return saved ? withDownloadNote(`Solstudie PDF exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportKfCsvBtn = makeActionBtn(
    I18N_SV.step5.exportKeyFiguresCsvBtn,
    'export-key-figures-csv-btn',
    false,
    FileSpreadsheet,
    async () => {
      ensurePlanGeometry('nyckeltal (CSV)');
      const kf = computeKeyFiguresForState(state, project);
      const bytes = new TextEncoder().encode(`\uFEFF${formatKeyFiguresCsv(kf)}`);
      const fname = `${baseName}_nyckeltal.csv`;
      const saved = await saveBinaryFile(bytes, fname, 'CSV-tabell (.csv)', '.csv');
      return saved ? withDownloadNote(`Nyckeltal CSV exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportKfJsonBtn = makeActionBtn(
    I18N_SV.step5.exportKeyFiguresJsonBtn,
    'export-key-figures-json-btn',
    false,
    FileCode2,
    async () => {
      ensurePlanGeometry('nyckeltal (JSON)');
      const kf = computeKeyFiguresForState(state, project);
      const bytes = new TextEncoder().encode(JSON.stringify(kf, null, 2));
      const fname = `${baseName}_nyckeltal.json`;
      const saved = await saveBinaryFile(bytes, fname, 'JSON-data (.json)', '.json');
      return saved ? withDownloadNote(`Nyckeltal JSON exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  const exportSamradBtn = makeActionBtn(
    I18N_SV.step5.exportSamradsvyBtn,
    'export-samradsvy-btn',
    false,
    Layers,
    async () => {
      ensurePlanGeometry('Samrådsvy (samradsvy.html)');
      const kf = computeKeyFiguresForState(state, project);
      const envelope = resolveEnvelopeForState(project);
      const studioDoc = getFramelessStudioDoc(state, metadata?.plannamn);
      const sectionProfiles = computeSectionProfilesForState(state, project, gkItems);
      const existingBuildings = extractGkBuildingFeatures(gkItems, project.layers);
      const html = buildSamradsvyHtml({
        project,
        profileId: state.sheetConfig.profileId,
        keyFigures: kf,
        envelope,
        illustrationStyleId: state.illustrationStyleId,
        studioDoc,
        sectionProfiles,
        planbeskrivningSections: currentPbState?.sections,
        existingBuildings,
      });
      const bytes = new TextEncoder().encode(html);
      const fname = `${baseName}_samradsvy.html`;
      const saved = await saveBinaryFile(bytes, fname, 'HTML-dokument (.html)', '.html');
      return saved ? withDownloadNote(`Samrådsvy exporterad: ${fname}`) : 'Export avbröts.';
    },
    true,
  );

  actionsStudies.append(
    exportVolPdfBtn,
    exportVolPngBtn,
    exportObjBtn,
    exportGeo3dBtn,
    exportSolPdfBtn,
    exportKfCsvBtn,
    exportKfJsonBtn,
    exportSamradBtn,
  );
  groupStudies.append(titleStudies, descStudies, actionsStudies);

  // Leveranssammanfattning footer inside Left Card
  const summaryFooter = document.createElement('div');
  summaryFooter.className = 'pv-step5-actions';
  summaryFooter.style.borderTop = 'var(--border-subtle)';
  summaryFooter.style.paddingTop = '12px';

  const infoHead = document.createElement('h3');
  infoHead.className = 'pv-panel-subheading';
  infoHead.style.margin = '0';
  infoHead.textContent = 'Leveranssammanfattning';
  summaryFooter.appendChild(infoHead);

  const metaKv = document.createElement('div');
  metaKv.className = 'pv-kv-grid';
  const metaPairs: ReadonlyArray<readonly [string, string]> = [
    ['Plannamn', metadata?.plannamn ?? '—'],
    ['Kommun / Kod', `${metadata?.kommunnamn ?? '—'} (${metadata?.kommunkod ?? '—'})`],
    ['Diarienummer', metadata?.diarienummer ?? '—'],
    ['Koordinatsystem', `${project.crs} / ${metadata?.crs_hojd ?? 'RH 2000'}`],
    ['NGP-format', 'application/vnd.lm.detaljplan.v4+json'],
    ['Katalog', metadata?.katalog_release ?? '7 (20251201)'],
  ];
  for (const [k, v] of metaPairs) {
    const kEl = document.createElement('div');
    kEl.className = 'pv-kv-key';
    kEl.textContent = k;
    const vEl = document.createElement('div');
    vEl.className = 'pv-kv-val';
    vEl.textContent = v;
    metaKv.append(kEl, vEl);
  }
  summaryFooter.appendChild(metaKv);

  const zipNote = document.createElement('p');
  zipNote.className = 'pv-muted';
  zipNote.textContent =
    'Standardpaketet (.zip) innehåller detaljplan.gpkg, detaljplan_ngp_v4.geojson, plankarta.pdf och manifest.json (SHA-256). Valfria bilagor läggs till när du markerar dem.';

  const attrEl = document.createElement('p');
  attrEl.className = 'pv-attrib';
  attrEl.textContent = CATALOG_ATTRIBUTION;
  summaryFooter.append(zipNote, attrEl);

  if (usesDownloadFallback()) {
    const dlNote = document.createElement('p');
    dlNote.className = 'pv-muted';
    dlNote.textContent =
      'Direkt filväljare saknas i den här webbläsaren — sparade filer sparas i mappen Hämtade filer.';
    summaryFooter.appendChild(dlNote);
  }

  leftCard.append(groupData, groupSheets, groupStudies, summaryFooter);

  // Right Card: Planbeskrivning (BFS 2020:8 & NGP 2.0)
  const pbPanel = document.createElement('section');
  pbPanel.className = 'pv-glass-card pv-pb-panel';
  pbPanel.style.overflowY = 'auto';
  pbPanel.setAttribute('data-testid', 'pb-panel');

  const pbSv = I18N_SV.step5.planbeskrivning;
  const pbHeader = document.createElement('div');
  const pbTitle = document.createElement('h2');
  pbTitle.className = 'pv-card-title';
  pbTitle.textContent = 'Digital Planbeskrivning (BFS 2020:8)';
  const pbIntro = document.createElement('p');
  pbIntro.className = 'pv-muted';
  pbIntro.textContent = pbSv.intro;
  pbHeader.append(pbTitle, pbIntro);

  // Top action row: create draft, upload .docx, offline autotag
  const pbActions = document.createElement('div');
  pbActions.className = 'pv-export-group';

  const uploadLabel = document.createElement('label');
  uploadLabel.className = 'pv-btn pv-btn-sm';
  uploadLabel.append(makeIcon(Upload), document.createTextNode(pbSv.uploadDocxBtn));
  const uploadInput = document.createElement('input');
  uploadInput.type = 'file';
  uploadInput.accept = '.docx';
  uploadInput.setAttribute('data-testid', 'pb-upload-docx-input');
  uploadInput.style.position = 'absolute';
  uploadInput.style.width = '1px';
  uploadInput.style.height = '1px';
  uploadInput.style.opacity = '0';
  uploadInput.style.pointerEvents = 'none';
  uploadLabel.style.position = 'relative';
  uploadLabel.appendChild(uploadInput);

  const createDraftBtn = document.createElement('button');
  createDraftBtn.type = 'button';
  createDraftBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
  createDraftBtn.setAttribute('data-testid', 'pb-create-draft-btn');
  createDraftBtn.append(makeIcon(FileText), document.createTextNode(pbSv.createDraftBtn));

  const offlineTagBtn = document.createElement('button');
  offlineTagBtn.type = 'button';
  offlineTagBtn.className = 'pv-btn pv-btn-sm';
  offlineTagBtn.setAttribute('data-testid', 'pb-offline-tag-btn');
  offlineTagBtn.append(makeIcon(CheckCircle2), document.createTextNode(pbSv.runOfflineTaggingBtn));

  pbActions.append(createDraftBtn, uploadLabel, offlineTagBtn);

  // Optional session-only AI box (omitted entirely when __PLANKAN_DISABLE_AI__ is true)
  let aiBox: HTMLDetailsElement | null = null;
  let syncAiTagBtnDisabled: () => void = () => {};

  if (!AI_DISABLED) {
    const box = document.createElement('details');
    box.className = 'pv-pb-ai-box';
    box.open = true;
    const aiTitle = document.createElement('summary');
    aiTitle.style.cursor = 'pointer';
    aiTitle.style.fontWeight = '700';
    aiTitle.textContent = pbSv.aiHeading;

    const aiWarning = document.createElement('div');
    aiWarning.className = 'pv-check-warn';
    aiWarning.setAttribute('role', 'alert');
    aiWarning.setAttribute('data-testid', 'ai-external-warning');
    aiWarning.style.display = 'flex';
    aiWarning.style.alignItems = 'flex-start';
    aiWarning.style.gap = '8px';
    aiWarning.style.marginTop = '6px';
    aiWarning.style.padding = '8px 10px';
    aiWarning.style.borderRadius = 'var(--radius-control)';
    aiWarning.style.background = 'var(--status-err-bg)';
    aiWarning.style.color = 'var(--status-err-fg)';
    const warnIcon = makeIcon(TriangleAlert);
    warnIcon.style.flexShrink = '0';
    warnIcon.style.marginTop = '1px';
    const warnText = document.createElement('span');
    warnText.textContent = pbSv.aiExternalWarning;
    aiWarning.append(warnIcon, warnText);

    const aiNotice = document.createElement('p');
    aiNotice.style.margin = '4px 0 0';
    aiNotice.textContent = pbSv.aiSessionNotice;

    const aiFields = document.createElement('div');
    aiFields.className = 'pv-controls-inline';

    const epLbl = document.createElement('label');
    epLbl.className = 'pv-field';
    epLbl.textContent = pbSv.aiEndpointLabel;
    const epInput = document.createElement('input');
    epInput.type = 'url';
    epInput.className = 'pv-input';
    epInput.placeholder = 'https://din-ai-tjanst.exempel/v1/chat/completions';
    epInput.value = sessionAiEndpoint;
    epInput.setAttribute('data-testid', 'pb-ai-endpoint');
    epLbl.appendChild(epInput);

    const modelLbl = document.createElement('label');
    modelLbl.className = 'pv-field';
    modelLbl.textContent = pbSv.aiModelLabel;
    const modelInput = document.createElement('input');
    modelInput.type = 'text';
    modelInput.className = 'pv-input';
    modelInput.placeholder = 't.ex. modellnamn';
    modelInput.value = sessionAiModel;
    modelInput.setAttribute('data-testid', 'pb-ai-model');
    modelLbl.appendChild(modelInput);

    const keyLbl = document.createElement('label');
    keyLbl.className = 'pv-field';
    keyLbl.textContent = pbSv.aiApiKeyLabel;
    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.autocomplete = 'off';
    keyInput.setAttribute('spellcheck', 'false');
    keyInput.className = 'pv-input';
    keyInput.value = sessionAiApiKey;
    keyInput.setAttribute('data-testid', 'pb-ai-key');
    keyInput.addEventListener('input', () => {
      sessionAiApiKey = keyInput.value;
    });
    keyLbl.appendChild(keyInput);

    const consentLabel = document.createElement('label');
    consentLabel.className = 'pv-attachment-item';
    const consentCheckbox = document.createElement('input');
    consentCheckbox.type = 'checkbox';
    consentCheckbox.checked = false;
    consentCheckbox.setAttribute('data-testid', 'ai-external-consent-checkbox');
    consentLabel.append(consentCheckbox, document.createTextNode(pbSv.aiConsentLabel));

    const aiTagBtn = document.createElement('button');
    aiTagBtn.type = 'button';
    aiTagBtn.className = 'pv-btn pv-btn-sm';
    aiTagBtn.setAttribute('data-testid', 'pb-ai-tag-btn');
    aiTagBtn.append(makeIcon(Sparkles), document.createTextNode(pbSv.runAiTaggingBtn));

    syncAiTagBtnDisabled = (): void => {
      const hasSections = Boolean(currentPbState && currentPbState.sections.length > 0);
      const hasConfig = Boolean(sessionAiEndpoint.trim() && sessionAiModel.trim());
      aiTagBtn.disabled = !hasSections || !consentCheckbox.checked || !hasConfig;
    };

    epInput.addEventListener('input', () => {
      sessionAiEndpoint = epInput.value;
      syncAiTagBtnDisabled();
    });
    modelInput.addEventListener('input', () => {
      sessionAiModel = modelInput.value;
      syncAiTagBtnDisabled();
    });
    consentCheckbox.addEventListener('change', () => {
      syncAiTagBtnDisabled();
    });

    aiTagBtn.addEventListener('click', async () => {
      if (!currentPbState || currentPbState.sections.length === 0) return;
      if (!consentCheckbox.checked) {
        callbacks.onFeedback({
          kind: 'err',
          message:
            'Bekräfta samtycke att skicka planbeskrivningen till vald extern AI-tjänst innan AI-körning.',
        });
        return;
      }
      if (!sessionAiEndpoint.trim() || !sessionAiModel.trim()) {
        callbacks.onFeedback({
          kind: 'err',
          message: 'Ange modellnamn och slutpunkt innan AI-körning.',
        });
        return;
      }
      aiTagBtn.disabled = true;
      try {
        const aiConfig: AIClassifierConfig = {
          enabled: true,
          endpoint: sessionAiEndpoint.trim(),
          model: sessionAiModel.trim(),
          apiKey: sessionAiApiKey || undefined,
        };
        const classified = await classifySectionsWithOptionalAi(
          currentPbState.sections,
          activeProvisions,
          aiConfig,
        );
        const draftPb: PlanbeskrivningUiState = {
          ...currentPbState,
          sections: classified,
          readinessReport: null,
        };
        const nextPb: PlanbeskrivningUiState = {
          ...draftPb,
          readinessReport: computeReadiness(draftPb),
        };
        updatePbState(nextPb);
        renderPbDynamic();
        const usedAi = classified.some((s) => s.classificationSource === 'ai_llm');
        callbacks.onFeedback({
          kind: 'ok',
          message: usedAi
            ? `AI-klassificering klar för ${classified.length} avsnitt.`
            : `Föll tillbaka på offline-autotaggning (${classified.length} avsnitt).`,
        });
      } catch (err: unknown) {
        const raw = err instanceof Error ? err.message : String(err);
        const safe = scrubApiKeyFromMessage(raw, sessionAiApiKey);
        callbacks.onFeedback({ kind: 'err', message: `AI-taggning misslyckades: ${safe}` });
      } finally {
        if (!disposed) syncAiTagBtnDisabled();
      }
    });

    aiFields.append(epLbl, modelLbl, keyLbl, aiTagBtn);
    box.append(aiTitle, aiWarning, aiNotice, consentLabel, aiFields);
    aiBox = box;
  }

  // Dynamic body container inside pbPanel
  const pbReadinessHost = document.createElement('div');
  const pbDynamic = document.createElement('div');
  pbDynamic.className = 'pv-step5-actions';

  const renderPbDynamic = (): void => {
    pbReadinessHost.replaceChildren();
    pbDynamic.replaceChildren();
    const pb = currentPbState;
    offlineTagBtn.disabled = !pb || pb.sections.length === 0;
    syncAiTagBtnDisabled();

    // Always recompute cross-validation readiness against current plankarta/metadata
    const readiness = pb ? computeReadiness(pb) : null;
    if (pb && readiness) {
      currentPbState = {
        ...pb,
        readinessReport: readiness,
      };
    }
    const readyBox = document.createElement('div');
    readyBox.className = 'pv-pb-section-row';
    readyBox.setAttribute('data-testid', 'pb-readiness-card');

    const readyTop = document.createElement('div');
    readyTop.className = 'pv-step5-ready-header';
    const readyHead = document.createElement('strong');
    readyHead.textContent = pbSv.crossValidationHeading;
    const statusBadge = document.createElement('span');
    const isReady = readiness?.status === 'NGP_READY';
    statusBadge.className = isReady ? 'pv-pb-badge is-ready' : 'pv-pb-badge is-incomplete';
    statusBadge.setAttribute('data-testid', 'pb-readiness-status');
    statusBadge.textContent = readiness ? readiness.status : pbSv.statusIncomplete;
    readyTop.append(readyHead, statusBadge);
    readyBox.appendChild(readyTop);

    if (!pb || pb.sections.length === 0 || !readiness) {
      const hint = document.createElement('p');
      hint.className = 'pv-muted';
      hint.textContent = pbSv.noSectionsHint;
      readyBox.appendChild(hint);
    } else {
      const covPct = formateraHogst(readiness.coverageRatio * 100, 1);
      const metaLine = document.createElement('p');
      metaLine.className = 'pv-muted';
      metaLine.textContent =
        `Avsnitt: ${pb.sections.length} · 1-till-1-täckning: ${covPct} % · ` +
        `Plankarta: ${readiness.plankartaValid ? 'Godkänd (0 fel)' : `${readiness.plankartaErrorCount} fel`} · ${CATALOG_ATTRIBUTION}`;
      readyBox.appendChild(metaLine);

      if (!readiness.plankartaValid) {
        const pPlan = document.createElement('p');
        pPlan.className = 'pv-check-warn';
        pPlan.textContent = `Plankartan har ${readiness.plankartaErrorCount} granskningsfel som hindrar NGP-godkännande.`;
        const planLinks = document.createElement('div');
        planLinks.className = 'pv-btn-row';
        planLinks.append(
          makeShortcutBtn('Rätta i Granska →', 'pb-shortcut-granska', () =>
            callbacks.onGoToGranska(),
          ),
          makeShortcutBtn('Rita plan →', 'pb-shortcut-plan-rita', () =>
            navigateToStep(3, callbacks.onGoToRita),
          ),
        );
        readyBox.append(pPlan, planLinks);
      }

      if (readiness.missingMandatoryThemes.length > 0) {
        const missingNames = readiness.missingMandatoryThemes.map(
          (tid) => taxonomy.getTheme(tid)?.namn ?? tid,
        );
        const pMiss = document.createElement('p');
        pMiss.className = 'pv-check-warn';
        pMiss.textContent = `Saknade obligatoriska teman: ${missingNames.join(', ')}`;
        readyBox.appendChild(pMiss);
      }

      if (readiness.unmotivatedProvisions.length > 0) {
        const labels = readiness.unmotivatedProvisions.map(
          (u) => u.beteckning || u.symbolTyp || u.bestammelsekod || u.katalogUuid,
        );
        const pUnm = document.createElement('p');
        pUnm.className = 'pv-check-warn';
        pUnm.textContent = `${pbSv.unmotivatedHeading} (${labels.length}): ${labels.join(', ')}`;
        const unmLinks = document.createElement('div');
        unmLinks.className = 'pv-btn-row';
        unmLinks.append(
          makeShortcutBtn('Justera i Rita plan →', 'pb-shortcut-rita', () =>
            navigateToStep(3, callbacks.onGoToRita),
          ),
          makeShortcutBtn('Teckenförklaring →', 'pb-shortcut-teckenforklaring', () =>
            navigateToStep(2, callbacks.onGoToTeckenforklaring),
          ),
        );
        readyBox.append(pUnm, unmLinks);
      }

      if (readiness.unmatchedPlanbeskrivningRefs.length > 0) {
        const refs = readiness.unmatchedPlanbeskrivningRefs.map(
          (r) => r.beteckning || r.katalogUuid || '?',
        );
        const pRef = document.createElement('p');
        pRef.className = 'pv-check-warn';
        pRef.textContent = `Okända referenser i planbeskrivning: ${refs.join(', ')}`;
        const refLinks = document.createElement('div');
        refLinks.className = 'pv-btn-row';
        refLinks.appendChild(
          makeShortcutBtn('Teckenförklaring →', 'pb-shortcut-teckenforklaring-refs', () =>
            navigateToStep(2, callbacks.onGoToTeckenforklaring),
          ),
        );
        readyBox.append(pRef, refLinks);
      }

      if (readiness.metadataMismatches.length > 0) {
        const pMeta = document.createElement('p');
        pMeta.className = 'pv-check-warn';
        pMeta.textContent = `Metadataavvikelser: ${readiness.metadataMismatches.join(' | ')}`;
        const metaLinks = document.createElement('div');
        metaLinks.className = 'pv-btn-row';
        metaLinks.append(
          makeShortcutBtn('Uppdatera i Teckenförklaring →', 'pb-shortcut-teckenforklaring-meta', () =>
            navigateToStep(2, callbacks.onGoToTeckenforklaring),
          ),
          makeShortcutBtn('Granska planmetadata →', 'pb-shortcut-granska-meta', () =>
            callbacks.onGoToGranska(),
          ),
        );
        readyBox.append(pMeta, metaLinks);
      }
    }
    pbReadinessHost.appendChild(readyBox);

    // Sections list
    if (pb && pb.sections.length > 0) {
      const secTitle = document.createElement('h4');
      secTitle.className = 'pv-panel-subheading pv-mt-sm';
      secTitle.textContent = `${pbSv.sectionsHeading} (${pb.sections.length})`;
      pbDynamic.appendChild(secTitle);

      const secList = document.createElement('div');
      secList.className = 'pv-pb-section-list';
      secList.setAttribute('data-testid', 'pb-section-list');

      const allThemes = taxonomy.listThemes();

      for (const sec of pb.sections) {
        const row = document.createElement('div');
        row.className =
          sec.temaId === 'motiv_till_reglering'
            ? 'pv-pb-section-row is-motiv'
            : 'pv-pb-section-row';
        row.setAttribute('data-testid', `pb-section-row-${sec.sectionId}`);

        const topRow = document.createElement('div');
        topRow.className = 'pv-step5-ready-header';

        const headingEl = document.createElement('strong');
        headingEl.textContent = sec.heading || `(Avsnitt ${sec.orderIndex})`;

        const badges = document.createElement('div');
        badges.className = 'pv-map-toolbar-group';

        const temaBadge = document.createElement('span');
        temaBadge.className = 'pv-pb-badge is-tema';
        const temaEntry = sec.temaId ? taxonomy.getTheme(sec.temaId) : null;
        temaBadge.textContent = temaEntry ? `${temaEntry.namn} (${sec.temaId})` : 'Ej klassificerad';

        const confBadge = document.createElement('span');
        confBadge.className = 'pv-pb-badge';
        confBadge.textContent = `${Math.round(sec.confidence * 100)} % · ${sec.classificationSource}`;

        badges.append(temaBadge, confBadge);
        topRow.append(headingEl, badges);
        row.appendChild(topRow);

        if (sec.text) {
          const preview = document.createElement('p');
          preview.className = 'pv-muted';
          preview.textContent =
            sec.text.length > 220 ? `${sec.text.slice(0, 220)}…` : sec.text;
          row.appendChild(preview);
        }

        // Editable theme dropdown
        const editRow = document.createElement('div');
        editRow.className = 'pv-controls-inline';

        const temaSelLbl = document.createElement('label');
        temaSelLbl.className = 'pv-field';
        temaSelLbl.textContent = pbSv.temaLabel;
        const temaSel = document.createElement('select');
        temaSel.className = 'pv-select';
        temaSel.setAttribute('data-testid', `pb-section-tema-${sec.sectionId}`);

        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '— Ej klassificerad —';
        emptyOpt.selected = !sec.temaId;
        temaSel.appendChild(emptyOpt);

        for (const t of allThemes) {
          const opt = document.createElement('option');
          opt.value = t.id;
          opt.textContent = `${t.ordning}. ${t.namn}${t.obligatorisk ? ' (obligatorisk)' : ''}`;
          opt.selected = sec.temaId === t.id;
          temaSel.appendChild(opt);
        }

        temaSel.addEventListener('change', () => {
          const nextTema = temaSel.value || null;
          const updatedSections = pb.sections.map((s) =>
            s.sectionId === sec.sectionId
              ? {
                  ...s,
                  temaId: nextTema,
                  gruppId: nextTema === s.temaId ? s.gruppId : null,
                  undergruppId: nextTema === s.temaId ? s.undergruppId : null,
                  confidence: nextTema ? 1 : 0,
                  classificationSource: 'manual' as const,
                }
              : s,
          );
          const draftPb: PlanbeskrivningUiState = {
            ...pb,
            sections: updatedSections,
            readinessReport: null,
          };
          const nextPb: PlanbeskrivningUiState = {
            ...draftPb,
            readinessReport: computeReadiness(draftPb),
          };
          updatePbState(nextPb);
          renderPbDynamic();
        });
        temaSelLbl.appendChild(temaSel);
        editRow.appendChild(temaSelLbl);

        // Add 1-to-1 provision link selector
        if (activeProvisions.length > 0) {
          const provLbl = document.createElement('label');
          provLbl.className = 'pv-field';
          provLbl.textContent = pbSv.motivationLinksHeading;
          const provSel = document.createElement('select');
          provSel.className = 'pv-select';
          provSel.setAttribute('data-testid', `pb-section-prov-select-${sec.sectionId}`);

          for (const ap of activeProvisions) {
            const opt = document.createElement('option');
            opt.value = ap.bestammelseUuid;
            opt.textContent = provisionDisplayLabel(ap);
            provSel.appendChild(opt);
          }

          const addLinkBtn = document.createElement('button');
          addLinkBtn.type = 'button';
          addLinkBtn.className = 'pv-btn pv-btn-sm';
          addLinkBtn.setAttribute('data-testid', `pb-section-add-prov-${sec.sectionId}`);
          addLinkBtn.textContent = 'Koppla (1-till-1)';
          addLinkBtn.addEventListener('click', () => {
            const chosenUuid = provSel.value;
            const ap = activeProvisions.find((p) => p.bestammelseUuid === chosenUuid);
            if (!ap) return;
            const already = sec.provisionLinks.some(
              (l) =>
                (l.bestammelseUuid && l.bestammelseUuid === ap.bestammelseUuid) ||
                (l.katalogUuid === ap.katalogUuid && l.beteckning === ap.beteckning),
            );
            if (already) return;
            const newLink: ProvisionLink = {
              beteckning: ap.beteckning,
              katalogUuid: ap.katalogUuid,
              bestammelsekod: ap.bestammelsekod,
              objektUuid: ap.objektUuid ?? ap.objektUuids[0] ?? null,
              bestammelseUuid: ap.bestammelseUuid,
              formulering: ap.formulering,
              matchReason: 'manual',
            };
            const updatedSections = pb.sections.map((s) =>
              s.sectionId === sec.sectionId
                ? {
                    ...s,
                    classificationSource:
                      s.temaId === 'motiv_till_reglering' ? ('manual' as const) : s.classificationSource,
                    provisionLinks: [...s.provisionLinks, newLink],
                  }
                : s,
            );
            const draftPb: PlanbeskrivningUiState = {
              ...pb,
              sections: updatedSections,
              readinessReport: null,
            };
            const nextPb: PlanbeskrivningUiState = {
              ...draftPb,
              readinessReport: computeReadiness(draftPb),
            };
            updatePbState(nextPb);
            renderPbDynamic();
          });

          provLbl.appendChild(provSel);
          editRow.append(provLbl, addLinkBtn);
        }

        row.appendChild(editRow);

        // Linked provisions badges with remove option
        if (sec.provisionLinks.length > 0) {
          const linksWrap = document.createElement('div');
          linksWrap.className = 'pv-map-toolbar-group';
          linksWrap.setAttribute('data-testid', `pb-section-links-${sec.sectionId}`);

          sec.provisionLinks.forEach((lnk, linkIdx) => {
            const chip = document.createElement('span');
            chip.className = 'pv-pb-badge';
            const chipLabel = lnk.beteckning || lnk.bestammelsekod || lnk.katalogUuid;
            chip.appendChild(document.createTextNode(`${chipLabel} (${lnk.katalogUuid.slice(0, 8)}…)`));

            const rmBtn = document.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'pv-btn pv-btn-sm';
            rmBtn.setAttribute('aria-label', `Ta bort koppling ${chipLabel}`);
            rmBtn.setAttribute('data-testid', `pb-link-remove-${sec.sectionId}-${linkIdx}`);
            rmBtn.textContent = '×';
            rmBtn.addEventListener('click', () => {
              const updatedSections = pb.sections.map((s) =>
                s.sectionId === sec.sectionId
                  ? {
                      ...s,
                      provisionLinks: s.provisionLinks.filter((_, idx) => idx !== linkIdx),
                    }
                  : s,
              );
              const draftPb: PlanbeskrivningUiState = {
                ...pb,
                sections: updatedSections,
                readinessReport: null,
              };
              const nextPb: PlanbeskrivningUiState = {
                ...draftPb,
                readinessReport: computeReadiness(draftPb),
              };
              updatePbState(nextPb);
              renderPbDynamic();
            });
            chip.appendChild(rmBtn);
            linksWrap.appendChild(chip);
          });

          row.appendChild(linksWrap);
        }

        secList.appendChild(row);
      }

      pbDynamic.appendChild(secList);
    }

    // Export buttons for Planbeskrivning & NGP 2.0
    const pbExportsRow = document.createElement('div');
    pbExportsRow.className = 'pv-export-group';

    const expTaggedDocxBtn = makeActionBtn(
      pbSv.exportTaggedDocxBtn,
      'pb-export-tagged-docx-btn',
      true,
      FileDown,
      async () => {
        if (!currentPbState || currentPbState.sections.length === 0) {
          throw new Error('Ingen planbeskrivning att exportera.');
        }
        const bytes = currentPbState.sourceDocxBytes
          ? writeTaggedDocx(currentPbState.sourceDocxBytes, currentPbState.sections, metadata, {
              reorganizeToStandard: false,
            })
          : buildPlanbeskrivningDraftDocxBytes(currentPbState.sections, metadata);
        const fname = 'planbeskrivning_taggad.docx';
        const saved = await saveBinaryFile(
          bytes,
          fname,
          'Word-dokument (.docx)',
          '.docx',
        );
        return saved ? withDownloadNote(`Taggad planbeskrivning exporterad: ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expNgpV2Btn = makeActionBtn(
      pbSv.exportNgpV2Btn,
      'pb-export-ngp-v2-btn',
      false,
      FileCode2,
      async () => {
        if (!currentPbState || currentPbState.sections.length === 0) {
          throw new Error('Ingen planbeskrivning att exportera.');
        }
        const payload = exportPlanbeskrivningNgpV2(currentPbState.sections, metadata, {
          catalog,
          docMeta: currentPbState.docMeta ?? undefined,
          taxonomy,
        });
        const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
        const fname = 'planbeskrivning_ngp_v2.json';
        const saved = await saveBinaryFile(bytes, fname, 'NGP Planbeskrivning 2.0 (.json)', '.json');
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expCrossMdBtn = makeActionBtn(
      pbSv.exportCrossReportMdBtn,
      'pb-export-cross-md-btn',
      false,
      FileText,
      async () => {
        const rep =
          computeReadiness(currentPbState) ??
          validateNgpReadiness(
            project.layers,
            metadata,
            currentPbState?.sections ?? [],
            catalog,
            { docMeta: currentPbState?.docMeta ?? undefined, crs: effectiveCrs, taxonomy },
          );
        const md = formatCrossValidationMarkdown(rep);
        const fname = 'korsvalidering_ngp.md';
        const saved = await saveBinaryFile(
          new TextEncoder().encode(md),
          fname,
          'Markdown-rapport (.md)',
          '.md',
        );
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expCrossJsonBtn = makeActionBtn(
      pbSv.exportCrossReportJsonBtn,
      'pb-export-cross-json-btn',
      false,
      FileCode2,
      async () => {
        const rep =
          computeReadiness(currentPbState) ??
          validateNgpReadiness(
            project.layers,
            metadata,
            currentPbState?.sections ?? [],
            catalog,
            { docMeta: currentPbState?.docMeta ?? undefined, crs: effectiveCrs, taxonomy },
          );
        const fname = 'korsvalidering_ngp.json';
        const saved = await saveBinaryFile(
          new TextEncoder().encode(JSON.stringify(rep, null, 2)),
          fname,
          'Korsvalidering (.json)',
          '.json',
        );
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    const expNgpManifestBtn = makeActionBtn(
      pbSv.exportNgpManifestBtn,
      'pb-export-ngp-manifest-btn',
      false,
      Archive,
      async () => {
        ensurePlanGeometry('ngp_manifest.json');
        const enc = new TextEncoder();
        const pureDoc = buildPurePlanGpkgDoc(state.planDoc!);
        const gpkgBytes = await exportGpkg(pureDoc);
        const ngpObj = assertLegalOnlyNgpCollection(
          exportDetaljplanNgpV4(project.layers, metadata, { sourceCrs: project.crs }),
        );
        const ngpBytes = enc.encode(JSON.stringify(ngpObj, null, 2));
        const manifestEntries: Array<readonly [string, Uint8Array]> = [
          ['detaljplan.gpkg', gpkgBytes],
          ['detaljplan_ngp_v4.geojson', ngpBytes],
        ];
        if (currentPbState && currentPbState.sections.length > 0) {
          const docxBytes = currentPbState.sourceDocxBytes
            ? writeTaggedDocx(currentPbState.sourceDocxBytes, currentPbState.sections, metadata, {
                reorganizeToStandard: false,
              })
            : buildPlanbeskrivningDraftDocxBytes(currentPbState.sections, metadata);
          const ngpV2Bytes = enc.encode(
            JSON.stringify(
              exportPlanbeskrivningNgpV2(currentPbState.sections, metadata, {
                catalog,
                docMeta: currentPbState.docMeta ?? undefined,
                taxonomy,
              }),
              null,
              2,
            ),
          );
          manifestEntries.push(['planbeskrivning_taggad.docx', docxBytes]);
          manifestEntries.push(['planbeskrivning_ngp_v2.json', ngpV2Bytes]);
        }
        const rep =
          computeReadiness(currentPbState) ??
          validateNgpReadiness(
            project.layers,
            metadata,
            currentPbState?.sections ?? [],
            catalog,
            { docMeta: currentPbState?.docMeta ?? undefined, crs: effectiveCrs, taxonomy },
          );
        const payload = buildNgpManifestPayload({
          metadata,
          readiness: rep,
          entries: manifestEntries,
        });
        const fname = 'ngp_manifest.json';
        const saved = await saveBinaryFile(
          enc.encode(JSON.stringify(payload, null, 2)),
          fname,
          'NGP Leveransmanifest (.json)',
          '.json',
        );
        return saved ? withDownloadNote(`Exporterade ${fname}`) : 'Export avbröts.';
      },
      true,
    );

    if (!pb || pb.sections.length === 0) {
      expTaggedDocxBtn.disabled = true;
      expNgpV2Btn.disabled = true;
    }

    pbExportsRow.append(
      expTaggedDocxBtn,
      expNgpV2Btn,
      expCrossMdBtn,
      expCrossJsonBtn,
      expNgpManifestBtn,
    );
    pbDynamic.appendChild(pbExportsRow);
  };

  // Wire Planbeskrivning actions
  uploadInput.addEventListener('change', async () => {
    const file = uploadInput.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const parsed = readTaggedDocx(bytes);
      const baseParsed = parsed.isTagged ? parsed : parseUntaggedDocx(bytes);
      const taggedSections = classifySectionsOffline(baseParsed.sections, activeProvisions);
      const draftPb: PlanbeskrivningUiState = {
        sections: taggedSections,
        sourceDocxBytes: bytes,
        sourceFileName: file.name,
        docMeta: baseParsed.metadata,
        readinessReport: null,
      };
      const nextPb: PlanbeskrivningUiState = {
        ...draftPb,
        readinessReport: computeReadiness(draftPb),
      };
      updatePbState(nextPb);
      renderPbDynamic();
      callbacks.onFeedback({
        kind: 'ok',
        message: `Läste in och autotaggade ${file.name} (${taggedSections.length} avsnitt).`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      callbacks.onFeedback({ kind: 'err', message: `Kunde inte läsa .docx: ${msg}` });
    } finally {
      uploadInput.value = '';
    }
  });

  createDraftBtn.addEventListener('click', () => {
    const kf = computeKeyFiguresForState(state, project);
    const draftSections = generatePlanbeskrivningDraftSections(
      project.layers,
      metadata,
      catalog,
      kf,
    );
    const draftBytes = buildPlanbeskrivningDraftDocxBytes(draftSections, metadata);
    const parsedDraft = readTaggedDocx(draftBytes);
    const parsedById = new Map(parsedDraft.sections.map((s) => [s.sectionId, s]));
    const syncedSections = draftSections.map((sec, idx) => {
      const matched = parsedById.get(sec.sectionId) ?? parsedDraft.sections[idx];
      if (!matched) return sec;
      return {
        ...sec,
        sdtId: matched.sdtId ?? sec.sdtId,
        blockIndices:
          matched.blockIndices.length > 0 ? [...matched.blockIndices] : sec.blockIndices,
      };
    });
    const draftPb: PlanbeskrivningUiState = {
      sections: syncedSections,
      sourceDocxBytes: draftBytes,
      sourceFileName: `${baseName}_planbeskrivning_utkast.docx`,
      docMeta: null,
      readinessReport: null,
    };
    const nextPb: PlanbeskrivningUiState = {
      ...draftPb,
      readinessReport: computeReadiness(draftPb),
    };
    updatePbState(nextPb);
    renderPbDynamic();
    callbacks.onFeedback({
      kind: 'ok',
      message: `Skapade planbeskrivningsutkast (${syncedSections.length} avsnitt) från plankartan.`,
    });
  });

  offlineTagBtn.addEventListener('click', () => {
    if (!currentPbState || currentPbState.sections.length === 0) return;
    const classified = classifySectionsOffline(currentPbState.sections, activeProvisions);
    const draftPb: PlanbeskrivningUiState = {
      ...currentPbState,
      sections: classified,
      readinessReport: null,
    };
    const nextPb: PlanbeskrivningUiState = {
      ...draftPb,
      readinessReport: computeReadiness(draftPb),
    };
    updatePbState(nextPb);
    renderPbDynamic();
    callbacks.onFeedback({
      kind: 'ok',
      message: `Körde offline-autotaggning på ${classified.length} avsnitt (${nextPb.readinessReport?.status ?? 'INCOMPLETE'}).`,
    });
  });

  renderPbDynamic();
  pbPanel.append(pbHeader, pbReadinessHost, pbActions, pbDynamic);
  if (aiBox) pbPanel.appendChild(aiBox);

  dualGrid.append(leftCard, pbPanel);
  stageEl.appendChild(dualGrid);

  return () => {
    disposed = true;
    cleanupBackdrop();
    railEl.classList.remove('pv-tool-rail-wide');
  };
}
