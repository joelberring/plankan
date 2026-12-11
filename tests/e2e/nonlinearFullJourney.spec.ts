import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'test-results', 'nonlinear_audit_screenshots');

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

async function assertCleanLayout(page: Page, contextLabel: string): Promise<void> {
  const report = await page.evaluate(() => {
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 2;
    const hdr = document.querySelector<HTMLElement>('.pv-header');
    const headerOverflow = hdr ? hdr.scrollWidth > hdr.clientWidth + 2 : false;
    const toolbar = document.querySelector<HTMLElement>('.pv-cad-card > .pv-map-toolbar');
    const panel = document.querySelector<HTMLElement>('.pv-panel');
    let toolbarOverlap = false;
    let toolbarOverflow = false;
    if (toolbar && toolbar.getBoundingClientRect().width > 0) {
      toolbarOverflow = toolbar.scrollWidth > toolbar.clientWidth + 2;
      if (panel && panel.getBoundingClientRect().width > 0) {
        const tr = toolbar.getBoundingClientRect();
        const pr = panel.getBoundingClientRect();
        if (tr.right > pr.left + 1 && tr.top < pr.bottom && tr.bottom > pr.top) {
          toolbarOverlap = true;
        }
      }
    }
    const bodyText = document.body?.innerText ?? '';
    const hasNaN = /\bNaN\b/.test(bodyText);
    const hasUndefined = /\bundefined\b/.test(bodyText);
    return { overflowX, headerOverflow, toolbarOverlap, toolbarOverflow, hasNaN, hasUndefined };
  });
  expect(report.overflowX, `${contextLabel}: horizontal overflow`).toBe(false);
  expect(report.headerOverflow, `${contextLabel}: header overflow`).toBe(false);
  expect(report.toolbarOverlap, `${contextLabel}: toolbar overlaps panel`).toBe(false);
  expect(report.toolbarOverflow, `${contextLabel}: toolbar horizontal overflow`).toBe(false);
  expect(report.hasNaN, `${contextLabel}: unexpected NaN`).toBe(false);
  expect(report.hasUndefined, `${contextLabel}: unexpected undefined`).toBe(false);
}

