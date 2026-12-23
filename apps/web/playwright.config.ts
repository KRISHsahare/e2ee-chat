import { defineConfig } from '@playwright/test';

const PORT = 3100;

/** Runs against the built page, hosted by the real server with its real security headers. */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  use: {
    baseURL: `http://localhost:${String(PORT)}`,
    // Uses the installed Chrome, so no separate browser download is needed.
    channel: 'chrome',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node e2e/server.ts',
    url: `http://localhost:${String(PORT)}/health`,
    env: { SERVER_PORT: String(PORT) },
    reuseExistingServer: false,
  },
});
