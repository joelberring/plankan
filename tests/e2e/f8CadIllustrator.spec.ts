import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { createNewPlan } from './helpers/newPlan';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'planverktyget.html');
const REVIEW_DIR = path.join(ROOT_DIR, 'review', 'F8');
const SCREENSHOT_PATH = path.join(REVIEW_DIR, 'f8_cad_illustrator.png');

test.use({ channel: 'msedge' });

const CSS_PX_PER_MM = 96.0 / 25.4;

async function submitNumericCmd(page: Page, cmd: string): Promise<void> {
  const input = page.locator('[data-testid="cad-command-input"]');
  await input.fill(cmd);
  await page.locator('[data-testid="cad-numeric-submit-btn"]').click();
}

async function worldToClient(
  page: Page,
  worldE: number,
  worldN: number,
): Promise<{ clientX: number; clientY: number }> {
  return page.evaluate(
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
}

async function clickWorldOnCanvas(page: Page, worldE: number, worldN: number): Promise<void> {
  const { clientX, clientY } = await worldToClient(page, worldE, worldN);
  await page.mouse.click(clientX, clientY);
}

async function moveWorldOnCanvas(page: Page, worldE: number, worldN: number): Promise<void> {
  const { clientX, clientY } = await worldToClient(page, worldE, worldN);
  await page.mouse.move(clientX, clientY);
}

test('F8 offline Edge E2E: OSNAP popover, Polar/Ortho, OTRACK, Live Cursor HUD, Measure, Arc, Fillet, Chamfer, Merge & Transform', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/planverktyget.html must exist').toBe(true);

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

  // 1. Open new plan in Step 2 (Rita plan)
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

  // 2. Verify all 6 new CAD/Illustrator tools are present on the tool rail
  for (const tid of [
    'tool-arc_3pt',
    'tool-merge_areas',
    'tool-fillet',
    'tool-chamfer',
    'tool-transform',
    'tool-measure',
  ]) {
    await expect(page.locator(`[data-testid="${tid}"]`)).toBeVisible();
  }

  // 3. Draw a 6-corner Plangräns with REAL mouse clicks on the canvas and press Slutför (Enter)
  await page.locator('[data-testid="tool-planomradesgrans"]').click();
  await expect(page.locator('.pv-cad-status-bar')).toContainText('Plangräns:');
  await clickWorldOnCanvas(page, 142370, 6582380);
  await clickWorldOnCanvas(page, 142425, 6582380);
  await clickWorldOnCanvas(page, 142435, 6582400);
  await clickWorldOnCanvas(page, 142425, 6582420);
  await clickWorldOnCanvas(page, 142370, 6582420);
  await clickWorldOnCanvas(page, 142360, 6582400);
  await page.locator('[data-testid="cad-finish-draft-btn"]').click();
  await expect(page.locator('.pv-cad-status-bar')).toContainText('Plangräns / planområde ritad');

  await page.locator('[data-testid="cad-fit-btn"]').click();
  await page.waitForTimeout(80);

  // Deselect so we verify the genuine SBK black Plangräns border (not just blue selection highlight!)
  await page.locator('[data-testid="tool-select"]').click();
  await clickWorldOnCanvas(page, 142360, 6582382);
  await page.waitForTimeout(80);

  // Verify Plangräns did NOT disappear: switch to Step 2 Layer tab & check count=1 + real dark border pixels on canvas
  await page.locator('[data-testid="step2-tab-lager"]').click();
  await expect(page.locator('[data-testid="plan-layer-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="plan-layer-count-planomrade"]')).toHaveText('1');

  const countDarkBorderPixels = async (
    worldE: number,
    worldN: number,
    radiusPx = 14,
  ): Promise<number> => {
    const pt = await worldToClient(page, worldE, worldN);
    return page.evaluate(
      ({ cx, cy, rad }) => {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
        if (!c) return 0;
        const rect = c.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const px = Math.round((cx - rect.left) * dpr);
        const py = Math.round((cy - rect.top) * dpr);
        const ctx = c.getContext('2d');
        if (!ctx) return 0;
        const r = Math.round(rad * dpr);
        const data = ctx.getImageData(
          Math.max(0, px - r),
          Math.max(0, py - r),
          r * 2 + 1,
          r * 2 + 1,
        ).data;
        let dark = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 170 && data[i + 1] < 170 && data[i + 2] < 170 && data[i + 3] > 200) dark++;
        }
        return dark;
      },
      { cx: pt.clientX, cy: pt.clientY, rad: radiusPx },
    );
  };

  expect(await countDarkBorderPixels(142395, 6582380)).toBeGreaterThan(5);

  // Toggle Plangräns layer OFF -> border disappears; toggle back ON -> border returns
  await page.locator('[data-testid="plan-layer-toggle-planomrade"]').uncheck();
  await page.waitForTimeout(80);
  expect(await countDarkBorderPixels(142395, 6582380)).toBe(0);
  await page.locator('[data-testid="plan-layer-toggle-planomrade"]').check();
  await page.waitForTimeout(80);
  expect(await countDarkBorderPixels(142395, 6582380)).toBeGreaterThan(5);

  // Draw an unbound Användningsgräns dividing line with real mouse clicks & verify it stays visible even when deselected!
  await page.locator('[data-testid="tool-anvandningsgrans"]').click();
  await clickWorldOnCanvas(page, 142402, 6582380);
  await clickWorldOnCanvas(page, 142402, 6582420);
  await page.locator('[data-testid="cad-finish-draft-btn"]').click();
  await expect(page.locator('[data-testid="plan-layer-count-unbound_boundaries"]')).not.toHaveText('0');
  await page.locator('[data-testid="tool-select"]').click();
  await clickWorldOnCanvas(page, 142360, 6582382);
  await page.waitForTimeout(80);
  expect(await countDarkBorderPixels(142402, 6582400)).toBeGreaterThan(3);

  // Switch back to Objekt & Katalog tab and fill B (west) + GATA (east)
  await page.locator('[data-testid="step2-tab-objekt"]').click();
  await page.locator('[data-testid="tool-magic_fill"]').click();
  await page.locator('[data-testid="cad-target-layer-select"]').selectOption('anvandningsomrade');
  await clickWorldOnCanvas(page, 142385, 6582400);
  await page.locator('[data-testid="preset-use-B"]').click();
  await clickWorldOnCanvas(page, 142416, 6582400);
  await page.locator('[data-testid="preset-use-GATA"]').click();

  // 4. Draw a 3-point arc (street corner rounding / cul-de-sac) with sagitta <= 0.005 m
  await page.locator('[data-testid="tool-arc_3pt"]').click();
  await expect(page.locator('[data-testid="cad-arc-mode-select"]')).toBeVisible();
  await submitNumericCmd(page, 'N 6582390 E 142410');
  await submitNumericCmd(page, 'N 6582400 E 142420');
  await submitNumericCmd(page, 'N 6582410 E 142410');
  await expect(page.locator('.pv-cad-status-bar')).toContainText('Båge ritad');

  // 5. Verify Fillet, Chamfer & Transform contextual parameter bars
  await page.locator('[data-testid="tool-fillet"]').click();
  await expect(page.locator('[data-testid="cad-fillet-radius-input"]')).toBeVisible();
  await page.locator('[data-testid="tool-chamfer"]').click();
  await expect(page.locator('[data-testid="cad-chamfer-dist-input"]')).toBeVisible();
  await page.locator('[data-testid="tool-transform"]').click();
  await expect(page.locator('[data-testid="cad-transform-mode-rotate"]')).toBeVisible();
  await page.locator('[data-testid="cad-transform-mode-rotate"]').click();
  await expect(page.locator('[data-testid="cad-transform-angle-input"]')).toBeVisible();

  // 6. Test Ortho (F8) & Polar Tracking (F10) + Polar step selector (15° / 30° / 45° / 90°)
  await page.keyboard.press('F8');
  await expect(page.locator('[data-testid="cad-angle-lock-btn"]')).toHaveClass(/is-toggled/);
  await page.keyboard.press('F10');
  await expect(page.locator('[data-testid="cad-polar-btn"]')).toHaveClass(/is-toggled/);
  await page.locator('[data-testid="cad-polar-step-select"]').selectOption('30');
  await expect(page.locator('[data-testid="cad-polar-step-select"]')).toHaveValue('30');

  // 7. Test Measure tool via 'M' shortcut (non-mutating length + closed area)
  await page.keyboard.press('m');
  await expect(page.locator('[data-testid="tool-measure"]')).toHaveClass(/is-active/);
  await clickWorldOnCanvas(page, 142370, 6582380);
  await clickWorldOnCanvas(page, 142405, 6582380);
  await clickWorldOnCanvas(page, 142405, 6582420);
  await expect(page.locator('.pv-cad-status-bar')).toContainText('Sträcka:');
  await expect(page.locator('.pv-cad-status-bar')).toContainText('Sluten area:');

  // 8. Open OSNAP settings popover, toggle grid step 0,5 m, verify all new modes
  await page.locator('[data-testid="cad-osnap-popover-btn"]').click();
  const popover = page.locator('[data-testid="cad-osnap-popover"]');
  await expect(popover).toBeVisible();
  await expect(page.locator('[data-testid="osnap-mode-apparent_intersection"]')).toBeChecked();
  await expect(page.locator('[data-testid="osnap-mode-center"]')).toBeChecked();
  await expect(page.locator('[data-testid="osnap-mode-quadrant"]')).toBeChecked();
  await expect(page.locator('[data-testid="osnap-otrack-toggle"]')).toBeChecked();
  await expect(page.locator('[data-testid="osnap-m2p-btn"]')).toBeVisible();
  await page.locator('[data-testid="osnap-grid-step-0_5"]').click();
  await expect(page.locator('[data-testid="osnap-grid-step-0_5"]')).toHaveClass(/is-toggled/);

  // Switch right panel to Lager tab so screenshot showcases Planlager + Grundkarta alongside OSNAP popover & Live HUD
  await page.locator('[data-testid="step2-tab-lager"]').click();
  await expect(page.locator('[data-testid="plan-layer-panel"]')).toBeVisible();

  // Move pointer over canvas (right of popover, near arc quadrant 0° at (142420, 6582400)) so OSNAP symbol + Live Cursor HUD + Measure overlay + OSNAP popover are all clearly visible
  await moveWorldOnCanvas(page, 142420, 6582400);
  await page.waitForTimeout(120);
  const hudText = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
    return c?.dataset.liveHud ?? '';
  });
  expect(hudText).toContain(' m');
  expect(hudText).toContain(',');

  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  await page.screenshot({ path: SCREENSHOT_PATH });
  expect(fs.existsSync(SCREENSHOT_PATH)).toBe(true);

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
