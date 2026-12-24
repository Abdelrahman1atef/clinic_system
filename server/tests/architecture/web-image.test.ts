import fs from 'fs';
import path from 'path';

/**
 * 044 (found by the first e2e run of the console specs): the web image builds the clinic app and the operator console in
 * one stage, and a stage-wide `ENV VITE_API_URL=/api/v1` was baked into both — the console then signed in at
 * `/api/v1/auth/login` (a clinic route, 405 on the admin host) instead of `/api/v1/platform/auth/login`, so no operator
 * could sign in from the built image. Each app's build must name its own API address.
 */
const dockerfile = fs.readFileSync(path.resolve(__dirname, '../../../deploy/web.Dockerfile'), 'utf8');
const lines = dockerfile.split(/\r?\n/).filter((line) => !line.trim().startsWith('#'));
const buildLine = (workspace: string) => lines.find((line) => new RegExp(`npm run build -w ${workspace}\\b`).test(line)) ?? '';

describe('web image API addresses', () => {
  it('builds the operator console against the platform API', () => {
    expect(buildLine('admin')).toMatch(/VITE_API_URL=\/api\/v1\/platform\s/);
  });

  it('builds the clinic app against the clinic API', () => {
    expect(buildLine('client')).toMatch(/VITE_API_URL=\/api\/v1\s/);
  });

  it('sets no stage-wide VITE_API_URL that one build could inherit by mistake', () => {
    expect(lines.some((line) => /^\s*ENV\s+.*\bVITE_API_URL=/.test(line))).toBe(false);
  });
});

/**
 * #459: the clinic app's PDFs draw Arabic correctly only with `patches/` applied. The root `postinstall` is `patch-package`, which reads that folder from
 * where it runs and exits 0 with "No patch files found" when it is not there. So an image that installs before copying the folder builds green and
 * prints الصفي for الصافي, while every check that installs from a full checkout sees the patched renderer.
 */
describe('web image renderer patches', () => {
  const root = path.resolve(__dirname, '../../..');

  it('has a patch to apply, through the install hook this order depends on', () => {
    expect(fs.readdirSync(path.join(root, 'patches')).filter((file) => file.endsWith('.patch'))).not.toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.postinstall).toMatch(/\bpatch-package\b/);
  });

  it('copies the patches before the install that applies them', () => {
    const copied = lines.findIndex((line) => /^COPY\s+patches\s/.test(line));
    const installed = lines.findIndex((line) => /^RUN\b.*\bnpm ci\b/.test(line));
    expect(installed).toBeGreaterThan(-1);
    expect(copied).toBeGreaterThan(-1);
    expect(copied).toBeLessThan(installed);
  });

  it('asks each patched file for a line its patch adds, after the install', () => {
    const installed = lines.findIndex((line) => /^RUN\b.*\bnpm ci\b/.test(line));
    const patches = fs.readdirSync(path.join(root, 'patches')).filter((file) => file.endsWith('.patch'));
    for (const file of patches) {
      const patch = fs.readFileSync(path.join(root, 'patches', file), 'utf8').split(/\r?\n/);
      const target = patch.find((line) => line.startsWith('+++ b/'))?.slice('+++ b/'.length) ?? file;
      const added = patch.filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1).trim());
      const alreadyThere = patch.filter((line) => /^[ -](?!--)/.test(line)).map((line) => line.slice(1).trim());

      const check = lines.findIndex((line) => line.startsWith('RUN grep -qF ') && line.includes(` ${target} `));
      expect(check).toBeGreaterThan(installed);
      const asked = /^RUN grep -qF '([^']+)'/.exec(lines[check])?.[1];
      expect(added).toContain(asked);
      expect(alreadyThere).not.toContain(asked);
    }
  });

  it('does not keep the patches out of the build context', () => {
    const ignored = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8').split(/\r?\n/).map((line) => line.trim());
    expect(ignored.filter((line) => /^(\*\*\/)?(patches\b|\*\.patch)/.test(line))).toEqual([]);
  });
});
