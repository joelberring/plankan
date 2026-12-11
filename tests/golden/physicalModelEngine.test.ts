import { describe, expect, it } from 'vitest';
import {
  buildPhysicalModelBuildings,
  clipPolygonToModelFrame,
  clipPolylineToModelFrame,
  computeModelFrame,
  createDefaultPhysicalModelConfig,
  listSurroundingBuildingSummaries,
  modelLocalToWorld2D,
  worldToModelLocal2D,
} from '../../src/engine/physicalModel';
import {
  MAX_RECOMMENDED_SLICES,
  MODEL_WORKSPACE_PRESETS,
  buildTerrainDemGrid,
  buildTerrainMesh3d,
  computeEstimatedSliceCount,
  extractTerrainSlices,
  extractTerrainSlicesWithStatus,
  paginateTerrainSlicesToSheets,
  sampleTerrainZ,
  validateTerrainMeshWatertight,
} from '../../src/engine/terrainSlices';
import {
  buildPavingCardboardCutout,
  classifyCardboardSourceLayer,
  collectCardboardSourceLayers,
} from '../../src/engine/pavingCutout';
import {
  DEFAULT_EXISTING_BUILDING_HEIGHT_M,
  extractExistingBuildings,
} from '../../src/engine/shadows';
import type { EngineFeature, PlanLayersMap, Polygon2D, Ring2D } from '../../src/engine/types';
import { buildSyntheticPhysicalModelFixture } from '../fixtures/syntheticPhysicalModel';

function makeRectRing(x0: number, y0: number, x1: number, y1: number): Ring2D {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}

function makeEmptyPlanLayers(planRect: Polygon2D, extra?: Partial<PlanLayersMap>): PlanLayersMap {
  return {
    planomrade: [
      {
        fid: 1,
        geometry: { type: 'Polygon', coordinates: planRect },
        properties: { objekt_uuid: 'plan-1', plannamn: 'Testplan' },
      },
    ],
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
    ...extra,
  };
}

function ringArea2D(ring: readonly (readonly [number, number])[]): number {
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(0.5 * s);
}

