import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { isQgisPythonAvailable, pyInspectGpkg } from '../helpers/gpkgPyBridge';
import { createNewPlan } from './helpers/newPlan';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const REVIEW_DIR = path.join(ROOT_DIR, 'review', 'F4');
const STEP2_SCREENSHOT_PATH = path.join(REVIEW_DIR, 'f4_rita_step2.png');
const SCREENSHOT_PATH = path.join(REVIEW_DIR, 'f4_rita_och_granska.png');

const CSS_PX_PER_MM = 96.0 / 25.4;

async function submitNumericCmd(page: Page, cmd: string): Promise<void> {
  const input = page.locator('[data-testid="cad-command-input"]');
  await input.fill(cmd);
  await page.locator('[data-testid="cad-numeric-submit-btn"]').click();
}

async function clickWorldOnCanvas(page: Page, worldE: number, worldN: number): Promise<void> {
  const coords = await page.evaluate(
    ({ targetE, targetN, cssPxPerMm }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
      if (!canvas) throw new Error('map-canvas not found');
      const rect = canvas.getBoundingClientRect();
      const centerE = Number(canvas.dataset.centerE ?? '142400');
      const centerN = Number(canvas.dataset.centerN ?? '6582400');
      const scale = Number(canvas.dataset.scale ?? '500');
      const mmPerM = 1000.0 / Math.max(1, scale);
      const clientX = rect.left + rect.width * 0.5 + (targetE - centerE) * mmPerM * cssPxPerMm;
      const clientY = rect.top + rect.height * 0.5 - (targetN - centerN) * mmPerM * cssPxPerMm;
      return { clientX, clientY };
    },
    { targetE: worldE, targetN: worldN, cssPxPerMm: CSS_PX_PER_MM },
  );
  await page.mouse.click(coords.clientX, coords.clientY);
}

