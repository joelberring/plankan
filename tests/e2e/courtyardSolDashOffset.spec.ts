import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import initSqlJs from 'sql.js';
import { encodeGpkgGeom, type WkbMultiPolygon } from '../../src/io/wkb';
import { rasterizePdfInEdge } from '../helpers/pdfRaster';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const CATALOG_GZ_PATH = path.join(ROOT_DIR, 'src', 'assets', 'catalog.slim.json.gz');
const SQL_WASM_PATH = path.join(ROOT_DIR, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'test-results', 'courtyard_sol_dash_offset');

const BASE_E = 150433;
const BASE_N = 6574053;
const CSS_PX_PER_MM = 96.0 / 25.4;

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
  __planverktygetExportSheetPdf?: (opts?: { pageFormat?: string; orientation?: string }) => Promise<Uint8Array>;
  __planverktygetExportSolstudiePdf?: (opts?: { pageFormat?: string; orientation?: string }) => Promise<Uint8Array>;
  __planverktygetBuildVolumeObjMtl?: (styleId?: string) => { obj: string; mtl: string };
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

async function buildCourtyardGpkgFixtures(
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
  const entryTakvinkel = catalogByCode.get('DP_KM_Eg_Takvinkel_Storsta_Storsta')!;

  expect(entryB).toBeDefined();
  expect(entryGata).toBeDefined();
  expect(entryPrick).toBeDefined();
  expect(entryNock).toBeDefined();
  expect(entryTakvinkel).toBeDefined();

  // 1. Build plan.gpkg cloned from demo_kvarter.gpkg schema in EPSG:3006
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
        '11111111-2222-4333-8444-555555555555',
        '0180',
        'Stockholm',
        'Kvarteret Innergarden',
        null, // Intentionally missing so Granska tests META_REQUIRED_FIELD UX
        null,
        'PBL (2010:900)',
        'Påbörjad',
        'Samråd',
        null,
        null,
        null,
        10,
        'Kommunalt',
        'EPSG:3006',
        'RH 2000',
        null,
        'Stockholm',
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
        'aaaaaaaa-1111-4111-8111-000000000001',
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
        'aaaaaaaa-1111-4111-8111-000000000002',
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

    // Egenskapsomraden: Prickmark courtyard + h1=15 ring + o1=20 ring
    planDb.run(
      `INSERT INTO egenskapsomrade (
        fid, geom, objekt_uuid, anvandningsform, kategori, beteckning,
        katalog_uuid, bestammelsekod, formulering, symbol_typ, sekundar_grans, parameter_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        encodeGpkgGeom(rectMultiPolygon(14, 14, 46, 66), 3006),
        'bbbbbbbb-1111-4111-8111-000000000001',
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
        encodeGpkgGeom(rectMultiPolygon(0, 0, 60, 80, [[14, 14, 46, 66]]), 3006),
        'bbbbbbbb-1111-4111-8111-000000000002',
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

    planDb.run(
      `INSERT INTO egenskapsomrade (
        fid, geom, objekt_uuid, anvandningsform, kategori, beteckning,
        katalog_uuid, bestammelsekod, formulering, symbol_typ, sekundar_grans, parameter_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        3,
        encodeGpkgGeom(rectMultiPolygon(0, 0, 60, 80, [[14, 14, 46, 66]]), 3006),
        'bbbbbbbb-1111-4111-8111-000000000003',
        entryTakvinkel.anvandningsform,
        entryTakvinkel.kategori,
        'o₁',
        entryTakvinkel.id,
        entryTakvinkel.bestammelsekod,
        'Största takvinkel är 20 grader.',
        'text',
        0,
        JSON.stringify({ takvinkel: 20 }),
      ],
    );

    const pbRows: Array<[number, string, CatalogEntrySlim, string, string, number, number]> = [
      [1, 'cccccccc-1111-4111-8111-000000000001', entryGata, 'GATA', 'Gata', 2, 1],
      [2, 'cccccccc-1111-4111-8111-000000000002', entryB, 'B', 'Bostäder', 3, 2],
      [3, 'cccccccc-1111-4111-8111-000000000003', entryPrick, '', 'Marken får inte förses med byggnad.', 4, 3],
      [4, 'cccccccc-1111-4111-8111-000000000004', entryNock, 'h₁', 'Högsta nockhöjd är 15 meter.', 4, 4],
      [5, 'cccccccc-1111-4111-8111-000000000005', entryTakvinkel, 'o₁', 'Största takvinkel är 20 grader.', 4, 5],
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

  // 2. Build grundkarta.gpkg from scratch in sql.js (no QGIS rtree triggers) with 18 DWG-style gk_befintliga_byggnader in EPSG:3006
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
    `);
    for (const [tbl, gtype] of [
      ['gk_befintliga_byggnader', 'MULTIPOLYGON'],
      ['gk_fastighetsgranser', 'MULTIPOLYGON'],
    ] as const) {
      gkDb.run(
        `INSERT INTO gpkg_contents (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id)
         VALUES (?, 'features', ?, '', ?, ?, ?, ?, 3006)`,
        [tbl, tbl, BASE_E - 150, BASE_N - 150, BASE_E + 210, BASE_N + 220],
      );
      gkDb.run(
        `INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m)
         VALUES (?, 'geom', ?, 3006, 0, 0)`,
        [tbl, gtype],
      );
    }

    for (let i = 0; i < 18; i++) {
      const angle = (i * 2.39996) % (Math.PI * 2);
      const radius = 85 + (i % 3) * 28;
      const cx = BASE_E + 30 + Math.cos(angle) * radius;
      const cy = BASE_N + 35 + Math.sin(angle) * radius;
      let geom: WkbMultiPolygon;

      if (i === 0) {
        // Bowtie self-intersecting DWG polygon
        geom = {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [cx - 8, cy - 8],
                [cx + 8, cy + 8],
                [cx + 8, cy - 8],
                [cx - 8, cy + 8],
                [cx - 8, cy - 8],
              ],
            ],
          ],
        };
      } else if (i === 1) {
        // Existing courtyard building with hole + duplicate corner
        geom = {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [cx - 15, cy - 15],
                [cx - 15 + 1e-7, cy - 15],
                [cx + 15, cy - 15],
                [cx + 15, cy + 15],
                [cx - 15, cy + 15],
                [cx - 15, cy - 15],
              ],
              [
                [cx - 5, cy - 5],
                [cx - 5, cy + 5],
                [cx + 5, cy + 5],
                [cx + 5, cy - 5],
                [cx - 5, cy - 5],
              ],
            ],
          ],
        };
      } else {
        geom = {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [cx - 9, cy - 6],
                [cx - 9, cy - 6],
                [cx + 9, cy - 6],
                [cx + 9, cy + 2],
                [cx + 2, cy + 2],
                [cx + 2, cy + 8],
                [cx - 9, cy + 8],
                [cx - 9, cy - 6],
              ],
            ],
          ],
        };
      }

      gkDb.run(
        `INSERT INTO gk_befintliga_byggnader (fid, geom, byggnad_id) VALUES (?, ?, ?)`,
        [i + 1, encodeGpkgGeom(geom, 3006), `dwg-bldg-${i + 1}`],
      );
    }

    // Add a surrounding parcel in gk_fastighetsgranser
    gkDb.run(
      `INSERT INTO gk_fastighetsgranser (fid, geom, fastighet) VALUES (?, ?, ?)`,
      [1, encodeGpkgGeom(rectMultiPolygon(-10, -24, 70, 90), 3006), 'Kvarteret 1:1'],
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

async function worldToCanvasClient(
  page: Page,
  worldE: number,
  worldN: number,
): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ targetE, targetN, cssPxPerMm }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
      if (!canvas) throw new Error('map-canvas not found');
      const rect = canvas.getBoundingClientRect();
      const centerE = Number(canvas.dataset.centerE ?? '150433');
      const centerN = Number(canvas.dataset.centerN ?? '6574053');
      const scale = Number(canvas.dataset.scale ?? '500');
      const mmPerM = 1000.0 / Math.max(1, scale);
      return {
        x: rect.left + rect.width * 0.5 + (targetE - centerE) * mmPerM * cssPxPerMm,
        y: rect.top + rect.height * 0.5 - (targetN - centerN) * mmPerM * cssPxPerMm,
      };
    },
    { targetE: worldE, targetN: worldN, cssPxPerMm: CSS_PX_PER_MM },
  );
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

test('Courtyard block EPSG:3006 + DWG grundkarta: Solstudie, Plankarta dash parity, 3D courtyard roofs, Multi-line Offset, Granska META_* UX, & Markera corner grip drag', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plankan-e2e-'));
  try {
    const planGpkgPath = path.join(tmpDir, 'courtyard_epsg3006.gpkg');
    const gkGpkgPath = path.join(tmpDir, 'courtyard_dwg_gk.gpkg');
    await buildCourtyardGpkgFixtures(planGpkgPath, gkGpkgPath);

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

  // Load courtyard EPSG:3006 plan + DWG-style grundkarta (18 buildings)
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
  await expect(page.getByTestId('grundkarta-layers-table')).toContainText('gk_befintliga_byggnader');

  // -------------------------------------------------------------------------
  // 1. Blad -> Solstudie (no Script error, shadow matrix + footer)
  // -------------------------------------------------------------------------
  await page.locator('[data-step="5"]').click();
  await page.getByTestId('step4-tab-solstudie').click();
  const solCanvas = page.getByTestId('solstudie-preview-canvas');
  await expect(solCanvas).toBeVisible();
  await expect(page.getByTestId('export-solstudie-pdf-btn')).toBeEnabled();
  await page.waitForTimeout(200);

  const bodyAfterSol = await page.locator('body').innerText();
  expect(bodyAfterSol).not.toContain('Script error');
  expect(bodyAfterSol).not.toContain('Ett oväntat fel uppstod');
  expect(pageErrors).toEqual([]);

  const solFooter = page.getByTestId('solstudie-footer-attrib');
  await expect(solFooter).toContainText('SOLSTUDIE — EJ JURIDISKT BINDANDE');
  await expect(solFooter).toContainText('Källa: Boverket, Planbestämmelsekatalogen');
  await expect(solFooter).not.toContainText('ILLUSTRATIONSPLAN');

  const solNonWhite = await countCanvasNonWhite(page, '[data-testid="solstudie-preview-canvas"]');
  expect(solNonWhite).toBeGreaterThan(500);
  await saveShot(page, '01_solstudie_courtyard_dwg.png');

  // -------------------------------------------------------------------------
  // 2. Blad -> Plankarta (dash parity vs GRÄNSBETECKNINGAR)
  // -------------------------------------------------------------------------
  await page.getByTestId('step4-tab-plankarta').click();
  const sheetCanvas = page.getByTestId('sheet-preview-canvas');
  await expect(sheetCanvas).toBeVisible();
  await page.waitForTimeout(200);

  const sheetNonWhite = await countCanvasNonWhite(page, '[data-testid="sheet-preview-canvas"]');
  expect(sheetNonWhite).toBeGreaterThan(1000);

  const plankartaPdfBytes = await page.evaluate(async () => {
    const win = window as WindowHooks;
    if (!win.__planverktygetExportSheetPdf) throw new Error('Missing __planverktygetExportSheetPdf');
    const bytes = await win.__planverktygetExportSheetPdf({ pageFormat: 'A3', orientation: 'landscape' });
    return Array.from(bytes);
  });
  const plankartaRaster = await rasterizePdfInEdge(context, new Uint8Array(plankartaPdfBytes), { dpi: 120 });
  expect(plankartaRaster.fullText).toContain('GRÄNSBETECKNINGAR');
  expect(plankartaRaster.fullText).toContain('Användningsgräns');
  expect(plankartaRaster.fullText).toContain('Egenskapsgräns');
  expect(plankartaRaster.fullText).toContain('Planområdesgräns');

  await saveShot(page, '02_plankarta_dash_parity.png');

  // -------------------------------------------------------------------------
  // 3. Blad -> Volymstudie (wing-specific 3D courtyard roofs at o1=20°)
  // -------------------------------------------------------------------------
  await page.getByTestId('step4-tab-volymstudie').click();
  const volViewport = page.getByTestId('volume-3d-viewport');
  await expect(volViewport).toBeVisible();
  await page.waitForTimeout(300);

  const objMtl = await page.evaluate(() => {
    const win = window as WindowHooks;
    if (!win.__planverktygetBuildVolumeObjMtl) throw new Error('Missing __planverktygetBuildVolumeObjMtl');
    return win.__planverktygetBuildVolumeObjMtl();
  });
  expect(objMtl.obj).toContain('v ');
  const zVals: number[] = [];
  for (const line of objMtl.obj.split('\n')) {
    if (!line.startsWith('v ')) continue;
    const parts = line.trim().split(/\s+/);
    const zVal = Number(parts[3]); // (E - dx, N - dy, Z) in objExport
    if (Number.isFinite(zVal) && zVal > 1.0) zVals.push(zVal);
  }
  const maxZ = Math.max(...zVals);
  expect(maxZ).toBeLessThanOrEqual(15.05);
  expect(maxZ).toBeGreaterThan(14.0);
  const eavesZs = zVals.filter((z) => z > 5.0 && z < 14.5);
  expect(eavesZs.length).toBeGreaterThan(0);
  expect(Math.min(...eavesZs)).toBeGreaterThan(12.0);

  await saveShot(page, '03_volymstudie_courtyard_roof.png');

  // -------------------------------------------------------------------------
  // 4. Rita plan: Multi-line Offset… + 1-step Undo
  // -------------------------------------------------------------------------
  await page.locator('[data-step="3"]').click();
  await expect(page.getByTestId('map-canvas')).toBeVisible();
  await page.getByTestId('tool-select').click();
  await page.getByTestId('cad-fit-btn').click();
  await settleFrames(page);

  const ngpBeforeOffset = await page.evaluate(() => (window as WindowHooks).__planverktygetExportNgpV4?.() ?? '');

  // Select 2 distinct edges (inner courtyard edge y=14, shared B/GATA edge y=0) using click + Shift+click
  const pSouthEdge = await worldToCanvasClient(page, BASE_E + 30, BASE_N + 14);
  const pGataEdge = await worldToCanvasClient(page, BASE_E + 30, BASE_N + 0);
  await page.mouse.click(pSouthEdge.x, pSouthEdge.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(pGataEdge.x, pGataEdge.y);
  await page.keyboard.up('Shift');

  const offsetBtn = page.getByTestId('cad-offset-selection-btn');
  await expect(offsetBtn).toBeVisible();
  await offsetBtn.click();

  const offsetBar = page.getByTestId('cad-offset-bar');
  await expect(offsetBar).toBeVisible();
  await page.getByTestId('cad-offset-dist-input').fill('4');
  await page.getByTestId('cad-offset-dir-inward').click();
  await page.getByTestId('cad-offset-role-select').selectOption('egenskapslinje');
  await page.getByTestId('cad-offset-apply-btn').click();
  await settleFrames(page);

  const ngpAfterOffset = await page.evaluate(() => (window as WindowHooks).__planverktygetExportNgpV4?.() ?? '');
  expect(ngpAfterOffset).not.toBe(ngpBeforeOffset);
  const afterObj = JSON.parse(ngpAfterOffset);
  const beforeObj = JSON.parse(ngpBeforeOffset);
  expect(afterObj.features.length).toBeGreaterThan(beforeObj.features.length);

  await saveShot(page, '04_rita_multi_offset.png');

  // 1-step Undo reverts multi-line offset completely
  await page.getByTestId('cad-undo-btn').click();
  await settleFrames(page);
  const ngpAfterOffsetUndo = await page.evaluate(() => (window as WindowHooks).__planverktygetExportNgpV4?.() ?? '');
  expect(JSON.parse(ngpAfterOffsetUndo).features.length).toBe(beforeObj.features.length);

  // -------------------------------------------------------------------------
  // 5. Granska: META_REQUIRED_FIELD (no red (!) pin on GATA, inline Diarienummer + Spara -> 0 fel)
  // -------------------------------------------------------------------------
  await page.locator('[data-step="4"]').click();
  const metaIssueItem = page.locator('[data-testid="validation-issue-item"][data-code="META_REQUIRED_FIELD"]');
  await expect(metaIssueItem).toBeVisible();
  await expect(metaIssueItem).toContainText('Planmetadata (ej ritfel)');
  await expect(metaIssueItem).not.toContainText('Plangräns / planområde');
  await expect(metaIssueItem).not.toContainText('Visa');
  await expect(metaIssueItem).not.toContainText('Rita plan');

  await metaIssueItem.click();
  await settleFrames(page);

  // Verify no red (!) pin pixels drawn on granska-map-canvas
  const redPinPixels = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="granska-map-canvas"]');
    if (!c) return -1;
    const ctx = c.getContext('2d');
    if (!ctx) return -1;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let brightRed = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) brightRed++;
    }
    return brightRed;
  });
  expect(redPinPixels).toBe(0);

  await saveShot(page, '05_granska_meta_inline_fix.png');

  await page.getByTestId('granska-meta-diarienummer-input').fill('Dnr 2026-42');
  await page.getByTestId('granska-meta-save-btn').click();
  await expect(metaIssueItem).toHaveCount(0);
  await expect(page.getByTestId('validation-traffic-light')).toHaveAttribute('data-status', 'green');
  await expect(page.getByTestId('validation-traffic-light')).toContainText('Fel: 0');

  // -------------------------------------------------------------------------
  // 6. Rita plan (Markera Q): Direct corner grip drag + 1-step Undo
  // -------------------------------------------------------------------------
  await page.locator('[data-step="3"]').click();
  await page.getByTestId('tool-select').click();
  await page.getByTestId('cad-fit-btn').click();
  await settleFrames(page);

  const ngpBeforeGripDrag = await page.evaluate(() => (window as WindowHooks).__planverktygetExportNgpV4?.() ?? '');

  // Select the south courtyard edge, then hover and drag its SW corner (14, 14) -> (18, 18)
  const edgePt = await worldToCanvasClient(page, BASE_E + 30, BASE_N + 14);
  await page.mouse.click(edgePt.x, edgePt.y);
  await settleFrames(page);

  const gripStart = await worldToCanvasClient(page, BASE_E + 14, BASE_N + 14);
  const gripEnd = await worldToCanvasClient(page, BASE_E + 18, BASE_N + 18);

  await page.mouse.move(gripStart.x, gripStart.y);
  await page.waitForTimeout(80);
  const canvasCursor = await page.getByTestId('map-canvas').evaluate((el) => (el as HTMLElement).style.cursor);
  expect(canvasCursor).toBe('grab');

  await page.mouse.down();
  await page.mouse.move(gripEnd.x, gripEnd.y, { steps: 10 });
  await page.mouse.up();
  await settleFrames(page);

  const ngpAfterGripDrag = await page.evaluate(() => (window as WindowHooks).__planverktygetExportNgpV4?.() ?? '');
  expect(ngpAfterGripDrag).not.toBe(ngpBeforeGripDrag);
  expect(ngpAfterGripDrag).toContain(String(BASE_E + 18));

  await saveShot(page, '06_rita_markera_grip_drag.png');

  // 1-step Undo restores exact pre-drag geometry
  await page.getByTestId('cad-undo-btn').click();
  await settleFrames(page);
  const ngpAfterGripUndo = await page.evaluate(() => (window as WindowHooks).__planverktygetExportNgpV4?.() ?? '');
  expect(ngpAfterGripUndo).toBe(ngpBeforeGripDrag);

  expect(blockedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
