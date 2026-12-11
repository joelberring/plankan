import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import initSqlJs from 'sql.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const FIXTURE_DWG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_grundkarta.dwg');
const SCREENSHOT_PATH = path.join(ROOT_DIR, 'review', 'F8', 'f8_grundkarta_dwg.png');

test('F8 offline Edge E2E: import binary test_grundkarta.dwg via Blob Web Worker -> layerPanel & canvas -> save grundkarta.gpkg -> IndexedDB grundkarta_cache', async ({
  context,
  page,
}, testInfo) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  expect(fs.existsSync(FIXTURE_DWG_PATH), 'fixtures/demo/test_grundkarta.dwg must exist').toBe(
    true,
  );

  await page.setViewportSize({ width: 1440, height: 900 });

  const failedRequests: string[] = [];
  const pageErrors: string[] = [];

  await context.route('**', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    failedRequests.push(u);
    return route.abort();
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  // 1. Upload fixtures/demo/test_grundkarta.dwg from Startvy and verify CAD input accepts .dwg in Step 1
  const [dwgChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('[data-testid="start-open-grundkarta-btn"]').click(),
  ]);
  await dwgChooser.setFiles(FIXTURE_DWG_PATH);

  // 2. Verify grouped Grundkarta layers table & layerPanel render
  await expect(page.getByTestId('start-view')).toHaveCount(0, { timeout: 20_000 });
  const detailToggle = page.getByTestId('underlag-detail-toggle');
  if ((await detailToggle.getAttribute('aria-expanded')) === 'false') {
    await detailToggle.click();
  }
  const gkTable = page.locator('[data-testid="grundkarta-layers-table"]');
  await expect(gkTable).toBeVisible({ timeout: 20_000 });
  await expect(gkTable).toContainText('gk_befintliga_byggnader');
  await expect(gkTable).toContainText('gk_fastighetsgranser');
  await expect(gkTable).toContainText('gk_hojdkurvor');
  await expect(gkTable).toContainText('gk_vagmittlinjer');
  await expect(gkTable).toContainText('gk_ovrigt');

  await expect(page.getByTestId('open-grundkarta-btn')).toBeVisible();
  const cadInput = page.locator('[data-testid="open-grundkarta-input"]');
  await expect(cadInput).toBeAttached();
  const acceptAttr = await cadInput.getAttribute('accept');
  expect(acceptAttr).toContain('.dwg');

  const layerPanel = page.locator('[data-testid="layer-panel"]');
  await expect(layerPanel).toContainText('Befintliga byggnader');
  await expect(layerPanel).toContainText('Fastighetsgränser');
  await expect(layerPanel).toContainText('Höjdkurvor');
  await expect(layerPanel).toContainText('Vägmittlinjer');

  // 3. Verify map canvas renders visible non-white pixels from imported DWG Grundkarta
  await page.waitForTimeout(150);
  const nonWhitePx = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
    if (!c) return 0;
    const ctx = c.getContext('2d');
    if (!ctx) return 0;
    const img = ctx.getImageData(0, 0, c.width, c.height).data;
    let count = 0;
    for (let i = 0; i < img.length; i += 4) {
      if (img[i] < 250 || img[i + 1] < 250 || img[i + 2] < 250) count++;
    }
    return count;
  });
  expect(nonWhitePx).toBeGreaterThan(200);

  // Save F8 screenshot for visual verification
  fs.mkdirSync(path.dirname(SCREENSHOT_PATH), { recursive: true });
  await page.screenshot({ path: SCREENSHOT_PATH });
  expect(fs.existsSync(SCREENSHOT_PATH)).toBe(true);

  // 4. Save separate grundkarta.gpkg and verify table counts via SQLite
  const saveGkBtn = page.locator('[data-testid="save-grundkarta-btn"]');
  await expect(saveGkBtn).toBeEnabled();
  const dlPromise = page.waitForEvent('download');
  await saveGkBtn.click();
  const download = await dlPromise;
  const savedGkPath = testInfo.outputPath('test_grundkarta_from_dwg.gpkg');
  await download.saveAs(savedGkPath);

  const gkBytes = new Uint8Array(fs.readFileSync(savedGkPath));
  const wasmBinary = fs.readFileSync(
    path.join(ROOT_DIR, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
  );
  const SQL = await initSqlJs({ wasmBinary: new Uint8Array(wasmBinary).buffer });
  const db = new SQL.Database(gkBytes);
  try {
    const contentsRes = db.exec('SELECT table_name FROM gpkg_contents ORDER BY table_name');
    const tableNames = (contentsRes[0]?.values ?? []).map((row) => String(row[0]));
    expect(tableNames).toEqual([
      'gk_befintliga_byggnader',
      'gk_fastighetsgranser',
      'gk_hojdkurvor',
      'gk_ovrigt',
      'gk_vagmittlinjer',
    ]);
    expect(tableNames.includes('planomrade')).toBe(false);

    const countOf = (tbl: string): number => {
      const r = db.exec(`SELECT COUNT(*) FROM "${tbl}"`);
      return Number(r[0]?.values[0]?.[0] ?? 0);
    };
    expect(countOf('gk_befintliga_byggnader')).toBe(2);
    expect(countOf('gk_fastighetsgranser')).toBe(2);
    expect(countOf('gk_hojdkurvor')).toBe(2);
    expect(countOf('gk_vagmittlinjer')).toBe(3);
    expect(countOf('gk_ovrigt')).toBe(4);
  } finally {
    db.close();
  }

  // 5. Reload page and verify IndexedDB grundkarta_cache persistence across reload
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  const cachedRecord = await page.evaluate(
    () =>
      new Promise<{
        fileName: string | null;
        byteLength: number;
        layerKeys: string[];
      } | null>((resolve, reject) => {
        const req = indexedDB.open('keyval-store');
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
        req.onsuccess = () => {
          const idb = req.result;
          const tx = idb.transaction('keyval', 'readonly');
          const store = tx.objectStore('keyval');
          const getReq = store.get('grundkarta_cache');
          getReq.onerror = () => reject(getReq.error ?? new Error('IndexedDB get failed'));
          getReq.onsuccess = () => {
            const val = getReq.result as
              | {
                  fileName?: string | null;
                  grundkartaGpkgBytes?: Uint8Array;
                  layerVisibility?: Record<string, boolean>;
                }
              | undefined;
            idb.close();
            if (!val) {
              resolve(null);
              return;
            }
            resolve({
              fileName: val.fileName ?? null,
              byteLength: val.grundkartaGpkgBytes?.byteLength ?? 0,
              layerKeys: Object.keys(val.layerVisibility ?? {}),
            });
          };
        };
      }),
  );

  expect(cachedRecord).not.toBeNull();
  expect(cachedRecord?.fileName).toBe('test_grundkarta.gpkg');
  expect(cachedRecord?.byteLength).toBeGreaterThan(1024);
  expect(cachedRecord?.layerKeys).toContain('gk_befintliga_byggnader');
  expect(cachedRecord?.layerKeys).toContain('gk_fastighetsgranser');
  expect(cachedRecord?.layerKeys).toContain('gk_hojdkurvor');
  expect(cachedRecord?.layerKeys).toContain('gk_vagmittlinjer');

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
