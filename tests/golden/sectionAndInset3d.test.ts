import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  buildSheetModel,
  computeDefaultSectionLine,
  computeSbkGeometry,
  computeSectionProfile,
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  DEFAULT_KORSMARK_HEIGHT_M,
  DEFAULT_UNDER_MARK_DEPTH_M,
  exportDetaljplanNgpV4,
  extractPlanMetadata,
  gpkgLayersToEngineLayers,
  type EngineFeature,
  type PlanLayersMap,
  type PlanProject,
  type SectionLineDef,
} from '../../src/engine';
import { loadGpkg } from '../../src/io/gpkg';
import {
  exportSectionPdfBytes,
  exportSectionSvg,
} from '../../src/sheet/sectionSheet';
import { exportPlankartaPdfBytes } from '../../src/sheet/sheetPdf';
import { createFontkitTextMeasurer } from '../../src/sheet/textLayout';
import { DEMO_GPKG_PATH, GRUNDKARTA_GPKG_PATH, readFileBytes } from '../setup';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_ENGINE_DIR = path.resolve(__dirname, '..', '..', 'src', 'engine');

/** Valid 4x4 RGBA PNG bytes for testing pdf-lib image embedding in Node without DOM. */
const TINY_PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAADklEQVR4nGNgGAWjgAoAAAEAAAFa8uQMAAAAAElFTkSuQmCC',
    'base64',
  ),
);

function buildSyntheticSectionProject(): PlanProject {
  const empty: PlanLayersMap = {
    planomrade: [
      {
        fid: 1,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142300, 6582300],
                [142400, 6582300],
                [142400, 6582360],
                [142300, 6582360],
                [142300, 6582300],
              ],
            ],
          ],
        },
        properties: {
          plan_uuid: '11111111-1111-4111-8111-111111111111',
          kommunkod: '0180',
          kommunnamn: 'Teststad',
          plannamn: 'Detaljplan för Kvarteret Sektionen',
          diarienummer: '2026-0042',
          lagrum: 'PBL 2010:900',
          crs_plan: 'EPSG:3011',
          crs_hojd: 'RH 2000',
          katalog_release: '7 (20251201)',
        },
      },
    ],
    anvandningsomrade: [
      {
        fid: 1,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142300, 6582300],
                [142370, 6582300],
                [142370, 6582360],
                [142300, 6582360],
                [142300, 6582300],
              ],
            ],
          ],
        },
        properties: {
          objekt_uuid: 'anv-b-1',
          primar_beteckning: 'B',
          kombinerad_beteckning: 'B',
          anvandningsform: 'Kvartersmark',
          farg_namn: 'Gul',
          formulering: 'Bostäder',
        },
      },
      {
        fid: 2,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142370, 6582300],
                [142400, 6582300],
                [142400, 6582360],
                [142370, 6582360],
                [142370, 6582300],
              ],
            ],
          ],
        },
        properties: {
          objekt_uuid: 'anv-gata-1',
          primar_beteckning: 'GATA',
          kombinerad_beteckning: 'GATA',
          anvandningsform: 'Allmän plats',
          farg_namn: 'Ljusgrå',
          formulering: 'Gata',
        },
      },
    ],
    egenskapsomrade: [
      // Prickmark along west edge [142300..142310]
      {
        fid: 1,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142300, 6582300],
                [142310, 6582300],
                [142310, 6582360],
                [142300, 6582360],
                [142300, 6582300],
              ],
            ],
          ],
        },
        properties: {
          objekt_uuid: 'eg-prick-1',
          symbol_typ: 'prickmark',
          beteckning: '',
          formulering: 'Marken får inte förses med byggnad',
          anvandningsform: 'Kvartersmark',
        },
      },
      // Korsmark accessory zone [142310..142325]
      {
        fid: 2,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142310, 6582300],
                [142325, 6582300],
                [142325, 6582360],
                [142310, 6582360],
                [142310, 6582300],
              ],
            ],
          ],
        },
        properties: {
          objekt_uuid: 'eg-kors-1',
          symbol_typ: 'korsmark',
          beteckning: '',
          formulering: 'Endast komplementbyggnad får uppföras',
          anvandningsform: 'Kvartersmark',
        },
      },
      // Under-mark garage zone [142325..142345]
      {
        fid: 3,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142325, 6582300],
                [142345, 6582300],
                [142345, 6582360],
                [142325, 6582360],
                [142325, 6582300],
              ],
            ],
          ],
        },
        properties: {
          objekt_uuid: 'eg-under-1',
          symbol_typ: 'under_mark',
          beteckning: '',
          formulering: 'Byggnadsverk under mark får uppföras',
          anvandningsform: 'Kvartersmark',
        },
      },
      // Height & Sadeltak on [142345..142370]
      {
        fid: 4,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142345, 6582300],
                [142370, 6582300],
                [142370, 6582360],
                [142345, 6582360],
                [142345, 6582300],
              ],
            ],
          ],
        },
        properties: {
          objekt_uuid: 'eg-h-1',
          beteckning: 'h1',
          kategori: 'Höjd på byggnadsverk',
          formulering: 'Högsta nockhöjd är 14,5 meter',
          anvandningsform: 'Kvartersmark',
        },
      },
      {
        fid: 5,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [142345, 6582300],
                [142370, 6582300],
                [142370, 6582360],
                [142345, 6582360],
                [142345, 6582300],
              ],
            ],
          ],
        },
        properties: {
          objekt_uuid: 'eg-f-1',
          beteckning: 'f1',
          kategori: 'Utformning',
          formulering: 'Tak ska utformas som sadeltak med taklutning 30 grader',
          anvandningsform: 'Kvartersmark',
        },
      },
    ],
    egenskapslinje: [],
    egenskapspunkt: [],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };

  return {
    crs: 'EPSG:3011',
    metadata: extractPlanMetadata(empty.planomrade),
    layers: empty,
  };
}

