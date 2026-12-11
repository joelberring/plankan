import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_GPKG_PATH = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');

const VIEWPORTS = [
  { width: 1100, height: 800 },
  { width: 850, height: 700 },
] as const;

const OVERLAP_PAIRS: ReadonlyArray<readonly [string, string, string, string]> = [
  ['brand', '.pv-brand-capsule', 'steps', '.pv-steps'],
  ['steps', '.pv-steps', 'actions', '.pv-header-actions'],
  ['header', '.pv-header', 'panel', '.pv-panel'],
  ['header', '.pv-header', 'rail', '.pv-tool-rail'],
  ['header', '.pv-header', 'toolbar', '.pv-map-toolbar'],
  ['header', '.pv-header', 'blad-tabs', '.pv-blad-tabs'],
  ['header', '.pv-header', 'catalog', '[data-testid="legend-catalog-browser"]'],
  ['header', '.pv-header', 'granska-card', '.pv-granska-card'],
  ['drawer', '[data-testid="underlag-detail-drawer"]', 'zoom-pill', '.pv-zoom-pill'],
  ['drawer', '[data-testid="underlag-detail-drawer"]', 'panel', '.pv-panel'],
  ['drawer', '[data-testid="underlag-detail-drawer"]', 'status-left', '.pv-status-left'],
  ['zoom-pill', '.pv-zoom-pill', 'panel', '.pv-panel'],
  ['zoom-pill', '.pv-zoom-pill', 'status-right', '.pv-status-right'],
  ['rail', '.pv-tool-rail', 'toolbar', '.pv-map-toolbar'],
  ['toolbar', '.pv-map-toolbar', 'panel', '.pv-panel'],
  ['bottom-stack', '.pv-cad-bottom-stack', 'status-left', '.pv-status-left'],
  ['bottom-stack', '.pv-cad-bottom-stack', 'status-right', '.pv-status-right'],
  ['bottom-stack', '.pv-cad-bottom-stack', 'panel', '.pv-panel'],
  ['granska-card', '.pv-granska-card', 'panel', '.pv-panel'],
  ['catalog', '[data-testid="legend-catalog-browser"]', 'legend', '[data-testid="plan-legend-panel"]'],
  ['blad-tabs', '.pv-blad-tabs', 'panel', '.pv-panel'],
  ['blad-tabs', '.pv-blad-tabs', 'rail', '.pv-tool-rail'],
  ['status-left', '.pv-status-left', 'status-right', '.pv-status-right'],
];

test('Responsive layout regression: zero collisions at 1100x800 & 850x700 across Steg 1-6 and map-canvas click pass-through', async ({
  context,
  page,
}) => {
  expect(fs.existsSync(DIST_HTML_PATH), 'dist/plankan.html must exist').toBe(true);

  const pageErrors: string[] = [];
  const externalRequests: string[] = [];

  await context.route('**', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    externalRequests.push(u);
    return route.abort();
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });

  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('start-open-gpkg-btn').click(),
  ]);
  await fileChooser.setFiles(DEMO_GPKG_PATH);
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  await expect(page.getByTestId('underlag-detail-drawer')).toBeVisible();

  for (const step of [1, 2, 3, 4, 5, 6] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator(`nav[aria-label="Arbetssteg"] button[data-step="${step}"]`).click();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        overflow.scrollWidth,
        `Step ${step} horizontal overflow at ${vp.width}x${vp.height}`,
      ).toBeLessThanOrEqual(overflow.clientWidth);

      const collisions = await page.evaluate((pairs) => {
        const isVisible = (el: Element | null): el is HTMLElement => {
          if (!(el instanceof HTMLElement)) return false;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) {
            return false;
          }
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const overlaps = (a: DOMRect, b: DOMRect): boolean =>
          !(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1);

        const hits: string[] = [];
        for (const [nameA, selA, nameB, selB] of pairs) {
          const elA = document.querySelector(selA);
          const elB = document.querySelector(selB);
          if (!isVisible(elA) || !isVisible(elB)) continue;
          const rA = elA.getBoundingClientRect();
          const rB = elB.getBoundingClientRect();
          if (overlaps(rA, rB)) {
            hits.push(
              `${nameA}(${Math.round(rA.left)},${Math.round(rA.top)},${Math.round(rA.right)},${Math.round(rA.bottom)}) vs ${nameB}(${Math.round(rB.left)},${Math.round(rB.top)},${Math.round(rB.right)},${Math.round(rB.bottom)})`,
            );
          }
        }
        return hits;
      }, OVERLAP_PAIRS);

      expect(collisions, `Step ${step} collisions at ${vp.width}x${vp.height}`).toEqual([]);

      if (step === 1 || step === 3) {
        const passThrough = await page.evaluate(() => {
          const canvas = document.querySelector('[data-testid="map-canvas"]');
          if (!(canvas instanceof HTMLCanvasElement)) {
            return { ok: false, hits: 0, misses: ['missing map-canvas'] };
          }
          const cRect = canvas.getBoundingClientRect();
          const blockers: DOMRect[] = [];
          const blockerSelectors = [
            '.pv-brand-capsule',
            '.pv-steps',
            '.pv-header-actions',
            '.pv-panel > *',
            '.pv-tool-rail > *',
            '.pv-status-left',
            '.pv-status-right',
            '[data-testid="underlag-detail-drawer"]',
            '.pv-map-toolbar',
            '.pv-cad-bottom-stack > *',
            '.pv-zoom-pill',
          ];
          for (const sel of blockerSelectors) {
            for (const el of document.querySelectorAll(sel)) {
              const cs = getComputedStyle(el);
              if (cs.display === 'none' || cs.visibility === 'hidden') continue;
              const r = el.getBoundingClientRect();
              if (r.width > 0 && r.height > 0) blockers.push(r);
            }
          }
          let hits = 0;
          const misses: string[] = [];
          for (let x = 35; x < cRect.right - 20; x += 100) {
            for (let y = 35; y < cRect.bottom - 20; y += 90) {
              const blocked = blockers.some(
                (b) => x >= b.left - 4 && x <= b.right + 4 && y >= b.top - 4 && y <= b.bottom + 4,
              );
              if (blocked) continue;
              const hit = document.elementFromPoint(x, y);
              if (hit === canvas) hits++;
              else misses.push(`${x},${y}:${hit?.tagName ?? 'null'}.${hit?.className ?? ''}`);
            }
          }
          return { ok: misses.length === 0 && hits > 0, hits, misses };
        });
        expect(
          passThrough.ok,
          `Step ${step} map-canvas pass-through at ${vp.width}x${vp.height}: ${passThrough.misses.join('; ')}`,
        ).toBe(true);
      }
    }
  }

  expect(externalRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
