import { describe, expect, it } from 'vitest';
import {
  applyProvisionToCell,
  fillOverArea,
  inspectCellProvisions,
  verticalRangesOverlap,
} from '../../src/engine/cadops';
import { BoverketCatalog } from '../../src/engine/catalog';
import { build3dEnvelope } from '../../src/engine/envelope3d';
import { computeVectorShadows } from '../../src/engine/shadows';
import { computeSolarPositionStockholm } from '../../src/engine/sol';
import { computeSunHoursGrid } from '../../src/engine/sunHours';
import { PlanarGraph } from '../../src/engine/topology';
import type { Coord2D, EngineFeature, PlanLayersMap, PlanProject } from '../../src/engine/types';
import { validateDetaljplan } from '../../src/engine/validator';
import type { MapPainter } from '../../src/render/mapPainter';
import {
  exportSolstudiePdfBytes,
  exportSunHoursPdfBytes,
  renderSunHoursSheetToPainter,
} from '../../src/sheet/solSheet';

function makeEmptyLayers(): PlanLayersMap {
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

function rectPolyFeature(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  props: Record<string, string | number | boolean | null>,
): EngineFeature {
  return {
    fid: null,
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [minX, minY],
            [maxX, minY],
            [maxX, maxY],
            [minX, maxY],
            [minX, minY],
          ],
        ],
      ],
    },
    properties: props,
  };
}

function makeRecordingPainter(): MapPainter & { fillCount: number; textCount: number } {
  const rec = {
    fillCount: 0,
    textCount: 0,
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    rect() {},
    arc() {},
    clip() {},
    fill() {
      rec.fillCount++;
    },
    stroke() {},
    setFill() {},
    setStroke() {},
    setDash() {},
    setLineCap() {},
    setLineJoin() {},
    setBlendMultiply() {},
    setFont() {},
    drawText() {
      rec.textCount++;
    },
  };
  return rec;
}

