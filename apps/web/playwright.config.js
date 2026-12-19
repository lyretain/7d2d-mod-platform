import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  reporter: 'line',
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    locale: 'zh-CN',
    viewport: { width: 1366, height: 820 },
    reducedMotion: 'reduce'
  },
  timeout: 30000
});
