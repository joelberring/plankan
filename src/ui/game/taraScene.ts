import {
  PlanarGraph,
  type Coord2D,
  type EngineFeature,
  type PlanMetadata,
} from '../../engine';
import type { GrundkartaImportResult } from '../../io/dxf';
import { grundkartaImportToGpkgDoc, type GpkgDocument } from '../../io/gpkg';

export const TARA_CRS = 'EPSG:3011';
export const TARA_VIEW_CENTER = { e: 142401.0, n: 6582400.0 } as const;
export const TARA_INITIAL_SCALE = 500;

/**
 * Clickable cell interior coordinates (SWEREF 99 18 00) inside Kv. Soluret.
 * - `residential`: 50 x 32 m western block (also equals `buildable`, 50 x 24 m above y=6582392)
 * - `setback`: 50 x 8 m southern setback strip (forgårdsmark / Prickmark)
 * - `park`: 28 x 32 m eastern block (PARK)
 */
export const TARA_CELL_CENTERS = {
  residential: [142387.0, 6582404.0] as Coord2D,
  setback: [142387.0, 6582388.0] as Coord2D,
  buildable: [142387.0, 6582404.0] as Coord2D,
  park: [142426.0, 6582400.0] as Coord2D,
} as const;

function rectPolygon(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): { type: 'Polygon'; coordinates: Coord2D[][] } {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
    ],
  };
}

export function createTaraPlanMetadata(): PlanMetadata {
  return {
    plan_uuid: 'tara-utmaning-kv-soluret-0001',
    kommunkod: '0180',
    kommunnamn: 'Stockholm',
    plannamn: 'Kv. Soluret (Taras utmaning)',
    diarienummer: 'ÖVNING-01',
    aktbeteckning: 'ÖVN-2026-01',
    lagrum: 'PBL (2010:900)',
    status: 'Påbörjad',
    skede: 'Samråd',
    datum_paborjad: '2026-12-08',
    datum_beslut: null,
    datum_laga_kraft: null,
    genomforandetid_ar: 10,
    huvudmannaskap: 'Kommunalt',
    crs_plan: TARA_CRS,
    crs_hojd: 'RH 2000',
    grundkarta_datum: '2026-12-08',
    upprattad_av: 'Stadsbyggnadskontoret (övningsplan)',
    katalog_release: '7 (20251201)',
    stadsdel: 'Solursbacken',
    planchef: null,
    planhandlaggare: 'Tara',
    kartingenjor: null,
  };
}

