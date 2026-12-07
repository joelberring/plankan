import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARC_MAX_SAGITTA_M,
  GRUNDKARTA_GROUP_TABLES,
  classifyDxfLayerToGrundkarta,
  isStockholmDxfLayer,
  parseDxfToGrundkarta,
  type GrundkartaGroupTable,
} from '../../src/io/dxf';
import {
  exportGpkg,
  grundkartaImportToGpkgDoc,
  isGrundkartaGpkg,
  isPlanGpkg,
  loadGpkg,
} from '../../src/io/gpkg';
import { getUnpackedWorkerBytes } from '../../src/io/workerRunner';
import type { EngineFeature, EngineGeometry } from '../../src/engine/types';
import { buildSyntheticDxf } from '../helpers/dxfGenerator';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const FIXTURE_DXF = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_stockholm.dxf');
const FIXTURE_EXPECTED = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_stockholm_expected.geojson');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');

interface ExpectedGeoJson {
  readonly summary: ReadonlyArray<{
    readonly tableName: GrundkartaGroupTable;
    readonly dxfLayers: readonly string[];
    readonly count: number;
  }>;
  readonly features: ReadonlyArray<{
    readonly geometry: EngineGeometry;
    readonly properties: Record<string, string | number | boolean | null>;
  }>;
}

function collectAllCoords(geom: EngineGeometry | null): number[][] {
  if (!geom) return [];
  const pts: number[][] = [];
  if (geom.type === 'Point') {
    pts.push([...geom.coordinates]);
  } else if (geom.type === 'LineString' || geom.type === 'MultiPoint') {
    for (const c of geom.coordinates) pts.push([...c]);
  } else if (geom.type === 'Polygon' || geom.type === 'MultiLineString') {
    for (const ring of geom.coordinates) {
      for (const c of ring) pts.push([...c]);
    }
  } else if (geom.type === 'MultiPolygon' || geom.type === 'MultiPolygonZ') {
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        for (const c of ring) pts.push([...c]);
      }
    }
  }
  return pts;
}

