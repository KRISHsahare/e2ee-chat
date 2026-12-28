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

/** A second server, where accounts may have three devices. Normally that is switched off. */
export const LINKING_ENV = {
  SERVER_PORT: '3101',
  DATABASE_PATH: join(tmpdir(), 'e2ee-chat-e2e-linking.db'),
  DEVICES_PER_USER: '3',
  LARGE_GROUPS: 'on',
};

/** A third server, where calls are on. The relay for them runs inside calls.e2e.ts. */
export const RELAY = { port: 3479, secret: 'only for the tests, where nobody can reach it' };
/** Another relay, for example coturn. See docs/TESTING.md. */
export const OTHER_RELAY = process.env['TEST_RELAY_URLS'];
export const CALLS_ENV = {
  SERVER_PORT: '3102',
  DATABASE_PATH: join(tmpdir(), 'e2ee-chat-e2e-calls.db'),
  CALLS: 'on',
  RELAY_URLS: OTHER_RELAY ?? `turn:127.0.0.1:${String(RELAY.port)}`,
  RELAY_SECRET: process.env['TEST_RELAY_SECRET'] ?? RELAY.secret,
};

/** A fourth server, where users can ask for pushes. Its pushes only go into a file. */
export const PUSH_ENV = {
  SERVER_PORT: '3104',
  DATABASE_PATH: join(tmpdir(), 'e2ee-chat-e2e-push.db'),
  PUSH: 'on',
  PUSH_CONTACT: 'https://chat.example',
  PUSHES_PATH: join(tmpdir(), 'e2ee-chat-e2e-pushes.txt'),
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
  webServer: [SERVER_ENV, LINKING_ENV, CALLS_ENV, PUSH_ENV].map((env) => ({
    command: 'node e2e/server.ts',
    url: `http://localhost:${env.SERVER_PORT}/health`,
    env,
    reuseExistingServer: false,
  })),
});
