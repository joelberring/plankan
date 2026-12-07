import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [
    {
      name: 'gz-base64',
      enforce: 'pre',
      load(id) {
        if (!id.endsWith('.gz?base64')) return null;
        const filePath = id.slice(0, -'?base64'.length);
        const buf = readFileSync(filePath);
        return `export default ${JSON.stringify(buf.toString('base64'))};`;
      },
    },
  ],
  assetsInclude: ['**/*.gz'],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/golden/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 30000,
  },
});
