import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const htmlPath = resolve(rootDir, 'dist/plankan.html');

const LIMIT_BYTES = 12 * 1024 * 1024; // 12 MiB = 12 582 912 B (soft warning target)
const MIB = 1024 * 1024;

if (!existsSync(htmlPath)) {
  console.error(`Missing bundle: ${htmlPath}. Run "pnpm build" first.`);
  process.exit(1);
}

const rawBuf = readFileSync(htmlPath);
const totalBytes = rawBuf.length;
const html = rawBuf.toString('utf8');

function formatBytes(bytes) {
  return bytes.toLocaleString('en-US');
}

function formatMiB(bytes) {
  return (bytes / MIB).toFixed(3);
}

function formatPct(bytes) {
  return ((bytes / totalBytes) * 100).toFixed(1) + '%';
}

function classifyGzBlob(gzBuf) {
  const raw = gunzipSync(gzBuf);
  if (raw.length >= 4 && raw[0] === 0x00 && raw[1] === 0x61 && raw[2] === 0x73 && raw[3] === 0x6d) {
    if (raw.length > 2_000_000 || raw.includes(Buffer.from('libredwg'))) {
      return { category: 'libredwg-web.wasm.gz', rawBytes: raw.length };
    }
    return { category: 'sql-wasm.wasm.gz', rawBytes: raw.length };
  }
  if (
    raw.length >= 4 &&
    ((raw[0] === 0x00 && raw[1] === 0x01 && raw[2] === 0x00 && raw[3] === 0x00) ||
      raw.subarray(0, 4).toString('ascii') === 'OTTO')
  ) {
    const ascii = raw.toString('latin1');
    const utf16 = raw.swap16 ? Buffer.from(raw).swap16().toString('utf16le') : '';
    const text = ascii + '\n' + utf16;
    let variant = 'Arimo-Unknown';
    if (/Arimo[- ]Bold ?Italic|Bold ?Italic/i.test(text)) variant = 'Arimo-BoldItalic';
    else if (/Arimo[- ]Bold|\bBold\b/i.test(text)) variant = 'Arimo-Bold';
    else if (/Arimo[- ]Italic|\bItalic\b/i.test(text)) variant = 'Arimo-Italic';
    else if (/Arimo[- ]Regular|\bRegular\b/i.test(text)) variant = 'Arimo-Regular';
    return { category: `Arimo: ${variant}`, group: 'arimo', rawBytes: raw.length };
  }
  const head = raw.subarray(0, 512).toString('utf8');
  if (head.includes('"bestammelser"') || head.includes('"inactiveIds"')) {
    return { category: 'catalog.slim.json.gz', rawBytes: raw.length };
  }
  return { category: 'worker.iife.js.gz', rawBytes: raw.length };
}

// Parse <style> blocks
let styleTotalBytes = 0;
const uiFonts = [];
let uiFontDataUriBytes = 0;

for (const styleMatch of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
  const styleInner = styleMatch[1];
  styleTotalBytes += Buffer.byteLength(styleMatch[0], 'utf8');

  for (const faceMatch of styleInner.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = faceMatch[1];
    const fam = body.match(/font-family:\s*['"]?([^;'"]+)['"]?/)?.[1] ?? 'Unknown';
    const weight = body.match(/font-weight:\s*(\d+)/)?.[1] ?? '400';
    const uriMatch = body.match(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/);
    if (uriMatch) {
      const uriBytes = Buffer.byteLength(uriMatch[0], 'utf8');
      const decodedBytes = Buffer.from(uriMatch[1], 'base64').length;
      uiFontDataUriBytes += uriBytes;
      uiFonts.push({ label: `${fam} ${weight}`, inlinedBytes: uriBytes, decodedBytes });
    }
  }
}

// Catch any woff2 data URIs outside @font-face if present
if (uiFonts.length === 0) {
  for (const uriMatch of html.matchAll(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g)) {
    const uriBytes = Buffer.byteLength(uriMatch[0], 'utf8');
    const decodedBytes = Buffer.from(uriMatch[1], 'base64').length;
    uiFontDataUriBytes += uriBytes;
    uiFonts.push({ label: `woff2 #${uiFonts.length + 1}`, inlinedBytes: uriBytes, decodedBytes });
  }
}

const cssBytes = styleTotalBytes - uiFontDataUriBytes;

// Parse <script> blocks
let scriptTotalBytes = 0;
let startImageBytes = 0;
let startImageDecodedBytes = 0;
const gzItems = [];

for (const scriptMatch of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
  const scriptContent = scriptMatch[1];
  scriptTotalBytes += Buffer.byteLength(scriptMatch[0], 'utf8');

  for (const imgMatch of scriptContent.matchAll(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/g)) {
    startImageBytes += Buffer.byteLength(imgMatch[0], 'utf8');
    startImageDecodedBytes += Buffer.from(imgMatch[1], 'base64').length;
  }

  for (const gzMatch of scriptContent.matchAll(/H4sI[A-Za-z0-9+/=]+/g)) {
    const b64 = gzMatch[0];
    const inlinedBytes = Buffer.byteLength(b64, 'utf8');
    const gzBuf = Buffer.from(b64, 'base64');
    const info = classifyGzBlob(gzBuf);
    gzItems.push({
      ...info,
      gzBytes: gzBuf.length,
      inlinedBytes,
    });
  }
}

