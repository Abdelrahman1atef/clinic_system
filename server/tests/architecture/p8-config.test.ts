import fs from 'fs';
import path from 'path';

/** D3 P8: marked configuration sections, an image health check, and the S3 default credential chain. */
const root = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

describe('env.production.example sections (P8)', () => {
  const text = read('deploy/env.production.example');
  const at = (marker: string) => text.indexOf(marker);

  it('is split into runtime, compose-only and build-only sections, in that order', () => {
    const runtime = at('# SECTION 1 - RUNTIME');
    const compose = at('# SECTION 2 - COMPOSE ONLY');
    const build = at('# SECTION 3 - BUILD ONLY');
    expect(runtime).toBeGreaterThan(-1);
    expect(compose).toBeGreaterThan(runtime);
    expect(build).toBeGreaterThan(compose);
  });

  const section = (start: string, end?: string) => text.slice(at(start), end ? at(end) : undefined);
  const keys = (block: string) => [...block.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);

  it('puts what only Compose reads in the compose section and what only the image build reads in the build section', () => {
    const compose = keys(section('# SECTION 2', '# SECTION 3'));
    for (const key of ['IMAGE_REGISTRY', 'IMAGE_TAG', 'SITE_ADDRESS', 'ADMIN_ADDRESS', 'PUBLIC_SITE_ADDRESS', 'MINIO_ROOT_USER', 'OBSERVABILITY', 'LOG_MAX_SIZE']) {
      expect(compose).toContain(key);
    }
    const build = keys(section('# SECTION 3'));
    for (const key of ['PUBLIC_BRAND_NAME', 'PUBLIC_API_URL', 'PUBLIC_APP_URL', 'PUBLIC_SIGNUP_ENABLED']) expect(build).toContain(key);
    const runtime = keys(section('# SECTION 1', '# SECTION 2'));
    for (const key of ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'PROCESS_ROLE', 'STORAGE_DRIVER', 'S3_ACCESS_KEY_ID', 'EDGE_MODE', 'TLS_ASK_TOKEN']) expect(runtime).toContain(key);
  });

  it('lists every key exactly once', () => {
    const all = keys(text);
    expect(new Set(all).size).toBe(all.length);
  });

  it('documents the default S3 credential chain and the checksum setting', () => {
    expect(text).toContain('default credential chain');
    expect(text).toContain('AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED');
  });
});

describe('API image health check (P8)', () => {
  const dockerfile = read('server/Dockerfile');

  it('probes /health on the API port, or the worker health port for the worker role', () => {
    expect(dockerfile).toMatch(/^HEALTHCHECK --interval=\d+s --timeout=\d+s --start-period=\d+s --retries=\d+ \\n\s+CMD node -e /m);
    expect(dockerfile).toContain("'http://127.0.0.1:'+p+'/health'");
    expect(dockerfile).toContain("process.env.PROCESS_ROLE==='worker'");
    expect(dockerfile).toContain('process.env.WORKER_HEALTH_PORT');
  });

  it('runs the probe as the unprivileged user, before the command', () => {
    expect(dockerfile.indexOf('USER node')).toBeLessThan(dockerfile.indexOf('HEALTHCHECK'));
    expect(dockerfile.indexOf('HEALTHCHECK')).toBeLessThan(dockerfile.indexOf('CMD ["node", "dist/server.js"]'));
  });

  it('the probe script itself answers healthy for a worker with no port and checks the status code otherwise', () => {
    const script = /CMD node -e "([^\n]+)"\n/.exec(dockerfile)?.[1];
    expect(script).toBeDefined();
    expect(() => new Function(script as string)).not.toThrow();
    expect(script).toContain("if(!p||p==='0')process.exit(0)");
    expect(script).toContain('r.statusCode===200?0:1');
  });
});
