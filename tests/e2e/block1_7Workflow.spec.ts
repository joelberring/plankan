import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'test-results', 'fas1_4_screenshots');

const CSS_PX_PER_MM = 96.0 / 25.4;

async function setupOfflineRouting(
  context: BrowserContext,
  blockedUrls: string[],
): Promise<void> {
  await context.route('**', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    blockedUrls.push(u);
    return route.abort();
  });
}

async function settleFrames(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

async function saveShot(page: Page, fileName: string): Promise<string> {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await settleFrames(page);
  const outPath = path.join(SCREENSHOT_DIR, fileName);
  await page.screenshot({ path: outPath });
  expect(fs.existsSync(outPath)).toBe(true);
  return outPath;
}

async function clickWorldOnCanvas(page: Page, worldE: number, worldN: number): Promise<void> {
  const coords = await page.evaluate(
    ({ targetE, targetN, cssPxPerMm }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
      if (!canvas) throw new Error('map-canvas not found');
      const rect = canvas.getBoundingClientRect();
      const centerE = Number(canvas.dataset.centerE ?? '150000');
      const centerN = Number(canvas.dataset.centerN ?? '6580000');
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

async function submitNumericCmd(page: Page, cmd: string): Promise<void> {
  await page.getByTestId('cad-command-input').fill(cmd);
  await page.getByTestId('cad-numeric-submit-btn').click();
}

async function assertGrafiskFormAndLayout(
  page: Page,
  contextLabel: string,
  opts: { readonly checkHeader?: boolean } = {},
): Promise<void> {
  const report = await page.evaluate(
    ({ checkHeader }) => {
      const violations: string[] = [];
      const rootStyle = window.getComputedStyle(document.documentElement);
      const tokenChecks: Array<[string, string]> = [
        ['--bg-paper', '#f8f9fa'],
        ['--accent-slate', '#1f2933'],
        ['--accent-sage-fg', '#2e6b55'],
        ['--radius-card', '12px'],
        ['--radius-control', '8px'],
      ];
      for (const [token, expected] of tokenChecks) {
        const val = rootStyle.getPropertyValue(token).trim().toLowerCase();
        if (val !== expected) {
          violations.push(`token ${token}=${val || '(empty)'} != ${expected}`);
        }
      }

      const cardSelectors = '.pv-card:not(.pv-map-card):not(.pv-cad-card), .pv-modal, .sv-card';
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(cardSelectors))) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        if (!st.borderRadius || st.borderRadius === '0px') {
          violations.push(`expected rounded Nordisk Studio card radius on ${el.tagName}.${el.className}`);
        }
        const bg = st.backgroundColor.toLowerCase();
        if (bg === 'rgb(255, 248, 238)' || bg === 'rgb(249, 233, 210)' || bg === 'rgb(43, 26, 18)') {
          violations.push(`legacy brown/sand backgroundColor=${bg} on ${el.tagName}.${el.className}`);
        }
        if (violations.length >= 10) break;
      }

      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 2;
      let headerOverflow = false;
      if (checkHeader) {
        const hdr = document.querySelector<HTMLElement>('.pv-header');
        if (hdr && hdr.scrollWidth > hdr.clientWidth + 2) {
          headerOverflow = true;
        }
      }
      const bodyText = document.body?.innerText ?? '';
      const hasNaN = /\bNaN\b/.test(bodyText);
      const hasUndefined = /\bundefined\b/.test(bodyText);

      return { violations, overflowX, headerOverflow, hasNaN, hasUndefined };
    },
    { checkHeader: opts.checkHeader ?? true },
  );

  expect(report.violations, `${contextLabel}: Nordisk Arkitektstudio CSS violations`).toEqual([]);
  expect(report.overflowX, `${contextLabel}: horizontal document overflow`).toBe(false);
  expect(report.headerOverflow, `${contextLabel}: header horizontal overflow`).toBe(false);
  expect(report.hasNaN, `${contextLabel}: unexpected NaN in UI`).toBe(false);
  expect(report.hasUndefined, `${contextLabel}: unexpected undefined in UI`).toBe(false);
}

test.describe('Block 1-7 (Fas 1-4) Full End-to-End Workflow', () => {
  test(
    'Planmallar, Pipett + Objektfokus, 3D Höjdskikt, Auto-laga + Nyckeltal, Soltimmeskarta, DXF/Samrådsvy/Planbeskrivning ZIP, AI-secret isolation & NGP Re-import',
    async ({ context, page }, testInfo) => {
      test.setTimeout(120_000);
      expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);

      await page.setViewportSize({ width: 1440, height: 900 });

      const blockedUrls: string[] = [];
      const pageErrors: string[] = [];
      const consoleErrors: string[] = [];
      await setupOfflineRouting(context, blockedUrls);
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
      await settleFrames(page);

      // ---------------------------------------------------------------------
      // 1. Planmallar in Ny plan dialog (bostadskvarter_gata -> Step 3 -> Step 4 0 errors)
      // ---------------------------------------------------------------------
      await page.getByTestId('start-new-plan-btn').click();
      const dialog = page.getByTestId('kommun-dialog');
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId('new-plan-template-grid')).toBeVisible();
      await expect(page.getByTestId('new-plan-template-tom')).toBeVisible();
      await expect(page.getByTestId('new-plan-template-bostadskvarter_gata')).toBeVisible();
      await expect(page.getByTestId('new-plan-template-blandstad_bc')).toBeVisible();
      await expect(page.getByTestId('new-plan-template-skola_park')).toBeVisible();

      await page.getByTestId('kommun-select').selectOption('0180');
      await page.getByTestId('new-plan-name').fill('Kv. Block1-7 Test');
      await page.getByTestId('new-plan-crs-select').selectOption('EPSG:3011');
      await page.getByTestId('new-plan-template-bostadskvarter_gata').click();

      await assertGrafiskFormAndLayout(page, 'Ny plan dialog (1440x900)');
      await saveShot(page, '01_ny_plan_templates_1440x900.png');

      await page.getByTestId('kommun-confirm-btn').click();
      await expect(dialog).toHaveCount(0);

      // Template opens in Step 3 Rita plan with valid map-canvas
      await expect(page.getByTestId('cad-tool-rail')).toBeVisible();
      const mapCanvas = page.getByTestId('map-canvas');
      await expect(mapCanvas).toBeVisible();
      await expect
        .poll(() => mapCanvas.evaluate((c) => (c as HTMLCanvasElement).dataset.scale ?? ''))
        .not.toBe('');

      const originBounds = await mapCanvas.evaluate((c) => {
        const el = c as HTMLCanvasElement;
        const ce = Number(el.dataset.centerE ?? '0');
        const cn = Number(el.dataset.centerN ?? '0');
        // bostadskvarter_gata is [ox, oy] .. [ox+120, oy+100], centered at (ox+60, oy+50)
        return { ce, cn, ox: ce - 60, oy: cn - 50 };
      });

      // Verify Step 4 Granska starts at 0 errors immediately from template
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
      const traffic = page.getByTestId('validation-traffic-light');
      await expect(traffic).toBeVisible();
      await expect(traffic).toHaveAttribute('data-status', 'green');
      await expect(traffic).toContainText('Fel: 0');

      // Back to Step 3 Rita plan
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
      await expect(page.getByTestId('rita-legend-palette')).toBeVisible();

      // ---------------------------------------------------------------------
      // 2. Objektfokus (rita-legend-focus-*) + Pipett (tool-pipette / I)
      // ---------------------------------------------------------------------
      const focusBtns = page.locator('[data-testid^="rita-legend-focus-"]');
      expect(await focusBtns.count()).toBeGreaterThanOrEqual(4);

      const gataRow = page.locator('.pv-rita-legend-row', { hasText: 'Gata' }).first();
      const gataFocusBtn = gataRow.locator('[data-testid^="rita-legend-focus-"]');
      await gataFocusBtn.click();
      await expect(gataFocusBtn).toHaveClass(/is-active/);
      await expect(page.getByTestId('cad-status-text')).toContainText('Objektfokus');
      await expect
        .poll(async () => Number((await mapCanvas.getAttribute('data-selected-count')) ?? '0'))
        .toBeGreaterThanOrEqual(1);

      // Fit plan again so coordinates match view cleanly
      await page.getByTestId('cad-fit-btn').click();
      await settleFrames(page);

      // Activate Pipette via keyboard shortcut 'i' (also verify tool-pipette becomes active)
      await page.keyboard.press('i');
      await expect(page.getByTestId('tool-pipette')).toHaveClass(/is-active/);

      // Click inside GATA (ox + 60, oy + 7) with Pipette
      await clickWorldOnCanvas(page, originBounds.ox + 60, originBounds.oy + 7);
      await expect(page.getByTestId('cad-status-text')).toContainText('GATA');
      await expect(page.getByTestId('active-legend-banner')).toContainText('GATA');

      // ---------------------------------------------------------------------
      // 3. 3D Höjdskikt (rita-zlayer-preset-upper, rita-zlayer-preset-underground, rita-zlayer-cycle-btn)
      // ---------------------------------------------------------------------
      // Give underlying GATA polygon explicit ground vertical bounds 0..10 m so vertical stacking passes Granska
      await page.getByTestId('tool-select').click();
      await clickWorldOnCanvas(page, originBounds.ox + 60, originBounds.oy + 7);
      await page.getByTestId('step2-tab-objekt').click();
      await page.getByTestId('vertikal-min-input').fill('0');
      await page.getByTestId('vertikal-max-input').fill('10');
      await page.getByRole('button', { name: 'Spara höjdgräns' }).click();

      // Switch back to Teckenförklaring tab
      await page.getByTestId('step2-tab-teckenforklaring').click();
      await expect(page.getByTestId('rita-zlayer-box')).toBeVisible();

      // Preset: Övre plan (+10..+30 m)
      await page.getByTestId('rita-zlayer-preset-upper').click();
      await expect(page.getByTestId('rita-zlayer-min')).toHaveValue('10');
      await expect(page.getByTestId('rita-zlayer-max')).toHaveValue('30');

      // Select Bostäder (B) and draw an upper-level 3D rectangle stacked over GATA
      const bItemBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Bostäder' }).first();
      await bItemBtn.click();
      await page.getByTestId('legend-mode-rect').click();
      await submitNumericCmd(page, `N ${originBounds.oy + 3} E ${originBounds.ox + 35}`);
      await submitNumericCmd(page, '30 < 0');
      await submitNumericCmd(page, '8 < 90');

      // Preset: Under mark (-6..0 m) stacked under the same GATA footprint (B & rect_3click stay active)
      await page.getByTestId('rita-zlayer-preset-underground').click();
      await expect(page.getByTestId('rita-zlayer-min')).toHaveValue(/^[−-]6$/);
      await expect(page.getByTestId('rita-zlayer-max')).toHaveValue('0');

      await submitNumericCmd(page, `N ${originBounds.oy + 4} E ${originBounds.ox + 40}`);
      await submitNumericCmd(page, '20 < 0');
      await submitNumericCmd(page, '6 < 90');

      // Reset active vertical preset back to ground
      await page.getByTestId('rita-zlayer-preset-ground').click();
      await expect(page.getByTestId('rita-zlayer-min')).toHaveValue('');
      await expect(page.getByTestId('rita-zlayer-max')).toHaveValue('');

      // Select the stacked spot -> rita-zlayer-cycle-btn appears and cycles between stacked layers
      await page.getByTestId('tool-select').click();
      await clickWorldOnCanvas(page, originBounds.ox + 50, originBounds.oy + 7);
      const cycleBtn = page.getByTestId('rita-zlayer-cycle-btn');
      await expect(cycleBtn).toBeVisible();
      await cycleBtn.click();
      await expect(page.getByTestId('cad-status-text')).toContainText('Skikt ');

      await assertGrafiskFormAndLayout(page, 'Step 3 Rita plan (1440x900)');
      await saveShot(page, '02_step3_rita_3d_pipette_1440x900.png');

      await page.setViewportSize({ width: 1100, height: 800 });
      await assertGrafiskFormAndLayout(page, 'Step 3 Rita plan (1100x800)');
      await saveShot(page, '03_step3_rita_1100x800.png');
      await page.setViewportSize({ width: 1440, height: 900 });

      // ---------------------------------------------------------------------
      // 4. Step 4 Granska: 0 errors with stacked 3D polygons, Auto-laga topologi & Nyckeltal
      // ---------------------------------------------------------------------
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
      await expect(traffic).toBeVisible();
      await expect(traffic).toHaveAttribute('data-status', 'green');
      await expect(traffic).toContainText('Fel: 0');

      // Auto-laga topologi preserves vertically stacked layers & reports summary
      await page.getByTestId('granska-auto-repair-btn').click();
      const repairSummary = page.getByTestId('granska-repair-summary');
      await expect(repairSummary).toBeVisible();
      await expect(traffic).toHaveAttribute('data-status', 'green');
      await expect(traffic).toContainText('Fel: 0');

      // Nyckeltal & Berörda fastigheter controls + copy/CSV
      const kfCard = page.getByTestId('granska-key-figures');
      await expect(kfCard).toBeVisible();
      await expect(page.getByTestId('kf-kpi-grid')).toBeVisible();
      await expect(page.getByTestId('kf-usage-table')).toBeVisible();
      const beforeKpiText = await page.getByTestId('kf-kpi-grid').innerText();

      await page.getByTestId('kf-floor-height').fill('3.5');
      await page.getByTestId('kf-apartment-size').fill('55');
      await page.getByTestId('kf-adjacent-buffer').fill('25');
      await expect
        .poll(() => page.getByTestId('kf-kpi-grid').innerText())
        .not.toBe(beforeKpiText);

      // Copy table button (handles browser clipboard or clean feedback banner without errors)
      await page.getByTestId('kf-copy-table-btn').click();

      // Download Nyckeltal CSV
      const [kfCsvDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('kf-download-csv-btn').click(),
      ]);
      const kfCsvText = fs.readFileSync(await kfCsvDl.path(), 'utf8');
      expect(kfCsvText).toContain('Planområde');
      expect(kfCsvText).toContain('GATA');
      expect(kfCsvText).toContain('Källa: Boverket, Planbestämmelsekatalogen');

      await assertGrafiskFormAndLayout(page, 'Step 4 Granska (1440x900)');
      await kfCard.scrollIntoViewIfNeeded();
      await saveShot(page, '04_step4_granska_keyfigures_1440x900.png');

      await page.setViewportSize({ width: 1100, height: 800 });
      await assertGrafiskFormAndLayout(page, 'Step 4 Granska (1100x800)');
      await saveShot(page, '05_step4_granska_1100x800.png');
      await page.setViewportSize({ width: 1440, height: 900 });

      // ---------------------------------------------------------------------
      // 5. Step 5 Blad: Soltimmeskarta (>= 5 h) + Sektioner profile initialization
      // ---------------------------------------------------------------------
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
      await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();

      // Initialize & commit default section profile (A-A') so Sektioner attachment & Samrådsvy have cross-section data
      await page.getByTestId('step4-tab-sektioner').click();
      await expect(page.getByTestId('sektion-preview-canvas')).toBeVisible();
      await page.getByTestId('sektion-flip-btn').click();

      // Switch to Solstudie -> Soltimmeskarta (>= 5 h)
      await page.getByTestId('step4-tab-solstudie').click();
      await expect(page.getByTestId('solstudie-preview-canvas')).toBeVisible();
      await page.getByTestId('sol-mode-sunhours').click();

      const kpis = page.getByTestId('sol-sunhours-kpis');
      await expect(kpis).toBeVisible();
      await expect(page.getByTestId('sol-kpi-open-area')).toContainText('m²');
      await expect(page.getByTestId('sol-kpi-area-ge5h')).toContainText('m²');
      await expect(page.getByTestId('sol-kpi-share-ge5h')).toContainText('%');

      const [sunHoursPdfDl] = await Promise.all([
        page.waitForEvent('download', { timeout: 15_000 }),
        page.getByTestId('sol-sunhours-export-pdf-btn').click(),
      ]);
      const sunHoursPdfBytes = fs.readFileSync(await sunHoursPdfDl.path());
      expect(new TextDecoder('ascii').decode(sunHoursPdfBytes.slice(0, 5))).toBe('%PDF-');
      const sunPdfDoc = await PDFDocument.load(sunHoursPdfBytes);
      expect(sunPdfDoc.getPageCount()).toBe(1);

      await assertGrafiskFormAndLayout(page, 'Step 5 Soltimmeskarta (1440x900)');
      await saveShot(page, '06_step5_soltimmeskarta_1440x900.png');

      await page.setViewportSize({ width: 1100, height: 800 });
      await assertGrafiskFormAndLayout(page, 'Step 5 Soltimmeskarta (1100x800)');
      await saveShot(page, '07_step5_soltimmeskarta_1100x800.png');
      await page.setViewportSize({ width: 1440, height: 900 });

      // ---------------------------------------------------------------------
      // 6. Step 6 Leverera: Planbeskrivning (BFS 2020:8), AI-secret isolation,
      //    DXF, Samrådsvy, NGP GeoJSON, and full selectable ZIP
      // ---------------------------------------------------------------------
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();
      await expect(page.getByTestId('step5-readiness-card')).toBeVisible();
      await expect(page.getByTestId('step5-readiness-badge')).toContainText('Redo för leverans');

      // Planbeskrivning panel
      const pbPanel = page.getByTestId('pb-panel');
      await expect(pbPanel).toBeVisible();
      await page.getByTestId('pb-create-draft-btn').click();
      await expect(page.getByTestId('pb-section-list')).toBeVisible();
      await page.getByTestId('pb-offline-tag-btn').click();
      await expect(page.getByTestId('pb-readiness-status')).toContainText('Klar för leverans');

      // Enter dummy API key & offline endpoint -> verify consent gating, deterministic fallback and zero key leakage
      const DUMMY_API_KEY = 'sk-dummy-secret-block17-never-leak-987654';
      await page.getByTestId('pb-ai-endpoint').fill('http://127.0.0.1:9/offline');
      await page.getByTestId('pb-ai-model').fill('test-model');
      await page.getByTestId('pb-ai-key').fill(DUMMY_API_KEY);
      await expect(page.getByTestId('pb-ai-tag-btn')).toBeDisabled();
      await page.getByTestId('ai-external-consent-checkbox').check();
      await expect(page.getByTestId('pb-ai-tag-btn')).toBeEnabled();
      await page.getByTestId('pb-ai-tag-btn').click();
      await expect(page.getByTestId('step5-feedback')).toContainText('offline-autotaggning');
      await expect(page.getByTestId('pb-readiness-status')).toContainText('Klar för leverans');

      // Verify dummy API key is NOT in localStorage, sessionStorage, IndexedDB, or visible DOM text
      const storageLeakCheck = await page.evaluate(async (secret) => {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i) ?? '';
          const v = localStorage.getItem(k) ?? '';
          if (k.includes(secret) || v.includes(secret)) return `localStorage:${k}`;
        }
        for (let i = 0; i < sessionStorage.length; i++) {
          const k = sessionStorage.key(i) ?? '';
          const v = sessionStorage.getItem(k) ?? '';
          if (k.includes(secret) || v.includes(secret)) return `sessionStorage:${k}`;
        }
        const domText = document.body?.innerText ?? '';
        if (domText.includes(secret)) return 'domText';
        // Check IndexedDB plankan_drafts
        const idbLeak = await new Promise<string | null>((resolve) => {
          const req = indexedDB.open('keyval-store');
          req.onerror = () => resolve(null);
          req.onsuccess = () => {
            const db = req.result;
            const stores = Array.from(db.objectStoreNames);
            if (stores.length === 0) {
              db.close();
              resolve(null);
              return;
            }
            const tx = db.transaction(stores, 'readonly');
            let found: string | null = null;
            for (const sName of stores) {
              const cursorReq = tx.objectStore(sName).openCursor();
              cursorReq.onsuccess = () => {
                const cursor = cursorReq.result;
                if (!cursor) return;
                if (JSON.stringify(cursor.value).includes(secret)) {
                  found = `idb:${sName}:${String(cursor.key)}`;
                }
                cursor.continue();
              };
            }
            tx.oncomplete = () => {
              db.close();
              resolve(found);
            };
            tx.onerror = () => {
              db.close();
              resolve(null);
            };
          };
        });
        return idbLeak;
      }, DUMMY_API_KEY);
      expect(storageLeakCheck, 'API key must NEVER persist to storage or DOM').toBeNull();

      // Export Planbeskrivning tagged .docx
      const [pbDocxDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('pb-export-tagged-docx-btn').click(),
      ]);
      const pbDocxBytes = fs.readFileSync(await pbDocxDl.path());
      expect(pbDocxBytes[0]).toBe(0x50);
      expect(pbDocxBytes[1]).toBe(0x4b);
      const docxEntries = unzipSync(new Uint8Array(pbDocxBytes));
      const docXml = new TextDecoder().decode(docxEntries['word/document.xml']);
      expect(docXml).toContain('<w:sdt>');
      expect(docXml).toContain('bfs2020_8|');
      expect(docxEntries['customXml/item1.xml']).toBeDefined();
      expect(docXml).not.toContain(DUMMY_API_KEY);

      // Export NGP Planbeskrivning 2.0 JSON
      const [pbNgpV2Dl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('pb-export-ngp-v2-btn').click(),
      ]);
      const pbNgpV2Raw = fs.readFileSync(await pbNgpV2Dl.path(), 'utf8');
      expect(pbNgpV2Raw).not.toContain(DUMMY_API_KEY);
      const pbNgpV2 = JSON.parse(pbNgpV2Raw) as {
        mediaType: string;
        kalla: string;
        textavsnitt: Array<{ tema_id: string | null }>;
      };
      expect(pbNgpV2.mediaType).toBe('application/vnd.lm.planbeskrivning.v2+json');
      expect(pbNgpV2.kalla).toBe('Källa: Boverket, Planbestämmelsekatalogen');
      expect(pbNgpV2.textavsnitt.length).toBeGreaterThanOrEqual(4);

      // Export ngp_manifest.json
      const [ngpManifestDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('pb-export-ngp-manifest-btn').click(),
      ]);
      const ngpManifestRaw = fs.readFileSync(await ngpManifestDl.path(), 'utf8');
      expect(ngpManifestRaw).not.toContain(DUMMY_API_KEY);
      const ngpManifest = JSON.parse(ngpManifestRaw) as {
        status: string;
        kalla: string;
        files: Record<string, { sha256: string; bytes: number }>;
      };
      expect(ngpManifest.status).toBe('NGP_READY');
      expect(ngpManifest.kalla).toBe('Källa: Boverket, Planbestämmelsekatalogen');
      expect(ngpManifest.files['planbeskrivning_ngp_v2.json']?.sha256).toMatch(/^[0-9a-f]{64}$/);

      // Export DXF
      const [dxfDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-dxf-btn').click(),
      ]);
      const dxfText = fs.readFileSync(await dxfDl.path(), 'utf8');
      expect(dxfText).toContain('DP_PLANOMRADE');
      expect(dxfText).toContain('DP_ANVANDNING');
      expect(dxfText).toContain('DP_TEXT');
      expect(dxfText).toContain('DP_BYGGRATT_3D');

      // Export Samrådsvy HTML and open it in an offline Playwright page
      const [samradDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-samradsvy-btn').click(),
      ]);
      const savedSamradPath = testInfo.outputPath('samradsvy.html');
      await samradDl.saveAs(savedSamradPath);
      const samradHtml = fs.readFileSync(savedSamradPath, 'utf8');
      expect(samradHtml).not.toContain(DUMMY_API_KEY);
      expect(samradHtml).toContain('Källa: Boverket, Planbestämmelsekatalogen');

      const samradPage = await context.newPage();
      const samradErrors: string[] = [];
      samradPage.on('pageerror', (err) => samradErrors.push(err.message));
      await samradPage.setViewportSize({ width: 1440, height: 900 });
      await samradPage.goto(pathToFileURL(savedSamradPath).href, { waitUntil: 'load' });
      await settleFrames(samradPage);

      // Verify comparison slider + "Vad gäller här?"
      await expect(samradPage.locator('#compare-slider')).toBeVisible();
      await samradPage.locator('#btn-cmp-50').click();
      await expect(samradPage.locator('#compare-pct')).toHaveText('50 %');
      await samradPage.locator('#btn-cmp-100').click();
      await expect(samradPage.locator('#illu-badge')).toBeVisible();
      await samradPage.locator('#btn-cmp-0').click();

      const mapBox = await samradPage.locator('#samrad-map-svg').boundingBox();
      expect(mapBox).not.toBeNull();
      if (mapBox) {
        await samradPage.mouse.click(mapBox.x + mapBox.width * 0.5, mapBox.y + mapBox.height * 0.5);
      }
      await expect(samradPage.locator('#inspect-panel')).toContainText('B');

      // Cross-sections tab in Samrådsvy
      await samradPage.locator('#tab-btn-sektioner').click();
      await expect(samradPage.locator('#section-svg-host svg')).toBeVisible();

      // Sun study tab in Samrådsvy
      await samradPage.locator('#tab-btn-sol').click();
      await expect(samradPage.locator('#sun-shadow-svg')).toBeVisible();
      await expect(samradPage.locator('#sun-hours-svg')).toBeVisible();
      await samradPage.locator('#sun-hour-slider').fill('2');
      await samradPage.locator('#sun-hour-slider').dispatchEvent('input');
      await expect(samradPage.locator('#sun-time-readout')).not.toHaveText('');

      await samradPage.locator('#tab-btn-karta').click();
      await assertGrafiskFormAndLayout(samradPage, 'Samrådsvy HTML (1440x900)', {
        checkHeader: false,
      });
      await saveShot(samradPage, '10_samradsvy_1440x900.png');
      await samradPage.close();
      expect(samradErrors, 'Samrådsvy pageerrors').toEqual([]);

      // Select all 6 ZIP attachments in Leverera & build full leveranspaket.zip
      await expect(page.getByTestId('zip-attachments-list')).toBeVisible();
      await page.getByTestId('attach-sections').check();
      await page.getByTestId('attach-illustration-studio').check();
      await page.getByTestId('attach-key-figures').check();
      await page.getByTestId('attach-dxf').check();
      await page.getByTestId('attach-samradsvy').check();
      await page.getByTestId('attach-planbeskrivning').check();

      await pbPanel.scrollIntoViewIfNeeded();
      await assertGrafiskFormAndLayout(page, 'Step 6 Leverera + Planbeskrivning (1440x900)');
      await saveShot(page, '08_step6_leverera_pb_1440x900.png');

      await page.setViewportSize({ width: 1100, height: 800 });
      await page.getByTestId('zip-attachments-list').scrollIntoViewIfNeeded();
      await assertGrafiskFormAndLayout(page, 'Step 6 Leverera (1100x800)');
      await saveShot(page, '09_step6_leverera_1100x800.png');
      await page.setViewportSize({ width: 1440, height: 900 });

      const [fullZipDl] = await Promise.all([
        page.waitForEvent('download', { timeout: 20_000 }),
        page.getByTestId('export-delivery-zip-btn').click(),
      ]);
      const fullZipBytes = fs.readFileSync(await fullZipDl.path());
      const fullZipEntries = unzipSync(new Uint8Array(fullZipBytes));
      const zipFileNames = Object.keys(fullZipEntries).sort();
      expect(zipFileNames).toContain('detaljplan.gpkg');
      expect(zipFileNames).toContain('detaljplan_ngp_v4.geojson');
      expect(zipFileNames).toContain('plankarta.pdf');
      expect(zipFileNames).toContain('manifest.json');
      expect(zipFileNames).toContain('ngp_manifest.json');
      expect(zipFileNames).toContain('nyckeltal.csv');
      expect(zipFileNames).toContain('nyckeltal.json');
      expect(zipFileNames).toContain('plankarta.dxf');
      expect(zipFileNames).toContain('samradsvy.html');
      expect(zipFileNames).toContain('planbeskrivning_taggad.docx');
      expect(zipFileNames).toContain('planbeskrivning_ngp_v2.json');
      expect(zipFileNames).toContain('korsvalidering_ngp.json');
      expect(zipFileNames).toContain('korsvalidering_ngp.md');
      expect(zipFileNames.some((n) => n.startsWith('illustrationsplan_studio'))).toBe(true);
      expect(zipFileNames.some((n) => n.startsWith('sektion_'))).toBe(true);

      for (const [entryName, entryBytes] of Object.entries(fullZipEntries)) {
        if (entryName.endsWith('.json') || entryName.endsWith('.geojson') || entryName.endsWith('.html') || entryName.endsWith('.csv') || entryName.endsWith('.md') || entryName.endsWith('.dxf') || entryName.endsWith('.svg')) {
          const text = new TextDecoder().decode(entryBytes);
          expect(text, `ZIP entry ${entryName} must not contain API key`).not.toContain(DUMMY_API_KEY);
        }
      }

      // Export detaljplan_ngp_v4.geojson for Step 1 re-import
      const [ngpDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-ngp-btn').click(),
      ]);
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plankan-e2e-'));
      try {
        const savedNgpPath = path.join(tmpDir, 'reimport_detaljplan_ngp_v4.geojson');
        await ngpDl.saveAs(savedNgpPath);

        // ---------------------------------------------------------------------
        // 7. Re-import detaljplan_ngp_v4.geojson in Step 1 (open-ngp-btn)
        // ---------------------------------------------------------------------
        await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();
        await expect(page.getByTestId('open-ngp-btn')).toBeVisible();
        const [ngpChooser] = await Promise.all([
          page.waitForEvent('filechooser'),
          page.getByTestId('open-ngp-btn').click(),
        ]);
        await ngpChooser.setFiles(savedNgpPath);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }

      const detailToggle = page.getByTestId('underlag-detail-toggle');
      if ((await detailToggle.getAttribute('aria-expanded')) !== 'true') {
        await detailToggle.click();
      }
      await expect(page.getByTestId('plan-layers-table')).toBeVisible();
      await expect(page.getByTestId('provisions-sections-table')).toBeVisible();
      await expect(page.getByTestId('plan-layers-table')).toContainText('anvandningsomrade');

      // Re-imported plan validates cleanly with 1-to-1 sync intact
      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
      await expect(traffic).toHaveAttribute('data-status', 'green');
      await expect(traffic).toContainText('Fel: 0');
      await expect(traffic).toContainText('1-till-1-tabell: Överensstämmer');

      await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();
      await assertGrafiskFormAndLayout(page, 'Step 1 NGP Re-import (1440x900)');
      await saveShot(page, '11_step1_ngp_reimport_1440x900.png');

      const unexpectedUrls = blockedUrls.filter((u) => u !== 'http://127.0.0.1:9/offline');
      expect(unexpectedUrls, 'Zero unexpected external network requests allowed').toEqual([]);
      expect(pageErrors, 'Zero uncaught pageerrors allowed').toEqual([]);
      const unexpectedConsoleErrors = consoleErrors.filter(
        (m) => !m.includes('Failed to load resource: net::ERR_FAILED'),
      );
      expect(unexpectedConsoleErrors, 'Zero unexpected console errors allowed').toEqual([]);
    },
  );
});
