import { defineConfig } from '@playwright/test';

const existingServerUrl = process.env.PLAYWRIGHT_BASE_URL;
const applicationUrl = 'http://127.0.0.1:4180';
const counterApiUrl = 'http://127.0.0.1:4181/counter';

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
          command: 'node tests/counter-server.mjs',
          url: counterApiUrl,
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
            AGENT_PLEASE_COUNTER_API_URL: counterApiUrl
          },
          reuseExistingServer: false,
          stdout: 'pipe',
          stderr: 'pipe'
        }
      ]
});