import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { isQgisPythonAvailable, pyInspectGpkg } from '../helpers/gpkgPyBridge';
import { rasterizePdfInEdge } from '../helpers/pdfRaster';
import { createNewPlan } from './helpers/newPlan';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const REVIEW_F7_DIR = path.join(ROOT_DIR, 'review', 'F7');
const LEVERERA_PNG_PATH = path.join(REVIEW_F7_DIR, 'f7_leverera.png');
const E2E_PDF_PATH = path.join(REVIEW_F7_DIR, 'f7_e2e_plankarta.pdf');
const E2E_PDF_150DPI_PATH = path.join(REVIEW_F7_DIR, 'f7_e2e_plankarta_150dpi.png');

const CSS_PX_PER_MM = 96.0 / 25.4;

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

async function submitNumericCmd(page: Page, cmd: string): Promise<void> {
  await page.locator('[data-testid="cad-command-input"]').fill(cmd);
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

async function drawValidSmallPlan(
  page: Page,
  planName: string,
  diarienummer: string,
): Promise<void> {
  await createNewPlan(page);
  await expect(page.locator('[data-testid="cad-tool-rail"]')).toBeVisible();
  await expect(page.locator('[data-testid="map-canvas"]')).toBeVisible();

  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
        return c?.dataset.scale ?? '';
      }),
    )
    .not.toBe('');

  // Draw planomrade 60 m x 40 m (E 142370..142430, N 6582380..6582420)
  await page.locator('[data-testid="tool-rect_3click"]').click();
  await page.locator('[data-testid="cad-target-layer-select"]').selectOption('planomrade');
  await submitNumericCmd(page, 'N 6582380 E 142370');
  await submitNumericCmd(page, '60 < 0');
  await submitNumericCmd(page, '40 < 90');

  await page.locator('[data-testid="cad-fit-btn"]').click();
  await page.waitForTimeout(80);

  // Split with anvandningsgrans at E = 142405
  await page.locator('[data-testid="tool-anvandningsgrans"]').click();
  await submitNumericCmd(page, 'N 6582380 E 142405');
  await submitNumericCmd(page, '40 < 90');
  await page.locator('[data-testid="cad-finish-draft-btn"]').click();

  // Fill West side -> B, East side -> GATA
  await page.locator('[data-testid="tool-magic_fill"]').click();
  await page.locator('[data-testid="cad-target-layer-select"]').selectOption('anvandningsomrade');
  await clickWorldOnCanvas(page, 142388, 6582400);
  await expect(page.locator('[data-testid="preset-use-B"]')).toBeVisible();
  await page.locator('[data-testid="preset-use-B"]').click();

  await clickWorldOnCanvas(page, 142418, 6582400);
  await expect(page.locator('[data-testid="preset-use-GATA"]')).toBeVisible();
  await page.locator('[data-testid="preset-use-GATA"]').click();

  // Draw egenskapsgrans box inside B & assign h₁ (16,5)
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
  await page.locator('[data-testid="assign-provision-btn"]').click();

  // Plan-wide administrativ bestammelse
  await page.locator('[data-testid="add-planwide-admin-btn"]').click();
  await expect(page.locator('[data-testid="admin-provisions-section"] ul li')).toHaveCount(1);

  // Plan metadata
  await page.locator('[data-testid="meta-plannamn-input"]').fill(planName);
  await page.locator('[data-testid="meta-kommunkod-input"]').fill('0000');
  await page.locator('[data-testid="meta-kommunnamn-input"]').fill('Testkommun');
  await page.locator('[data-testid="meta-diarienummer-input"]').fill(diarienummer);
  await page.waitForTimeout(100);
}

