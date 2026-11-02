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
const COMPOSE = ['deploy/compose.yaml', 'deploy/compose.split.yaml', 'deploy/compose.observability.yaml', 'deploy/compose.e2e.yaml'];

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
