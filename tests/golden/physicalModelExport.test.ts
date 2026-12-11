import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { CATALOG_ATTRIBUTION } from '../../src/engine/catalog';
import { buildPavingCardboardCutout } from '../../src/engine/pavingCutout';
import {
  buildPhysicalModelBuildings,
  computeModelFrame,
  createDefaultPhysicalModelConfig,
  type PhysicalModelBuildingMesh,
} from '../../src/engine/physicalModel';
import {
  buildTerrainDemGrid,
  buildTerrainMesh3d,
  extractTerrainSlices,
  sampleTerrainZ,
} from '../../src/engine/terrainSlices';
import type { EngineFeature, PlanLayersMap, PlanMetadata, Polygon2D, Ring2D } from '../../src/engine/types';
import { buildSyntheticPhysicalModelFixture } from '../fixtures/syntheticPhysicalModel';
import {
  exportAssemblyKeyPdf,
  exportPavingCardboardDxf,
  exportPavingCardboardPaginatedDxf,
  exportPavingCardboardPaginatedSvg,
  exportPavingCardboardPdf,
  exportPavingCardboardSvg,
  exportPhysicalModelZip,
  exportTerrainSlicesDxf,
  exportTerrainSlicesPaginatedDxf,
  exportTerrainSlicesPaginatedSvg,
  exportTerrainSlicesSvg,
} from '../../src/io/modelPackageExport';
import {
  exportPhysicalBuildingsToBinaryStl,
  exportPhysicalBuildingsToObj,
  exportTerrainMeshToBinaryStl,
  inspectBinaryStl,
  validateBinaryStlWatertight,
  validateMeshWatertight,
} from '../../src/three/stlExport';

function makeRectRing(x0: number, y0: number, x1: number, y1: number): Ring2D {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}

function assertValidBinaryStl(
  bytes: Uint8Array,
  opts: { expectNonEmpty?: boolean; expectPositiveSignedVolume?: boolean } = {},
): { triangleCount: number; minMm: readonly [number, number, number]; maxMm: readonly [number, number, number] } {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(84);
  const headerPrefix = strFromU8(bytes.slice(0, 5));
  expect(headerPrefix.toLowerCase()).not.toBe('solid');

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = view.getUint32(80, true);
  expect(bytes.byteLength).toBe(84 + 50 * triCount);
  if (opts.expectNonEmpty !== false) {
    expect(triCount).toBeGreaterThan(0);
  }

  let signedVol6 = 0;
  for (let i = 0; i < triCount; i++) {
    const off = 84 + i * 50;
    const nx = view.getFloat32(off, true);
    const ny = view.getFloat32(off + 4, true);
    const nz = view.getFloat32(off + 8, true);
    expect(Number.isFinite(nx)).toBe(true);
    expect(Number.isFinite(ny)).toBe(true);
    expect(Number.isFinite(nz)).toBe(true);
    const nLen = Math.hypot(nx, ny, nz);
    expect(nLen).toBeCloseTo(1.0, 4);

    const ax = view.getFloat32(off + 12, true);
    const ay = view.getFloat32(off + 16, true);
    const az = view.getFloat32(off + 20, true);
    const bx = view.getFloat32(off + 24, true);
    const by = view.getFloat32(off + 28, true);
    const bz = view.getFloat32(off + 32, true);
    const cx = view.getFloat32(off + 36, true);
    const cy = view.getFloat32(off + 40, true);
    const cz = view.getFloat32(off + 44, true);

    for (const v of [ax, ay, az, bx, by, bz, cx, cy, cz]) {
      expect(Number.isFinite(v)).toBe(true);
    }

    const cxProdX = by * cz - bz * cy;
    const cxProdY = bz * cx - bx * cz;
    const cxProdZ = bx * cy - by * cx;
    signedVol6 += ax * cxProdX + ay * cxProdY + az * cxProdZ;
  }

  if (opts.expectPositiveSignedVolume) {
    expect(signedVol6).toBeGreaterThan(0);
  }

  const stats = inspectBinaryStl(bytes);
  expect(stats.triangleCount).toBe(triCount);
  expect(stats.byteLength).toBe(bytes.byteLength);
  return stats;
}

