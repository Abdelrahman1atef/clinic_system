import fs from 'fs';
import path from 'path';

/**
 * 029 (FR-018 – FR-023, R14 – R16, T045): the optional log stack stays private and bounded by construction — Loki and
 * Alloy publish no port and live on an internal network, the Docker socket is read-only, Grafana has no default
 * password / sign-up / anonymous access, image tags are exact, every service's own log is capped (the disk buffer),
 * only service / env / level become labels, and every dashboard figure leaves out the synthetic heartbeat and drill.
 *
 * js-yaml ships with Jest (istanbul's config loader); it is read here only to parse compose files — no runtime use.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

const deployDir = path.resolve(__dirname, '../../../deploy');
const read = (file: string) => fs.readFileSync(path.join(deployDir, file), 'utf8');

type Service = {
  image?: string;
  ports?: unknown[];
  networks?: string[] | Record<string, unknown>;
  volumes?: string[];
  environment?: Record<string, string>;
  logging?: { driver?: string; options?: Record<string, string> };
  secrets?: string[];
  command?: string[];
};
type Compose = { services: Record<string, Service>; networks?: Record<string, { internal?: boolean } | null>; secrets?: Record<string, { file?: string }> };

const base = yaml.safeLoad(read('compose.yaml')) as Compose;
const obs = yaml.safeLoad(read('compose.observability.yaml')) as Compose;
const networksOf = (s: Service) => (Array.isArray(s.networks) ? s.networks : Object.keys(s.networks ?? {}));
const STACK = ['loki', 'alloy', 'grafana'];

describe('observability stack — isolation (029 T045, FR-021)', () => {
  it('defines Loki, Alloy and Grafana only in the override, never in the base stack', () => {
    for (const name of STACK) {
      expect(obs.services[name]).toBeDefined();
      expect(base.services[name]).toBeUndefined();
    }
  });

  it.each(['loki', 'alloy'])('%s publishes no port and sits only on the internal observability network', (name) => {
    expect(obs.services[name].ports).toBeUndefined();
    expect(networksOf(obs.services[name])).toEqual(['observability']);
  });

  it('marks the observability network internal', () => {
    expect(obs.networks?.observability?.internal).toBe(true);
  });

  it('publishes no Grafana port — the log screen is reached only through the proxy', () => {
    expect(obs.services.grafana.ports).toBeUndefined();
    expect(networksOf(obs.services.grafana).sort()).toEqual(['logs-proxy', 'observability']);
    expect(networksOf(obs.services.web).sort()).toEqual(['default', 'logs-proxy']);
  });

  it('keeps the API (and every other application container) off the store and the log screen', () => {
    for (const name of ['api', 'migrate', 'backup']) {
      expect(obs.services[name]).toBeUndefined();
      expect(base.services[name].networks).toBeUndefined();
    }
  });

  it('mounts the Docker socket read-only, and only into the socket proxy - Alloy reaches Docker through it', () => {
    const mounts = Object.entries({ ...base.services, ...obs.services }).flatMap(([name, s]) =>
      (s.volumes ?? []).filter((v) => JSON.stringify(v).includes('docker.sock')).map((v) => ({ name, v }))
    );
    expect(mounts).toEqual([{ name: 'docker-proxy', v: '/var/run/docker.sock:/var/run/docker.sock:ro' }]);
    const alloyConfig = fs.readFileSync(path.resolve(__dirname, '../../../deploy/observability/alloy.alloy'), 'utf8');
    expect(alloyConfig).not.toContain('docker.sock');
    expect(alloyConfig.match(/host\s+= "tcp:\/\/docker-proxy:2375"/g)).toHaveLength(2);
  });

  it('the socket proxy allows reading containers and networks and nothing that writes', () => {
    const proxy = obs.services['docker-proxy'] as { image?: string; environment?: Record<string, string | number>; networks?: string[] };
    expect(proxy.image).toMatch(/^tecnativa\/docker-socket-proxy:/);
    expect(proxy.environment).toMatchObject({ CONTAINERS: 1, POST: 0 });
    expect(Object.entries(proxy.environment ?? {}).filter(([, v]) => v === 1).map(([k]) => k).sort()).toEqual(['CONTAINERS', 'NETWORKS']);
    expect(proxy.networks).toEqual(['observability']);
  });
});

describe('observability stack — Grafana access (029 T045, Clarification 1, R16)', () => {
  const env = obs.services.grafana.environment ?? {};

  it('takes the administrator password from a secret file, never a plain variable', () => {
    expect(env.GF_SECURITY_ADMIN_PASSWORD__FILE).toBe('/run/secrets/grafana_admin_password');
    expect(env).not.toHaveProperty('GF_SECURITY_ADMIN_PASSWORD');
    expect(obs.services.grafana.secrets).toEqual(['grafana_admin_password']);
    expect(obs.secrets?.grafana_admin_password?.file).toBe('${GRAFANA_ADMIN_PASSWORD_FILE:-./secrets/grafana_admin_password}');
  });

  it('turns off sign-up and anonymous access; new accounts are viewers; the cookie is secure', () => {
    expect(env.GF_USERS_ALLOW_SIGN_UP).toBe('false');
    expect(env.GF_AUTH_ANONYMOUS_ENABLED).toBe('false');
    expect(env.GF_USERS_AUTO_ASSIGN_ORG_ROLE).toBe('Viewer');
    expect(env.GF_SECURITY_COOKIE_SECURE).toBe('true');
    expect(env.GF_SERVER_ROOT_URL).toBe('https://${LOGS_HOST:-logs.localhost}');
  });

  it('refuses to start without a real password (entrypoint)', () => {
    const entry = read('observability/grafana/entrypoint.sh');
    expect(entry).toContain('[ -s "$SECRET" ] || refuse');
    expect(entry).toContain('[ "${#password}" -ge 12 ] || refuse');
    expect(entry).toContain('[ "$password" != "admin" ] || refuse');
  });
});

describe('observability stack — versions and buffers (029 T045, R14, R15)', () => {
  it('pins every stack image to an exact release (no latest, no major-only tag)', () => {
    for (const name of STACK) {
      const image = obs.services[name].image ?? '';
      expect(image).toMatch(/^grafana\/(loki|alloy|grafana):v?\d+\.\d+\.\d+(@sha256:[0-9a-f]{64})?$/);
    }
  });

  it.each([
    ...Object.keys(base.services).map((name) => ['compose.yaml', name] as const),
    ...STACK.map((name) => ['compose.observability.yaml', name] as const),
  ])('%s %s caps its json-file log', (file, name) => {
    const service = (file === 'compose.yaml' ? base : obs).services[name];
    expect(service.logging?.driver).toBe('json-file');
    expect(service.logging?.options?.['max-size']).toBe('${LOG_MAX_SIZE:-50m}');
    expect(service.logging?.options?.['max-file']).toBe('${LOG_MAX_FILE:-5}');
  });

  it('keeps hot retention configurable from 7 to 90 days, enforced by deploy.sh', () => {
    const loki = read('observability/loki.yaml');
    expect(loki).toMatch(/retention_enabled: true/);
    expect(loki).toMatch(/retention_period: \$\{LOG_RETENTION_DAYS:-30\}d/);
    expect(obs.services.loki.command).toContain('-config.expand-env=true');
    const deploySh = read('scripts/deploy.sh');
    expect(deploySh).toContain('[ "$RETENTION" -lt 7 ] || [ "$RETENTION" -gt 90 ]');
  });

  it('retries delivery forever and labels lines only by service, env and level', () => {
    const alloy = read('observability/alloy.alloy');
    expect(alloy).toMatch(/max_backoff_retries\s*=\s*0/);
    expect([...alloy.matchAll(/target_label\s*=\s*"([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(['env', 'service']);
    // every `stage.labels` block (the top-level one and the one nested in the api / worker match): together they set only service, env and level
    const labelBlocks = [...alloy.matchAll(/stage\.labels \{\s*values = \{([^}]*)\}/g)];
    expect(labelBlocks.length).toBeGreaterThan(0);
    expect(labelBlocks.flatMap((m) => [...m[1].matchAll(/(\w+)\s*=/g)].map((k) => k[1])).sort()).toEqual(['env', 'level', 'service']);
    expect(alloy).toContain('selector            = "{env=\\"production\\", level=\\"debug\\"}"');
  });

  // todo-later 738: a job container that lives a few seconds is still discovered and read
  it('discovers and reads containers every 5 seconds at most, so short one-off jobs are collected', () => {
    const alloy = read('observability/alloy.alloy');
    const intervals = [...alloy.matchAll(/refresh_interval\s*=\s*"(\d+)s"/g)].map((m) => Number(m[1]));
    expect(intervals).toHaveLength(2);
    for (const seconds of intervals) expect(seconds).toBeLessThanOrEqual(5);
  });

  // todo-later 740: Loki / Grafana lines carry their own JSON `service` field (cluster, http) - only the application's containers name their service in the line
  it('lets a line name its own service only in the api and worker containers; every other container keeps its compose service name', () => {
    const alloy = read('observability/alloy.alloy');
    expect(alloy).toMatch(/line_service\s*=\s*"service"/);
    expect(alloy).not.toMatch(/^\s*service\s*=\s*"",?\s*$/m);
    expect(alloy).toMatch(/stage\.match \{\s*selector = "\{service=~\\"api\|worker\\"\}"\s*stage\.labels \{\s*values = \{\s*service = "line_service"/);
  });
});

describe('observability stack — dashboards (029 T050, FR-026, FR-027)', () => {
  const dir = path.join(deployDir, 'observability/grafana/dashboards');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

  it('ships the seven provisioned dashboards', () => {
    expect(files.sort()).toEqual(['api-overview.json', 'by-clinic.json', 'by-user.json', 'errors-last-hour.json', 'jobs-outbound.json', 'request-by-reference.json', 'security.json']);
  });

  it.each(files)('%s is read-only, on the Loki datasource, and every figure leaves out synthetic lines', (file) => {
    const dashboard = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
      uid: string;
      editable: boolean;
      panels: { type: string; targets?: { expr: string; datasource: { uid: string } }[] }[];
    };
    expect(dashboard.uid).toBe(file.replace(/\.json$/, ''));
    expect(dashboard.editable).toBe(false);
    for (const panel of dashboard.panels) {
      for (const target of panel.targets ?? []) {
        expect(target.datasource.uid).toBe('loki');
        // The reference lookup is the one place a synthetic line must be found (the drill's own reference).
        if (dashboard.uid === 'request-by-reference') continue;
        expect(target.expr).toMatch(/synthetic!="true"|!= `"synthetic":true`/);
      }
    }
  });
});
