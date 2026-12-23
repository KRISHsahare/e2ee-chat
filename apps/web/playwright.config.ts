import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const PORT = 3100;
const browser = process.env['TEST_BROWSER'] as 'firefox' | 'webkit' | undefined;
/** Also given to the key swap demo, which one test runs. */
export const SERVER_ENV = {
  SERVER_PORT: String(PORT),
  DATABASE_PATH: join(tmpdir(), 'e2ee-chat-e2e.db'),
};

/** Runs against the built page, hosted by the real server with its real security headers. */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  use: {
    baseURL: `http://localhost:${String(PORT)}`,
    // Uses the installed Chrome, so no separate browser download is needed. The checks on GitHub
    // also run in Firefox and WebKit, the engine of Safari.
    ...(browser
      ? { browserName: browser }
      : {
          channel: 'chrome',
          // A microphone that beeps, so that recording works on every computer.
          launchOptions: { args: ['--use-fake-device-for-media-stream'] },
        }),
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node e2e/server.ts',
    url: `http://localhost:${String(PORT)}/health`,
    env: SERVER_ENV,
    reuseExistingServer: false,
  },
});
