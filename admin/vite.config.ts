import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The operator console (027): its own origin in production (admin.<domain>), so the platform session cookie is
// host-only and the API is reached through the same reverse proxy (`/api/v1/platform/*`). In development the Vite
// proxy keeps the browser same-origin so the cookie works over plain HTTP.
export default defineConfig({
  plugins: [tailwindcss(), react()],
  // The shared kit is TypeScript source in a workspace package — let Vite transform it, never pre-bundle it.
  optimizeDeps: { exclude: ['@clinic/ui'] },
  build: {
    modulePreload: { polyfill: false },
    manifest: true,
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://localhost:5000', changeOrigin: true },
    },
  },
});
