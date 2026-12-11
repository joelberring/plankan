import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');

test('Ny plan kräver att användaren väljer kommun och koordinatsystem', async ({ page }) => {
  expect(fs.existsSync(DIST_HTML_PATH)).toBe(true);
  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });

  await page.locator('[data-testid="start-new-plan-btn"]').click();
  await expect(page.locator('[data-testid="kommun-dialog"]')).toBeVisible();
  const ok = page.locator('[data-testid="kommun-confirm-btn"]');
  await expect(page.locator('[data-testid="kommun-select"]')).toHaveValue('');
  await expect(ok).toBeDisabled();

  const kommun = page.locator('[data-testid="kommun-select"]');
  const profile = page.locator('[data-testid="kommun-profile-select"]');
  const crsSel = page.locator('[data-testid="new-plan-crs-select"]');
  await kommun.selectOption('0180');
  await expect(profile).toHaveValue('stockholm_stil');
  await expect(crsSel).toHaveValue('EPSG:3011');
  await kommun.selectOption('0380');
  await expect(profile).toHaveValue('boverket_standard');
  await expect(crsSel).toHaveValue('EPSG:3011');
  await expect(ok).toBeEnabled();

  await crsSel.selectOption('');
  await expect(ok).toBeDisabled();

  await crsSel.selectOption('EPSG:3006');
  await expect(ok).toBeEnabled();
  await ok.click();
  await expect(page.locator('[data-testid="kommun-dialog"]')).toHaveCount(0);
  const planTable = page.locator('[data-testid="plan-layers-table"]');
  if (!(await planTable.isVisible())) {
    await page.locator('[data-testid="underlag-detail-toggle"]').click();
  }
  await expect(planTable).toBeVisible();

  await page.getByRole('button', { name: /Blad/ }).first().click();
  await expect(page.locator('[data-testid="sheet-profile-select"]')).toHaveValue('boverket_standard');
});

test('En öppnad plan med kommunkod får kommunens kartstil', async ({ page }) => {
  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-testid="start-open-gpkg-btn"]').click();
  await (await chooser).setFiles(DEMO_PLAN_GPKG);
  await expect(page.locator('[data-testid="kommun-dialog"]')).toHaveCount(0);
  await page.getByRole('button', { name: /Blad/ }).first().click();
  await expect(page.locator('[data-testid="sheet-profile-select"]')).toHaveValue('stockholm_stil');
});
