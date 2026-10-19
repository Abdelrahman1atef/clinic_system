import fs from 'fs';
import path from 'path';

/**
 * 030 (research R4, R12): both web sites revalidate the pre-paint theme script on every load (its name never changes,
 * unlike the hashed bundle), and the content-security policy still allows no inline script.
 */
const deployDir = path.resolve(__dirname, '../../../deploy');
const caddyfile = fs.readFileSync(path.join(deployDir, 'Caddyfile'), 'utf8');
const dockerfile = fs.readFileSync(path.join(deployDir, 'web.Dockerfile'), 'utf8');

/** The top-level site blocks: a non-indented line ending in `{` whose name is a site address placeholder. */
const sites = (text: string): string[] => {
  const blocks: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\{\$[A-Z_]+[^}]*\}\s*\{$/.test(lines[i])) continue;
    let depth = 1;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length && depth > 0; j += 1) {
      depth += (lines[j].match(/\{/g) ?? []).length - (lines[j].match(/\}/g) ?? []).length;
      body.push(lines[j]);
    }
    blocks.push(body.join('\n'));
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