test.describe('Icke-linjärt fullflöde & Blad tom-plan-skydd (1440x900 & 1280x800)', () => {
  test('Hoppar fram och tillbaka mellan alla 6 steg med live-synk i Granska, Blad & Leverera', async ({
    context,
    page,
  }) => {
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

    // 1. Starta plan (bostadskvarter_gata) med initialt namn
    await page.getByTestId('start-new-plan-btn').click();
    const dialog = page.getByTestId('kommun-dialog');
    await expect(dialog).toBeVisible();
    await page.getByTestId('kommun-select').selectOption('0180');
    await page.getByTestId('new-plan-name').fill('Kv. Initial Namn');
    await page.getByTestId('new-plan-crs-select').selectOption('EPSG:3011');
    await page.getByTestId('new-plan-template-bostadskvarter_gata').click();
    await page.getByTestId('kommun-confirm-btn').click();
    await expect(dialog).toHaveCount(0);

    // 2. Gå till Teckenförklaring (Steg 2): lägg till Centrum (C) för senare kombinerad användning (BC)
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="2"]').click();
    await expect(page.getByTestId('legend-catalog-browser')).toBeVisible();
    await page.getByTestId('legend-filter-anvandning').click();
    await page.getByTestId('legend-add-DP_KM_C2').click();
    await expect(page.getByTestId('plan-legend-panel')).toContainText('Centrum');

    // Gå till Rita plan (Steg 3) och rita en ny C-yta i sydvästra delen av kvarteret
    await page.getByTestId('legend-go-to-draw-btn').click();
    const mapCanvas = page.getByTestId('map-canvas');
    await expect(mapCanvas).toBeVisible();
    await expect
      .poll(() => mapCanvas.evaluate((c) => (c as HTMLCanvasElement).dataset.scale ?? ''))
      .not.toBe('');

    const originBounds = await mapCanvas.evaluate((c) => {
      const el = c as HTMLCanvasElement;
      const ce = Number(el.dataset.centerE ?? '0');
      const cn = Number(el.dataset.centerN ?? '0');
      return { ox: ce - 60, oy: cn - 50 };
    });
    expect(Number.isFinite(originBounds.ox)).toBe(true);
    expect(Number.isFinite(originBounds.oy)).toBe(true);

    const cItemBtn = page.locator('[data-testid^="rita-legend-item-"]', { hasText: 'Centrum' }).first();
    await cItemBtn.click();
    await page.getByTestId('legend-mode-rect').click();
    await submitNumericCmd(page, `N ${originBounds.oy + 22} E ${originBounds.ox + 12}`);
    await submitNumericCmd(page, '24 < 0');
    await submitNumericCmd(page, '20 < 90');
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const raw =
            document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]')?.dataset
              .placedLabels ?? '[]';
          const parsed = JSON.parse(raw) as Array<{ text: string }>;
          return parsed.some((p) => p.text === 'C');
        }),
      )
      .toBe(true);

    // 3. Gå till Granska (Steg 4) -> läs initiala nyckeltal och kontrollera 0 fel
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
    const traffic = page.getByTestId('validation-traffic-light');
    await expect(traffic).toBeVisible();
    await expect(traffic).toHaveAttribute('data-status', 'green');
    await expect(traffic).toContainText('Fel: 0');
    const initialKpiText = await page.getByTestId('kf-kpi-grid').innerText();
    expect(initialKpiText).toContain('m²');

    // 4. Gå till Blad (Steg 5) -> kontrollera Plankarta + Fysisk modell (1440x900)
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
    await expect(page.getByTestId('titleblock-plannamn')).toHaveValue('Kv. Initial Namn');

    await page.getByTestId('step4-tab-fysisk_modell').click();
    const stlModeSel = page.getByTestId('pm-stl-mode-select');
    await expect(stlModeSel).toBeVisible();
    const stlBox1440 = await stlModeSel.evaluate((el) => {
      const s = el as HTMLSelectElement;
      const r = s.getBoundingClientRect();
      return { width: r.width, scrollWidth: s.scrollWidth, clientWidth: s.clientWidth };
    });
    expect(stlBox1440.width).toBeGreaterThanOrEqual(200);
    expect(stlBox1440.scrollWidth).toBeLessThanOrEqual(stlBox1440.clientWidth + 2);
    await assertCleanLayout(page, 'Blad Fysisk modell 1440x900');
    await saveShot(page, '01_blad_fysisk_modell_1440x900.png');

    // 5. Gå till Leverera (Steg 6) -> skapa och tagga planbeskrivning så korsvalidering är aktiv
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();
    await expect(page.getByTestId('step5-readiness-badge')).toContainText('Redo för leverans');
    await page.getByTestId('pb-create-draft-btn').click();
    await page.getByTestId('pb-offline-tag-btn').click();
    await expect(page.getByTestId('pb-readiness-status')).toContainText('Klar för leverans');

    // 6. HOPPA BAKÅT till Underlag (Steg 1) -> ändra Plannamn & Diarienummer
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="1"]').click();
    const nameInp = page.getByTestId('step1-meta-plannamn');
    const dnrInp = page.getByTestId('step1-meta-diarienummer');
    await expect(nameInp).toBeVisible();
    await nameInp.fill('Kv. Uppdaterad Plan');
    await dnrInp.fill('Dnr 2026-999');
    await expect(page.getByTestId('header-plan-meta-btn')).toContainText('Kv. Uppdaterad Plan');

    // 7. HOPPA BAKÅT / VIDARE till Teckenförklaring (Steg 2) -> ändra h₁ från 16 till 26 m
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="2"]').click();
    const hTrigger = page.locator('[data-testid^="legend-edit-trigger-"]', { hasText: 'h₁' }).first();
    await hTrigger.click();
    await expect(page.getByTestId('legend-edit-form')).toBeVisible();
    await page.locator('input[data-testid^="legend-edit-param-"]').first().fill('26');
    await page.getByTestId('legend-edit-save-btn').click();
    await expect(page.getByTestId('plan-legend-panel')).toContainText('26');

    // 8. Gå till Rita plan (Steg 3) -> inspektera yta & kombinera användning till BC direkt i inspektören
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="3"]').click();
    await page.getByTestId('cad-fit-btn').click();
    await settleFrames(page);
    await page.getByTestId('tool-select').click();
    // Klicka mitt på B-etiketten i kvarteret (där h₁=26m och B gäller)
    const bCoords = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-canvas"]');
      const raw = c?.dataset.placedLabels ?? '[]';
      const parsed = JSON.parse(raw) as Array<{ text: string; worldE: number; worldN: number }>;
      return parsed.find((l) => l.text === 'B') ?? null;
    });
    expect(bCoords).not.toBeNull();
    await clickWorldOnCanvas(page, bCoords!.worldE, bCoords!.worldN);
    await page.getByTestId('step2-tab-objekt').click();

    const inspectorCard = page.getByTestId('rita-selected-provisions-card');
    await expect(inspectorCard).toBeVisible();
    await expect(inspectorCard).toContainText('26');

    const useSelect = page.getByTestId('rita-inspector-use-select');
    const cOptValue = await useSelect.evaluate((el) => {
      const sel = el as HTMLSelectElement;
      const opt = Array.from(sel.options).find((o) => o.text.includes('Centrum'));
      return opt?.value ?? '';
    });
    expect(cOptValue).not.toBe('');
    await useSelect.selectOption(cOptValue);
    await page.getByTestId('rita-inspector-combine-use-btn').click();
    await expect(inspectorCard).toContainText('+ C — Centrum (delad användning)');

    await page.setViewportSize({ width: 1280, height: 800 });
    await settleFrames(page);
    await assertCleanLayout(page, 'Rita plan inspektör 1280x800');
    await saveShot(page, '02_rita_inspector_1280x800.png');

    // 9. Kontrollera att Granska (Steg 4) uppdaterats direkt (BTA/volym + metadata + 0 fel)
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="4"]').click();
    await expect(traffic).toHaveAttribute('data-status', 'green');
    await expect(traffic).toContainText('Fel: 0');
    await expect(page.getByTestId('header-plan-meta-btn')).toContainText('Kv. Uppdaterad Plan');
    await expect
      .poll(() => page.getByTestId('kf-kpi-grid').innerText())
      .not.toBe(initialKpiText);
    await expect(page.getByTestId('kf-usage-table')).toContainText('BC');
    await assertCleanLayout(page, 'Granska uppdaterad 1280x800');
    await saveShot(page, '03_granska_updated_1280x800.png');

    // 10. Kontrollera att Blad (Steg 5) uppdaterats direkt vid 1280x800 (Plankarta, Volymstudie, Fysisk modell)
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();
    await page.getByTestId('step4-tab-plankarta').click();
    await expect(page.getByTestId('titleblock-plannamn')).toHaveValue('Kv. Uppdaterad Plan');
    await expect(page.getByTestId('titleblock-diarienummer')).toHaveValue('Dnr 2026-999');

    await page.getByTestId('step4-tab-volymstudie').click();
    await expect(page.getByTestId('volume-key-figures-table')).toContainText('26');

    await page.getByTestId('step4-tab-fysisk_modell').click();
    await expect(stlModeSel).toBeVisible();
    const stlBox1280 = await stlModeSel.evaluate((el) => {
      const s = el as HTMLSelectElement;
      const r = s.getBoundingClientRect();
      return { width: r.width, scrollWidth: s.scrollWidth, clientWidth: s.clientWidth };
    });
    expect(stlBox1280.width).toBeGreaterThanOrEqual(200);
    expect(stlBox1280.scrollWidth).toBeLessThanOrEqual(stlBox1280.clientWidth + 2);
    await expect(page.getByTestId('pm-toolbar-zip-btn')).toBeVisible();
    await assertCleanLayout(page, 'Blad Fysisk modell 1280x800');
    await saveShot(page, '04_blad_fysisk_modell_1280x800.png');

    // 11. Kontrollera att Leverera (Steg 6) räknar om korsvalideringen direkt utan ny uppladdning
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="6"]').click();
    const pbReadinessCard = page.getByTestId('pb-readiness-card');
    await expect(pbReadinessCard).toBeVisible();
    // Ändrat diarienummer och kombinerad användning BC ska direkt ge uppdaterad korsvalidering och genvägar utan omladdning
    await expect(pbReadinessCard).toContainText('85,7 %');
    await expect(pbReadinessCard).toContainText('Bestämmelser utan motiv (1): BC');
    await expect(pbReadinessCard).toContainText('Metadataavvikelser');
    await expect(pbReadinessCard).toContainText('Dnr 2026-999');
    await expect(page.getByTestId('pb-shortcut-rita')).toBeVisible();
    await expect(page.getByTestId('pb-shortcut-granska-meta')).toBeVisible();

    await assertCleanLayout(page, 'Leverera korsvalidering 1440x900');
    await saveShot(page, '05_leverera_crossval_1440x900.png');

    // Regenerera & tagga planbeskrivningen mot uppdaterad plan -> 100 % täckning & 0 avvikelser
    await page.getByTestId('pb-create-draft-btn').click();
    await page.getByTestId('pb-offline-tag-btn').click();
    await expect(page.getByTestId('pb-readiness-status')).toContainText('Klar för leverans');
    await expect(pbReadinessCard).toContainText('100 %');
    await expect(pbReadinessCard).not.toContainText('Metadataavvikelser');
    await expect(pbReadinessCard).not.toContainText('Bestämmelser utan motiv');

    expect(blockedUrls).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('Tom/minimal plan i alla 6 Blad-flikar ger 0 fel, tydlig vägledning och rent flikbyte', async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });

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

    await page.getByTestId('start-new-plan-btn').click();
    const dialog = page.getByTestId('kommun-dialog');
    await expect(dialog).toBeVisible();
    await page.getByTestId('kommun-select').selectOption('0180');
    await page.getByTestId('new-plan-crs-select').selectOption('EPSG:3011');
    await page.getByTestId('kommun-confirm-btn').click();
    await expect(dialog).toHaveCount(0);
    await page.locator('nav[aria-label="Arbetssteg"] button[data-step="5"]').click();

    const tabs = [
      'plankarta',
      'illustrationsplan',
      'volymstudie',
      'solstudie',
      'sektioner',
      'fysisk_modell',
    ] as const;

    for (const tab of tabs) {
      await page.getByTestId(`step4-tab-${tab}`).click();
      await settleFrames(page);
      await expect(page.getByTestId('step4-empty-guidance')).toBeVisible();
      await assertCleanLayout(page, `Tom plan Blad/${tab} 1280x800`);
    }

    // Testa också Fysisk modells delvyer på tom plan
    await page.getByTestId('pm-subview-slices').click();
    await settleFrames(page);
    await page.getByTestId('pm-subview-paving').click();
    await settleFrames(page);
    await page.getByTestId('pm-subview-3d').click();
    await settleFrames(page);
    await saveShot(page, '06_blad_empty_guidance_1280x800.png');

    // Klicka på genväg från tom Blad-vägledning direkt till Rita plan
    await page.getByTestId('step4-goto-rita-btn').click();
    await expect(page.getByTestId('cad-tool-rail')).toBeVisible();

    expect(blockedUrls).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
