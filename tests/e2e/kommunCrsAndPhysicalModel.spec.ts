import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Download, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import initSqlJs from 'sql.js';
import { encodeGpkgGeom, type WkbMultiLineString, type WkbMultiPolygon } from '../../src/io/wkb';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const CATALOG_GZ_PATH = path.join(ROOT_DIR, 'src', 'assets', 'catalog.slim.json.gz');
const SQL_WASM_PATH = path.join(ROOT_DIR, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'test-results', 'kommun_crs_physical_model');

const BASE_E = 150433;
const BASE_N = 6574053;

const SWEREF99_TM_WKT =
  'PROJCS["SWEREF99 TM",GEOGCS["SWEREF99",DATUM["SWEREF99",' +
  'SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],' +
  'AUTHORITY["EPSG","6619"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],' +
  'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],' +
  'AUTHORITY["EPSG","4619"]],PROJECTION["Transverse_Mercator"],' +
  'PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",15],' +
  'PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],' +
  'PARAMETER["false_northing",0],UNIT["metre",1,AUTHORITY["EPSG","9001"]],' +
  'AUTHORITY["EPSG","3006"]]';

interface WindowHooks extends Window {
  __planverktygetExportNgpV4?: () => string;
}

type Ring2D = Array<[number, number]>;

function rectRing(x0: number, y0: number, x1: number, y1: number, ccw = true): Ring2D {
  const pts: Ring2D = [
    [BASE_E + x0, BASE_N + y0],
    [BASE_E + x1, BASE_N + y0],
    [BASE_E + x1, BASE_N + y1],
    [BASE_E + x0, BASE_N + y1],
    [BASE_E + x0, BASE_N + y0],
  ];
  return ccw ? pts : pts.slice().reverse();
}

function rectMultiPolygon(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  holes: ReadonlyArray<readonly [number, number, number, number]> = [],
): WkbMultiPolygon {
  const outer = rectRing(x0, y0, x1, y1, true);
  const holeRings = holes.map(([hx0, hy0, hx1, hy1]) => rectRing(hx0, hy0, hx1, hy1, false));
  return {
    type: 'MultiPolygon',
    coordinates: [[outer, ...holeRings]],
  };
}

interface CatalogEntrySlim {
  id: string;
  bestammelsekod: string;
  beteckning: string;
  bestammelseformulering: string;
  anvandningsform: string;
  bestammelsetyp: string;
  kategori: string;
  farg?: string;
}

function loadCatalogMap(): Map<string, CatalogEntrySlim> {
  const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(CATALOG_GZ_PATH)).toString('utf8'));
  const list: CatalogEntrySlim[] = Array.isArray(raw)
    ? raw
    : (raw.entries ?? raw.bestammelser ?? Object.values(raw).flat());
  const byCode = new Map<string, CatalogEntrySlim>();
  for (const e of list) {
    if (e && typeof e.bestammelsekod === 'string') {
      byCode.set(e.bestammelsekod, e);
    }
  }
  return byCode;
}

