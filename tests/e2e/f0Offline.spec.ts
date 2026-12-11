import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_GPKG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const SCREENSHOT_PATH = path.join(ROOT_DIR, 'review', 'F0', 'f0_skeleton.png');

const EXPECTED_LAYER_COUNTS: Array<[string, number]> = [
  ['planomrade', 1],
  ['anvandningsomrade', 5],
  ['egenskapsomrade', 9],
  ['egenskapslinje', 1],
  ['egenskapspunkt', 3],
  ['administrativ_bestammelse', 1],
  ['planbestammelser', 18],
  ['illustration_yta', 12],
  ['illustration_linje', 5],
  ['illustration_punkt', 24],
  ['byggratt_3d', 6],
];

test('F0 offline single-file HTML in Edge: 0 network calls, Swedish 5-step UI, Arimo, Om-dialog, demo_kvarter.gpkg roundtrip', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  const stat = fs.statSync(DIST_HTML_PATH);
  expect(stat.size, 'Full bundle must be < 8 MB').toBeLessThan(8 * 1024 * 1024);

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

  // Verify Arimo font is active
  const fontCheck = await page.evaluate(async () => {
    await document.fonts.ready;
    const bodyFont = getComputedStyle(document.body).fontFamily;
    const arimoLoaded = document.fonts.check('14px Arimo');
    return { bodyFont, arimoLoaded };
  });
  expect(fontCheck.bodyFont.toLowerCase()).toContain('arimo');
  expect(fontCheck.arimoLoaded).toBe(true);

  // Open Om-dialog from Startvy footer and verify GPL-3.0 + Boverket attribution
  const omButton = page.getByTestId('start-view').getByTestId('om-planverktyget-btn');
  await omButton.click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  const dialogText = await dialog.innerText();
  expect(dialogText).toMatch(/GPL-3\.0|GNU General Public License/i);
  expect(dialogText).toContain('Källa: Boverket, Planbestämmelsekatalogen');

  // Close Om-dialog
  await dialog.getByRole('button', { name: 'Stäng' }).last().click();
  await expect(dialog).toBeHidden();

  // Upload demo_kvarter.gpkg via Startvy open button -> filechooser
  const openBtn = page.getByTestId('start-open-gpkg-btn');
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    openBtn.click(),
  ]);
  await fileChooser.setFiles(DEMO_GPKG_PATH);

  // Verify all 6 Swedish steps render once inside the workspace
  for (const [id, label] of [
    ['1', /1\s*Underlag/],
    ['2', /2\s*Teckenförklaring/],
    ['3', /3\s*Rita plan/],
    ['4', /4\s*Granska/],
    ['5', /5\s*Blad/],
    ['6', /6\s*Leverera/],
  ] as const) {
    const stepBtn = page.locator(`nav[aria-label="Arbetssteg"] button[data-step="${id}"]`);
    await expect(stepBtn).toBeVisible();
    await expect(stepBtn).toHaveText(label);
  }

  // Verify all 11 layers and exact counts are rendered in the UI table
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const layersTable = page.getByTestId('plan-layers-table');
  if (!(await layersTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(layersTable).toBeVisible();
  for (const [layer, count] of EXPECTED_LAYER_COUNTS) {
    const row = layersTable.locator(`tr[data-layer="${layer}"]`);
    await expect(row).toBeVisible();
    await expect(row.locator('td').last()).toHaveText(String(count));
  }

  // Trigger save roundtrip and verify download
  const saveButton = page.getByTestId('save-gpkg-btn');
  await expect(saveButton).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10_000 }),
    saveButton.click(),
  ]);
  expect(download.suggestedFilename()).toBe('demo_kvarter.gpkg');
  const downloadedPath = await download.path();
  expect(downloadedPath).toBeTruthy();
  if (downloadedPath) {
    expect(fs.statSync(downloadedPath).size).toBeGreaterThan(1024);
  }
  await expect(page.getByText('GeoPackage sparad.')).toBeVisible();

  // Save F0 screenshot to review/F0/f0_skeleton.png
  fs.mkdirSync(path.dirname(SCREENSHOT_PATH), { recursive: true });
  await page.screenshot({ path: SCREENSHOT_PATH, fullPage: true });
  expect(fs.existsSync(SCREENSHOT_PATH)).toBe(true);

  expect(failedRequests, `Unexpected external network requests: ${failedRequests.join(', ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
