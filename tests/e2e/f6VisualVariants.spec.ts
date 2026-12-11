import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { rasterizePdfInEdge } from '../helpers/pdfRaster';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_HTML_PATH = path.join(ROOT_DIR, 'dist', 'plankan.html');
const DEMO_PLAN_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'demo_kvarter.gpkg');
const DEMO_GK_GPKG = path.join(ROOT_DIR, 'fixtures', 'demo', 'grundkarta.gpkg');
const REVIEW_F6_DIR = path.join(ROOT_DIR, 'review', 'F6');

const ILL_STYLES = ['arkitekt', 'akvarell', 'kvall', 'linje', 'minimal'] as const;
const VOL_STYLES = ['material', 'vit_modell', 'hojd', 'anvandning', 'byggratt'] as const;

interface WindowF6Hooks extends Window {
  __planverktygetRenderIllustrationPng?: (
    styleId?: string,
    opts?: { pageFormat?: string; orientation?: string },
  ) => string;
  __planverktygetExportIllustrationPdf?: (
    styleId?: string,
    opts?: { pageFormat?: string; orientation?: string },
  ) => Promise<Uint8Array>;
  __planverktygetRenderVolumeSnapshot?: (
    styleId?: string,
    opts?: { preset?: 'sw' | 'ne' | 'top'; widthPx?: number; heightPx?: number },
  ) => {
    dataUrl: string;
    pngBytes: Uint8Array;
    widthPx: number;
    heightPx: number;
  };
  __planverktygetExportVolumePdf?: (
    styleId?: string,
    opts?: { pageFormat?: string; orientation?: string },
  ) => Promise<Uint8Array>;
  __planverktygetBuildVolumeObjMtl?: (styleId?: string) => {
    obj: string;
    mtl: string;
    objFilename: string;
    mtlFilename: string;
    vertexCount: number;
    faceCount: number;
    materialCount: number;
  };
}

function decodePngDataUrl(dataUrl: string): Buffer {
  const idx = dataUrl.indexOf('base64,');
  if (idx < 0) throw new Error('Invalid PNG data URL');
  return Buffer.from(dataUrl.slice(idx + 7), 'base64');
}

