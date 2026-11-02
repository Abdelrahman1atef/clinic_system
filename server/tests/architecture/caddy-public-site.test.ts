import fs from 'fs';
import path from 'path';

/**
 * 031 (MVP v1.26 §26 G24; research R18; docs/operations/public-site.md): the public site is a third, static Caddy site —
 * served from the web image's /srv/landing, no API behind it, its CSP left to the <meta> tag Astro writes (a header CSP
 * would be intersected with it and block the hashed island loaders), framing refused, hashed assets cached for a year,
 * and the 404 page for unknown paths. The image builds it with its addresses; compose passes them and the host.
 */
const deployDir = path.resolve(__dirname, '../../../deploy');
const read = (file: string) => fs.readFileSync(path.join(deployDir, file), 'utf8');

/** The text of the top-level site block whose header line starts with `header`. */
const siteBlock = (text: string, header: string): string => {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(header));
  expect(start).toBeGreaterThanOrEqual(0);
  let depth = 0;
  const out: string[] = [];
  for (const line of lines.slice(start)) {
    const code = line.replace(/#.*$/, '');
    depth += (code.match(/\{/g) ?? []).length - (code.match(/\}/g) ?? []).length;
    out.push(line);
    if (depth === 0 && out.length > 1) break;
  }
  return out.join('\n');
};

describe('public site in the proxy (031 T037)', () => {
  const caddy = read('Caddyfile');
  const site = siteBlock(caddy, '{$EDGE_SCHEME}{$PUBLIC_SITE_ADDRESS:localhost:8443}');
  const code = site
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .join('\n');

  it('serves the static build with clean URLs and the 404 page', () => {
    expect(code).toMatch(/root \* \/srv\/landing/);
    expect(code).toMatch(/try_files \{path\} \{path\}\/index\.html \{path\}\.html/);
    expect(code).toMatch(/handle_errors 404 \{[\s\S]*rewrite \* \/404\.html/);
  });

  // D3 P5: the site's own host proxies /api/public/* and nothing else of the API, so the page's CSP stays connect-src 'self'.
  it('proxies only /api/public to the API, answers 404 for /internal and leaves the CSP to Astro’s meta tag', () => {
    expect(code.match(/reverse_proxy/g)).toHaveLength(1);
    expect(code).toMatch(/@publicApi path \/api\/public \/api\/public\/\*\nhandle @publicApi \{\nrequest_header -X-Request-Id\nreverse_proxy api:5000 \{/);
    expect(code).toMatch(/@internal path \/internal \/internal\/\*\nhandle @internal \{\nrespond 404\n\}/);
    expect(code).not.toMatch(/Content-Security-Policy/);
    expect(code).toMatch(/X-Frame-Options "DENY"/);
    expect(code).toMatch(/Strict-Transport-Security/);
    expect(code).toMatch(/X-Content-Type-Options "nosniff"/);
  });

  it('caches the hashed /_astro files for a year and writes the shared access line', () => {
    expect(code).toMatch(/@astro path \/_astro\/\*\nheader @astro Cache-Control "public, max-age=31536000, immutable"/);
    expect(code).toMatch(/import access_log/);
  });

  it('is built into the web image with its addresses, and compose passes them and the host', () => {
    const dockerfile = read('web.Dockerfile');
    expect(dockerfile).toMatch(/COPY landing\/package\.json landing\/package\.json/);
    expect(dockerfile).toMatch(/RUN npm run build -w landing/);
    expect(dockerfile).toMatch(/COPY --from=build \/app\/landing\/dist \/srv\/landing/);
    for (const name of ['PUBLIC_SITE_URL', 'PUBLIC_APP_URL', 'PUBLIC_API_URL', 'PUBLIC_SIGNUP_ENABLED']) expect(dockerfile).toContain(`ARG ${name}`);
    expect(dockerfile).toContain('VITE_PUBLIC_SITE_URL=$PUBLIC_SITE_URL');
    const compose = read('compose.yaml');
    expect(compose).toMatch(/PUBLIC_SITE_ADDRESS: \$\{PUBLIC_SITE_ADDRESS:-localhost:8443\}/);
    expect(compose).toMatch(/PUBLIC_API_URL: \$\{PUBLIC_API_URL:-/);
    expect(compose).toContain("'8443:8443'");
  });

  it('keeps the site’s CSP meta tag configured with the API it posts to', () => {
    const astro = fs.readFileSync(path.resolve(__dirname, '../../../landing/astro.config.mjs'), 'utf8');
    expect(astro).toMatch(/csp/);
    expect(astro).toMatch(/PUBLIC_API_URL/);
    // D3 P5: with the same-origin proxy the shipped build allows no other origin to connect to.
    expect(astro).toContain('PUBLIC_API_SAME_ORIGIN');
    expect(astro).toContain('"connect-src \'self\'"');
    expect(read('web.Dockerfile')).toMatch(/^ENV PUBLIC_API_SAME_ORIGIN=true$/m);
  });

  // D3 P5: one image for every environment - the clinic app's address is read from the environment per request.
  it('renders /site-config.js from the container environment with Caddy templates', () => {
    expect(code).toMatch(/handle \/site-config\.js \{\nroot \* \/srv\/site-config\nheader Cache-Control "no-cache"/);
    expect(code).toMatch(/templates \{\nmime text\/javascript\n\}\nfile_server/);
    expect(read('site-config.js')).toContain('{{ env "PUBLIC_APP_URL" | printf "%q" }}');
    expect(read('web.Dockerfile')).toContain('COPY deploy/site-config.js /srv/site-config/site-config.js');
    expect(read('compose.yaml')).toMatch(/PUBLIC_APP_URL: \$\{PUBLIC_APP_URL:-\}/);
    const base = fs.readFileSync(path.resolve(__dirname, '../../../landing/src/layouts/Base.astro'), 'utf8');
    expect(base).toContain('src="/site-config.js"');
  });
});
