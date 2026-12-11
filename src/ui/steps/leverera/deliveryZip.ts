import { zipSync } from 'fflate';
import {
  BoverketCatalog,
  build3dEnvelope,
  buildDeliveryManifest,
  computePlanKeyFigures,
  computeSectionProfile,
  createDefaultStudioDocument,
  exportDetaljplanNgpV4,
  exportPlanbeskrivningNgpV2,
  extractGkBuildingFeatures,
  formatCrossValidationMarkdown,
  formatKeyFiguresCsv,
  validateDetaljplan,
  validateNgpReadiness,
  type Envelope3DResult,
  type IllustrationStudioDocument,
  type PageFormat,
  type PlanKeyFiguresReport,
  type PlanProject,
  type SectionGrundkartaInput,
  type SectionProfile,
  type ValidationReport,
} from '../../../engine';
import {
  buildPlanbeskrivningDraftDocxBytes,
  writeTaggedDocx,
} from '../../../io/docxPlanbeskrivning';
import { exportPlanToDxfString } from '../../../io/dxfExport';
import { exportGpkg, getCachedEngineFeaturesForGpkgLayer } from '../../../io/gpkg';
import { buildSamradsvyHtml } from '../../../io/samradsvyExport';
import {
  getFilteredGkSublayerFeatures,
  type GrundkartaLayerRenderItem,
} from '../../../render/mapView';
import {
  exportIllustrationsplanPdfBytes,
  exportIllustrationsplanSvgString,
  renderIllustrationsplanPngDataUrl,
} from '../../../sheet/illustrationSheet';
import { exportSectionPdfBytes, exportSectionSvg } from '../../../sheet/sectionSheet';
import { createSbkSheetModel } from '../../../sheet/sheetModel';
import { exportPlankartaPdfBytes } from '../../../sheet/sheetPdf';
import { buildGrundkartaItemsForSheet, buildPlanProjectForSheet } from '../step4Blad';
import {
  assertLegalOnlyNgpCollection,
  buildNgpManifestPayload,
  buildPurePlanGpkgDoc,
  sha256Hex,
} from './cryptoAndNgp';
import {
  dataUrlToBytes,
  sanitizeSlug,
  type DeliveryAttachmentSelection,
  type Step5State,
} from './types';

export function computeKeyFiguresForState(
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

export function computeSectionProfilesForState(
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

export function getFramelessStudioDoc(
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

export function resolveEnvelopeForState(project: PlanProject): Envelope3DResult {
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