describe('R4B.2 Soltimmeskarta (sunHours.ts & solSheet.ts)', () => {
  const latDeg = 59.3293;
  const lonDeg = 18.0686;

  it('computes 12 h sun across unshaded open courtyard on June 21 (100% >= 5 h, < 120 ms)', () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      rectPolyFeature(142380, 6582380, 142420, 6582420, { plan_uuid: 'p-1', plannamn: 'Test' }),
    ];
    const emptyEnv = build3dEnvelope(layers);

    const t0 = performance.now();
    const grid = computeSunHoursGrid(layers, emptyEnv, latDeg, lonDeg, {
      dateIso: '2027-06-21',
      startHour: 7,
      endHour: 19,
      stepMinutes: 30,
      thresholdHours: 5.0,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(120);
    expect(grid.cols * grid.rows).toBeLessThanOrEqual(4000);
    expect(grid.openAreaM2).toBeGreaterThan(1500);
    expect(grid.maxHours).toBeCloseTo(12.0, 1);
    expect(grid.shareGe5hPct).toBe(100);
    expect(grid.areaGe5hM2).toBe(grid.openAreaM2);
  });

  it('excludes above-ground buildings & computes shadow loss, while ignoring under_mark volumes', () => {
    const layers = makeEmptyLayers();
    // 60 x 60 m plan area
    layers.planomrade = [
      rectPolyFeature(142370, 6582370, 142430, 6582430, { plan_uuid: 'p-2', plannamn: 'Skuggård' }),
    ];
    // Tall 24 m building along the south edge (y = 6582370..6582385) shading the courtyard north of it
    layers.anvandningsomrade = [
      rectPolyFeature(142370, 6582370, 142430, 6582385, {
        objekt_uuid: 'anv-south',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'B',
      }),
      // Underground garage under the entire courtyard (y = 6582385..6582430, -6..0 m)
      rectPolyFeature(142370, 6582385, 142430, 6582430, {
        objekt_uuid: 'anv-garage',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'P',
        vertikal_avgransning_min: -6,
        vertikal_avgransning_max: 0,
      }),
    ];
    layers.egenskapsomrade = [
      rectPolyFeature(142370, 6582370, 142430, 6582385, {
        objekt_uuid: 'h-south',
        beteckning: 'h₁',
        kategori: 'Höjd',
        formulering: 'Högsta nockhöjd är 24 meter',
      }),
    ];

    const envWithGarage = build3dEnvelope(layers);
    expect(envWithGarage.features.some((f) => f.properties.part_type === 'under_mark')).toBe(true);

    // Compare against identical plan WITHOUT the underground garage
    const layersNoGarage: PlanLayersMap = {
      ...layers,
      anvandningsomrade: [layers.anvandningsomrade[0]],
    };
    const envNoGarage = build3dEnvelope(layersNoGarage);

    // Equinox (March 20): lower sun altitude (~31° at noon) -> strong north shadow from 24 m block
    const gridWithGarage = computeSunHoursGrid(layers, envWithGarage, latDeg, lonDeg, {
      dateIso: '2027-03-20',
      startHour: 7,
      endHour: 19,
      stepMinutes: 30,
      thresholdHours: 5.0,
    });
    const gridNoGarage = computeSunHoursGrid(layersNoGarage, envNoGarage, latDeg, lonDeg, {
      dateIso: '2027-03-20',
      startHour: 7,
      endHour: 19,
      stepMinutes: 30,
      thresholdHours: 5.0,
    });

    // under_mark must NOT reduce open area or cast extra shadows!
    expect(gridWithGarage.openAreaM2).toBe(gridNoGarage.openAreaM2);
    expect(gridWithGarage.areaGe5hM2).toBe(gridNoGarage.areaGe5hM2);
    expect(gridWithGarage.shareGe5hPct).toBe(gridNoGarage.shareGe5hPct);

    // Open courtyard area excludes the 60x15 = 900 m² south building (~2700 m² open)
    expect(gridWithGarage.openAreaM2).toBeLessThan(3000);
    expect(gridWithGarage.openAreaM2).toBeGreaterThan(2400);
    // North of the 24m wall in March, a significant fraction gets < 5 h
    expect(gridWithGarage.shareGe5hPct).toBeLessThan(100);
  });

  it('caps large plans at <= 4000 grid cells and runs under 120 ms', () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      rectPolyFeature(142000, 6582000, 142350, 6582350, { plan_uuid: 'p-big', plannamn: 'Stor' }),
    ];
    layers.anvandningsomrade = [
      rectPolyFeature(142050, 6582050, 142120, 6582100, {
        objekt_uuid: 'b1',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'B',
      }),
    ];
    const env = build3dEnvelope(layers);

    const t0 = performance.now();
    const grid = computeSunHoursGrid(layers, env, latDeg, lonDeg, {
      dateIso: '2027-06-21',
    });
    const elapsedMs = performance.now() - t0;

    expect(grid.cols * grid.rows).toBeLessThanOrEqual(4000);
    expect(elapsedMs).toBeLessThan(120);
  });

  it('renders SunHoursSheet to MapPainter and exports valid PDF bytes while preserving shadow matrix PDF', async () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      rectPolyFeature(142380, 6582380, 142420, 6582420, {
        plan_uuid: 'p-pdf',
        plannamn: 'Kv Solrosen',
        kommunnamn: 'Teststad',
        crs_plan: 'EPSG:3011',
      }),
    ];
    layers.anvandningsomrade = [
      rectPolyFeature(142380, 6582380, 142400, 6582400, {
        objekt_uuid: 'b-pdf',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'B',
      }),
    ];
    const project: PlanProject = {
      crs: 'EPSG:3011',
      metadata: {
        plan_uuid: 'p-pdf',
        kommunkod: '0180',
        kommunnamn: 'Teststad',
        plannamn: 'Kv Solrosen',
        diarienummer: '2026-100',
        aktbeteckning: null,
        lagrum: 'PBL (2010:900)',
        status: 'Samråd',
        skede: 'Samråd',
        datum_paborjad: null,
        datum_beslut: null,
        datum_laga_kraft: null,
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        grundkarta_datum: null,
        upprattad_av: null,
        katalog_release: '7',
        stadsdel: null,
        planchef: null,
        planhandlaggare: null,
        kartingenjor: null,
      },
      layers,
    };
    const config = {
      pageFormat: 'A3' as const,
      orientation: 'landscape' as const,
      scale: 500,
      profileId: 'boverket_standard',
    };

    const painter = makeRecordingPainter();
    const renderedGrid = renderSunHoursSheetToPainter(painter, project, [], config, {
      dateIso: '2027-06-21',
    });
    expect(renderedGrid.openAreaM2).toBeGreaterThan(0);
    expect(painter.fillCount).toBeGreaterThan(2);
    expect(painter.textCount).toBeGreaterThan(3);

    const sunHoursPdf = await exportSunHoursPdfBytes(project, [], config, {
      dateIso: '2027-06-21',
    });
    expect(new TextDecoder('ascii').decode(sunHoursPdf.slice(0, 5))).toBe('%PDF-');
    expect(sunHoursPdf.byteLength).toBeGreaterThan(1500);

    const matrixPdf = await exportSolstudiePdfBytes(project, [], config);
    expect(new TextDecoder('ascii').decode(matrixPdf.slice(0, 5))).toBe('%PDF-');
  });
});

