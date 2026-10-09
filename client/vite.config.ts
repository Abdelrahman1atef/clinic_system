import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react()
  ],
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
