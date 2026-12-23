import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = `127.0.0.1:${process.env['SERVER_PORT'] ?? '3001'}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/health': `http://${server}`,
      '/api': `http://${server}`,
      '/ws': { target: `ws://${server}`, ws: true },
    },
  },
});
