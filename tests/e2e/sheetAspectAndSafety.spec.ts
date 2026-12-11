import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');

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

async function openTemplatePlan(page: Page): Promise<void> {
  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await settleFrames(page);

  await page.getByTestId('start-template-chip-bostadskvarter_gata').click();
  const dialog = page.getByTestId('kommun-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('new-plan-template-bostadskvarter_gata')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByTestId('kommun-select').selectOption('0180');
  await expect(page.getByTestId('new-plan-crs-select')).toHaveValue('EPSG:3011');
  await page.getByTestId('kommun-confirm-btn').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('map-canvas')).toBeVisible();
}

async function assertCanvasAspectRatio(
  page: Page,
  testId: string,
  contextLabel: string,
): Promise<void> {
  const canvas = page.getByTestId(testId);
  await expect(canvas, `${contextLabel}: ${testId} visible`).toBeVisible();
  await settleFrames(page);

  const metrics = await canvas.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const rect = c.getBoundingClientRect();
    return {
      rectW: rect.width,
      rectH: rect.height,
      intrinsicW: c.width,
      intrinsicH: c.height,
    };
  });

  expect(metrics.rectW, `${contextLabel}: ${testId} rect.width > 50`).toBeGreaterThan(50);
  expect(metrics.rectH, `${contextLabel}: ${testId} rect.height > 50`).toBeGreaterThan(50);
  expect(metrics.intrinsicW, `${contextLabel}: ${testId} canvas.width > 0`).toBeGreaterThan(0);
  expect(metrics.intrinsicH, `${contextLabel}: ${testId} canvas.height > 0`).toBeGreaterThan(0);

  const renderedRatio = metrics.rectW / metrics.rectH;
  const intrinsicRatio = metrics.intrinsicW / metrics.intrinsicH;
  const relDiff = Math.abs(renderedRatio - intrinsicRatio) / intrinsicRatio;

  expect(
    relDiff,
    `${contextLabel}: ${testId} aspect ratio drift (${renderedRatio.toFixed(4)} vs ${intrinsicRatio.toFixed(4)})`,
  ).toBeLessThanOrEqual(0.01);
}

test.describe('Block A2 & A5: Sheet aspect ratio & AI consent gate', () => {
  test('A2: every 2D sheet canvas in Blad preserves intrinsic aspect ratio across viewports (<= 1% drift)', async ({
    context,
    page,
  }) => {
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    const blockedUrls: string[] = [];
    const pageErrors: string[] = [];
    await setupOfflineRouting(context, blockedUrls);
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await openTemplatePlan(page);

    // Navigate to Blad (step 5)
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
    await expect(page.getByTestId('sheet-preview-canvas')).toBeVisible();

    const viewports = [
      { width: 1440, height: 900 },
      { width: 1440, height: 600 },
      { width: 1100, height: 760 },
      { width: 1920, height: 700 },
    ] as const;

    const tabs: ReadonlyArray<readonly [string, string]> = [
      ['step4-tab-plankarta', 'sheet-preview-canvas'],
      ['step4-tab-illustrationsplan', 'illustration-preview-canvas'],
      ['step4-tab-solstudie', 'solstudie-preview-canvas'],
      ['step4-tab-sektioner', 'sektion-preview-canvas'],
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await settleFrames(page);
      const vpLabel = `${vp.width}x${vp.height}`;

      for (const [tabTestId, canvasTestId] of tabs) {
        await page.getByTestId(tabTestId).click();
        await assertCanvasAspectRatio(page, canvasTestId, `${vpLabel} [${tabTestId}]`);
      }

      await page.getByTestId('step4-tab-fysisk_modell').click();
      await expect(page.getByTestId('pm-subview-slices')).toBeVisible();

      await page.getByTestId('pm-subview-slices').click();
      const slicesCanvas = page.getByTestId('pm-slices-canvas');
      if (await slicesCanvas.isVisible().catch(() => false)) {
        await assertCanvasAspectRatio(page, 'pm-slices-canvas', `${vpLabel} [pm-slices]`);
      }

      await page.getByTestId('pm-subview-paving').click();
      const pavingCanvas = page.getByTestId('pm-paving-canvas');
      if (await pavingCanvas.isVisible().catch(() => false)) {
        await assertCanvasAspectRatio(page, 'pm-paving-canvas', `${vpLabel} [pm-paving]`);
      }
    }

    expect(blockedUrls).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('A5: Leverera AI section shows external warning, unchecked consent, empty model, and disables AI button until all gates pass', async ({
    context,
    page,
  }) => {
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    const blockedUrls: string[] = [];
    const pageErrors: string[] = [];
    await setupOfflineRouting(context, blockedUrls);
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await openTemplatePlan(page);

    // Navigate to Leverera (step 6)
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();

    const warning = page.getByTestId('ai-external-warning');
    const endpointInput = page.getByTestId('pb-ai-endpoint');
    const modelInput = page.getByTestId('pb-ai-model');
    const consentCheckbox = page.getByTestId('ai-external-consent-checkbox');
    const aiTagBtn = page.getByTestId('pb-ai-tag-btn');

    await expect(warning).toBeVisible();
    await expect(consentCheckbox).toBeVisible();
    await expect(consentCheckbox).not.toBeChecked();
    await expect(endpointInput).toHaveValue('');
    await expect(modelInput).toHaveValue('');
    await expect(aiTagBtn).toBeDisabled();

    // Generate planbeskrivning draft sections so section availability does not block AI gating
    await page.getByTestId('pb-create-draft-btn').click();
    await expect(page.getByTestId('pb-section-list')).toBeVisible();
    await expect(aiTagBtn).toBeDisabled();

    // Provide endpoint only -> still disabled
    await endpointInput.fill('https://example.invalid/v1/chat/completions');
    await expect(aiTagBtn).toBeDisabled();

    // Provide model as well, consent still unchecked -> still disabled
    await modelInput.fill('test-model');
    await expect(aiTagBtn).toBeDisabled();

    // Check consent -> now enabled
    await consentCheckbox.check();
    await expect(consentCheckbox).toBeChecked();
    await expect(aiTagBtn).toBeEnabled();

    // Removing any single requirement must disable the button again
    await modelInput.fill('');
    await expect(aiTagBtn).toBeDisabled();
    await modelInput.fill('test-model');
    await expect(aiTagBtn).toBeEnabled();

    await endpointInput.fill('');
    await expect(aiTagBtn).toBeDisabled();
    await endpointInput.fill('https://example.invalid/v1/chat/completions');
    await expect(aiTagBtn).toBeEnabled();

    await consentCheckbox.uncheck();
    await expect(aiTagBtn).toBeDisabled();

    expect(blockedUrls).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
