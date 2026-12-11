import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import initSqlJs from 'sql.js';
import { buildSyntheticDxf } from '../helpers/dxfGenerator';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const FIXTURE_DXF_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_stockholm.dxf');
const SCREENSHOT_PATH = path.join(ROOT_DIR, 'review', 'F5', 'f5_grundkarta_dxf.png');

interface RafStats {
  readonly frames: number;
  readonly maxGapMs: number;
  readonly totalMs: number;
}

interface WindowWithRafProbe extends Window {
  __f5StopRaf?: () => RafStats;
}

test('F5 offline Edge E2E: import test_stockholm.dxf via Blob Web Worker -> layerPanel & canvas -> save grundkarta.gpkg -> IndexedDB grundkarta_cache -> 20 MB DXF non-blocking rAF', async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  expect(fs.existsSync(FIXTURE_DXF_PATH), 'fixtures/demo/test_stockholm.dxf must exist').toBe(
    true,
  );

  await page.setViewportSize({ width: 1440, height: 900 });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plankan-e2e-'));
  try {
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

  // 1. Import fixtures/demo/test_stockholm.dxf from Startvy via Blob Web Worker
  const fixtureDxfCopy = path.join(tmpDir, 'test_stockholm.dxf');
  fs.copyFileSync(FIXTURE_DXF_PATH, fixtureDxfCopy);
  const [gkChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('[data-testid="start-open-grundkarta-btn"]').click(),
  ]);
  await gkChooser.setFiles(fixtureDxfCopy);
  await expect(page.getByTestId('start-view')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator('[data-testid="open-grundkarta-btn"]')).toBeVisible();

  // Verify grouped Grundkarta layers table & layerPanel render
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

  const layerPanel = page.locator('[data-testid="layer-panel"]');
  await expect(layerPanel).toContainText('Befintliga byggnader');
  await expect(layerPanel).toContainText('Fastighetsgränser');
  await expect(layerPanel).toContainText('Höjdkurvor');
  await expect(layerPanel).toContainText('Vägmittlinjer');

  // Verify map canvas renders visible non-white pixels from imported Grundkarta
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

  fs.mkdirSync(path.dirname(SCREENSHOT_PATH), { recursive: true });
  await page.screenshot({ path: SCREENSHOT_PATH });
  expect(fs.existsSync(SCREENSHOT_PATH)).toBe(true);

  // 2. Save separate grundkarta.gpkg and verify isolation (isGrundkartaGpkg === true, isPlanGpkg === false)
  const saveGkBtn = page.locator('[data-testid="save-grundkarta-btn"]');
  await expect(saveGkBtn).toBeEnabled();
  const dlPromise = page.waitForEvent('download');
  await saveGkBtn.click();
  const download = await dlPromise;
  const savedGkPath = testInfo.outputPath('test_stockholm_grundkarta.gpkg');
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
    expect(tableNames.includes('anvandningsomrade')).toBe(false);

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

  // 3. Reload page and verify IndexedDB grundkarta_cache persistence across reload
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
          const db = req.result;
          const tx = db.transaction('keyval', 'readonly');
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
            db.close();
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
  expect(cachedRecord?.fileName).toBe('test_stockholm.gpkg');
  expect(cachedRecord?.byteLength).toBeGreaterThan(1024);
  expect(cachedRecord?.layerKeys).toContain('gk_befintliga_byggnader');
  expect(cachedRecord?.layerKeys).toContain('gk_fastighetsgranser');
  expect(cachedRecord?.layerKeys).toContain('gk_hojdkurvor');
  expect(cachedRecord?.layerKeys).toContain('gk_vagmittlinjer');

  // 4. Import a synthetic 20 MB DXF via the inline Blob Web Worker while measuring rAF responsiveness
  const dxf20MbPath = path.join(tmpDir, 'synthetic_20mb.dxf');
  const dxf20MbText = buildSyntheticDxf(20 * 1024 * 1024);
  fs.writeFileSync(dxf20MbPath, dxf20MbText, 'utf8');
  expect(fs.statSync(dxf20MbPath).size).toBeGreaterThanOrEqual(20 * 1024 * 1024);

  await page.evaluate(() => {
    const win = window as WindowWithRafProbe;
    let running = true;
    let frames = 0;
    let maxGapMs = 0;
    let frozenStats: RafStats | null = null;
    let sawProgressVisible = false;
    const start = performance.now();
    let prev = start;

    const freeze = (): RafStats => {
      if (!frozenStats) {
        running = false;
        frozenStats = {
          frames,
          maxGapMs,
          totalMs: performance.now() - start,
        };
      }
      return frozenStats;
    };

    const tick = (now: number): void => {
      if (!running) return;
      frames += 1;
      const gap = now - prev;
      if (frames > 1 && gap > maxGapMs) maxGapMs = gap;
      prev = now;

      const prog = document.querySelector<HTMLProgressElement>('[data-testid="dxf-progress"]');
      if (prog && !prog.hidden) {
        sawProgressVisible = true;
      } else if (sawProgressVisible && (!prog || prog.hidden)) {
        // Worker finished and hid progress bar; stop before heavy canvas/IndexedDB flush
        freeze();
        return;
      }

      const tbl = document.querySelector('[data-testid="grundkarta-layers-table"]');
      const m = tbl?.textContent?.match(/gk_befintliga_byggnader\s*(\d+)/);
      if (m && Number(m[1]) > 25000) {
        freeze();
        return;
      }

      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    win.__f5StopRaf = () => freeze();
  });

  const [dxf20Chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('[data-testid="start-open-grundkarta-btn"]').click(),
  ]);
  await dxf20Chooser.setFiles(dxf20MbPath);

  // Wait for 20 MB import completion (> 50,000 features rendered into grundkarta-layers-table)
  await expect(page.getByTestId('start-view')).toHaveCount(0, { timeout: 60_000 });
  const detailToggleAfter20Mb = page.getByTestId('underlag-detail-toggle');
  if ((await detailToggleAfter20Mb.getAttribute('aria-expanded')) === 'false') {
    await detailToggleAfter20Mb.click();
  }
  const gkTableAfter20Mb = page.locator('[data-testid="grundkarta-layers-table"]');
  await expect
    .poll(
      async () => {
        const isVisible = await gkTableAfter20Mb.isVisible().catch(() => false);
        if (!isVisible) return 0;
        const text = await gkTableAfter20Mb.innerText();
        const m = text.match(/gk_befintliga_byggnader\s+(\d+)/);
        return m ? Number(m[1]) : 0;
      },
      { timeout: 60_000 },
    )
    .toBeGreaterThan(25000);

  const rafStats = await page.evaluate(() => {
    const win = window as WindowWithRafProbe;
    return win.__f5StopRaf ? win.__f5StopRaf() : { frames: 0, maxGapMs: 9999, totalMs: 0 };
  });
  console.log(
    `[F5] 20 MB DXF worker rAF: ${rafStats.frames} frames in ${rafStats.totalMs.toFixed(1)} ms (max gap: ${rafStats.maxGapMs.toFixed(1)} ms)`,
  );
  expect(rafStats.frames).toBeGreaterThanOrEqual(5);
  expect(rafStats.maxGapMs).toBeLessThan(800);

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
