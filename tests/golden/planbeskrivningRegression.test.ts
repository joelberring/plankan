import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  BoverketCatalog,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  SOL_DATE_PRESETS,
  SOL_DEFAULT_HOURS,
  extractPlanMetadata,
  gpkgLayersToEngineLayers,
} from '../../src/engine';
import {
  generatePlanbeskrivningDraftSections,
  validateNgpReadiness,
} from '../../src/engine/planbeskrivningNgp';
import {
  buildPlanbeskrivningDraftDocxBytes,
  parseUntaggedDocx,
  readTaggedDocx,
  writeTaggedDocx,
} from '../../src/io/docxPlanbeskrivning';
import { loadGpkg } from '../../src/io/gpkg';
import { buildDeliveryZipBytes } from '../../src/ui/steps/step5Leverera';
import { readDemoBytes } from '../setup';

describe('Planbeskrivning Gate 2 Regression Probes', () => {
  it('does not duplicate document sections when re-tagging or zipping a generated draft .docx', async () => {
    const doc = await loadGpkg(readDemoBytes());
    const layers = gpkgLayersToEngineLayers(doc.layers);
    const meta = extractPlanMetadata(layers.planomrade);
    const catalog = BoverketCatalog.load();

    const draftSections = generatePlanbeskrivningDraftSections(layers, meta, catalog);
    const draftBytes = buildPlanbeskrivningDraftDocxBytes(draftSections, meta);
    const readiness = validateNgpReadiness(layers, meta, draftSections, catalog);

    // Direct re-tag of draftBytes with draftSections (blockIndices=[], sdtId=undefined)
    const retagged = writeTaggedDocx(draftBytes, draftSections, meta, {
      reorganizeToStandard: false,
    });
    const retaggedDocXml = strFromU8(unzipSync(retagged)['word/document.xml']);
    expect(retaggedDocXml.split('1. Detaljplanens syfte').length - 1).toBe(1);
    expect(readTaggedDocx(retagged).sections.length).toBe(draftSections.length);
    expect(parseUntaggedDocx(retagged).sections.length).toBe(draftSections.length);

    // Full delivery ZIP flow (mirrors step5Leverera.ts createDraftBtn -> buildDeliveryZipBytes)
    const { zipBytes } = await buildDeliveryZipBytes(
      {
        planDoc: doc,
        planFileName: 'demo_kvarter.gpkg',
        grundkartaDoc: null,
        grundkartaFileName: null,
        grundkartaLayers: [],
        sheetConfig: {
          pageFormat: 'A3',
          orientation: 'landscape',
          scale: 500,
          autoScale: true,
          profileId: 'boverket_standard',
          columns: 'auto',
        },
        displayOptions: {},
        illustrationStyleId: 'arkitekt',
        volumeStyleId: 'material',
        solstudieDates: SOL_DATE_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.dateIso),
        solstudieHours: [...SOL_DEFAULT_HOURS],
        solstudieOverrides: {
          defaultExistingHeightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
          buildingHeightById: {},
          demolishedBuildingIds: [],
        },
        planbeskrivningState: {
          sections: draftSections,
          sourceDocxBytes: draftBytes,
          sourceFileName: 'planbeskrivning_utkast.docx',
          readinessReport: readiness,
          docMeta: null,
        },
        feedback: null,
      },
      { planbeskrivning: true },
    );

    const zipEntries = unzipSync(zipBytes);
    const taggedDocx = zipEntries['planbeskrivning_taggad.docx'];
    expect(taggedDocx).toBeDefined();
    const zipDocXml = strFromU8(unzipSync(taggedDocx)['word/document.xml']);
    expect(zipDocXml.split('1. Detaljplanens syfte').length - 1).toBe(1);
    expect(parseUntaggedDocx(taggedDocx).sections.length).toBe(draftSections.length);
  });

  it('does not coerce empty-string genomforandetid_ar to 0 år in cross-validation metadata check', async () => {
    const doc = await loadGpkg(readDemoBytes());
    const layers = gpkgLayersToEngineLayers(doc.layers);
    const meta = extractPlanMetadata(layers.planomrade)!;
    const catalog = BoverketCatalog.load();

    const draftSections = generatePlanbeskrivningDraftSections(layers, meta, catalog);
    const emptyGtidMeta = { ...meta, genomforandetid_ar: '' as unknown as number };
    const report = validateNgpReadiness(layers, emptyGtidMeta, draftSections, catalog);

    expect(report.metadataMismatches.some((m) => m.includes('0 år'))).toBe(false);
  });
});
