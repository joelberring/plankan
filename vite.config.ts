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
    name: 'rename-planverktyget-html',
    closeBundle() {
      const distDir = resolve(import.meta.dirname, 'dist');
      const srcHtml = resolve(distDir, 'index.html');
      const destHtml = resolve(distDir, 'planverktyget.html');
      if (existsSync(srcHtml)) {
        if (existsSync(destHtml)) {
          rmSync(destHtml);
        }
        renameSync(srcHtml, destHtml);
      }
    },
  };
}

export default defineConfig({
  plugins: [
    gzBase64Plugin(),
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
