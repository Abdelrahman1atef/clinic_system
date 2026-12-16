import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { workflowDeclaring } from './workflows';

/** D3 P6: images from any registry, no `latest` default, the backup image named like the others, a build script for plain Docker. */
const root = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

describe('image names and tags (P6)', () => {
  it.each(['deploy/compose.yaml', 'deploy/compose.split.yaml'])('%s names images by IMAGE_REGISTRY and refuses an empty IMAGE_TAG', (file) => {
    const text = read(file);
    expect(text).not.toContain('GHCR_OWNER');
    expect(text).not.toMatch(/IMAGE_TAG:-latest/);
    const images = text.match(/^\s*image: \$\{IMAGE_REGISTRY:-ghcr\.io\/abdelrahman1atef\}\/clinic-[a-z]+:.*$/gm) ?? [];
    expect(images.length).toBeGreaterThan(0);
    for (const line of images) expect(line).toContain('${IMAGE_TAG:?');
  });

  it('compose names api, web and backup the same way', () => {
    const text = read('deploy/compose.yaml');
    for (const name of ['clinic-api', 'clinic-web', 'clinic-backup']) expect(text).toContain(`\${IMAGE_REGISTRY:-ghcr.io/abdelrahman1atef}/${name}:`);
  });

  // #73: the deploy files defaulted IMAGE_REGISTRY to `ghcr.io/clinic`, a namespace nothing writes to, while `publish` pushed to
  // the repository owner's namespace - so a deploy that did not set the variable pulled nothing. The two ends are compared here
  // rather than each being asserted against a literal, because the coupling between them is the thing that broke.
  it('the deploy default is the namespace CI publishes to', () => {
    const ci = workflowDeclaring('publish').text;
    // publish builds its tags from `${{ steps.owner.outputs.name }}`, and that step is the only thing that lowercases the owner -
    // an OCI repository name must be lowercase and the login here is not. Both halves are asserted, so a tag that went back to
    // `github.repository_owner` fails this test as well as ci-workflow.test.ts's.
    expect(ci).toMatch(/run: echo "name=\$\{GITHUB_REPOSITORY_OWNER,,\}" >> "\$GITHUB_OUTPUT"/);
    for (const name of ['clinic-api', 'clinic-web', 'clinic-backup']) {
      expect(ci).toContain(`tags: ghcr.io/\${{ steps.owner.outputs.name }}/${name}:\${{ github.sha }}`);
    }
    // What a failure here means, in the words the next person needs. This guard compares the deploy default with the repository
    // owner as the `origin` remote reports it, because `publish` derives its namespace from GITHUB_REPOSITORY_OWNER at run time
    // and that value cannot be pinned statically. The cost of that choice is stated rather than left to be discovered: a fork's
    // clone has a different `origin`, so this fails on a fork pull request that changed nothing, and a clone with no `origin` -
    // or a non-GitHub remote - has no owner to read at all. For a single-owner repository the trade is deliberate: a rename or a
    // transfer of the repository surfaces here, in one failing test, instead of in a deploy that pulls from an empty namespace.
    const remote = spawnSync('git', ['config', '--get', 'remote.origin.url'], { cwd: root, encoding: 'utf8' });
    const owner = /github\.com[:/]([^/]+)\//.exec(remote.stdout ?? '')?.[1];
    if (!owner) {
      // A thrown error rather than a matcher message: Jest's `expect` here takes one argument, and this failure has to say what it
      // means rather than "expected undefined to be truthy".
      throw new Error(
        `no GitHub owner in \`origin\` (${remote.stdout?.trim() || 'git config returned nothing'}): this guard reads the owner from the ` +
          '`origin` remote, so it fails on a fork\'s clone or on a clone whose remote is named otherwise - see the comment above',
      );
    }
    const expected = `ghcr.io/${owner!.toLowerCase()}`;
    for (const file of ['deploy/compose.yaml', 'deploy/compose.split.yaml', 'deploy/scripts/deploy.sh', 'deploy/scripts/build-images.sh']) {
      expect(read(file)).toContain(`IMAGE_REGISTRY:-${expected}`);
    }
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
    const ci = workflowDeclaring('publish').text;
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
    expect(text).toContain('IMAGE_REGISTRY:-ghcr.io/abdelrahman1atef');
    expect(text).toContain('--push');
    expect(text).toContain('docker push');
    expect(text).toMatch(/if \[ "\$TAG" = "latest" \]/);
    expect(text).toMatch(/\[ "\$\{1:-\}" \] \|\| usage/);
  });
});