function buildTestScenario() {
  const E0 = 150_000;
  const N0 = 6_570_000;

  const planRect: Polygon2D = [makeRectRing(E0 - 45, N0 - 35, E0 + 45, N0 + 35)];
  const planLayers: PlanLayersMap = {
    planomrade: [
      {
        fid: 1,
        geometry: { type: 'Polygon', coordinates: planRect },
        properties: { objekt_uuid: 'plan-1', plannamn: 'Kvarteret Modellen' },
      },
    ],
    anvandningsomrade: [
      {
        fid: 2,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 30, N0 - 20, E0 + 10, N0 + 20)] },
        properties: {
          objekt_uuid: 'anv-b',
          primar_beteckning: 'B',
          kombinerad_beteckning: 'B',
          anvandningsform: 'Kvartersmark',
          farg_namn: 'Gul',
        },
      },
      {
        fid: 3,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 + 10, N0 - 35, E0 + 45, N0 + 35)] },
        properties: {
          objekt_uuid: 'anv-gata',
          primar_beteckning: 'GATA',
          kombinerad_beteckning: 'GATA',
          anvandningsform: 'Allmän plats',
          farg_namn: 'Grå',
        },
      },
    ],
    egenskapsomrade: [
      {
        fid: 4,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 30, N0 - 20, E0 + 10, N0 + 20)] },
        properties: {
          objekt_uuid: 'eg-h1',
          beteckning: 'h1',
          kategori: 'Utnyttjandegrad',
          varde_numeriskt: 14.0,
          enhet: 'm',
        },
      },
      {
        fid: 5,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 30, N0 - 20, E0 + 10, N0 + 20)] },
        properties: {
          objekt_uuid: 'eg-tak',
          beteckning: 'o1',
          kategori: 'Utformning',
          takform: 'sadeltak',
          varde_numeriskt: 28,
          enhet: 'grader',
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

  const gkContours: EngineFeature[] = [
    {
      fid: 10,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 - 110, N0 - 140, 10],
          [E0 - 110, N0 + 140, 10],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB' },
    },
    {
      fid: 11,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 - 30, N0 - 140, 12],
          [E0 - 30, N0 + 140, 12],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB' },
    },
    {
      fid: 12,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + 40, N0 - 140, 14],
          [E0 + 40, N0 + 140, 14],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB' },
    },
    {
      fid: 13,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + 110, N0 - 140, 16],
          [E0 + 110, N0 + 140, 16],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB' },
    },
  ];

  const gkBuildings: EngineFeature[] = [
    {
      fid: 20,
      geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 80, N0 - 15, E0 - 60, N0 + 15)] },
      properties: { dxf_layer: 'Bostadsbyggnad', hojd_m: 9.0, takform: 'sadeltak', takvinkel: 25 },
    },
    {
      fid: 21,
      geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 + 60, N0 - 10, E0 + 80, N0 + 10)] },
      properties: { dxf_layer: 'Bostadsbyggnad', hojd_m: 7.5, takform: 'platt', takvinkel: 0 },
    },
  ];

  const gkRoadAndCurb: EngineFeature[] = [
    {
      fid: 30,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + 11, N0 - 80],
          [E0 + 11, N0 + 80],
        ],
      },
      properties: { dxf_layer: 'Kantsten - glhB' },
    },
    {
      fid: 31,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + 25, N0 - 80],
          [E0 + 25, N0 + 80],
        ],
      },
      properties: { dxf_layer: 'Vagmitt' },
    },
  ];

  const meta: PlanMetadata = {
    plan_uuid: '22222222-2222-4222-8222-222222222222',
    kommunkod: '0180',
    kommunnamn: 'Stockholm',
    plannamn: 'Detaljplan för Kvarteret Modellen',
    diarienummer: '2026-0101',
    aktbeteckning: null,
    lagrum: 'PBL 2010:900',
    status: 'Samråd',
    skede: 'Samråd',
    datum_paborjad: null,
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 5,
    huvudmannaskap: 'Kommunalt',
    crs_plan: 'EPSG:3011',
    crs_hojd: 'RH 2000',
    grundkarta_datum: null,
    upprattad_av: null,
    katalog_release: '7 (20251201)',
    stadsdel: null,
    planchef: null,
    planhandlaggare: null,
    kartingenjor: null,
  };

  return { planLayers, gkContours, gkBuildings, gkRoadAndCurb, meta };
}

