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
