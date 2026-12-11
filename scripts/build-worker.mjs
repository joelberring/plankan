import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'fflate';
import { build } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT_DIR = resolve(__dirname, '..');
const OUT_FILE = resolve(ROOT_DIR, 'src/assets/worker.iife.js.gz');

/**
 * Strips Node-only Emscripten branches (`import("node:module")`, `import.meta.url`,
 * `require("node:*")`) from `@mlightcad/libredwg-web/wasm/libredwg-web.js` so the
 * inline browser Blob IIFE worker has zero Node dependencies and valid classic-worker syntax.
 */
function browserLibreDwgPlugin() {
  return {
    name: 'browser-libredwg-iife',
    enforce: 'pre',
    transform(code, id) {
      const norm = id.replace(/\\/g, '/');
      if (!norm.endsWith('/@mlightcad/libredwg-web/wasm/libredwg-web.js')) {
        return null;
      }
      const patched = code
        .replace(
          'if(ENVIRONMENT_IS_NODE){const{createRequire}=await import("node:module");var require=createRequire(import.meta.url)}',
          'if(false){}',
        )
        .replace(/var _scriptName=import\.meta\.url;/g, 'var _scriptName="";')
        .replace(
          /new URL\("libredwg-web\.wasm",import\.meta\.url\)\.href/g,
          '"libredwg-web.wasm"',
        )
        .replace(/require\("node:fs"\)/g, 'null')
        .replace(/require\("node:path"\)/g, 'null')
        .replace(/require\("node:url"\)/g, 'null')
        .replace(/require\("node:crypto"\)/g, 'null');
      return { code: patched, map: null };
    },
  };
}

const buildResult = await build({
  configFile: false,
  logLevel: 'silent',
  plugins: [browserLibreDwgPlugin()],
  resolve: {
    alias: {
      '@': resolve(ROOT_DIR, 'src'),
    },
  },
  build: {
    write: false,
    emptyOutDir: false,
    minify: 'oxc',
    lib: {
      entry: resolve(ROOT_DIR, 'src/io/worker.ts'),
      name: 'PlanverktygetWorker',
      formats: ['iife'],
      fileName: () => 'worker.iife.js',
    },
    rolldownOptions: {
      output: {
        minify: {
          compress: {
            dropConsole: true,
            dropDebugger: true,
          },
        },
      },
    },
  },
});

const outputs = Array.isArray(buildResult) ? buildResult : [buildResult];
let jsCode = '';
for (const out of outputs) {
  if ('output' in out && Array.isArray(out.output)) {
    const chunk = out.output.find((item) => item.type === 'chunk');
    if (chunk && chunk.type === 'chunk') {
      jsCode = chunk.code;
      break;
    }
  }
}

if (!jsCode) {
  throw new Error('scripts/build-worker.mjs: Vite worker build produced no chunk output.');
}

if (/import\.meta/.test(jsCode) || /node:module|node:fs/.test(jsCode)) {
  throw new Error(
    'scripts/build-worker.mjs: Worker IIFE bundle still contains Node or import.meta references.',
  );
}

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

const rawBytes = new TextEncoder().encode(jsCode);
const gzBytes = gzipSync(rawBytes, { level: 9, mtime: 0 });
if (isGzipContentUnchanged(OUT_FILE, rawBytes, gzBytes)) {
  console.log(`src/assets/worker.iife.js.gz: ${rawBytes.length} B -> ${gzBytes.length} B (unchanged, skipped)`);
} else {
  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, gzBytes);
  console.log(`src/assets/worker.iife.js.gz: ${rawBytes.length} B -> ${gzBytes.length} B`);
}
