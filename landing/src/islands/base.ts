/**
 * D3 P5 (one web image for every environment): two addresses the public site used to have baked in at build time.
 *
 * - The API: in the shipped image the public site's own host proxies `/api/public/*` (deploy/Caddyfile), so the browser calls the
 *   page's own origin - `SAME_ORIGIN` - and the Content-Security-Policy stays `connect-src 'self'`. A build for `astro dev` (or any
 *   deployment without that proxy) still passes a full URL.
 * - The clinic app (sign-in and trial links): the build-time address is the fallback; `/site-config.js` (rendered by Caddy from the
 *   container's environment) sets `window.__SITE_CONFIG__.appUrl`, which wins when it is a plain http(s) address.
 */
export const SAME_ORIGIN = 'same-origin';

/** The prefix for a `/api/public/...` request: empty for the page's own origin, else the address without a trailing slash. */
export const baseOf = (apiBase: string): string => (apiBase === SAME_ORIGIN ? '' : apiBase.replace(/\/$/, ''));

const runtimeAppUrl = (): string => {
  const value = (globalThis as { __SITE_CONFIG__?: { appUrl?: unknown } }).__SITE_CONFIG__?.appUrl;
  return typeof value === 'string' && /^https?:\/\/[^\s/]+[^\s]*$/.test(value) ? value.replace(/\/$/, '') : '';
};

/** A link built from the build-time app address, moved to the runtime one when the environment names another. */
export const rebaseApp = (href: string, buildApp: string): string => {
  const runtime = runtimeAppUrl();
  return runtime && runtime !== buildApp && href.startsWith(`${buildApp}/`) ? `${runtime}${href.slice(buildApp.length)}` : href;
};

/** Rewrites every link of the page that points into the clinic app (the static CTAs, the sign-in link). */
export const rebaseAppLinks = (buildApp: string, root: Document = document): void => {
  if (!runtimeAppUrl()) return;
  root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => {
    const href = link.getAttribute('href') ?? '';
    const next = rebaseApp(href, buildApp);
    if (next !== href) link.setAttribute('href', next);
  });
};
