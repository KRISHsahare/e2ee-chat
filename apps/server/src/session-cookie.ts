import type { IncomingMessage } from 'node:http';
import type { CookieOptions } from 'express';
import type { Config } from './config.ts';
import type { Session, Store } from './store.ts';

/** Secure cookies need HTTPS, so they are only turned off when an allowed origin uses HTTP. */
function isSecure(config: Config): boolean {
  return config.allowedOrigins.every((origin) => origin.startsWith('https://'));
}

export function sessionCookieName(config: Config): string {
  return isSecure(config) ? '__Host-session' : 'session';
}

/** HttpOnly hides the token from JavaScript. SameSite stops other sites from using it. */
export function sessionCookieOptions(config: Config): CookieOptions {
  return { httpOnly: true, sameSite: 'strict', secure: isSecure(config), path: '/' };
}

/** Finds the session for an HTTP request or a WebSocket upgrade. */
export function readSession(
  request: IncomingMessage,
  store: Store,
  config: Config,
): Session | undefined {
  const prefix = `${sessionCookieName(config)}=`;
  const cookie = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return cookie ? store.findSession(cookie.slice(prefix.length)) : undefined;
}
