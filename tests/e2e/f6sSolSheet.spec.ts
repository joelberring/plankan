import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { rasterizePdfInEdge } from '../helpers/pdfRaster';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const DEMO_GK_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'grundkarta.gpkg');
const REVIEW_F6S_DIR = path.join(ROOT_DIR, 'review', 'F6S');

interface WindowSolHooks extends Window {
  __planverktygetExportSolstudiePdf?: (opts?: {
    pageFormat?: string;
    orientation?: string;
  }) => Promise<Uint8Array>;
}

test('F6S offline Edge E2E: Solstudie tab -> solstudie_B2.pdf & solstudie_A3.pdf (4x4 before/after) -> 150 dpi rasterization & text bounds check', async ({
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

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  // 1. Load demo_kvarter.gpkg + grundkarta.gpkg
  const fcPlan = page.waitForEvent('filechooser');
  await page.locator('[data-testid="start-open-gpkg-btn"]').click();
  await (await fcPlan).setFiles(DEMO_PLAN_GPKG);
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const planTable = page.locator('[data-testid="plan-layers-table"]');
  if (!(await planTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(planTable).toBeVisible();

  const fcGk = page.waitForEvent('filechooser');
  await page.locator('[data-testid="open-grundkarta-btn"]').click();
  await (await fcGk).setFiles(DEMO_GK_GPKG);
  await expect(page.locator('[data-testid="grundkarta-layers-table"]')).toBeVisible();

  // 2. Navigate to Step 5 (Blad) -> Solstudie tab
  await page.locator('[data-step="5"]').click();
  await page.locator('[data-testid="step4-tab-solstudie"]').click();

  const solCanvas = page.locator('[data-testid="solstudie-preview-canvas"]');
  await expect(solCanvas).toBeVisible();
  await expect(page.locator('[data-testid="export-solstudie-pdf-btn"]')).toBeEnabled();

  // Verify 21 dec is unchecked by default while the 4 standard dates are checked
  await expect(page.locator('[data-testid="sol-date-vintersolstand"]')).not.toBeChecked();
  await expect(page.locator('[data-testid="sol-date-vardagjamning"]')).toBeChecked();
  await expect(page.locator('[data-testid="sol-date-maj"]')).toBeChecked();
  await expect(page.locator('[data-testid="sol-date-sommarsolstand"]')).toBeChecked();
  await expect(page.locator('[data-testid="sol-date-hostdagjamning"]')).toBeChecked();

  // Verify preview canvas rendered non-white content
  await page.waitForTimeout(100);
  const nonWhitePx = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="solstudie-preview-canvas"]');
    if (!c) return 0;
    const ctx = c.getContext('2d');
    if (!ctx) return 0;
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let cnt = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250) cnt++;
    }
    return cnt;
  });
  expect(nonWhitePx).toBeGreaterThan(500);

  fs.mkdirSync(REVIEW_F6S_DIR, { recursive: true });

  // 3. Export B2 and A3 Solstudie PDFs and rasterize both at 150 dpi
  for (const [format, pdfName, pngName] of [
    ['B2', 'solstudie_B2.pdf', 'f6s_B2_150dpi.png'],
    ['A3', 'solstudie_A3.pdf', 'f6s_A3_150dpi.png'],
  ] as const) {
    const pdfArr = await page.evaluate(async (fmt) => {
      const win = window as WindowSolHooks;
      if (!win.__planverktygetExportSolstudiePdf) {
        throw new Error('Missing __planverktygetExportSolstudiePdf');
      }
      const bytes = await win.__planverktygetExportSolstudiePdf({
        pageFormat: fmt,
        orientation: 'landscape',
      });
      return Array.from(bytes);
    }, format);

    const pdfBytes = new Uint8Array(pdfArr);
    expect(Buffer.from(pdfBytes.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(10000);
    fs.writeFileSync(path.join(REVIEW_F6S_DIR, pdfName), pdfBytes);

    const raster = await rasterizePdfInEdge(context, pdfBytes, { dpi: 150 });
    fs.writeFileSync(path.join(REVIEW_F6S_DIR, pngName), raster.pngBuffer);

    for (const expectedText of [
      'SOLSTUDIE',
      '20 mars',
      '1 maj',
      '21 juni',
      '23 sept',
      'Kl 09:00',
      'Kl 12:00',
      'Kl 15:00',
      'Kl 18:00',
      'Solhöjd',
      'Azimut',
      'Tillkommande skugga',
      '12 m',
      'Källa: Boverket, Planbestämmelsekatalogen',
    ]) {
      expect(raster.fullText, `${format} missing "${expectedText}"`).toContain(expectedText);
    }

    // Zero out-of-bounds text assertions
    for (const item of raster.textItems) {
      if (!item.str.trim()) continue;
      expect(item.xPt, `Text "${item.str}" xPt < 0`).toBeGreaterThanOrEqual(-1.0);
      expect(
        item.xPt + item.widthPt,
        `Text "${item.str}" exceeds pageWidthPt (${raster.pageWidthPt})`,
      ).toBeLessThanOrEqual(raster.pageWidthPt + 2.0);
      expect(item.yPt, `Text "${item.str}" yPt < 0`).toBeGreaterThanOrEqual(-1.0);
      expect(
        item.yPt,
        `Text "${item.str}" exceeds pageHeightPt (${raster.pageHeightPt})`,
      ).toBeLessThanOrEqual(raster.pageHeightPt + 2.0);
    }
  }

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
