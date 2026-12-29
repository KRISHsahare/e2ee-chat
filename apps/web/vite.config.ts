import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig } from 'vite';
import { contentSecurityPolicy, securityHeaders } from '../server/src/security-headers.ts';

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

/**
 * The Security Lab alone, for GitHub Pages. That host cannot send our headers, so the policy is in
 * the page. Browsers ignore "frame-ancestors" there, and report it as an error.
 */
const online: Plugin = {
  name: 'online',
  enforce: 'post',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: contentSecurityPolicy().replace(" frame-ancestors 'none';", ''),
      },
      injectTo: 'head-prepend',
    },
  ],
  generateBundle(_, bundle) {
    const page = bundle['lab.html'];
    if (page) page.fileName = 'index.html';
  },
};

export default defineConfig(({ command, mode }) => ({
  plugins: [react(), mode === 'lab' ? online : compress],
  // GitHub Pages has the lab in a folder.
  ...(mode === 'lab' ? { base: './' } : {}),
  ...(command === 'serve' ? { html: { cspNonce: DEVELOPMENT_NONCE } } : {}),
  // Browsers without module preload are not supported, and its script would need an exception.
  build: {
    ...(mode === 'lab' ? { outDir: '../../dist/lab', emptyOutDir: true } : {}),
    modulePreload: { polyfill: false },
    // Their licences ask for this text wherever the packages go. The page has it at /licenses.md.
    license: { fileName: 'licenses.md' },
    rolldownOptions: {
      input:
        mode === 'lab'
          ? { lab: 'lab.html' }
          : {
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
