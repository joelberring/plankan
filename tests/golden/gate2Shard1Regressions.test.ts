import { describe, expect, it } from 'vitest';
import { BoverketCatalog } from '../../src/engine/catalog';
import { computePlanKeyFigures } from '../../src/engine/keyFigures';
import { createPlanTemplateProject } from '../../src/engine/templates';
import { repairPlanTopology } from '../../src/engine/topologyRepair';
import type { PlanLayersMap, PlanProject } from '../../src/engine/types';
import { validateDetaljplan } from '../../src/engine/validator';
import { parseDxfToGrundkarta } from '../../src/io/dxf';
import { DXF_LAYER_ADMINISTRATIV, exportPlanToDxfString } from '../../src/io/dxfExport';

function rectCoords(x0: number, y0: number, x1: number, y1: number) {
  return [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] as const]] as const;
}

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

describe('Gate 2 Shard 1 Regression Tests', () => {
  const catalog = BoverketCatalog.load();
  const bEntry = catalog.getByCode('DP_KM_B2')!;
  const kEntry =
    catalog.search({ query: 'Kontor' }).find((e) => e.beteckning === 'K') ??
    catalog.getByCode('DP_KM_C2')!;
  const gataEntry = catalog.getByCode('DP_AP_Gata')!;
  const parkEntry = catalog.getByCode('DP_AP_Park')!;

  it('BUG-1: repairPlanTopology snaps unaligned anvandningsomrade vertex <= 0.05 m onto planomrade segment', () => {
    const base = createPlanTemplateProject('tom', {
      crs: 'EPSG:3011',
      plannamn: 'SegmentSnapRegression',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: catalog,
      origin: [150000, 6580000],
    });
    const ox = 150000;
    const oy = 6580000;

    // Middle vertex (ox + 99.97, oy + 40) is 0.03 m from planomrade edge (ox + 100, oy..oy+80)
    // and 40 m away from corners, so only segment snapping can close the micro-gap when fillSmallGaps=false.
    const proj: PlanProject = {
      ...base,
      layers: {
        ...base.layers,
        planomrade: [
          {
            ...base.layers.planomrade[0],
            geometry: { type: 'MultiPolygon', coordinates: rectCoords(ox, oy, ox + 100, oy + 80) },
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
                    [ox, oy],
                    [ox + 100, oy],
                    [ox + 99.97, oy + 40],
                    [ox + 100, oy + 80],
                    [ox, oy + 80],
                    [ox, oy],
                  ],
                ],
              ],
            },
            properties: {
              objekt_uuid: 'u-b-indent',
              anvandningsform: bEntry.anvandningsform,
              primar_beteckning: 'B',
              kombinerad_beteckning: 'B',
              katalog_uuid: bEntry.uuid,
              bestammelsekod: bEntry.bestammelsekod,
              formulering: bEntry.bestammelseformulering,
              farg_namn: 'Gul',
              sekundar_anvandning: null,
              sekundar_katalog_uuid: null,
              vertikal_avgransning_min: null,
              vertikal_avgransning_max: null,
            },
          },
        ],
      },
    };

    const res = repairPlanTopology(proj, { fillSmallGaps: false });
    const report = validateDetaljplan(res.project.layers, 'EPSG:3011', 'seg-snap.gpkg', catalog);
    expect(report.error_count, JSON.stringify(report.issues)).toBe(0);
  });

  it('BUG-2: computePlanKeyFigures returns null e-tal when plan has no kvartersmark', () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      {
        fid: 1,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(150000, 6580000, 150100, 6580100) },
        properties: { plan_uuid: 'p-park', plannamn: 'Endast Park' },
      },
    ];
    layers.anvandningsomrade = [
      {
        fid: 1,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(150000, 6580000, 150100, 6580100) },
        properties: {
          objekt_uuid: 'anv-park',
          anvandningsform: 'Allmän plats',
          primar_beteckning: 'PARK',
          kombinerad_beteckning: 'PARK',
          katalog_uuid: parkEntry.uuid,
        },
      },
    ];

    const report = computePlanKeyFigures(layers);
    expect(report.kvartersmarkM2).toBe(0);
    expect(report.exploateringstalBta).toBeNull();
    expect(report.exploateringstalBya).toBeNull();
  });

  it('BUG-3: computePlanKeyFigures excludes underground under_mark anvandningsomrade from buildableAreaM2', () => {
    const layers = makeEmptyLayers();
    layers.planomrade = [
      {
        fid: 1,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(150000, 6580000, 150100, 6580100) },
        properties: { plan_uuid: 'p-stacked', plannamn: 'Underjordisk anläggning' },
      },
    ];
    layers.anvandningsomrade = [
      {
        fid: 1,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(150000, 6580000, 150100, 6580100) },
        properties: {
          objekt_uuid: 'anv-gata-0-10',
          anvandningsform: 'Allmän plats',
          primar_beteckning: 'GATA',
          kombinerad_beteckning: 'GATA',
          katalog_uuid: gataEntry.uuid,
          vertikal_avgransning_min: 0,
          vertikal_avgransning_max: 10,
        },
      },
      {
        fid: 2,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(150020, 6580020, 150080, 6580080) },
        properties: {
          objekt_uuid: 'anv-k-10-30',
          anvandningsform: 'Kvartersmark',
          primar_beteckning: 'K',
          kombinerad_beteckning: 'K',
          katalog_uuid: kEntry.uuid,
          vertikal_avgransning_min: 10,
          vertikal_avgransning_max: 30,
        },
      },
      {
        fid: 3,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(150000, 6580000, 150100, 6580100) },
        properties: {
          objekt_uuid: 'anv-ug-6-0',
          anvandningsform: 'Kvartersmark',
          primar_beteckning: 'P',
          kombinerad_beteckning: 'P',
          katalog_uuid: kEntry.uuid,
          vertikal_avgransning_min: -6,
          vertikal_avgransning_max: 0,
        },
      },
    ];

    const report = computePlanKeyFigures(layers);
    expect(report.buildableAreaM2).toBeCloseTo(3600, 1);
    expect(report.buildableAreaM2).toBeLessThanOrEqual(report.planAreaM2);
  });

  it('BUG-4: exportPlanToDxfString emits LineString/MultiLineString administrativ_bestammelse to DP_ADMINISTRATIV', () => {
    const proj = createPlanTemplateProject('tom', {
      crs: 'EPSG:3011',
      plannamn: 'AdmLinjeDxf',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: catalog,
      origin: [150000, 6580000],
    });
    const lineAdmEntry =
      catalog.search({ bestammelsetyp: 'Administrativ bestämmelse', geometrityp: 'Linje' })[0] ??
      catalog.getByCode('DP_KM_Eg_UtokadLovplikt_UtokadeKrav_Bygglov')!;

    proj.layers.administrativ_bestammelse.push({
      fid: 1,
      geometry: {
        type: 'MultiLineString',
        coordinates: [
          [
            [150000, 6580000],
            [150100, 6580000],
          ],
        ],
      },
      properties: {
        objekt_uuid: 'adm-line-1',
        anvandningsform: lineAdmEntry.anvandningsform,
        kategori: lineAdmEntry.kategori,
        beteckning: lineAdmEntry.beteckning,
        katalog_uuid: lineAdmEntry.uuid,
        bestammelsekod: lineAdmEntry.bestammelsekod,
        formulering: lineAdmEntry.bestammelseformulering,
        galler_hela_planomradet: 0,
        parameter_json: null,
      },
    });

    const dxf = exportPlanToDxfString(proj.layers, proj.metadata, { include3dEnvelope: false });
    const parsed = parseDxfToGrundkarta(dxf, { sourceCrs: 'EPSG:3011', targetCrs: 'EPSG:3011' });
    const admParsed = Object.values(parsed.layers)
      .flat()
      .filter((f) => f.properties.dxf_layer === DXF_LAYER_ADMINISTRATIV);

    expect(admParsed.length).toBeGreaterThan(0);
  });
});
