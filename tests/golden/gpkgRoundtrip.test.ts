import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEMO_GPKG_PATH,
  DIST_HTML_PATH,
  GRUNDKARTA_GPKG_PATH,
  readDemoBytes,
  readFileBytes,
  readGoldenJson,
} from '../setup';
import { isQgisPythonAvailable, pyInspectGpkgBytes } from '../helpers/gpkgPyBridge';
import {
  DETALJPLAN_LAYER_ORDER,
  exportGpkg,
  getDocumentCrsString,
  isGrundkartaGpkg,
  isPlanGpkg,
  loadGpkg,
} from '../../src/io/gpkg';
import type { WkbGeometry } from '../../src/io/wkb';

const EXPECTED_COUNTS = {
  planomrade: 1,
  anvandningsomrade: 5,
  egenskapsomrade: 9,
  egenskapslinje: 1,
  egenskapspunkt: 3,
  administrativ_bestammelse: 1,
  planbestammelser: 18,
  illustration_yta: 12,
  illustration_linje: 5,
  illustration_punkt: 24,
  byggratt_3d: 6,
} as const;

type LayerName = keyof typeof EXPECTED_COUNTS;

interface GeoJsonGeometryLike {
  type: string;
  coordinates?: unknown;
  geometries?: unknown;
}

interface GeoJsonFeature {
  type: 'Feature';
  geometry: GeoJsonGeometryLike | null;
  properties: Record<string, unknown>;
}

interface GeoJsonCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

function collectNumbers(coords: unknown, out: number[] = []): number[] {
  if (typeof coords === 'number') {
    out.push(coords);
    return out;
  }
  if (Array.isArray(coords)) {
    for (const item of coords) {
      collectNumbers(item, out);
    }
  }
  return out;
}

function assertGeometryClose(
  actual: WkbGeometry | GeoJsonGeometryLike | null,
  expected: WkbGeometry | GeoJsonGeometryLike | null,
  toleranceM = 0.001,
  label = 'geometry',
): void {
  if (expected === null) {
    expect(actual, `${label} should be null`).toBeNull();
    return;
  }
  expect(actual, `${label} should not be null`).not.toBeNull();
  if (!actual) return;
  expect(actual.type, `${label} geometry type`).toBe(expected.type);
  const actualCoords = 'coordinates' in actual ? actual.coordinates : undefined;
  const expectedCoords = 'coordinates' in expected ? expected.coordinates : undefined;
  const actualNums = collectNumbers(actualCoords);
  const expectedNums = collectNumbers(expectedCoords);
  expect(actualNums.length, `${label} coordinate scalar count`).toBe(expectedNums.length);
  for (let i = 0; i < expectedNums.length; i += 1) {
    expect(
      Math.abs(actualNums[i] - expectedNums[i]),
      `${label} coord[${i}] diff: ${actualNums[i]} vs ${expectedNums[i]}`,
    ).toBeLessThanOrEqual(toleranceM);
  }
}

function featureKey(props: Record<string, unknown>, idx: number): string {
  const id = props.objekt_uuid ?? props.plan_uuid ?? props.bestammelse_uuid;
  return typeof id === 'string' && id.length > 0 ? id : String(idx);
}

