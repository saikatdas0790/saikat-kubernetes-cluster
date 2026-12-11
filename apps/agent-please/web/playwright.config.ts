import { defineConfig } from '@playwright/test';

const existingServerUrl = process.env.PLAYWRIGHT_BASE_URL;
const applicationUrl = 'http://127.0.0.1:4180';

export default defineConfig({
  testDir: './tests',
  reporter: 'list',
  use: {
    baseURL: existingServerUrl ?? applicationUrl,
    browserName: 'chromium',
    channel: 'chrome'
  },
  webServer: existingServerUrl
    ? undefined
    : [
        {
          command: 'node tests/mock-auth-server.mjs',
          url: 'http://127.0.0.1:4181/healthz',
          reuseExistingServer: false,
          stdout: 'pipe',
          stderr: 'pipe'
        },
        {
          command: 'node build',
          url: applicationUrl,
          env: {
            HOST: '127.0.0.1',
            PORT: '4180',
            ORIGIN: applicationUrl,
            AGENT_PLEASE_AUTH_API_URL: 'http://127.0.0.1:4181'
          },
          reuseExistingServer: false,
          stdout: 'pipe',
          stderr: 'pipe'
        }
      ]
});
