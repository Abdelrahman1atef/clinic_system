import fs from 'fs';
import path from 'path';

/** D3 P6: images from any registry, no `latest` default, the backup image named like the others, a build script for plain Docker. */
const root = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

describe('image names and tags (P6)', () => {
  it.each(['deploy/compose.yaml', 'deploy/compose.split.yaml'])('%s names images by IMAGE_REGISTRY and refuses an empty IMAGE_TAG', (file) => {
    const text = read(file);
    expect(text).not.toContain('GHCR_OWNER');
    expect(text).not.toMatch(/IMAGE_TAG:-latest/);
    const images = text.match(/^\s*image: \$\{IMAGE_REGISTRY:-ghcr\.io\/clinic\}\/clinic-[a-z]+:.*$/gm) ?? [];
    expect(images.length).toBeGreaterThan(0);
    for (const line of images) expect(line).toContain('${IMAGE_TAG:?');
  });

  it('compose names api, web and backup the same way', () => {
    const text = read('deploy/compose.yaml');
    for (const name of ['clinic-api', 'clinic-web', 'clinic-backup']) expect(text).toContain(`\${IMAGE_REGISTRY:-ghcr.io/clinic}/${name}:`);
  });

  it('the env example documents IMAGE_REGISTRY and leaves IMAGE_TAG empty', () => {
    const text = read('deploy/env.production.example');
    expect(text).toMatch(/^IMAGE_REGISTRY=/m);
    expect(text).toMatch(/^IMAGE_TAG=$/m);
    expect(text).not.toContain('GHCR_OWNER');
  });

  it('every image carries its release revision as a label', () => {
    for (const file of ['server/Dockerfile', 'deploy/web.Dockerfile', 'deploy/backup/Dockerfile']) {
      expect(read(file)).toMatch(/^LABEL org\.opencontainers\.image\.revision=\$APP_VERSION /m);
    }
  });

  it('CI publishes the backup image beside the api and web images', () => {
    const ci = read('.github/workflows/ci.yml');
    for (const name of ['clinic-api', 'clinic-web', 'clinic-backup']) expect(ci).toContain(`/${name}:\${{ github.sha }}`);
  });

  it('deploy.sh pulls all three images, builds nothing without ALLOW_LOCAL_IMAGES and refuses latest', () => {
    const text = read('deploy/scripts/deploy.sh');
    expect(text).toContain('compose pull migrate api web backup');
    expect(text).toMatch(/if \[ "\$TAG" = "latest" \]/);
    expect(text).toMatch(/if \[ "\$ALLOW_LOCAL_IMAGES" = "true" \]; then\n\s+echo "building the backup image"/);
  });

  it('build-images.sh builds and pushes the three images with plain Docker', () => {
    const text = read('deploy/scripts/build-images.sh');
    for (const name of ['clinic-api', 'clinic-web', 'clinic-backup']) expect(text).toContain(`$REGISTRY/${name}:$TAG`);
    expect(text).toContain('IMAGE_REGISTRY:-ghcr.io/clinic');
    expect(text).toContain('--push');
    expect(text).toContain('docker push');
    expect(text).toMatch(/if \[ "\$TAG" = "latest" \]/);
    expect(text).toMatch(/\[ "\$\{1:-\}" \] \|\| usage/);
  });
});
