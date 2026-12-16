import fs from 'fs';
import path from 'path';

/**
 * D3 P10 (audit SEC-10): every third-party image - the Dockerfiles' base images and the services the compose files start - is pinned by digest, so
 * a release is the same bytes tomorrow as today. Our own images (`${IMAGE_REGISTRY}/clinic-*`) are pinned by their immutable tag instead. A pin
 * is moved on purpose: pull the new tag, `docker buildx imagetools inspect <image>`, replace the digest, run the gate (docs/operations/release-rollback.md).
 */
const root = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

const DOCKERFILES = ['server/Dockerfile', 'deploy/web.Dockerfile', 'deploy/backup/Dockerfile'];
const COMPOSE = ['deploy/compose.yaml', 'deploy/compose.split.yaml', 'deploy/compose.observability.yaml', 'deploy/compose.e2e.yaml', 'deploy/compose.autoheal.yaml', 'docker-compose.yml'];

describe('third-party images are pinned by digest (P10)', () => {
  it.each(DOCKERFILES)('%s: every FROM names tag and digest', (file) => {
    const froms = [...read(file).matchAll(/^FROM (\S+)/gm)].map((m) => m[1]);
    expect(froms.length).toBeGreaterThan(0);
    for (const image of froms) expect(image).toMatch(/^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$/);
  });

  it.each(COMPOSE)('%s: every image that is not ours names tag and digest', (file) => {
    const images = [...read(file).matchAll(/^\s*image: (\S+)/gm)].map((m) => m[1]).filter((i) => !i.startsWith('${IMAGE_REGISTRY'));
    for (const image of images) expect(image).toMatch(/^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$/);
  });

  it('our own images are tagged with the required release tag, never a default', () => {
    for (const file of COMPOSE) {
      for (const m of read(file).matchAll(/^\s*image: (\$\{IMAGE_REGISTRY\S*)/gm)) expect(m[1]).toContain('${IMAGE_TAG:?');
    }
  });
});

/**
 * 2026-12-16: the pin gate above covered the Dockerfiles and the compose files, and the outage came through the two
 * places it did not read - a `services:` block in a workflow and a `docker run` inside a step. `ci-main.yml` went red
 * on master for two consecutive runs before a single test ran: `migrations` and `server-test (1)` at "Initialize
 * containers" pulling `postgres:15-alpine`, `build` and `backup-restore` inside `docker build`, with `publish`, `e2e`
 * and `publish-sweep` skipped behind them. Docker Hub answered `429 Too Many Requests` from `auth.docker.io/token`
 * on one run and `authentication required - incorrect username or password` on another, because an anonymous pull
 * from a shared runner IP has no budget of its own.
 *
 * `ci.yml` runs on pull requests only and `ci-main.yml` is the post-merge check, so while this is red nobody knows
 * whether master is good. The fix is the same digest served by `mirror.gcr.io`; these cases are what keep it fixed,
 * including the bare form a person pastes off a Hub page, which Docker resolves to Docker Hub implicitly.
 */
const WORKFLOWS = ['ci.yml', 'ci-main.yml'];
const STEP_SCRIPTS = ['deploy/backup/rehearse-local.sh', 'deploy/backup/backup.sh'];
const HUB_HOSTS = ['docker.io', 'index.docker.io', 'registry-1.docker.io'];

// Docker decides the registry from the first path segment: a dot, a port or `localhost` makes it a host, anything
// else is a Docker Hub namespace. A reference with no slash at all has no host, so it is Hub too.
const registryOf = (image: string): string | null => {
  const slash = image.indexOf('/');
  if (slash === -1) return null;
  const first = image.slice(0, slash);
  return first.includes('.') || first.includes(':') || first === 'localhost' ? first : null;
};
const isHub = (image: string): boolean => {
  const registry = registryOf(image);
  return registry === null || HUB_HOSTS.includes(registry);
};

// Flags whose next token is a value: a volume, an env pair and a container name all contain a colon or a slash, so
// without this list `-v /tmp:/tmp` reads as an image reference.
const VALUE_FLAGS = new Set([
  '-v', '--volume', '-e', '--env', '--env-file', '-w', '--workdir', '--name', '--network', '--network-alias',
  '-p', '--publish', '--label', '--mount', '--tmpfs', '--add-host', '--entrypoint', '-u', '--user', '--cap-add',
  '--cap-drop', '--memory', '--cpus', '--platform', '--restart', '--health-cmd', '--health-interval',
  '--health-timeout', '--health-retries', '--hostname', '-h', '--log-driver', '--log-opt', '--device', '--dns',
  '--ulimit', '--shm-size', '--pid', '--ipc',
]);

const imageInCommand = (argumentsText: string): string | null => {
  const tokens = argumentsText.split(/\s+/);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index].replace(/^["']|["']$/g, '');
    if (VALUE_FLAGS.has(token)) {
      index += 1;
      continue;
    }
    if (token.startsWith('-') || token.startsWith('/') || token.includes('$')) continue;
    if (token.includes(':') || token.includes('/')) return token;
  }
  return null;
};

const dockerRunImages = (file: string): string[] =>
  [...read(file).matchAll(/\bdocker[ \t]+(?:run|pull)\b([^\n]*)/g)]
    .filter((m) => {
      const start = m.index ?? 0;
      const lineStart = read(file).lastIndexOf('\n', start) + 1;
      return !read(file).slice(lineStart, start).trimStart().startsWith('#');
    })
    .map((m) => imageInCommand(m[1]))
    .filter((image): image is string => image !== null);

describe('every image CI pulls is pinned on a mirror (2026-12-16 ci-main outage)', () => {
  it.each(WORKFLOWS)('%s: every service image names tag and digest', (file) => {
    const images = [...read(`.github/workflows/${file}`).matchAll(/^\s*image: (\S+)/gm)].map((m) => m[1]);
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image).toMatch(/^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$/);
  });

  it.each([...WORKFLOWS.map((f) => `.github/workflows/${f}`), ...STEP_SCRIPTS])('%s: no pull goes to Docker Hub', (file) => {
    const images = file.endsWith('.yml')
      ? [...read(file).matchAll(/^\s*image: (\S+)/gm)].map((m) => m[1]).concat(dockerRunImages(file))
      : dockerRunImages(file);
    for (const image of images) expect({ image, hub: isHub(image) }).toEqual({ image, hub: false });
  });

  it('treats the bare forms as Docker Hub, because that is the one a person pastes', () => {
    for (const image of ['postgres:15-alpine', 'library/postgres:15-alpine', 'bitnamilegacy/minio:latest']) {
      expect({ image, hub: isHub(image) }).toEqual({ image, hub: true });
    }
    for (const image of ['mirror.gcr.io/library/postgres:15-alpine', 'localhost:5000/postgres:15-alpine']) {
      expect({ image, hub: isHub(image) }).toEqual({ image, hub: false });
    }
  });

  it('reads a docker run inside a step, which the compose and Dockerfile gate could not see', () => {
    expect(imageInCommand(' --rm -v /tmp:/tmp php:8.3-cli php /x')).toBe('php:8.3-cli');
    expect(imageInCommand(' --rm --network "$NET" "$@"')).toBeNull();
  });
});
