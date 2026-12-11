import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

function gzBase64Plugin(): Plugin {
  return {
    name: 'gz-base64',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('.gz?base64')) return null;
      const filePath = id.slice(0, -'?base64'.length);
      const buf = readFileSync(filePath);
      return `export default ${JSON.stringify(buf.toString('base64'))};`;
    },
  };
}

function renameSinglefilePlugin(): Plugin {
  return {
    name: 'rename-plankan-html',
    closeBundle() {
      const distDir = resolve(import.meta.dirname, 'dist');
      const srcHtml = resolve(distDir, 'index.html');
      const destHtml = resolve(distDir, 'plankan.html');
      if (existsSync(srcHtml)) {
        if (existsSync(destHtml)) {
          rmSync(destHtml);
        }
        renameSync(srcHtml, destHtml);
      }
    },
  };
}

function browserLibreDwgPlugin(): Plugin {
  return {
    name: 'browser-libredwg',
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

const disableAi = process.env.VITE_DISABLE_AI === '1';

export default defineConfig({
  define: {
    __PLANKAN_DISABLE_AI__: JSON.stringify(disableAi),
  },
  plugins: [
    gzBase64Plugin(),
    browserLibreDwgPlugin(),
    viteSingleFile({ removeViteModuleLoader: true }),
    renameSinglefilePlugin(),
  ],
  assetsInclude: ['**/*.gz'],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    minify: 'oxc',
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
