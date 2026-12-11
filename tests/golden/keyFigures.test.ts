import { describe, expect, it } from 'vitest';
import { CATALOG_ATTRIBUTION, BoverketCatalog } from '../../src/engine/catalog';
import {
  computePlanKeyFigures,
  formatKeyFiguresClipboardTable,
  formatKeyFiguresCsv,
} from '../../src/engine/keyFigures';
import { createPlanTemplateProject } from '../../src/engine/templates';
import type { EngineFeature } from '../../src/engine/types';
import { gpkgLayersToEngineLayers } from '../../src/engine/validator';
import { loadGpkg } from '../../src/io/gpkg';
import { DEMO_GPKG_PATH, GRUNDKARTA_GPKG_PATH, readFileBytes } from '../setup';

describe('R2.1 Key Figures & Affected Properties Engine', () => {
  it('computes accurate land-use, BYA/BTA/e-tal, dwelling estimate, and affected properties on demo_kvarter + grundkarta', async () => {
    const demoDoc = await loadGpkg(readFileBytes(DEMO_GPKG_PATH));
    const gkDoc = await loadGpkg(readFileBytes(GRUNDKARTA_GPKG_PATH));
    const layers = gpkgLayersToEngineLayers(demoDoc.layers);

    const gkFastighetsgranser = (gkDoc.layers.gk_fastighetsgranser?.features ??
      []) as unknown as readonly EngineFeature[];
    const gkHojdkurvor = (gkDoc.layers.gk_hojdkurvor?.features ??
      []) as unknown as readonly EngineFeature[];

    const report = computePlanKeyFigures(layers, {
      floorHeightM: 3.0,
      apartmentSizeM2: 70,
      adjacentBufferM: 25,
      gkFastighetsgranser,
      gkHojdkurvor,
    });

    expect(report.attribution).toBe(CATALOG_ATTRIBUTION);
    expect(report.planAreaM2).toBeCloseTo(15400, 0); // 140 * 110 m
    expect(report.planAreaHa).toBeCloseTo(1.54, 3);
    expect(report.kvartersmarkM2 + report.allmanPlatsM2 + report.vattenomradeM2).toBeCloseTo(
      report.planAreaM2,
      0,
    );
    expect(report.kvartersmarkM2).toBeGreaterThan(0);
    expect(report.allmanPlatsM2).toBeGreaterThan(0);
    expect(report.prickmarkM2).toBeGreaterThan(0);
    expect(report.korsmarkM2).toBeGreaterThan(0);
    expect(report.buildableAreaM2).toBeGreaterThan(0);
    expect(report.allowedByaM2).toBeGreaterThan(0);
    expect(report.estimatedBtaM2).toBeGreaterThan(report.allowedByaM2);
    expect(report.estimatedVolumeM3).toBeGreaterThan(0);
    expect(report.exploateringstalBta).not.toBeNull();
    expect(report.exploateringstalBya).not.toBeNull();
    expect(report.greenSharePct).toBeGreaterThan(0);
    expect(report.estimatedDwellingCount).toBeGreaterThan(0);

    const shareSum = report.usageBreakdown.reduce((s, u) => s + u.sharePct, 0);
    expect(shareSum).toBeCloseTo(100, 0);

    // Affected properties from grundkarta.gpkg
    const inside = report.affectedProperties.filter((p) => p.relation === 'inom_planomrade');
    const neighbors = report.affectedProperties.filter((p) => p.relation === 'granne_25m');
    expect(inside.length).toBeGreaterThan(0);
    expect(neighbors.length).toBeGreaterThan(0);
    expect(inside.some((p) => p.fastighetsbeteckning.startsWith('Eken'))).toBe(true);
    for (const p of inside) {
      expect(p.minDistanceM).toBe(0);
      expect(p.affectedAreaM2).toBeGreaterThan(0);
      expect(p.usageCodes.length).toBeGreaterThan(0);
    }
    for (const n of neighbors) {
      expect(n.affectedAreaM2).toBe(0);
      expect(n.minDistanceM).toBeGreaterThanOrEqual(0);
      expect(n.minDistanceM).toBeLessThanOrEqual(25);
    }

    // With adjacentBufferM: 0, only inside parcels are returned
    const reportNoBuf = computePlanKeyFigures(layers, {
      adjacentBufferM: 0,
      gkFastighetsgranser,
    });
    expect(reportNoBuf.affectedProperties.every((p) => p.relation === 'inom_planomrade')).toBe(true);
    expect(reportNoBuf.affectedProperties.length).toBe(inside.length);

    // Adjustable floorHeightM and apartmentSizeM2 affect BTA and dwelling count
    const reportTallFloor = computePlanKeyFigures(layers, {
      floorHeightM: 4.0,
      apartmentSizeM2: 50,
      adjacentBufferM: 0,
    });
    expect(reportTallFloor.estimatedBtaM2).toBeLessThanOrEqual(report.estimatedBtaM2);
    expect(reportTallFloor.floorHeightM).toBe(4.0);
    expect(reportTallFloor.apartmentSizeM2).toBe(50);

    // Check CSV & clipboard table formatting
    const csv = formatKeyFiguresCsv(report);
    expect(csv).toContain('Planområdesarea');
    expect(csv).toContain('Berörda fastigheter');
    expect(csv).toContain(CATALOG_ATTRIBUTION);

    const clip = formatKeyFiguresClipboardTable(report);
    expect(clip.html).toContain('<table');
    expect(clip.html).toContain(CATALOG_ATTRIBUTION);
    expect(clip.tsv).toContain('Planområdesarea\t');
    expect(clip.tsv).toContain(CATALOG_ATTRIBUTION);
  });

  it('supports line-only gk_fastighetsgranser + gk_fastighetstexter and open-line gk_ovrigt fallback', () => {
    const catalog = BoverketCatalog.load();
    const proj = createPlanTemplateProject('bostadskvarter_gata', {
      crs: 'EPSG:3011',
      plannamn: 'Linjefastigheter',
      kommunkod: '0180',
      kommun: 'Stockholm',
      katalog: catalog,
      origin: [150000, 6580000],
    });
    const ox = 150000;
    const oy = 6580000;

    // Closed parcel grid as line-only segments:
    // Parcel A inside [0..60, 0..100], Parcel B inside [60..120, 0..100], Neighbor C outside [120..180, 0..100]
    const lineFeats: EngineFeature[] = [
      {
        fid: 1,
        geometry: {
          type: 'LineString',
          coordinates: [
            [ox, oy],
            [ox + 180, oy],
            [ox + 180, oy + 100],
            [ox, oy + 100],
            [ox, oy],
          ],
        },
        properties: { dxf_layer: 'Granslinje' },
      },
      {
        fid: 2,
        geometry: {
          type: 'LineString',
          coordinates: [
            [ox + 60, oy],
            [ox + 60, oy + 100],
          ],
        },
        properties: { dxf_layer: 'Granslinje' },
      },
      {
        fid: 3,
        geometry: {
          type: 'LineString',
          coordinates: [
            [ox + 120, oy],
            [ox + 120, oy + 100],
          ],
        },
        properties: { dxf_layer: 'Granslinje' },
      },
    ];

    const labelFeats: EngineFeature[] = [
      {
        fid: 1,
        geometry: { type: 'Point', coordinates: [ox + 30, oy + 50] },
        properties: { text: 'Kvarteret Björken 1' },
      },
      {
        fid: 2,
        geometry: { type: 'Point', coordinates: [ox + 90, oy + 50] },
        properties: { text: 'Kvarteret Björken 2' },
      },
      {
        fid: 3,
        geometry: { type: 'Point', coordinates: [ox + 150, oy + 50] },
        properties: { text: 'Grannen 1:4' },
      },
    ];

    const report = computePlanKeyFigures(proj.layers, {
      adjacentBufferM: 25,
      gkFastighetsgranser: lineFeats,
      gkFastighetstexter: labelFeats,
    });

    const names = report.affectedProperties.map((r) => [r.fastighetsbeteckning, r.relation]);
    expect(names).toContainEqual(['Kvarteret Björken 1', 'inom_planomrade']);
    expect(names).toContainEqual(['Kvarteret Björken 2', 'inom_planomrade']);
    expect(names).toContainEqual(['Grannen 1:4', 'granne_25m']);

    // Also verify open-line + gk_ovrigt fallback when lines don't form closed cycles
    const openReport = computePlanKeyFigures(proj.layers, {
      adjacentBufferM: 25,
      gkFastighetsgranser: [lineFeats[1]], // single dividing line only
      gkOvrigtText: [
        {
          fid: 1,
          geometry: { type: 'Point', coordinates: [ox + 135, oy + 50] }, // 15 m east of planomrade
          properties: { text: 'Tallbacken 3:2' },
        },
        {
          fid: 2,
          geometry: { type: 'Point', coordinates: [ox + 135, oy + 60] },
          properties: { text: '14.5' }, // numeric height label must be ignored
        },
      ],
    });
    expect(openReport.affectedProperties.some((r) => r.fastighetsbeteckning === 'Tallbacken 3:2')).toBe(true);
    expect(openReport.affectedProperties.some((r) => r.fastighetsbeteckning === '14.5')).toBe(false);
  });
});
