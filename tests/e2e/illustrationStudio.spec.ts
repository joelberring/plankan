import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { rasterizePdfInEdge } from '../helpers/pdfRaster';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const DEMO_GK_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'grundkarta.gpkg');
const SCREENSHOT_DIR =
  process.env.ILL_STUDIO_SCREENSHOT_DIR || path.join(ROOT_DIR, 'review', 'ill_studio');

interface WindowStudioHooks extends Window {
  __planverktygetExportNgpV4?: () => string;
}

async function clickCanvasFraction(
  page: Page,
  canvas: Locator,
  fx: number,
  fy: number,
): Promise<{ x: number; y: number }> {
  const box = await canvas.boundingBox();
  if (!box) throw new Error('illustration-preview-canvas boundingBox not found');
  const x = box.x + box.width * fx;
  const y = box.y + box.height * fy;
  await page.mouse.click(x, y);
  return { x, y };
}

async function parseStudioCounts(page: Page): Promise<{
  trees: number;
  areas: number;
  lines: number;
  texts: number;
}> {
  const txt = (await page.locator('.pv-ill-status-hint .pv-sheet-meta').textContent()) ?? '';
  const m = txt.match(/Träd:\s*(\d+)\s*·\s*Ytor:\s*(\d+)\s*·\s*Linjer:\s*(\d+)\s*·\s*Text:\s*(\d+)/);
  if (!m) {
    throw new Error(`Could not parse studio status counts from: "${txt}"`);
  }
  return {
    trees: Number(m[1]),
    areas: Number(m[2]),
    lines: Number(m[3]),
    texts: Number(m[4]),
  };
}

async function waitTwoRafs(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
}

