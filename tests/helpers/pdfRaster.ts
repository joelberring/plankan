import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

const PDF_MJS_PATH = path.join(ROOT_DIR, 'node_modules', 'pdfjs-dist', 'build', 'pdf.min.mjs');
const PDF_WORKER_PATH = path.join(
  ROOT_DIR,
  'node_modules',
  'pdfjs-dist',
  'build',
  'pdf.worker.min.mjs',
);

export interface PdfTextItemInfo {
  readonly str: string;
  readonly xPt: number;
  readonly yPt: number;
  readonly widthPt: number;
  readonly heightPt: number;
}

export interface RasterizedPdfPage {
  readonly pageNumber: number;
  readonly numPages: number;
  readonly width: number;
  readonly height: number;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly pageSizeMm: readonly [number, number];
  readonly pngBuffer: Buffer;
  readonly textItems: readonly PdfTextItemInfo[];
  readonly fullText: string;
}

export interface PngCompareResult {
  readonly width: number;
  readonly height: number;
  readonly diffPixels: number;
  readonly totalPixels: number;
  readonly diffRatio: number;
}

function cropRgba(png: PNG, targetW: number, targetH: number): Uint8Array {
  if (png.width === targetW && png.height === targetH) {
    return png.data;
  }
  const out = Buffer.alloc(targetW * targetH * 4);
  for (let y = 0; y < targetH; y += 1) {
    const srcStart = y * png.width * 4;
    const dstStart = y * targetW * 4;
    png.data.copy(out, dstStart, srcStart, srcStart + targetW * 4);
  }
  return out;
}

export async function rasterizePdfInEdge(
  context: BrowserContext,
  pdfBytes: Uint8Array,
  options: { dpi?: number; pageNumber?: number } = {},
): Promise<RasterizedPdfPage> {
  const dpi = options.dpi ?? 150;
  const pageNumber = options.pageNumber ?? 1;

  if (!fs.existsSync(PDF_MJS_PATH) || !fs.existsSync(PDF_WORKER_PATH)) {
    throw new Error(`pdfjs-dist build artifacts not found at ${PDF_MJS_PATH}`);
  }

  const pdfLibSource = fs.readFileSync(PDF_MJS_PATH, 'utf8');
  const pdfWorkerSource = fs.readFileSync(PDF_WORKER_PATH, 'utf8');

  const rasterPage = await context.newPage();
  try {
    await rasterPage.setContent(
      '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',
    );

    const result = await rasterPage.evaluate(
      async ({
        pdfLibSource: libSrc,
        pdfWorkerSource: wrkSrc,
        bytesArr,
        targetDpi,
        targetPage,
      }) => {
        const workerBlobUrl = URL.createObjectURL(
          new Blob([wrkSrc], { type: 'application/javascript' }),
        );
        const libBlobUrl = URL.createObjectURL(
          new Blob([libSrc], { type: 'application/javascript' }),
        );
        try {
          const pdfjs = (await import(/* @vite-ignore */ libBlobUrl)) as {
            GlobalWorkerOptions: { workerSrc: string };
            getDocument: (src: { data: Uint8Array }) => {
              promise: Promise<{
                numPages: number;
                getPage: (n: number) => Promise<{
                  getViewport: (opts: { scale: number }) => {
                    width: number;
                    height: number;
                  };
                  render: (ctx: {
                    canvasContext: CanvasRenderingContext2D;
                    viewport: { width: number; height: number };
                  }) => { promise: Promise<void> };
                  getTextContent: () => Promise<{
                    items: Array<{
                      str?: string;
                      transform?: number[];
                      width?: number;
                      height?: number;
                    }>;
                  }>;
                }>;
                cleanup: () => Promise<void>;
              }>;
              destroy: () => Promise<void>;
            };
          };
          pdfjs.GlobalWorkerOptions.workerSrc = workerBlobUrl;

          const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytesArr) });
          const doc = await loadingTask.promise;
          try {
            const page = await doc.getPage(targetPage);
            const ptViewport = page.getViewport({ scale: 1.0 });
            const scale = targetDpi / 72.0;
            const viewport = page.getViewport({ scale });

            const canvas = document.createElement('canvas');
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Failed to obtain 2D canvas context');

            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({ canvasContext: ctx, viewport }).promise;
            const pngDataUrl = canvas.toDataURL('image/png');

            const textContent = await page.getTextContent();
            const textItems = textContent.items
              .filter((it) => typeof it.str === 'string' && it.str.length > 0)
              .map((it) => {
                const tr = it.transform ?? [1, 0, 0, 1, 0, 0];
                return {
                  str: it.str ?? '',
                  xPt: Number(tr[4] ?? 0),
                  yPt: Number(tr[5] ?? 0),
                  widthPt: Number(it.width ?? 0),
                  heightPt: Number(it.height ?? 0),
                };
              });

            const fullText = textItems.map((t) => t.str).join(' ');
            const mmPerPt = 25.4 / 72.0;

            return {
              pageNumber: targetPage,
              numPages: doc.numPages,
              width: canvas.width,
              height: canvas.height,
              pageWidthPt: ptViewport.width,
              pageHeightPt: ptViewport.height,
              pageSizeMm: [ptViewport.width * mmPerPt, ptViewport.height * mmPerPt] as const,
              pngBase64: pngDataUrl.replace(/^data:image\/png;base64,/, ''),
              textItems,
              fullText,
            };
          } finally {
            await doc.cleanup();
            await loadingTask.destroy();
          }
        } finally {
          URL.revokeObjectURL(workerBlobUrl);
          URL.revokeObjectURL(libBlobUrl);
        }
      },
      {
        pdfLibSource,
        pdfWorkerSource,
        bytesArr: Array.from(pdfBytes),
        targetDpi: dpi,
        targetPage: pageNumber,
      },
    );

    return {
      pageNumber: result.pageNumber,
      numPages: result.numPages,
      width: result.width,
      height: result.height,
      pageWidthPt: result.pageWidthPt,
      pageHeightPt: result.pageHeightPt,
      pageSizeMm: result.pageSizeMm,
      pngBuffer: Buffer.from(result.pngBase64, 'base64'),
      textItems: result.textItems,
      fullText: result.fullText,
    };
  } finally {
    await rasterPage.close();
  }
}