describe('physicalModelExport (Spår B del 2)', () => {
  it('exports watertight binary STL in flat_grid (Z=0, 4 mm spacing, plinth height kept) and terrain_coords + terrain mesh STL + OBJ/MTL', () => {
    const { planLayers, gkContours, gkBuildings } = buildTestScenario();
    const cfgFlat = createDefaultPhysicalModelConfig({
      scaleDenominator: 500,
      marginM: 60,
      sockelDepthM: 2,
      stlLayoutMode: 'flat_grid',
      terrainMode: 'stepped',
    });
    const frame = computeModelFrame(planLayers, cfgFlat);
    const grid = buildTerrainDemGrid(planLayers, gkContours, [], frame, 4);
    const buildings = buildPhysicalModelBuildings(planLayers, gkBuildings, grid, cfgFlat);
    expect(buildings.length).toBeGreaterThanOrEqual(3); // >=1 proposal + 2 surrounding

    // 1. flat_grid STL: Z starts at 0, 4 mm spacing between buildings, preserves plinth height
    const flatAllStl = exportPhysicalBuildingsToBinaryStl(buildings, cfgFlat, 'all');
    const flatStats = assertValidBinaryStl(flatAllStl, { expectPositiveSignedVolume: true });
    expect(flatStats.minMm[2]).toBeCloseTo(0.0, 4);

    // Check individual building heights & 4 mm horizontal gap on the two surrounding buildings
    const surrounding = buildings.filter((b) => b.kind === 'surrounding');
    expect(surrounding).toHaveLength(2);
    const surrFlatStl = exportPhysicalBuildingsToBinaryStl(buildings, cfgFlat, 'surrounding');
    const surrStats = assertValidBinaryStl(surrFlatStl, { expectPositiveSignedVolume: true });
    expect(surrStats.minMm[2]).toBeCloseTo(0.0, 4);

    // Building 0 footprint is 20m wide (40mm @ 1:500) and Building 1 is 20m wide (40mm @ 1:500),
    // placed side-by-side with 4 mm gap => total X span = 40 + 4 + 40 = 84 mm!
    expect(surrStats.minMm[0]).toBeCloseTo(0.0, 3);
    expect(surrStats.maxMm[0]).toBeCloseTo(40 + 4 + 40, 2);

    // Each building preserves exact terrain-related plinth + building height (ridgeZ - baseZ) * 2 mm
    const expectedMaxSurrHeightMm = Math.max(
      ...surrounding.map((b) => (b.ridgeZ - b.baseZ) * frame.mmPerM),
    );
    expect(surrStats.maxMm[2]).toBeCloseTo(expectedMaxSurrHeightMm, 2);

    // Proposal STL
    const propFlatStl = exportPhysicalBuildingsToBinaryStl(buildings, cfgFlat, 'proposal');
    const propFlatStats = assertValidBinaryStl(propFlatStl, { expectPositiveSignedVolume: true });
    expect(propFlatStats.minMm[2]).toBeCloseTo(0.0, 4);

    // 2. terrain_coords STL: real elevation including sockelDepthM
    const cfgTerrain = { ...cfgFlat, stlLayoutMode: 'terrain_coords' as const };
    const propTerrainStl = exportPhysicalBuildingsToBinaryStl(buildings, cfgTerrain, 'proposal');
    const propTerrainStats = assertValidBinaryStl(propTerrainStl, {
      expectPositiveSignedVolume: true,
    });
    const proposals = buildings.filter((b) => b.kind === 'proposal');
    const minPropBaseMm = Math.min(...proposals.map((b) => b.baseZ * frame.mmPerM));
    const maxPropRidgeMm = Math.max(...proposals.map((b) => b.ridgeZ * frame.mmPerM));
    expect(propTerrainStats.minMm[2]).toBeCloseTo(minPropBaseMm, 2);
    expect(propTerrainStats.maxMm[2]).toBeCloseTo(maxPropRidgeMm, 2);
    expect(propTerrainStats.minMm[2]).toBeGreaterThan(10); // elevated terrain RH2000

    // 3. Watertight 3D terrain mesh STL (stepped & smooth) + buildings STL watertightness
    const steppedMesh = buildTerrainMesh3d(grid, cfgTerrain, 'stepped');
    const smoothMesh = buildTerrainMesh3d(grid, cfgTerrain, 'smooth');
    const steppedStl = exportTerrainMeshToBinaryStl(steppedMesh, cfgTerrain);
    const smoothStl = exportTerrainMeshToBinaryStl(smoothMesh, cfgTerrain);
    const steppedStats = assertValidBinaryStl(steppedStl, { expectPositiveSignedVolume: true });
    const smoothStats = assertValidBinaryStl(smoothStl, { expectPositiveSignedVolume: true });
    expect(steppedStats.maxMm[0] - steppedStats.minMm[0]).toBeCloseTo(frame.widthMm, 1);
    expect(smoothStats.maxMm[0] - smoothStats.minMm[0]).toBeCloseTo(frame.widthMm, 1);
    expect(steppedStats.minMm[0]).toBeCloseTo(0, 3);
    expect(steppedStats.minMm[1]).toBeCloseTo(0, 3);
    expect(steppedStats.minMm[2]).toBeCloseTo(0, 3);
    expect(smoothStats.minMm[0]).toBeCloseTo(0, 3);
    expect(smoothStats.minMm[1]).toBeCloseTo(0, 3);
    expect(smoothStats.minMm[2]).toBeCloseTo(0, 3);

    for (const [label, stlBytes] of [
      ['stepped terrain', steppedStl],
      ['smooth terrain', smoothStl],
      ['proposal buildings', propFlatStl],
      ['proposal buildings terrain_coords', propTerrainStl],
      ['surrounding buildings', surrFlatStl],
    ] as const) {
      const wt = validateBinaryStlWatertight(stlBytes);
      expect(wt.openEdges, `${label} openEdges`).toBe(0);
      expect(wt.nonManifoldEdges, `${label} nonManifoldEdges`).toBe(0);
      expect(wt.degenerateTriangles, `${label} degenerateTriangles`).toBe(0);
      expect(wt.isWatertight, `${label} isWatertight`).toBe(true);
    }
    expect(validateMeshWatertight(steppedMesh).isWatertight).toBe(true);
    expect(validateMeshWatertight(smoothMesh).isWatertight).toBe(true);

    // 4. OBJ + MTL export
    const objRes = exportPhysicalBuildingsToObj(buildings, cfgFlat);
    expect(objRes.obj).toContain(`mtllib ${objRes.mtlFilename}`);
    expect(objRes.obj).toContain('usemtl mat_forslag');
    expect(objRes.obj).toContain('usemtl mat_omgivning');
    expect(objRes.mtl).toContain('newmtl mat_forslag');
    expect(objRes.mtl).toContain('newmtl mat_omgivning');
    expect(objRes.faceCount).toBeGreaterThan(20);
  });

  it('exports DXF ($INSUNITS=4, required layers), SVG (mm viewBox), 1:1 PDF, Assembly Key PDF, and complete ZIP', async () => {
    const { planLayers, gkContours, gkBuildings, gkRoadAndCurb, meta } = buildTestScenario();
    const cfg = createDefaultPhysicalModelConfig({
      scaleDenominator: 500,
      marginM: 60,
      sockelDepthM: 2,
      stlLayoutMode: 'flat_grid',
      engravePlanBoundary: true,
    });
    const frame = computeModelFrame(planLayers, cfg);
    const grid = buildTerrainDemGrid(planLayers, gkContours, [], frame, 4);
    const buildings = buildPhysicalModelBuildings(planLayers, gkBuildings, grid, cfg);
    const slices = extractTerrainSlices(grid, cfg, buildings);
    const terrainMesh = buildTerrainMesh3d(grid, cfg, 'stepped');
    const cutout = buildPavingCardboardCutout(planLayers, gkRoadAndCurb, buildings, frame, cfg);

    // 1. Terrain slices DXF (both sheets and single level)
    const slicesDxf = exportTerrainSlicesDxf(slices, frame, { layout: 'sheets' });
    expect(slicesDxf).toContain('AC1015');
    expect(slicesDxf).toMatch(/\$INSUNITS\n70\n4\b/);
    expect(slicesDxf).toContain('\nCUT\n');
    expect(slicesDxf).toContain('\nSCORE_NEXT\n');
    expect(slicesDxf).toContain('\nSCORE_HUS\n');
    expect(slicesDxf).toContain('\nLABEL\n');

    const singleLevelDxf = exportTerrainSlicesDxf(slices, frame, { layout: 'levels', levelIndex: 0 });
    expect(singleLevelDxf).toMatch(/\$INSUNITS\n70\n4\b/);
    expect(singleLevelDxf).toContain('Skiva 1');

    // 2. Terrain slices SVG (exact mm viewBox)
    const slicesSvg = exportTerrainSlicesSvg(slices, frame, { layout: 'sheets' });
    expect(slicesSvg).toMatch(/width="[0-9.]+mm"/);
    expect(slicesSvg).toMatch(/height="[0-9.]+mm"/);
    expect(slicesSvg).toMatch(/viewBox="0 0 [0-9.]+ [0-9.]+"/);
    expect(slicesSvg).toContain('id="CUT"');
    expect(slicesSvg).toContain('id="SCORE_NEXT"');
    expect(slicesSvg).toContain('id="SCORE_HUS"');

    // 3. Paving cardboard DXF
    const pavingDxf = exportPavingCardboardDxf(cutout, frame);
    expect(pavingDxf).toContain('AC1015');
    expect(pavingDxf).toMatch(/\$INSUNITS\n70\n4\b/);
    expect(pavingDxf).toContain('\nCUT\n');
    expect(pavingDxf).toContain('\nMILL_KANTSTEN\n');
    expect(pavingDxf).toContain('\nMILL_DETALJ\n');
    expect(pavingDxf).toContain('\nREF\n');

    // 4. Paving cardboard SVG (exact model mm viewBox)
    const pavingSvg = exportPavingCardboardSvg(cutout, frame);
    expect(pavingSvg).toContain(`width="${Math.round(cutout.frameWidthMm)}mm"`);
    expect(pavingSvg).toContain(
      `viewBox="0 0 ${Math.round(cutout.frameWidthMm)} ${Math.round(cutout.frameHeightMm)}"`,
    );
    expect(pavingSvg).toContain('id="CUT"');
    expect(pavingSvg).toContain('id="MILL_KANTSTEN"');

    // 5. Paving cardboard 1:1 PDF
    const pavingPdf = await exportPavingCardboardPdf(cutout, frame);
    expect(strFromU8(pavingPdf.slice(0, 5))).toBe('%PDF-');
    const loadedPavingPdf = await PDFDocument.load(pavingPdf);
    expect(loadedPavingPdf.getPageCount()).toBe(1);
    const { width: ptW, height: ptH } = loadedPavingPdf.getPage(0).getSize();
    expect((ptW * 25.4) / 72).toBeGreaterThanOrEqual(cutout.frameWidthMm);
    expect((ptH * 25.4) / 72).toBeGreaterThanOrEqual(cutout.frameHeightMm);

    // 6. Assembly key PDF (including multi-page pagination check)
    const assemblyPdf = await exportAssemblyKeyPdf(buildings, frame, cfg, meta);
    expect(strFromU8(assemblyPdf.slice(0, 5))).toBe('%PDF-');
    const loadedAssemblyPdf = await PDFDocument.load(assemblyPdf);
    expect(loadedAssemblyPdf.getPageCount()).toBe(1);
    expect(loadedAssemblyPdf.getSubject()).toContain(CATALOG_ATTRIBUTION);

    // Overflow pagination check with > 42 buildings
    const manyBuildings: PhysicalModelBuildingMesh[] = Array.from({ length: 48 }, (_, i) => ({
      ...buildings[0],
      id: `extra-${i}`,
      label: i < 2 ? `P${i + 1}` : `B${i - 1}`,
      kind: i < 2 ? 'proposal' : 'surrounding',
    }));
    const multiPagePdf = await exportAssemblyKeyPdf(manyBuildings, frame, cfg, meta);
    const loadedMulti = await PDFDocument.load(multiPagePdf);
    expect(loadedMulti.getPageCount()).toBe(2);

    // 7. Complete ZIP package (with per-sheet ark_01..ark_NN DXF/SVG naming)
    const zipBytes = await exportPhysicalModelZip({
      buildings,
      terrainSlices: slices,
      terrainMesh,
      pavingCutout: cutout,
      frame,
      cfg,
      meta,
      workspace: '900x600',
    });
    const unzipped = unzipSync(zipBytes);
    const expectedFiles = [
      'hus_forslag.stl',
      'hus_omgivning.stl',
      'hus_alla.obj',
      'hus_alla.mtl',
      'mark_frigolit_1m_ark_01.dxf',
      'mark_frigolit_1m_ark_01.svg',
      'mark_3d_terrang.stl',
      'vag_hordgjort_papp_ark_01.dxf',
      'vag_hordgjort_papp_ark_01.svg',
      'vag_hordgjort_papp_1_1.pdf',
      'hus_monteringskarta.pdf',
      '00_modellinfo.txt',
    ];
    for (const fname of expectedFiles) {
      expect(unzipped[fname]).toBeDefined();
      expect(unzipped[fname].byteLength).toBeGreaterThan(0);
    }

    assertValidBinaryStl(unzipped['hus_forslag.stl'], { expectPositiveSignedVolume: true });
    assertValidBinaryStl(unzipped['hus_omgivning.stl'], { expectPositiveSignedVolume: true });
    assertValidBinaryStl(unzipped['mark_3d_terrang.stl'], { expectPositiveSignedVolume: true });
    expect(validateBinaryStlWatertight(unzipped['hus_forslag.stl']).isWatertight).toBe(true);
    expect(validateBinaryStlWatertight(unzipped['hus_omgivning.stl']).isWatertight).toBe(true);
    expect(validateBinaryStlWatertight(unzipped['mark_3d_terrang.stl']).isWatertight).toBe(true);
    expect(strFromU8(unzipped['vag_hordgjort_papp_1_1.pdf'].slice(0, 5))).toBe('%PDF-');
    expect(strFromU8(unzipped['hus_monteringskarta.pdf'].slice(0, 5))).toBe('%PDF-');
    expect(strFromU8(unzipped['00_modellinfo.txt'])).toContain(CATALOG_ATTRIBUTION);

    // 8. Paginated workspace export & oversized warning verification
    const slicesPagDxf = exportTerrainSlicesPaginatedDxf(slices, frame, { workspace: '900x600' });
    const slicesPagSvg = exportTerrainSlicesPaginatedSvg(slices, frame, { workspace: '900x600' });
    expect(slicesPagDxf.sheets.length).toBeGreaterThanOrEqual(2);
    expect(slicesPagSvg.sheets.length).toBe(slicesPagDxf.sheets.length);
    expect(slicesPagDxf.sheets[0].filename).toBe('mark_frigolit_1m_ark_01.dxf');
    expect(slicesPagDxf.sheets[1].filename).toBe('mark_frigolit_1m_ark_02.dxf');

    const smallPaving = exportPavingCardboardPaginatedDxf(cutout, frame, { workspace: '600x300' });
    const smallPavingSvg = exportPavingCardboardPaginatedSvg(cutout, frame, { workspace: '600x300' });
    expect(smallPaving.oversizedParts.length).toBeGreaterThan(0);
    expect(smallPaving.warning).toContain('delad modell');
    expect(smallPavingSvg.sheets[0].filename).toBe('vag_hordgjort_papp_ark_01.svg');
  });

  it('handles courtyard buildings with inner holes and empty-input edge cases cleanly', async () => {
    const E0 = 150_000;
    const N0 = 6_570_000;
    const courtyardPoly: Polygon2D = [
      makeRectRing(E0 - 30, N0 - 30, E0 + 30, N0 + 30),
      [
        [E0 - 12, N0 - 12],
        [E0 - 12, N0 + 12],
        [E0 + 12, N0 + 12],
        [E0 + 12, N0 - 12],
        [E0 - 12, N0 - 12],
      ],
    ];
    const planLayers: PlanLayersMap = {
      planomrade: [
        {
          fid: 1,
          geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 40, N0 - 40, E0 + 40, N0 + 40)] },
          properties: { objekt_uuid: 'p1', plannamn: 'Kringbyggd gård' },
        },
      ],
      anvandningsomrade: [
        {
          fid: 2,
          geometry: { type: 'Polygon', coordinates: courtyardPoly },
          properties: {
            objekt_uuid: 'b1',
            primar_beteckning: 'B',
            kombinerad_beteckning: 'B',
            anvandningsform: 'Kvartersmark',
          },
        },
      ],
      egenskapsomrade: [
        {
          fid: 3,
          geometry: { type: 'Polygon', coordinates: courtyardPoly },
          properties: {
            objekt_uuid: 'h1',
            beteckning: 'h1',
            kategori: 'Utnyttjandegrad',
            varde_numeriskt: 15,
            enhet: 'm',
          },
        },
        {
          fid: 4,
          geometry: { type: 'Polygon', coordinates: courtyardPoly },
          properties: {
            objekt_uuid: 'o1',
            beteckning: 'o1',
            kategori: 'Utformning',
            takform: 'sadeltak',
            varde_numeriskt: 20,
            enhet: 'grader',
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
    const cfg = createDefaultPhysicalModelConfig({ scaleDenominator: 500, stlLayoutMode: 'flat_grid' });
    const frame = computeModelFrame(planLayers, cfg);
    const grid = buildTerrainDemGrid(planLayers, [], [], frame, 5);
    const buildings = buildPhysicalModelBuildings(planLayers, [], grid, cfg);
    expect(buildings).toHaveLength(1);

    const courtyardStl = exportPhysicalBuildingsToBinaryStl(buildings, cfg, 'proposal');
    assertValidBinaryStl(courtyardStl, { expectPositiveSignedVolume: true });
    const courtyardWt = validateBinaryStlWatertight(courtyardStl);
    expect(courtyardWt.openEdges).toBe(0);
    expect(courtyardWt.nonManifoldEdges).toBe(0);
    expect(courtyardWt.isWatertight).toBe(true);

    // Checkerboard saddle terrain STL watertightness after Float32 STL export
    const saddleGrid = {
      ...grid,
      cols: 5,
      rows: 5,
      cellSizeXM: frame.widthM / 4,
      cellSizeYM: frame.heightM / 4,
      heights: Float64Array.from(
        [
          10, 12, 10, 12, 10,
          12, 10, 12, 10, 12,
          10, 12, 10, 12, 10,
          12, 10, 12, 10, 12,
          10, 12, 10, 12, 10,
        ],
      ),
      minZ: 10,
      maxZ: 12,
    };
    const saddleSteppedMesh = buildTerrainMesh3d(
      { ...saddleGrid, sampleZ: (x, y) => sampleTerrainZ(saddleGrid, x, y) },
      cfg,
      'stepped',
    );
    const saddleStl = exportTerrainMeshToBinaryStl(saddleSteppedMesh, cfg);
    assertValidBinaryStl(saddleStl, { expectPositiveSignedVolume: true });
    const saddleStlWt = validateBinaryStlWatertight(saddleStl);
    expect(saddleStlWt.openEdges).toBe(0);
    expect(saddleStlWt.nonManifoldEdges).toBe(0);
    expect(saddleStlWt.isWatertight).toBe(true);

    // Empty-input edge cases
    const emptyStl = exportPhysicalBuildingsToBinaryStl([], cfg, 'all');
    assertValidBinaryStl(emptyStl, { expectNonEmpty: false });
    expect(emptyStl.byteLength).toBe(84);

    const emptyDxf = exportTerrainSlicesDxf([], frame);
    expect(emptyDxf).toMatch(/\$INSUNITS\n70\n4\b/);
    const emptySvg = exportTerrainSlicesSvg([], frame);
    expect(emptySvg).toContain('<svg');
    const emptyAsmPdf = await exportAssemblyKeyPdf([], frame, cfg, null);
    expect(strFromU8(emptyAsmPdf.slice(0, 5))).toBe('%PDF-');
  });

  it('exports watertight STLs (B4), origin-shifted terrain STL (B5), closed road cutouts (B6), and UTF-8 Plankan/assumed-height package outputs for the synthetic fixture (B7, B11, B12)', async () => {
    const fx = buildSyntheticPhysicalModelFixture({ contourStepM: 2 });
    const frame = computeModelFrame(fx.planLayers, fx.cfg, fx.gkBuildings);
    const grid = buildTerrainDemGrid(fx.planLayers, fx.gkContours, fx.gkPoints, frame, 4);
    const buildings = buildPhysicalModelBuildings(fx.planLayers, fx.gkBuildings, grid, fx.cfg);
    const slices = extractTerrainSlices(grid, fx.cfg, buildings);
    const steppedMesh = buildTerrainMesh3d(grid, fx.cfg, 'stepped');
    const smoothMesh = buildTerrainMesh3d(grid, fx.cfg, 'smooth');
    const cutout = buildPavingCardboardCutout(
      fx.planLayers,
      fx.gkRoadAndPaving,
      buildings,
      frame,
      fx.cfg,
    );

    // B4 & B5: Terrain STL (stepped & smooth) watertightness and (0, 0, 0) min corner
    const steppedStl = exportTerrainMeshToBinaryStl(steppedMesh, fx.cfg);
    const smoothStl = exportTerrainMeshToBinaryStl(smoothMesh, fx.cfg);
    const steppedStats = assertValidBinaryStl(steppedStl, { expectPositiveSignedVolume: true });
    const smoothStats = assertValidBinaryStl(smoothStl, { expectPositiveSignedVolume: true });
    for (const stats of [steppedStats, smoothStats]) {
      expect(stats.minMm[0]).toBeCloseTo(0, 3);
      expect(stats.minMm[1]).toBeCloseTo(0, 3);
      expect(stats.minMm[2]).toBeCloseTo(0, 3);
    }

    const zipBytes = await exportPhysicalModelZip({
      buildings,
      terrainSlices: slices,
      terrainMesh: steppedMesh,
      pavingCutout: cutout,
      frame,
      cfg: fx.cfg,
      meta: fx.meta,
      workspace: '900x600',
    });
    const unzipped = unzipSync(zipBytes);

    for (const [label, bytes] of [
      ['synthetic proposal STL', unzipped['hus_forslag.stl']],
      ['synthetic surrounding STL', unzipped['hus_omgivning.stl']],
      ['synthetic stepped terrain STL', unzipped['mark_3d_terrang.stl']],
      ['synthetic smooth terrain STL', smoothStl],
    ] as const) {
      assertValidBinaryStl(bytes, { expectPositiveSignedVolume: true });
      const wt = validateBinaryStlWatertight(bytes);
      expect(wt.openEdges, `${label} openEdges`).toBe(0);
      expect(wt.nonManifoldEdges, `${label} nonManifoldEdges`).toBe(0);
      expect(wt.degenerateTriangles, `${label} degenerateTriangles`).toBe(0);
      expect(wt.isWatertight, `${label} isWatertight`).toBe(true);
    }

    // B5 inside ZIP terrain STL
    const zipTerrainStats = inspectBinaryStl(unzipped['mark_3d_terrang.stl']);
    expect(zipTerrainStats.minMm[0]).toBeCloseTo(0, 3);
    expect(zipTerrainStats.minMm[1]).toBeCloseTo(0, 3);
    expect(zipTerrainStats.minMm[2]).toBeCloseTo(0, 3);

    // B6: Closed Vägkant polygon in paving DXF/SVG
    expect(cutout.cutPolygonsMm.length).toBeGreaterThanOrEqual(2);
    expect(strFromU8(unzipped['vag_hordgjort_papp_ark_01.dxf'])).toContain('\nCUT\n');
    expect(strFromU8(unzipped['vag_hordgjort_papp_ark_01.svg'])).toContain('id="CUT"');

    // B7 & B11: Assembly key PDF & UTF-8 00_modellinfo.txt with "Plankan" + å, ä, ö (zero PLANVERKTYGET)
    expect(buildings.some((b) => b.isDefaultHeight === true)).toBe(true);
    const infoText = new TextDecoder('utf-8', { fatal: true }).decode(unzipped['00_modellinfo.txt']);
    expect(infoText).toContain('Plankan');
    expect(infoText).not.toMatch(/planverktyget/i);
    expect(infoText).toMatch(/[åäöÅÄÖ]/);
    expect(infoText).toContain('Antagen höjd:');
    expect(infoText).toContain('markerade med *');
    expect(infoText).toContain(CATALOG_ATTRIBUTION);

    const asmPdfBytes = unzipped['hus_monteringskarta.pdf'];
    expect(strFromU8(asmPdfBytes.slice(0, 5))).toBe('%PDF-');
    const loadedAsm = await PDFDocument.load(asmPdfBytes);
    expect(loadedAsm.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(loadedAsm.getSubject()).toContain(CATALOG_ATTRIBUTION);
    expect(loadedAsm.getCreator()).toBe('Plankan');
    expect(loadedAsm.getProducer() ?? '').not.toMatch(/planverktyget/i);
  });
});
