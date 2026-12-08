import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { transformCoord } from '../../src/engine/sweref';
import type { EngineFeature, EngineGeometry } from '../../src/engine/types';
import {
  DEFAULT_ARC_MAX_SAGITTA_M,
  GRUNDKARTA_GROUP_TABLES,
  parseDxfToGrundkarta,
  type GrundkartaGroupTable,
} from '../../src/io/dxf';
import type { DwgDatabase } from '@mlightcad/libredwg-web';
import {
  convertDwgDatabaseToGrundkarta,
  DwgParseError,
  isDwgBytes,
  parseDwgToGrundkarta,
} from '../../src/io/dwg';
import {
  exportGpkg,
  grundkartaImportToGpkgDoc,
  isGrundkartaGpkg,
  isPlanGpkg,
  loadGpkg,
} from '../../src/io/gpkg';
import {
  getUnpackedLibreDwgWasm,
  getUnpackedWorkerBytes,
  isDwgBytesHeader,
  parseDwgInWorker,
  parseDwgToGpkgInWorker,
  parseDxfInWorker,
  parseDxfToGpkgInWorker,
} from '../../src/io/workerRunner';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const FIXTURE_DWG = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_grundkarta.dwg');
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

describe('F8 Offline Binary DWG Import (GNU LibreDWG WASM)', () => {
  it('detects binary DWG AC10xx headers accurately and rejects DXF/non-DWG bytes', () => {
    const dwgBytes = new Uint8Array(fs.readFileSync(FIXTURE_DWG));
    const dxfBytes = new Uint8Array(fs.readFileSync(FIXTURE_DXF));

    expect(isDwgBytes(dwgBytes)).toBe(true);
    expect(isDwgBytesHeader(dwgBytes)).toBe(true);
    expect(isDwgBytes(dxfBytes)).toBe(false);
    expect(isDwgBytesHeader(dxfBytes)).toBe(false);
    expect(isDwgBytes(new Uint8Array([0x41, 0x43, 0x31, 0x30]))).toBe(false);
    expect(isDwgBytes(new TextEncoder().encode('AC1032'))).toBe(true);
    expect(isDwgBytes(new TextEncoder().encode('AC10XX'))).toBe(false);
  });

  it('imports fixtures/demo/test_grundkarta.dwg and matches every vertex in test_stockholm_expected.geojson within <= 0.001 m', async () => {
    const dwgBytes = new Uint8Array(fs.readFileSync(FIXTURE_DWG));
    const wasmBytes = getUnpackedLibreDwgWasm();
    const expected = JSON.parse(fs.readFileSync(FIXTURE_EXPECTED, 'utf8')) as ExpectedGeoJson;

    const progressValues: number[] = [];
    const result = await parseDwgToGrundkarta(dwgBytes, wasmBytes, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3011',
      arcMaxSagittaM: DEFAULT_ARC_MAX_SAGITTA_M,
      onProgress: (_phase, pct) => {
        progressValues.push(pct);
      },
    });

    expect(result.skipped).toBe(0);
    expect(result.totalFeatures).toBe(expected.features.length);
    expect(result.layerSummary).toEqual(expected.summary);
    expect(progressValues.length).toBeGreaterThanOrEqual(4);
    expect(progressValues[progressValues.length - 1]).toBe(100);
    for (let i = 1; i < progressValues.length; i++) {
      expect(progressValues[i]).toBeGreaterThanOrEqual(progressValues[i - 1]);
    }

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

    // Verify preserved ARC metadata, Swedish MTEXT/TEXT, elevation & INSERT block expansion
    const arcFeat = result.layers.gk_vagmittlinjer.find((f) => f.properties.entity_type === 'ARC');
    expect(arcFeat?.properties.arc_center_x).toBe(142440);
    expect(arcFeat?.properties.arc_center_y).toBe(6582392);
    expect(arcFeat?.properties.arc_radius_m).toBe(8);
    expect(arcFeat?.properties.arc_start_deg).toBe(0);
    expect(arcFeat?.properties.arc_end_deg).toBe(90);
    expect(Number(arcFeat?.properties.arc_sagitta_m)).toBeLessThanOrEqual(0.005);
    expect(typeof arcFeat?.properties.arc_json).toBe('string');

    const mtextFeat = result.layers.gk_vagmittlinjer.find(
      (f) => f.properties.entity_type === 'MTEXT',
    );
    expect(mtextFeat?.properties.text).toBe('LINDVÄGEN');

    const textFeat = result.layers.gk_ovrigt.find((f) => f.properties.entity_type === 'TEXT');
    expect(textFeat?.properties.text).toBe('Kvarteret Gläntan 1:4');

    const hojdFeat = result.layers.gk_hojdkurvor.find(
      (f) => f.properties.dxf_layer === 'HOJDKURVA',
    );
    expect(hojdFeat?.properties.elevation).toBe(22.5);
    expect(hojdFeat?.properties.hojd).toBe('22.5');

    const blockFeats = result.layers.gk_ovrigt.filter(
      (f) => f.properties.block_name === 'TRAD_SYMBOL',
    );
    expect(blockFeats.length).toBe(3);
    expect(blockFeats.map((f) => f.properties.entity_type)).toEqual(['CIRCLE', 'LINE', 'LINE']);
  });

  it('reprojects DWG coordinates cleanly between SWEREF 99 zones (EPSG:3011 -> EPSG:3006)', async () => {
    const dwgBytes = new Uint8Array(fs.readFileSync(FIXTURE_DWG));
    const wasmBytes = getUnpackedLibreDwgWasm();

    const result = await parseDwgToGrundkarta(dwgBytes, wasmBytes, {
      sourceCrs: 'EPSG:3011',
      targetCrs: 'EPSG:3006',
    });

    expect(result.sourceCrs).toBe('EPSG:3011');
    expect(result.targetCrs).toBe('EPSG:3006');
    expect(result.totalFeatures).toBe(13);

    const lineFeat = result.layers.gk_vagmittlinjer.find(
      (f) => f.properties.dxf_layer === 'VAGMITT',
    );
    expect(lineFeat?.geometry?.type).toBe('MultiLineString');
    const pts = collectAllCoords(lineFeat?.geometry ?? null);
    const [expE0, expN0] = transformCoord(142385.0, 6582385.0, 'EPSG:3011', 'EPSG:3006');
    const [expE1, expN1] = transformCoord(142455.0, 6582385.0, 'EPSG:3011', 'EPSG:3006');
    expect(Math.abs(pts[0][0] - expE0)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(pts[0][1] - expN0)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(pts[1][0] - expE1)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(pts[1][1] - expN1)).toBeLessThanOrEqual(0.001);
  });

  it('handles repeated parseDwgToGrundkarta calls cleanly without WASM memory leaks (dwg_free in finally)', async () => {
    const dwgBytes = new Uint8Array(fs.readFileSync(FIXTURE_DWG));
    const wasmBytes = getUnpackedLibreDwgWasm();

    for (let run = 0; run < 20; run += 1) {
      const res = await parseDwgToGrundkarta(dwgBytes, wasmBytes, {
        sourceCrs: 'EPSG:3011',
        targetCrs: 'EPSG:3011',
      });
      expect(res.totalFeatures).toBe(13);
      expect(res.skipped).toBe(0);
    }
  });

  it('throws DwgParseError for empty, non-DWG, and truncated/corrupt DWG payloads while keeping WASM healthy', async () => {
    const wasmBytes = getUnpackedLibreDwgWasm();

    await expect(parseDwgToGrundkarta(new Uint8Array(0), wasmBytes)).rejects.toThrow(DwgParseError);
    await expect(
      parseDwgToGrundkarta(new TextEncoder().encode('Not a DWG file'), wasmBytes),
    ).rejects.toThrow(DwgParseError);
    await expect(
      parseDwgToGrundkarta(new Uint8Array(fs.readFileSync(FIXTURE_DXF)), wasmBytes),
    ).rejects.toThrow(DwgParseError);

    const corrupt = new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x31, 0x35, 0x00, 0xff, 0xde, 0xad]);
    await expect(parseDwgToGrundkarta(corrupt, wasmBytes)).rejects.toThrow(DwgParseError);

    // Subsequent valid parse must still succeed cleanly
    const valid = await parseDwgToGrundkarta(
      new Uint8Array(fs.readFileSync(FIXTURE_DWG)),
      wasmBytes,
    );
    expect(valid.totalFeatures).toBe(13);
  });

  it('exports separate grundkarta.gpkg from DWG with zero gk_* contamination in plan .gpkg', async () => {
    const dwgBytes = new Uint8Array(fs.readFileSync(FIXTURE_DWG));
    const wasmBytes = getUnpackedLibreDwgWasm();
    const result = await parseDwgToGrundkarta(dwgBytes, wasmBytes, {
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

    const planDoc = await loadGpkg(new Uint8Array(fs.readFileSync(DEMO_PLAN_GPKG)));
    expect(isPlanGpkg(planDoc)).toBe(true);
    expect(isGrundkartaGpkg(planDoc)).toBe(false);
    expect(planDoc.layerOrder.some((name) => name.startsWith('gk_'))).toBe(false);
  });

  it('decodes POLYLINE2D, POLYLINE3D, ELLIPSE, POINT, SOLID (bow-tie), 3DFACE, HATCH with holes, recursive INSERT, and counts proxy/unknown entities in skipped', () => {
    const syntheticDb = {
      tables: {
        BLOCK_RECORD: {
          entries: [
            {
              name: 'SELF_CYCLE',
              basePoint: { x: 0, y: 0, z: 0 },
              entities: [
                {
                  type: 'INSERT',
                  layer: '0',
                  name: 'SELF_CYCLE',
                  insertionPoint: { x: 1, y: 0, z: 0 },
                  xScale: 1,
                  yScale: 1,
                  zScale: 1,
                  rotation: 0,
                  columnCount: 1,
                  rowCount: 1,
                  columnSpacing: 0,
                  rowSpacing: 0,
                },
              ],
            },
          ],
        },
      },
      entities: [
        {
          type: 'POLYLINE2D',
          layer: 'BYGGNAD',
          flag: 1,
          elevation: 0,
          vertices: [
            { x: 0, y: 0, z: 0, bulge: 0 },
            { x: 10, y: 0, z: 0, bulge: 0 },
            { x: 10, y: 5, z: 0, bulge: 0 },
            { x: 0, y: 5, z: 0, bulge: 0 },
          ],
        },
        {
          type: 'POLYLINE3D',
          layer: 'HOJDKURVA',
          flag: 0,
          vertices: [
            { x: 0, y: 0, z: 15.5 },
            { x: 20, y: 5, z: 15.5 },
          ],
        },
        {
          type: 'ELLIPSE',
          layer: 'BYGGNAD',
          center: { x: 50, y: 50, z: 0 },
          majorAxisEndPoint: { x: 6, y: 0, z: 0 },
          axisRatio: 0.5,
          startAngle: 0,
          endAngle: Math.PI * 2,
        },
        {
          type: 'POINT',
          layer: 'TradParkTradS',
          position: { x: 12, y: 34, z: 0 },
          angle: 0,
        },
        {
          type: 'SOLID',
          layer: 'BYGGNAD',
          corner1: { x: 0, y: 0 },
          corner2: { x: 4, y: 0 },
          corner3: { x: 0, y: 3 },
          corner4: { x: 4, y: 3 },
        },
        {
          type: '3DFACE',
          layer: 'BYGGNAD',
          corner1: { x: 10, y: 10, z: 0 },
          corner2: { x: 14, y: 10, z: 0 },
          corner3: { x: 14, y: 14, z: 0 },
          corner4: { x: 10, y: 14, z: 0 },
          flag: 0,
        },
        {
          type: 'HATCH',
          layer: 'BYGGNAD',
          boundaryPaths: [
            {
              boundaryPathTypeFlag: 2,
              hasBulge: false,
              isClosed: true,
              numberOfVertices: 4,
              vertices: [
                { x: 0, y: 0, bulge: 0 },
                { x: 20, y: 0, bulge: 0 },
                { x: 20, y: 20, bulge: 0 },
                { x: 0, y: 20, bulge: 0 },
              ],
            },
            {
              boundaryPathTypeFlag: 2,
              hasBulge: false,
              isClosed: true,
              numberOfVertices: 4,
              vertices: [
                { x: 5, y: 5, bulge: 0 },
                { x: 15, y: 5, bulge: 0 },
                { x: 15, y: 15, bulge: 0 },
                { x: 5, y: 15, bulge: 0 },
              ],
            },
          ],
        },
        {
          type: 'INSERT',
          layer: 'TradParkTradS',
          name: 'SELF_CYCLE',
          insertionPoint: { x: 100, y: 200, z: 0 },
          xScale: 1,
          yScale: 1,
          zScale: 1,
          rotation: 0,
          columnCount: 1,
          rowCount: 1,
          columnSpacing: 0,
          rowSpacing: 0,
        },
        {
          type: 'ACAD_PROXY_ENTITY',
          layer: '0',
        },
        {
          type: '3DSOLID',
          layer: '0',
        },
      ],
    } as unknown as DwgDatabase;

    const result = convertDwgDatabaseToGrundkarta(syntheticDb, {}, 1);
    // 1 unknown from stats + 2 unsupported entities (ACAD_PROXY_ENTITY, 3DSOLID)
    expect(result.skipped).toBe(3);
    expect(result.layers.gk_befintliga_byggnader.map((f) => f.properties.entity_type)).toEqual([
      'POLYLINE2D',
      'ELLIPSE',
      'SOLID',
      '3DFACE',
      'HATCH',
    ]);
    // Verify SOLID bow-tie order produces a non-self-intersecting rectangle [0,0]->[4,0]->[4,3]->[0,3]->[0,0]
    const solid = result.layers.gk_befintliga_byggnader.find(
      (f) => f.properties.entity_type === 'SOLID',
    );
    expect(solid?.geometry).toEqual({
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [0, 0],
            [4, 0],
            [4, 3],
            [0, 3],
            [0, 0],
          ],
        ],
      ],
    });
    // Verify HATCH has outer + hole ring
    const hatch = result.layers.gk_befintliga_byggnader.find(
      (f) => f.properties.entity_type === 'HATCH',
    );
    expect(hatch?.geometry?.type).toBe('MultiPolygon');
    if (hatch?.geometry?.type === 'MultiPolygon') {
      expect(hatch.geometry.coordinates[0].length).toBe(2);
    }
    // Verify POLYLINE3D elevation
    expect(result.layers.gk_hojdkurvor[0]?.properties.elevation).toBe(15.5);
    // Verify POINT + depth-capped recursive INSERT fallback
    expect(result.layers.gk_ovrigt.map((f) => f.properties.entity_type)).toEqual([
      'POINT',
      'INSERT',
    ]);
  });

  it('embeds browser-safe worker IIFE with parse-dwg handlers and valid gzipped LibreDWG WASM', () => {
    const wasmBytes = getUnpackedLibreDwgWasm();
    expect(wasmBytes.byteLength).toBeGreaterThan(1_000_000);
    // WebAssembly magic bytes: \0asm
    expect([wasmBytes[0], wasmBytes[1], wasmBytes[2], wasmBytes[3]]).toEqual([
      0x00, 0x61, 0x73, 0x6d,
    ]);

    const workerBytes = getUnpackedWorkerBytes();
    const workerText = new TextDecoder('utf-8').decode(workerBytes);
    expect(workerText).toContain('parse-dwg');
    expect(workerText).toContain('parse-dwg-gpkg');
    expect(workerText).not.toMatch(/import\.meta/);
    expect(workerText).not.toMatch(/node:fs|node:module/);
    expect(/console\.log\s*\(/.test(workerText)).toBe(false);
  });

  it('falls back gracefully to main-thread async parsing when new Worker(blobUrl) throws SecurityError', async () => {
    const dwgBytes = new Uint8Array(fs.readFileSync(FIXTURE_DWG));
    const dxfBytes = new Uint8Array(fs.readFileSync(FIXTURE_DXF));

    const prevWorker = globalThis.Worker;
    const prevCreateObjectURL = globalThis.URL.createObjectURL;
    const prevRevokeObjectURL = globalThis.URL.revokeObjectURL;
    let revokedCount = 0;

    globalThis.URL.createObjectURL = (() => 'blob:mock-worker') as typeof URL.createObjectURL;
    globalThis.URL.revokeObjectURL = (() => {
      revokedCount += 1;
    }) as typeof URL.revokeObjectURL;
    globalThis.Worker = class ThrowingWorker {
      constructor() {
        throw new Error('SecurityError: Blocked blob worker in file:// mode');
      }
    } as unknown as typeof Worker;

    try {
      const dxfParsed = await parseDxfInWorker(dxfBytes, { sourceCrs: 'EPSG:3011' });
      expect(dxfParsed.totalFeatures).toBe(13);

      const dxfGpkg = await parseDxfToGpkgInWorker(dxfBytes, { sourceCrs: 'EPSG:3011' });
      expect(dxfGpkg.stats.totalFeatures).toBe(13);
      expect(isGrundkartaGpkg(dxfGpkg.doc)).toBe(true);
      expect(dxfGpkg.gpkgBytes.byteLength).toBeGreaterThan(1000);

      const dwgParsed = await parseDwgInWorker(dwgBytes, { sourceCrs: 'EPSG:3011' });
      expect(dwgParsed.totalFeatures).toBe(13);

      const dwgGpkg = await parseDwgToGpkgInWorker(dwgBytes, { sourceCrs: 'EPSG:3011' });
      expect(dwgGpkg.stats.totalFeatures).toBe(13);
      expect(isGrundkartaGpkg(dwgGpkg.doc)).toBe(true);
      expect(dwgGpkg.gpkgBytes.byteLength).toBeGreaterThan(1000);

      expect(revokedCount).toBe(4);
    } finally {
      globalThis.Worker = prevWorker;
      globalThis.URL.createObjectURL = prevCreateObjectURL;
      globalThis.URL.revokeObjectURL = prevRevokeObjectURL;
    }
  });

  it('rounds elevation & hojd to 0.001 m without float noise and stores gk_hojdkurvor.hojd as REAL with legacy TEXT read compatibility', async () => {
    const dxf = [
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LWPOLYLINE', '8', 'Hojdkurva', '38', '10.999999999999998', '70', '0',
      '10', '100', '20', '200', '10', '120', '20', '200',
      '0', 'LWPOLYLINE', '8', 'Hojdkurva', '38', '12.3456', '70', '0',
      '10', '100', '20', '210', '10', '120', '20', '210',
      '0', 'LWPOLYLINE', '8', 'Hojdkurva', '70', '0',
      '10', '100', '20', '220', '10', '120', '20', '220',
      '0', 'ENDSEC', '0', 'EOF', '',
    ].join('\n');

    const dxfRes = parseDxfToGrundkarta(dxf, {});
    expect(dxfRes.layers.gk_hojdkurvor[0]?.properties.elevation).toBe(11);
    expect(dxfRes.layers.gk_hojdkurvor[0]?.properties.hojd).toBe('11');
    expect(dxfRes.layers.gk_hojdkurvor[1]?.properties.elevation).toBe(12.346);
    expect(dxfRes.layers.gk_hojdkurvor[1]?.properties.hojd).toBe('12.346');
    expect(dxfRes.layers.gk_hojdkurvor[2]?.properties.elevation).toBeNull();
    expect(dxfRes.layers.gk_hojdkurvor[2]?.properties.hojd).toBeNull();

    const dwgDb = {
      tables: { BLOCK_RECORD: { entries: [] } },
      entities: [
        {
          type: 'LWPOLYLINE',
          layer: 'Hojdkurva',
          flag: 0x008,
          elevation: 10.999999999999998,
          vertices: [
            { x: 100, y: 200, bulge: 0 },
            { x: 120, y: 200, bulge: 0 },
          ],
        },
        {
          type: 'POLYLINE3D',
          layer: 'Hojdkurva',
          flag: 0,
          vertices: [
            { x: 100, y: 210, z: 22.5004 },
            { x: 120, y: 210, z: 22.5004 },
          ],
        },
      ],
    } as unknown as DwgDatabase;

    const dwgRes = convertDwgDatabaseToGrundkarta(dwgDb, {});
    expect(dwgRes.layers.gk_hojdkurvor[0]?.properties.elevation).toBe(11);
    expect(dwgRes.layers.gk_hojdkurvor[0]?.properties.hojd).toBe('11');
    expect(dwgRes.layers.gk_hojdkurvor[1]?.properties.elevation).toBe(22.5);
    expect(dwgRes.layers.gk_hojdkurvor[1]?.properties.hojd).toBe('22.5');

    // GPKG stores gk_hojdkurvor.hojd as REAL rounded to 0.001 m (and null when blank)
    const gkDoc = grundkartaImportToGpkgDoc(dxfRes);
    const hojdCol = gkDoc.layers.gk_hojdkurvor.columns.find((c) => c.name === 'hojd');
    expect(hojdCol?.sqlType).toBe('REAL');
    expect(gkDoc.layers.gk_hojdkurvor.features[0]?.properties.hojd).toBe(11);
    expect(gkDoc.layers.gk_hojdkurvor.features[1]?.properties.hojd).toBe(12.346);
    expect(gkDoc.layers.gk_hojdkurvor.features[2]?.properties.hojd).toBeNull();

    const gpkgBytes = await exportGpkg(gkDoc);
    const reloaded = await loadGpkg(gpkgBytes);
    const reloadedCol = reloaded.layers.gk_hojdkurvor.columns.find((c) => c.name === 'hojd');
    expect(reloadedCol?.sqlType).toBe('REAL');
    expect(reloaded.layers.gk_hojdkurvor.features[0]?.properties.hojd).toBe(11);
    expect(reloaded.layers.gk_hojdkurvor.features[1]?.properties.hojd).toBe(12.346);
    expect(reloaded.layers.gk_hojdkurvor.features[2]?.properties.hojd).toBeNull();

    // Legacy GPKG with TEXT hojd column must still load gracefully
    const legacyDoc = structuredClone(gkDoc);
    const legacyCol = legacyDoc.layers.gk_hojdkurvor.columns.find((c) => c.name === 'hojd')!;
    legacyCol.sqlType = 'TEXT';
    legacyDoc.layers.gk_hojdkurvor.features[0].properties.hojd = '14.5';
    legacyDoc.layers.gk_hojdkurvor.features[1].properties.hojd = '10.0';
    const legacyBytes = await exportGpkg(legacyDoc);
    const reloadedLegacy = await loadGpkg(legacyBytes);
    expect(reloadedLegacy.layers.gk_hojdkurvor.columns.find((c) => c.name === 'hojd')?.sqlType).toBe(
      'TEXT',
    );
    expect(reloadedLegacy.layers.gk_hojdkurvor.features[0]?.properties.hojd).toBe('14.5');
    expect(reloadedLegacy.layers.gk_hojdkurvor.features[1]?.properties.hojd).toBe('10.0');
  });
});
