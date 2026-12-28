import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Config, DEFAULT_CONFIG, LARGE_GROUP_RATE_LIMITS, LIMITS } from './config.ts';

type Environment = Partial<Record<string, string>>;

const DAY_MS = 24 * 60 * 60_000;
const MEGABYTE = 1024 * 1024;
const MIN_SECRET_LENGTH = 32;

/** Reads the settings that can be given from outside. Throws if one makes no sense. */
export function readEnvironment(env: Environment) {
  const port = numberFrom(env, 'SERVER_PORT', 3001, 1, 65_535);
  const list = (name: string) =>
    env[name]
      ?.split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '');
  const config: Partial<Config> = {
    // The web page is either hosted by Vite during development, or by this server.
    allowedOrigins: list('ALLOWED_ORIGINS') ?? [
      ...DEFAULT_CONFIG.allowedOrigins,
      `http://localhost:${String(port)}`,
    ],
    trustedProxies: list('TRUSTED_PROXIES') ?? [],
    messageLifetimeMs: numberFrom(env, 'MESSAGE_DAYS', 30, 1, LIMITS.messageDays) * DAY_MS,
    maxDatabaseBytes: numberFrom(env, 'MAX_DATABASE_MB', 1024, 1, 1024 * 1024) * MEGABYTE,
    maxFilesBytes: numberFrom(env, 'MAX_FILES_MB', 4096, 1, 1024 * 1024) * MEGABYTE,
    relay: relayFrom(env, list('RELAY_URLS') ?? []),
    offlinePages: isOn(env, 'OFFLINE_PAGES', true),
    push: pushFrom(env),
    ...(isOn(env, 'LARGE_GROUPS', false)
      ? { largeGroups: true, rateLimits: LARGE_GROUP_RATE_LIMITS }
      : {}),
  };
  const databasePath =
    env['DATABASE_PATH'] ?? fileURLToPath(new URL('../data/chat.db', import.meta.url));
  return {
    port,
    host: env['HOST'] ?? '127.0.0.1',
    databasePath,
    filesPath: env['FILES_PATH'] ?? join(dirname(databasePath), 'files'),
    metricsPort: env['METRICS_PORT'] ? numberFrom(env, 'METRICS_PORT', 0, 1, 65_535) : undefined,
    metricsHost: env['METRICS_HOST'] ?? '127.0.0.1',
    config,
  };
}

function relayFrom(env: Environment, urls: string[]): Config['relay'] {
  if (!isOn(env, 'CALLS', false)) return null;
  if (urls.length === 0 || !urls.every((url) => /^turns?:[^\s/]+$/.test(url))) {
    throw new Error('CALLS need RELAY_URLS, such as turn:relay.example:3478');
  }
  const secret = env['RELAY_SECRET'] ?? '';
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`RELAY_SECRET must have at least ${String(MIN_SECRET_LENGTH)} characters`);
  }
  return { urls, secret };
}

function pushFrom(env: Environment): Config['push'] {
  // The same program in the browser shows pushes. If a fault makes someone switch it off, the server
  // has to start all the same.
  if (!isOn(env, 'PUSH', false) || !isOn(env, 'OFFLINE_PAGES', true)) return null;
  const contact = env['PUSH_CONTACT'] ?? '';
  if (!/^(https:\/\/[^\s/]+\S*|mailto:[^\s@]+@[^\s@]+)$/.test(contact)) {
    throw new Error('PUSH needs PUSH_CONTACT, an address that starts with https:// or mailto:');
  }
  return { contact };
}

function isOn(env: Environment, name: string, fallback: boolean): boolean {
  const text = env[name];
  if (text === undefined || text === '') return fallback;
  if (text !== 'on' && text !== 'off') throw new Error(`${name} must be on or off`);
  return text === 'on';
}

function numberFrom(
  env: Environment,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const text = env[name];
  if (text === undefined || text === '') return fallback;
  const value = Number(text);
  if (/^\d+$/.test(text) && value >= min && value <= max) return value;
  throw new Error(`${name} must be a whole number from ${String(min)} to ${String(max)}`);
}
