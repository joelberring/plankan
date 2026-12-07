import { zipSync } from 'fflate';
import {
  Archive,
  Box,
  CheckCircle2,
  createElement,
  Database,
  FileCode2,
  FileDown,
  Image as ImageIcon,
  Layers,
  Sun,
  TriangleAlert,
} from 'lucide';
import {
  build3dEnvelope,
  buildDeliveryManifest,
  CATALOG_ATTRIBUTION,
  exportDetaljplanNgpV4,
  getIllustrationStyle,
  getProfile,
  getVolumeStyle,
  gpkgLayersToEngineLayers,
  LAYER_SPECS,
  pageDimensionsMm,
  validateDetaljplan,
  type PageFormat,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
  type ValidationReport,
} from '../../engine';
import type { LabelPositionOverrides } from '../../render/mapView';
import type { SolstudieOverridesRecord } from '../../io/draftStore';
import { saveBinaryFile, usesDownloadFallback } from '../../io/files';
import {
  exportGpkg,
  getDocumentCrsString,
  syncEngineLayersToGpkgDoc,
  type GpkgDocument,
} from '../../io/gpkg';
import {
  exportIllustrationsplanPdfBytes,
  renderIllustrationsplanPngDataUrl,
} from '../../sheet/illustrationSheet';
import { createSbkSheetModel } from '../../sheet/sheetModel';
import { exportPlankartaPdfBytes, renderSheetToCanvas } from '../../sheet/sheetPdf';
import { exportSolstudiePdfBytes } from '../../sheet/solSheet';
import { exportVolymstudiePdfBytes } from '../../sheet/volumeSheet';
import { buildVolumeObjMtl } from '../../three/objExport';
import { renderVolumeSnapshot } from '../../three/volumeScene';
import { I18N_SV } from '../i18n-sv';
import type { GrundkartaLayerState } from '../panels/layerPanel';
import { buildGrundkartaItemsForSheet, buildPlanProjectForSheet } from './step4Blad';

export interface Step5State {
  readonly planDoc: GpkgDocument | null;
  readonly planFileName: string | null;
  readonly crs?: string;
  readonly grundkartaDoc: GpkgDocument | null;
  readonly grundkartaFileName: string | null;
  readonly grundkartaLayers: readonly GrundkartaLayerState[];
  readonly sheetConfig: SheetLayoutConfig;
  readonly displayOptions: SheetDisplayOptions;
  readonly illustrationStyleId: string;
  readonly volumeStyleId: string;
  readonly solstudieDates: readonly string[];
  readonly solstudieHours: readonly (number | string)[];
  readonly solstudieOverrides: SolstudieOverridesRecord;
  readonly labelPositions?: LabelPositionOverrides;
  readonly feedback: { kind: 'ok' | 'err'; message: string } | null;
}

export interface Step5Callbacks {
  onGoToGranska: () => void;
  onFeedback: (feedback: { kind: 'ok' | 'err'; message: string } | null) => void;
  onPlanSaved?: (fileName: string, savedBytes: Uint8Array) => void;
}

function makeIcon(iconNode: Parameters<typeof createElement>[0]): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', '16');
  el.setAttribute('height', '16');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function sanitizeBaseName(raw: string | null | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/\.(gpkg|geojson|pdf|png|zip)$/i, '')
    .trim()
    .replace(/[^\w\-åäöÅÄÖ]+/g, '_');
  return cleaned || fallback;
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

