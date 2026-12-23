import type { IncomingMessage } from 'node:http';
import type { CookieOptions } from 'express';
import type { Config } from './config.ts';
import type { Session, Store } from './store.ts';

/**
 * Secure cookies need HTTPS, so they are only turned off when the origins use HTTP. Throws if the
 * origins are mixed, because then one HTTP origin would weaken the cookies of all others.
 */
export function isSecure({ allowedOrigins }: Config): boolean {
  const httpsCount = allowedOrigins.filter((origin) => origin.startsWith('https://')).length;
  if (httpsCount > 0 && httpsCount < allowedOrigins.length) {
    throw new Error('Allowed origins must be all HTTPS or all HTTP');
  }
  return httpsCount === allowedOrigins.length;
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
  return cookie ? store.findSession(cookie.slice(prefix.length), config.sessionIdleMs) : undefined;
}
