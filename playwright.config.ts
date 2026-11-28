import { defineConfig } from '@playwright/test'
import { testOrigin, testPort } from './tests/browser/testOrigin'

export default defineConfig({
  testDir: './tests/browser',
  outputDir: 'test-results/browser',
  timeout: 30_000,
  // Contexts and testInfo artifacts are isolated. Three CI workers leave room
  // for PDF checks and audit after the expanded PDF suite in the ten-minute job.
  workers: process.env.CI ? 3 : 1,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/browser-results.json' }],
    ['./scripts/browser-failures.mjs'],
  ],
  use: {
    baseURL: testOrigin,
    reducedMotion: process.env.RIFF_REDUCED_MOTION === 'no-preference' ? 'no-preference' : 'reduce',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: ['**/fallback.spec.ts', '**/build-smoke.spec.ts'],
      use: { browserName: 'chromium', channel: 'chromium', colorScheme: 'light' },
    },
    {
      name: 'chromium-dark-a11y',
      testMatch: '**/accessibility.spec.ts',
      use: { browserName: 'chromium', channel: 'chromium', colorScheme: 'dark' },
    },
    {
      name: 'firefox-theme',
      testMatch: ['**/theme.spec.ts', '**/motion.spec.ts', '**/page-motion.spec.ts'],
      use: { browserName: 'firefox' },
    },
    {
      name: 'webkit-theme',
      testMatch: ['**/theme.spec.ts', '**/motion.spec.ts', '**/page-motion.spec.ts'],
      timeout: 60_000,
      use: { browserName: 'webkit', actionTimeout: 10_000 },
    },
    { name: 'chromium-json', testMatch: '**/fallback.spec.ts', use: { browserName: 'chromium', channel: 'chromium' } },
    { name: 'firefox-json', testMatch: '**/fallback.spec.ts', use: { browserName: 'firefox' } },
    // Fixture setup consumed ~24s of the former 30s budget in CI 34385945859.
    // Keep all assertions (default 5s) and bound individual UI actions to 10s.
    {
      name: 'webkit-json',
      testMatch: '**/fallback.spec.ts',
      timeout: 60_000,
      use: { browserName: 'webkit', actionTimeout: 10_000 },
    },
  ],
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${testPort} --strictPort`,
    url: testOrigin,
    reuseExistingServer: false,
  },
})