describe('F5 DXF Import, Arc/Bulge/Insert Geometry & Grundkarta GPKG Isolation', () => {
  it('imports fixtures/demo/test_stockholm.dxf and matches every vertex in test_stockholm_expected.geojson within <= 0.001 m', () => {
    const dxfBytes = new Uint8Array(fs.readFileSync(FIXTURE_DXF));
    const expected = JSON.parse(fs.readFileSync(FIXTURE_EXPECTED, 'utf8')) as ExpectedGeoJson;

    const result = parseDxfToGrundkarta(dxfBytes, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3011',
      arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
    });

    expect(result.skipped).toBe(0);
    expect(result.totalFeatures).toBe(expected.features.length);
    expect(result.layerSummary).toEqual(expected.summary);

    const actualFeatures: Array<{ table: GrundkartaGroupTable; feat: EngineFeature }> = [];
    for (const table of GRUNDKARTA_GROUP_TABLES) {
      for (const feat of result.layers[table]) {
        actualFeatures.push({ table, feat });
      }
    }

    expect(actualFeatures.length).toBe(expected.features.length);

    for (let i = 0; i < expected.features.length; i++) {
      const exp = expected.features[i];
      const act = actualFeatures[i];
      expect(act.table).toBe(exp.properties.gk_table);
      expect(act.feat.properties.dxf_layer).toBe(exp.properties.dxf_layer);
      expect(act.feat.properties.entity_type).toBe(exp.properties.entity_type);
      expect(act.feat.geometry?.type).toBe(exp.geometry.type);

      const actPts = collectAllCoords(act.feat.geometry);
      const expPts = collectAllCoords(exp.geometry);
      expect(actPts.length).toBe(expPts.length);

      for (let k = 0; k < expPts.length; k++) {
        expect(Math.abs(actPts[k][0] - expPts[k][0])).toBeLessThanOrEqual(0.001);
        expect(Math.abs(actPts[k][1] - expPts[k][1])).toBeLessThanOrEqual(0.001);
      }
    }
  });

  it('expands LWPOLYLINE bulge, ARC (sagitta <= 0.005 m + original arc metadata), CIRCLE, TEXT/MTEXT, and INSERT blocks accurately', () => {
    const dxfBytes = new Uint8Array(fs.readFileSync(FIXTURE_DXF));
    const result = parseDxfToGrundkarta(dxfBytes, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3011',
      arcMaxSagittaM: 0.005,
    });

    // 1. LWPOLYLINE with bulge (BostadsbyggnadFlerbostadshusgyB)
    const bulgeBuilding = result.layers.gk_befintliga_byggnader.find(
      (f) => f.properties.dxf_layer === 'BostadsbyggnadFlerbostadshusgyB',
    );
    expect(bulgeBuilding?.geometry?.type).toBe('MultiPolygon');
    expect(collectAllCoords(bulgeBuilding?.geometry ?? null).length).toBeGreaterThan(10);

    // 2. ARC with sagitta <= 0.005 m and original arc metadata preserved
    const arcFeat = result.layers.gk_vagmittlinjer.find((f) => f.properties.entity_type === 'ARC');
    expect(arcFeat).toBeDefined();
    expect(arcFeat?.properties.arc_center_x).toBe(142440);
    expect(arcFeat?.properties.arc_center_y).toBe(6582392);
    expect(arcFeat?.properties.arc_radius_m).toBe(8);
    expect(arcFeat?.properties.arc_start_deg).toBe(0);
    expect(arcFeat?.properties.arc_end_deg).toBe(90);
    expect(Number(arcFeat?.properties.arc_sagitta_m)).toBeLessThanOrEqual(0.005);
    expect(typeof arcFeat?.properties.arc_json).toBe('string');

    const arcPts = collectAllCoords(arcFeat?.geometry ?? null);
    expect(arcPts.length).toBeGreaterThanOrEqual(10);
    for (let i = 0; i < arcPts.length; i++) {
      const r = Math.hypot(arcPts[i][0] - 142440, arcPts[i][1] - 6582392);
      expect(Math.abs(r - 8)).toBeLessThanOrEqual(1e-9);
      if (i > 0) {
        const mx = 0.5 * (arcPts[i - 1][0] + arcPts[i][0]);
        const my = 0.5 * (arcPts[i - 1][1] + arcPts[i][1]);
        const sagitta = 8 - Math.hypot(mx - 142440, my - 6582392);
        expect(sagitta).toBeLessThanOrEqual(0.005);
      }
    }

    // 3. CIRCLE (BYGGNAD)
    const circleFeat = result.layers.gk_befintliga_byggnader.find(
      (f) => f.properties.entity_type === 'CIRCLE',
    );
    expect(circleFeat?.geometry?.type).toBe('MultiPolygon');
    expect(circleFeat?.properties.arc_radius_m).toBe(4);

    // 4. TEXT & MTEXT with Swedish characters
    const mtextFeat = result.layers.gk_vagmittlinjer.find(
      (f) => f.properties.entity_type === 'MTEXT',
    );
    expect(mtextFeat?.properties.text).toBe('LINDVÄGEN');

    const textFeat = result.layers.gk_ovrigt.find((f) => f.properties.entity_type === 'TEXT');
    expect(textFeat?.properties.text).toBe('Kvarteret Gläntan 1:4');

    // 5. INSERT block expansion (TRAD_SYMBOL -> 1 CIRCLE + 2 LINEs rotated 30 deg at [142402, 6582425])
    const blockFeats = result.layers.gk_ovrigt.filter(
      (f) => f.properties.block_name === 'TRAD_SYMBOL',
    );
    expect(blockFeats.length).toBe(3);
    expect(blockFeats.map((f) => f.properties.entity_type)).toEqual(['CIRCLE', 'LINE', 'LINE']);
  });

  it('maps Stockholm DXF layers into gk_befintliga_byggnader, gk_fastighetsgranser, gk_hojdkurvor, gk_vagmittlinjer, and gk_ovrigt', () => {
    expect(isStockholmDxfLayer('BostadsbyggnadFlerbostadshusgyB')).toBe(true);
    expect(isStockholmDxfLayer('GranslinjeFastighetsomradesglB')).toBe(true);
    expect(isStockholmDxfLayer('HojdkurvaPrimarKurvaglhB')).toBe(true);
    expect(isStockholmDxfLayer('VagavgransningKantstenB')).toBe(true);
    expect(isStockholmDxfLayer('TradParkTradS')).toBe(true);

    expect(classifyDxfLayerToGrundkarta('BostadsbyggnadFlerbostadshusgyB')).toBe(
      'gk_befintliga_byggnader',
    );
    expect(classifyDxfLayerToGrundkarta('GranslinjeFastighetsomradesglB')).toBe(
      'gk_fastighetsgranser',
    );
    expect(classifyDxfLayerToGrundkarta('HojdkurvaPrimarKurvaglhB')).toBe('gk_hojdkurvor');
    expect(classifyDxfLayerToGrundkarta('VagavgransningKantstenB')).toBe('gk_vagmittlinjer');
    expect(classifyDxfLayerToGrundkarta('TradParkTradS')).toBe('gk_ovrigt');
  });

  it('exports separate grundkarta.gpkg (isGrundkartaGpkg === true, isPlanGpkg === false) with zero gk_* contamination in plan .gpkg', async () => {
    const dxfBytes = new Uint8Array(fs.readFileSync(FIXTURE_DXF));
    const result = parseDxfToGrundkarta(dxfBytes, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3011',
    });

    const gkDoc = grundkartaImportToGpkgDoc(result);
    expect(isGrundkartaGpkg(gkDoc)).toBe(true);
    expect(isPlanGpkg(gkDoc)).toBe(false);

    const gkBytes = await exportGpkg(gkDoc);
    const reloadedGk = await loadGpkg(gkBytes);
    expect(isGrundkartaGpkg(reloadedGk)).toBe(true);
    expect(isPlanGpkg(reloadedGk)).toBe(false);
    expect(reloadedGk.layerOrder).toEqual([...GRUNDKARTA_GROUP_TABLES]);

    const totalReloaded = reloadedGk.layerOrder.reduce(
      (sum, name) => sum + reloadedGk.layers[name].features.length,
      0,
    );
    expect(totalReloaded).toBe(13);

    // Ensure plan .gpkg never contains gk_* tables
    const planDoc = await loadGpkg(new Uint8Array(fs.readFileSync(DEMO_PLAN_GPKG)));
    expect(isPlanGpkg(planDoc)).toBe(true);
    expect(isGrundkartaGpkg(planDoc)).toBe(false);
    expect(planDoc.layerOrder.some((name) => name.startsWith('gk_'))).toBe(false);
  });

  it('parses a synthetic 20 MB DXF buffer with monotonic progress callbacks', () => {
    const targetBytes = 20 * 1024 * 1024;
    const dxfText = buildSyntheticDxf(targetBytes);
    expect(dxfText.length).toBeGreaterThanOrEqual(targetBytes);

    const progressHistory: number[] = [];
    const bytes = new TextEncoder().encode(dxfText);
    const result = parseDxfToGrundkarta(bytes, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3011',
      onProgress: (_phase, pct) => {
        progressHistory.push(pct);
      },
    });

    expect(result.skipped).toBe(0);
    expect(result.totalFeatures).toBeGreaterThan(50000);
    expect(result.layers.gk_befintliga_byggnader.length).toBeGreaterThan(25000);
    expect(result.layers.gk_fastighetsgranser.length).toBeGreaterThan(25000);
    expect(progressHistory.length).toBeGreaterThanOrEqual(5);
    expect(progressHistory[progressHistory.length - 1]).toBe(100);
    for (let i = 1; i < progressHistory.length; i++) {
      expect(progressHistory[i]).toBeGreaterThanOrEqual(progressHistory[i - 1]);
    }
  });

  it('unpacks embedded gzipped inline Blob Web Worker bundle cleanly', () => {
    const workerBytes = getUnpackedWorkerBytes();
    expect(workerBytes.byteLength).toBeGreaterThan(10000);
    const workerText = new TextDecoder('utf-8').decode(workerBytes);
    expect(workerText).toContain('parse-dxf');
  });
});
