import { describe, expect, it } from 'vitest';
import { BoverketCatalog } from '../../src/engine/catalog';
import {
  PLAN_TEMPLATES,
  createPlanTemplateProject,
  type PlanTemplateId,
} from '../../src/engine/templates';
import { repairPlanTopology } from '../../src/engine/topologyRepair';
import type { EngineFeature, PlanProject } from '../../src/engine/types';
import { validateDetaljplan } from '../../src/engine/validator';

function rectCoords(x0: number, y0: number, x1: number, y1: number) {
  return [
    [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ] as const,
    ],
  ] as const;
}

describe('R1.7 Plan Templates & R1.6 Topology Repair', () => {
  it('PLAN_TEMPLATES exposes all 4 templates and every template passes validateDetaljplan with 0 errors', () => {
    const catalog = BoverketCatalog.load();
    const expectedIds: PlanTemplateId[] = [
      'tom',
      'bostadskvarter_gata',
      'blandstad_bc',
      'skola_park',
    ];
    expect(PLAN_TEMPLATES.map((t) => t.id)).toEqual(expectedIds);

    for (const tpl of PLAN_TEMPLATES) {
      const crs = tpl.id === 'skola_park' ? 'EPSG:3006' : 'EPSG:3011';
      const project = createPlanTemplateProject(tpl.id, {
        crs,
        plannamn: `Testplan ${tpl.label}`,
        kommunkod: '0180',
        kommun: 'Stockholm',
        katalog: catalog,
        genomforandetidAr: 10,
      });

      const report = validateDetaljplan(project.layers, crs, `${tpl.id}.gpkg`, catalog);
      expect(report.error_count, `${tpl.id} validation errors: ${JSON.stringify(report.issues)}`).toBe(0);
      expect(report.is_valid).toBe(true);
      expect(report.summary.is_1to1_consistent).toBe(true);

      // Every provision UUID in layers must be an active Release 7 UUID
      for (const layerName of [
        'anvandningsomrade',
        'egenskapsomrade',
        'egenskapslinje',
        'egenskapspunkt',
        'administrativ_bestammelse',
      ] as const) {
        for (const feat of project.layers[layerName]) {
          const kUuid = String(feat.properties.katalog_uuid ?? '');
          expect(catalog.getByUuid(kUuid), `Active catalog entry for ${kUuid}`).not.toBeNull();
        }
      }
    }

    // Verify blandstad_bc includes combined BC and secondary C in planbestammelser
    const bcProj = createPlanTemplateProject('blandstad_bc', {
      crs: 'EPSG:3014',
      plannamn: 'Kvarteret Blandstad',
      kommunkod: '0380',
      kommun: 'Uppsala',
      katalog: catalog,
      genomforandetidAr: 12,
    });
    expect(bcProj.metadata?.genomforandetid_ar).toBe(12);
    expect(bcProj.layers.planbestammelser.some((r) => r.properties.beteckning === 'BC')).toBe(true);
    expect(bcProj.layers.planbestammelser.some((r) => r.properties.beteckning === 'C')).toBe(true);
    const bcReport = validateDetaljplan(bcProj.layers, 'EPSG:3014', 'blandstad.gpkg', catalog);
    expect(bcReport.error_count).toBe(0);
  });

  it('repairPlanTopology snaps <= 0.05 m micro-gaps, clips overlaps/outer bounds, removes slivers, and keeps illustration_* untouched', () => {
    const catalog = BoverketCatalog.load();
    const base = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3011',
      plannamn: 'Topologitest',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: catalog,
      origin: [150000, 6580000],
    });

    const bEntry = catalog.getByCode('DP_KM_B2')!;
    const gataEntry = catalog.getByCode('DP_AP_Gata')!;
    const prickEntry = catalog.getByCode(
      'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
    )!;
    const ox = 150000;
    const oy = 6580000;

    const broken: PlanProject = {
      ...base,
      layers: {
        ...base.layers,
        planomrade: [
          {
            ...base.layers.planomrade[0],
            geometry: {
              type: 'MultiPolygon',
              coordinates: rectCoords(ox, oy, ox + 100, oy + 80),
            },
          },
        ],
        anvandningsomrade: [
          // Gata covers y: 0..15, slightly protruding outside left by 3 m
          {
            fid: 1,
            geometry: {
              type: 'MultiPolygon',
              coordinates: rectCoords(ox - 3, oy, ox + 100, oy + 15),
            },
            properties: {
              objekt_uuid: 'u-gata-1',
              anvandningsform: gataEntry.anvandningsform,
              primar_beteckning: 'GATA',
              kombinerad_beteckning: 'GATA',
              katalog_uuid: gataEntry.uuid,
              bestammelsekod: gataEntry.bestammelsekod,
              formulering: gataEntry.bestammelseformulering,
              farg_namn: 'Ljusgrå',
              sekundar_anvandning: null,
              sekundar_katalog_uuid: null,
              vertikal_avgransning_min: null,
              vertikal_avgransning_max: null,
            },
          },
          // B overlaps GATA by 2 m (y: 13..80) and leaves a 0.03 m gap at top (y <= 79.97)
          {
            fid: 2,
            geometry: {
              type: 'MultiPolygon',
              coordinates: rectCoords(ox, oy + 13, ox + 100, oy + 79.97),
            },
            properties: {
              objekt_uuid: 'u-b-1',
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
          // Tiny sliver < 0.05 m²
          {
            fid: 3,
            geometry: {
              type: 'MultiPolygon',
              coordinates: rectCoords(ox + 10, oy + 20, ox + 10.1, oy + 20.1),
            },
            properties: {
              objekt_uuid: 'u-sliver-1',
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
        egenskapsomrade: [
          // Extends 5 m outside right border of planomrade
          {
            fid: 1,
            geometry: {
              type: 'MultiPolygon',
              coordinates: rectCoords(ox + 90, oy + 15, ox + 105, oy + 80),
            },
            properties: {
              objekt_uuid: 'eg-prick-1',
              anvandningsform: prickEntry.anvandningsform,
              kategori: prickEntry.kategori,
              beteckning: '',
              katalog_uuid: prickEntry.uuid,
              bestammelsekod: prickEntry.bestammelsekod,
              formulering: prickEntry.bestammelseformulering,
              symbol_typ: 'prickmark',
              sekundar_grans: 0,
              parameter_json: null,
            },
          },
        ],
        egenskapslinje: [],
        egenskapspunkt: [],
        administrativ_bestammelse: [],
        planbestammelser: [], // intentionally out of sync
        illustration_yta: [
          {
            fid: 1,
            geometry: {
              type: 'MultiPolygon',
              coordinates: rectCoords(ox - 10, oy - 10, ox + 5, oy + 5),
            },
            properties: { objekt_uuid: 'ill-yta-keep', typ: 'trad', label: 'Parkträd', beskrivning: null, farg_hex: '#558844' },
          },
        ],
        illustration_linje: [
          {
            fid: 1,
            geometry: {
              type: 'MultiLineString',
              coordinates: [[[ox - 5, oy - 5], [ox + 20, oy + 20]]],
            },
            properties: { objekt_uuid: 'ill-linje-keep', typ: 'gang', label: 'Gångstråk', beskrivning: null },
          },
        ],
        illustration_punkt: [
          {
            fid: 1,
            geometry: { type: 'Point', coordinates: [ox - 8, oy - 8] },
            properties: { objekt_uuid: 'ill-pt-keep', typ: 'trad', label: 'Träd', radius_m: 3 },
          },
        ],
      },
    };

    const preReport = validateDetaljplan(broken.layers, 'EPSG:3011', 'broken.gpkg', catalog);
    expect(preReport.is_valid).toBe(false);
    expect(preReport.error_count).toBeGreaterThan(0);

    const res = repairPlanTopology(broken);
    expect(res.snappedNodes).toBeGreaterThan(0);
    expect(res.clippedOverlaps).toBeGreaterThan(0);
    expect(res.removedSlivers).toBeGreaterThan(0);
    expect(res.summaryLines.length).toBeGreaterThanOrEqual(4);

    // Must not touch illustration_* layers (even though they extend outside planomrade!)
    expect(res.project.layers.illustration_yta).toEqual(broken.layers.illustration_yta);
    expect(res.project.layers.illustration_linje).toEqual(broken.layers.illustration_linje);
    expect(res.project.layers.illustration_punkt).toEqual(broken.layers.illustration_punkt);

    // Repaired project must pass validateDetaljplan with 0 errors
    const postReport = validateDetaljplan(res.project.layers, 'EPSG:3011', 'repaired.gpkg', catalog);
    expect(postReport.error_count, `Remaining errors: ${JSON.stringify(postReport.issues)}`).toBe(0);
    expect(postReport.is_valid).toBe(true);
    expect(postReport.summary.is_1to1_consistent).toBe(true);
  });

  it('repairPlanTopology preserves vertically distinct 3D property layers (vertikal_avgransning_min/max)', () => {
    const catalog = BoverketCatalog.load();
    const base = createPlanTemplateProject('tom', {
      crs: 'EPSG:3011',
      plannamn: 'Överdäckning 3D',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: catalog,
      origin: [150000, 6580000],
    });
    const gataEntry = catalog.getByCode('DP_AP_Gata')!;
    const cEntry = catalog.getByCode('DP_KM_C2')!;
    const ox = 150000;
    const oy = 6580000;

    const stackedAnv: EngineFeature[] = [
      {
        fid: 1,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(ox, oy, ox + 100, oy + 80) },
        properties: {
          objekt_uuid: 'u-gata-low',
          anvandningsform: gataEntry.anvandningsform,
          primar_beteckning: 'GATA',
          kombinerad_beteckning: 'GATA',
          katalog_uuid: gataEntry.uuid,
          bestammelsekod: gataEntry.bestammelsekod,
          formulering: gataEntry.bestammelseformulering,
          farg_namn: 'Ljusgrå',
          sekundar_anvandning: null,
          sekundar_katalog_uuid: null,
          vertikal_avgransning_min: 0,
          vertikal_avgransning_max: 10,
        },
      },
      {
        fid: 2,
        geometry: { type: 'MultiPolygon', coordinates: rectCoords(ox + 20, oy + 10, ox + 80, oy + 70) },
        properties: {
          objekt_uuid: 'u-c-deck',
          anvandningsform: cEntry.anvandningsform,
          primar_beteckning: 'C',
          kombinerad_beteckning: 'C',
          katalog_uuid: cEntry.uuid,
          bestammelsekod: cEntry.bestammelsekod,
          formulering: cEntry.bestammelseformulering,
          farg_namn: 'Brun',
          sekundar_anvandning: null,
          sekundar_katalog_uuid: null,
          vertikal_avgransning_min: 10,
          vertikal_avgransning_max: 30,
        },
      },
    ];

    const proj: PlanProject = {
      ...base,
      layers: {
        ...base.layers,
        anvandningsomrade: stackedAnv,
      },
    };

    const res = repairPlanTopology(proj);
    expect(res.project.layers.anvandningsomrade.length).toBe(2);
    const report = validateDetaljplan(res.project.layers, 'EPSG:3011', 'stacked3d.gpkg', catalog);
    expect(report.error_count).toBe(0);
    expect(report.is_valid).toBe(true);
  });

  it('repairPlanTopology fills intentional gaps > snapGapTolM and clips egenskapslinje / egenskapspunkt inside planomrade', () => {
    const catalog = BoverketCatalog.load();
    const base = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3011',
      plannamn: 'Luckfyllnad & Linjeklipp',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: catalog,
      origin: [150000, 6580000],
    });
    const bEntry = catalog.getByCode('DP_KM_B2')!;
    const gataEntry = catalog.getByCode('DP_AP_Gata')!;
    const lineEntry =
      catalog
        .search({
          query: 'utfart',
          anvandningsform: 'Kvartersmark',
          geometrityp: 'Linje',
        })
        .find((e) => e.placeholders.length === 0 && !e.beteckning.includes('#')) ??
      catalog
        .search({ anvandningsform: 'Kvartersmark', geometrityp: 'Linje' })
        .find((e) => e.placeholders.length === 0 && !e.beteckning.includes('#'));
    const ptEntry = catalog
      .search({ anvandningsform: 'Kvartersmark', geometrityp: 'Punkt' })
      .find((e) => e.placeholders.length === 0 && !e.beteckning.includes('#'));
    const ox = 150000;
    const oy = 6580000;

    const projWithGap: PlanProject = {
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
            geometry: { type: 'MultiPolygon', coordinates: rectCoords(ox, oy, ox + 100, oy + 14) },
            properties: {
              objekt_uuid: 'g-1',
              anvandningsform: gataEntry.anvandningsform,
              primar_beteckning: 'GATA',
              kombinerad_beteckning: 'GATA',
              katalog_uuid: gataEntry.uuid,
              bestammelsekod: gataEntry.bestammelsekod,
              formulering: gataEntry.bestammelseformulering,
              farg_namn: 'Ljusgrå',
              sekundar_anvandning: null,
              sekundar_katalog_uuid: null,
              vertikal_avgransning_min: null,
              vertikal_avgransning_max: null,
            },
          },
          // 1 m gap between y=14 and y=15
          {
            fid: 2,
            geometry: { type: 'MultiPolygon', coordinates: rectCoords(ox, oy + 15, ox + 100, oy + 80) },
            properties: {
              objekt_uuid: 'b-1',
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
        egenskapsomrade: [],
        egenskapslinje: lineEntry
          ? [
              {
                fid: 1,
                geometry: {
                  type: 'MultiLineString',
                  coordinates: [[[ox - 5, oy + 15], [ox + 50, oy + 15]]],
                },
                properties: {
                  objekt_uuid: 'line-1',
                  anvandningsform: lineEntry.anvandningsform,
                  kategori: lineEntry.kategori,
                  beteckning: lineEntry.beteckning,
                  katalog_uuid: lineEntry.uuid,
                  bestammelsekod: lineEntry.bestammelsekod,
                  formulering: lineEntry.bestammelseformulering,
                  symbol_typ: 'linje',
                  parameter_json: null,
                },
              },
            ]
          : [],
        egenskapspunkt: ptEntry
          ? [
              {
                fid: 1,
                geometry: {
                  type: 'Point',
                  coordinates: [ox + 100.03, oy + 50],
                },
                properties: {
                  objekt_uuid: 'pt-1',
                  anvandningsform: ptEntry.anvandningsform,
                  kategori: ptEntry.kategori,
                  beteckning: ptEntry.beteckning,
                  katalog_uuid: ptEntry.uuid,
                  bestammelsekod: ptEntry.bestammelsekod,
                  formulering: ptEntry.bestammelseformulering,
                  symbol_typ: ptEntry.symbol ?? 'punkt',
                  varde_numeriskt: null,
                  parameter_json: null,
                },
              },
            ]
          : [],
      },
    };

    const res = repairPlanTopology(projWithGap);
    expect(res.filledGaps).toBeGreaterThan(0);
    const report = validateDetaljplan(res.project.layers, 'EPSG:3011', 'gapfilled.gpkg', catalog);
    expect(report.error_count, `Errors: ${JSON.stringify(report.issues)}`).toBe(0);
  });
});