export async function buildDeliveryZipBytes(state: Step5State): Promise<{
  readonly zipBytes: Uint8Array;
  readonly manifestJson: string;
  readonly ngpGeoJson: string;
  readonly report: ValidationReport;
}> {
  if (!state.planDoc) {
    throw new Error('Ingen detaljplan öppen att paketera.');
  }

  const encoder = new TextEncoder();
  const purePlanDoc = buildPurePlanGpkgDoc(state.planDoc);
  const gpkgBytes = await exportGpkg(purePlanDoc);

  const { project, metadata } = buildPlanProjectForSheet(purePlanDoc);
  const gkItems = buildGrundkartaItemsForSheet(state.grundkartaDoc, state.grundkartaLayers);
  const effectiveCrs = state.crs ?? project.crs;
  const report = validateDetaljplan(
    project.layers,
    effectiveCrs,
    state.planFileName ?? 'detaljplan.gpkg',
  );

  const ngpObj = exportDetaljplanNgpV4(project.layers, metadata, {
    sourceCrs: project.crs,
  });
  const ngpGeoJson = JSON.stringify(ngpObj, null, 2);
  const ngpBytes = encoder.encode(ngpGeoJson);

  const model = createSbkSheetModel(project, state.sheetConfig, state.displayOptions);
  const plankartaPdfBytes = await exportPlankartaPdfBytes(model, project, gkItems, {
    labelPositions: state.labelPositions,
  });

  const baseEntries: ReadonlyArray<readonly [string, Uint8Array]> = [
    ['detaljplan.gpkg', gpkgBytes],
    ['detaljplan_ngp_v4.geojson', ngpBytes],
    ['plankarta.pdf', plankartaPdfBytes],
  ];

  const manifestFiles = baseEntries.map(([path, bytes]) => ({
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

  const zipBytes = zipSync(
    {
      'detaljplan.gpkg': gpkgBytes,
      'detaljplan_ngp_v4.geojson': ngpBytes,
      'plankarta.pdf': plankartaPdfBytes,
      'manifest.json': manifestBytes,
    },
    { level: 6 },
  );

  return { zipBytes, manifestJson, ngpGeoJson, report };
}

export function renderStep5Leverera(
  railEl: HTMLElement,
  stageEl: HTMLElement,
  panelEl: HTMLElement,
  state: Step5State,
  callbacks: Step5Callbacks,
): () => void {
  railEl.replaceChildren();
  stageEl.replaceChildren();
  panelEl.replaceChildren();

  let disposed = false;
  railEl.classList.add('pv-tool-rail-wide');

  // Rail summary badges
  const railTitle = document.createElement('div');
  railTitle.className = 'pv-rail-heading';
  railTitle.textContent = 'Leveransformat';
  railEl.appendChild(railTitle);

  const railHints = [
    { icon: Database, label: 'GeoPackage (.gpkg)' },
    { icon: FileCode2, label: 'NGP v4.1 GeoJSON' },
    { icon: FileDown, label: 'Plankarta PDF/PNG' },
    { icon: Layers, label: 'Illustration & 3D' },
    { icon: Sun, label: 'Solstudie PDF' },
    { icon: Archive, label: 'Leveranspaket .zip' },
  ];
  for (const h of railHints) {
    const item = document.createElement('div');
    item.className = 'pv-rail-badge';
    item.append(makeIcon(h.icon), document.createTextNode(h.label));
    railEl.appendChild(item);
  }

  const stageWrap = document.createElement('div');
  stageWrap.className = 'pv-step5-stage';

  if (state.feedback) {
    const banner = document.createElement('div');
    banner.className =
      state.feedback.kind === 'ok' ? 'pv-banner pv-banner-ok' : 'pv-banner pv-banner-err';
    banner.setAttribute('data-testid', 'step5-feedback');
    banner.textContent = state.feedback.message;
    stageWrap.appendChild(banner);
  }

  if (!state.planDoc) {
    const card = document.createElement('section');
    card.className = 'pv-card';
    const title = document.createElement('h2');
    title.className = 'pv-card-title';
    title.textContent = I18N_SV.step5.title;
    const msg = document.createElement('p');
    msg.className = 'pv-muted';
    msg.textContent = I18N_SV.step5.noProjectWarning;
    card.append(title, msg);
    stageWrap.appendChild(card);
    stageEl.appendChild(stageWrap);
    return () => {
      disposed = true;
      railEl.classList.remove('pv-tool-rail-wide');
    };
  }

  const { project, metadata } = buildPlanProjectForSheet(state.planDoc);
  const gkItems = buildGrundkartaItemsForSheet(state.grundkartaDoc, state.grundkartaLayers);
  const effectiveCrs = state.crs ?? project.crs;
  const report = validateDetaljplan(
    project.layers,
    effectiveCrs,
    state.planFileName ?? 'detaljplan.gpkg',
  );
  const baseName = sanitizeBaseName(metadata?.plannamn ?? state.planFileName, 'detaljplan');
  const pureTableCount = Object.keys(state.planDoc.layers).filter((k) => k in LAYER_SPECS).length;
  const gkInPlanCount = Object.keys(state.planDoc.layers).filter((k) => k.startsWith('gk_')).length;

  // 1. Readiness card
  const readinessCard = document.createElement('section');
  readinessCard.className = 'pv-card';
  readinessCard.setAttribute('data-testid', 'step5-readiness-card');

  const readyHeader = document.createElement('div');
  readyHeader.className = 'pv-step5-ready-header';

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

  const headerTitle = document.createElement('h2');
  headerTitle.className = 'pv-card-title';
  headerTitle.textContent = `${I18N_SV.step5.readinessHeading} — ${metadata?.plannamn ?? 'Detaljplan'}`;

  readyHeader.append(headerTitle, statusPill);
  readinessCard.appendChild(readyHeader);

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
  readinessCard.appendChild(checksGrid);

  if (report.error_count > 0) {
    const fixBtn = document.createElement('button');
    fixBtn.type = 'button';
    fixBtn.className = 'pv-btn pv-btn-sm';
    fixBtn.textContent = 'Öppna Granska för att rätta fel';
    fixBtn.addEventListener('click', () => callbacks.onGoToGranska());
    readinessCard.appendChild(fixBtn);
  }
  stageWrap.appendChild(readinessCard);

  const runExport = async (
    btn: HTMLButtonElement,
    fn: () => Promise<string>,
  ): Promise<void> => {
    const prevText = btn.textContent ?? '';
    btn.disabled = true;
    btn.textContent = 'Exporterar…';
    try {
      const msg = await fn();
      if (!disposed) callbacks.onFeedback({ kind: 'ok', message: msg });
    } catch (err: unknown) {
      if (!disposed) {
        const text = err instanceof Error ? err.message : String(err);
        callbacks.onFeedback({ kind: 'err', message: `Exportfel: ${text}` });
      }
    } finally {
      if (!disposed) {
        btn.disabled = false;
        btn.textContent = prevText;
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
  ): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = primary ? 'pv-btn pv-btn-primary' : 'pv-btn';
    btn.setAttribute('data-testid', testId);
    btn.append(makeIcon(iconNode), document.createTextNode(label));
    btn.addEventListener('click', () => {
      void runExport(btn, () => onClick(btn));
    });
    return btn;
  };

  // 2. Export cards grid
  const cardsGrid = document.createElement('div');
  cardsGrid.className = 'pv-step5-grid';

  // Group A: GeoPackage & NGP v4.1 + ZIP
  const cardData = document.createElement('section');
  cardData.className = 'pv-card';
  const titleData = document.createElement('h3');
  titleData.className = 'pv-card-title';
  titleData.textContent = I18N_SV.step5.groupDataHeading;
  const descData = document.createElement('p');
  descData.className = 'pv-muted';
  descData.textContent =
    'Detaljplan (.gpkg) och NGP v4.1 GeoJSON exkluderar strikt illustration_*, byggratt_3d och gk_*.';
  const actionsData = document.createElement('div');
  actionsData.className = 'pv-step5-actions';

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
  );
  if (!state.grundkartaDoc) exportGkBtn.disabled = true;

  const exportNgpBtn = makeActionBtn(
    'Exportera NGP v4.1 (.geojson)',
    'export-ngp-btn',
    false,
    FileCode2,
    async () => {
      const ngp = exportDetaljplanNgpV4(project.layers, metadata, { sourceCrs: project.crs });
      const bytes = new TextEncoder().encode(JSON.stringify(ngp, null, 2));
      const fname = `${baseName}_ngp_v4.geojson`;
      const saved = await saveBinaryFile(bytes, fname, 'NGP v4.1 GeoJSON', '.geojson');
      return saved
        ? withDownloadNote(`NGP v4.1 GeoJSON exporterad (${ngp.features.length} objekt): ${fname}`)
        : 'Export avbröts.';
    },
  );

  const exportZipBtn = makeActionBtn(
    'Skapa leveranspaket (.zip)',
    'export-delivery-zip-btn',
    true,
    Archive,
    async () => {
      const { zipBytes } = await buildDeliveryZipBytes(state);
      const fname = `${baseName}_leveranspaket.zip`;
      const saved = await saveBinaryFile(zipBytes, fname, 'ZIP-leveranspaket', '.zip');
      return saved ? withDownloadNote(`Leveranspaket skapat: ${fname}`) : 'Export avbröts.';
    },
  );

  actionsData.append(exportZipBtn, exportPlanBtn, exportNgpBtn, exportGkBtn);
  cardData.append(titleData, descData, actionsData);

  // Group B: Plankarta & Illustrationsplan
  const cardSheets = document.createElement('section');
  cardSheets.className = 'pv-card';
  const titleSheets = document.createElement('h3');
  titleSheets.className = 'pv-card-title';
  titleSheets.textContent = I18N_SV.step5.groupSheetsHeading;
  const descSheets = document.createElement('p');
  descSheets.className = 'pv-muted';
  const profileName = getProfile(state.sheetConfig.profileId).displayName;
  const illStyleLabel = getIllustrationStyle(state.illustrationStyleId).label;
  descSheets.textContent = `Bladformat: ${state.sheetConfig.pageFormat} · Kartstil: ${profileName} · Illustrationsstil: ${illStyleLabel}.`;
  const actionsSheets = document.createElement('div');
  actionsSheets.className = 'pv-step5-actions';

  const exportPlankartaPdfBtn = makeActionBtn(
    'Exportera Plankarta (PDF)',
    'export-plankarta-pdf-btn',
    false,
    FileDown,
    async () => {
      const model = createSbkSheetModel(project, state.sheetConfig, state.displayOptions);
      const bytes = await exportPlankartaPdfBytes(model, project, gkItems, {
        labelPositions: state.labelPositions,
      });
      const fname = `${baseName}_plankarta.pdf`;
      const saved = await saveBinaryFile(bytes, fname, 'PDF-dokument', '.pdf');
      return saved ? withDownloadNote(`Plankarta PDF exporterad: ${fname}`) : 'Export avbröts.';
    },
  );

  const exportPlankartaPngBtn = makeActionBtn(
    'Plankarta (PNG)',
    'export-plankarta-png-btn',
    false,
    ImageIcon,
    async () => {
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
      const fname = `${baseName}_plankarta.png`;
      const saved = await saveBinaryFile(bytes, fname, 'PNG-bild', '.png');
      return saved ? withDownloadNote(`Plankarta PNG exporterad: ${fname}`) : 'Export avbröts.';
    },
  );

  const exportIllPdfBtn = makeActionBtn(
    'Exportera Illustrationsplan (PDF)',
    'export-illustration-pdf-btn',
    false,
    FileDown,
    async () => {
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
  );

  const exportIllPngBtn = makeActionBtn(
    'Illustrationsplan (PNG)',
    'export-illustration-png-btn',
    false,
    ImageIcon,
    async () => {
      const res = renderIllustrationsplanPngDataUrl(
        project,
        gkItems,
        state.sheetConfig,
        state.illustrationStyleId,
        2.5,
        state.displayOptions,
      );
      const bytes = dataUrlToBytes(res.dataUrl);
      const fname = `${baseName}_illustrationsplan_${state.illustrationStyleId}.png`;
      const saved = await saveBinaryFile(bytes, fname, 'PNG-bild', '.png');
      return saved ? withDownloadNote(`Illustrationsplan PNG exporterad: ${fname}`) : 'Export avbröts.';
    },
  );

  actionsSheets.append(exportPlankartaPdfBtn, exportPlankartaPngBtn, exportIllPdfBtn, exportIllPngBtn);
  cardSheets.append(titleSheets, descSheets, actionsSheets);

  // Group C: 3D Volymstudie & Solstudie
  const cardStudies = document.createElement('section');
  cardStudies.className = 'pv-card';
  const titleStudies = document.createElement('h3');
  titleStudies.className = 'pv-card-title';
  titleStudies.textContent = I18N_SV.step5.groupStudiesHeading;
  const descStudies = document.createElement('p');
  descStudies.className = 'pv-muted';
  const volStyleLabel = getVolumeStyle(state.volumeStyleId).label;
  descStudies.textContent = `Volymstil: ${volStyleLabel} · Solstudie: ${state.solstudieDates.length} datum × ${state.solstudieHours.length} klockslag.`;
  const actionsStudies = document.createElement('div');
  actionsStudies.className = 'pv-step5-actions';

  const exportVolPdfBtn = makeActionBtn(
    'Exportera Volymstudie (PDF)',
    'export-volume-pdf-btn',
    false,
    FileDown,
    async () => {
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
  );

  const exportVolPngBtn = makeActionBtn(
    'Volymstudie (3D PNG)',
    'export-volume-png-btn',
    false,
    ImageIcon,
    async () => {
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
  );

  const exportSolPdfBtn = makeActionBtn(
    'Exportera Solstudie (PDF)',
    'export-solstudie-pdf-btn',
    false,
    Sun,
    async () => {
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
  );

  actionsStudies.append(exportVolPdfBtn, exportVolPngBtn, exportObjBtn, exportGeo3dBtn, exportSolPdfBtn);
  cardStudies.append(titleStudies, descStudies, actionsStudies);

  cardsGrid.append(cardData, cardSheets, cardStudies);
  stageWrap.appendChild(cardsGrid);
  if (usesDownloadFallback()) {
    const dlNote = document.createElement('p');
    dlNote.className = 'pv-muted';
    dlNote.textContent =
      'Direkt filväljare saknas i den här webbläsaren — sparade filer sparas i mappen Hämtade filer.';
    stageWrap.appendChild(dlNote);
  }
  stageEl.appendChild(stageWrap);

  // Right Panel: Plan metadata & delivery checklist
  const infoSec = document.createElement('section');
  infoSec.className = 'pv-panel-section';
  const infoHead = document.createElement('h3');
  infoHead.className = 'pv-panel-heading';
  infoHead.textContent = 'Leveranssammanfattning';
  infoSec.appendChild(infoHead);

  const metaTbl = document.createElement('table');
  metaTbl.className = 'pv-table';
  const metaBody = document.createElement('tbody');
  const metaPairs: ReadonlyArray<readonly [string, string]> = [
    ['Plannamn', metadata?.plannamn ?? '—'],
    ['Kommunkod', metadata?.kommunkod ?? '—'],
    ['Kommun', metadata?.kommunnamn ?? '—'],
    ['Diarienummer', metadata?.diarienummer ?? '—'],
    ['Koordinatsystem', `${project.crs} / ${metadata?.crs_hojd ?? 'RH 2000'}`],
    ['NGP-format', 'application/vnd.lm.detaljplan.v4+json'],
    ['Katalog', metadata?.katalog_release ?? '7 (20251201)'],
  ];
  for (const [k, v] of metaPairs) {
    const tr = document.createElement('tr');
    const tdK = document.createElement('th');
    tdK.scope = 'row';
    tdK.textContent = k;
    const tdV = document.createElement('td');
    tdV.textContent = v;
    tr.append(tdK, tdV);
    metaBody.appendChild(tr);
  }
  metaTbl.appendChild(metaBody);
  infoSec.appendChild(metaTbl);

  const zipNote = document.createElement('p');
  zipNote.className = 'pv-muted';
  zipNote.textContent =
    'Leveranspaketet (.zip) innehåller detaljplan.gpkg, detaljplan_ngp_v4.geojson, plankarta.pdf och manifest.json (SHA-256).';

  const attrEl = document.createElement('p');
  attrEl.className = 'pv-muted';
  attrEl.textContent = CATALOG_ATTRIBUTION;

  panelEl.append(infoSec, zipNote, attrEl);

  return () => {
    disposed = true;
    railEl.classList.remove('pv-tool-rail-wide');
  };
}
