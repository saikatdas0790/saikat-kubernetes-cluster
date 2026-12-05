import { defineConfig } from '@playwright/test';

const webUrl = 'http://localhost:5173';
const backendUrl = 'http://localhost:8787';

export default defineConfig({
  testDir: './tests/fullstack',
  reporter: 'list',
  timeout: 60_000,
  use: {
    baseURL: webUrl,
    browserName: 'chromium',
    channel: 'chrome'
  },
  webServer: [
    {
      command: [
        'npm run dev --',
        '--var CHALLENGE_COOKIE_SECRET:test-only-challenge-cookie-secret-at-least-32-bytes',
        `--var WEBAUTHN_ORIGIN:${webUrl}`,
        '--var WEBAUTHN_RP_ID:localhost'
      ].join(' '),
      cwd: '../durable-object',
      url: `${backendUrl}/healthz`,
      reuseExistingServer: true,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5173',
      url: `${webUrl}/login`,
      reuseExistingServer: true,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
      env: {
        AGENT_PLEASE_AUTH_API_URL: backendUrl,
        AGENT_PLEASE_REALTIME_URL: 'ws://localhost:8787'
      }
    }
  ]
});