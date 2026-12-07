import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const FIXTURE_DXF_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_stockholm.dxf');

async function setupOfflineRouting(
  context: BrowserContext,
  failedRequests: string[],
): Promise<void> {
  await context.route('**', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    failedRequests.push(u);
    return route.abort();
  });
}

test.describe('Startvy E2E', () => {
  test('start-view is visible initially and disappears when a new plan is created via start-new-plan-btn', async ({
    context,
    page,
  }) => {
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    const failedRequests: string[] = [];
    const pageErrors: string[] = [];
    await setupOfflineRouting(context, failedRequests);
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    const startView = page.getByTestId('start-view');
    await expect(startView).toBeVisible();
    await expect(page.getByTestId('start-new-plan-btn')).toBeVisible();
    await expect(page.getByTestId('start-open-gpkg-btn')).toBeVisible();
    await expect(page.getByTestId('start-open-grundkarta-btn')).toBeVisible();

    // Click "Ny plan" from start view -> opens kommun dialog -> confirm -> Step 2 active
    await page.getByTestId('start-new-plan-btn').click();
    const kommunDialog = page.getByTestId('kommun-dialog');
    await expect(kommunDialog).toBeVisible();
    await page.getByTestId('kommun-select').selectOption('0180');
    await page.getByTestId('new-plan-crs-select').selectOption('EPSG:3011');
    await page.getByTestId('kommun-confirm-btn').click();
    await expect(kommunDialog).toHaveCount(0);
    await expect(page.getByTestId('cad-tool-rail')).toBeVisible();

    // Return to Step 1 Underlag and confirm start-view stays hidden
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();
    await expect(startView).toHaveCount(0);

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('start-view disappears when opening a .gpkg plan via start-open-gpkg-btn', async ({
    context,
    page,
  }) => {
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    expect(fs.existsSync(DEMO_PLAN_GPKG), 'fixtures/demo/demo_kvarter.gpkg must exist').toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    const failedRequests: string[] = [];
    const pageErrors: string[] = [];
    await setupOfflineRouting(context, failedRequests);
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    const startView = page.getByTestId('start-view');
    await expect(startView).toBeVisible();

    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('start-open-gpkg-btn').click(),
    ]);
    await fileChooser.setFiles(DEMO_PLAN_GPKG);

    await expect(page.getByTestId('plan-layers-table')).toBeVisible();
    await expect(startView).toHaveCount(0);

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('start-view disappears when opening a .dxf grundkarta via start-open-grundkarta-btn', async ({
    context,
    page,
  }) => {
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    expect(fs.existsSync(FIXTURE_DXF_PATH), 'fixtures/demo/test_stockholm.dxf must exist').toBe(
      true,
    );
    await page.setViewportSize({ width: 1440, height: 900 });

    const failedRequests: string[] = [];
    const pageErrors: string[] = [];
    await setupOfflineRouting(context, failedRequests);
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    const startView = page.getByTestId('start-view');
    await expect(startView).toBeVisible();

    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('start-open-grundkarta-btn').click(),
    ]);
    await fileChooser.setFiles(FIXTURE_DXF_PATH);

    await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible({ timeout: 20_000 });
    await expect(startView).toHaveCount(0);

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