async function buildPhysicalModelGpkgFixtures(
  planOutPath: string,
  gkOutPath: string,
): Promise<void> {
  const wasmBinary = fs.readFileSync(SQL_WASM_PATH);
  const SQL = await initSqlJs({ wasmBinary: new Uint8Array(wasmBinary).buffer });
  const catalogByCode = loadCatalogMap();

  const entryB = catalogByCode.get('DP_KM_B2')!;
  const entryGata = catalogByCode.get('DP_AP_Gata')!;
  const entryPrick = catalogByCode.get(
    'DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
  )!;
  const entryNock = catalogByCode.get('DP_KM_Eg_Hojd_HogstaHojd_Nockhojd')!;

  expect(entryB).toBeDefined();
  expect(entryGata).toBeDefined();
  expect(entryPrick).toBeDefined();
  expect(entryNock).toBeDefined();

  // 1. Plan GPKG (60 x 94 m planomrade: [0..60, -14..80] in EPSG:3006)
  const planDb = new SQL.Database(fs.readFileSync(DEMO_PLAN_GPKG));
  try {
    planDb.run(
      `INSERT OR REPLACE INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition, description)
       VALUES (?, 3006, 'EPSG', 3006, ?, 'SWEREF99 TM')`,
      ['SWEREF99 TM', SWEREF99_TM_WKT],
    );
    planDb.run(`UPDATE gpkg_contents SET srs_id = 3006 WHERE srs_id = 3011`);
    planDb.run(`UPDATE gpkg_geometry_columns SET srs_id = 3006 WHERE srs_id = 3011`);
    planDb.run(
      `UPDATE gpkg_contents SET min_x = ?, min_y = ?, max_x = ?, max_y = ? WHERE data_type = 'features'`,
      [BASE_E, BASE_N - 14, BASE_E + 60, BASE_N + 80],
    );

    for (const tbl of [
      'planomrade',
      'anvandningsomrade',
      'egenskapsomrade',
      'egenskapslinje',
      'egenskapspunkt',
      'administrativ_bestammelse',
      'planbestammelser',
      'illustration_yta',
      'illustration_linje',
      'illustration_punkt',
      'byggratt_3d',
    ]) {
      planDb.run(`DELETE FROM "${tbl}"`);
    }

    planDb.run(
      `INSERT INTO planomrade (
        fid, geom, plan_uuid, kommunkod, kommunnamn, plannamn, diarienummer, aktbeteckning,
        lagrum, status, skede, datum_paborjad, datum_beslut, datum_laga_kraft,
        genomforandetid_ar, huvudmannaskap, crs_plan, crs_hojd, grundkarta_datum, upprattad_av, katalog_release
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        encodeGpkgGeom(rectMultiPolygon(0, -14, 60, 80), 3006),
        '22222222-3333-4444-8555-666666666666',
        '0180',
        'Stockholm',
        'Kvarteret Modellhöjden',
        'Dnr 2026-101',
        'Akt 0180-2026-101',
        'PBL (2010:900)',
        'Påbörjad',
        'Samråd',
        '2026-01-15',
        null,
        null,
        10,
        'Kommunalt',
        'EPSG:3006',
        'RH 2000',
        '2026-01-10',
        'Testkontor',
        '7 (20251201)',
      ],
    );

    planDb.run(
      `INSERT INTO anvandningsomrade (
        fid, geom, objekt_uuid, anvandningsform, primar_beteckning, kombinerad_beteckning,
        katalog_uuid, bestammelsekod, formulering, farg_namn,
        sekundar_anvandning, sekundar_katalog_uuid, vertikal_avgransning_min, vertikal_avgransning_max
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        encodeGpkgGeom(rectMultiPolygon(0, -14, 60, 0), 3006),
        'aaaaaaaa-2222-4111-8111-000000000001',
        entryGata.anvandningsform,
        entryGata.beteckning,
        entryGata.beteckning,
        entryGata.id,
        entryGata.bestammelsekod,
        entryGata.bestammelseformulering,
        entryGata.farg ?? 'Ljusgrå',
        null,
        null,
        null,
        null,
      ],
    );

    planDb.run(
      `INSERT INTO anvandningsomrade (
        fid, geom, objekt_uuid, anvandningsform, primar_beteckning, kombinerad_beteckning,
        katalog_uuid, bestammelsekod, formulering, farg_namn,
        sekundar_anvandning, sekundar_katalog_uuid, vertikal_avgransning_min, vertikal_avgransning_max
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        2,
        encodeGpkgGeom(rectMultiPolygon(0, 0, 60, 80), 3006),
        'aaaaaaaa-2222-4111-8111-000000000002',
        entryB.anvandningsform,
        entryB.beteckning,
        entryB.beteckning,
        entryB.id,
        entryB.bestammelsekod,
        entryB.bestammelseformulering,
        entryB.farg ?? 'Gul',
        null,
        null,
        null,
        null,
      ],
    );

    planDb.run(
      `INSERT INTO egenskapsomrade (
        fid, geom, objekt_uuid, anvandningsform, kategori, beteckning,
        katalog_uuid, bestammelsekod, formulering, symbol_typ, sekundar_grans, parameter_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        encodeGpkgGeom(rectMultiPolygon(15, 15, 45, 65), 3006),
        'bbbbbbbb-2222-4111-8111-000000000001',
        entryPrick.anvandningsform,
        entryPrick.kategori,
        entryPrick.beteckning,
        entryPrick.id,
        entryPrick.bestammelsekod,
        entryPrick.bestammelseformulering,
        'prickmark',
        0,
        null,
      ],
    );

    planDb.run(
      `INSERT INTO egenskapsomrade (
        fid, geom, objekt_uuid, anvandningsform, kategori, beteckning,
        katalog_uuid, bestammelsekod, formulering, symbol_typ, sekundar_grans, parameter_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        2,
        encodeGpkgGeom(rectMultiPolygon(0, 0, 60, 80, [[15, 15, 45, 65]]), 3006),
        'bbbbbbbb-2222-4111-8111-000000000002',
        entryNock.anvandningsform,
        entryNock.kategori,
        'h₁',
        entryNock.id,
        entryNock.bestammelsekod,
        'Högsta nockhöjd är 15 meter.',
        'text',
        0,
        JSON.stringify({ höjd: 15 }),
      ],
    );

    const pbRows: Array<[number, string, CatalogEntrySlim, string, string, number, number]> = [
      [1, 'cccccccc-2222-4111-8111-000000000001', entryGata, 'GATA', 'Gata', 2, 1],
      [2, 'cccccccc-2222-4111-8111-000000000002', entryB, 'B', 'Bostäder', 3, 2],
      [3, 'cccccccc-2222-4111-8111-000000000003', entryPrick, '', 'Marken får inte förses med byggnad.', 4, 3],
      [4, 'cccccccc-2222-4111-8111-000000000004', entryNock, 'h₁', 'Högsta nockhöjd är 15 meter.', 4, 4],
    ];
    for (const [fid, buuid, entry, bet, form, bfs, sort] of pbRows) {
      planDb.run(
        `INSERT INTO planbestammelser (
          fid, bestammelse_uuid, katalog_uuid, bestammelsekod, beteckning, formulering,
          anvandningsform, bestammelsetyp, bfs_sektion, kategori, sorteringsordning, kalla_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          fid,
          buuid,
          entry.id,
          entry.bestammelsekod,
          bet,
          form,
          entry.anvandningsform,
          entry.bestammelsetyp,
          bfs,
          entry.kategori,
          sort,
          'Källa: Boverket, Planbestämmelsekatalogen',
        ],
      );
    }

    fs.writeFileSync(planOutPath, planDb.export());
  } finally {
    planDb.close();
  }

  // 2. Grundkarta GPKG with sloping 1m contours, surrounding buildings, road/curb/detail CAD layers
  const gkDb = new SQL.Database();
  try {
    gkDb.run(`PRAGMA application_id = 1196444487;`);
    gkDb.run(`PRAGMA user_version = 10300;`);
    gkDb.run(`
      CREATE TABLE gpkg_spatial_ref_sys (
        srs_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL PRIMARY KEY,
        organization TEXT NOT NULL,
        organization_coordsys_id INTEGER NOT NULL,
        definition TEXT NOT NULL,
        description TEXT
      );
      INSERT INTO gpkg_spatial_ref_sys VALUES
        ('Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined cartesian coordinate reference system'),
        ('Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system'),
        ('WGS 84 geodetic', 4326, 'EPSG', 4326, 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]', 'WGS 84');
      CREATE TABLE gpkg_contents (
        table_name TEXT NOT NULL PRIMARY KEY,
        data_type TEXT NOT NULL,
        identifier TEXT UNIQUE,
        description TEXT DEFAULT '',
        last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        min_x DOUBLE,
        min_y DOUBLE,
        max_x DOUBLE,
        max_y DOUBLE,
        srs_id INTEGER
      );
      CREATE TABLE gpkg_geometry_columns (
        table_name TEXT NOT NULL,
        column_name TEXT NOT NULL,
        geometry_type_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL,
        z TINYINT NOT NULL,
        m TINYINT NOT NULL,
        CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name)
      );
    `);
    gkDb.run(
      `INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition, description)
       VALUES (?, 3006, 'EPSG', 3006, ?, 'SWEREF99 TM')`,
      ['SWEREF99 TM', SWEREF99_TM_WKT],
    );
    gkDb.run(`
      CREATE TABLE gk_befintliga_byggnader (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom BLOB, byggnad_id TEXT, dxf_layer TEXT, entity_type TEXT);
      CREATE TABLE gk_fastighetsgranser (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom BLOB, fastighet TEXT, dxf_layer TEXT, entity_type TEXT);
      CREATE TABLE gk_hojdkurvor (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom BLOB, hojd REAL, dxf_layer TEXT, entity_type TEXT);
      CREATE TABLE gk_ovrigt (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom BLOB, dxf_layer TEXT, entity_type TEXT, text TEXT);
    `);
    for (const [tbl, gtype] of [
      ['gk_befintliga_byggnader', 'MULTIPOLYGON'],
      ['gk_fastighetsgranser', 'MULTIPOLYGON'],
      ['gk_hojdkurvor', 'MULTILINESTRING'],
      ['gk_ovrigt', 'GEOMETRY'],
    ] as const) {
      gkDb.run(
        `INSERT INTO gpkg_contents (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id)
         VALUES (?, 'features', ?, '', ?, ?, ?, ?, 3006)`,
        [tbl, tbl, BASE_E - 120, BASE_N - 120, BASE_E + 180, BASE_N + 200],
      );
      gkDb.run(
        `INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m)
         VALUES (?, 'geom', ?, 3006, 0, 0)`,
        [tbl, gtype],
      );
    }

    // Sloping 1 m terrain contours from z = 10 m (SW) to z = 16 m (NE)
    for (let i = 0; i <= 6; i++) {
      const z = 10 + i;
      const shift = -70 + i * 32;
      const line: WkbMultiLineString = {
        type: 'MultiLineString',
        coordinates: [
          [
            [BASE_E - 100, BASE_N + shift + 85, z],
            [BASE_E + 25, BASE_N + shift + 30, z],
            [BASE_E + 160, BASE_N + shift - 45, z],
          ],
        ],
      };
      gkDb.run(
        `INSERT INTO gk_hojdkurvor (fid, geom, hojd, dxf_layer, entity_type) VALUES (?, ?, ?, ?, ?)`,
        [i + 1, encodeGpkgGeom(line, 3006, true), z, 'Höjdkurva_1m', 'LWPOLYLINE'],
      );
    }

    // 6 surrounding buildings around the plan inside the 60 m model margin + 1 outside-frame building (B8)
    const surrBoxes: Array<readonly [number, number, number, number, string]> = [
      [-45, 5, -22, 28, 'omgiv-hus-1'],
      [75, 10, 98, 36, 'omgiv-hus-2'],
      [15, 95, 45, 118, 'omgiv-hus-3'],
      [-38, 52, -16, 76, 'omgiv-hus-4'],
      [76, 56, 104, 80, 'omgiv-hus-5'],
      [12, -52, 46, -30, 'omgiv-hus-6'],
      [-180, -180, -160, -160, 'omgiv-hus-utanfor'],
    ];
    surrBoxes.forEach(([x0, y0, x1, y1, id], idx) => {
      gkDb.run(
        `INSERT INTO gk_befintliga_byggnader (fid, geom, byggnad_id, dxf_layer, entity_type) VALUES (?, ?, ?, ?, ?)`,
        [idx + 1, encodeGpkgGeom(rectMultiPolygon(x0, y0, x1, y1), 3006), id, 'Byggnad', 'LWPOLYLINE'],
      );
    });

    // Surrounding parcel
    gkDb.run(
      `INSERT INTO gk_fastighetsgranser (fid, geom, fastighet, dxf_layer, entity_type) VALUES (?, ?, ?, ?, ?)`,
      [1, encodeGpkgGeom(rectMultiPolygon(-10, -24, 70, 90), 3006), 'Kvarteret 1:1', 'Fastighetsgräns', 'LWPOLYLINE'],
    );

    // Road polygons (CUT), curb lines (MILL_KANTSTEN), and detail lines (MILL_DETALJ)
    let ovFid = 1;
    gkDb.run(
      `INSERT INTO gk_ovrigt (fid, geom, dxf_layer, entity_type) VALUES (?, ?, ?, ?)`,
      [
        ovFid++,
        encodeGpkgGeom(rectMultiPolygon(-90, -14, 140, 0), 3006),
        'Vägavgränsning',
        'LWPOLYLINE',
      ],
    );
    gkDb.run(
      `INSERT INTO gk_ovrigt (fid, geom, dxf_layer, entity_type) VALUES (?, ?, ?, ?)`,
      [
        ovFid++,
        encodeGpkgGeom(rectMultiPolygon(-20, -90, -5, 150), 3006),
        'Vägavgränsning',
        'LWPOLYLINE',
      ],
    );
    const curbLines: WkbMultiLineString = {
      type: 'MultiLineString',
      coordinates: [
        [
          [BASE_E - 90, BASE_N - 14],
          [BASE_E + 140, BASE_N - 14],
        ],
        [
          [BASE_E - 90, BASE_N],
          [BASE_E + 140, BASE_N],
        ],
        [
          [BASE_E - 20, BASE_N - 90],
          [BASE_E - 20, BASE_N + 150],
        ],
        [
          [BASE_E - 5, BASE_N - 90],
          [BASE_E - 5, BASE_N + 150],
        ],
      ],
    };
    gkDb.run(
      `INSERT INTO gk_ovrigt (fid, geom, dxf_layer, entity_type) VALUES (?, ?, ?, ?)`,
      [ovFid++, encodeGpkgGeom(curbLines, 3006), 'Kantsten', 'LWPOLYLINE'],
    );
    const detailLines: WkbMultiLineString = {
      type: 'MultiLineString',
      coordinates: [
        [
          [BASE_E + 18, BASE_N + 18],
          [BASE_E + 42, BASE_N + 62],
        ],
        [
          [BASE_E - 40, BASE_N + 35],
          [BASE_E - 12, BASE_N + 35],
        ],
      ],
    };
    gkDb.run(
      `INSERT INTO gk_ovrigt (fid, geom, dxf_layer, entity_type) VALUES (?, ?, ?, ?)`,
      [ovFid++, encodeGpkgGeom(detailLines, 3006), 'Gångstråk', 'LWPOLYLINE'],
    );
    gkDb.run(
      `INSERT INTO gk_ovrigt (fid, geom, dxf_layer, entity_type, text) VALUES (?, ?, ?, ?, ?)`,
      [
        ovFid++,
        encodeGpkgGeom({ type: 'Point', coordinates: [BASE_E + 25, BASE_N + 25] }, 3006),
        'Fastighetsnummer',
        'TEXT',
        '145',
      ],
    );

    fs.writeFileSync(gkOutPath, gkDb.export());
  } finally {
    gkDb.close();
  }
}

