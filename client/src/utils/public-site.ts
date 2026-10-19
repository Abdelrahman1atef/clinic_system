/**
 * 031 (MVP v1.26 §26): links from the clinic app to the public site (request form, terms, privacy). `VITE_PUBLIC_SITE_URL`
 * at build time; the Astro dev server in development.
 */
export const PUBLIC_SITE_URL: string = ((import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:4321' : '')).replace(/\/$/, '');

/** A page of the public site in the reader's language (Arabic has no prefix). */
export const siteLink = (path: string, language: string) => `${PUBLIC_SITE_URL}${language === 'en' ? '/en' : ''}${path}`;