describe('physicalModelEngine (Spår B del 1)', () => {
  const E0 = 150_000;
  const N0 = 6_570_000;

  it('computes ModelFrame larger than planomrade, exact 1:500 slice thickness (2 mm), and rotated local<->world roundtrip', () => {
    const planRect: Polygon2D = [makeRectRing(E0 - 40, N0 - 30, E0 + 40, N0 + 30)];
    const planLayers = makeEmptyPlanLayers(planRect);
    const cfg = createDefaultPhysicalModelConfig({
      scaleDenominator: 500,
      contourStepM: 1,
      marginM: 60,
      rotationDeg: 25,
      offsetEM: 10,
      offsetNM: -5,
    });

    const frame = computeModelFrame(planLayers, cfg);
    expect(frame.sliceThicknessMm).toBeCloseTo(2.0, 6);
    expect(frame.mmPerM).toBeCloseTo(2.0, 6);
    expect(frame.widthM).toBeGreaterThan(80 + 100);
    expect(frame.heightM).toBeGreaterThan(60 + 100);
    expect(frame.widthMm).toBeCloseTo(frame.widthM * 2, 3);
    expect(frame.heightMm).toBeCloseTo(frame.heightM * 2, 3);
    expect(frame.centerE).toBeCloseTo(E0 + 10, 6);
    expect(frame.centerN).toBeCloseTo(N0 - 5, 6);

    const [lx, ly] = worldToModelLocal2D(E0 + 23.5, N0 - 17.25, frame);
    const [we, wn] = modelLocalToWorld2D(lx, ly, frame);
    expect(we).toBeCloseTo(E0 + 23.5, 6);
    expect(wn).toBeCloseTo(N0 - 17.25, 6);

    // Clipping polygon & polyline against frame
    const hugePoly: Polygon2D = [makeRectRing(-500, -500, 500, 500)];
    const clippedPoly = clipPolygonToModelFrame(hugePoly, frame, 'local');
    expect(clippedPoly).toHaveLength(1);
    expect(ringArea2D(clippedPoly[0][0])).toBeCloseTo(frame.widthM * frame.heightM, 2);

    const lineAcross = [
      [-1000, 0],
      [1000, 0],
    ];
    const clippedLines = clipPolylineToModelFrame(lineAcross, frame, 'local');
    expect(clippedLines).toHaveLength(1);
    expect(clippedLines[0][0][0]).toBeCloseTo(-frame.widthM * 0.5, 4);
    expect(clippedLines[0][1][0]).toBeCloseTo(frame.widthM * 0.5, 4);
  });

  it('builds terrain DEM from 3D-Z, properties, text-labeled contours & spot heights, extracts 1m slices with exact SCORE_NEXT and <12mm2 filtering, and builds watertight 3D terrain meshes', () => {
    const planRect: Polygon2D = [makeRectRing(E0 - 40, N0 - 40, E0 + 40, N0 + 40)];
    const planLayers = makeEmptyPlanLayers(planRect, {
      egenskapspunkt: [
        {
          fid: 10,
          geometry: { type: 'Point', coordinates: [E0, N0] },
          properties: { symbol_typ: 'hojd_rh2000', varde_numeriskt: 12.0 },
        },
      ],
    });
    const cfg = createDefaultPhysicalModelConfig({
      scaleDenominator: 500,
      contourStepM: 1,
      marginM: 60,
      sockelDepthM: 2,
    });
    const frame = computeModelFrame(planLayers, cfg);

    // Sloping contours from E0-100 (10 m) to E0+100 (15 m) + text-labeled contour at 12 m + tiny peak for <12 mm2 filter
    const gkContours: EngineFeature[] = [
      {
        fid: 1,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 100, N0 - 150, 10],
            [E0 - 100, N0 + 150, 10],
          ],
        },
        properties: { dxf_layer: 'Hojdkurva - glhB' },
      },
      {
        fid: 2,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 50, N0 - 150],
            [E0 - 50, N0 + 150],
          ],
        },
        properties: { dxf_layer: 'Hojdkurva - glhB', hojd: '11' },
      },
      // Unlabeled contour resolved via nearby TEXT feature
      {
        fid: 3,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0, N0 - 150],
            [E0, N0 + 150],
          ],
        },
        properties: { dxf_layer: 'Hojdkurva - glhB' },
      },
      {
        fid: 4,
        geometry: { type: 'Point', coordinates: [E0 + 1.5, N0 + 10] },
        properties: { dxf_layer: '1 m - thB', entity_type: 'TEXT', text: '12' },
      },
      {
        fid: 5,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 + 50, N0 - 150],
            [E0 + 50, N0 + 150],
          ],
        },
        properties: { dxf_layer: 'Hojdkurva - glhB', elevation: 13 },
      },
      {
        fid: 6,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 + 100, N0 - 150],
            [E0 + 100, N0 + 150],
          ],
        },
        properties: { dxf_layer: 'Hojdkurva - glhB', hojd_m: 14 },
      },
    ];
    const gkPoints: EngineFeature[] = [
      // Tiny isolated spike at (E0+95, N0+95) = 15.2 m (will produce < 12 mm2 tip at 15 m if small)
      {
        fid: 7,
        geometry: { type: 'Point', coordinates: [E0 + 95, N0 + 95, 14.05] },
        properties: { dxf_layer: 'Markhojd' },
      },
    ];

    const grid = buildTerrainDemGrid(planLayers, gkContours, gkPoints, frame, 4);
    expect(grid.hasTerrainData).toBe(true);
    expect(sampleTerrainZ(grid, -50, 0)).toBeCloseTo(11.0, 1);
    expect(sampleTerrainZ(grid, 0, 0)).toBeCloseTo(12.0, 1);
    expect(sampleTerrainZ(grid, 50, 0)).toBeCloseTo(13.0, 1);
    expect(sampleTerrainZ(grid, 75, 0)).toBeGreaterThan(sampleTerrainZ(grid, 25, 0));

    const slices = extractTerrainSlices(grid, cfg);
    expect(slices.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < slices.length; i++) {
      expect(slices[i].thicknessMm).toBeCloseTo(2.0, 6);
      expect(slices[i].sliceIndex).toBe(i);
      // Every cut piece must be >= 12 mm2
      for (const poly of slices[i].cutPolygonsMm) {
        expect(ringArea2D(poly[0])).toBeGreaterThanOrEqual(12.0);
      }
      // SCORE_NEXT on slice Z equals exact CUT of slice Z + 1m
      if (i + 1 < slices.length) {
        expect(slices[i].scoreNextPolygonsMm).toEqual(slices[i + 1].cutPolygonsMm);
      } else {
        expect(slices[i].scoreNextPolygonsMm).toEqual([]);
      }
    }

    const stepped = buildTerrainMesh3d(grid, cfg, 'stepped');
    const smooth = buildTerrainMesh3d(grid, cfg, 'smooth');
    for (const mesh of [stepped, smooth]) {
      expect(mesh.triangleCount).toBeGreaterThan(20);
      expect(mesh.baseZ).toBeCloseTo(grid.minZ - cfg.sockelDepthM, 4);
      for (let i = 0; i < mesh.normalsM.length; i++) {
        expect(Number.isFinite(mesh.normalsM[i])).toBe(true);
      }
      const wt = validateTerrainMeshWatertight(mesh);
      expect(wt.openEdges).toBe(0);
      expect(wt.nonManifoldEdges).toBe(0);
      expect(wt.isWatertight).toBe(true);
    }

    // Explicit < 12 mm2 tiny island filtering test on a synthetic DEM bump at 1:500
    const tinyBumpGrid = {
      ...grid,
      heights: Float64Array.from(grid.heights, (_, idx) => {
        const j = Math.floor(idx / grid.cols);
        const i = idx % grid.cols;
        return i === Math.floor(grid.cols / 2) && j === Math.floor(grid.rows / 2) ? 11.15 : 10.0;
      }),
      minZ: 10.0,
      maxZ: 11.15,
    };
    const tinySlices = extractTerrainSlices(
      { ...tinyBumpGrid, sampleZ: (x, y) => sampleTerrainZ(tinyBumpGrid, x, y) },
      cfg,
    );
    // Peak at 11.15 m on 4 m cell yields ~0.55 m2 (~2.2 mm2 at 1:500 < 12 mm2), so only the base slice remains
    expect(tinySlices).toHaveLength(1);
  });

  it('places surrounding buildings solidly on sloping terrain with sockel, custom roof form/pitch/ridge, courtyard wing roofs, and demolished sync', () => {
    const planRect: Polygon2D = [makeRectRing(E0 - 30, N0 - 30, E0 + 30, N0 + 30)];
    const planLayers = makeEmptyPlanLayers(planRect, {
      anvandningsomrade: [
        {
          fid: 1,
          geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 15, N0 - 10, E0 + 15, N0 + 10)] },
          properties: {
            objekt_uuid: 'anv-b-1',
            primar_beteckning: 'B',
            anvandningsform: 'Kvartersmark',
          },
        },
      ],
      egenskapsomrade: [
        {
          fid: 2,
          geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 15, N0 - 10, E0 + 15, N0 + 10)] },
          properties: { objekt_uuid: 'eg-h1', beteckning: 'h₁', kategori: 'Höjd', formulering: 'Högsta nockhöjd 14 m' },
        },
      ],
    });

    // Sloping terrain along E: z = 10 + (e - E0) * 0.05
    const gkContours: EngineFeature[] = [-100, -60, -20, 20, 60, 100].map((dx, idx) => ({
      fid: idx + 1,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + dx, N0 - 150, 10 + dx * 0.05],
          [E0 + dx, N0 + 150, 10 + dx * 0.05],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB', hojd_m: 10 + dx * 0.05 },
    }));

    const gkBuildings: EngineFeature[] = [
      // B1: Rectangular surrounding building on slope with 30 deg sadeltak
      {
        fid: 101,
        geometry: {
          type: 'Polygon',
          coordinates: [makeRectRing(E0 + 35, N0 - 8, E0 + 55, N0 + 2)],
        },
        properties: { objekt_uuid: 'gk-b1', dxf_layer: 'Byggnad - gyB', byggnad_id: 'Kvarter 1' },
      },
      // B2: Courtyard perimeter block with hole -> wing-specific roofs
      {
        fid: 102,
        geometry: {
          type: 'Polygon',
          coordinates: [
            makeRectRing(E0 - 70, N0 - 20, E0 - 35, N0 + 20),
            [...makeRectRing(E0 - 60, N0 - 10, E0 - 45, N0 + 10)].reverse(),
          ],
        },
        properties: { objekt_uuid: 'gk-b2', dxf_layer: 'Byggnad - gyB' },
      },
      // B3: Demolished via solOverrides
      {
        fid: 103,
        geometry: {
          type: 'Polygon',
          coordinates: [makeRectRing(E0 - 60, N0 + 35, E0 - 45, N0 + 45)],
        },
        properties: { objekt_uuid: 'gk-b3', dxf_layer: 'Byggnad - gyB' },
      },
    ];

    const cfg = createDefaultPhysicalModelConfig({
      sockelDepthM: 2.5,
      buildingOverrides: {
        'gk-b1': { heightM: 10, roofForm: 'sadeltak', roofPitchDeg: 30, ridgeMode: 'auto' },
        'gk-b2': { heightM: 14, roofForm: 'valmat', roofPitchDeg: 25 },
      },
    });
    const frame = computeModelFrame(planLayers, cfg, gkBuildings);
    const grid = buildTerrainDemGrid(planLayers, gkContours, [], frame, 4);

    const meshes = buildPhysicalModelBuildings(planLayers, gkBuildings, grid, cfg, {
      demolishedBuildingIds: ['gk-b3'],
    });

    const proposals = meshes.filter((m) => m.kind === 'proposal');
    const surroundings = meshes.filter((m) => m.kind === 'surrounding');
    expect(proposals.length).toBe(1);
    expect(proposals[0].label).toBe('P1');
    expect(surroundings.length).toBe(2); // gk-b3 demolished
    expect(surroundings.map((s) => s.label)).toEqual(['B1', 'B2']);

    const b1 = surroundings[0];
    expect(b1.terrainMaxZ).toBeGreaterThan(b1.terrainMinZ);
    // Plinth must reach terrainMinZ - sockelDepthM (no floating corners!)
    expect(b1.baseZ).toBeCloseTo(b1.terrainMinZ - 2.5, 2);
    // 10 m wide building -> halfW = 5 m -> 30 deg rise = 5 * tan(30 deg) = 2.887 m
    expect(b1.roofForm).toBe('sadeltak');
    expect(b1.roofPitchDeg).toBe(30);
    expect(b1.ridgeZ - b1.eavesZ).toBeCloseTo(5 * Math.tan((30 * Math.PI) / 180), 2);
    expect(b1.walls3d.length).toBeGreaterThanOrEqual(4);
    expect(b1.roof3d.length).toBe(2);
    expect(b1.bottom3d.length).toBe(1);

    // Courtyard block B2 gets multi-face wing roof
    const b2 = surroundings[1];
    expect(b2.footprintLocalM.length).toBe(2); // outer + courtyard hole
    expect(b2.roof3d.length).toBeGreaterThanOrEqual(4);

    const summaries = listSurroundingBuildingSummaries(gkBuildings, frame, cfg, {
      demolishedBuildingIds: ['gk-b3'],
    });
    expect(summaries).toHaveLength(3);
    expect(summaries.find((s) => s.id === 'gk-b3')?.demolished).toBe(true);

    // Check pulpettak and across ridgeMode on B1
    const cfgPulpet = createDefaultPhysicalModelConfig({
      buildingOverrides: {
        'gk-b1': { heightM: 10, roofForm: 'pulpettak', roofPitchDeg: 15, ridgeMode: 'across' },
      },
    });
    const pulpetMeshes = buildPhysicalModelBuildings(planLayers, [gkBuildings[0]], grid, cfgPulpet);
    const b1Pulpet = pulpetMeshes.find((m) => m.kind === 'surrounding');
    expect(b1Pulpet?.roofForm).toBe('pulpettak');
    expect(b1Pulpet?.ridgeMode).toBe('across');
    expect(b1Pulpet?.roof3d.length).toBe(1);
    expect((b1Pulpet?.ridgeZ ?? 0) - (b1Pulpet?.eavesZ ?? 0)).toBeGreaterThan(1.0);
  });

  it('collects CAD source layers and builds paving cardboard CUT polygons + MILL_KANTSTEN + MILL_DETALJ in mm', () => {
    const planRect: Polygon2D = [makeRectRing(E0 - 40, N0 - 40, E0 + 40, N0 + 40)];
    const planLayers = makeEmptyPlanLayers(planRect, {
      anvandningsomrade: [
        {
          fid: 1,
          geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 40, N0 - 10, E0 + 40, N0)] },
          properties: { objekt_uuid: 'gata-1', primar_beteckning: 'GATA', anvandningsform: 'Allmän plats' },
        },
      ],
    });

    const gkFeatures: EngineFeature[] = [
      // Open parallel road edge lines crossing the frame (smart polygonization)
      {
        fid: 1,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 120, N0 + 15],
            [E0 + 120, N0 + 15],
          ],
        },
        properties: { dxf_layer: 'Vagutbredning - glB' },
      },
      {
        fid: 2,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 120, N0 + 23],
            [E0 + 120, N0 + 23],
          ],
        },
        properties: { dxf_layer: 'Vagutbredning - glB' },
      },
      // Curb lines -> MILL_KANTSTEN
      {
        fid: 3,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 40, N0],
            [E0 + 40, N0],
          ],
        },
        properties: { dxf_layer: 'Kantsten - glB' },
      },
      // Property boundary -> controlled by engravePropertyBounds
      {
        fid: 4,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 20, N0 - 30],
            [E0 + 20, N0 - 30],
          ],
        },
        properties: { dxf_layer: 'Fastighetsgrans - glB', fastighet: '1:1' },
      },
      // Custom layer toggled via engraveLayers
      {
        fid: 5,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 10, N0 + 5],
            [E0 + 10, N0 + 5],
          ],
        },
        properties: { dxf_layer: 'SpecialDetalj' },
      },
      // Pedestrian path ignored by default per B6, manually toggleable
      {
        fid: 6,
        geometry: {
          type: 'LineString',
          coordinates: [
            [E0 - 15, N0 + 8],
            [E0 + 15, N0 + 8],
          ],
        },
        properties: { dxf_layer: 'Gångstråk' },
      },
    ];

    // B6 layer classification defaults
    expect(classifyCardboardSourceLayer('Vagutbredning - glB')).toBe('ignore');
    expect(classifyCardboardSourceLayer('Fastighet')).toBe('ignore');
    expect(classifyCardboardSourceLayer('Stödmur')).toBe('ignore');
    expect(classifyCardboardSourceLayer('Gångstråk')).toBe('ignore');
    expect(classifyCardboardSourceLayer('Vägkant')).toBe('cut_road');
    expect(classifyCardboardSourceLayer('Kantsten')).toBe('mill_curb');
    expect(classifyCardboardSourceLayer('Gångbana')).toBe('cut_road');
    expect(classifyCardboardSourceLayer('Torg')).toBe('cut_road');

    const layers = collectCardboardSourceLayers(gkFeatures);
    expect(layers.find((l) => l.layerName === 'Vagutbredning - glB')?.defaultCategory).toBe('ignore');
    expect(layers.find((l) => l.layerName === 'Gångstråk')?.defaultCategory).toBe('ignore');
    expect(layers.find((l) => l.layerName === 'Kantsten - glB')?.defaultCategory).toBe('mill_curb');

    // Default config without manual toggles ignores Vagutbredning - glB & Gångstråk
    const defaultCfg = createDefaultPhysicalModelConfig({
      scaleDenominator: 500,
      engravePlanBoundary: true,
      engravePropertyBounds: false,
      cutBuildingsFromCardboard: true,
    });
    const frame = computeModelFrame(planLayers, defaultCfg, gkFeatures);
    const defaultCutout = buildPavingCardboardCutout(planLayers, gkFeatures, [], frame, defaultCfg);
    expect(defaultCutout.cutPolygonsMm).toHaveLength(1); // Only GATA from plan
    expect(defaultCutout.detailLinesMm).toHaveLength(1); // Only plan boundary

    // Manual toggle enables Vagutbredning - glB, Gångstråk, and SpecialDetalj
    const cfg = createDefaultPhysicalModelConfig({
      scaleDenominator: 500,
      engravePlanBoundary: true,
      engravePropertyBounds: false,
      cutBuildingsFromCardboard: true,
      engraveLayers: {
        SpecialDetalj: true,
        'Vagutbredning - glB': true,
        Gångstråk: true,
        'Fastighetsgrans - glB': false,
      },
    });

    // Add a building overlapping GATA to verify cutBuildingsFromCardboard subtracts it
    const gkBuildings: EngineFeature[] = [
      {
        fid: 20,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 5, N0 - 8, E0 + 5, N0 - 2)] },
        properties: { objekt_uuid: 'b-cut', dxf_layer: 'Byggnad - gyB' },
      },
    ];
    const buildings = buildPhysicalModelBuildings(planLayers, gkBuildings, null, cfg);
    const cutout = buildPavingCardboardCutout(planLayers, gkFeatures, buildings, frame, cfg);

    expect(cutout.frameWidthMm).toBeCloseTo(frame.widthMm, 3);
    // Should include both GATA polygon and polygonized Vagutbredning road strip (2 regions)
    expect(cutout.cutPolygonsMm.length).toBeGreaterThanOrEqual(2);
    // Subtracted building footprint creates a hole in the GATA polygon
    expect(cutout.cutPolygonsMm.some((poly) => poly.length >= 2)).toBe(true);
    expect(cutout.curbLinesMm.length).toBe(1);
    // Plan boundary (4 edges -> 1 closed ring) + SpecialDetalj (1 line)
    expect(cutout.detailLinesMm.length).toBeGreaterThanOrEqual(2);
    // Coordinates in mm [0..frameWidthMm, 0..frameHeightMm]
    for (const line of cutout.curbLinesMm) {
      for (const [x, y] of line) {
        expect(x).toBeGreaterThanOrEqual(-1e-3);
        expect(x).toBeLessThanOrEqual(frame.widthMm + 1e-3);
        expect(y).toBeGreaterThanOrEqual(-1e-3);
        expect(y).toBeLessThanOrEqual(frame.heightMm + 1e-3);
      }
    }

    // Centerline-only fallback buffering
    const clCutout = buildPavingCardboardCutout(
      makeEmptyPlanLayers(planRect),
      [
        {
          fid: 99,
          geometry: {
            type: 'LineString',
            coordinates: [
              [E0 - 30, N0],
              [E0 + 30, N0],
            ],
          },
          properties: { dxf_layer: 'Vagmittlinje' },
        },
      ],
      [],
      frame,
      cfg,
    );
    expect(clCutout.cutPolygonsMm.length).toBe(1);
  });

  it('filters gk_ovrigt/unclassified text noise, clips to frame+margin, rejects outliers, enforces 40-slice limit, paginates workspace sheets, and produces watertight stepped saddle meshes (B1-B4)', () => {
    const planRect: Polygon2D = [makeRectRing(E0 - 40, N0 - 40, E0 + 40, N0 + 40)];
    const planLayers = makeEmptyPlanLayers(planRect);
    const cfg = createDefaultPhysicalModelConfig({
      scaleDenominator: 500,
      contourStepM: 1,
      marginM: 60,
      sockelDepthM: 2,
    });
    const frame = computeModelFrame(planLayers, cfg);

    // Normal contours from 10 to 14 m
    const gkContours: EngineFeature[] = [-100, -50, 0, 50, 100].map((dx, i) => ({
      fid: i + 1,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + dx, N0 - 150, 10 + i],
          [E0 + dx, N0 + 150, 10 + i],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB' },
    }));
    // Add an out-of-frame distant contour (> frame/2 + marginM = 124 m) with crazy elevation 250 m
    gkContours.push({
      fid: 99,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + 180, N0 - 150, 250],
          [E0 + 180, N0 + 150, 250],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB' },
    });

    const gkPoints: EngineFeature[] = [
      // Free text on gk_ovrigt / unclassified layers MUST NOT become spot heights!
      {
        fid: 201,
        geometry: { type: 'Point', coordinates: [E0 + 10, N0 + 10] },
        properties: { table_name: 'gk_ovrigt', dxf_layer: 'Fastighetsnummer', entity_type: 'TEXT', text: '145' },
      },
      {
        fid: 202,
        geometry: { type: 'Point', coordinates: [E0 - 10, N0 - 10] },
        properties: { dxf_layer: 'Oklassificerat', label: '88', beteckning: '88' },
      },
      // Isolated +65 m outlier point on explicit height layer -> rejected by MAD + neighbor median filter
      {
        fid: 203,
        geometry: { type: 'Point', coordinates: [E0 + 5, N0 + 5, 65] },
        properties: { table_name: 'gk_hojd', dxf_layer: 'Markhojd' },
      },
      // Isolated -50 m outlier point on explicit height layer -> rejected
      {
        fid: 204,
        geometry: { type: 'Point', coordinates: [E0 - 5, N0 - 5, -50] },
        properties: { table_name: 'gk_hojd', dxf_layer: 'Markhojd' },
      },
    ];

    const grid = buildTerrainDemGrid(planLayers, gkContours, gkPoints, frame, 4);
    expect(grid.minZ).toBeGreaterThanOrEqual(9.5);
    expect(grid.maxZ).toBeLessThanOrEqual(14.5);
    expect(grid.spanM).toBeCloseTo(grid.maxZ - grid.minZ, 6);
    expect(grid.rejectedOutliersCount).toBeGreaterThanOrEqual(2);
    expect(grid.unreasonableSpanWarning).toBeNull();

    // B1: Steep terrain > 40 m over 300 m triggers unreasonableSpanWarning
    const steepContours: EngineFeature[] = [
      {
        fid: 1,
        geometry: { type: 'LineString', coordinates: [[E0 - 100, N0 - 100, 10], [E0 - 100, N0 + 100, 10]] },
        properties: { dxf_layer: 'Hojdkurva - glhB' },
      },
      {
        fid: 2,
        geometry: { type: 'LineString', coordinates: [[E0 - 50, N0 - 100, 22], [E0 - 50, N0 + 100, 22]] },
        properties: { dxf_layer: 'Hojdkurva - glhB' },
      },
      {
        fid: 3,
        geometry: { type: 'LineString', coordinates: [[E0, N0 - 100, 34], [E0, N0 + 100, 34]] },
        properties: { dxf_layer: 'Hojdkurva - glhB' },
      },
      {
        fid: 4,
        geometry: { type: 'LineString', coordinates: [[E0 + 50, N0 - 100, 46], [E0 + 50, N0 + 100, 46]] },
        properties: { dxf_layer: 'Hojdkurva - glhB' },
      },
      {
        fid: 5,
        geometry: { type: 'LineString', coordinates: [[E0 + 100, N0 - 100, 58], [E0 + 100, N0 + 100, 58]] },
        properties: { dxf_layer: 'Hojdkurva - glhB' },
      },
    ];
    const steepGrid = buildTerrainDemGrid(planLayers, steepContours, [], frame, 4);
    expect(steepGrid.spanM).toBeGreaterThan(40);
    expect(steepGrid.unreasonableSpanWarning).not.toBeNull();
    expect(steepGrid.diagnostics.gradientPer300M).toBeGreaterThan(40);

    // B2: MAX_RECOMMENDED_SLICES = 40 halts automatic slicing and suggests stepM <= 40 slices
    expect(MAX_RECOMMENDED_SLICES).toBe(40);
    expect(computeEstimatedSliceCount(10, 58, 1)).toBeGreaterThan(40);
    const sliceRes = extractTerrainSlicesWithStatus(steepGrid, cfg);
    expect(sliceRes.slices).toEqual([]);
    expect(sliceRes.sliceLimitExceeded).not.toBeNull();
    expect(sliceRes.sliceLimitExceeded!.max).toBe(40);
    expect(sliceRes.sliceLimitExceeded!.count).toBeGreaterThan(40);
    expect(
      computeEstimatedSliceCount(
        steepGrid.minZ,
        steepGrid.maxZ,
        sliceRes.sliceLimitExceeded!.suggestedStepM,
      ),
    ).toBeLessThanOrEqual(40);

    // B3: Workspace presets & sheet pagination + oversized part detection
    expect(MODEL_WORKSPACE_PRESETS['600x300']).toEqual({
      id: '600x300',
      label: '600 × 300 mm',
      widthMm: 600,
      heightMm: 300,
    });
    const normalSlices = extractTerrainSlices(grid, cfg);
    const paginated900 = paginateTerrainSlicesToSheets(normalSlices, frame, '900x600');
    expect(paginated900.oversizedParts).toEqual([]);
    expect(paginated900.sheets.length).toBeGreaterThanOrEqual(2);
    const paginatedSmall = paginateTerrainSlicesToSheets(normalSlices, frame, '600x300');
    expect(paginatedSmall.oversizedParts.length).toBeGreaterThan(0);
    expect(paginatedSmall.warning).toContain('delad modell');

    // B4: Checkerboard saddle terrain mesh in stepped mode is strictly 2-manifold & watertight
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
    const saddleStepped = buildTerrainMesh3d(
      { ...saddleGrid, sampleZ: (x, y) => sampleTerrainZ(saddleGrid, x, y) },
      cfg,
      'stepped',
    );
    const saddleWt = validateTerrainMeshWatertight(saddleStepped);
    expect(saddleWt.triangleCount).toBeGreaterThan(20);
    expect(saddleWt.openEdges).toBe(0);
    expect(saddleWt.nonManifoldEdges).toBe(0);
    expect(saddleWt.isWatertight).toBe(true);
  });

  it('anchors buildings on a steep slope with flat bottom at minZ - sockelDepthM and eaves at meanZ + buildingHeightM without maxZ inflation (B9)', () => {
    const planRect: Polygon2D = [makeRectRing(E0 - 40, N0 - 40, E0 + 40, N0 + 40)];
    const planLayers = makeEmptyPlanLayers(planRect);

    // Very steep slope along Easting: z(dx) = 20 + 0.4 * dx (8 m drop across a 20 m wide building)
    const gkContours: EngineFeature[] = [-120, -80, -40, 0, 40, 80, 120].map((dx, idx) => ({
      fid: idx + 1,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + dx, N0 - 150, 20 + 0.4 * dx],
          [E0 + dx, N0 + 150, 20 + 0.4 * dx],
        ],
      },
      properties: { dxf_layer: 'Hojdkurva - glhB', hojd_m: 20 + 0.4 * dx },
    }));

    const gkBuildings: EngineFeature[] = [
      {
        fid: 501,
        geometry: {
          type: 'Polygon',
          coordinates: [makeRectRing(E0, N0 - 5, E0 + 20, N0 + 5)],
        },
        properties: { objekt_uuid: 'slope-b1', dxf_layer: 'Byggnad - gyB', hojd_m: 10.0 },
      },
      {
        fid: 502,
        geometry: {
          type: 'Polygon',
          coordinates: [makeRectRing(E0 - 30, N0 - 5, E0 - 10, N0 + 5)],
        },
        properties: { objekt_uuid: 'slope-b2', dxf_layer: 'Byggnad - gyB', hojd_m: 9.0 },
      },
    ];

    const cfg = createDefaultPhysicalModelConfig({
      sockelDepthM: 2.5,
      buildingOverrides: {
        'slope-b1': { heightM: 10.0, roofForm: 'sadeltak', roofPitchDeg: 25 },
        'slope-b2': { heightM: 9.0, roofForm: 'platt' },
      },
    });
    const frame = computeModelFrame(planLayers, cfg, gkBuildings);
    const grid = buildTerrainDemGrid(planLayers, gkContours, [], frame, 2);
    const meshes = buildPhysicalModelBuildings(planLayers, gkBuildings, grid, cfg);

    const b1 = meshes.find((m) => m.sourceId === 'slope-b1');
    const b2 = meshes.find((m) => m.sourceId === 'slope-b2');
    expect(b1).toBeDefined();
    expect(b2).toBeDefined();

    // B1 spans x in [0, 20] where z goes from ~20 m to ~28 m (mean ~24 m)
    expect(b1!.terrainMaxZ - b1!.terrainMinZ).toBeGreaterThan(6.5);
    expect(b1!.baseZ).toBeCloseTo(b1!.terrainMinZ - 2.5, 2);
    expect(b1!.eavesZ).toBeCloseTo(b1!.terrainMeanZ + 10.0, 2);
    // Must NOT be inflated to maxZ + heightM
    expect(b1!.eavesZ).toBeLessThan(b1!.terrainMaxZ + 10.0 - 2.0);
    // Flat bottom: every bottom vertex sits at the exact same flat baseZ (matching minZ - sockelDepthM)
    const firstBottomZ = b1!.bottom3d[0]?.[0]?.[0]?.[2];
    expect(firstBottomZ).toBeDefined();
    for (const poly of b1!.bottom3d) {
      for (const ring of poly) {
        for (const pt of ring) {
          expect(pt[2]).toBeCloseTo(firstBottomZ!, 6);
          expect(pt[2]).toBeCloseTo(b1!.baseZ, 2);
        }
      }
    }

    // B2 has flat roof: ridgeZ === eavesZ === meanZ + 9.0, and flat bottom at minZ - 2.5
    expect(b2!.terrainMaxZ - b2!.terrainMinZ).toBeGreaterThan(6.5);
    expect(b2!.baseZ).toBeCloseTo(b2!.terrainMinZ - 2.5, 2);
    expect(b2!.eavesZ).toBeCloseTo(b2!.terrainMeanZ + 9.0, 2);
    expect(b2!.ridgeZ).toBeCloseTo(b2!.eavesZ, 3);
    expect(b2!.ridgeZ).toBeLessThan(b2!.terrainMaxZ + 9.0 - 2.0);
  });

  it('verifies full B1-B9 engine pipeline against the synthetic physical model fixture (B12)', () => {
    const fx = buildSyntheticPhysicalModelFixture();
    const frame = computeModelFrame(fx.planLayers, fx.cfg, fx.gkBuildings);

    // B1: Steep terrain, outlier rejection (+180 m), and gk_ovrigt text label rejection ('245', '312')
    const grid = buildTerrainDemGrid(fx.planLayers, fx.gkContours, fx.gkPoints, frame, 4);
    expect(grid.hasTerrainData).toBe(true);
    expect(grid.rejectedOutliersCount).toBeGreaterThanOrEqual(1);
    expect(grid.maxZ).toBeLessThan(60);
    expect(grid.minZ).toBeGreaterThan(0);
    expect(grid.spanM).toBeGreaterThan(40);
    expect(grid.diagnostics.gradientPer300M).toBeGreaterThan(40);
    expect(grid.unreasonableSpanWarning).not.toBeNull();

    // B2: 1 m slicing halts above MAX_RECOMMENDED_SLICES (40); 2 m slicing succeeds cleanly
    const step1Res = extractTerrainSlicesWithStatus(grid, fx.cfg);
    expect(step1Res.slices).toEqual([]);
    expect(step1Res.sliceLimitExceeded).not.toBeNull();
    expect(step1Res.sliceLimitExceeded!.max).toBe(MAX_RECOMMENDED_SLICES);
    expect(step1Res.sliceLimitExceeded!.count).toBeGreaterThan(40);

    const cfg2m = { ...fx.cfg, contourStepM: 2 };
    const step2Res = extractTerrainSlicesWithStatus(grid, cfg2m);
    expect(step2Res.sliceLimitExceeded).toBeNull();
    expect(step2Res.slices.length).toBeGreaterThanOrEqual(20);
    expect(step2Res.slices.length).toBeLessThanOrEqual(MAX_RECOMMENDED_SLICES);

    // B4: Both stepped and smooth terrain meshes are strictly watertight (0 open, 0 non-manifold)
    for (const mode of ['stepped', 'smooth'] as const) {
      const mesh = buildTerrainMesh3d(grid, cfg2m, mode);
      const wt = validateTerrainMeshWatertight(mesh);
      expect(wt.openEdges, `${mode} openEdges`).toBe(0);
      expect(wt.nonManifoldEdges, `${mode} nonManifoldEdges`).toBe(0);
      expect(wt.isWatertight, `${mode} isWatertight`).toBe(true);
    }

    // B7 & B8: Height extraction priority (3D Z, takfot, nock, hojd, floors, default) & outside-frame filtering
    const extracted = extractExistingBuildings(fx.gkBuildings);
    expect(extracted.find((b) => b.id === 'synth-b-default')).toMatchObject({
      isDefaultHeight: true,
      heightSource: 'default',
      heightM: DEFAULT_EXISTING_BUILDING_HEIGHT_M,
    });
    expect(extracted.find((b) => b.id === 'synth-b-3d')).toMatchObject({
      isDefaultHeight: false,
      heightSource: 'geometry_3d',
      heightM: 14.5,
    });
    expect(extracted.find((b) => b.id === 'synth-b-takfot')).toMatchObject({
      isDefaultHeight: false,
      heightSource: 'attribute',
      heightM: 8.5,
    });
    expect(extracted.find((b) => b.id === 'synth-b-nock')).toMatchObject({
      isDefaultHeight: false,
      heightSource: 'attribute',
      heightM: 13.2,
    });
    expect(extracted.find((b) => b.id === 'synth-b-hojd')).toMatchObject({
      isDefaultHeight: false,
      heightSource: 'attribute',
      heightM: 10.5,
    });
    expect(extracted.find((b) => b.id === 'synth-b-floors')).toMatchObject({
      isDefaultHeight: false,
      heightSource: 'floors',
      heightM: 12.0,
    });

    const summaries = listSurroundingBuildingSummaries(fx.gkBuildings, frame, fx.cfg);
    expect(summaries.find((s) => s.id === 'synth-b-default')?.isAssumedHeight).toBe(true);
    expect(summaries.find((s) => s.id === 'synth-b-outside')?.inFrame).toBe(false);
    expect(summaries.filter((s) => s.inFrame)).toHaveLength(6);

    const buildings = buildPhysicalModelBuildings(fx.planLayers, fx.gkBuildings, grid, fx.cfg);
    expect(buildings.filter((b) => b.kind === 'proposal')).toHaveLength(1);
    expect(buildings.filter((b) => b.kind === 'surrounding')).toHaveLength(6);
    expect(buildings.some((b) => b.sourceId === 'synth-b-outside')).toBe(false);

    // B9 on fixture's steep-slope default building
    const defaultBldg = buildings.find((b) => b.sourceId === 'synth-b-default');
    expect(defaultBldg).toBeDefined();
    expect(defaultBldg!.isDefaultHeight).toBe(true);
    expect(defaultBldg!.baseZ).toBeCloseTo(defaultBldg!.terrainMinZ - fx.cfg.sockelDepthM, 2);
    expect(defaultBldg!.eavesZ).toBeCloseTo(defaultBldg!.terrainMeanZ + defaultBldg!.heightM, 2);

    // B6: Closed `Vägkant` road polygon chaining & excluded `Fastighetsgränser`/`Stödmur` defaults
    const sourceLayers = collectCardboardSourceLayers(fx.gkRoadAndPaving);
    expect(sourceLayers.find((l) => l.layerName === 'Vägkant')?.defaultCategory).toBe('cut_road');
    expect(sourceLayers.find((l) => l.layerName === 'Kantsten')?.defaultCategory).toBe('mill_curb');
    expect(sourceLayers.find((l) => l.layerName === 'Fastighetsgränser')?.defaultCategory).toBe('ignore');
    expect(sourceLayers.find((l) => l.layerName === 'Stödmur')?.defaultCategory).toBe('ignore');

    const cutoutDefault = buildPavingCardboardCutout(
      fx.planLayers,
      fx.gkRoadAndPaving,
      buildings,
      frame,
      fx.cfg,
    );
    // 1 GATA polygon + 1 chained & closed Vägkant polygon
    expect(cutoutDefault.cutPolygonsMm.length).toBeGreaterThanOrEqual(2);
    expect(cutoutDefault.curbLinesMm).toHaveLength(1);
    // Only plan boundary (no Fastighetsgränser, no Stödmur)
    expect(cutoutDefault.detailLinesMm).toHaveLength(1);

    // Manual toggle enables Stödmur into detailLinesMm
    const cutoutToggled = buildPavingCardboardCutout(
      fx.planLayers,
      fx.gkRoadAndPaving,
      buildings,
      frame,
      { ...fx.cfg, engraveLayers: { Stödmur: true } },
    );
    expect(cutoutToggled.detailLinesMm).toHaveLength(2);
  });
});
