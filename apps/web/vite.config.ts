import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { securityHeaders } from '../server/src/security-headers.ts';

const server = `127.0.0.1:${process.env['SERVER_PORT'] ?? '3001'}`;
const DEVELOPMENT_NONCE = 'development';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  ...(command === 'serve' ? { html: { cspNonce: DEVELOPMENT_NONCE } } : {}),
  // Browsers without module preload are not supported, and its script would need an exception.
  build: {
    modulePreload: { polyfill: false },
    rolldownOptions: { input: ['index.html', 'lab.html'] },
  },
  server: {
    port: 5173,
    strictPort: true,
    headers: securityHeaders(DEVELOPMENT_NONCE),
    proxy: {
      '/health': `http://${server}`,
      '/api': `http://${server}`,
      '/ws': { target: `ws://${server}`, ws: true },
    },
  },
}));
