import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { createNewPlan } from './helpers/newPlan';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const SCREENSHOT_DIR =
  process.env.SEKTIONS_SCREENSHOT_DIR || path.join(ROOT_DIR, 'review', 'sektioner');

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

async function runNumericCommands(page: Page, cmds: readonly string[]): Promise<void> {
  const inp = page.getByTestId('cad-command-input');
  const sub = page.getByTestId('cad-numeric-submit-btn');
  for (const cmd of cmds) {
    await inp.fill(cmd);
    await sub.click();
  }
  await page.getByTestId('cad-finish-draft-btn').click();
}

test('Sektioner, 3D-inset, AutoCAD-boxmarkering, Backspace+Undo, stackad egenskapslinje & extra lager', async ({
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

  // ---------------------------------------------------------------------------
  // 1. Steg 2 Teckenförklaring: Kryssrutor för extra gränser & illustration
  // ---------------------------------------------------------------------------
  await createNewPlan(page, { goToRita: false });
  await expect(page.getByTestId('legend-extra-toggles')).toBeVisible();

  const toggleAdm = page.getByTestId('legend-toggle-administrativ-grans');
  const toggleSek = page.getByTestId('legend-toggle-sekundar-egenskapsgrans');
  const toggleIllLinje = page.getByTestId('legend-toggle-illustration-linjer');
  const toggleIllText = page.getByTestId('legend-toggle-illustration-text');

  await expect(toggleAdm).not.toBeChecked();
  await expect(toggleSek).not.toBeChecked();
  await expect(toggleIllLinje).not.toBeChecked();
  await expect(toggleIllText).not.toBeChecked();

  await toggleAdm.check();
  await toggleSek.check();
  await toggleIllLinje.check();
  await toggleIllText.check();

  // Lägg till B (Bostäder), h₁ (14,5 m), Utfartsförbud och Stängsel i teckenförklaringen
  await page.getByTestId('legend-filter-anvandning').click();
  await page.getByTestId('legend-add-DP_KM_B2').click();

  await page.getByTestId('legend-filter-egenskap').click();
  await page.getByTestId('legend-add-DP_KM_Eg_Hojd_HogstaHojd_Nockhojd').click();
  await page.locator('[data-testid="legend-param-form"] input[type="text"]').first().fill('14,5');
  await page.getByTestId('legend-confirm-add').click();

  await page.getByTestId('legend-add-DP_KM_Eg_StangselUtfart_Utfart_UtfartForbud').click();
  await page.getByTestId('legend-add-DP_KM_Eg_StangselUtfart_Stangsel_Stangsel').click();

  const legendPanel = page.getByTestId('plan-legend-panel');
  await expect(legendPanel).toContainText('Bostäder');
  await expect(legendPanel).toContainText('h₁');
  await expect(legendPanel).toContainText('Utfartsförbud');
  await expect(legendPanel).toContainText('Stängsel');

  // Gå vidare till Steg 3 och verifiera att alla 4 extra verktygen syns i paletten
  await page.getByTestId('legend-go-to-draw-btn').click();
  await expect(page.getByTestId('rita-legend-palette')).toBeVisible();
  await expect(page.getByTestId('rita-legend-boundary-administrativ_grans')).toBeVisible();
  await expect(page.getByTestId('rita-legend-boundary-sekundar_egenskapsgrans')).toBeVisible();
  await expect(page.getByTestId('rita-legend-illustration-linje')).toBeVisible();
  await expect(page.getByTestId('rita-legend-illustration-text')).toBeVisible();
  await expect(page.getByTestId('tool-administrativ_grans')).toBeVisible();
  await expect(page.getByTestId('tool-illustration_linje')).toBeVisible();
  await expect(page.getByTestId('tool-illustration_text')).toBeVisible();

  const mapCanvas = page.getByTestId('map-canvas');
  await expect
    .poll(() => mapCanvas.evaluate((el) => (el as HTMLCanvasElement).dataset.scale ?? ''))
    .not.toBe('');

  // ---------------------------------------------------------------------------
  // 2. Steg 3 Rita plan: rita planområde, användning B, h₁, stackad egenskapslinje,
  //    extra gränser, illustration_linje & illustration_text
  // ---------------------------------------------------------------------------
  const { e0, n0 } = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
    const cE = Number(c?.dataset.centerE ?? '153800');
    const cN = Number(c?.dataset.centerN ?? '6580500');
    return { e0: cE - 40, n0: cN - 25 };
  });
  await page.getByTestId('rita-legend-boundary-planomradesgrans').click();
  await runNumericCommands(page, [`N ${n0} E ${e0}`, '80 < 0', '50 < 90', '80 < 180', '50 < 270']);

  // Inre egenskapsgräns för byggrätt [e0+12..e0+40, n0+10..n0+40]
  await page.getByTestId('rita-legend-boundary-egenskapsgrans').click();
  await runNumericCommands(page, [
    `N ${n0 + 10} E ${e0 + 12}`,
    '28 < 0',
    '30 < 90',
    '28 < 180',
    '30 < 270',
  ]);

  // Stämpla Bostäder (B) på hela planområdet och h₁ på inre byggrättsrutan
  const bBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Bostäder' }).first();
  await bBtn.click();
  const outerPt = await worldToCanvasClient(page, e0 + 60, n0 + 25);
  await page.mouse.click(outerPt.x, outerPt.y);
  await expect(bBtn).toContainText('(1 st)');

  const hBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'h₁' }).first();
  await hBtn.click();
  const innerPt = await worldToCanvasClient(page, e0 + 26, n0 + 25);
  await page.mouse.click(innerPt.x, innerPt.y);
  await expect(hBtn).toContainText('(1 st)');

  // Stacka två egenskapslinjer (Utfartsförbud + Stängsel) på samma nedre kant
  const botEdgePt = await worldToCanvasClient(page, e0 + 30, n0);
  const utfBtn = page
    .locator('[data-testid^="rita-legend-item-"]', { hasText: 'Utfartsförbud' })
    .first();
  await utfBtn.click();
  await page.mouse.click(botEdgePt.x, botEdgePt.y);
  await expect(utfBtn).toContainText('(1 st)');

  const stangselBtn = page
    .locator('[data-testid^="rita-legend-item-"]', { hasText: 'Stängsel' })
    .first();
  await stangselBtn.click();
  await page.mouse.click(botEdgePt.x, botEdgePt.y);
  await expect(stangselBtn).toContainText('(1 st)');

  // Verifiera att Markera (Q) visar båda staplade egenskapslinjerna i toolOptionsBar
  await page.getByTestId('tool-select').click();
  await page.mouse.click(botEdgePt.x, botEdgePt.y);
  await expect(page.getByTestId('cad-tool-options-bar')).toContainText('Egenskapslinjer (2):');
  await expect(page.getByTestId('cad-edge-stack-rm-0')).toBeVisible();
  await expect(page.getByTestId('cad-edge-stack-rm-1')).toBeVisible();

  // Rita Administrativ gräns (vertikal delning vid e0 + 48)
  await page.getByTestId('rita-legend-boundary-administrativ_grans').click();
  await runNumericCommands(page, [`N ${n0} E ${e0 + 48}`, '50 < 90']);

  // Rita Sekundär egenskapsgräns (horisontell linje i högra delen)
  await page.getByTestId('rita-legend-boundary-sekundar_egenskapsgrans').click();
  await runNumericCommands(page, [`N ${n0 + 25} E ${e0 + 50}`, '26 < 0']);

  // Rita Illustrationslinje (ej NGP)
  await page.getByTestId('rita-legend-illustration-linje').click();
  await runNumericCommands(page, [`N ${n0 + 12} E ${e0 + 52}`, '22 < 0']);

  // Placera Illustrationstext (ej NGP) via inline-textinput på kartan
  await page.getByTestId('rita-legend-illustration-text').click();
  const illTextWorldE = e0 + 62;
  const illTextWorldN = n0 + 36;
  const illTextPt = await worldToCanvasClient(page, illTextWorldE, illTextWorldN);
  await page.mouse.click(illTextPt.x, illTextPt.y);
  const inlineTextInp = page.getByTestId('cad-inline-text-input');
  await expect(inlineTextInp).toBeVisible();
  await inlineTextInp.fill('Gårdsträd & sittplats');
  await inlineTextInp.press('Enter');
  await expect(inlineTextInp).toHaveCount(0);

  // ---------------------------------------------------------------------------
  // 3. Markera (Q): AutoCAD blå window-box, grön crossing-box, Backspace + Undo,
  //    samt röd hover i soptunna
  // ---------------------------------------------------------------------------
  await page.getByTestId('tool-select').click();
  await expect(page.getByTestId('active-legend-banner')).toBeHidden();

  // Blå vänster -> höger window-box runt illustration_text (helt inuti rutan)
  const winTL = await worldToCanvasClient(page, illTextWorldE - 8, illTextWorldN + 6);
  const winBR = await worldToCanvasClient(page, illTextWorldE + 10, illTextWorldN - 6);
  await page.mouse.move(winTL.x, winTL.y);
  await page.mouse.down();
  await page.mouse.move(winBR.x, winBR.y, { steps: 6 });
  await expect(mapCanvas).toHaveAttribute('data-selection-box-mode', 'window');

  // Ta skärmdump (a): Steg 3 med aktiv AutoCAD-markeringsbox + extra linjer & illustrationstext
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const shotStep3Path = path.join(SCREENSHOT_DIR, 'step3_select_extra_lines.png');
  await page.screenshot({ path: shotStep3Path });

  await page.mouse.up();
  await expect(mapCanvas).toHaveAttribute('data-selected-count', '1');
  await expect(page.getByTestId('cad-status-text')).toContainText('inom ram');
  await expect(page.getByTestId('cad-delete-selection-btn')).toBeVisible();

  // Grön höger -> vänster crossing-box som korsar både illustrationslinjen och sekundärgränsen
  const crossTR = await worldToCanvasClient(page, e0 + 70, n0 + 28);
  const crossBL = await worldToCanvasClient(page, e0 + 55, n0 + 10);
  await page.mouse.move(crossTR.x, crossTR.y);
  await page.mouse.down();
  await page.mouse.move(crossBL.x, crossBL.y, { steps: 6 });
  await expect(mapCanvas).toHaveAttribute('data-selection-box-mode', 'crossing');
  await page.mouse.up();
  await expect(page.getByTestId('cad-status-text')).toContainText('korsande');
  await expect
    .poll(async () =>
      Number(await mapCanvas.evaluate((el) => (el as HTMLCanvasElement).dataset.selectedCount ?? '0')),
    )
    .toBeGreaterThanOrEqual(2);

  // Markera enbart illustrationslinjen med window-box, radera med Backspace och ångra med Undo!
  const illWinTL = await worldToCanvasClient(page, e0 + 50, n0 + 15);
  const illWinBR = await worldToCanvasClient(page, e0 + 76, n0 + 9);
  await page.mouse.move(illWinTL.x, illWinTL.y);
  await page.mouse.down();
  await page.mouse.move(illWinBR.x, illWinBR.y, { steps: 5 });
  await page.mouse.up();
  await expect(mapCanvas).toHaveAttribute('data-selected-count', '1');

  await page.keyboard.press('Backspace');
  await expect(mapCanvas).toHaveAttribute('data-selected-count', '0');
  await expect(page.getByTestId('cad-status-text')).toContainText('Tog bort');

  // Undo återställer illustrationslinjen
  await page.getByTestId('cad-undo-btn').click();
  await page.mouse.move(illWinTL.x, illWinTL.y);
  await page.mouse.down();
  await page.mouse.move(illWinBR.x, illWinBR.y, { steps: 5 });
  await page.mouse.up();
  await expect(mapCanvas).toHaveAttribute('data-selected-count', '1');

  // Röd hover i soptunna (tool-delete)
  await page.getByTestId('tool-delete').click();
  await page.mouse.move(innerPt.x, innerPt.y);
  await expect
    .poll(() =>
      mapCanvas.evaluate((el) => (el as HTMLCanvasElement).dataset.deleteHoverLabel ?? ''),
    )
    .toContain('Ta bort');

  // Fyll i obligatoriskt diarienummer i Objekt-fliken så planen kan levereras
  await page.getByTestId('tool-select').click();
  await page.mouse.click(innerPt.x, innerPt.y);
  await page.getByTestId('step2-tab-objekt').click();
  await page.getByTestId('meta-diarienummer-input').fill('S-Dp 2026-00999');

  // ---------------------------------------------------------------------------
  // 4. Kontrollera att detaljplan_ngp_v4.geojson ALDRIG innehåller illustration_*
  // ---------------------------------------------------------------------------
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();
  const [ngpDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-ngp-btn').click(),
  ]);
  const ngpRaw = fs.readFileSync(await ngpDl.path(), 'utf8');
  const ngpParsed = JSON.parse(ngpRaw) as {
    features: Array<{ id?: string; properties?: Record<string, unknown> }>;
  };
  expect(ngpParsed.features.length).toBeGreaterThanOrEqual(3);
  const leakedIllustration = ngpParsed.features.filter((f) => {
    const serialized = JSON.stringify(f).toLowerCase();
    return serialized.includes('illustration_') || serialized.includes('gårdsträd');
  });
  expect(leakedIllustration).toEqual([]);

  // ---------------------------------------------------------------------------
  // 5. Steg 5 Plankarta: Visa snittlinjer (A–A') & 3D-illustration längst ner + PDF
  // ---------------------------------------------------------------------------
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
  const sheetCanvas = page.getByTestId('sheet-preview-canvas');
  await expect(sheetCanvas).toBeVisible();

  await page.getByTestId('sheet-show-section-lines').check();
  await page.getByTestId('sheet-show-3d-inset').check();

  await expect(sheetCanvas).toHaveAttribute('data-show-section-lines', 'true');
  await expect(sheetCanvas).toHaveAttribute('data-show3d-inset', 'true');
  await expect(sheetCanvas).toHaveAttribute('data-has3d-inset-image', 'true', { timeout: 10_000 });
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );

  // Ta skärmdump (b): Plankarta med röd snittlinje A–A' och 3D-inset längst ner
  const shotPlankartaPath = path.join(SCREENSHOT_DIR, 'step5_plankarta_section_3d.png');
  await page.screenshot({ path: shotPlankartaPath });

  // Exportera Plankarta PDF och verifiera > 0 bytes, laddningsbar & inbäddad 3D-bild
  const [plankartaPdfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.getByTestId('export-sheet-pdf-btn').click(),
  ]);
  const plankartaPdfBytes = fs.readFileSync(await plankartaPdfDl.path());
  expect(plankartaPdfBytes.byteLength).toBeGreaterThan(2000);
  expect(new TextDecoder('ascii').decode(plankartaPdfBytes.slice(0, 5))).toBe('%PDF-');
  const loadedPlankartaPdf = await PDFDocument.load(plankartaPdfBytes);
  expect(loadedPlankartaPdf.getPageCount()).toBe(1);
  const plankartaRawLatin1 = new TextDecoder('latin1').decode(plankartaPdfBytes);
  expect(plankartaRawLatin1).toContain('/Subtype /Image');

  // ---------------------------------------------------------------------------
  // 6. Steg 5 5:e flik Sektioner: lägesväxling, Vänd ↔, skala 1,5×, SVG/PNG/PDF
  // ---------------------------------------------------------------------------
  await page.getByTestId('step4-tab-sektioner').click();
  const secCanvas = page.getByTestId('sektion-preview-canvas');
  await expect(secCanvas).toBeVisible();
  await expect(page.getByTestId('sektion-keymap-canvas')).toBeVisible();

  await page.getByTestId('sektion-mode-legal').click();
  await expect(secCanvas).toHaveAttribute('data-section-mode', 'legal');

  await page.getByTestId('sektion-mode-illustrative').click();
  await expect(secCanvas).toHaveAttribute('data-section-mode', 'illustrative');

  await page.getByTestId('sektion-mode-combined').click();
  await expect(secCanvas).toHaveAttribute('data-section-mode', 'combined');

  await page.getByTestId('sektion-flip-btn').click();
  await expect(secCanvas).toHaveAttribute('data-section-flip', 'true');

  await page.getByTestId('sektion-vscale-select').selectOption('1.5');
  await expect(secCanvas).toHaveAttribute('data-section-vscale', '1.5');
  await expect(page.getByTestId('sektion-summary-meta')).toContainText('1,5×');

  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );

  // Ta skärmdump (c): Steg 5 Sektioner-fliken i kombinerat läge
  const shotSektionPath = path.join(SCREENSHOT_DIR, 'step5_sektioner_combined.png');
  await page.screenshot({ path: shotSektionPath });

  // Exportera SVG, PNG och PDF från Sektioner-fliken
  const [svgDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-sektion-svg-btn').click(),
  ]);
  const svgText = fs.readFileSync(await svgDl.path(), 'utf8');
  expect(svgText.length).toBeGreaterThan(200);
  expect(svgText).toContain('<svg');
  expect(svgText).toContain('</svg>');

  const [pngDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-sektion-png-btn').click(),
  ]);
  const pngBytes = fs.readFileSync(await pngDl.path());
  expect(pngBytes.byteLength).toBeGreaterThan(500);
  expect(pngBytes[0]).toBe(0x89);
  expect(pngBytes[1]).toBe(0x50);
  expect(pngBytes[2]).toBe(0x4e);
  expect(pngBytes[3]).toBe(0x47);

  const [secPdfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.getByTestId('export-sektion-pdf-btn').click(),
  ]);
  const secPdfBytes = fs.readFileSync(await secPdfDl.path());
  expect(secPdfBytes.byteLength).toBeGreaterThan(1000);
  expect(new TextDecoder('ascii').decode(secPdfBytes.slice(0, 5))).toBe('%PDF-');
  const loadedSecPdf = await PDFDocument.load(secPdfBytes);
  expect(loadedSecPdf.getPageCount()).toBe(1);

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