const gzInlinedSum = gzItems.reduce((acc, item) => acc + item.inlinedBytes, 0);
const jsBytes = scriptTotalBytes - gzInlinedSum - startImageBytes;
const htmlWrapperBytes = totalBytes - styleTotalBytes - scriptTotalBytes;

const arimoItems = gzItems.filter((i) => i.group === 'arimo');
const arimoInlinedSum = arimoItems.reduce((acc, i) => acc + i.inlinedBytes, 0);
const arimoGzSum = arimoItems.reduce((acc, i) => acc + i.gzBytes, 0);
const arimoRawSum = arimoItems.reduce((acc, i) => acc + i.rawBytes, 0);

const findItem = (name) => gzItems.find((i) => i.category === name);
const libredwg = findItem('libredwg-web.wasm.gz');
const sqlWasm = findItem('sql-wasm.wasm.gz');
const worker = findItem('worker.iife.js.gz');
const catalog = findItem('catalog.slim.json.gz');

const rows = [
  {
    name: 'libredwg-web.wasm.gz',
    inlined: libredwg?.inlinedBytes ?? 0,
    detail: libredwg ? `gz ${formatBytes(libredwg.gzBytes)} B / raw ${formatBytes(libredwg.rawBytes)} B` : '-',
  },
  {
    name: 'sql-wasm.wasm.gz',
    inlined: sqlWasm?.inlinedBytes ?? 0,
    detail: sqlWasm ? `gz ${formatBytes(sqlWasm.gzBytes)} B / raw ${formatBytes(sqlWasm.rawBytes)} B` : '-',
  },
  {
    name: `Arimo fonts (${arimoItems.length} TTF.gz)`,
    inlined: arimoInlinedSum,
    detail: `gz ${formatBytes(arimoGzSum)} B / raw ${formatBytes(arimoRawSum)} B`,
  },
  ...arimoItems.map((a) => ({
    name: `  - ${a.category.replace('Arimo: ', '')}`,
    inlined: a.inlinedBytes,
    detail: `gz ${formatBytes(a.gzBytes)} B / raw ${formatBytes(a.rawBytes)} B`,
  })),
  {
    name: `UI woff2 fonts (${uiFonts.length})`,
    inlined: uiFontDataUriBytes,
    detail: `decoded ${formatBytes(uiFonts.reduce((s, f) => s + f.decodedBytes, 0))} B`,
  },
  ...uiFonts.map((f) => ({
    name: `  - ${f.label}`,
    inlined: f.inlinedBytes,
    detail: `decoded ${formatBytes(f.decodedBytes)} B`,
  })),
  {
    name: 'worker.iife.js.gz',
    inlined: worker?.inlinedBytes ?? 0,
    detail: worker ? `gz ${formatBytes(worker.gzBytes)} B / raw ${formatBytes(worker.rawBytes)} B` : '-',
  },
  {
    name: 'catalog.slim.json.gz',
    inlined: catalog?.inlinedBytes ?? 0,
    detail: catalog ? `gz ${formatBytes(catalog.gzBytes)} B / raw ${formatBytes(catalog.rawBytes)} B` : '-',
  },
  {
    name: 'Start image (plankan-start.webp)',
    inlined: startImageBytes,
    detail: `decoded ${formatBytes(startImageDecodedBytes)} B`,
  },
  {
    name: 'JS (app + libs + JSON)',
    inlined: jsBytes,
    detail: '-',
  },
  {
    name: 'CSS (excluding UI fonts)',
    inlined: cssBytes,
    detail: '-',
  },
  {
    name: 'HTML wrapper',
    inlined: htmlWrapperBytes,
    detail: '-',
  },
];

const marginBytes = LIMIT_BYTES - totalBytes;
const nameW = 36;
const bytesW = 12;
const mibW = 9;
const pctW = 7;

console.log(`Bundle: dist/plankan.html`);
console.log(`${'Component'.padEnd(nameW)} ${'Inlined B'.padStart(bytesW)} ${'MiB'.padStart(mibW)} ${'%'.padStart(pctW)}  Detail`);
console.log('-'.repeat(92));
for (const row of rows) {
  console.log(
    `${row.name.padEnd(nameW)} ${formatBytes(row.inlined).padStart(bytesW)} ${formatMiB(row.inlined).padStart(mibW)} ${formatPct(row.inlined).padStart(pctW)}  ${row.detail}`,
  );
}
console.log('-'.repeat(92));
console.log(
  `${'TOTAL'.padEnd(nameW)} ${formatBytes(totalBytes).padStart(bytesW)} ${formatMiB(totalBytes).padStart(mibW)} ${'100.0%'.padStart(pctW)}  Target: ${formatBytes(LIMIT_BYTES)} B (12.000 MiB)`,
);
if (marginBytes >= 0) {
  console.log(`Margin to 12 MiB: ${formatBytes(marginBytes)} B (${formatMiB(marginBytes)} MiB) under soft target`);
} else {
  console.warn(`WARNING: Bundle exceeds 12 MiB soft target by ${formatBytes(-marginBytes)} B (${formatMiB(-marginBytes)} MiB)!`);
}
process.exitCode = 0;
