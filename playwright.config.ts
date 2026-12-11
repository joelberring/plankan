import { defineConfig } from '@playwright/test';

function resolveChannel(): string | undefined {
  const raw = process.env.PW_CHANNEL;
  if (raw !== undefined) {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.toLowerCase() === 'chromium') {
      return undefined;
    }
    return trimmed;
  }
  if (process.platform === 'win32') return 'msedge';
  if (process.platform === 'darwin') return 'chrome';
  return undefined;
}

const channel = resolveChannel();

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60000,
  retries: 0,
  reporter: [['list']],
  use: {
    ...(channel ? { channel } : {}),
    headless: true,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  },
});
