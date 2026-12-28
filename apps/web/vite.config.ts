import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig } from 'vite';
import { securityHeaders } from '../server/src/security-headers.ts';

const server = `127.0.0.1:${process.env['SERVER_PORT'] ?? '3001'}`;
const DEVELOPMENT_NONCE = 'development';

/** Stores scripts and styles a second time, compressed. The server sends those if it can. */
const compress: Plugin = {
  name: 'compress',
  apply: 'build',
  writeBundle({ dir = '' }, bundle) {
    for (const name of Object.keys(bundle).filter((file) => /^assets\/.*\.(js|css)$/.test(file))) {
      writeFileSync(join(dir, `${name}.br`), brotliCompressSync(readFileSync(join(dir, name))));
    }
  },
};

export default defineConfig(({ command }) => ({
  plugins: [react(), compress],
  ...(command === 'serve' ? { html: { cspNonce: DEVELOPMENT_NONCE } } : {}),
  // Browsers without module preload are not supported, and its script would need an exception.
  build: {
    modulePreload: { polyfill: false },
    // Their licences ask for this text wherever the packages go. The page has it at /licenses.md.
    license: { fileName: 'licenses.md' },
    rolldownOptions: {
      input: {
        index: 'index.html',
        lab: 'lab.html',
        sw: 'worker/sw.ts',
        'sw-off': 'worker/sw-off.ts',
      },
      output: {
        // Browsers ask for a worker by one fixed name. See worker/.
        entryFileNames: ({ name }) =>
          name.startsWith('sw') ? '[name].js' : 'assets/[name]-[hash].js',
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    headers: securityHeaders(DEVELOPMENT_NONCE, { camera: true }),
    proxy: {
      '/health': `http://${server}`,
      '/api': `http://${server}`,
      '/ws': { target: `ws://${server}`, ws: true },
    },
  },
}));
