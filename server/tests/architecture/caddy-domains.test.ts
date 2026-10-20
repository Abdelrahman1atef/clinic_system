import fs from 'fs';
import path from 'path';

/**
 * 034 (MVP v1.30 §25 L13, L18; research R10): clinic addresses in the proxy — certificates on demand only for hosts the
 * API approves (the global `on_demand_tls` ask, with the shared token), one catch-all HTTPS site serving the same clinic
 * app as the main host, and `/internal/*` never answered on a public site.
 */
const deployDir = path.resolve(__dirname, '../../../deploy');
const read = (file: string) => fs.readFileSync(path.join(deployDir, file), 'utf8');
const code = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .join('\n');

describe('clinic addresses in the proxy (034 T019)', () => {
  const caddy = code(read('Caddyfile'));

  it('asks the API before issuing a certificate on demand, with the token', () => {
    expect(caddy).toMatch(/on_demand_tls \{\nask http:\/\/api:5000\/internal\/tls-ask\?token=\{\$TLS_ASK_TOKEN\}\n\}/);
  });

  it('serves the clinic app on the main host and on every approved clinic address', () => {
    expect(caddy).toMatch(/^\(clinic_app\) \{$/m);
    expect(caddy).toMatch(/\{\$SITE_ADDRESS\} \{\nimport clinic_app\n\}/);
    expect(caddy).toMatch(/https:\/\/ \{\ntls \{\non_demand\n\}\nimport clinic_app\n\}/);
  });

  it('answers 404 for /internal on the clinic sites, and the console and public site never proxy it', () => {
    expect(caddy).toMatch(/@internal path \/internal \/internal\/\*\nhandle @internal \{\nrespond 404\n\}/);
    const proxied = caddy.match(/@\w+ path [^\n]*/g) ?? [];
    expect(proxied.filter((m) => m.includes('/internal') && !m.startsWith('@internal'))).toEqual([]);
  });

  it('passes the token to the proxy and documents the settings', () => {
    expect(read('compose.yaml')).toMatch(/TLS_ASK_TOKEN: \$\{TLS_ASK_TOKEN:-\}/);
    const example = read('env.production.example');
    for (const key of ['TENANT_RETENTION_DAYS', 'TENANT_SUBDOMAINS', 'APP_BASE_DOMAIN', 'TLS_ASK_TOKEN']) expect(example).toMatch(new RegExp(`^${key}=`, 'm'));
  });
});
