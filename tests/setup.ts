import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'fflate';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PLANVERKTYGET_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(PLANVERKTYGET_ROOT, '..');
export const FIXTURES_DIR = path.join(PLANVERKTYGET_ROOT, 'fixtures');
export const DEMO_DIR = path.join(FIXTURES_DIR, 'demo');
export const GOLDEN_DIR = path.join(FIXTURES_DIR, 'golden');
export const DEMO_GPKG_PATH = path.join(DEMO_DIR, 'demo_kvarter.gpkg');
export const GRUNDKARTA_GPKG_PATH = path.join(DEMO_DIR, 'grundkarta.gpkg');
export const DIST_HTML_PATH = path.join(PLANVERKTYGET_ROOT, 'dist', 'planverktyget.html');
export const REVIEW_DIR = path.join(PLANVERKTYGET_ROOT, 'review');

export function readFileBytes(filePath: string): Uint8Array {
  const buf = fs.readFileSync(filePath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export function readDemoBytes(filename = 'demo_kvarter.gpkg'): Uint8Array {
  return readFileBytes(path.join(DEMO_DIR, filename));
}

export function readGoldenText(filename: string): string {
  return fs.readFileSync(path.join(GOLDEN_DIR, filename), 'utf8');
}

export function readGoldenJson<T>(filename: string): T {
  return JSON.parse(readGoldenText(filename)) as T;
}

export function readGzippedAssetBytes(assetRelPath: string): Uint8Array {
  const gzBytes = readFileBytes(path.join(PLANVERKTYGET_ROOT, 'src', 'assets', assetRelPath));
  return gunzipSync(gzBytes);
}
