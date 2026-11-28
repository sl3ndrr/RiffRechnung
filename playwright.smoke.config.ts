import { defineConfig } from '@playwright/test'
import browserConfig from './playwright.config'
import { smokeOrigin, smokePort } from './tests/browser/testOrigin'

export default defineConfig({
  ...browserConfig,
  outputDir: 'test-results/smoke',
  reporter: [['list'], ['json', { outputFile: 'test-results/smoke-results.json' }], ['./scripts/browser-failures.mjs']],
  projects: [
    {
      name: 'chromium-smoke',
      testMatch: '**/build-smoke.spec.ts',
      use: { browserName: 'chromium', channel: 'chromium', actionTimeout: 12_000 },
    },
  ],
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${smokePort} --strictPort`,
    url: smokeOrigin,
    reuseExistingServer: false,
  },
  use: { ...browserConfig.use, baseURL: smokeOrigin },
})