test.describe('F7 Offline Edge E2E', () => {
  test(
    'full chain empty->draw->Granska->Blad->Leverera (Help modal, Plankarta PDF 150 dpi, GPKG Python validation, NGP v4.1 GeoJSON, Delivery ZIP), < 12 MB & 0 console.log',
    async ({ context, page }, testInfo) => {
      expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
      const stat = fs.statSync(DIST_HTML_PATH);
      expect(stat.size).toBeLessThan(12 * 1024 * 1024);

      const html = fs.readFileSync(DIST_HTML_PATH, 'utf8');
      expect(/console\.log\s*\(/.test(html)).toBe(false);

      await page.setViewportSize({ width: 1440, height: 900 });

      const failedRequests: string[] = [];
      const pageErrors: string[] = [];
      await setupOfflineRouting(context, failedRequests);
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);

      // 1-2. Draw valid plan from scratch
      await drawValidSmallPlan(page, 'Kv. F7-Test', 'Dnr 2026-00001');

      // 3. Step 4 Granska -> 0 errors, green, attribution present
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
      const traffic = page.locator('[data-testid="validation-traffic-light"]');
      await expect(traffic).toBeVisible();
      await expect(traffic).toHaveAttribute('data-status', 'green');
      await expect(traffic).toContainText('Fel: 0');
      await expect(traffic).toContainText('1-till-1-tabell: Överensstämmer');
      await expect(traffic).toContainText('Källa: Boverket, Planbestämmelsekatalogen');

      // 4. Step 5 Blad preview
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
      await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();

      // 5. Step 6 Leverera
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();
      await expect(page.getByTestId('step5-readiness-card')).toBeVisible();
      await expect(page.getByTestId('step5-readiness-badge')).toContainText('Redo för leverans');
      await expect(page.getByTestId('step5-readiness-card')).toContainText('Godkänd (inga fel eller varningar)');

      // Help modal (?) opens & closes cleanly
      await page.getByTestId('help-btn').click();
      const helpModal = page.getByTestId('help-modal');
      await expect(helpModal).toBeVisible();
      await expect(helpModal).toContainText('Hjälp — Plankan');
      await helpModal.locator('button', { hasText: 'Stäng' }).click();
      await expect(helpModal).toBeHidden();

      fs.mkdirSync(REVIEW_F7_DIR, { recursive: true });
      await page.screenshot({ path: LEVERERA_PNG_PATH });
      expect(fs.existsSync(LEVERERA_PNG_PATH)).toBe(true);

      // Export Plankarta PDF -> rasterize at 150 dpi & check searchable Swedish text
      const [pdfDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-plankarta-pdf-btn').click(),
      ]);
      const pdfBytes = fs.readFileSync(await pdfDl.path());
      fs.writeFileSync(E2E_PDF_PATH, pdfBytes);
      expect(new TextDecoder('ascii').decode(pdfBytes.slice(0, 5))).toBe('%PDF-');

      const raster = await rasterizePdfInEdge(context, pdfBytes, { dpi: 150 });
      expect(raster.numPages).toBe(1);
      fs.writeFileSync(E2E_PDF_150DPI_PATH, raster.pngBuffer);
      const pdfText = raster.fullText;
      expect(pdfText).toContain('PLANBESTÄMMELSER');
      expect(pdfText).toContain('Kv. F7-Test');
      expect(pdfText).toContain('Dnr 2026-00001');
      expect(pdfText).toContain('B');
      expect(pdfText).toContain('GATA');
      expect(pdfText).toContain('Högsta nockhöjd är 16,5 meter');

      // Export pure Detaljplan .gpkg -> Python QGIS GDAL/OGR validation
      const [gpkgDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-plan-gpkg-btn').click(),
      ]);
      const savedGpkgPath = testInfo.outputPath('f7_e2e_detaljplan.gpkg');
      await gpkgDl.saveAs(savedGpkgPath);
      if (isQgisPythonAvailable()) {
        const pyResult = pyInspectGpkg(savedGpkgPath);
        expect(pyResult.validation.is_valid).toBe(true);
        expect(pyResult.validation.error_count).toBe(0);
        expect(Object.keys(pyResult.layers).filter((k) => k.startsWith('gk_'))).toEqual([]);
      } else {
        testInfo.annotations.push({ type: 'skip-qgis', description: 'QGIS Python saknas' });
      }

      // Export NGP v4.1 GeoJSON -> verify legal-only, attribution & features
      const [ngpDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-ngp-btn').click(),
      ]);
      const ngpJson = fs.readFileSync(await ngpDl.path(), 'utf8');
      const ngpParsed = JSON.parse(ngpJson) as {
        mediaType: string;
        planmetadata: { plannamn: string | null; kalla: string };
        features: Array<{ id: string; properties: Record<string, unknown> }>;
      };
      expect(ngpParsed.mediaType).toBe('application/vnd.lm.detaljplan.v4+json');
      expect(ngpParsed.planmetadata.plannamn).toBe('Kv. F7-Test');
      expect(ngpParsed.planmetadata.kalla).toBe('Källa: Boverket, Planbestämmelsekatalogen');
      expect(ngpParsed.features.length).toBeGreaterThanOrEqual(5);
      const forbidden = ngpParsed.features.filter((f) => {
        const typ = String(f.properties.objekt_typ ?? '').toLowerCase();
        const id = String(f.id ?? '').toLowerCase();
        return typ.includes('illustration') || typ.includes('byggratt') || id.startsWith('gk_');
      });
      expect(forbidden).toEqual([]);

      // Export Leveranspaket .zip & inspect contents
      const [zipDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-delivery-zip-btn').click(),
      ]);
      const zipBytes = fs.readFileSync(await zipDl.path());
      expect(zipBytes.byteLength).toBeGreaterThan(2000);
      expect(zipBytes[0]).toBe(0x50); // 'P'
      expect(zipBytes[1]).toBe(0x4b); // 'K'
      const zipEntries = unzipSync(new Uint8Array(zipBytes));
      expect(Object.keys(zipEntries).sort()).toEqual([
        'detaljplan.gpkg',
        'detaljplan_ngp_v4.geojson',
        'manifest.json',
        'plankarta.pdf',
      ]);
      const manifest = JSON.parse(new TextDecoder().decode(zipEntries['manifest.json'])) as {
        kalla: string;
        validation: { isValid: boolean; errorCount: number };
      };
      expect(manifest.kalla).toBe('Källa: Boverket, Planbestämmelsekatalogen');
      expect(manifest.validation.isValid).toBe(true);
      expect(manifest.validation.errorCount).toBe(0);

      expect(failedRequests).toEqual([]);
      expect(pageErrors).toEqual([]);
    },
  );

  test(
    'crash/close-tab recovery: IndexedDB plan_draft restores geometry, provisions & metadata on reopen',
    async ({ context, page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });

      const failedRequests: string[] = [];
      const pageErrors: string[] = [];
      await setupOfflineRouting(context, failedRequests);
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);

      await drawValidSmallPlan(page, 'Kv. F7-Krasch', 'Dnr 2026-00099');

      // Wait for debounced autosave (300 ms) + IndexedDB write completion
      await page.waitForTimeout(450);
      await expect(page.getByTestId('status-saved')).toHaveText(/Utkast i webbläsaren \d{2}:\d{2}/);
      await expect(page.getByTestId('status-file-state')).toHaveText('Fil: inte sparad');
      await page.waitForTimeout(100);

      // Simulate abrupt tab close (handle beforeunload dialog if triggered)
      page.once('dialog', (d) => void d.accept());
      await page.close({ runBeforeUnload: true });

      // Reopen a brand-new tab in the same browser context
      const page2 = await context.newPage();
      await page2.setViewportSize({ width: 1440, height: 900 });
      page2.on('pageerror', (err) => pageErrors.push(err.message));

      await page2.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
      await page2.evaluate(() => document.fonts.ready);

      const banner = page2.getByTestId('draft-recovery-banner');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('Återställ utkast');

      await page2.getByTestId('restore-draft-btn').click();
      await expect(page2.getByTestId('map-canvas')).toBeVisible();
      await page2.getByTestId('step2-tab-objekt').click();
      await expect(page2.getByTestId('meta-plannamn-input')).toHaveValue('Kv. F7-Krasch');
      await expect(page2.getByTestId('meta-diarienummer-input')).toHaveValue('Dnr 2026-00099');
      await expect(page2.locator('[data-testid="admin-provisions-section"] ul li')).toHaveCount(1);

      // Step 4 Granska validates restored plan cleanly
      await page2.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
      const traffic = page2.locator('[data-testid="validation-traffic-light"]');
      await expect(traffic).toBeVisible();
      await expect(traffic).toHaveAttribute('data-status', 'green');
      await expect(traffic).toContainText('Fel: 0');
      await expect(traffic).toContainText('1-till-1-tabell: Överensstämmer');

      await page2.close();
      expect(failedRequests).toEqual([]);
      expect(pageErrors).toEqual([]);
    },
  );

  test(
    'A3 & A4: unsaved-to-file guard, Ny plan placement/demotion, and browser-draft vs file status',
    async ({ context, page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });

      const failedRequests: string[] = [];
      const pageErrors: string[] = [];
      await setupOfflineRouting(context, failedRequests);
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);

      // Fresh start -> no unsaved confirm modal when clicking Ny plan
      await page.getByTestId('start-new-plan-btn').click();
      await expect(page.getByTestId('unsaved-confirm-dialog')).toHaveCount(0);
      await expect(page.getByTestId('kommun-dialog')).toBeVisible();
      await page.getByTestId('kommun-select').selectOption('0180');
      await page.getByTestId('new-plan-crs-select').selectOption('EPSG:3011');
      await page.getByTestId('kommun-confirm-btn').click();

      // Step 1: new-plan-btn is demoted from primary when a plan is already open
      const step1NewBtn = page.getByTestId('new-plan-btn');
      await expect(step1NewBtn).toBeVisible();
      await expect(step1NewBtn).not.toHaveClass(/pv-btn-primary/);

      // Wait for browser draft autosave -> status shows browser draft vs unsaved file
      await page.waitForTimeout(450);
      await expect(page.getByTestId('status-saved')).toHaveText(/Utkast i webbläsaren \d{2}:\d{2}/);
      await expect(page.getByTestId('status-file-state')).toHaveText('Fil: inte sparad');

      // Step 3: new-plan-btn and save-gpkg-btn are in separate toolbar groups (not adjacent)
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
      const nonAdjacent = await page.evaluate(() => {
        const newBtn = document.querySelector('[data-testid="new-plan-btn"]');
        const saveBtn = document.querySelector('[data-testid="save-gpkg-btn"]');
        if (!newBtn || !saveBtn) return false;
        const newGroup = newBtn.closest('.pv-map-toolbar-group');
        const saveGroup = saveBtn.closest('.pv-map-toolbar-group');
        return Boolean(newGroup && saveGroup && newGroup !== saveGroup);
      });
      expect(nonAdjacent).toBe(true);

      // Guard on Ny plan when unsaved -> Avbryt stays on current plan
      await page.getByTestId('new-plan-btn').click();
      await expect(page.getByTestId('unsaved-confirm-dialog')).toBeVisible();
      await page.getByTestId('unsaved-cancel-btn').click();
      await expect(page.getByTestId('unsaved-confirm-dialog')).toHaveCount(0);
      await expect(page.getByTestId('kommun-dialog')).toHaveCount(0);

      // Guard on Ny plan -> "Spara först" saves .gpkg and opens kommun-dialog
      await page.getByTestId('new-plan-btn').click();
      await expect(page.getByTestId('unsaved-confirm-dialog')).toBeVisible();
      const [dl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('unsaved-save-btn').click(),
      ]);
      expect(dl.suggestedFilename()).toMatch(/\.gpkg$/);
      await expect(page.getByTestId('status-file-state')).toHaveText(/Fil sparad \d{2}:\d{2}/);
      await expect(page.getByTestId('kommun-dialog')).toBeVisible();
      await page.getByTestId('kommun-cancel-btn').click();

      // Now hasUnsavedFileChanges is false -> Ny plan proceeds without unsaved-confirm-dialog
      await page.getByTestId('new-plan-btn').click();
      await expect(page.getByTestId('unsaved-confirm-dialog')).toHaveCount(0);
      await expect(page.getByTestId('kommun-dialog')).toBeVisible();
      await page.getByTestId('kommun-cancel-btn').click();

      expect(failedRequests).toEqual([]);
      expect(pageErrors).toEqual([]);
    },
  );

  test(
    'A1: kommun center origin, grundkarta-before-plan inheritance, and distant grundkarta relocation dialog',
    async ({ context, page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });

      const failedRequests: string[] = [];
      const pageErrors: string[] = [];
      await setupOfflineRouting(context, failedRequests);
      page.on('pageerror', (err) => pageErrors.push(err.message));

      const fixtureDxf = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_stockholm.dxf');
      expect(fs.existsSync(fixtureDxf)).toBe(true);
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plankan-e2e-a1-'));
      const dxfCopy = path.join(tmpDir, 'test_stockholm.dxf');
      fs.copyFileSync(fixtureDxf, dxfCopy);

      try {
        await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);

        // 1. Create Luleå (2580 / EPSG:3017) template plan -> centered near Luleå, not 142400/6582400
        await page.getByTestId('start-template-chip-bostadskvarter_gata').click();
        await page.getByTestId('kommun-select').selectOption('2580');
        await page.getByTestId('kommun-confirm-btn').click();
        await expect(page.getByTestId('map-canvas')).toBeVisible();

        const luleaCenter = await page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
          return {
            e: Number(c?.dataset.centerE ?? '0'),
            n: Number(c?.dataset.centerN ?? '0'),
          };
        });
        expect(luleaCenter.n).toBeGreaterThan(7250000);
        expect(luleaCenter.e).toBeGreaterThan(150000);

        // 2. Load Stockholm DXF grundkarta while Luleå plan exists -> relocate-plan-dialog appears
        await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();
        const [fc1] = await Promise.all([
          page.waitForEvent('filechooser'),
          page.getByTestId('open-grundkarta-btn').click(),
        ]);
        await fc1.setFiles(dxfCopy);

        const relocateDialog = page.getByTestId('relocate-plan-dialog');
        await expect(relocateDialog).toBeVisible({ timeout: 20_000 });
        await expect(relocateDialog).toContainText('km');
        await page.getByTestId('relocate-plan-confirm-btn').click();
        await expect(relocateDialog).toHaveCount(0);

        const relocatedCenter = await page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
          return {
            e: Number(c?.dataset.centerE ?? '0'),
            n: Number(c?.dataset.centerN ?? '0'),
          };
        });
        expect(relocatedCenter.n).toBeLessThan(6650000);
        expect(relocatedCenter.n).toBeGreaterThan(6500000);

        // Relocated plan validates cleanly in Granska (0 errors)
        await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
        const traffic = page.locator('[data-testid="validation-traffic-light"]');
        await expect(traffic).toHaveAttribute('data-status', 'green');
        await expect(traffic).toContainText('Fel: 0');

        // 3. Grundkarta-before-plan: fresh page -> open DXF -> create template -> inherits grundkarta center
        const page2 = await context.newPage();
        await page2.setViewportSize({ width: 1440, height: 900 });
        page2.on('pageerror', (err) => pageErrors.push(err.message));
        await page2.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
        await page2.evaluate(() => document.fonts.ready);

        const [fc2] = await Promise.all([
          page2.waitForEvent('filechooser'),
          page2.getByTestId('start-open-grundkarta-btn').click(),
        ]);
        await fc2.setFiles(dxfCopy);
        await expect(page2.getByTestId('start-view')).toHaveCount(0, { timeout: 20_000 });
        const gkTable2 = page2.getByTestId('grundkarta-layers-table');
        if (!(await gkTable2.isVisible())) {
          await page2.getByTestId('underlag-detail-toggle').click();
        }
        await expect(gkTable2).toBeVisible({ timeout: 20_000 });

        const gkCenter = await page2.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
          return {
            e: Number(c?.dataset.centerE ?? '0'),
            n: Number(c?.dataset.centerN ?? '0'),
          };
        });

        await page2.getByTestId('new-plan-btn').click();
        await page2.getByTestId('new-plan-template-bostadskvarter_gata').click();
        await page2.getByTestId('kommun-select').selectOption('0180');
        await page2.getByTestId('kommun-confirm-btn').click();
        await expect(page2.getByTestId('cad-tool-rail')).toBeVisible();

        const inheritedCenter = await page2.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
          return {
            e: Number(c?.dataset.centerE ?? '0'),
            n: Number(c?.dataset.centerN ?? '0'),
          };
        });
        expect(Math.hypot(inheritedCenter.e - gkCenter.e, inheritedCenter.n - gkCenter.n)).toBeLessThan(200);
        await page2.close();
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }

      expect(failedRequests).toEqual([]);
      expect(pageErrors).toEqual([]);
    },
  );
});
