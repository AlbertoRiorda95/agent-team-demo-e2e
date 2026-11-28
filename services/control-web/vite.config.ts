import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// The API server listens on CONTROL_WEB_PORT (default 5174, the port of this dev
// server), so in dev run it on another one: CONTROL_WEB_PORT=3002 npm run start:server.
// No changeOrigin: the server answers 403 to a POST whose Origin differs from Host.
const apiPort = process.env.CONTROL_WEB_API_PORT ?? '3002';

export default defineConfig({
  plugins: [vue()],
  server: { proxy: { '/api': `http://localhost:${apiPort}` } },
});
