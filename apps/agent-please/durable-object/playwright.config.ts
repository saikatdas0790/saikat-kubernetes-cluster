import { defineConfig } from '@playwright/test';

const baseUrl = 'http://localhost:8787';

export default defineConfig({
  testDir: './tests',
  reporter: 'list',
  timeout: 30_000,
  use: {
    baseURL: baseUrl,
    browserName: 'chromium',
    channel: 'chrome'
  },
  webServer: {
    command:
      'npm run dev -- --var CHALLENGE_COOKIE_SECRET:test-only-challenge-cookie-secret-at-least-32-bytes',
    url: `${baseUrl}/healthz`,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 30_000
  }
});
