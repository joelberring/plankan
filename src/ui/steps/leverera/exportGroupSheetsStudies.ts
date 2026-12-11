import {
  Box,
  FileCode2,
  FileDown,
  FileSpreadsheet,
  Image as ImageIcon,
  Layers,
  Scissors,
  Sun,
} from 'lucide';
import {
  build3dEnvelope,
  extractGkBuildingFeatures,
  formatKeyFiguresCsv,
  getIllustrationStyle,
  getProfile,
  getVolumeStyle,
  pageDimensionsMm,
  type PageFormat,
  type PlanMetadata,
  type PlanProject,
  type SectionProfile,
  type SheetLayoutConfig,
} from '../../../engine';
import { saveBinaryFile } from '../../../io/files';
import { buildSamradsvyHtml } from '../../../io/samradsvyExport';
import type { GrundkartaLayerRenderItem } from '../../../render/mapView';
import {
  exportIllustrationsplanPdfBytes,
  exportIllustrationsplanSvgString,
  renderIllustrationsplanPngDataUrl,
} from '../../../sheet/illustrationSheet';
import { exportSectionPdfBytes, exportSectionSvg } from '../../../sheet/sectionSheet';
import { createSbkSheetModel } from '../../../sheet/sheetModel';
import { exportPlankartaPdfBytes, renderSheetToCanvas } from '../../../sheet/sheetPdf';
import { exportSolstudiePdfBytes } from '../../../sheet/solSheet';
import { exportVolymstudiePdfBytes } from '../../../sheet/volumeSheet';
import { buildVolumeObjMtl } from '../../../three/objExport';
import { renderVolumeSnapshot } from '../../../three/volumeScene';
import { I18N_SV } from '../../i18n-sv';
import {
  computeKeyFiguresForState,
  computeSectionProfilesForState,
  getFramelessStudioDoc,
  resolveEnvelopeForState,
} from './deliveryZip';
import {
  dataUrlToBytes,
  sanitizeSlug,
  type MakeActionBtnFn,
  type PlanbeskrivningUiState,
  type Step5State,
} from './types';

export function buildGroupSheets(params: {
  readonly state: Step5State;
  readonly project: PlanProject;
  readonly metadata: PlanMetadata | null;
  readonly gkItems: readonly GrundkartaLayerRenderItem[];
  readonly baseName: string;
  readonly ensurePlanGeometry: (exportLabel: string) => void;
  readonly makeActionBtn: MakeActionBtnFn;
  readonly withDownloadNote: (msg: string) => string;
}): HTMLElement {
  const {
    state,
    project,
    metadata,
    gkItems,
    baseName,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  } = params;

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
  return groupSheets;
}

export function buildGroupStudies(params: {
  readonly state: Step5State;
  readonly project: PlanProject;
  readonly metadata: PlanMetadata | null;
  readonly gkItems: readonly GrundkartaLayerRenderItem[];
  readonly baseName: string;
  readonly getCurrentPbState: () => PlanbeskrivningUiState | null;
  readonly ensurePlanGeometry: (exportLabel: string) => void;
  readonly makeActionBtn: MakeActionBtnFn;
  readonly withDownloadNote: (msg: string) => string;
}): HTMLElement {
  const {
    state,
    project,
    metadata,
    gkItems,
    baseName,
    getCurrentPbState,
    ensurePlanGeometry,
    makeActionBtn,
    withDownloadNote,
  } = params;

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
      const currentPbState = getCurrentPbState();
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
  return groupStudies;
}
