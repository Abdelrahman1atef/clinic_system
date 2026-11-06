import fs from 'fs';
import path from 'path';

/**
 * 030 (research R4, R12): both web sites revalidate the pre-paint theme script on every load (its name never changes,
 * unlike the hashed bundle), and the content-security policy still allows no inline script.
 */
const deployDir = path.resolve(__dirname, '../../../deploy');
const caddyfile = fs.readFileSync(path.join(deployDir, 'Caddyfile'), 'utf8');
const dockerfile = fs.readFileSync(path.join(deployDir, 'web.Dockerfile'), 'utf8');

/** The body of the block opened on line `i` (the lines up to its closing brace). */
const bodyAt = (lines: string[], i: number): string => {
  let depth = 1;
  const body: string[] = [];
  for (let j = i + 1; j < lines.length && depth > 0; j += 1) {
    depth += (lines[j].match(/\{/g) ?? []).length - (lines[j].match(/\}/g) ?? []).length;
    body.push(lines[j]);
  }
  return body.join('\n');
};

/**
 * The top-level site blocks: a non-indented line ending in `{` whose name is a site address placeholder, with an
 * imported snippet (034: the clinic app's body lives in `(clinic_app)`) expanded in place.
 */
const sites = (text: string): string[] => {
  const lines = text.split(/\r?\n/);
  const snippets = new Map<string, string>();
  lines.forEach((line, i) => {
    const m = /^\(([a-z_]+)\)\s*\{$/.exec(line);
    if (m) snippets.set(m[1], bodyAt(lines, i));
  });
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    // D3 P4: every site address is prefixed by `{$EDGE_SCHEME}` (empty with Caddy-terminated TLS, `http://` behind a balancer).
    if (!/^(\{\$EDGE_SCHEME\})?\{\$[A-Z_]+[^}]*\}\s*\{$/.test(lines[i])) continue;
    blocks.push(bodyAt(lines, i).replace(/^\s*import ([a-z_]+)\s*$/gm, (whole, name: string) => snippets.get(name) ?? whole));
  }
  return blocks;
};

describe('theme-init.js delivery (030)', () => {
  const blocks = sites(caddyfile);

  // 031: the public site is the third (it ships the same theme-init.js through copy-ui-assets).
  it('finds the app, admin and public sites', () => {
    expect(blocks.length).toBe(3);
  });

  it.each([0, 1, 2])('site %i serves /theme-init.js with Cache-Control: no-cache', (index) => {
    expect(blocks[index]).toMatch(/@themeInit path \/theme-init\.js/);
    expect(blocks[index]).toMatch(/header @themeInit Cache-Control "no-cache"/);
  });

  it('keeps script-src without unsafe-inline in every content-security policy', () => {
    const policies = [...caddyfile.matchAll(/Content-Security-Policy "([^"]+)"/g)].map((m) => m[1]);
    expect(policies.length).toBeGreaterThan(0);
    for (const policy of policies) {
      const scriptSrc = /script-src ([^;]+)/.exec(policy)?.[1] ?? '';
      expect(scriptSrc).toMatch(/'self'/);
      expect(scriptSrc).not.toMatch(/unsafe-inline/);
    }
  });

  it('builds both apps through their npm build scripts (prebuild copies theme-init.js into public/)', () => {
    expect(dockerfile).toMatch(/npm run build -w client/);
    expect(dockerfile).toMatch(/npm run build -w admin/);
  });
});

/** 062: the Cairo files are not content-hashed, so they get a week of caching - never `immutable` (a changed file would be stuck in browsers). */
describe('font delivery (062)', () => {
  const blocks = sites(caddyfile);

  it('caches /fonts/cairo/* for a week on the clinic app site (and so on every custom-domain site that imports it), without immutable', () => {
    expect(blocks[0]).toMatch(/@cairoFonts path \/fonts\/cairo\/\*/);
    expect(blocks[0]).toMatch(/header @cairoFonts Cache-Control "public, max-age=604800"/);
    expect(blocks[0]).not.toMatch(/header @cairoFonts[^\n]*immutable/);
  });

  it('keeps the hashed /assets/* immutable and the pre-paint script revalidated (the font rule did not replace them)', () => {
    expect(blocks[0]).toMatch(/header @assets Cache-Control "public, max-age=31536000, immutable"/);
    expect(blocks[0]).toMatch(/header @themeInit Cache-Control "no-cache"/);
  });
});
