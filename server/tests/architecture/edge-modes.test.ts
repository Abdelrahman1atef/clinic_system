import fs from 'fs';
import path from 'path';

/** D3 P4 + P5: two edge modes, one web image that carries its own proxy configuration. */
const deploy = path.resolve(__dirname, '../../../deploy');
const read = (file: string) => fs.readFileSync(path.join(deploy, file), 'utf8');
const code = (text: string) => text.split(/\r?\n/).map((l) => l.replace(/#.*$/, '').trim()).filter(Boolean).join('\n');

describe('edge modes (P4)', () => {
  const caddyfile = code(read('Caddyfile'));
  const caddyMode = code(read('modes/caddy.caddy'));
  const proxyMode = code(read('modes/proxy.caddy'));

  it('the Caddyfile imports the mode file chosen by EDGE_MODE (default caddy) before anything that uses its snippets', () => {
    expect(caddyfile.indexOf('import /etc/caddy/modes/{$EDGE_MODE:caddy}.caddy')).toBe(0);
    expect(caddyfile).toContain('import edge_global');
    expect(caddyfile).toContain('import edge_sites');
  });

  it('both mode files define both snippets', () => {
    for (const mode of [caddyMode, proxyMode]) {
      expect(mode).toContain('(edge_global) {');
      expect(mode).toContain('(edge_sites) {');
    }
  });

  it('caddy mode keeps today\'s behaviour: the on-demand ask and the catch-all https site', () => {
    expect(caddyMode).toContain('on_demand_tls {');
    expect(caddyMode).toContain('ask http://api:5000/internal/tls-ask?token={$TLS_ASK_TOKEN}');
    expect(caddyMode).toContain('https:// {');
    expect(caddyMode).toContain('on_demand');
  });

  it('proxy mode turns automatic HTTPS off, trusts X-Forwarded-For from the balancer only, and has no on-demand site', () => {
    expect(proxyMode).toContain('auto_https off');
    expect(proxyMode).toContain('trusted_proxies static {$TRUSTED_PROXY_CIDRS:private_ranges}');
    expect(proxyMode).toContain('client_ip_headers X-Forwarded-For');
    expect(proxyMode).not.toContain('on_demand');
    expect(proxyMode).not.toContain('https://');
  });

  it('every named site address carries the scheme the entrypoint sets (http:// in proxy mode)', () => {
    expect(caddyfile).toContain('{$EDGE_SCHEME}{$SITE_ADDRESS} {');
    expect(caddyfile).toContain('{$EDGE_SCHEME}{$ADMIN_ADDRESS:admin.localhost} {');
    expect(caddyfile).toContain('{$EDGE_SCHEME}{$PUBLIC_SITE_ADDRESS:localhost:8443} {');
  });

  it('the entrypoint maps caddy to no scheme and proxy to http://, refuses anything else, and starts Caddy', () => {
    const entry = read('web-entrypoint.sh');
    expect(entry).toMatch(/caddy\) EDGE_SCHEME="" ;;/);
    expect(entry).toMatch(/proxy\) EDGE_SCHEME="http:\/\/" ;;/);
    // T029-01: the third mode is the clinic's own machine; the refusal has to name every mode it accepts.
    expect(entry).toMatch(/local\) EDGE_SCHEME="" ;;/);
    expect(entry).toContain('EDGE_MODE must be caddy, local or proxy');
    expect(entry).toContain('exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile');
  });

  it('compose passes EDGE_MODE and the trusted ranges to the web container', () => {
    const compose = read('compose.yaml');
    expect(compose).toContain('EDGE_MODE: ${EDGE_MODE:-caddy}');
    expect(compose).toContain('TRUSTED_PROXY_CIDRS: ${TRUSTED_PROXY_CIDRS:-private_ranges}');
  });
});

describe('one web image for every environment (P5)', () => {
  const dockerfile = code(read('web.Dockerfile'));

  it('carries the Caddyfile, the mode files, the maintenance page and the entrypoint', () => {
    for (const line of ['COPY deploy/Caddyfile /etc/caddy/Caddyfile', 'COPY deploy/modes /etc/caddy/modes', 'COPY deploy/maintenance /srv/maintenance', 'COPY deploy/web-entrypoint.sh /usr/local/bin/web-entrypoint.sh']) {
      expect(dockerfile).toContain(line);
    }
    expect(dockerfile).toContain('ENTRYPOINT ["/usr/local/bin/web-entrypoint.sh"]');
  });

  it('compose no longer needs the checkout for the proxy configuration', () => {
    const compose = read('compose.yaml');
    expect(compose).not.toContain('./Caddyfile:/etc/caddy/Caddyfile');
    expect(compose).not.toContain('./maintenance:/srv/maintenance');
  });

  // D3 P10 (audit SEC-10): Caddy is not root in the shipped image.
  it('runs Caddy as an unprivileged user after taking over an existing data volume', () => {
    const dockerfileText = read('web.Dockerfile');
    expect(dockerfileText).toMatch(/adduser -S -u 1000 -G caddy/);
    expect(dockerfileText).toMatch(/chown -R caddy:caddy [^\n]*\/data \/config/);
    const entry = read('web-entrypoint.sh');
    expect(entry).toContain('exec su-exec caddy "$0" "$@"');
    expect(entry.indexOf('su-exec')).toBeLessThan(entry.indexOf('exec caddy run'));
  });
});
