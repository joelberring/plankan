import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');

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

async function worldToCanvasClient(
  page: Page,
  worldE: number,
  worldN: number,
): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ wE, wN }) => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
      if (!c) throw new Error('map-canvas not found');
      const r = c.getBoundingClientRect();
      const cE = Number(c.dataset.centerE);
      const cN = Number(c.dataset.centerN);
      const scale = Number(c.dataset.scale);
      const pxPerMm = 96.0 / 25.4;
      const mmPerM = 1000.0 / scale;
      return {
        x: r.left + r.width / 2 + (wE - cE) * mmPerM * pxPerMm,
        y: r.top + r.height / 2 - (wN - cN) * mmPerM * pxPerMm,
      };
    },
    { wE: worldE, wN: worldN },
  );
}

function parseSwTimeMs(raw: string): number {
  const m = /(\d+):(\d+),(\d+)/.exec(raw.trim());
  if (!m) throw new Error(`Invalid Swedish challenge time: ${raw}`);
  const mins = Number.parseInt(m[1], 10);
  const secs = Number.parseInt(m[2], 10);
  const tenths = Number.parseInt(m[3], 10);
  return (mins * 60 + secs) * 1000 + tenths * 100;
}

test.describe('Taras utmaning E2E', () => {
  test('full 6-step playthrough from start view ends with Tara #1 and restores start view', async ({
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

    // 0. Start view -> open Taras utmaning intro modal -> start clock
    await expect(page.getByTestId('start-view')).toBeVisible();
    await page.getByTestId('start-tara-challenge-btn').click();
    await expect(page.getByTestId('tara-intro-modal')).toBeVisible();
    await page.getByTestId('tara-start-btn').click();

    await expect(page.getByTestId('tara-hud-bar')).toBeVisible();
    await expect(page.getByTestId('tara-timer')).toBeVisible();

    // 1. Step 2 Teckenförklaring: starter legend + nockhöjd 16,5 m
    await page.getByTestId('legend-add-defaults-btn').click();
    await page.getByTestId('legend-catalog-search').fill('nockhöjd');
    await page.getByTestId('legend-add-DP_KM_Eg_Hojd_HogstaHojd_Nockhojd').click();
    await page.locator('[data-testid="legend-param-form"] input[type="text"]').first().fill('16,5');
    await page.getByTestId('legend-confirm-add').click();

    await expect(page.getByTestId('tara-pip-legend')).toHaveClass(/is-done/);
    await expect(page.getByTestId('tara-jump-step-btn')).toBeVisible();

    // Jump to Step 3 Rita plan
    await page.getByTestId('tara-jump-step-btn').click();
    await expect(page.getByTestId('cad-tool-rail')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.scale ?? '',
        ),
      )
      .not.toBe('');

    const legendItemByTitle = (title: string) =>
      page.locator('[data-testid^="rita-legend-item-"]').filter({
        has: page.locator('strong', { hasText: new RegExp(`^${title}$`) }),
      });

    // 2. Stamp B & PARK in 1 click each
    await legendItemByTitle('B').first().click();
    const resPt = await worldToCanvasClient(page, 142387, 6582404);
    await page.mouse.click(resPt.x, resPt.y);

    await legendItemByTitle('PARK').first().click();
    const parkPt = await worldToCanvasClient(page, 142426, 6582400);
    await page.mouse.click(parkPt.x, parkPt.y);

    await expect(page.getByTestId('tara-pip-uses')).toHaveClass(/is-done/);

    // 3. Stack Prickmark (setback strip) & h₁ (buildable zone)
    await legendItemByTitle('Prickmark').first().click();
    const setbackPt = await worldToCanvasClient(page, 142387, 6582388);
    await page.mouse.click(setbackPt.x, setbackPt.y);

    await legendItemByTitle('h₁').first().click();
    const buildPt = await worldToCanvasClient(page, 142387, 6582404);
    await page.mouse.click(buildPt.x, buildPt.y);

    await expect(page.getByTestId('tara-pip-properties')).toHaveClass(/is-done/);

    // 4. Create plan boundary in 1 click
    await page.getByTestId('create-planomrade-from-uses-btn').click();
    await expect(page.getByTestId('tara-pip-boundary')).toHaveClass(/is-done/);

    // 5. Jump to 4 Granska -> verifies 0 errors
    await page.getByTestId('tara-jump-step-btn').click();
    await expect(page.getByTestId('tara-pip-validate')).toHaveClass(/is-done/);

    // 6. Jump to 5 Blad -> finish modal opens automatically
    await page.getByTestId('tara-jump-step-btn').click();
    const finishModal = page.getByTestId('tara-finish-modal');
    await expect(finishModal).toBeVisible();

    const playerRaw = (await page.getByTestId('tara-finish-player-time').textContent()) ?? '';
    const taraRaw = (await page.getByTestId('tara-finish-tara-time').textContent()) ?? '';
    expect(parseSwTimeMs(taraRaw)).toBeLessThan(parseSwTimeMs(playerRaw));

    const firstRowText =
      (await page.locator('[data-testid="tara-leaderboard"] tbody tr').first().textContent()) ?? '';
    expect(firstRowText).toContain('Tara');

    // Rename player on leaderboard
    await page.getByTestId('tara-player-name-input').fill('Testkollega');
    await page.getByTestId('tara-save-name-btn').click();
    await expect(page.getByTestId('tara-leaderboard')).toContainText('Testkollega');

    // Exit and restore original start view
    await page.getByTestId('tara-close-restore-btn').click();
    await expect(page.getByTestId('tara-finish-modal')).toHaveCount(0);
    await expect(page.getByTestId('tara-hud-bar')).toHaveCount(0);
    await expect(page.getByTestId('start-view')).toBeVisible();

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('launches from Help (?) modal over an open plan and restores the original plan on exit', async ({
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

    // Open demo_kvarter.gpkg first
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('start-open-gpkg-btn').click(),
    ]);
    await fileChooser.setFiles(DEMO_PLAN_GPKG);
    await expect(page.getByTestId('start-view')).toHaveCount(0);
    await page.getByTestId('underlag-detail-toggle').click();
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();

    // Open Help (?) modal and start Taras utmaning
    await page.getByTestId('help-btn').click();
    await expect(page.getByTestId('help-modal')).toBeVisible();
    await page.getByTestId('help-tara-challenge-btn').click();

    const introModal = page.getByTestId('tara-intro-modal');
    await expect(introModal).toBeVisible();
    await expect(introModal).toContainText('pausas');
    await page.getByTestId('tara-start-btn').click();

    await expect(page.getByTestId('tara-hud-bar')).toBeVisible();
    await expect(page.getByTestId('legend-catalog-browser')).toBeVisible();

    // Exit immediately and confirm demo_kvarter.gpkg is restored
    await page.getByTestId('tara-exit-btn').click();
    await expect(page.getByTestId('tara-hud-bar')).toHaveCount(0);
    await expect(page.getByTestId('start-view')).toHaveCount(0);
    await expect(page.getByTestId('plan-layers-table')).toBeVisible();
    await expect(page.getByTestId('underlag-detail')).toContainText('demo_kvarter.gpkg');

    expect(failedRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
