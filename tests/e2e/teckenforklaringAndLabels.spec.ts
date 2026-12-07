import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { createNewPlan } from './helpers/newPlan';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');

async function worldToCanvasClient(
  page: Page,
  worldE: number,
  worldN: number,
): Promise<{ clientX: number; clientY: number }> {
  return page.evaluate(
    ([e, n]) => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
      if (!canvas) throw new Error('map-canvas missing');
      const rect = canvas.getBoundingClientRect();
      const centerE = Number(canvas.dataset.centerE ?? '142400');
      const centerN = Number(canvas.dataset.centerN ?? '6582400');
      const scale = Number(canvas.dataset.scale ?? '500');
      const cssPxPerMm = 96.0 / 25.4;
      const mmPerM = 1000.0 / Math.max(1, scale);
      const cx = rect.width * 0.5 + (e - centerE) * mmPerM * cssPxPerMm;
      const cy = rect.height * 0.5 - (n - centerN) * mmPerM * cssPxPerMm;
      return { clientX: rect.left + cx, clientY: rect.top + cy };
    },
    [worldE, worldN] as const,
  );
}

test('Teckenförklaring (kategorival + klick-och-rita) och manuell flytt av textetiketter', async ({
  context,
  page,
}) => {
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
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  // 1. Create a new empty plan -> lands on Step 2 (Teckenförklaring)
  await createNewPlan(page, { goToRita: false });
  await expect(page.getByTestId('legend-catalog-browser')).toBeVisible();
  await expect(page.getByTestId('plan-legend-panel')).toBeVisible();

  // 2. Verify categories under Egenskapsbestämmelser & Administrativa
  await page.getByTestId('legend-filter-egenskap').click();
  await expect(page.getByTestId('legend-category-egenskap:Utformning')).toBeVisible();
  await expect(page.getByTestId('legend-category-egenskap:Skydd mot störningar')).toBeVisible();

  await page.getByTestId('legend-filter-admin').click();
  await expect(page.getByTestId('legend-category-admin:Huvudmannaskap')).toBeVisible();
  await expect(page.getByTestId('legend-category-admin:Fastighetsindelningsbestämmelser')).toBeVisible();

  // 3. Add B (Bostäder) in 1 click, plus parameterized nockhöjd h₁ = 16,5 m
  await page.getByTestId('legend-filter-anvandning').click();
  await page.getByTestId('legend-add-DP_KM_B2').click();
  await expect(page.getByTestId('plan-legend-panel')).toContainText('Bostäder');

  await page.getByTestId('legend-filter-egenskap').click();
  await page.getByTestId('legend-add-DP_KM_Eg_Hojd_HogstaHojd_Nockhojd').click();
  await expect(page.getByTestId('legend-param-form')).toBeVisible();
  await page.locator('input[data-testid^="legend-param-"]').first().fill('16,5');
  await page.getByTestId('legend-confirm-add').click();
  await expect(page.getByTestId('plan-legend-panel')).toContainText('16,5');

  // 4. Proceed to Step 3 (Rita plan) -> Teckenförklaring tab active with B and h₁
  await page.getByTestId('legend-go-to-draw-btn').click();
  await expect(page.getByTestId('cad-tool-rail')).toBeVisible();
  await expect(page.getByTestId('step2-tab-teckenforklaring')).toHaveAttribute('aria-selected', 'true');
  const palette = page.getByTestId('rita-legend-palette');
  await expect(palette).toBeVisible();
  await expect(palette).toContainText('Bostäder');
  await expect(palette).toContainText('h₁');

  // Wait for initial canvas paint
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.scale ?? ''),
    )
    .not.toBe('');

  // 5. Draw Plangräns from boundary item, then draw a Bostäder (B) area by clicking the B symbol
  await page.getByTestId('rita-legend-boundary-planomradesgrans').click();
  const cmdInput = page.locator('[data-testid="cad-command-input"]');
  const submitCmdBtn = page.locator('[data-testid="cad-numeric-submit-btn"]');
  for (const cmd of [
    'N 6582380 E 142370',
    '50 < 0',
    '40 < 90',
    '50 < 180',
    '40 < 270',
  ]) {
    await cmdInput.fill(cmd);
    await submitCmdBtn.click();
  }
  await page.getByTestId('cad-finish-draft-btn').click();
  await page.getByTestId('cad-fit-btn').click();
  await page.waitForTimeout(80);

  const bLegendBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Bostäder' }).first();
  await bLegendBtn.click();
  await expect(page.getByTestId('active-legend-banner')).toBeVisible();
  await expect(page.getByTestId('active-legend-banner')).toContainText('B');

  for (const cmd of [
    'N 6582385 E 142375',
    '40 < 0',
    '30 < 90',
    '40 < 180',
    '30 < 270',
  ]) {
    await cmdInput.fill(cmd);
    await submitCmdBtn.click();
  }
  await page.getByTestId('cad-finish-draft-btn').click();

  // Wait for label 'B' to be painted & recorded in dataset.placedLabels
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const raw = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.placedLabels ?? '[]';
        const parsed = JSON.parse(raw) as Array<{ text: string }>;
        return parsed.some((l) => l.text === 'B');
      }),
    )
    .toBe(true);

  const beforeLabel = await page.evaluate(() => {
    const raw = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.placedLabels ?? '[]';
    const parsed = JSON.parse(raw) as Array<{ key: string; text: string; worldE: number; worldN: number; isCustom: boolean }>;
    return parsed.find((l) => l.text === 'B')!;
  });

  // 6. Drag the 'B' label manually using Flytta text tool
  await page.getByTestId('tool-move_label').click();
  const startPx = await worldToCanvasClient(page, beforeLabel.worldE, beforeLabel.worldN);
  const endPx = await worldToCanvasClient(page, beforeLabel.worldE + 10, beforeLabel.worldN + 8);
  await page.mouse.move(startPx.clientX, startPx.clientY);
  await page.mouse.down();
  await page.mouse.move(endPx.clientX, endPx.clientY, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(100);

  const afterDrag = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
    const parsed = JSON.parse(canvas?.dataset.placedLabels ?? '[]') as Array<{
      key: string;
      text: string;
      worldE: number;
      worldN: number;
      isCustom: boolean;
    }>;
    return {
      customCount: canvas?.dataset.customLabelsCount ?? '0',
      label: parsed.find((l) => l.text === 'B')!,
    };
  });

  expect(afterDrag.customCount).toBe('1');
  expect(afterDrag.label.isCustom).toBe(true);
  expect(Math.hypot(afterDrag.label.worldE - beforeLabel.worldE, afterDrag.label.worldN - beforeLabel.worldN)).toBeGreaterThan(5);

  // Switch to Blad (Step 5) and back to Rita plan (Step 3) -> label override persists
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
  await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.customLabelsCount ?? '0'),
    )
    .toBe('1');

  // Reset moved labels via toolbar button
  await page.getByTestId('tool-move_label').click();
  await page.getByTestId('reset-label-positions-btn').click();
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.customLabelsCount ?? ''),
    )
    .toBe('0');

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
