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

    // Click "Ny plan" from start view -> opens kommun dialog -> default "Tom plan" + "Lägg in underlagsfiler först" -> Step 1 Underlag
    await page.getByTestId('start-new-plan-btn').click();
    const kommunDialog = page.getByTestId('kommun-dialog');
    await expect(kommunDialog).toBeVisible();
    await expect(page.getByTestId('new-plan-start-underlag')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('new-plan-start-rita')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('kommun-select').selectOption('0180');
    await page.getByTestId('new-plan-crs-select').selectOption('EPSG:3011');
    await page.screenshot({ path: 'test-results/startvy_new_plan_mode.png' });
    await page.getByTestId('kommun-confirm-btn').click();
    await expect(kommunDialog).toHaveCount(0);
    await expect(startView).toHaveCount(0);
    const detailToggle = page.getByTestId('underlag-detail-toggle');
    await expect(detailToggle).toHaveAttribute('aria-expanded', 'false');
    await detailToggle.click();
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();
    await expect(page.getByTestId('open-grundkarta-btn')).toBeVisible();
    await expect(page.getByTestId('open-grundkarta-input')).toBeAttached();

    // Next step Teckenförklaring is also directly reachable
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="2"]').click();
    await expect(page.getByTestId('legend-catalog-browser')).toBeVisible();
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

    await expect(startView).toHaveCount(0);
    await page.getByTestId('underlag-detail-toggle').click();
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();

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

    await expect(startView).toHaveCount(0, { timeout: 20_000 });
    await page.getByTestId('underlag-detail-toggle').click();
    await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible({ timeout: 20_000 });

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('empty new plan auto-centers and renders grundkarta geometry after DXF import', async ({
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

    // 1. Create an empty new plan (0180 / EPSG:3011) -> starts directly in Step 1 Underlag (no need to back up!)
    await page.getByTestId('start-new-plan-btn').click();
    await page.getByTestId('kommun-select').selectOption('0180');
    await page.getByTestId('new-plan-crs-select').selectOption('EPSG:3011');
    await page.getByTestId('kommun-confirm-btn').click();
    await expect(page.getByTestId('start-view')).toHaveCount(0);
    await page.getByTestId('underlag-detail-toggle').click();
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();

    // 2. Import fixtures/demo/test_stockholm.dxf directly on Step 1 via unified open-grundkarta-btn
    const [dxfChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('open-grundkarta-btn').click(),
    ]);
    await dxfChooser.setFiles(FIXTURE_DXF_PATH);
    await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(400);

    // 3. Verify geometry rendered on canvas and center/scale updated away from empty default
    const stats = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="map-canvas"]') as HTMLCanvasElement | null;
      if (!canvas) return { darkPixels: 0, width: 0, height: 0, coordsText: '' };
      const ctx = canvas.getContext('2d');
      const data = ctx?.getImageData(0, 0, canvas.width, canvas.height).data ?? new Uint8ClampedArray();
      let darkPixels = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 0 && (data[i] < 220 || data[i + 1] < 220 || data[i + 2] < 220)) {
          darkPixels += 1;
        }
      }
      return {
        darkPixels,
        width: canvas.width,
        height: canvas.height,
        coordsText: document.querySelector('[data-testid="status-coords"]')?.textContent ?? '',
      };
    });

    expect(stats.darkPixels).toBeGreaterThan(500);
    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('desktop menus collapse and expand (right panel, detail drawer, and section cards)', async ({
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

    // Open demo plan so right panel cards + detail drawer + map canvas are visible
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('start-open-gpkg-btn').click(),
    ]);
    await fileChooser.setFiles(DEMO_PLAN_GPKG);
    await expect(page.getByTestId('start-view')).toHaveCount(0);

    const canvas = page.getByTestId('map-canvas');
    const panel = page.locator('.pv-panel');
    const detail = page.getByTestId('underlag-detail');
    const panelToggle = page.getByTestId('panel-toggle-btn');
    const detailToggle = page.getByTestId('underlag-detail-toggle');
    const sectionToggle = page.getByTestId('section-toggle-step1:actions');

    await expect(panelToggle).toBeVisible();
    await expect(panel).toBeVisible();
    // Detail drawer starts collapsed by default; expand it to inspect contents & toggle round-trip
    await expect(detailToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(detail).toBeHidden();
    await detailToggle.click();
    await expect(detailToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(detail).toBeVisible();
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();

    // Collapse and re-expand an individual card section
    await expect(page.getByTestId('new-plan-btn')).toBeVisible();
    await sectionToggle.click();
    await expect(sectionToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('new-plan-btn')).toBeHidden();
    await sectionToggle.click();
    await expect(sectionToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('new-plan-btn')).toBeVisible();

    const beforeBox = await canvas.boundingBox();
    const beforePanelBox = await panel.boundingBox();
    const beforeDetailBox = await detail.boundingBox();
    expect(beforeBox).not.toBeNull();
    expect(beforePanelBox).not.toBeNull();
    expect(beforeDetailBox).not.toBeNull();
    expect(beforeBox!.width).toBeGreaterThanOrEqual(1400);
    expect(beforeBox!.height).toBeGreaterThanOrEqual(850);
    expect(beforePanelBox!.width).toBeGreaterThan(250);
    expect(beforeDetailBox!.height).toBeGreaterThan(120);

    // Collapse right panel -> frees > 250 px horizontal unobstructed map area
    await panelToggle.click();
    await expect(panelToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();

    // Collapse bottom detail drawer -> frees > 120 px vertical unobstructed map area
    await detailToggle.click();
    await expect(detailToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(detail).toBeHidden();

    await page.waitForTimeout(200);
    const collapsedBox = await canvas.boundingBox();
    expect(collapsedBox).not.toBeNull();
    expect(collapsedBox!.width).toBeGreaterThanOrEqual(1400);
    expect(collapsedBox!.height).toBeGreaterThanOrEqual(850);

    // Verify the freed map areas behind the collapsed overlays hit map-canvas directly
    const panelHitTestId = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-testid') ?? null,
      {
        x: beforePanelBox!.x + beforePanelBox!.width * 0.5,
        y: beforePanelBox!.y + beforePanelBox!.height * 0.5,
      },
    );
    expect(panelHitTestId).toBe('map-canvas');

    const detailHitTestId = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-testid') ?? null,
      {
        x: beforeDetailBox!.x + beforeDetailBox!.width * 0.5,
        y: beforeDetailBox!.y + beforeDetailBox!.height * 0.5,
      },
    );
    expect(detailHitTestId).toBe('map-canvas');

    // Restore both
    await panelToggle.click();
    await detailToggle.click();
    await expect(panel).toBeVisible();
    await expect(detail).toBeVisible();

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Startvy quick-template chips open kommun-dialog with template pre-selected and no pre-selected kommun or CRS', async ({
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

    for (const tplId of ['bostadskvarter_gata', 'blandstad_bc', 'skola_park'] as const) {
      const chip = page.getByTestId(`start-template-chip-${tplId}`);
      await expect(chip).toBeVisible();
      await chip.click();

      const dialog = page.getByTestId('kommun-dialog');
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId(`new-plan-template-${tplId}`)).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByTestId(`new-plan-template-${tplId}`)).toHaveClass(/is-selected/);
      await expect(page.getByTestId('kommun-select')).toHaveValue('');
      await expect(page.getByTestId('new-plan-crs-select')).toHaveValue('');
      await expect(page.getByTestId('kommun-confirm-btn')).toBeDisabled();

      await page.getByTestId('kommun-cancel-btn').click();
      await expect(dialog).toHaveCount(0);
    }

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('new empty plan allows choosing "Börja rita / skissa direkt" -> Step 3 Rita plan + Underlag shortcut', async ({
    context,
    page,
  }) => {
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });

    const failedRequests: string[] = [];
    const pageErrors: string[] = [];
    await setupOfflineRouting(context, failedRequests);
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    await page.getByTestId('start-new-plan-btn').click();
    await expect(page.getByTestId('new-plan-start-underlag')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('new-plan-start-rita').click();
    await expect(page.getByTestId('new-plan-start-rita')).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('kommun-select').selectOption('0180');
    await page.getByTestId('kommun-confirm-btn').click();

    await expect(page.getByTestId('map-canvas')).toBeVisible();
    await expect(page.getByTestId('rita-open-underlag-btn')).toBeVisible();
    await page.getByTestId('rita-open-underlag-btn').click();
    await page.getByTestId('underlag-detail-toggle').click();
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