export function createTaraGrundkartaDoc(): GpkgDocument {
  const fastigheter: EngineFeature[] = [
    {
      fid: 1,
      geometry: rectPolygon(142362, 6582384, 142412, 6582416),
      properties: {
        fastighet: 'Soluret 1',
        dxf_layer: 'GranslinjeFastighetgyB',
        entity_type: 'LWPOLYLINE',
        text: 'Soluret 1',
      },
    },
    {
      fid: 2,
      geometry: rectPolygon(142412, 6582384, 142440, 6582416),
      properties: {
        fastighet: 'Soluret Park 1:1',
        dxf_layer: 'GranslinjeFastighetgyB',
        entity_type: 'LWPOLYLINE',
        text: 'Soluret Park 1:1',
      },
    },
    {
      fid: 3,
      geometry: rectPolygon(142362, 6582422, 142440, 6582452),
      properties: {
        fastighet: 'Minutvisaren 2',
        dxf_layer: 'GranslinjeFastighetgyB',
        entity_type: 'LWPOLYLINE',
        text: 'Minutvisaren 2',
      },
    },
    {
      fid: 4,
      geometry: rectPolygon(142322, 6582384, 142346, 6582436),
      properties: {
        fastighet: 'Timvisaren 4',
        dxf_layer: 'GranslinjeFastighetgyB',
        entity_type: 'LWPOLYLINE',
        text: 'Timvisaren 4',
      },
    },
  ];

  const byggnader: EngineFeature[] = [
    {
      fid: 1,
      geometry: rectPolygon(142372, 6582428, 142402, 6582442),
      properties: {
        byggnad_id: 'bef_soluret_n1',
        dxf_layer: 'BostadByggnadgyB',
        entity_type: 'LWPOLYLINE',
      },
    },
    {
      fid: 2,
      geometry: rectPolygon(142328, 6582394, 142342, 6582424),
      properties: {
        byggnad_id: 'bef_soluret_v1',
        dxf_layer: 'BostadByggnadgyB',
        entity_type: 'LWPOLYLINE',
      },
    },
    {
      fid: 3,
      geometry: rectPolygon(142376, 6582356, 142418, 6582368),
      properties: {
        byggnad_id: 'bef_soluret_s1',
        dxf_layer: 'BostadByggnadgyB',
        entity_type: 'LWPOLYLINE',
      },
    },
  ];

  const vagmittlinjer: EngineFeature[] = [
    {
      fid: 1,
      geometry: {
        type: 'LineString',
        coordinates: [
          [142340, 6582376],
          [142462, 6582376],
        ],
      },
      properties: {
        gatunamn: 'Solursgatan',
        dxf_layer: 'VagmittlinjeglB',
        entity_type: 'LWPOLYLINE',
        text: 'Solursgatan',
        text_height_m: 2.2,
        rotation_deg: 0,
      },
    },
    {
      fid: 2,
      geometry: {
        type: 'LineString',
        coordinates: [
          [142352, 6582364],
          [142352, 6582448],
        ],
      },
      properties: {
        gatunamn: 'Klockgränd',
        dxf_layer: 'VagmittlinjeglB',
        entity_type: 'LWPOLYLINE',
        text: 'Klockgränd',
        text_height_m: 2.0,
        rotation_deg: 90,
      },
    },
  ];

  const hojdkurvor: EngineFeature[] = [
    {
      fid: 1,
      geometry: {
        type: 'LineString',
        coordinates: [
          [142334, 6582388],
          [142386, 6582390],
          [142450, 6582386],
        ],
      },
      properties: {
        hojd: 18.0,
        elevation: 18.0,
        dxf_layer: 'Hojdkurva1mglhB',
        entity_type: 'LWPOLYLINE',
        text: '+18,0',
      },
    },
    {
      fid: 2,
      geometry: {
        type: 'LineString',
        coordinates: [
          [142334, 6582406],
          [142392, 6582408],
          [142450, 6582404],
        ],
      },
      properties: {
        hojd: 19.0,
        elevation: 19.0,
        dxf_layer: 'Hojdkurva1mglhB',
        entity_type: 'LWPOLYLINE',
        text: '+19,0',
      },
    },
    {
      fid: 3,
      geometry: {
        type: 'LineString',
        coordinates: [
          [142334, 6582424],
          [142398, 6582426],
          [142450, 6582422],
        ],
      },
      properties: {
        hojd: 20.0,
        elevation: 20.0,
        dxf_layer: 'Hojdkurva1mglhB',
        entity_type: 'LWPOLYLINE',
        text: '+20,0',
      },
    },
  ];

  const importResult: GrundkartaImportResult = {
    layers: {
      gk_befintliga_byggnader: byggnader,
      gk_fastighetsgranser: fastigheter,
      gk_hojdkurvor: hojdkurvor,
      gk_vagmittlinjer: vagmittlinjer,
      gk_ovrigt: [],
    },
    layerSummary: [
      { tableName: 'gk_befintliga_byggnader', dxfLayers: ['BostadByggnadgyB'], count: byggnader.length },
      { tableName: 'gk_fastighetsgranser', dxfLayers: ['GranslinjeFastighetgyB'], count: fastigheter.length },
      { tableName: 'gk_hojdkurvor', dxfLayers: ['Hojdkurva1mglhB'], count: hojdkurvor.length },
      { tableName: 'gk_vagmittlinjer', dxfLayers: ['VagmittlinjeglB'], count: vagmittlinjer.length },
      { tableName: 'gk_ovrigt', dxfLayers: [], count: 0 },
    ],
    dxfLayerCount: 4,
    totalFeatures: byggnader.length + fastigheter.length + hojdkurvor.length + vagmittlinjer.length,
    skipped: 0,
    sourceCrs: TARA_CRS,
    targetCrs: TARA_CRS,
    arcMaxSagittaM: 0.005,
  };

  return grundkartaImportToGpkgDoc(importResult);
}

/**
 * Builds the pre-drawn boundary skeleton for Kv. Soluret so every block and
 * property zone can be stamped in 1 click with "Klicka på ytor" (magic_fill):
 * - Western block (50 x 32 m): Bostäder (B)
 *   - Southern strip (50 x 8 m, y=6582384..6582392): Prickmark
 *   - Northern buildable area (50 x 24 m, y=6582392..6582416): nockhöjd h₁
 * - Eastern block (28 x 32 m): PARK
 */
export function createTaraStarterGraph(): PlanarGraph {
  const g = new PlanarGraph();
  const opts = { snapTolM: 0.001, autoNodeIntersections: false } as const;

  // Western block perimeter (explicitly split at y=6582392 so there are zero T-junctions)
  g.addEdge(
    [
      [142362, 6582384],
      [142412, 6582384],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );
  g.addEdge(
    [
      [142362, 6582384],
      [142362, 6582392],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );
  g.addEdge(
    [
      [142362, 6582392],
      [142362, 6582416],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );
  g.addEdge(
    [
      [142362, 6582416],
      [142412, 6582416],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );
  g.addEdge(
    [
      [142412, 6582384],
      [142412, 6582392],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );
  g.addEdge(
    [
      [142412, 6582392],
      [142412, 6582416],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );

  // Eastern park perimeter
  g.addEdge(
    [
      [142412, 6582384],
      [142440, 6582384],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );
  g.addEdge(
    [
      [142440, 6582384],
      [142440, 6582416],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );
  g.addEdge(
    [
      [142412, 6582416],
      [142440, 6582416],
    ],
    ['anvandningsgrans'],
    {},
    opts,
  );

  // Internal property boundary dividing setback strip (y=6582384..6582392) from buildable zone
  g.addEdge(
    [
      [142362, 6582392],
      [142412, 6582392],
    ],
    ['egenskapsgrans'],
    {},
    opts,
  );

  return g;
}