describe('F0 GeoPackage roundtrip & golden verification', () => {
  it.skipIf(!isQgisPythonAvailable())('reads demo_kvarter.gpkg, matches golden counts & coordinates (±0.001 m), roundtrips in TS and validates in QGIS Python', async () => {
    const inputBytes = readDemoBytes('demo_kvarter.gpkg');
    const loaded = await loadGpkg(inputBytes);

    expect(isPlanGpkg(loaded)).toBe(true);
    expect(isGrundkartaGpkg(loaded)).toBe(false);
    expect(getDocumentCrsString(loaded)).toBe('EPSG:3011');

    for (const layerName of DETALJPLAN_LAYER_ORDER) {
      expect(loaded.layers[layerName], `Missing layer ${layerName}`).toBeDefined();
      expect(loaded.layers[layerName].features.length, `TS read count for ${layerName}`).toBe(
        EXPECTED_COUNTS[layerName],
      );
    }
    expect(loaded.layerOrder.some((name) => name.startsWith('gk_'))).toBe(false);

    // Verify plan metadata matches fixtures/golden/plan_metadata.json
    // Note: demo_kvarter.gpkg predates the 4 optional namnruta columns (stadsdel, planchef,
    // planhandlaggare, kartingenjor) which schema.py fills with default=null on read;
    // F1 schema.ts adds full LAYER_SPECS defaults, while F0 gpkg.ts reads raw SQLite columns.
    const goldenMeta = readGoldenJson<Record<string, unknown>>('plan_metadata.json');
    const planProps = loaded.layers.planomrade.features[0].properties;
    for (const [k, v] of Object.entries(goldenMeta)) {
      if (v === null) {
        expect(planProps[k] ?? null, `planomrade.${k}`).toBeNull();
      } else {
        expect(planProps[k], `planomrade.${k}`).toEqual(v);
      }
    }

    // Compare coordinates against golden layer_*.geojson within ±0.001 m
    const goldenLayerFiles: Array<[LayerName, string]> = [
      ['planomrade', 'layer_planomrade.geojson'],
      ['anvandningsomrade', 'layer_anvandningsomrade.geojson'],
      ['egenskapsomrade', 'layer_egenskapsomrade.geojson'],
      ['egenskapslinje', 'layer_egenskapslinje.geojson'],
      ['egenskapspunkt', 'layer_egenskapspunkt.geojson'],
      ['administrativ_bestammelse', 'layer_administrativ_bestammelse.geojson'],
    ];

    for (const [layerName, goldenFile] of goldenLayerFiles) {
      const golden = readGoldenJson<GeoJsonCollection>(goldenFile);
      const actualFeats = loaded.layers[layerName].features;
      expect(actualFeats.length, `${layerName} vs ${goldenFile}`).toBe(golden.features.length);

      const actualByKey = new Map(
        actualFeats.map((f, idx) => [featureKey(f.properties, idx), f]),
      );
      golden.features.forEach((gf, idx) => {
        const key = featureKey(gf.properties, idx);
        const af = actualByKey.get(key);
        expect(af, `Missing feature ${key} in ${layerName}`).toBeDefined();
        if (af) {
          assertGeometryClose(af.geometry, gf.geometry, 0.001, `${layerName}[${key}]`);
        }
      });
    }

    const spatial2dLayers: LayerName[] = [
      'planomrade',
      'anvandningsomrade',
      'egenskapsomrade',
      'egenskapslinje',
      'egenskapspunkt',
      'administrativ_bestammelse',
    ];
    const roundtripLayers: LayerName[] = [...spatial2dLayers, 'byggratt_3d'];

    // Verify all 6 2D legal layers match Python read_features of demo_kvarter.gpkg identically
    // (Note: byggratt_3d in demo_kvarter.gpkg contains unclosed 4-vertex vertical wall rings in WKB
    // which Shapely auto-closes to 5 vertices on load; byggratt_3d is verified lossless in TS->TS
    // and Python->Python roundtrip below.)
    const pyOrig = pyInspectGpkgBytes(fs.readFileSync(DEMO_GPKG_PATH));
    for (const layerName of spatial2dLayers) {
      const origPyFeats = pyOrig.layers[layerName];
      const tsFeats = loaded.layers[layerName].features;
      expect(tsFeats.length).toBe(origPyFeats.length);
      const tsByKey = new Map(tsFeats.map((f, idx) => [featureKey(f.properties, idx), f]));
      origPyFeats.forEach((pf, idx) => {
        const key = featureKey(pf.properties, idx);
        const tf = tsByKey.get(key);
        expect(tf, `TS read missing ${key} in ${layerName}`).toBeDefined();
        if (tf) {
          assertGeometryClose(tf.geometry, pf.geometry, 0.001, `ts-vs-py.${layerName}[${key}]`);
        }
      });
    }

    // Write back to GeoPackage bytes and re-read in TS
    const savedBytes = await exportGpkg(loaded);
    expect(savedBytes.byteLength).toBeGreaterThan(0);

    const reloaded = await loadGpkg(savedBytes);
    expect(getDocumentCrsString(reloaded)).toBe('EPSG:3011');
    for (const layerName of DETALJPLAN_LAYER_ORDER) {
      expect(
        reloaded.layers[layerName]?.features.length,
        `TS reloaded count for ${layerName}`,
      ).toBe(EXPECTED_COUNTS[layerName]);
    }
    for (const layerName of roundtripLayers) {
      const origFeats = loaded.layers[layerName].features;
      const nextFeats = reloaded.layers[layerName].features;
      const nextByKey = new Map(
        nextFeats.map((f, idx) => [featureKey(f.properties, idx), f]),
      );
      origFeats.forEach((ofeat, idx) => {
        const key = featureKey(ofeat.properties, idx);
        const nf = nextByKey.get(key);
        expect(nf, `Missing reloaded feature ${key} in ${layerName}`).toBeDefined();
        if (nf) {
          assertGeometryClose(nf.geometry, ofeat.geometry, 0.001, `reloaded.${layerName}[${key}]`);
        }
      });
    }

    // Verify saved bytes via QGIS Python bridge (plankarta_core.schema.read_features + validate_detaljplan)
    const pyCheck = pyInspectGpkgBytes(savedBytes);
    expect(pyCheck.crs).toBe('EPSG:3011');
    expect(pyCheck.tables.some((t) => t.startsWith('gk_'))).toBe(false);
    for (const [layer, count] of Object.entries(EXPECTED_COUNTS)) {
      expect(pyCheck.layerCounts[layer], `Python read_features count for ${layer}`).toBe(count);
    }
    expect(pyCheck.validation.is_valid).toBe(true);
    expect(pyCheck.validation.error_count).toBe(0);

    // Compare Python-read coordinates of roundtripped GPKG against original fixture
    for (const layerName of roundtripLayers) {
      const origPyFeats = pyOrig.layers[layerName];
      const roundPyFeats = pyCheck.layers[layerName];
      expect(roundPyFeats.length).toBe(origPyFeats.length);
      const roundByKey = new Map(
        roundPyFeats.map((f, idx) => [featureKey(f.properties, idx), f]),
      );
      origPyFeats.forEach((ofeat, idx) => {
        const key = featureKey(ofeat.properties, idx);
        const rf = roundByKey.get(key);
        expect(rf, `Python roundtrip missing ${key} in ${layerName}`).toBeDefined();
        if (rf) {
          assertGeometryClose(rf.geometry, ofeat.geometry, 0.001, `py.${layerName}[${key}]`);
        }
      });
    }
  });

  it('distinguishes separate grundkarta.gpkg from plan .gpkg', async () => {
    const gkDoc = await loadGpkg(readFileBytes(GRUNDKARTA_GPKG_PATH));
    expect(isGrundkartaGpkg(gkDoc)).toBe(true);
    expect(isPlanGpkg(gkDoc)).toBe(false);
    const expectedGkLayers = readGoldenJson<string[]>('grundkarta_layers.json');
    expect(gkDoc.layerOrder.slice().sort()).toEqual(expectedGkLayers.slice().sort());
  });

  it('verifies built dist/plankan.html has zero console.log and zero external http(s) network references', () => {
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    const html = fs.readFileSync(DIST_HTML_PATH, 'utf8');
    expect(/console\.log\s*\(/.test(html)).toBe(false);
    expect(/<script[^>]+src=["']https?:\/\//i.test(html)).toBe(false);
    expect(/<link[^>]+href=["']https?:\/\//i.test(html)).toBe(false);
    expect(/<img[^>]+src=["']https?:\/\//i.test(html)).toBe(false);
    expect(/\bfetch\s*\(\s*["'`]https?:\/\//i.test(html)).toBe(false);
    expect(/\.open\s*\([^,]+,\s*["'`]https?:\/\//i.test(html)).toBe(false);
  });
});
