import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'fflate';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

function compressFile(srcRel, destRel) {
  const srcPath = resolve(rootDir, srcRel);
  const destPath = resolve(rootDir, destRel);
  if (!existsSync(srcPath)) {
    throw new Error(`Missing source asset: ${srcPath}`);
  }
  mkdirSync(dirname(destPath), { recursive: true });
  const raw = readFileSync(srcPath);
  const gz = gzipSync(raw, { level: 9 });
  writeFileSync(destPath, gz);
  return { srcRel, destRel, rawBytes: raw.length, gzBytes: gz.length };
}

const tasks = [
  ['node_modules/sql.js/dist/sql-wasm.wasm', 'src/assets/sql-wasm.wasm.gz'],
  ['node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', 'src/assets/libredwg-web.wasm.gz'],
  ['scripts/vendor/arimo/Arimo-Regular.ttf', 'src/assets/fonts/Arimo-Regular.ttf.gz'],
  ['scripts/vendor/arimo/Arimo-Bold.ttf', 'src/assets/fonts/Arimo-Bold.ttf.gz'],
  ['scripts/vendor/arimo/Arimo-Italic.ttf', 'src/assets/fonts/Arimo-Italic.ttf.gz'],
  ['scripts/vendor/arimo/Arimo-BoldItalic.ttf', 'src/assets/fonts/Arimo-BoldItalic.ttf.gz'],
];

const results = tasks.map(([src, dest]) => compressFile(src, dest));
for (const r of results) {
  const ratio = ((r.gzBytes / r.rawBytes) * 100).toFixed(1);
  process.stdout.write(`${r.destRel}: ${r.rawBytes} B -> ${r.gzBytes} B (${ratio}%)\n`);
}