async function settleFrames(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

async function saveShot(page: Page, fileName: string): Promise<string> {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await settleFrames(page);
  const outPath = path.join(SCREENSHOT_DIR, fileName);
  await page.screenshot({ path: outPath });
  expect(fs.existsSync(outPath)).toBe(true);
  return outPath;
}

async function countCanvasNonWhite(page: Page, selector: string): Promise<number> {
  return page.evaluate((sel) => {
    const c = document.querySelector<HTMLCanvasElement>(sel);
    if (!c || c.width === 0 || c.height === 0) return 0;
    const ctx = c.getContext('2d');
    if (!ctx) return 0;
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let cnt = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 248 || data[i + 1] < 248 || data[i + 2] < 248) cnt++;
    }
    return cnt;
  }, selector);
}

async function readDownloadBytes(download: Download): Promise<Uint8Array> {
  const tmpPath = await download.path();
  expect(tmpPath, `Download ${download.suggestedFilename()} must produce a local file`).toBeTruthy();
  return new Uint8Array(fs.readFileSync(tmpPath!));
}

function assertValidBinaryStl(bytes: Uint8Array, label: string): number {
  expect(bytes.byteLength, `${label} STL must have at least 84 bytes`).toBeGreaterThanOrEqual(84);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = dv.getUint32(80, true);
  expect(triCount, `${label} STL must contain > 0 triangles`).toBeGreaterThan(0);
  expect(bytes.byteLength, `${label} STL byteLength must match 84 + 50*N`).toBe(
    84 + 50 * triCount,
  );
  const header = new TextDecoder().decode(bytes.subarray(0, 80)).replace(/\0+$/, '');
  expect(header.length, `${label} STL header must not be empty`).toBeGreaterThan(0);
  expect(header.toLowerCase()).not.toContain('solid ');
  return triCount;
}