describe('R4C.1 & R4C.2 Vertikal avgränsning (cadops.ts & envelope3d.ts)', () => {
  const catalog = BoverketCatalog.load();

  it('verticalRangesOverlap mirrors validator.ts vertical disjointness exactly', () => {
    expect(
      verticalRangesOverlap(
        { vertikal_avgransning_min: 0, vertikal_avgransning_max: 10 },
        { vertikal_avgransning_min: 10, vertikal_avgransning_max: 30 },
      ),
    ).toBe(false);
    expect(
      verticalRangesOverlap(
        { vertikal_avgransning_min: -6, vertikal_avgransning_max: 0 },
        { vertikal_avgransning_min: 0, vertikal_avgransning_max: 25 },
      ),
    ).toBe(false);
    expect(
      verticalRangesOverlap(
        { vertikal_avgransning_min: 0, vertikal_avgransning_max: 12 },
        { vertikal_avgransning_min: 10, vertikal_avgransning_max: 30 },
      ),
    ).toBe(true);
    expect(
      verticalRangesOverlap(
        { vertikal_avgransning_min: null, vertikal_avgransning_max: null },
        { vertikal_avgransning_min: 10, vertikal_avgransning_max: 30 },
      ),
    ).toBe(true);
    expect(
      verticalRangesOverlap(
        { vertikal_avgransning_min: 10, vertikal_avgransning_max: 30 },
        { vertikal_avgransning_min: 20, vertikal_avgransning_max: 10 }, // invalid inverted range
      ),
    ).toBe(true);
  });

  it('fillOverArea, inspectCellProvisions & applyProvisionToCell preserve stacked disjoint vertical levels', () => {
    const graph = new PlanarGraph();
    const planRing: Coord2D[] = [
      [0, 0],
      [40, 0],
      [40, 40],
      [0, 40],
      [0, 0],
    ];
    graph.addFace(
      'planomrade',
      planRing,
      [],
      {
        plan_uuid: 'plan-3d',
        kommunkod: '0180',
        kommunnamn: 'Teststad',
        plannamn: 'Överdäckning',
        lagrum: 'PBL (2010:900)',
        genomforandetid_ar: 10,
        huvudmannaskap: 'Kommunalt',
        crs_plan: 'EPSG:3011',
        crs_hojd: 'RH 2000',
        katalog_release: '7',
      },
      'planomradesgrans',
    );

    const gataEntry = catalog.getByCode('DP_AP_Gata');
    const kEntry = catalog.search({ query: 'Kontor' }).find((e) => e.beteckning === 'K') ?? catalog.getByCode('DP_KM_C2');
    const bEntry = catalog.getByCode('DP_KM_B2');
    expect(gataEntry).not.toBeNull();
    expect(kEntry).not.toBeNull();
    expect(bEntry).not.toBeNull();

    const gataProps = {
      objekt_uuid: 'u-gata',
      anvandningsform: gataEntry!.anvandningsform,
      primar_beteckning: gataEntry!.beteckning,
      kombinerad_beteckning: gataEntry!.beteckning,
      katalog_uuid: gataEntry!.uuid,
      bestammelsekod: gataEntry!.bestammelsekod,
      formulering: gataEntry!.bestammelseformulering,
      vertikal_avgransning_min: 0,
      vertikal_avgransning_max: 10,
    };
    const kProps = {
      objekt_uuid: 'u-k',
      anvandningsform: kEntry!.anvandningsform,
      primar_beteckning: kEntry!.beteckning,
      kombinerad_beteckning: kEntry!.beteckning,
      katalog_uuid: kEntry!.uuid,
      bestammelsekod: kEntry!.bestammelsekod,
      formulering: kEntry!.bestammelseformulering,
      vertikal_avgransning_min: 10,
      vertikal_avgransning_max: 30,
    };
    const pGarageProps = {
      objekt_uuid: 'u-garage',
      anvandningsform: 'Kvartersmark',
      primar_beteckning: 'P',
      kombinerad_beteckning: 'P',
      katalog_uuid: kEntry!.uuid,
      bestammelsekod: kEntry!.bestammelsekod,
      formulering: 'Parkering',
      vertikal_avgransning_min: -6,
      vertikal_avgransning_max: 0,
    };

    // 1. Stamp GATA 0..+10 over full 40x40
    const r1 = applyProvisionToCell(graph, 'anvandningsomrade', planRing, [], gataProps);
    expect(r1.ok).toBe(true);
    expect(r1.action).toBe('add');

    // 2. Inspect & stamp K +10..+30 deck over middle strip (10..30 x 0..40) -> must NOT replace/clip GATA!
    const deckRing: Coord2D[] = [
      [10, 0],
      [30, 0],
      [30, 40],
      [10, 40],
      [10, 0],
    ];
    const insp = inspectCellProvisions(graph, deckRing, [], 'anvandningsomrade', kProps);
    expect(insp.predictedAction).toBe('add');
    expect(insp.matchingFaceId).toBeNull();

    const r2 = applyProvisionToCell(graph, 'anvandningsomrade', deckRing, [], kProps);
    expect(r2.ok).toBe(true);

    // 3. Also fillOverArea underground garage -6..0 over full 40x40 -> all 3 levels coexist!
    fillOverArea(graph, 'anvandningsomrade', planRing, [], pGarageProps);

    const anvFaces = Array.from(graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade');
    expect(anvFaces).toHaveLength(3);

    // 4. Stamping B +10..+30 on the exact deck cell replaces K in-place while leaving GATA & garage untouched
    const bDeckProps = {
      objekt_uuid: 'u-b-deck',
      anvandningsform: bEntry!.anvandningsform,
      primar_beteckning: bEntry!.beteckning,
      kombinerad_beteckning: bEntry!.beteckning,
      katalog_uuid: bEntry!.uuid,
      bestammelsekod: bEntry!.bestammelsekod,
      formulering: bEntry!.bestammelseformulering,
      vertikal_avgransning_min: 10,
      vertikal_avgransning_max: 30,
    };
    const inspDeck = inspectCellProvisions(graph, deckRing, [], 'anvandningsomrade', bDeckProps);
    expect(inspDeck.predictedAction).toBe('replace');
    expect(inspDeck.matchingFaceId).toBe(r2.faceId);

    const r3 = applyProvisionToCell(graph, 'anvandningsomrade', deckRing, [], bDeckProps);
    expect(r3.ok).toBe(true);
    expect(r3.action).toBe('replace');
    const afterFaces = Array.from(graph.faces.values()).filter((f) => f.layer === 'anvandningsomrade');
    expect(afterFaces).toHaveLength(3);
    expect(afterFaces.some((f) => f.properties.primar_beteckning === 'GATA')).toBe(true);
    expect(afterFaces.some((f) => f.properties.primar_beteckning === 'P')).toBe(true);
    expect(afterFaces.some((f) => f.properties.primar_beteckning === 'B')).toBe(true);

    // 5. Validator confirms zero TOPOLOGY_OVERLAP errors between GATA and B
    const valLayers = makeEmptyLayers();
    for (const f of graph.faces.values()) {
      if (f.layer === 'planomrade' || f.layer === 'anvandningsomrade') {
        valLayers[f.layer].push({
          fid: null,
          geometry: {
            type: 'MultiPolygon',
            coordinates: [[f.outer, ...f.holes]],
          },
          properties: f.properties,
        });
      }
    }
    const report = validateDetaljplan(valLayers, 'EPSG:3011', 'test.gpkg', catalog);
    const overlapErrors = report.issues.filter((i) => i.code === 'TOPOLOGY_OVERLAP');
    expect(overlapErrors).toEqual([]);
  });

  it('envelope3d respects baseZ, caps topZ, filters stacked provisions vertically, and emits under_mark without shadows', () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      rectPolyFeature(142380, 6582380, 142420, 6582420, { plan_uuid: 'p-3d', plannamn: '3D-test' }),
    ];
    layers.anvandningsomrade = [
      // 1. Underground garage -6..0 m -> must emit ONLY under_mark
      rectPolyFeature(142380, 6582380, 142420, 6582420, {
        objekt_uuid: 'anv-ug',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'P',
        vertikal_avgransning_min: -6,
        vertikal_avgransning_max: 0,
      }),
      // 2. Elevated deck +10..+28 m -> base_z_m = 10, top capped at 28
      rectPolyFeature(142390, 6582390, 142410, 6582410, {
        objekt_uuid: 'anv-deck',
        anvandningsform: 'Kvartersmark',
        primar_beteckning: 'K',
        vertikal_avgransning_min: 10,
        vertikal_avgransning_max: 28,
      }),
    ];
    layers.egenskapsomrade = [
      // h-provision on deck level exceeding vertical max (10 + 25 = 35 > 28 -> capped at 28)
      rectPolyFeature(142390, 6582390, 142410, 6582410, {
        objekt_uuid: 'h-deck',
        beteckning: 'h₁',
        kategori: 'Höjd',
        formulering: 'Högsta totalhöjd är 25 meter',
        vertikal_avgransning_min: 10,
        vertikal_avgransning_max: 35,
      }),
      // f-provision ONLY for ground/underground level (-6..5), must NOT apply to +10..+28 deck
      rectPolyFeature(142390, 6582390, 142410, 6582410, {
        objekt_uuid: 'f-ground',
        beteckning: 'f₁',
        kategori: 'Utformning',
        formulering: 'Platt tak och svart plåt',
        vertikal_avgransning_min: -6,
        vertikal_avgransning_max: 5,
      }),
    ];

    const env = build3dEnvelope(layers, { defaultGroundZ: 0 });
    const ugFeats = env.features.filter((f) => f.properties.source_anvandning_uuid === 'anv-ug');
    expect(ugFeats).toHaveLength(1);
    expect(ugFeats[0].properties.part_type).toBe('under_mark');
    expect(ugFeats[0].properties.base_z_m).toBe(-6);
    expect(ugFeats[0].properties.top_z_m).toBe(0);
    expect(ugFeats[0].properties.extrusion_m).toBe(6);

    const deckFacade = env.features.find(
      (f) => f.properties.source_anvandning_uuid === 'anv-deck' && f.properties.part_type === 'facade',
    );
    const deckRoof = env.features.find(
      (f) => f.properties.source_anvandning_uuid === 'anv-deck' && f.properties.part_type === 'roof',
    );
    expect(deckFacade).toBeDefined();
    expect(deckRoof).toBeDefined();
    expect(deckFacade!.properties.base_z_m).toBe(10);
    expect(deckRoof!.properties.top_z_m).toBe(28);
    expect(deckFacade!.properties.max_height_m).toBe(18);
    // f-ground (-6..5) was filtered out, so deck retains default sadeltak (not platt tak)
    expect(deckFacade!.properties.roof_type).toBe('sadeltak');

    // Shadows test: underground garage alone casts ZERO shadow
    const sol = computeSolarPositionStockholm('2027-06-21', '12:00', 142400, 6582400, 'EPSG:3011');
    const ugShadows = computeVectorShadows({ byggrattFeatures: ugFeats }, sol);
    expect(ugShadows.proposedFootprints).toEqual([]);
    expect(ugShadows.proposedOwnShadow).toEqual([]);
    expect(ugShadows.proposedTotalShadowAreaM2).toBe(0);
  });
});
