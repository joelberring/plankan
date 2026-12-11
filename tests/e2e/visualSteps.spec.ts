import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const BASELINES_DIR = path.join(__dirname, 'baselines');

const MAX_DIFF_RATIO = 0.015; // 1.5%

async function settleFrames(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

async function checkVisualBaseline(
  page: Page,
  name: string,
  testInfo: TestInfo,
): Promise<void> {
  await settleFrames(page);
  const actualBuf = await page.screenshot();
  const baselinePath = path.join(BASELINES_DIR, `${name}.png`);
  const updateMode = process.env.UPDATE_VISUAL_BASELINES === '1';

  if (updateMode || !fs.existsSync(baselinePath)) {
    fs.mkdirSync(BASELINES_DIR, { recursive: true });
    fs.writeFileSync(baselinePath, actualBuf);
    testInfo.annotations.push({
      type: 'visual-baseline',
      description: updateMode ? `Updated baseline ${name}.png` : `Created baseline ${name}.png`,
    });
    return;
  }

  const actualPng = PNG.sync.read(actualBuf);
  const basePng = PNG.sync.read(fs.readFileSync(baselinePath));

  expect(
    actualPng.width,
    `${name}: width mismatch (${actualPng.width} vs ${basePng.width})`,
  ).toBe(basePng.width);
  expect(
    actualPng.height,
    `${name}: height mismatch (${actualPng.height} vs ${basePng.height})`,
  ).toBe(basePng.height);

  const diffPng = new PNG({ width: basePng.width, height: basePng.height });
  const diffPixels = pixelmatch(
    actualPng.data,
    basePng.data,
    diffPng.data,
    basePng.width,
    basePng.height,
    { threshold: 0.12 },
  );
  const totalPixels = basePng.width * basePng.height;
  const diffRatio = diffPixels / totalPixels;

  if (diffRatio > MAX_DIFF_RATIO) {
    const diffOut = testInfo.outputPath(`${name}-diff.png`);
    const actualOut = testInfo.outputPath(`${name}-actual.png`);
    fs.writeFileSync(diffOut, PNG.sync.write(diffPng));
    fs.writeFileSync(actualOut, actualBuf);
  }

  expect(
    diffRatio,
    `${name} visual regression: ${(diffRatio * 100).toFixed(3)}% (${diffPixels}/${totalPixels} px) > 1.5%`,
  ).toBeLessThanOrEqual(MAX_DIFF_RATIO);
}

test('Visual regression: Startvy, Steps 1-5 (1440x900) & narrow viewport (1100x800)', async ({
  context,
  page,
}, testInfo) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  expect(fs.existsSync(DEMO_PLAN_GPKG), 'fixtures/demo/demo_kvarter.gpkg must exist').toBe(true);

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
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await settleFrames(page);

  // 1. Startvy at 1440x900
  await expect(page.getByTestId('start-view')).toBeVisible();
  await checkVisualBaseline(page, 'startvy_1440x900', testInfo);

  // 2. Open demo_kvarter.gpkg -> Step 1 Underlag (1440x900)
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('start-open-gpkg-btn').click(),
  ]);
  await fileChooser.setFiles(DEMO_PLAN_GPKG);
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  await expect(page.getByTestId('map-canvas')).toBeVisible();
  await expect(page.getByTestId('open-grundkarta-btn')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
        return c?.dataset.scale ?? '';
      }),
    )
    .not.toBe('');
  await checkVisualBaseline(page, 'step1_underlag_1440x900', testInfo);

  // 2b. Step 2 Teckenförklaring (1440x900)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="2"]').click();
  await expect(page.getByTestId('legend-catalog-browser')).toBeVisible();
  await expect(page.getByTestId('plan-legend-panel')).toBeVisible();
  await checkVisualBaseline(page, 'step2_teckenforklaring_1440x900', testInfo);

  // 3. Step 3 Rita plan (1440x900)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
  await expect(page.getByTestId('cad-tool-rail')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
        return c?.dataset.scale ?? '';
      }),
    )
    .not.toBe('');
  await checkVisualBaseline(page, 'step2_rita_1440x900', testInfo);

  // 4. Step 4 Granska (1440x900)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
  await expect(page.getByTestId('validation-traffic-light')).toBeVisible();
  await expect(page.getByTestId('granska-map-canvas')).toBeVisible();
  await checkVisualBaseline(page, 'step3_granska_1440x900', testInfo);

  // 5. Step 5 Blad (1440x900)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
  await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();
  await checkVisualBaseline(page, 'step4_blad_1440x900', testInfo);

  // 6. Step 6 Leverera (1440x900)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();
  await expect(page.getByTestId('step5-readiness-card')).toBeVisible();
  await checkVisualBaseline(page, 'step5_leverera_1440x900', testInfo);

  // 7. Narrow viewport (1100x800) on Step 3 Rita plan
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(page.getByTestId('cad-tool-rail')).toBeVisible();
  const headerOverflow = await page.evaluate(() => {
    const h = document.querySelector<HTMLElement>('.pv-header');
    return h ? h.scrollWidth > h.clientWidth : true;
  });
  expect(headerOverflow, 'Header must not overflow horizontally at 1100px').toBe(false);
  await checkVisualBaseline(page, 'narrow_1100x800', testInfo);

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