describe('Section Engine, Section Sheet Export & Plankarta 3D-Inset / Section Lines', () => {
  it('keeps src/engine/section.ts 100% free of DOM/browser imports and console.log', () => {
    const src = fs.readFileSync(path.join(SRC_ENGINE_DIR, 'section.ts'), 'utf8');
    expect(src).not.toMatch(/\bdocument\b|\bwindow\b|HTMLCanvasElement|console\.log/);
  });

  it('computes a sensible default section line across demo_kvarter.gpkg and cuts buildable + street zones', async () => {
    const doc = await loadGpkg(readFileBytes(DEMO_GPKG_PATH));
    const gkDoc = await loadGpkg(readFileBytes(GRUNDKARTA_GPKG_PATH));
    const layers = gpkgLayersToEngineLayers(doc.layers);
    const meta = extractPlanMetadata(layers.planomrade);
    const project: PlanProject = {
      crs: meta?.crs_plan ?? 'EPSG:3011',
      metadata: meta,
      layers,
    };

    const defLine = computeDefaultSectionLine(project);
    expect(defLine.id).toBe('sec_a');
    expect(defLine.label).toBe("A–A'");
    expect(Math.hypot(defLine.b[0] - defLine.a[0], defLine.b[1] - defLine.a[1])).toBeGreaterThan(20);

    const gkBuildings: EngineFeature[] = gkDoc.layers.gk_byggnader
      ? gpkgLayersToEngineLayers({ planomrade: gkDoc.layers.gk_byggnader }).planomrade
      : [];

    const profile = computeSectionProfile(project, defLine, {
      layers: [{ kind: 'gk_byggnader', features: gkBuildings }],
    });
    expect(profile.lengthM).toBeGreaterThan(20);
    expect(profile.groundSamples.length).toBeGreaterThanOrEqual(4);
    expect(profile.legalSpans.some((s) => s.kind === 'byggratt')).toBe(true);
    expect(profile.buildingCuts.length).toBeGreaterThan(0);

    // Ensure NGP export remains strictly isolated from illustration/section/3D data
    const ngp = exportDetaljplanNgpV4(layers, meta, { sourceCrs: 'EPSG:3011' });
    const bad = ngp.features.filter((f) => {
      const typ = String(f.properties.objekt_typ ?? '').toLowerCase();
      return typ.includes('illustration') || typ.includes('byggratt') || typ.includes('sektion');
    });
    expect(bad).toEqual([]);
  });

  it('computes legal, illustrative, and combined profiles with prickmark, korsmark, under_mark, sadeltak & existing buildings', () => {
    const project = buildSyntheticSectionProject();
    const line: SectionLineDef = {
      id: 'sec_test',
      label: "A–A'",
      a: [142285, 6582330],
      b: [142420, 6582330],
      mode: 'combined',
      verticalScale: 1.5,
    };

    const existingBuilding = {
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [142288, 6582320],
            [142297, 6582320],
            [142297, 6582340],
            [142288, 6582340],
            [142288, 6582320],
          ],
        ],
      },
      properties: { objekt_uuid: 'ex-1', namn: 'Grannhus' },
    };

    const contourLine = {
      geometry: {
        type: 'LineString',
        coordinates: [
          [142330, 6582290, 12.5],
          [142330, 6582370, 12.5],
        ],
      },
      properties: { hojd: 12.5 },
    };

    const combined = computeSectionProfile(project, line, {
      layers: [
        { kind: 'gk_byggnader', geometry: existingBuilding.geometry, properties: existingBuilding.properties },
        { kind: 'gk_hojdkurvor', geometry: contourLine.geometry, properties: contourLine.properties },
      ],
    });

    expect(combined.verticalScale).toBe(1.5);
    expect(combined.groundSamples.some((g) => Math.abs(g.z - 12.5) < 0.1)).toBe(true);

    const prick = combined.legalSpans.find((s) => s.kind === 'prickmark');
    const kors = combined.legalSpans.find((s) => s.kind === 'korsmark');
    const under = combined.legalSpans.find((s) => s.kind === 'under_mark');
    const main = combined.legalSpans.find((s) => s.kind === 'byggratt');
    const street = combined.legalSpans.find((s) => s.kind === 'allman_plats');

    expect(prick?.maxHeightM).toBe(0);
    expect(kors?.maxHeightM).toBeCloseTo(DEFAULT_KORSMARK_HEIGHT_M, 1);
    expect(under?.maxHeightM).toBeCloseTo(DEFAULT_UNDER_MARK_DEPTH_M, 1);
    expect(main).toBeDefined();
    expect(main?.roofType).toBe('sadeltak');
    expect(main?.roofProfile.length).toBeGreaterThanOrEqual(2);
    expect(main?.topZ).toBeCloseTo(12.5 + 14.5, 1);
    expect(street?.bfsBeteckning).toBe('GATA');

    const exCut = combined.buildingCuts.find((c) => c.kind === 'existing_building');
    expect(exCut).toBeDefined();
    expect(exCut?.heightM).toBe(DEFAULT_EXISTING_BUILDING_HEIGHT_M);

    // Legal mode excludes buildingCuts; Illustrative mode excludes legalSpans
    const legalOnly = computeSectionProfile(project, { ...line, mode: 'legal' });
    expect(legalOnly.legalSpans.length).toBeGreaterThan(0);
    expect(legalOnly.buildingCuts.length).toBe(0);

    const illOnly = computeSectionProfile(project, { ...line, mode: 'illustrative' }, {
      layers: [{ kind: 'gk_byggnader', geometry: existingBuilding.geometry, properties: existingBuilding.properties }],
    });
    expect(illOnly.legalSpans.length).toBe(0);
    expect(illOnly.buildingCuts.some((c) => c.kind === 'existing_building')).toBe(true);

    // Flipped direction swaps endpoint labels
    const flipped = computeSectionProfile(project, { ...line, flip: true });
    expect(flipped.labelA).toBe("A'");
    expect(flipped.labelB).toBe('A');
  });

  it('exports valid vector SVG and PDF bytes for legal, illustrative, and combined section sheets', async () => {
    const project = buildSyntheticSectionProject();
    const line = computeDefaultSectionLine(project);

    const legalProf = computeSectionProfile(project, { ...line, mode: 'legal' });
    const illProf = computeSectionProfile(project, { ...line, mode: 'illustrative' });
    const combProf = computeSectionProfile(project, { ...line, mode: 'combined', verticalScale: 2 });

    const svgLegal = exportSectionSvg(legalProf, { project });
    expect(svgLegal).toContain('<svg ');
    expect(svgLegal).toContain('SEKTION');
    expect(svgLegal).toContain('Källa: Boverket, Planbestämmelsekatalogen');
    expect(svgLegal).toContain('NYCKELKARTA');

    const svgIll = exportSectionSvg(illProf, { project });
    expect(svgIll).toContain('Ej juridiskt bindande illustration');

    const svgComb = exportSectionSvg(combProf, { project });
    expect(svgComb).toContain('2×');
    expect(svgComb).toContain('Källa: Boverket, Planbestämmelsekatalogen');

    const pdfBytes = await exportSectionPdfBytes(combProf, project);
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
    expect(new TextDecoder('ascii').decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it('reserves inset3d box on computeSbkGeometry and exports Plankarta PDF with section lines & embedded 3D PNG', async () => {
    const project = buildSyntheticSectionProject();
    const line = computeDefaultSectionLine(project);
    const measurer = createFontkitTextMeasurer();

    // 1. Default layout has no inset3d box (preserves golden SBK geometry)
    const boxesDefault = computeSbkGeometry({ pageFormat: 'B2', orientation: 'landscape' }, 1);
    expect(boxesDefault['inset3d']).toBeUndefined();

    // 2. Wide sheet with show_3d_inset places inset3d in bottom strip without shrinking map
    const boxesWide = computeSbkGeometry(
      { pageFormat: 'B2', orientation: 'landscape', show_3d_inset: true },
      1,
    );
    expect(boxesWide['inset3d']).toBeDefined();
    expect(boxesWide['map']).toEqual(boxesDefault['map']);
    expect(boxesWide['inset3d'][0]).toBeGreaterThanOrEqual(
      boxesWide['legend'][0] + boxesWide['legend'][2],
    );
    expect(boxesWide['inset3d'][0] + boxesWide['inset3d'][2]).toBeLessThanOrEqual(
      boxesWide['titleblock'][0],
    );

    // 3. Narrow portrait sheet with full bottom strip reserves a clean band above bottom strip
    const boxesNarrowDefault = computeSbkGeometry(
      { pageFormat: 'A4', orientation: 'portrait' },
      1,
    );
    const boxesNarrowInset = computeSbkGeometry(
      { pageFormat: 'A4', orientation: 'portrait', show_3d_inset: true },
      1,
    );
    expect(boxesNarrowInset['inset3d']).toBeDefined();
    expect(boxesNarrowInset['map'][3]).toBeLessThan(boxesNarrowDefault['map'][3]);
    expect(boxesNarrowInset['inset3d'][1]).toBeGreaterThan(
      boxesNarrowInset['map'][1] + boxesNarrowInset['map'][3],
    );

    // 4. Export Plankarta PDF with showSectionLines + show3dInset + embedded PNG bytes
    const model = buildSheetModel(
      project,
      false,
      {
        pageFormat: 'B2',
        orientation: 'landscape',
        scale: 500,
        profileId: 'stockholm_stil',
        show_section_lines: true,
        show_3d_inset: true,
        section_lines: [line],
      },
      {
        show_section_lines: true,
        show_3d_inset: true,
      },
      measurer,
    );
    expect(model.boxes['inset3d']).toBeDefined();
    const sec1 = model.provisionsColumns.flat().find((b) => b.sectionNum === 1);
    expect(
      sec1?.subgroups.some((sg) => sg.rows.some((r) => r.symbolKind === 'snittlinje')),
    ).toBe(true);

    const pdfBytes = await exportPlankartaPdfBytes(model, project, [], {
      showSectionLines: true,
      sectionLines: [line],
      show3dInset: true,
      inset3dPngBytes: TINY_PNG_BYTES,
    });
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
    expect(new TextDecoder('ascii').decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    const loadedPdf = await PDFDocument.load(pdfBytes);
    expect(loadedPdf.getPageCount()).toBe(1);
    // Verify embedded PNG XObject exists in PDF bytes
    const rawAscii = new TextDecoder('latin1').decode(pdfBytes);
    expect(rawAscii).toContain('/Subtype /Image');
  });
});
