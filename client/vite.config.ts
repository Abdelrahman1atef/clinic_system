import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react()
  ],
  build: {
    // 026 (R21): the modulePreload polyfill is an inline <script> in index.html — Caddy's CSP for the app has no
    // 'unsafe-inline' for scripts (contracts/endpoints.md), so it would be blocked anyway; the pilot's one target
    // (evergreen Chromium/WebKit) supports <link rel="modulepreload"> natively.
    modulePreload: { polyfill: false },
    // 026 (US6, R27, T062): scripts/check-bundle-size.mjs reads this to total the first download's gzip size.
    manifest: true,
  },
  // 027: the shared kit is TypeScript source in a workspace package — let Vite transform it, never pre-bundle it.
  optimizeDeps: { exclude: ['@clinic/ui'] },
  server: {
    // 026 (R1): same-origin in development so the `clinic_rt` cookie is sent — a cross-origin dev server would
    // need SameSite=None, widening exposure for no benefit (D1: one address in production too).
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
})
