import { defineConfig } from '@playwright/test';
const baseURL = 'http://127.0.0.1:' + (process.env.MOBILE_TEST_PORT || '4173');
export default defineConfig({
  testDir: './tests/mobile', testMatch: '**/*.spec.mjs', fullyParallel: true,
  use: { baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }, { name: 'webkit', use: { browserName: 'webkit' } }],
  webServer: { command: 'node tests/mobile/server.mjs', url: baseURL, reuseExistingServer: false },
});
