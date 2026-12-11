import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { comparePngBuffers, rasterizePdfInEdge, readPdfPageSizeMm } from '../helpers/pdfRaster';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_GPKG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const GRUNDKARTA_GPKG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'grundkarta.gpkg');
const SBK_GEO_PATH = path.join(ROOT_DIR, 'fixtures', 'golden', 'sbk_geometry.json');
const REF_B2_PNG_PATH = path.join(
  ROOT_DIR,
  'reference',
  'provtryck',
  'provtryck_stockholm_stil_B2.png',
);
const REVIEW_F3_DIR = path.join(ROOT_DIR, 'review', 'F3');

const ALL_FORMATS = ['A0', 'A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3'] as const;
const ALL_ORIENTATIONS = ['landscape', 'portrait'] as const;

test('F3 offline Edge E2E: B2 landscape PDF 150 dpi rasterization vs reference (< 5%), searchable Swedish text, all 16 formats ±0.5 mm', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  expect(
    fs.existsSync(REF_B2_PNG_PATH),
    'reference/provtryck/provtryck_stockholm_stil_B2.png must exist',
  ).toBe(true);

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

  // Load demo_kvarter.gpkg + grundkarta.gpkg
  const [planChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('start-open-gpkg-btn').click(),
  ]);
  await planChooser.setFiles(DEMO_GPKG_PATH);
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const planTable = page.getByTestId('plan-layers-table');
  if (!(await planTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(planTable).toBeVisible();

  const [gkChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('open-grundkarta-btn').click(),
  ]);
  await gkChooser.setFiles(GRUNDKARTA_GPKG_PATH);
  await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible();

  // Switch to Step 5 Blad
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
  await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();

  // Select B2 landscape 1:500 and capture UI preview screenshot
  const formatSelect = page.getByTestId('sheet-format-select');
  const orientSelect = page.getByTestId('sheet-orientation-select');
  const sheetScaleSelect = page.getByTestId('sheet-scale-select');

  await formatSelect.selectOption('B2');
  await orientSelect.selectOption('landscape');
  await sheetScaleSelect.selectOption('500');
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );

  fs.mkdirSync(REVIEW_F3_DIR, { recursive: true });
  await page.screenshot({ path: path.join(REVIEW_F3_DIR, 'f3_blad_preview.png'), fullPage: true });

  // Export B2 landscape PDF via UI download button
  const [b2Download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.getByTestId('export-sheet-pdf-btn').click(),
  ]);
  const b2DownloadPath = await b2Download.path();
  expect(b2DownloadPath).toBeTruthy();
  const b2PdfBytes = new Uint8Array(fs.readFileSync(b2DownloadPath!));
  const outB2Pdf = path.join(REVIEW_F3_DIR, 'provtryck_B2_landscape.pdf');
  fs.writeFileSync(outB2Pdf, b2PdfBytes);

  // Rasterize B2 PDF at 150 dpi via pdfjs-dist in Edge and compare against reference
  const b2Raster = await rasterizePdfInEdge(context, b2PdfBytes, { dpi: 150, pageNumber: 1 });
  expect(b2Raster.numPages).toBe(1);
  fs.writeFileSync(path.join(REVIEW_F3_DIR, 'f3_B2_landscape_150dpi.png'), b2Raster.pngBuffer);

  const cmp = comparePngBuffers(b2Raster.pngBuffer, REF_B2_PNG_PATH, {
    diffOutputPath: path.join(REVIEW_F3_DIR, 'f3_B2_diff.png'),
    threshold: 0.12,
  });
  process.stdout.write(
    `[F3] B2 150 dpi pixelmatch diff: ${cmp.diffPixels}/${cmp.totalPixels} (${(cmp.diffRatio * 100).toFixed(3)}%)\n`,
  );
  expect(
    cmp.diffRatio,
    `B2 150 dpi pixelmatch diff ${(cmp.diffRatio * 100).toFixed(3)}% exceeds 5.00%`,
  ).toBeLessThan(0.05);

  // Verify extractable/searchable Swedish text and zero text outside page bounds
  for (const expectedText of [
    'PLANBESTÄMMELSER',
    'GRÄNSBETECKNINGAR',
    'ANVÄNDNING AV MARK OCH VATTEN',
    'GRUNDKARTA',
    'Skala 1:500',
    'Eken',
    'S-Dp 2026-00412',
    'Högsta nockhöjd är 16,5 meter.',
    'UPPLYSNINGAR',
  ]) {
    expect(b2Raster.fullText, `PDF text must contain '${expectedText}'`).toContain(expectedText);
  }
  for (const item of b2Raster.textItems) {
    expect(item.xPt, `Text '${item.str}' xPt >= 0`).toBeGreaterThanOrEqual(-1);
    expect(item.yPt, `Text '${item.str}' yPt >= 0`).toBeGreaterThanOrEqual(-1);
    expect(item.xPt, `Text '${item.str}' xPt <= pageWidthPt`).toBeLessThanOrEqual(
      b2Raster.pageWidthPt + 1,
    );
    expect(item.yPt, `Text '${item.str}' yPt <= pageHeightPt`).toBeLessThanOrEqual(
      b2Raster.pageHeightPt + 1,
    );
  }

  // Export A1 portrait (1:500) and rasterize for visual review
  await formatSelect.selectOption('A1');
  await orientSelect.selectOption('portrait');
  await sheetScaleSelect.selectOption('500');
  const [a1Download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.getByTestId('export-sheet-pdf-btn').click(),
  ]);
  const a1Path = await a1Download.path();
  const a1Bytes = new Uint8Array(fs.readFileSync(a1Path!));
  fs.writeFileSync(path.join(REVIEW_F3_DIR, 'provtryck_A1_portrait.pdf'), a1Bytes);
  const a1Raster = await rasterizePdfInEdge(context, a1Bytes, { dpi: 150, pageNumber: 1 });
  fs.writeFileSync(path.join(REVIEW_F3_DIR, 'f3_A1_portrait_150dpi.png'), a1Raster.pngBuffer);
  expect(Math.abs(a1Raster.pageSizeMm[0] - 594.0), 'A1 portrait width mm').toBeLessThanOrEqual(0.5);
  expect(Math.abs(a1Raster.pageSizeMm[1] - 841.0), 'A1 portrait height mm').toBeLessThanOrEqual(0.5);
  expect(a1Raster.fullText).toContain('PLANBESTÄMMELSER');
  expect(a1Raster.fullText).toContain('utskriftsformat A1');

  // Export A3 landscape (1:1000) and rasterize for visual review
  await formatSelect.selectOption('A3');
  await orientSelect.selectOption('landscape');
  await sheetScaleSelect.selectOption('1000');
  const [a3Download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.getByTestId('export-sheet-pdf-btn').click(),
  ]);
  const a3Path = await a3Download.path();
  const a3Bytes = new Uint8Array(fs.readFileSync(a3Path!));
  fs.writeFileSync(path.join(REVIEW_F3_DIR, 'provtryck_A3_landscape.pdf'), a3Bytes);
  const a3Raster = await rasterizePdfInEdge(context, a3Bytes, { dpi: 150, pageNumber: 1 });
  fs.writeFileSync(path.join(REVIEW_F3_DIR, 'f3_A3_landscape_150dpi.png'), a3Raster.pngBuffer);
  expect(Math.abs(a3Raster.pageSizeMm[0] - 420.0), 'A3 landscape width mm').toBeLessThanOrEqual(0.5);
  expect(Math.abs(a3Raster.pageSizeMm[1] - 297.0), 'A3 landscape height mm').toBeLessThanOrEqual(0.5);
  expect(a3Raster.fullText).toContain('PLANBESTÄMMELSER');
  expect(a3Raster.fullText).toContain('utskriftsformat A3');

  // Verify all 16 format x orientation combinations match sbk_geometry.json (and A4 297x210) within ±0.5 mm
  const sbkGeo = JSON.parse(fs.readFileSync(SBK_GEO_PATH, 'utf8')) as Record<
    string,
    { page_mm: [number, number] }
  >;

  for (const fmt of ALL_FORMATS) {
    for (const orient of ALL_ORIENTATIONS) {
      const expectedMm: [number, number] =
        fmt === 'A4'
          ? orient === 'landscape'
            ? [297.0, 210.0]
            : [210.0, 297.0]
          : sbkGeo[`${fmt}_${orient}_1col`].page_mm;

      const pdfBytes = await page.evaluate(
        async ({ pageFormat, orientation }) => {
          const w = window as unknown as {
            __planverktygetExportSheetPdf?: (opts: {
              pageFormat: string;
              orientation: string;
            }) => Promise<Uint8Array>;
          };
          if (typeof w.__planverktygetExportSheetPdf !== 'function') {
            throw new Error('__planverktygetExportSheetPdf hook is missing');
          }
          const arr = await w.__planverktygetExportSheetPdf({ pageFormat, orientation });
          return Array.from(arr);
        },
        { pageFormat: fmt, orientation: orient },
      );

      const pageSizeMm = await readPdfPageSizeMm(new Uint8Array(pdfBytes), 0);
      expect(
        Math.abs(pageSizeMm[0] - expectedMm[0]),
        `${fmt} ${orient} width mm`,
      ).toBeLessThanOrEqual(0.5);
      expect(
        Math.abs(pageSizeMm[1] - expectedMm[1]),
        `${fmt} ${orient} height mm`,
      ).toBeLessThanOrEqual(0.5);
    }
  }

  expect(
    failedRequests,
    `Unexpected external network requests: ${failedRequests.join(', ')}`,
  ).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
