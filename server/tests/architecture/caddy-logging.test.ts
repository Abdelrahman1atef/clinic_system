import fs from 'fs';
import path from 'path';

/**
 * 029 (FR-006, FR-013, R8, contracts/log-line.md): every reverse-proxy site writes the access line the log store and the
 * "Request by reference" search rely on — JSON, the query replaced by `?…`, no headers, and the API's reference copied
 * from the X-Request-Id response header — and no browser can choose that reference (the request header is removed
 * before every reverse_proxy).
 */

const deployDir = path.resolve(__dirname, '../../../deploy');
const read = (file: string) => fs.readFileSync(path.join(deployDir, file), 'utf8');

interface Block {
  header: string;
  lines: string[];
  children: Block[];
}

/** A minimal Caddyfile reader: a line ending in `{` opens a block, a line that is only `}` closes it. */
const parse = (text: string): Block => {
  const root: Block = { header: '<root>', lines: [], children: [] };
  const stack: Block[] = [root];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const top = stack[stack.length - 1];
    if (line === '}') {
      stack.pop();
      continue;
    }
    if (line.endsWith('{')) {
      const block: Block = { header: line.slice(0, -1).trim(), lines: [], children: [] };
      top.children.push(block);
      top.lines.push(line);
      stack.push(block);
      continue;
    }
    top.lines.push(line);
  }
  expect(stack).toHaveLength(1);
  return root;
};

/** The whole text of a block (its lines and every nested block's lines), with `import <snippet>` expanded. */
const flatten = (block: Block, snippets: Map<string, Block>): string[] => {
  const out: string[] = [];
  let child = 0;
  for (const line of block.lines) {
    const imported = /^import\s+(\S+)$/.exec(line);
    if (imported && snippets.has(imported[1])) {
      out.push(...flatten(snippets.get(imported[1])!, snippets));
      continue;
    }
    out.push(line);
    if (line.endsWith('{')) out.push(...flatten(block.children[child++], snippets), '}');
  }
  return out;
};

const main = parse(read('Caddyfile'));
const logsSite = parse(read('observability/logs.caddy'));
const snippets = new Map(main.children.filter((b) => /^\(.+\)$/.test(b.header)).map((b) => [b.header.slice(1, -1), b]));
// D3 P4: the on-demand catch-all site lives in the caddy mode file's `edge_sites` snippet; its body is checked like every other site.
const caddyMode = parse(read('modes/caddy.caddy'));
const edgeSites = caddyMode.children.find((b) => b.header === '(edge_sites)')!;
const sites = [
  ...main.children.filter((b) => b.header !== '' && !/^\(.+\)$/.test(b.header)).map((b) => ({ file: 'Caddyfile', block: b })),
  ...edgeSites.children.map((b) => ({ file: 'modes/caddy.caddy', block: b })),
  ...logsSite.children.map((b) => ({ file: 'observability/logs.caddy', block: b })),
];

describe('reverse-proxy access log (029 T024, R8)', () => {
  it('finds the clinic app, console and log screen sites', () => {
    expect(sites.map((s) => s.block.header)).toEqual([
      '{$EDGE_SCHEME}{$SITE_ADDRESS}',
      '{$EDGE_SCHEME}{$ADMIN_ADDRESS:admin.localhost}',
      '{$EDGE_SCHEME}{$PUBLIC_SITE_ADDRESS:localhost:8443}',
      'https://',
      '{$LOGS_HOST:logs.localhost}',
    ]);
  });

  it.each(sites.map((s) => [`${s.file} ${s.block.header}`, s.block] as const))('%s has a JSON access log that strips the query and headers', (_name, block) => {
    const text = flatten(block, snippets).join('\n');
    expect(text).toMatch(/^log \{$/m);
    expect(text).toMatch(/^output stdout$/m);
    expect(text).toMatch(/^format filter \{$/m);
    expect(text).toMatch(/^time_format iso8601$/m);
    // The query part of the URI is replaced by `?…` — patient searches put names in `?q=` (contracts/log-line.md).
    expect(text).toContain('request>uri regexp \\?.* ?…');
    expect(text).toMatch(/^request>headers delete$/m);
    expect(text).toMatch(/^resp_headers delete$/m);
  });

  it.each(sites.map((s) => [`${s.file} ${s.block.header}`, s.block] as const))('%s writes service, env, version and the API reference on the line', (_name, block) => {
    const text = flatten(block, snippets).join('\n');
    expect(text).toMatch(/^log_append service web$/m);
    expect(text).toMatch(/^log_append env \{\$APP_ENV:production\}$/m);
    expect(text).toMatch(/^log_append version \{\$APP_VERSION:dev\}$/m);
    expect(text).toMatch(/^log_append reference \{http\.response\.header\.X-Request-Id\}$/m);
  });

  it('strips a client-sent X-Request-Id before every reverse_proxy', () => {
    const offenders: string[] = [];
    const visit = (block: Block, file: string) => {
      const proxies = block.lines.filter((l) => /^reverse_proxy\b/.test(l));
      if (proxies.length > 0 && !block.lines.includes('request_header -X-Request-Id')) offenders.push(`${file}: ${block.header}`);
      if (proxies.length > 0) {
        const strip = block.lines.indexOf('request_header -X-Request-Id');
        const first = block.lines.findIndex((l) => /^reverse_proxy\b/.test(l));
        if (strip > first) offenders.push(`${file}: ${block.header} (strip after proxy)`);
      }
      block.children.forEach((c) => visit(c, file));
    };
    visit(main, 'Caddyfile');
    visit(logsSite, 'observability/logs.caddy');
    expect(offenders).toEqual([]);
    // There is something to check: the API (the app host, the public site's /api/public - D3 P5) and Grafana.
    expect(read('Caddyfile').match(/^\s*reverse_proxy\b/gm)).toHaveLength(3);
    expect(read('observability/logs.caddy').match(/^\s*reverse_proxy\b/gm)).toHaveLength(1);
  });

  it('imports the optional sites from /etc/caddy/conf.d, which the web image creates empty', () => {
    expect(main.lines).toContain('import /etc/caddy/conf.d/*.caddy');
    const dockerfile = read('web.Dockerfile');
    expect(dockerfile).toMatch(/^RUN mkdir -p \/etc\/caddy\/conf\.d$/m);
  });

  it('pins an exact Caddy release in the web image and stamps APP_VERSION', () => {
    const dockerfile = read('web.Dockerfile');
    expect(dockerfile).toMatch(/^FROM caddy:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64} AS runtime$/m);
    expect(dockerfile).toMatch(/^ARG APP_VERSION=dev$/m);
    expect(dockerfile).toMatch(/^ENV APP_VERSION=\$APP_VERSION$/m);
  });

  it('only lets the operator allow-list reach the log screen', () => {
    const text = flatten(logsSite.children[0], snippets).join('\n');
    expect(text).toMatch(/^@allowed remote_ip \{\$PLATFORM_ALLOWED_IPS:127\.0\.0\.1 ::1\}$/m);
    expect(text).toMatch(/^handle @allowed \{$/m);
    expect(text).toMatch(/^respond 403$/m);
  });
});
