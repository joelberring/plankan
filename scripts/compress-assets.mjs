import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'fflate';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

function isGzipContentUnchanged(destPath, raw, gz) {
  if (!existsSync(destPath)) {
    return false;
  }
  const existingGz = readFileSync(destPath);
  if (Buffer.compare(existingGz, gz) === 0) {
    return true;
  }
  try {
    const decompressed = gunzipSync(existingGz);
    return Buffer.compare(decompressed, raw) === 0;
  } catch {
    return false;
  }
}

function compressFile(srcRel, destRel) {
  const srcPath = resolve(rootDir, srcRel);
  const destPath = resolve(rootDir, destRel);
  if (!existsSync(srcPath)) {
    throw new Error(`Missing source asset: ${srcPath}`);
  }
  const raw = readFileSync(srcPath);
  const gz = gzipSync(raw, { level: 9, mtime: 0 });
  if (isGzipContentUnchanged(destPath, raw, gz)) {
    return { srcRel, destRel, rawBytes: raw.length, gzBytes: gz.length, skipped: true };
  }
  mkdirSync(dirname(destPath), { recursive: true });
  writeFileSync(destPath, gz);
  return { srcRel, destRel, rawBytes: raw.length, gzBytes: gz.length, skipped: false };
}

const tasks = [
  ['node_modules/sql.js/dist/sql-wasm.wasm', 'src/assets/sql-wasm.wasm.gz'],
  ['node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', 'src/assets/libredwg-web.wasm.gz'],
  ['scripts/vendor/arimo/subset/Arimo-Regular.ttf', 'src/assets/fonts/Arimo-Regular.ttf.gz'],
  ['scripts/vendor/arimo/subset/Arimo-Bold.ttf', 'src/assets/fonts/Arimo-Bold.ttf.gz'],
  ['scripts/vendor/arimo/subset/Arimo-Italic.ttf', 'src/assets/fonts/Arimo-Italic.ttf.gz'],
];

const results = tasks.map(([src, dest]) => compressFile(src, dest));
for (const r of results) {
  const ratio = ((r.gzBytes / r.rawBytes) * 100).toFixed(1);
  const status = r.skipped ? ' (unchanged, skipped)' : '';
  process.stdout.write(`${r.destRel}: ${r.rawBytes} B -> ${r.gzBytes} B (${ratio}%)${status}\n`);
}
