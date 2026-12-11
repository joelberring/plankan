import { createDefaultPhysicalModelConfig, type PhysicalModelConfig } from '../../src/engine/physicalModel';
import type { EngineFeature, PlanLayersMap, PlanMetadata, Polygon2D, Ring2D } from '../../src/engine/types';

function makeRectRing(x0: number, y0: number, x1: number, y1: number): Ring2D {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}

export interface SyntheticPhysicalModelFixture {
  readonly E0: number;
  readonly N0: number;
  readonly planLayers: PlanLayersMap;
  readonly gkContours: EngineFeature[];
  readonly gkPoints: EngineFeature[];
  readonly gkBuildings: EngineFeature[];
  readonly gkRoadAndPaving: EngineFeature[];
  readonly meta: PlanMetadata;
  readonly cfg: PhysicalModelConfig;
}

/**
 * Clean synthetic test fixture exercising Block B1–B12:
 * - Steep terrain (> 40 m span over 300 m)
 * - Erroneous +180 m elevation outlier point
 * - `gk_ovrigt` TEXT/MTEXT labels with numeric strings
 * - Existing buildings with 3D Z, `takfot`, `nock`, `hojd`, `vaningar`, missing height (`isDefaultHeight`), and outside-frame
 * - Open `Vägkant` polylines that chain & snap into a closed cut polygon, plus `Kantsten`, `Fastighetsgränser`, and `Stödmur`
 */