test('Illustrationsplan Studio offline Edge E2E: frameless tysk tävlingsstil, verktyg, skuggor, export (SVG/PNG/PDF/JSON) & noll läckage till Plankarta/NGP', async ({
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
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  // 1. Ladda demo_kvarter.gpkg + grundkarta.gpkg och notera baslinjen för NGP-export
  const fcPlan = page.waitForEvent('filechooser');
  await page.getByTestId('start-open-gpkg-btn').click();
  await (await fcPlan).setFiles(DEMO_PLAN_GPKG);
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const planTable = page.getByTestId('plan-layers-table');
  if (!(await planTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(planTable).toBeVisible();

  const fcGk = page.waitForEvent('filechooser');
  await page.getByTestId('open-grundkarta-btn').click();
  await (await fcGk).setFiles(DEMO_GK_GPKG);
  await expect(page.getByTestId('grundkarta-layers-table')).toBeVisible();

  const baselineNgp = await page.evaluate(() => {
    const win = window as WindowStudioHooks;
    if (!win.__planverktygetExportNgpV4) {
      throw new Error('Missing __planverktygetExportNgpV4');
    }
    return JSON.parse(win.__planverktygetExportNgpV4()) as {
      features: Array<{ id?: string; properties?: Record<string, unknown> }>;
    };
  });
  const baselineNgpCount = baselineNgp.features.length;
  expect(baselineNgpCount).toBeGreaterThanOrEqual(3);

  // 2. Steg 5 -> Illustrationsplan: verifiera default tysk_wettbewerb + frameless + rubrikfält
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
  await page.getByTestId('step4-tab-illustrationsplan').click();

  const illCanvas = page.getByTestId('illustration-preview-canvas');
  await expect(illCanvas).toBeVisible();

  const styleSelect = page.getByTestId('illustration-style-select');
  await expect(styleSelect).toHaveValue('tysk_wettbewerb');
  await expect(page.getByTestId('illustration-layout-frameless')).toHaveClass(/is-active/);
  await expect(page.getByTestId('illustration-layout-classic')).not.toHaveClass(/is-active/);

  const customTitle = 'Tävlingsförslag — Kvarteret Eken';
  const customSubtitle = 'Gestaltad gård, trädallé, torgsten och gröna stråk';
  const titleInput = page.getByTestId('ill-caption-title-input');
  const subtitleInput = page.getByTestId('ill-caption-subtitle-input');
  await expect(titleInput).toBeVisible();
  await expect(subtitleInput).toBeVisible();

  await titleInput.fill(customTitle);
  await titleInput.dispatchEvent('change');
  await subtitleInput.fill(customSubtitle);
  await subtitleInput.dispatchEvent('change');

  // Kontrollera att tangentsnarvägar INTE triggas när fokus ligger i rubrik-input
  await titleInput.focus();
  await page.keyboard.press('t');
  await expect(page.getByTestId('ill-tool-select')).toHaveClass(/is-active/);
  await titleInput.fill(customTitle);
  await titleInput.dispatchEvent('change');

  // 3. Auto-befolka grönska
  await page.getByTestId('ill-autopopulate-btn').click();
  const afterAuto = await parseStudioCounts(page);
  expect(afterAuto.trees).toBeGreaterThan(0);

  // 4. Rita egna objekt med alla verktyg:
  // 4a. Eget träd (ill-tool-tree)
  await page.getByTestId('ill-tool-tree').click();
  await expect(page.getByTestId('ill-tool-tree')).toHaveClass(/is-active/);
  await page.getByTestId('ill-tree-kind-select').selectOption('lovtrad_tysk');
  const treePt = await clickCanvasFraction(page, illCanvas, 0.28, 0.36);
  await expect.poll(() => parseStudioCounts(page).then((c) => c.trees)).toBe(afterAuto.trees + 1);

  // 4b. Trädrad / Allé (ill-tool-alley)
  const beforeAlley = await parseStudioCounts(page);
  await page.getByTestId('ill-tool-alley').click();
  await clickCanvasFraction(page, illCanvas, 0.22, 0.64);
  await clickCanvasFraction(page, illCanvas, 0.68, 0.64);
  await expect
    .poll(() => parseStudioCounts(page).then((c) => c.trees))
    .toBeGreaterThanOrEqual(beforeAlley.trees + 2);

  // 4c. Skrafferad yta (ill-tool-area) med torgsten + dblclick
  const beforeArea = await parseStudioCounts(page);
  await page.getByTestId('ill-tool-area').click();
  await page.getByTestId('ill-material-torgsten').click();
  await clickCanvasFraction(page, illCanvas, 0.42, 0.34);
  await clickCanvasFraction(page, illCanvas, 0.56, 0.34);
  await clickCanvasFraction(page, illCanvas, 0.56, 0.5);
  const areaEnd = await clickCanvasFraction(page, illCanvas, 0.42, 0.5);
  await page.mouse.dblclick(areaEnd.x, areaEnd.y);
  await expect
    .poll(() => parseStudioCounts(page).then((c) => c.areas))
    .toBe(beforeArea.areas + 1);

  // 4d. Stråk / Pil (ill-tool-line) + Enter
  const beforeLine = await parseStudioCounts(page);
  await page.getByTestId('ill-tool-line').click();
  await page.getByTestId('ill-line-kind-select').selectOption('pil');
  await clickCanvasFraction(page, illCanvas, 0.36, 0.44);
  await clickCanvasFraction(page, illCanvas, 0.48, 0.42);
  await page.keyboard.press('Enter');
  await expect
    .poll(() => parseStudioCounts(page).then((c) => c.lines))
    .toBe(beforeLine.lines + 1);

  // 4e. Häck (ill-tool-hedge) + Enter
  const beforeHedge = await parseStudioCounts(page);
  await page.getByTestId('ill-tool-hedge').click();
  await clickCanvasFraction(page, illCanvas, 0.62, 0.26);
  await clickCanvasFraction(page, illCanvas, 0.76, 0.26);
  await clickCanvasFraction(page, illCanvas, 0.76, 0.42);
  await page.keyboard.press('Enter');
  await expect
    .poll(() => parseStudioCounts(page).then((c) => c.lines))
    .toBe(beforeHedge.lines + 1);

  // 4f. Text (ill-tool-text)
  const beforeText = await parseStudioCounts(page);
  await page.getByTestId('ill-tool-text').click();
  await clickCanvasFraction(page, illCanvas, 0.49, 0.41);
  const inlineInput = page.getByTestId('ill-inline-text-input');
  await expect(inlineInput).toBeVisible();
  await inlineInput.fill('Solgård & Mötesplats');
  await page.getByTestId('ill-inline-text-ok').click();
  await expect
    .poll(() => parseStudioCounts(page).then((c) => c.texts))
    .toBe(beforeText.texts + 1);

  // 4g. Detalj (ill-tool-detail)
  await page.getByTestId('ill-tool-detail').click();
  await page.getByTestId('ill-detail-kind-select').selectOption('bank');
  await clickCanvasFraction(page, illCanvas, 0.52, 0.47);
  await expect(page.getByTestId('ill-delete-selected-btn')).toBeVisible();

  // 5. Justera skugga (kompassknappar + längd + toggle)
  await page.getByTestId('ill-shadow-az-180').click();
  await expect(page.getByTestId('ill-shadow-az-180')).toHaveClass(/is-active/);
  await page.getByTestId('ill-shadow-az-225').click();
  await expect(page.getByTestId('ill-shadow-az-225')).toHaveClass(/is-active/);
  const shadowCheck = page.getByTestId('ill-shadow-enabled');
  await expect(shadowCheck).toBeChecked();
  await shadowCheck.uncheck();
  await expect(shadowCheck).not.toBeChecked();
  await shadowCheck.check();
  await expect(shadowCheck).toBeChecked();

  // 6. Markera placerat träd, radera med Backspace och ångra med Undo
  const countBeforeDelete = await parseStudioCounts(page);
  await page.getByTestId('ill-tool-select').click();
  await page.mouse.click(treePt.x, treePt.y);
  await expect(page.getByTestId('ill-delete-selected-btn')).toBeVisible();

  await page.keyboard.press('Backspace');
  await expect
    .poll(() => parseStudioCounts(page).then((c) => c.trees))
    .toBe(countBeforeDelete.trees - 1);

  await page.getByTestId('ill-undo-btn').click();
  await expect
    .poll(() => parseStudioCounts(page).then((c) => c.trees))
    .toBe(countBeforeDelete.trees);

  // 7. Skärmdumpar för alla 3 nyckelstilar (samt växla förbi nordisk_tusch + classic-layout)
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.mouse.move(10, 10);

  await styleSelect.selectOption('tysk_wettbewerb');
  await waitTwoRafs(page);
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'ill_studio_tysk_wettbewerb.png'),
  });

  await styleSelect.selectOption('schwarzplan_accent');
  await waitTwoRafs(page);
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'ill_studio_schwarzplan.png'),
  });

  await styleSelect.selectOption('freiflachenplan');
  await waitTwoRafs(page);
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'ill_studio_freiflachenplan.png'),
  });

  await styleSelect.selectOption('nordisk_tusch');
  await waitTwoRafs(page);
  await expect(styleSelect).toHaveValue('nordisk_tusch');

  // Testa layoutväxling classic <-> frameless och återgå till tysk_wettbewerb frameless
  await page.getByTestId('illustration-layout-classic').click();
  await expect(page.getByTestId('illustration-layout-classic')).toHaveClass(/is-active/);
  await page.getByTestId('illustration-layout-frameless').click();
  await expect(page.getByTestId('illustration-layout-frameless')).toHaveClass(/is-active/);
  await styleSelect.selectOption('tysk_wettbewerb');
  await waitTwoRafs(page);

  // 8. Separat export: SVG, PNG, PDF (rasteriserad med Edge/pdf.js) och JSON-rundresa
  // 8a. SVG
  const [svgDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-illustration-svg-btn').click(),
  ]);
  expect(svgDl.suggestedFilename()).toContain('.svg');
  const svgStr = fs.readFileSync(await svgDl.path(), 'utf8');
  expect(svgStr).toContain('<svg');
  expect(svgStr).toContain('</svg>');
  expect(svgStr).toContain('<path');
  expect(svgStr).toContain(customTitle);

  // 8b. PNG (> 15 KB giltig PNG)
  const [pngDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-illustration-png-btn').click(),
  ]);
  expect(pngDl.suggestedFilename()).toContain('.png');
  const pngBuf = fs.readFileSync(await pngDl.path());
  expect(pngBuf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  expect(pngBuf.byteLength).toBeGreaterThan(15000);

  // 8c. PDF (%PDF- + rasteriserad textkontroll)
  const [pdfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.getByTestId('export-illustration-pdf-btn').click(),
  ]);
  expect(pdfDl.suggestedFilename()).toContain('.pdf');
  const pdfBytes = new Uint8Array(fs.readFileSync(await pdfDl.path()));
  expect(new TextDecoder('ascii').decode(pdfBytes.subarray(0, 5))).toBe('%PDF-');
  expect(pdfBytes.byteLength).toBeGreaterThan(5000);

  const pdfRaster = await rasterizePdfInEdge(context, pdfBytes, { dpi: 150 });
  expect(pdfRaster.numPages).toBe(1);
  expect(pdfRaster.fullText).toContain(customTitle);
  expect(pdfRaster.fullText).toContain('EJ JURIDISKT BINDANDE');
  expect(pdfRaster.fullText).toContain('Källa: Boverket, Planbestämmelsekatalogen');

  // 8d. JSON-sparning -> Rensa -> JSON-laddning
  const expectedCounts = await parseStudioCounts(page);
  const [jsonDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('save-illustration-json-btn').click(),
  ]);
  expect(jsonDl.suggestedFilename()).toContain('.json');
  const savedJsonPath = testInfo.outputPath('saved_illustration.json');
  await jsonDl.saveAs(savedJsonPath);
  const parsedJson = JSON.parse(fs.readFileSync(savedJsonPath, 'utf8')) as {
    version: number;
    layoutMode: string;
    studioStyleId: string;
    caption: { title: string; subtitle: string };
    trees: unknown[];
    areas: unknown[];
    lines: unknown[];
    texts: unknown[];
    details: unknown[];
  };
  expect(parsedJson.version).toBe(1);
  expect(parsedJson.layoutMode).toBe('frameless');
  expect(parsedJson.studioStyleId).toBe('tysk_wettbewerb');
  expect(parsedJson.caption.title).toBe(customTitle);
  expect(parsedJson.trees.length).toBe(expectedCounts.trees);
  expect(parsedJson.areas.length).toBe(expectedCounts.areas);
  expect(parsedJson.lines.length).toBe(expectedCounts.lines);
  expect(parsedJson.texts.length).toBe(expectedCounts.texts);
  expect(parsedJson.details.length).toBeGreaterThanOrEqual(1);

  await page.getByTestId('ill-clear-studio-btn').click();
  await expect.poll(() => parseStudioCounts(page)).toEqual({
    trees: 0,
    areas: 0,
    lines: 0,
    texts: 0,
  });

  const fcLoadJson = page.waitForEvent('filechooser');
  await page.getByTestId('load-illustration-json-btn').click();
  // Chrome på Linux avbryter filväljaren om sökvägen innehåller å/ä/ö
  // (testets utdatamapp heter «…läckage…»), så ladda från en ASCII-sökväg.
  const asciiJsonPath = path.join(os.tmpdir(), `plankan_ill_${Date.now()}.json`);
  fs.copyFileSync(savedJsonPath, asciiJsonPath);
  await (await fcLoadJson).setFiles(asciiJsonPath);
  await expect.poll(() => parseStudioCounts(page)).toEqual(expectedCounts);
  await expect(page.getByTestId('ill-caption-title-input')).toHaveValue(customTitle);

  // 9. Byt till Plankarta och Steg 6 Leverera: 0 studio-objekt läcker!
  await page.getByTestId('step4-tab-plankarta').click();
  await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();
  const [plankartaPdfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.getByTestId('export-sheet-pdf-btn').click(),
  ]);
  const plankartaPdfBytes = new Uint8Array(fs.readFileSync(await plankartaPdfDl.path()));
  const plankartaRaster = await rasterizePdfInEdge(context, plankartaPdfBytes, { dpi: 120 });
  expect(plankartaRaster.fullText).not.toContain('Solgård & Mötesplats');
  expect(plankartaRaster.fullText).not.toContain(customTitle);

  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();
  const [ngpDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-ngp-btn').click(),
  ]);
  const ngpRaw = fs.readFileSync(await ngpDl.path(), 'utf8');
  const ngpParsed = JSON.parse(ngpRaw) as {
    features: Array<{ id?: string; properties?: Record<string, unknown> }>;
  };
  expect(ngpParsed.features.length).toBe(baselineNgpCount);
  const ngpLower = ngpRaw.toLowerCase();
  expect(ngpLower).not.toContain('solgård');
  expect(ngpLower).not.toContain('tävlingsförslag');
  expect(ngpLower).not.toContain('lovtrad_tysk');
  expect(ngpLower).not.toContain('torgsten');
  expect(ngpLower).not.toContain('gangstrak');

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