export function comparePngBuffers(
  actualPngBuffer: Buffer,
  referencePngPath: string,
  options: { diffOutputPath?: string; threshold?: number } = {},
): PngCompareResult {
  const actualPng = PNG.sync.read(actualPngBuffer);
  const refPng = PNG.sync.read(fs.readFileSync(referencePngPath));

  if (
    Math.abs(actualPng.width - refPng.width) > 1 ||
    Math.abs(actualPng.height - refPng.height) > 1
  ) {
    throw new Error(
      `PNG dimensions mismatch: actual ${actualPng.width}x${actualPng.height} vs reference ${refPng.width}x${refPng.height}`,
    );
  }

  const width = Math.min(actualPng.width, refPng.width);
  const height = Math.min(actualPng.height, refPng.height);
  const actualData = cropRgba(actualPng, width, height);
  const refData = cropRgba(refPng, width, height);

  const diffPng = new PNG({ width, height });
  const diffPixels = pixelmatch(actualData, refData, diffPng.data, width, height, {
    threshold: options.threshold ?? 0.12,
  });

  if (options.diffOutputPath) {
    fs.mkdirSync(path.dirname(options.diffOutputPath), { recursive: true });
    fs.writeFileSync(options.diffOutputPath, PNG.sync.write(diffPng));
  }

  const totalPixels = width * height;
  return {
    width,
    height,
    diffPixels,
    totalPixels,
    diffRatio: diffPixels / totalPixels,
  };
}

export async function readPdfPageSizeMm(
  pdfBytes: Uint8Array,
  pageIndex = 0,
): Promise<readonly [number, number]> {
  const doc = await PDFDocument.load(pdfBytes);
  const page = doc.getPage(pageIndex);
  const { width, height } = page.getSize();
  const mmPerPt = 25.4 / 72.0;
  return [width * mmPerPt, height * mmPerPt] as const;
}
