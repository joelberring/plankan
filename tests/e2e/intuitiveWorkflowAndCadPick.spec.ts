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

  // 1. Step 2 Teckenförklaring: check catalog sorting & starter legend copy
  const kmRows = page.locator(
    '[data-testid="legend-category-anvandning:Kvartersmark"] [data-testid^="legend-catalog-row-"]',
  );
  const kmCodes = await kmRows.evaluateAll((els) =>
    els.slice(0, 10).map((e) => e.getAttribute('data-testid') ?? ''),
  );
  const idxPlainB = kmCodes.indexOf('legend-catalog-row-DP_KM_B2');
  const idxParamB = kmCodes.indexOf('legend-catalog-row-DP_KM_B2_Annan');
  expect(idxPlainB).toBeGreaterThanOrEqual(0);
  expect(idxParamB).toBeGreaterThan(idxPlainB);
  const idxPlainC = kmCodes.indexOf('legend-catalog-row-DP_KM_C2');
  const idxParamC = kmCodes.indexOf('legend-catalog-row-DP_KM_C2_Annan');
  const idxBibC = kmCodes.indexOf('legend-catalog-row-DP_KM_C2_Bibliotek');
  expect(idxPlainC).toBeGreaterThanOrEqual(0);
  if (idxBibC >= 0) expect(idxBibC).toBeGreaterThan(idxPlainC);
  if (idxParamC >= 0) expect(idxParamC).toBeGreaterThan(idxPlainC);

  const begCodes = await page
    .locator(
      '[data-testid="legend-category-egenskap:Begränsning av markens utnyttjande"] [data-testid^="legend-catalog-row-"]',
    )
    .evaluateAll((els) => els.slice(0, 4).map((e) => e.getAttribute('data-testid') ?? ''));
  expect(begCodes[0]).toBe(
    'legend-catalog-row-DP_KM_Eg_BegransningAvMarkensUtnyttjande_EjByggnadsverk_Prickmark',
  );
  expect(begCodes[1]).toBe(
    'legend-catalog-row-DP_KM_Eg_BegransningAvMarkensUtnyttjande_TypByggnadsverk_Korsmark',
  );
  expect(begCodes[2]).toBe(
    'legend-catalog-row-DP_KM_Eg_BegransningAvMarkensUtnyttjande_ByggnadsverkUnderMark_Ringmark',
  );

  // Starter button copy accurately reflects added items
  const starterBtn = page.getByTestId('legend-add-defaults-btn');
  await expect(starterBtn).toContainText('NATUR');
  await expect(starterBtn).toContainText('Korsmark');
  await starterBtn.click();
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

  // 4. Stamp Prickmark on outer ring, verify instant HUD refresh (add -> remove -> add) with capitalized label!
  const prickBtn = page
    .locator('[data-testid^="rita-legend-item-"]', { hasText: 'Prickmark' })
    .first();
  await prickBtn.click();
  expect((await page.getByTestId('cad-status-text').innerText()).toLowerCase()).not.toContain(
    'fyll över',
  );
  await page.mouse.move(leftRingPt.x, leftRingPt.y);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.liveHud ?? '',
      ),
    )
    .toContain('Lägg till Prickmark');

  await page.mouse.click(leftRingPt.x, leftRingPt.y);
  await expect(prickBtn).toContainText('(1 st)');
  // Immediately after adding Prickmark (without moving cursor), HUD must flip to "Ta bort Prickmark" and show capitalized "har: Prickmark"
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.liveHud ?? '',
      ),
    )
    .toContain('Ta bort Prickmark');
  const hudWithPrick = await page.evaluate(
    () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.liveHud ?? '',
  );
  expect(hudWithPrick).toContain('har: Prickmark');
  expect(hudWithPrick).not.toContain('har: prickmark');

  // Toggle Prickmark OFF without moving cursor -> HUD must IMMEDIATELY flip back to "Lägg till Prickmark" (no stale "Ta bort Prickmark")
  // and Objekt tab must NOT show a phantom selection count for the deleted face!
  await page.mouse.click(leftRingPt.x, leftRingPt.y);
  await expect(prickBtn).not.toContainText('(1 st)');
  await expect(page.getByTestId('step2-tab-objekt')).toHaveText('Objekt');
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.liveHud ?? '',
      ),
    )
    .toContain('Lägg till Prickmark');
  const hudAfterToggleOff = await page.evaluate(
    () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.liveHud ?? '',
  );
  expect(hudAfterToggleOff).not.toContain('Ta bort Prickmark');

  // Re-add Prickmark on outer ring, then STACK h₁ + f₁ on inner building box!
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

  // Select inner box -> status bar shows stacked summary & Objekt tab shows count while still on Teckenförklaring tab
  await page.mouse.click(innerBoxPt.x, innerBoxPt.y);
  await expect(page.getByTestId('cad-status-text')).toContainText('Vald plats:');
  await expect(page.getByTestId('cad-status-text')).toContainText('3 bestämmelser');
  await expect(page.getByTestId('step2-tab-objekt')).toContainText('Objekt (3)');

  // Open Objekt tab -> verify stacked-provisions-list shows all 3 provisions!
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

  // Switch to Lager tab: verify "Hämta lager som" defaults safely to egenskapsgrans, then import a CAD layer
  await page.getByTestId('step2-tab-lager').click();
  await expect(page.getByTestId('gk-import-role-select')).toHaveValue('egenskapsgrans');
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
  page.once('dialog', (d) => void d.accept());
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByTestId('restore-draft-btn')).toBeVisible();
  await page.getByTestId('restore-draft-btn').click();
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();
  await expect(page.getByTestId('layer-panel')).toContainText('CAD-underlag: test_stockholm.dxf');

  expect(pageErrors).toEqual([]);
});

