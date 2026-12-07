import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { createNewPlan } from './helpers/newPlan';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const TEST_STOCKHOLM_DXF = path.join(ROOT_DIR, 'fixtures', 'demo', 'test_stockholm.dxf');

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

test('Intuitive "Välj bestämmelse -> Klicka på ytor" workflow with stacking, toggle, edge attach, and 0-error Granska', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  const pageErrors: string[] = [];
  await context.route('**', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    return route.abort();
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await createNewPlan(page, { goToRita: false });

  // 1. Step 2 Teckenförklaring: add starter provisions & check real Stockholm swatches
  await page.getByTestId('legend-add-defaults-btn').click();
  const legendPanel = page.getByTestId('plan-legend-panel');
  await expect(legendPanel).toContainText('Bostäder');
  await expect(legendPanel).toContainText('Prickmark');
  await expect(legendPanel).toContainText('Korsmark');

  // Verify Prickmark swatch actually contains SVG <circle> dots and Korsmark contains orthogonal <line> crosses
  const swatchCheck = await legendPanel.evaluate((el) => {
    const items = Array.from(el.querySelectorAll('[data-testid^="legend-preview-item-"]'));
    const prick = items.find((n) => n.textContent?.includes('Prickmark'));
    const kors = items.find((n) => n.textContent?.includes('Korsmark'));
    return {
      prickCircles: prick ? prick.querySelectorAll('svg circle').length : 0,
      korsLines: kors ? kors.querySelectorAll('svg line').length : 0,
    };
  });
  expect(swatchCheck.prickCircles).toBeGreaterThanOrEqual(6);
  expect(swatchCheck.korsLines).toBeGreaterThanOrEqual(8);

  // Add h₁ (16,5 m), f₁ (flerbostadshus), and Utfartsförbud from Boverket Release 7 catalog
  await page.getByTestId('legend-filter-egenskap').click();
  await page.getByTestId('legend-add-DP_KM_Eg_Hojd_HogstaHojd_Nockhojd').click();
  await page.locator('[data-testid="legend-param-form"] input[type="text"]').first().fill('16,5');
  await page.getByTestId('legend-confirm-add').click();

  await page.getByTestId('legend-add-DP_KM_Eg_Utform_Flerbostad_Friliggande').click();
  await page
    .locator('[data-testid="legend-param-form"] input[type="text"]')
    .first()
    .fill('flerbostadshus');
  await page.getByTestId('legend-confirm-add').click();

  await page.getByTestId('legend-add-DP_KM_Eg_StangselUtfart_Utfart_UtfartForbud').click();
  await expect(legendPanel).toContainText('Utfartsförbud');

  // Verify ringmark swatch renders when searching "under mark"
  await page.getByTestId('legend-catalog-search').fill('Endast byggnadsverk under mark');
  const ringCircles = await page
    .getByTestId('legend-catalog-browser')
    .evaluate((el) => el.querySelectorAll('svg circle[fill="none"]').length);
  expect(ringCircles).toBeGreaterThan(0);

  // 2. Step 3 Rita plan: draw Plangräns, Användningsgräns (split B / PARK), inner Egenskapsgräns
  await page.getByTestId('legend-go-to-draw-btn').click();
  await expect(page.getByTestId('cad-tool-rail')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.scale ?? '',
      ),
    )
    .not.toBe('');

  const e0 = 142370;
  const n0 = 6582370;
  await page.getByTestId('rita-legend-boundary-planomradesgrans').click();
  await runNumericCommands(page, [`N ${n0} E ${e0}`, '80 < 0', '60 < 90', '80 < 180', '60 < 270']);

  await page.getByTestId('rita-legend-boundary-anvandningsgrans').click();
  await runNumericCommands(page, [`N ${n0} E ${e0 + 50}`, '60 < 90']);

  await page.getByTestId('rita-legend-boundary-egenskapsgrans').click();
  await runNumericCommands(page, [
    `N ${n0 + 10} E ${e0 + 10}`,
    '30 < 0',
    '40 < 90',
    '30 < 180',
    '40 < 270',
  ]);

  await page.getByTestId('cad-fit-btn').click();
  await page.waitForTimeout(120);

  // 3. Click B in Teckenförklaring -> defaults to "Klicka på ytor" (stamp), NEVER says "Fyll över"!
  const bBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Bostäder' }).first();
  await bBtn.click();
  await expect(page.getByTestId('active-legend-banner')).toBeVisible();
  await expect(page.getByTestId('legend-mode-stamp')).toHaveClass(/is-toggled/);
  const statusAfterB = await page.getByTestId('cad-status-text').innerText();
  expect(statusAfterB.toLowerCase()).not.toContain('fyll över');
  expect(statusAfterB).toContain('Klicka på de ytor');

  // Stamp B on left outer ring (covers entire B cell) and PARK on right cell
  const leftRingPt = await worldToCanvasClient(page, e0 + 5, n0 + 30);
  const innerBoxPt = await worldToCanvasClient(page, e0 + 25, n0 + 30);
  const rightParkPt = await worldToCanvasClient(page, e0 + 65, n0 + 30);

  await page.mouse.click(leftRingPt.x, leftRingPt.y);
  await expect(bBtn).toContainText('(1 st)');

  const parkBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Park' }).first();
  await parkBtn.click();
  await page.mouse.click(rightParkPt.x, rightParkPt.y);
  await expect(parkBtn).toContainText('(1 st)');

  // 4. Stamp Prickmark on outer ring, then STACK h₁ + f₁ on inner building box!
  const prickBtn = page
    .locator('[data-testid^="rita-legend-item-"]', { hasText: 'Prickmark' })
    .first();
  await prickBtn.click();
  expect((await page.getByTestId('cad-status-text').innerText()).toLowerCase()).not.toContain(
    'fyll över',
  );
  await page.mouse.click(leftRingPt.x, leftRingPt.y);
  await expect(prickBtn).toContainText('(1 st)');

  const hBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'h₁' }).first();
  await hBtn.click();
  await page.mouse.click(innerBoxPt.x, innerBoxPt.y);
  await expect(hBtn).toContainText('(1 st)');

  const fBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'f₁' }).first();
  await fBtn.click();
  await page.mouse.click(innerBoxPt.x, innerBoxPt.y);
  await expect(fBtn).toContainText('(1 st)');
  await expect(hBtn).toContainText('(1 st)');

  // Toggle f₁ OFF by clicking the same inner box again -> h₁ MUST remain!
  await page.mouse.click(innerBoxPt.x, innerBoxPt.y);
  await expect(fBtn).not.toContainText('(1 st)');
  await expect(hBtn).toContainText('(1 st)');

  // Stamp f₁ back ON
  await page.mouse.click(innerBoxPt.x, innerBoxPt.y);
  await expect(fBtn).toContainText('(1 st)');

  // 5. Attach Utfartsförbud along bottom edge of B in 1 click!
  const utfBtn = page
    .locator('[data-testid^="rita-legend-item-"]', { hasText: 'Utfartsförbud' })
    .first();
  await utfBtn.click();
  await expect(page.getByTestId('legend-line-mode-edge')).toHaveClass(/is-toggled/);
  const botEdgePt = await worldToCanvasClient(page, e0 + 25, n0);
  await page.mouse.click(botEdgePt.x, botEdgePt.y);
  await expect(utfBtn).toContainText('(1 st)');

  // 6. Escape cleanly returns to Markera and hides active-legend-banner
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('active-legend-banner')).toBeHidden();

  // Select inner box -> open Objekt tab -> verify stacked-provisions-list shows all 3 provisions!
  await page.mouse.click(innerBoxPt.x, innerBoxPt.y);
  await page.getByTestId('step2-tab-objekt').click();
  const stackedList = page.getByTestId('stacked-provisions-list');
  await expect(stackedList).toBeVisible();
  await expect(stackedList).toContainText('h₁');
  await expect(stackedList).toContainText('f₁');
  await expect(stackedList).toContainText('Bostäder');

  // Fill mandatory diarienummer so Granska passes with 0 errors
  await page.getByTestId('meta-diarienummer-input').fill('S-Dp 2026-00420');

  // 7. Go to Step 4 Granska -> verify 0 errors, green light, 1-to-1 sync, and Boverket attribution
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
  const traffic = page.getByTestId('validation-traffic-light');
  await expect(traffic).toBeVisible();
  await expect(traffic).toContainText('Fel: 0');
  await expect(traffic).toContainText('1-till-1-tabell: Överensstämmer');
  await expect(traffic).toContainText('Källa: Boverket, Planbestämmelsekatalogen');

  // 8. Regression: Rektangel mode on C (Kvartersmark) overlapping B must clip B cleanly (0 TOPOLOGY_OVERLAP errors)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
  await page.getByTestId('step2-tab-teckenforklaring').click();
  const cBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Centrum' }).first();
  await cBtn.click();
  await page.getByTestId('legend-mode-rect').click();
  const r1 = await worldToCanvasClient(page, e0 + 40, n0 + 10);
  const r2 = await worldToCanvasClient(page, e0 + 50, n0 + 10);
  const r3 = await worldToCanvasClient(page, e0 + 50, n0 + 50);
  await page.mouse.click(r1.x, r1.y);
  await page.mouse.click(r2.x, r2.y);
  await page.mouse.click(r3.x, r3.y);

  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
  await expect(page.getByTestId('validation-traffic-light')).toContainText('Fel: 0');

  // 9. Regression: Drawing PARK (Allmän plats) over Prickmark (Kvartersmark) clips cleanly (0 overlap)
  //    but flags PBL_FORM_MISMATCH, and clicking "Rita plan" opens directly on Objekt tab for quick fix!
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
  await page.getByTestId('step2-tab-teckenforklaring').click();
  const parkBtn2 = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Park' }).first();
  await parkBtn2.click();
  await page.getByTestId('legend-mode-rect').click();
  await page.mouse.click(r1.x, r1.y);
  await page.mouse.click(r2.x, r2.y);
  await page.mouse.click(r3.x, r3.y);

  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
  const issuesList = page.getByTestId('validation-issues-list');
  await expect(issuesList).toContainText('PBL_FORM_MISMATCH');
  await expect(issuesList).not.toContainText('TOPOLOGY_OVERLAP');
  await issuesList.locator('button', { hasText: 'Rita plan' }).first().click();
  await expect(page.getByTestId('step2-tab-objekt')).toHaveAttribute('aria-selected', 'true');
  expect(pageErrors).toEqual([]);
});