test('F6 offline Edge E2E: render & export all 5 Illustrationsplan styles (PNG+PDF) and all 5 Volymstudie WebGL 3D styles (PNG + 3-view PDF + OBJ/MTL)', async ({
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

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(pathToFileURL(DIST_HTML_PATH).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  // 1. Load demo_kvarter.gpkg + grundkarta.gpkg
  const fcPlan = page.waitForEvent('filechooser');
  await page.locator('[data-testid="start-open-gpkg-btn"]').click();
  await (await fcPlan).setFiles(DEMO_PLAN_GPKG);
  await expect(page.getByTestId('start-view')).toHaveCount(0);
  const planTable = page.locator('[data-testid="plan-layers-table"]');
  if (!(await planTable.isVisible())) {
    await page.getByTestId('underlag-detail-toggle').click();
  }
  await expect(planTable).toBeVisible();

  const fcGk = page.waitForEvent('filechooser');
  await page.locator('[data-testid="open-grundkarta-btn"]').click();
  await (await fcGk).setFiles(DEMO_GK_GPKG);
  await expect(page.locator('[data-testid="grundkarta-layers-table"]')).toBeVisible();

  fs.mkdirSync(REVIEW_F6_DIR, { recursive: true });

  // 2. Step 5 (Blad) -> Illustrationsplan: verify UI & export all 5 styles PNG + PDF
  await page.locator('[data-step="5"]').click();
  await page.locator('[data-testid="step4-tab-illustrationsplan"]').click();
  await expect(page.locator('[data-testid="illustration-preview-canvas"]')).toBeVisible();

  const illSelect = page.locator('[data-testid="illustration-style-select"]');
  await expect(illSelect).toBeVisible();
  for (const styleId of ILL_STYLES) {
    await illSelect.selectOption(styleId);
    await page.waitForTimeout(80);

    const pngDataUrl = await page.evaluate((sid) => {
      const win = window as WindowF6Hooks;
      if (!win.__planverktygetRenderIllustrationPng) {
        throw new Error('Missing __planverktygetRenderIllustrationPng');
      }
      return win.__planverktygetRenderIllustrationPng(sid, {
        pageFormat: 'A3',
        orientation: 'landscape',
      });
    }, styleId);
    const pngBuf = decodePngDataUrl(pngDataUrl);
    expect(pngBuf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(pngBuf.byteLength).toBeGreaterThan(15000);
    fs.writeFileSync(path.join(REVIEW_F6_DIR, `illustrationsplan_${styleId}.png`), pngBuf);

    const pdfArr = await page.evaluate(async (sid) => {
      const win = window as WindowF6Hooks;
      if (!win.__planverktygetExportIllustrationPdf) {
        throw new Error('Missing __planverktygetExportIllustrationPdf');
      }
      const bytes = await win.__planverktygetExportIllustrationPdf(sid, {
        pageFormat: 'A3',
        orientation: 'landscape',
      });
      return Array.from(bytes);
    }, styleId);
    const pdfBuf = Buffer.from(pdfArr);
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.byteLength).toBeGreaterThan(5000);
    fs.writeFileSync(path.join(REVIEW_F6_DIR, `illustrationsplan_${styleId}.pdf`), pdfBuf);
  }

  // Rasterize arkitekt PDF at 150 dpi in Edge and verify non-binding banner & attribution
  const arkPdfBytes = new Uint8Array(
    fs.readFileSync(path.join(REVIEW_F6_DIR, 'illustrationsplan_arkitekt.pdf')),
  );
  const arkRaster = await rasterizePdfInEdge(context, arkPdfBytes, { dpi: 150 });
  fs.writeFileSync(
    path.join(REVIEW_F6_DIR, 'illustrationsplan_arkitekt_pdf_150dpi.png'),
    arkRaster.pngBuffer,
  );
  expect(arkRaster.fullText).toContain('ILLUSTRATIONSPLAN');
  expect(arkRaster.fullText).toContain('EJ JURIDISKT BINDANDE');
  expect(arkRaster.fullText).toContain('Källa: Boverket, Planbestämmelsekatalogen');

  // 3. Step 4 -> Volymstudie: verify WebGL 3D viewport, key figures, export all 5 styles PNG + 3-view PDF + OBJ/MTL
  await page.locator('[data-testid="step4-tab-volymstudie"]').click();
  await expect(page.locator('[data-testid="volume-3d-viewport"] canvas')).toBeVisible();
  const keyTable = page.locator('[data-testid="volume-key-figures-table"]');
  await expect(keyTable).toBeVisible();
  await expect(keyTable).toContainText('1 200');
  await expect(keyTable).toContainText('182');
  await expect(keyTable).toContainText('450');

  const volSelect = page.locator('[data-testid="volume-style-select"]');
  for (const styleId of VOL_STYLES) {
    await volSelect.selectOption(styleId);
    await page.waitForTimeout(100);

    const snap = await page.evaluate((sid) => {
      const win = window as WindowF6Hooks;
      if (!win.__planverktygetRenderVolumeSnapshot) {
        throw new Error('Missing __planverktygetRenderVolumeSnapshot');
      }
      return win.__planverktygetRenderVolumeSnapshot(sid, {
        preset: 'sw',
        widthPx: 1200,
        heightPx: 800,
      });
    }, styleId);
    const volPng = decodePngDataUrl(snap.dataUrl);
    expect(volPng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(volPng.byteLength).toBeGreaterThan(10000);
    fs.writeFileSync(path.join(REVIEW_F6_DIR, `volymstudie_${styleId}.png`), volPng);

    const volPdfArr = await page.evaluate(async (sid) => {
      const win = window as WindowF6Hooks;
      if (!win.__planverktygetExportVolumePdf) {
        throw new Error('Missing __planverktygetExportVolumePdf');
      }
      const bytes = await win.__planverktygetExportVolumePdf(sid, {
        pageFormat: 'A3',
        orientation: 'landscape',
      });
      return Array.from(bytes);
    }, styleId);
    const volPdf = Buffer.from(volPdfArr);
    expect(volPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(volPdf.byteLength).toBeGreaterThan(10000);
    fs.writeFileSync(path.join(REVIEW_F6_DIR, `volymstudie_${styleId}.pdf`), volPdf);
  }

  // Rasterize material 3-view Volymstudie PDF at 150 dpi and verify all 3 views & BYGGRÄTT I SIFFROR
  const matPdfBytes = new Uint8Array(
    fs.readFileSync(path.join(REVIEW_F6_DIR, 'volymstudie_material.pdf')),
  );
  const matRaster = await rasterizePdfInEdge(context, matPdfBytes, { dpi: 150 });
  fs.writeFileSync(
    path.join(REVIEW_F6_DIR, 'volymstudie_material_pdf_150dpi.png'),
    matRaster.pngBuffer,
  );
  expect(matRaster.fullText).toContain('Vy från sydväst');
  expect(matRaster.fullText).toContain('Vy från nordost');
  expect(matRaster.fullText).toContain('Ovanifrån');
  expect(matRaster.fullText).toContain('BYGGRÄTT I SIFFROR');

  // Export OBJ & MTL via hook and verify valid Wavefront output
  const objRes = await page.evaluate(() => {
    const win = window as WindowF6Hooks;
    if (!win.__planverktygetBuildVolumeObjMtl) {
      throw new Error('Missing __planverktygetBuildVolumeObjMtl');
    }
    return win.__planverktygetBuildVolumeObjMtl('material');
  });
  expect(objRes.objFilename).toBe('volymer_material.obj');
  expect(objRes.mtlFilename).toBe('volymer_material.mtl');
  expect(objRes.vertexCount).toBeGreaterThan(50);
  expect(objRes.faceCount).toBeGreaterThan(20);
  expect(objRes.materialCount).toBe(6);
  fs.writeFileSync(path.join(REVIEW_F6_DIR, objRes.objFilename), objRes.obj, 'utf8');
  fs.writeFileSync(path.join(REVIEW_F6_DIR, objRes.mtlFilename), objRes.mtl, 'utf8');

  expect(failedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
