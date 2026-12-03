import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          CHALLENGE_COOKIE_SECRET: 'test-only-challenge-cookie-secret-at-least-32-bytes'
        }
      }
    })
  ],
  test: {
    include: ['src/**/*.test.ts'],
    reporters: ['verbose']
  }
});
