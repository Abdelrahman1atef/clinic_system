// 031 (MVP v1.26 §26 G24, research R1): the public site — static, Arabic at `/`, English under `/en/`, React islands,
// the shared design tokens and Cairo through @clinic/ui, a per-page Content-Security-Policy with script/style hashes.
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

const site = process.env.PUBLIC_SITE_URL || 'http://localhost:4321';
const api = process.env.PUBLIC_API_URL || 'http://localhost:5000';
// D3 P5: the shipped image proxies /api/public on the public site's own host - the page calls its own origin (see src/islands/base.ts).
const apiSameOrigin = process.env.PUBLIC_API_SAME_ORIGIN === 'true';

export default defineConfig({
  site,
  output: 'static',
  trailingSlash: 'always',
  i18n: {
    defaultLocale: 'ar',
    locales: ['ar', 'en'],
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    react(),
    sitemap({
      i18n: { defaultLocale: 'ar', locales: { ar: 'ar', en: 'en' } },
      filter: (page) => !page.includes('/unsubscribe/'),
    }),
  ],
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        apiSameOrigin ? "connect-src 'self'" : `connect-src 'self' ${new URL(api).origin}`,
        "img-src 'self' data:",
        "font-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
    },
  },
  vite: { plugins: [tailwindcss()] },
  server: { port: 4321 },
});
