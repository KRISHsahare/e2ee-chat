/**
 * Headers for every response. Injected JavaScript could read messages and use the keys, which
 * would defeat the encryption, so the page may only run scripts that this server hosts.
 *
 * apps/web/vite.config.ts uses the same policy. There, Vite adds small inline scripts and styles
 * for development, which are allowed by a nonce.
 */
export function contentSecurityPolicy(developmentNonce?: string): string {
  const inline = developmentNonce ? ` 'nonce-${developmentNonce}'` : '';
  const directives = [
    "default-src 'none'",
    `script-src 'self'${inline}`,
    // The program that keeps the page. Only its fixed address passes the rule for it below.
    "worker-src 'self'",
    "manifest-src 'self'",
    `style-src 'self'${inline}`,
    "connect-src 'self'",
    // "blob:" is what the page itself has decrypted. No address can lead there from outside.
    "img-src 'self' blob:",
    'media-src blob:',
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ];
  // Blocks APIs that turn text into HTML or scripts, with one exception in apps/web/src/offline.ts.
  // Vite's error screen needs them in development.
  if (!developmentNonce)
    directives.push("require-trusted-types-for 'script'", 'trusted-types aegis-worker');
  return directives.join('; ');
}

/** The camera is for video calls and the QR code when a device is linked, and off without both. */
export function securityHeaders(
  developmentNonce?: string,
  { camera = false } = {},
): Record<string, string> {
  return {
    'Content-Security-Policy': contentSecurityPolicy(developmentNonce),
    'Cross-Origin-Opener-Policy': 'same-origin',
    // Browsers ignore this over plain HTTP, so it does not affect development.
    'Strict-Transport-Security': 'max-age=31536000',
    // The microphone is for voice messages and calls, and the browser still asks the user.
    'Permissions-Policy': `camera=(${camera ? 'self' : ''}), display-capture=(), geolocation=(), microphone=(self)`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}
