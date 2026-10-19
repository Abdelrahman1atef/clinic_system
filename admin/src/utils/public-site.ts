/**
 * 033 (MVP v1.28 §26 G27): links from the console to the public site — *View on site* opens a specialty's journey screen
 * (`/?s=<slug>`, Arabic first). `VITE_PUBLIC_SITE_URL` is set at build time (deploy/web.Dockerfile); development falls
 * back to the local site.
 */
export const PUBLIC_SITE_URL: string = ((import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:4321' : '')).replace(/\/$/, '');

export const specialtyOnSite = (slug: string): string | null => (PUBLIC_SITE_URL ? `${PUBLIC_SITE_URL}/?s=${encodeURIComponent(slug)}` : null);
