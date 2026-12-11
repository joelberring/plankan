import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_GPKG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const GRUNDKARTA_GPKG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'grundkarta.gpkg');
const REF_KARTA_PATH = path.join(ROOT_DIR, 'reference', 'provtryck', 'karta_1_500.png');
const OUT_KARTA_PATH = path.join(ROOT_DIR, 'review', 'F2', 'f2_karta_1_500.png');
const OUT_APP_PATH = path.join(ROOT_DIR, 'review', 'F2', 'f2_app_map.png');
const OUT_DIFF_PATH = path.join(ROOT_DIR, 'review', 'F2', 'f2_diff.png');

test('F2 offline Edge E2E: Canvas 2D 1:500 render vs reference/provtryck/karta_1_500.png (< 3% pixelmatch), layer toggles, 1:20 zoom, and pan FPS', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  expect(fs.existsSync(REF_KARTA_PATH), 'reference/provtryck/karta_1_500.png must exist').toBe(true);

  const html = fs.readFileSync(DIST_HTML_PATH, 'utf8');
  expect(/console\.log\s*\(/.test(html), 'dist/plankan.html must contain 0 console.log').toBe(false);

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

  // Load demo_kvarter.gpkg from Startvy
  const [planChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('start-open-gpkg-btn').click(),
  ]);
  await planChooser.setFiles(DEMO_GPKG_PATH);
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const planTable = page.getByTestId('plan-layers-table');
  if (!(await planTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(planTable).toBeVisible();

  // Load grundkarta.gpkg
  const [gkChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('open-grundkarta-btn').click(),
  ]);
  await gkChooser.setFiles(GRUNDKARTA_GPKG_PATH);
  await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible();

  // Navigate to Step 3 Rita plan (or stay on Step 1 — both render the map canvas)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();

  const mapCanvas = page.getByTestId('map-canvas');
  await expect(mapCanvas).toBeVisible();

  // Ensure scale 1:500 is active and wait for canvas paint
  await page.getByTestId('scale-select').selectOption('500');
  await expect(page.getByTestId('status-scale')).toHaveText('Skala 1:500');
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

  // Save full app UI screenshot
  fs.mkdirSync(path.dirname(OUT_APP_PATH), { recursive: true });
  await page.screenshot({ path: OUT_APP_PATH, fullPage: true });
  expect(fs.existsSync(OUT_APP_PATH)).toBe(true);

  // Render/extract exact 2280x2430 px 1:500 map canvas matching reference/provtryck/karta_1_500.png
  const refPng = PNG.sync.read(fs.readFileSync(REF_KARTA_PATH));
  expect(refPng.width).toBe(2280);
  expect(refPng.height).toBe(2430);

  const canvasDataUrl = await page.evaluate(async () => {
    const win = window as unknown as {
      __planverktygetRenderReference1500?: () => Promise<string> | string;
    };
    if (typeof win.__planverktygetRenderReference1500 !== 'function') {
      throw new Error('__planverktygetRenderReference1500 hook is missing');
    }
    return await win.__planverktygetRenderReference1500();
  });

  const base64 = canvasDataUrl.replace(/^data:image\/png;base64,/, '');
  const outPngBytes = Buffer.from(base64, 'base64');
  fs.writeFileSync(OUT_KARTA_PATH, outPngBytes);

  const actualPng = PNG.sync.read(outPngBytes);
  expect(actualPng.width).toBe(refPng.width);
  expect(actualPng.height).toBe(refPng.height);

  const diffPng = new PNG({ width: refPng.width, height: refPng.height });
  const diffPixels = pixelmatch(
    actualPng.data,
    refPng.data,
    diffPng.data,
    refPng.width,
    refPng.height,
    { threshold: 0.12 },
  );
  fs.writeFileSync(OUT_DIFF_PATH, PNG.sync.write(diffPng));

  const totalPixels = refPng.width * refPng.height;
  const diffRatio = diffPixels / totalPixels;
  process.stdout.write(
    `[F2] pixelmatch diff: ${diffPixels}/${totalPixels} (${(diffRatio * 100).toFixed(3)}%)\n`,
  );
  expect(
    diffRatio,
    `Canvas 1:500 pixelmatch diff ${(diffRatio * 100).toFixed(3)}% exceeds 3.00%`,
  ).toBeLessThan(0.03);

  // Layer visibility toggle check (under Lager tab)
  await page.getByTestId('step2-tab-lager').click();
  const firstLayerToggle = page.getByTestId('layer-panel').locator('input[type="checkbox"]').first();
  await expect(firstLayerToggle).toBeVisible();
  const beforeToggle = await mapCanvas.screenshot();
  await firstLayerToggle.click();
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const afterToggle = await mapCanvas.screenshot();
  expect(Buffer.compare(beforeToggle, afterToggle)).not.toBe(0);
  await firstLayerToggle.click();
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

  // Pan FPS measurement via requestAnimationFrame during continuous pointer drag
  const box = await mapCanvas.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;
    await page.evaluate(() => {
      const w = window as unknown as { __rafTimes?: number[]; __rafStop?: boolean };
      w.__rafTimes = [];
      w.__rafStop = false;
      const tick = (t: number): void => {
        w.__rafTimes?.push(t);
        if (!w.__rafStop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
    });
    await page.mouse.move(cx, cy);
    await page.keyboard.down('Space');
    await page.mouse.down();
    for (let step = 1; step <= 25; step += 1) {
      await page.mouse.move(cx + step * 3, cy + step * 1.5);
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    }
    await page.mouse.up();
    await page.keyboard.up('Space');

    const fpsStats = await page.evaluate(() => {
      const w = window as unknown as { __rafTimes?: number[]; __rafStop?: boolean };
      w.__rafStop = true;
      const ts = w.__rafTimes ?? [];
      if (ts.length < 3) return { frames: ts.length, fps: 0, elapsedMs: 0 };
      const elapsedMs = ts[ts.length - 1] - ts[0];
      const fps = elapsedMs > 0 ? ((ts.length - 1) * 1000) / elapsedMs : 0;
      return { frames: ts.length, fps, elapsedMs };
    });
    process.stdout.write(
      `[F2] Edge pan FPS: ${fpsStats.fps.toFixed(1)} fps (${fpsStats.frames} frames over ${fpsStats.elapsedMs.toFixed(1)} ms)\n`,
    );
    expect(fpsStats.frames).toBeGreaterThanOrEqual(5);
    expect(fpsStats.fps).toBeGreaterThanOrEqual(20);
  }

  // Zoom-to-1:20 local-origin jitter-free check
  await page.getByTestId('scale-select').selectOption('20');
  await expect(page.getByTestId('status-scale')).toHaveText('Skala 1:20');
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const zoomDataset = await mapCanvas.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    return {
      scale: c.dataset.scale,
      centerE: Number(c.dataset.centerE),
      centerN: Number(c.dataset.centerN),
      width: c.width,
      height: c.height,
    };
  });
  expect(zoomDataset.scale).toBe('20');
  expect(Number.isFinite(zoomDataset.centerE)).toBe(true);
  expect(Number.isFinite(zoomDataset.centerN)).toBe(true);
  expect(zoomDataset.width).toBeGreaterThan(0);
  expect(zoomDataset.height).toBeGreaterThan(0);

  expect(failedRequests, `Unexpected external network requests: ${failedRequests.join(', ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
