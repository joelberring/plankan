import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_GPKG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const F1_SCREENSHOT_PATH = path.join(ROOT_DIR, 'review', 'F1', 'f1_demo_summary.png');

test('F1 offline Edge E2E: engine summary card shows 671 provisions, Stockholm profile, valid status, 1-to-1 sync, and all 7 BFS sections', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);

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

  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('start-open-gpkg-btn').click(),
  ]);
  await fileChooser.setFiles(DEMO_GPKG_PATH);

  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const engineCard = page.getByTestId('engine-summary-card');
  if (!(await engineCard.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(engineCard).toBeVisible();
  await expect(engineCard).toContainText('671 aktiva bestämmelser');
  await expect(engineCard).toContainText('Källa: Boverket, Planbestämmelsekatalogen');
  await expect(engineCard).toContainText(/Stockholms stad/i);
  await expect(engineCard).toContainText('Godkänd (0 fel, 0 varningar, 0 info)');
  await expect(engineCard).toContainText('Synkroniserad (1-till-1) (18/18)');

  const sectionsTable = page.getByTestId('provisions-sections-table');
  await expect(sectionsTable).toBeVisible();
  const expectedSections: Array<[string, string, string]> = [
    ['1', 'Gränsbeteckningar', '3'],
    ['2', 'Användning av mark och vatten', '5'],
    ['3', 'Egenskapsbestämmelser för allmän plats', '2'],
    ['4', 'Egenskapsbestämmelser för kvartersmark', '10'],
    ['5', 'Egenskapsbestämmelser för vattenområde', '0'],
    ['6', 'Administrativa bestämmelser', '1'],
    ['7', 'Upplysningar', '4'],
  ];

  const rows = sectionsTable.locator('tbody tr');
  await expect(rows).toHaveCount(7);
  for (let i = 0; i < expectedSections.length; i += 1) {
    const row = rows.nth(i);
    await expect(row.locator('td').nth(0)).toHaveText(expectedSections[i][0]);
    await expect(row.locator('td').nth(1)).toHaveText(expectedSections[i][1]);
    await expect(row.locator('td').nth(2)).toHaveText(expectedSections[i][2]);
  }

  await sectionsTable.scrollIntoViewIfNeeded();
  fs.mkdirSync(path.dirname(F1_SCREENSHOT_PATH), { recursive: true });
  await page.screenshot({ path: F1_SCREENSHOT_PATH, fullPage: true });
  expect(fs.existsSync(F1_SCREENSHOT_PATH)).toBe(true);

  expect(failedRequests, `Unexpected external network requests: ${failedRequests.join(', ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