test('F4 offline Edge E2E: new plan -> draw plangräns -> Fyll yta B & GATA -> height + admin provision -> Granska 0 errors -> save .gpkg -> Python validate -> reopen', async ({
  context,
  page,
}, testInfo) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);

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

  // 1. Create a new empty plan -> opens Step 2 (Rita plan)
  await createNewPlan(page);
  await expect(page.locator('[data-testid="cad-tool-rail"]')).toBeVisible();
  await expect(page.locator('[data-testid="map-canvas"]')).toBeVisible();

  // Wait for first rAF paint so canvas dataset (centerE/centerN/scale) is populated
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
        return c?.dataset.scale ?? '';
      }),
    )
    .not.toBe('');

  // 2. Draw planomrade rectangle 60 m x 40 m (E 142370..142430, N 6582380..6582420)
  await page.locator('[data-testid="tool-rect_3click"]').click();
  await page.locator('[data-testid="cad-target-layer-select"]').selectOption('planomrade');
  await submitNumericCmd(page, 'N 6582380 E 142370');
  await submitNumericCmd(page, '60 < 0');
  await submitNumericCmd(page, '40 < 90');

  // Fit view to plan so the entire 60x40 m plan sits cleanly in viewport
  await page.locator('[data-testid="cad-fit-btn"]').click();
  await page.waitForTimeout(80);

  // 3. Draw dividing anvandningsgrans line at E = 142405 (N 6582380 -> 6582420)
  await page.locator('[data-testid="tool-anvandningsgrans"]').click();
  await submitNumericCmd(page, 'N 6582380 E 142405');
  await submitNumericCmd(page, '40 < 90');
  await page.locator('[data-testid="cad-finish-draft-btn"]').click();

  // 4. Fill West side with Fyll yta -> B (Bostäder)
  await page.locator('[data-testid="tool-magic_fill"]').click();
  await page.locator('[data-testid="cad-target-layer-select"]').selectOption('anvandningsomrade');
  await clickWorldOnCanvas(page, 142388, 6582400);
  await expect(page.locator('[data-testid="preset-use-B"]')).toBeVisible();
  await page.locator('[data-testid="preset-use-B"]').click();

  // 5. Fill East side with Fyll yta -> GATA
  await clickWorldOnCanvas(page, 142418, 6582400);
  await expect(page.locator('[data-testid="preset-use-GATA"]')).toBeVisible();
  await page.locator('[data-testid="preset-use-GATA"]').click();

  // 6. Draw egenskapsgrans box inside B (E 142375..142400, N 6582385..6582415) and fill with h₁ (16,5 m)
  await page.locator('[data-testid="tool-egenskapsgrans"]').click();
  await submitNumericCmd(page, 'N 6582385 E 142375');
  await submitNumericCmd(page, '25 < 0');
  await submitNumericCmd(page, '30 < 90');
  await submitNumericCmd(page, '25 < 180');
  await submitNumericCmd(page, '30 < 270');
  await page.locator('[data-testid="cad-finish-draft-btn"]').click();

  await page.locator('[data-testid="tool-magic_fill"]').click();
  await page.locator('[data-testid="cad-target-layer-select"]').selectOption('egenskapsomrade');
  await clickWorldOnCanvas(page, 142388, 6582400);

  await page.locator('[data-testid="catalog-type-filter"]').selectOption('Egenskapsbestämmelse');
  await page.locator('[data-testid="catalog-search-input"]').fill('nockhöjd');
  const hItem = page.locator('[data-testid="catalog-item-DP_KM_Eg_Hojd_HogstaHojd_Nockhojd"]');
  await expect(hItem).toBeVisible();
  await hItem.click();
  await page.locator('[data-testid^="placeholder-input-"]').first().fill('16,5');
  await expect(page.locator('[data-testid="placeholder-index-input"]')).toHaveValue('1');
  await page.locator('[data-testid="assign-provision-btn"]').click();

  // 7. Add plan-wide administrativ_bestammelse (galler_hela_planomradet = 1) & verify immediate Step 2 panel refresh
  await page.locator('[data-testid="add-planwide-admin-btn"]').click();
  await expect(page.locator('[data-testid="admin-provisions-section"] ul li')).toHaveCount(1);

  // Fill mandatory plan metadata in Step 2 panel
  await page.locator('[data-testid="meta-plannamn-input"]').fill('Kv. F4-Test');
  await page.locator('[data-testid="meta-kommunkod-input"]').fill('0380');
  await page.locator('[data-testid="meta-kommunnamn-input"]').fill('Uppsala');
  await page.locator('[data-testid="meta-diarienummer-input"]').fill('Dnr 2026-00001');
  await page.waitForTimeout(100);

  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  await page.screenshot({ path: STEP2_SCREENSHOT_PATH });
  expect(fs.existsSync(STEP2_SCREENSHOT_PATH)).toBe(true);

  // 8. Go to Step 4 (Granska) and verify 0 errors + green traffic light + 1-to-1 sync
  await page.locator('[data-step="4"]').click();
  const traffic = page.locator('[data-testid="validation-traffic-light"]');
  await expect(traffic).toBeVisible();
  const issueText = await page.locator('[data-testid="validation-issues-list"]').innerText();
  await expect(traffic, `Granska issues:\n${issueText}`).toHaveAttribute('data-status', 'green');
  await expect(traffic).toContainText('Fel: 0');
  await expect(traffic).toContainText('1-till-1-tabell: Överensstämmer');
  await expect(traffic).toContainText('Källa: Boverket, Planbestämmelsekatalogen');
  await page.waitForTimeout(100);

  await page.screenshot({ path: SCREENSHOT_PATH });
  expect(fs.existsSync(SCREENSHOT_PATH)).toBe(true);

  // 9. Go back to Step 3 (Rita plan) and Save .gpkg
  await page.locator('[data-step="3"]').click();
  await expect(page.locator('[data-testid="save-gpkg-btn"]')).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('[data-testid="save-gpkg-btn"]').click();
  const download = await downloadPromise;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plankan-e2e-'));
  try {
    const savedGpkgPath = path.join(tmpDir, 'f4_roundtrip_plan.gpkg');
    await download.saveAs(savedGpkgPath);
    expect(fs.statSync(savedGpkgPath).size).toBeGreaterThan(1024);

    // 10. Validate saved .gpkg via QGIS Python (read_features + validate_detaljplan)
    if (isQgisPythonAvailable()) {
      const pyCheck = pyInspectGpkg(savedGpkgPath);
      expect(pyCheck.validation.error_count, JSON.stringify(pyCheck.validation.issues)).toBe(0);
      expect(pyCheck.validation.is_valid).toBe(true);
      expect(pyCheck.layerCounts.planomrade).toBe(1);
      expect(pyCheck.layerCounts.anvandningsomrade).toBe(2);
      expect(pyCheck.layerCounts.egenskapsomrade).toBe(1);
      expect(pyCheck.layerCounts.administrativ_bestammelse).toBe(1);
      expect(pyCheck.layerCounts.planbestammelser).toBe(4);

      // Verify metadata, B, GATA, h₁, and admin provisions survived into Python GeoPackage
      expect(String(pyCheck.layers.planomrade[0].properties.plannamn)).toBe('Kv. F4-Test');
      expect(String(pyCheck.layers.planomrade[0].properties.kommunkod)).toBe('0380');
      expect(String(pyCheck.layers.planomrade[0].properties.kommunnamn)).toBe('Uppsala');
      expect(String(pyCheck.layers.planomrade[0].properties.diarienummer)).toBe('Dnr 2026-00001');
      const uses = pyCheck.layers.anvandningsomrade.map((f) => String(f.properties.primar_beteckning));
      expect(uses.sort()).toEqual(['B', 'GATA']);
      expect(String(pyCheck.layers.egenskapsomrade[0].properties.beteckning)).toBe('h₁');
      expect(String(pyCheck.layers.egenskapsomrade[0].properties.formulering)).toContain('16,5');
      expect(
        Number(pyCheck.layers.administrativ_bestammelse[0].properties.galler_hela_planomradet),
      ).toBe(1);
    } else {
      testInfo.annotations.push({ type: 'skip-qgis', description: 'QGIS Python saknas' });
    }

    // 11. Reload dist/plankan.html offline, reopen the saved .gpkg via Startvy, and assert everything remains intact
    await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.locator('[data-testid="start-open-gpkg-btn"]').click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(savedGpkgPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const planTable = page.locator('[data-testid="plan-layers-table"]');
  if (!(await planTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(planTable).toBeVisible();
  await expect(planTable.locator('tr[data-layer="planomrade"] td').nth(3)).toHaveText('1');
  await expect(planTable.locator('tr[data-layer="anvandningsomrade"] td').nth(3)).toHaveText('2');
  await expect(planTable.locator('tr[data-layer="egenskapsomrade"] td').nth(3)).toHaveText('1');
  await expect(planTable.locator('tr[data-layer="administrativ_bestammelse"] td').nth(3)).toHaveText(
    '1',
  );
  await expect(planTable.locator('tr[data-layer="planbestammelser"] td').nth(3)).toHaveText('4');

  const summaryCard = page.locator('[data-testid="engine-summary-card"]');
  await expect(summaryCard).toContainText('Godkänd');
  await expect(summaryCard).toContainText('Synkroniserad (1-till-1) (4/4)');

  await page.locator('[data-step="4"]').click();
  const reloadedTraffic = page.locator('[data-testid="validation-traffic-light"]');
  await expect(reloadedTraffic).toHaveAttribute('data-status', 'green');
  await expect(reloadedTraffic).toContainText('Fel: 0');
  await expect(reloadedTraffic).toContainText('1-till-1-tabell: Överensstämmer');

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