test('Spår A (kommun-CRS) & Spår B (Fysisk modell 3D, Frigolitskivor 1 m, Papp & Fräs, STL/DXF/SVG/PDF/ZIP)', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plankan-e2e-'));
  try {
    const planGpkgPath = path.join(tmpDir, 'pm_plan.gpkg');
    const gkGpkgPath = path.join(tmpDir, 'pm_grundkarta.gpkg');
    await buildPhysicalModelGpkgFixtures(planGpkgPath, gkGpkgPath);

  const blockedRequests: string[] = [];
  const pageErrors: string[] = [];
  await context.route('**', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    blockedRequests.push(u);
    return route.abort();
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await settleFrames(page);

  // -------------------------------------------------------------------------
  // Spår A: Ny detaljplan -> automatiskt koordinatsystem per kommun + manuellt val behålls
  // -------------------------------------------------------------------------
  await page.getByTestId('start-new-plan-btn').click();
  const dialog = page.getByTestId('kommun-dialog');
  await expect(dialog).toBeVisible();

  const kommunSel = page.getByTestId('kommun-select');
  const crsSel = page.getByTestId('new-plan-crs-select');
  const crsHint = page.getByTestId('new-plan-crs-hint');

  await expect(kommunSel).toHaveValue('');
  await expect(crsSel).toHaveValue('');
  await expect(page.getByTestId('kommun-confirm-btn')).toBeDisabled();

  const expectedZones: ReadonlyArray<readonly [string, string, string]> = [
    ['0180', 'EPSG:3011', 'Stockholm'],
    ['1480', 'EPSG:3007', 'Göteborg'],
    ['1280', 'EPSG:3008', 'Malmö'],
    ['2480', 'EPSG:3016', 'Umeå'],
    ['2580', 'EPSG:3017', 'Luleå'],
  ];
  for (const [kod, expectedCrs, cityName] of expectedZones) {
    await kommunSel.selectOption(kod);
    await expect(crsSel).toHaveValue(expectedCrs);
    await expect(crsHint).toContainText(expectedCrs);
    await expect(crsHint).toContainText(cityName);
  }
  await expect(page.getByTestId('kommun-confirm-btn')).toBeEnabled();

  // Manual override to EPSG:3006 must stick when changing municipality
  await crsSel.selectOption('EPSG:3006');
  await expect(crsSel).toHaveValue('EPSG:3006');
  await kommunSel.selectOption('0180');
  await expect(crsSel).toHaveValue('EPSG:3006');
  await expect(crsHint).toContainText('Manuellt valt');
  await expect(crsHint).toContainText('EPSG:3006');
  await expect(crsHint).toContainText('EPSG:3011');

  await saveShot(page, '01_ny_detaljplan_kommun_crs.png');
  await page.getByTestId('kommun-cancel-btn').click();
  await expect(dialog).toHaveCount(0);

  // -------------------------------------------------------------------------
  // Spår B: Öppna plan + grundkarta med 1 m-kurvor, omgivande hus & väg/kantsten
  // -------------------------------------------------------------------------
  const fcPlan = page.waitForEvent('filechooser');
  await page.getByTestId('start-open-gpkg-btn').click();
  await (await fcPlan).setFiles(planGpkgPath);
  await expect(page.getByTestId('start-view')).toHaveCount(0, { timeout: 15_000 });
  const planTable = page.getByTestId('plan-layers-table');
  if (!(await planTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(planTable).toBeVisible({ timeout: 15_000 });

  const fcGk = page.waitForEvent('filechooser');
  await page.getByTestId('open-grundkarta-btn').click();
  await (await fcGk).setFiles(gkGpkgPath);
  await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('grundkarta-layers-table')).toContainText('gk_hojdkurvor');
  await expect(page.getByTestId('grundkarta-layers-table')).toContainText('gk_befintliga_byggnader');

  const ngpBefore = await page.evaluate(() => {
    const win = window as WindowHooks;
    if (!win.__planverktygetExportNgpV4) throw new Error('Missing __planverktygetExportNgpV4');
    return win.__planverktygetExportNgpV4();
  });

  await page.locator('[data-step="5"]').click();
  await page.getByTestId('step4-tab-fysisk_modell').click();

  const footer = page.getByTestId('physical-model-footer-attrib');
  await expect(footer).toBeVisible();
  await expect(footer).toContainText('FYSISK MODELL — EJ JURIDISKT BINDANDE');
  await expect(footer).toContainText('Källa: Boverket, Planbestämmelsekatalogen');

  // Verify B1 terrain span (gk_ovrigt free-text '145' must NOT pollute terrain heights)
  const terrainSpanEl = page.getByTestId('pm-terrain-span');
  await expect(terrainSpanEl).toBeVisible();
  const spanText = await terrainSpanEl.innerText();
  expect(spanText).toContain('Min–max höjd:');
  expect(spanText).toContain('spänn');
  expect(spanText).not.toContain('145');
  await expect(page.getByTestId('pm-terrain-warning')).toHaveCount(0);

  // Verify B3 workspace preset selector, oversized warning, custom dims, and persistence
  const wsSelect = page.getByTestId('pm-workspace-preset');
  await expect(wsSelect).toHaveValue('900x600');
  await expect(page.getByTestId('pm-sheet-count')).toContainText('frigolitark');
  await expect(page.getByTestId('pm-oversized-warning')).toHaveCount(0);

  await wsSelect.selectOption('600x300');
  await expect(page.getByTestId('pm-oversized-warning')).toBeVisible();
  await expect(page.getByTestId('pm-oversized-warning')).toContainText('mindre skala');
  await expect(page.getByTestId('pm-oversized-warning')).toContainText('delad modell');

  await wsSelect.selectOption('custom');
  await expect(page.getByTestId('pm-workspace-width-input')).toBeVisible();
  await expect(page.getByTestId('pm-workspace-height-input')).toBeVisible();
  await page.getByTestId('pm-workspace-width-input').fill('1000');
  await page.getByTestId('pm-workspace-width-input').dispatchEvent('change');
  await page.getByTestId('pm-workspace-height-input').fill('700');
  await page.getByTestId('pm-workspace-height-input').dispatchEvent('change');
  await expect(page.getByTestId('pm-oversized-warning')).toHaveCount(0);
  await expect(page.getByTestId('pm-sheet-count')).toContainText('1000 × 700 mm');

  await wsSelect.selectOption('900x600');
  await expect(page.getByTestId('pm-workspace-preset')).toHaveValue('900x600');
  // Persist workspace selection across Step 4 tab switch
  await page.getByTestId('step4-tab-plankarta').click();
  await page.getByTestId('step4-tab-fysisk_modell').click();
  await expect(page.getByTestId('pm-workspace-preset')).toHaveValue('900x600');

  // Verify default scale 1:500 and that model frame > plan extent
  await expect(page.getByTestId('pm-scale-select')).toHaveValue('500');
  const dimsText = await page.getByTestId('pm-physical-dims').innerText();
  const frameMatch = dimsText.match(/Modellram:\s*(\d+)\s*×\s*(\d+)\s*m/i);
  const planMatch = dimsText.match(/Plan:\s*(\d+)\s*×\s*(\d+)\s*m/i);
  expect(frameMatch, `Unexpected pm-physical-dims: ${dimsText}`).not.toBeNull();
  expect(planMatch, `Unexpected pm-physical-dims plan dims: ${dimsText}`).not.toBeNull();
  const frameW = Number(frameMatch![1]);
  const frameH = Number(frameMatch![2]);
  const planW = Number(planMatch![1]);
  const planH = Number(planMatch![2]);
  expect(frameW).toBeGreaterThan(planW);
  expect(frameH).toBeGreaterThan(planH);

  // -------------------------------------------------------------------------
  // Delvy 1: 3D Modell — höj ett omgivande hus och välj Sadeltak 30°
  // -------------------------------------------------------------------------
  await expect(page.getByTestId('pm-3d-viewport')).toBeVisible();
  await expect(page.getByTestId('pm-3d-canvas')).toBeVisible();

  const bldgItems = page.locator('[data-testid^="pm-bldg-item-"]');
  await expect(bldgItems.first()).toBeVisible();
  // B8: Outside-frame building is excluded by default, with muted count & opt-in toggle
  expect(await bldgItems.count()).toBe(6);
  await expect(page.getByTestId('pm-outside-buildings-count')).toContainText('1 utanför utsnittet');
  const showOutsideCb = page.getByTestId('pm-show-outside-buildings');
  await expect(showOutsideCb).not.toBeChecked();
  await showOutsideCb.check();
  expect(await bldgItems.count()).toBe(7);
  await expect(page.getByTestId('pm-bldg-list')).toContainText('Utanför');
  await showOutsideCb.uncheck();
  expect(await bldgItems.count()).toBe(6);

  // B10: Pre-export verification summary shows mm dims, slice count, terrain span, assumed heights, sheets, warnings
  const preExportEl = page.getByTestId('pm-preexport-summary');
  await expect(preExportEl).toBeVisible();
  await expect(preExportEl).toContainText(/\d+\s*×\s*\d+\s*mm/);
  await expect(preExportEl).toContainText(/\d+\s*skivor/);
  await expect(preExportEl).toContainText('spänn');
  await expect(preExportEl).toContainText('6 av 6 hus har antagen höjd');
  await expect(preExportEl).toContainText(/\d+\s*ark/);
  await expect(page.getByTestId('pm-preexport-warnings')).toContainText('6 av 6 hus har antagen höjd');

  // B7: Assumed-height badges on buildings missing explicit height
  const assumedBadges = page.getByTestId('pm-assumed-height-badge');
  expect(await assumedBadges.count()).toBe(6);
  await expect(assumedBadges.first()).toContainText('Antagen höjd *');

  await bldgItems.first().click();
  await expect(page.getByTestId('pm-bldg-editor')).toBeVisible();

  const heightInp = page.getByTestId('pm-bldg-height-input');
  await heightInp.fill('14');
  await heightInp.dispatchEvent('change');

  await page.getByTestId('pm-bldg-roof-form-select').selectOption('sadeltak');

  const pitchInp = page.getByTestId('pm-bldg-roof-pitch-input');
  await pitchInp.fill('30');
  await pitchInp.dispatchEvent('change');

  await expect(bldgItems.first()).toContainText('14,0 m');
  await expect(bldgItems.first()).toContainText('sadeltak 30°');
  expect(await assumedBadges.count()).toBe(5);
  await expect(preExportEl).toContainText('5 av 6 hus har antagen höjd');

  // B7: Quick-select assumed buildings + bulk height apply
  await page.getByTestId('pm-bulk-select-assumed-btn').click();
  const bldgCheckboxes = page.getByTestId('pm-bldg-select');
  await expect(bldgCheckboxes.nth(0)).not.toBeChecked();
  for (let idx = 1; idx < 6; idx++) {
    await expect(bldgCheckboxes.nth(idx)).toBeChecked();
  }
  await page.getByTestId('pm-bulk-height-input').fill('11.5');
  await page.getByTestId('pm-bulk-height-apply-btn').click();
  for (let idx = 1; idx < 6; idx++) {
    await expect(bldgItems.nth(idx)).toContainText('11,5 m');
  }
  expect(await assumedBadges.count()).toBe(0);
  await expect(preExportEl).toContainText('0 av 6 hus har antagen höjd');
  await expect(page.getByTestId('pm-preexport-warnings')).toHaveText('Inga varningar');

  await page.waitForTimeout(250);
  await saveShot(page, '02_fysisk_modell_3d_sadeltak_30.png');

  // -------------------------------------------------------------------------
  // Delvy 2: Frigolitskivor (1 m) — verifiera 2,0 mm skivtjocklek och höjdnivåer
  // -------------------------------------------------------------------------
  await page.getByTestId('pm-subview-slices').click();
  const slicesCanvas = page.getByTestId('pm-slices-canvas');
  await expect(slicesCanvas).toBeVisible();
  await expect(page.getByTestId('pm-slice-thickness-badge')).toContainText('2,0 mm');

  const levelSelect = page.getByTestId('pm-slice-level-select');
  const levelOptionsCount = await levelSelect.locator('option').count();
  expect(levelOptionsCount).toBeGreaterThanOrEqual(4);

  await page.waitForTimeout(150);
  const slicesStats = await slicesCanvas.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    return {
      sliceCount: Number(c.dataset.sliceCount ?? '0'),
      thickness: c.dataset.sliceThicknessMm ?? '',
    };
  });
  expect(slicesStats.sliceCount).toBeGreaterThanOrEqual(3);
  expect(slicesStats.thickness).toBe('2,0');
  expect(await countCanvasNonWhite(page, '[data-testid="pm-slices-canvas"]')).toBeGreaterThan(1000);

  await saveShot(page, '03_fysisk_modell_frigolitskivor.png');

  // -------------------------------------------------------------------------
  // Delvy 3: Papp & Fräs — verifiera väg-CUT, kantstens-MILL och lagerkryssrutor
  // -------------------------------------------------------------------------
  await page.getByTestId('pm-subview-paving').click();
  const pavingCanvas = page.getByTestId('pm-paving-canvas');
  await expect(pavingCanvas).toBeVisible();

  const pavingMetaText = await page.getByTestId('pm-paving-meta').innerText();
  const cutMatch = pavingMetaText.match(/(\d+)\s*skär/);
  const curbMatch = pavingMetaText.match(/(\d+)\s*kantsten/);
  expect(cutMatch, `Unexpected pm-paving-meta: ${pavingMetaText}`).not.toBeNull();
  expect(curbMatch, `Unexpected pm-paving-meta: ${pavingMetaText}`).not.toBeNull();
  expect(Number(cutMatch![1])).toBeGreaterThan(0);
  expect(Number(curbMatch![1])).toBeGreaterThan(0);

  await expect(page.getByTestId('pm-cut-buildings-check')).toBeChecked();
  await expect(page.getByTestId('pm-engrave-plan-boundary-check')).toBeChecked();
  await expect(page.getByTestId('pm-engrave-property-bounds-check')).not.toBeChecked();
  await expect(page.getByTestId('pm-paving-layers-list')).toBeVisible();
  // B6: Only kantsten/vagkant/gangbana/torg are enabled by default; other layers start unchecked
  await expect(page.getByTestId('pm-layer-toggle-kantsten')).toBeChecked();
  await expect(page.getByTestId('pm-layer-toggle-vagavgransning')).not.toBeChecked();
  await expect(page.getByTestId('pm-layer-toggle-gangstrak')).not.toBeChecked();

  const detailCountBeforeToggle = await pavingCanvas.evaluate((el) =>
    Number((el as HTMLCanvasElement).dataset.detailCount ?? '0'),
  );
  await page.getByTestId('pm-layer-toggle-gangstrak').check();
  await expect(page.getByTestId('pm-layer-toggle-gangstrak')).toBeChecked();
  const detailCountAfterToggle = await pavingCanvas.evaluate((el) =>
    Number((el as HTMLCanvasElement).dataset.detailCount ?? '0'),
  );
  expect(detailCountAfterToggle).toBeGreaterThan(detailCountBeforeToggle);

  await page.waitForTimeout(150);
  expect(await countCanvasNonWhite(page, '[data-testid="pm-paving-canvas"]')).toBeGreaterThan(1000);

  await saveShot(page, '04_fysisk_modell_papp_fras.png');

  // -------------------------------------------------------------------------
  // Nedladdningar: STL, DXF, SVG, PDF & ZIP + 0 läckage till detaljplan_ngp_v4.geojson
  // -------------------------------------------------------------------------
  const dlStlPropPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-stl-proposal-btn').click();
  const stlPropBytes = await readDownloadBytes(await dlStlPropPromise);
  assertValidBinaryStl(stlPropBytes, 'Proposal');

  const dlStlSurrPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-stl-surrounding-btn').click();
  const stlSurrBytes = await readDownloadBytes(await dlStlSurrPromise);
  assertValidBinaryStl(stlSurrBytes, 'Surrounding');

  const dlStlTerrainPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-terrain-stl-btn').click();
  const stlTerrainBytes = await readDownloadBytes(await dlStlTerrainPromise);
  assertValidBinaryStl(stlTerrainBytes, 'Terrain');

  const dlSlicesDxfPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-slices-dxf-btn').click();
  const slicesDxf = new TextDecoder().decode(await readDownloadBytes(await dlSlicesDxfPromise));
  expect(slicesDxf).toContain('$INSUNITS');
  expect(slicesDxf).toMatch(/\$INSUNITS[\r\n]+\s*70[\r\n]+\s*4/);
  expect(slicesDxf).toContain('CUT');
  expect(slicesDxf).toContain('SCORE_NEXT');

  const dlSlicesSvgPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-slices-svg-btn').click();
  const slicesSvg = new TextDecoder().decode(await readDownloadBytes(await dlSlicesSvgPromise));
  expect(slicesSvg).toContain('<svg');
  expect(slicesSvg).toMatch(/width="[^"]*mm"/);
  expect(slicesSvg).toContain('viewBox="0 0 ');

  const dlPavingDxfPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-paving-dxf-btn').click();
  const pavingDxf = new TextDecoder().decode(await readDownloadBytes(await dlPavingDxfPromise));
  expect(pavingDxf).toContain('$INSUNITS');
  expect(pavingDxf).toMatch(/\$INSUNITS[\r\n]+\s*70[\r\n]+\s*4/);
  expect(pavingDxf).toContain('CUT');
  expect(pavingDxf).toContain('MILL_KANTSTEN');

  const dlPavingSvgPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-paving-svg-btn').click();
  const pavingSvg = new TextDecoder().decode(await readDownloadBytes(await dlPavingSvgPromise));
  expect(pavingSvg).toContain('<svg');
  expect(pavingSvg).toMatch(/width="[^"]*mm"/);
  expect(pavingSvg).toContain('viewBox="0 0 ');

  const dlPavingPdfPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-paving-pdf-btn').click();
  const pavingPdfBytes = await readDownloadBytes(await dlPavingPdfPromise);
  expect(new TextDecoder().decode(pavingPdfBytes.subarray(0, 5))).toBe('%PDF-');

  const dlAssemblyPdfPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-assembly-pdf-btn').click();
  const assemblyPdfBytes = await readDownloadBytes(await dlAssemblyPdfPromise);
  expect(new TextDecoder().decode(assemblyPdfBytes.subarray(0, 5))).toBe('%PDF-');

  const dlZipPromise = page.waitForEvent('download');
  await page.getByTestId('pm-export-zip-btn').click();
  const zipBytes = await readDownloadBytes(await dlZipPromise);
  expect(zipBytes[0]).toBe(0x50); // 'P'
  expect(zipBytes[1]).toBe(0x4b); // 'K'
  const unzipped = unzipSync(zipBytes);
  const zipNames = Object.keys(unzipped);
  for (const requiredEntry of [
    'hus_forslag.stl',
    'hus_omgivning.stl',
    'hus_alla.obj',
    'mark_frigolit_1m_ark_01.dxf',
    'mark_frigolit_1m_ark_01.svg',
    'mark_frigolit_1m_ark_02.dxf',
    'mark_frigolit_1m_ark_02.svg',
    'mark_3d_terrang.stl',
    'vag_hordgjort_papp_ark_01.dxf',
    'vag_hordgjort_papp_ark_01.svg',
    'vag_hordgjort_papp_1_1.pdf',
    'hus_monteringskarta.pdf',
    '00_modellinfo.txt',
  ]) {
    expect(zipNames, `ZIP missing ${requiredEntry}`).toContain(requiredEntry);
    expect(unzipped[requiredEntry].byteLength, `ZIP entry ${requiredEntry} is empty`).toBeGreaterThan(0);
  }
  assertValidBinaryStl(unzipped['hus_forslag.stl'], 'ZIP hus_forslag');
  assertValidBinaryStl(unzipped['hus_omgivning.stl'], 'ZIP hus_omgivning');
  assertValidBinaryStl(unzipped['mark_3d_terrang.stl'], 'ZIP mark_3d_terrang');

  // Verify 0 leakage to detaljplan_ngp_v4.geojson
  const ngpAfter = await page.evaluate(() => {
    const win = window as WindowHooks;
    if (!win.__planverktygetExportNgpV4) throw new Error('Missing __planverktygetExportNgpV4');
    return win.__planverktygetExportNgpV4();
  });
  expect(ngpAfter).toBe(ngpBefore);
  expect(ngpAfter).not.toContain('physicalModel');
  expect(ngpAfter).not.toContain('sadeltak');

  expect(blockedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Fysisk modell B1–B2: textbrusfiltrering, outlier- & brantterrängvarning samt 40-skivstak', async ({
  context,
  page,
}) => {
  test.setTimeout(90_000);
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plankan-e2e-b12-'));
  try {
    const planGpkgPath = path.join(tmpDir, 'steep_plan.gpkg');
    const gkGpkgPath = path.join(tmpDir, 'steep_gk.gpkg');
    await buildPhysicalModelGpkgFixtures(planGpkgPath, gkGpkgPath);

    // Replace grundkarta contours with steep 10..58 m slope, an outlier point (+190 m),
    // and noisy free-text ('299') on gk_ovrigt.
    const wasmBinary = fs.readFileSync(SQL_WASM_PATH);
    const SQL = await initSqlJs({ wasmBinary: new Uint8Array(wasmBinary).buffer });
    const gkDb = new SQL.Database(fs.readFileSync(gkGpkgPath));
    try {
      gkDb.run('DELETE FROM gk_hojdkurvor');
      const steepLevels = [
        [-60, 10],
        [-20, 23],
        [20, 36],
        [60, 49],
        [100, 62],
      ] as const;
      steepLevels.forEach(([dx, z], i) => {
        const line: WkbMultiLineString = {
          type: 'MultiLineString',
          coordinates: [
            [
              [BASE_E + dx, BASE_N - 150, z],
              [BASE_E + dx, BASE_N + 150, z],
            ],
          ],
        };
        gkDb.run(
          `INSERT INTO gk_hojdkurvor (fid, geom, hojd, dxf_layer, entity_type) VALUES (?, ?, ?, ?, ?)`,
          [i + 1, encodeGpkgGeom(line, 3006, true), z, 'Höjdkurva_1m', 'LWPOLYLINE'],
        );
      });

      // Add explicit height table with an isolated +190 m outlier point
      gkDb.run(
        `CREATE TABLE gk_hojd (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom BLOB, hojd REAL, dxf_layer TEXT, entity_type TEXT);`,
      );
      gkDb.run(
        `INSERT INTO gpkg_contents (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id)
         VALUES ('gk_hojd', 'features', 'gk_hojd', '', ?, ?, ?, ?, 3006)`,
        [BASE_E - 120, BASE_N - 120, BASE_E + 180, BASE_N + 200],
      );
      gkDb.run(
        `INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m)
         VALUES ('gk_hojd', 'geom', 'POINT', 3006, 1, 0)`,
      );
      gkDb.run(
        `INSERT INTO gk_hojd (fid, geom, hojd, dxf_layer, entity_type) VALUES (?, ?, ?, ?, ?)`,
        [
          1,
          encodeGpkgGeom({ type: 'Point', coordinates: [BASE_E + 10, BASE_N + 10, 190] }, 3006, true),
          190,
          'Markhojd',
          'POINT',
        ],
      );

      // Add high free-text number on gk_ovrigt that must NEVER become an elevation point
      gkDb.run(
        `INSERT INTO gk_ovrigt (fid, geom, dxf_layer, entity_type, text) VALUES (?, ?, ?, ?, ?)`,
        [
          99,
          encodeGpkgGeom({ type: 'Point', coordinates: [BASE_E + 20, BASE_N + 20] }, 3006),
          'Fastighetsnummer',
          'TEXT',
          '299',
        ],
      );

      fs.writeFileSync(gkGpkgPath, gkDb.export());
    } finally {
      gkDb.close();
    }

    await context.route('**', (route) => {
      const u = route.request().url();
      if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
        return route.continue();
      }
      return route.abort();
    });

    await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
    await settleFrames(page);

    const fcPlan = page.waitForEvent('filechooser');
    await page.getByTestId('start-open-gpkg-btn').click();
    await (await fcPlan).setFiles(planGpkgPath);
    await expect(page.getByTestId('start-view')).toHaveCount(0, { timeout: 15_000 });
    const planTable = page.getByTestId('plan-layers-table');
    if (!(await planTable.isVisible())) {
      await page.getByTestId('underlag-detail-toggle').click();
    }
    await expect(planTable).toBeVisible({ timeout: 15_000 });

    const fcGk = page.waitForEvent('filechooser');
    await page.getByTestId('open-grundkarta-btn').click();
    await (await fcGk).setFiles(gkGpkgPath);
    await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible({ timeout: 15_000 });

    await page.locator('[data-step="5"]').click();
    await page.getByTestId('step4-tab-fysisk_modell').click();

    // B1: Terrain span excludes '299' text noise and '+190' outlier, and warns about steep span + rejected outlier
    const terrainSpan = page.getByTestId('pm-terrain-span');
    await expect(terrainSpan).toBeVisible();
    await expect(terrainSpan).not.toContainText('299');
    await expect(terrainSpan).not.toContainText('190');
    const terrainWarn = page.getByTestId('pm-terrain-warning');
    await expect(terrainWarn).toBeVisible();
    await expect(terrainWarn).toContainText('Ovanligt stort höjdspann');
    await expect(terrainWarn).toContainText('filtrerades bort');

    // B2: Slice limit (> 40) halts automatic slicing and shows suggested step + smooth terrain action
    const sliceWarn = page.getByTestId('pm-slice-limit-warning');
    await expect(sliceWarn).toBeVisible();
    await expect(sliceWarn).toContainText('40');
    await expect(sliceWarn).toContainText('ekvidistans');
    await expect(sliceWarn).toContainText('utsnitt');

    await page.getByTestId('pm-subview-slices').click();
    const sliceCountHalted = await page
      .getByTestId('pm-slices-canvas')
      .evaluate((el) => Number((el as HTMLCanvasElement).dataset.sliceCount ?? '-1'));
    expect(sliceCountHalted).toBe(0);

    // Apply suggested step -> clears slice limit warning and generates <= 40 slices
    await page.getByTestId('pm-apply-suggested-step-btn').click();
    await expect(page.getByTestId('pm-slice-limit-warning')).toHaveCount(0);
    const sliceCountAfterStep = await page
      .getByTestId('pm-slices-canvas')
      .evaluate((el) => Number((el as HTMLCanvasElement).dataset.sliceCount ?? '0'));
    expect(sliceCountAfterStep).toBeGreaterThan(0);
    expect(sliceCountAfterStep).toBeLessThanOrEqual(40);

    // Trigger limit again via 1 m contour step and switch to Slät 3D-terräng
    const stepInp = page.getByTestId('pm-contour-step-input');
    await stepInp.fill('1');
    await stepInp.dispatchEvent('change');
    await expect(page.getByTestId('pm-slice-limit-warning')).toBeVisible();

    await page.getByTestId('pm-switch-smooth-terrain-btn').click();
    await expect(page.getByTestId('pm-slice-limit-warning')).toHaveCount(0);
    await expect(page.getByTestId('pm-terrain-smooth')).toHaveClass(/is-active/);
    await expect(page.getByTestId('pm-preexport-summary')).toContainText('Slät 3D-terräng');
    await expect(page.getByTestId('pm-preexport-warnings')).toContainText('Ovanligt stort höjdspann');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
