import fs from 'fs';
import path from 'path';

/**
 * Audit 2026-10-19 (AUD-06; constitution VII "the allowed-address list is checked by the proxy and the API"): on the
 * clinic host the platform API must answer 404. Caddy keeps `handle` blocks with named matchers in file order and runs the
 * first that matches, so the `/api/*` proxy block must exclude the platform paths itself — before the fix it matched
 * them first and the 404 block below it never ran (`caddy adapt` on caddy:2.11.7-alpine showed the order).
 */
const caddy = fs.readFileSync(path.resolve(__dirname, '../../../deploy/Caddyfile'), 'utf8');

/** A snippet's body (`(name) { … }`) without its braces, or null when there is none. */
const snippetBody = (name: string): string | null => {
  if (!caddy.split(/\r?\n/).some((line) => line.startsWith(`(${name})`))) return null;
  return siteBlock(`(${name})`).split('\n').slice(1, -1).join('\n');
};

/**
 * The top-level site block whose header line starts with `header`, comments dropped, every imported snippet expanded in
 * place (034: the clinic app's body lives in the `(clinic_app)` snippet).
 */
const siteBlock = (header: string): string => {
  const lines = caddy.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(header));
  expect(start).toBeGreaterThanOrEqual(0);
  let depth = 0;
  const out: string[] = [];
  for (const line of lines.slice(start)) {
    const code = line.replace(/#.*$/, '');
    depth += (code.match(/\{/g) ?? []).length - (code.match(/\}/g) ?? []).length;
    out.push(code.trim());
    if (depth === 0 && out.length > 1) break;
  }
  return out
    .filter(Boolean)
    .join('\n')
    .replace(/^import ([a-z_]+)$/gm, (whole, name: string) => snippetBody(name) ?? whole);
};

describe('platform API on the clinic host (audit AUD-06)', () => {
  const app = siteBlock('{$EDGE_SCHEME}{$SITE_ADDRESS}');

  it('excludes the platform paths from the API proxy matcher', () => {
    const api = /@api \{([^}]*)\}/.exec(app);
    expect(api).not.toBeNull();
    expect(api![1]).toMatch(/path \/api\/\* /);
    expect(api![1]).toMatch(/not path \/api\/v1\/platform \/api\/v1\/platform\/\*/);
  });

  it('still answers 404 for the platform paths', () => {
    expect(app).toMatch(/@platform path \/api\/v1\/platform \/api\/v1\/platform\/\*\nhandle @platform \{\nrespond 404/);
  });
});