export function buildSyntheticPhysicalModelFixture(
  cfgOverrides: Partial<PhysicalModelConfig> = {},
): SyntheticPhysicalModelFixture {
  const E0 = 674_000;
  const N0 = 6_580_000;

  const planRect: Polygon2D = [makeRectRing(E0 - 50, N0 - 40, E0 + 50, N0 + 40)];
  const planLayers: PlanLayersMap = {
    planomrade: [
      {
        fid: 1,
        geometry: { type: 'Polygon', coordinates: planRect },
        properties: { objekt_uuid: 'synth-plan-1', plannamn: 'Detaljplan för Tallbacken' },
      },
    ],
    anvandningsomrade: [
      {
        fid: 2,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 35, N0 - 25, E0 + 10, N0 + 15)] },
        properties: {
          objekt_uuid: 'synth-anv-b',
          primar_beteckning: 'B',
          kombinerad_beteckning: 'B',
          anvandningsform: 'Kvartersmark',
          farg_namn: 'Gul',
        },
      },
      {
        fid: 3,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 + 10, N0 - 40, E0 + 50, N0 + 40)] },
        properties: {
          objekt_uuid: 'synth-anv-gata',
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
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 35, N0 - 25, E0 + 10, N0 + 15)] },
        properties: {
          objekt_uuid: 'synth-eg-h1',
          beteckning: 'h₁',
          kategori: 'Höjd',
          varde_numeriskt: 15.0,
          enhet: 'm',
        },
      },
      {
        fid: 5,
        geometry: { type: 'Polygon', coordinates: [makeRectRing(E0 - 35, N0 - 25, E0 + 10, N0 + 15)] },
        properties: {
          objekt_uuid: 'synth-eg-o1',
          beteckning: 'o₁',
          kategori: 'Utformning',
          takform: 'sadeltak',
          varde_numeriskt: 24,
          enhet: 'grader',
        },
      },
    ],
    egenskapslinje: [],
    egenskapspunkt: [
      {
        fid: 6,
        geometry: { type: 'Point', coordinates: [E0, N0] },
        properties: { symbol_typ: 'hojd_rh2000', varde_numeriskt: 30.0 },
      },
    ],
    administrativ_bestammelse: [],
    planbestammelser: [],
    illustration_yta: [],
    illustration_linje: [],
    illustration_punkt: [],
    byggratt_3d: [],
  };

  // Steep slope along Easting: z(dx) = 30 + 0.2 * dx
  // Frame with marginM = 70 covers dx in [-120, +120] (widthM = 240 m) => z in [6 m, 54 m] (span 48 m -> 60 m / 300 m > 40 m / 300 m)
  const gkContours: EngineFeature[] = [-120, -90, -60, -30, 0, 30, 60, 90, 120].map((dx, idx) => {
    const z = 30 + dx * 0.2;
    return {
      fid: 100 + idx,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + dx, N0 - 150, z],
          [E0 + dx, N0 + 150, z],
        ],
      },
      properties: { table_name: 'gk_hojdkurvor', dxf_layer: 'Hojdkurva - glhB', hojd_m: z },
    };
  });

  const gkPoints: EngineFeature[] = [
    // Valid spot height consistent with slope at (E0 - 45, N0 + 10) -> z = 21 m
    {
      fid: 201,
      geometry: { type: 'Point', coordinates: [E0 - 45, N0 + 10, 21.0] },
      properties: { table_name: 'gk_hojd', dxf_layer: 'Markhojd' },
    },
    // Erroneous +180 m elevation outlier spike
    {
      fid: 202,
      geometry: { type: 'Point', coordinates: [E0 + 5, N0 + 5, 180.0] },
      properties: { table_name: 'gk_hojd', dxf_layer: 'Markhojd' },
    },
    // gk_ovrigt TEXT & MTEXT labels with numbers -> MUST be ignored as terrain heights
    {
      fid: 203,
      geometry: { type: 'Point', coordinates: [E0 - 15, N0 + 12] },
      properties: {
        table_name: 'gk_ovrigt',
        dxf_layer: 'OvrigtText',
        entity_type: 'TEXT',
        text: '245',
      },
    },
    {
      fid: 204,
      geometry: { type: 'Point', coordinates: [E0 + 18, N0 - 12] },
      properties: {
        table_name: 'gk_ovrigt',
        dxf_layer: 'Fastighetsnummer',
        entity_type: 'MTEXT',
        text: '312',
      },
    },
  ];

  const gkBuildings: EngineFeature[] = [
    // 1. Building without height -> isDefaultHeight === true (12 m), sitting on steep slope (dx in [-80, -60])
    {
      fid: 301,
      geometry: {
        type: 'Polygon',
        coordinates: [makeRectRing(E0 - 80, N0 - 10, E0 - 60, N0 + 10)],
      },
      properties: { objekt_uuid: 'synth-b-default', dxf_layer: 'Byggnad - gyB', namn: 'Hus Saknar Höjd' },
    },
    // 2. Building with 3D geometry vertex Z (base 42 m, eaves/roof 56.5 m -> span 14.5 m)
    {
      fid: 302,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [E0 + 60, N0 - 10, 42.0],
            [E0 + 80, N0 - 10, 42.0],
            [E0 + 80, N0 + 10, 56.5],
            [E0 + 60, N0 + 10, 56.5],
            [E0 + 60, N0 - 10, 42.0],
          ],
        ],
      },
      properties: { objekt_uuid: 'synth-b-3d', dxf_layer: 'Byggnad - gyB', namn: 'Hus 3D Z' },
    },
    // 3. Building with explicit takfot attribute
    {
      fid: 303,
      geometry: {
        type: 'Polygon',
        coordinates: [makeRectRing(E0 - 80, N0 + 25, E0 - 60, N0 + 40)],
      },
      properties: { objekt_uuid: 'synth-b-takfot', dxf_layer: 'Byggnad - gyB', takfot: 8.5 },
    },
    // 4. Building with explicit nock attribute
    {
      fid: 304,
      geometry: {
        type: 'Polygon',
        coordinates: [makeRectRing(E0 - 80, N0 - 45, E0 - 60, N0 - 30)],
      },
      properties: { objekt_uuid: 'synth-b-nock', dxf_layer: 'Byggnad - gyB', nock: 13.2 },
    },
    // 5. Building with explicit hojd attribute (Swedish decimal string)
    {
      fid: 305,
      geometry: {
        type: 'Polygon',
        coordinates: [makeRectRing(E0 + 60, N0 + 25, E0 + 80, N0 + 40)],
      },
      properties: { objekt_uuid: 'synth-b-hojd', dxf_layer: 'Byggnad - gyB', hojd: '10,5 m' },
    },
    // 6. Building with floor count attribute (4 floors -> 12.0 m)
    {
      fid: 306,
      geometry: {
        type: 'Polygon',
        coordinates: [makeRectRing(E0 + 60, N0 - 45, E0 + 80, N0 - 30)],
      },
      properties: { objekt_uuid: 'synth-b-floors', dxf_layer: 'Byggnad - gyB', vaningar: 4 },
    },
    // 7. Outside-frame building (far outside frame) -> inFrame === false
    {
      fid: 307,
      geometry: {
        type: 'Polygon',
        coordinates: [makeRectRing(E0 + 300, N0 + 300, E0 + 320, N0 + 320)],
      },
      properties: { objekt_uuid: 'synth-b-outside', dxf_layer: 'Byggnad - gyB', hojd_m: 9.0 },
    },
  ];

  const gkRoadAndPaving: EngineFeature[] = [
    // Two open `Vägkant` boundary lines with 0.12 m endpoint gap that chain & snap into a closed 40 x 12 m cut polygon
    {
      fid: 401,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 - 20, N0 + 45],
          [E0 + 20, N0 + 45],
          [E0 + 20, N0 + 57],
        ],
      },
      properties: { dxf_layer: 'Vägkant' },
    },
    {
      fid: 402,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + 19.92, N0 + 57.05],
          [E0 - 20, N0 + 57],
          [E0 - 20.05, N0 + 45.06],
        ],
      },
      properties: { dxf_layer: 'Vägkant' },
    },
    // Curb -> enabled by default (`mill_curb`)
    {
      fid: 403,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 + 10, N0 - 35],
          [E0 + 10, N0 + 35],
        ],
      },
      properties: { dxf_layer: 'Kantsten' },
    },
    // Property boundary & retaining wall -> excluded (`ignore`) by default per B6
    {
      fid: 404,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 - 45, N0 - 30],
          [E0 + 45, N0 - 30],
        ],
      },
      properties: { dxf_layer: 'Fastighetsgränser' },
    },
    {
      fid: 405,
      geometry: {
        type: 'LineString',
        coordinates: [
          [E0 - 45, N0 + 30],
          [E0 + 45, N0 + 30],
        ],
      },
      properties: { dxf_layer: 'Stödmur' },
    },
  ];

  const meta: PlanMetadata = {
    plan_uuid: '33333333-3333-4333-8333-333333333333',
    kommunkod: '0180',
    kommunnamn: 'Exempelkommun',
    plannamn: 'Detaljplan för Tallbacken',
    diarienummer: '2026-0420',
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

  const cfg = createDefaultPhysicalModelConfig({
    scaleDenominator: 500,
    contourStepM: 1,
    marginM: 70,
    sockelDepthM: 2.0,
    stlLayoutMode: 'flat_grid',
    terrainMode: 'stepped',
    engravePlanBoundary: true,
    engravePropertyBounds: false,
    ...cfgOverrides,
  });

  return {
    E0,
    N0,
    planLayers,
    gkContours,
    gkPoints,
    gkBuildings,
    gkRoadAndPaving,
    meta,
    cfg,
  };
}