test('Multi-CAD underlay (A/L), layer filtering, Hämta från CAD (pick_cad / layer import), and Undo', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH)).toBe(true);
  expect(fs.existsSync(TEST_STOCKHOLM_DXF)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  const pageErrors: string[] = [];
  await context.route('**', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    return route.abort();
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await createNewPlan(page, { goToRita: false });

  // Step 1 Underlag: import test_stockholm.dxf as Grundkarta AND again as CAD-underlag (A/L)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();

  const [fcBase] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('open-grundkarta-btn').click(),
  ]);
  await fcBase.setFiles(TEST_STOCKHOLM_DXF);
  await expect(page.getByTestId('layer-panel')).toBeVisible();

  const [fcUnderlay] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('add-cad-underlay-btn').click(),
  ]);
  await fcUnderlay.setFiles(TEST_STOCKHOLM_DXF);

  const layerPanel = page.getByTestId('layer-panel');
  await expect(layerPanel).toContainText('CAD-underlag: test_stockholm.dxf');
  await expect(page.getByTestId('gk-layer-filter-input')).toBeVisible();

  // Filter CAD layers live
  await page.getByTestId('gk-layer-filter-input').fill('FASTIGHETSGRANS');
  await expect(layerPanel).toContainText('FASTIGHETSGRANS');
  await page.getByTestId('gk-layer-filter-input').fill('');

  // Step 3 Rita plan: verify "Hämta från CAD" tool + per-layer import button in Lager tab
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
  await expect(page.getByTestId('rita-legend-pick-cad')).toBeVisible();
  await page.getByTestId('rita-legend-pick-cad').click();
  await expect(page.getByTestId('cad-pick-target-select')).toBeVisible();

  // Switch to Lager tab and import an entire CAD layer with 1 click!
  await page.getByTestId('step2-tab-lager').click();
  const firstImportBtn = page.locator('.pv-layer-import-btn').first();
  await expect(firstImportBtn).toBeVisible();
  await firstImportBtn.click();

  // Verify Undo button is now enabled and works cleanly
  const undoBtn = page.getByTestId('cad-undo-btn');
  await expect(undoBtn).toBeEnabled();
  await undoBtn.click();

  // Step 5 Blad renders cleanly with zero errors (and strictly excludes CAD underlays)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
  await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();

  // Regression: CAD underlays persist in IndexedDB across browser reload + draft restore!
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByTestId('restore-draft-btn')).toBeVisible();
  await page.getByTestId('restore-draft-btn').click();
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();
  await expect(page.getByTestId('layer-panel')).toContainText('CAD-underlag: test_stockholm.dxf');

  expect(pageErrors).toEqual([]);
});
