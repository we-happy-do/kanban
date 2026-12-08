import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: true,
  workers: 1,
  timeout: 90_000,
  use: { browserName: 'chromium', trace: 'retain-on-failure' },
});