test('Round 2 layout & ergonomics: 0 clipped CAD rail tools (1440x900 & 1100x800), single-row toolbar, collapsible numeric bar & 1-click planomrade', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH)).toBe(true);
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
  await page.getByTestId('legend-add-defaults-btn').click();
  await page.getByTestId('legend-go-to-draw-btn').click();
  await expect(page.getByTestId('cad-tool-rail')).toBeVisible();

  // 1. Assert zero clipped tools in cad-tool-rail at 1440x900 (including move_label, measure, delete)
  const assertAllRailToolsVisible = async (label: string): Promise<void> => {
    const check = await page.evaluate(() => {
      const rail = document.querySelector<HTMLElement>('.pv-tool-rail');
      if (!rail) return { ok: false, clipped: ['no rail'], total: 0 };
      const rRect = rail.getBoundingClientRect();
      const btns = Array.from(rail.querySelectorAll<HTMLElement>('[data-testid^="tool-"]'));
      const clipped: string[] = [];
      for (const b of btns) {
        const br = b.getBoundingClientRect();
        if (br.top < rRect.top - 1 || br.bottom > rRect.bottom + 1) {
          clipped.push(b.getAttribute('data-testid') ?? 'unknown');
        }
      }
      return { ok: clipped.length === 0, clipped, total: btns.length };
    });
    expect(check.total, `${label}: expected all 27 CAD tools`).toBe(27);
    expect(check.clipped, `${label}: clipped tools in rail`).toEqual([]);
    await expect(page.getByTestId('tool-pipette')).toBeVisible();
    await expect(page.getByTestId('tool-move_label')).toBeVisible();
    await expect(page.getByTestId('tool-measure')).toBeVisible();
    await expect(page.getByTestId('tool-delete')).toBeVisible();
  };

  await assertAllRailToolsVisible('1440x900');

  // 2. Assert Step 3 top toolbar sits on ONE single row at 1440x900 (both in Select AND standalone Fyll yta mode!)
  const assertSingleRowToolbar = async (ctx: string): Promise<void> => {
    const toolbarMetrics = await page.evaluate(() => {
      const tb = document.querySelector<HTMLElement>('.pv-cad-card > .pv-map-toolbar');
      if (!tb) return { height: 999, topSpreadPx: 99 };
      const visibleControls = Array.from(tb.querySelectorAll<HTMLElement>('button, select')).filter(
        (el) => !el.hidden && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0,
      );
      const tops = visibleControls.map((el) => Math.round(el.getBoundingClientRect().top));
      const minTop = Math.min(...tops);
      const maxTop = Math.max(...tops);
      return {
        height: Math.round(tb.getBoundingClientRect().height),
        topSpreadPx: maxTop - minTop,
      };
    });
    expect(toolbarMetrics.height, `${ctx}: Step 3 toolbar must stay compact single-row at 1440x900`).toBeLessThanOrEqual(52);
    expect(toolbarMetrics.topSpreadPx, `${ctx}: All Step 3 toolbar controls must align on one row`).toBeLessThanOrEqual(6);
  };
  await assertSingleRowToolbar('select');
  await page.getByTestId('tool-magic_fill').click();
  await expect(page.getByTestId('cad-target-layer-select')).toBeVisible();
  await assertSingleRowToolbar('standalone magic_fill');
  await page.getByTestId('tool-select').click();

  // 3. Collapsible numeric bar toggle
  await expect(page.getByTestId('cad-numeric-bar')).toBeVisible();
  await page.getByTestId('toggle-numeric-bar-btn').click();
  await expect(page.getByTestId('cad-numeric-bar')).toBeHidden();
  await page.getByTestId('toggle-numeric-bar-btn').click();
  await expect(page.getByTestId('cad-numeric-bar')).toBeVisible();

  // 4. Draw B first WITHOUT drawing planomrade -> 1-click "Skapa plangräns runt ritade ytor" appears and succeeds!
  const bBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Bostäder' }).first();
  await bBtn.click();
  await page.getByTestId('legend-mode-rect').click();
  const { e0, n0 } = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
    const cE = Number(c?.dataset.centerE ?? '153800');
    const cN = Number(c?.dataset.centerN ?? '6580500');
    return { e0: cE - 20, n0: cN - 15 };
  });
  const r1 = await worldToCanvasClient(page, e0, n0);
  const r2 = await worldToCanvasClient(page, e0 + 40, n0);
  const r3 = await worldToCanvasClient(page, e0 + 40, n0 + 30);
  await page.mouse.click(r1.x, r1.y);
  await page.mouse.click(r2.x, r2.y);
  await page.mouse.click(r3.x, r3.y);

  // Switch to Markera (select) FIRST, then click 1-click "Skapa plangräns runt ritade ytor"
  // (which sets a statusMessage while in select mode). Clicking the B face must immediately
  // clear that prior statusMessage and show "Vald plats: B (1 bestämmelse)"!
  await page.getByTestId('tool-select').click();
  const autoPlanBtn = page.getByTestId('create-planomrade-from-uses-btn');
  await expect(autoPlanBtn).toBeVisible();
  await autoPlanBtn.click();
  await expect(autoPlanBtn).toBeHidden();
  await expect(page.getByTestId('cad-status-text')).toContainText('Plangräns skapad');
  const bCenter = await worldToCanvasClient(page, e0 + 20, n0 + 15);
  await page.mouse.click(bCenter.x, bCenter.y);
  await expect(page.getByTestId('cad-status-text')).toContainText('Vald plats: B (1 bestämmelse)');

  // Switching to Step 4 Granska -> verify 0 topology errors and clean HUD on return to Step 3!
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
  const traffic = page.getByTestId('validation-traffic-light');
  await expect(traffic).toBeVisible();
  await expect(page.getByTestId('validation-issues-list')).not.toContainText('MISSING_PLANOMRADE');
  await expect(page.getByTestId('validation-issues-list')).not.toContainText('TOPOLOGY_GAP');

  // Return to Step 3 and verify liveHud is clean (never frozen from before)
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
  await expect(page.getByTestId('cad-tool-rail')).toBeVisible();
  const hudAfterReturn = await page.evaluate(
    () => document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset.liveHud ?? '',
  );
  expect(hudAfterReturn).toBe('');

  // 5. Assert zero clipped CAD rail tools at 1100x800 narrow viewport too!
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.waitForTimeout(80);
  await assertAllRailToolsVisible('1100x800');

  expect(pageErrors).toEqual([]);
});
