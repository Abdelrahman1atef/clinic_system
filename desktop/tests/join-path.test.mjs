import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * T029 (079 WP-06): the pairing route, written down in four places that have to agree.
 *
 * The installer posts to it, the stand-in host answers it, and the server serves it - and the server's path is composed from two files, the mount in
 * `app.ts` and the route in `device.routes.ts`. For a while the installer posted to `/api/v1/device/join` while the server served
 * `/api/v1/devices/join`, and the lane stayed green because the stand-in had been written to answer the installer's mistake rather than the
 * server's contract. A mock that agrees with the caller proves the caller agrees with itself.
 *
 * So this test reads the server's own source to learn the path, and then holds the other three to it. It needs no server, no Windows and no network:
 * it fails when the strings drift, which is the only failure it is for.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

const serverJoinPath = () => {
  const mount = read('server/src/app.ts').match(/app\.use\('(\/api\/v1\/[^']+)',\s*deviceRoutes\)/);
  assert.ok(mount, 'app.ts mounts deviceRoutes under an /api/v1 path');
  const route = read('server/src/modules/device/device.routes.ts').match(/router\.post\('(\/[^']+)',\s*joinLimit/);
  assert.ok(route, 'device.routes.ts registers the join route before authenticate');
  return mount[1] + route[1];
};

test('the server serves a join route composed of a mount and a route', () => {
  assert.equal(serverJoinPath(), '/api/v1/devices/join');
});

test('the installer posts to the route the server serves', () => {
  const installer = read('desktop/installer/join-host.ps1');
  const posted = installer.match(/\$address \+ '(\/api\/v1\/[^']+)'/);
  assert.ok(posted, 'join-host.ps1 builds its join URL from the address it was given');
  assert.equal(posted[1], serverJoinPath(), 'join-host.ps1 posts to a route the server does not serve');
});

test('the stand-in host answers the route the server serves', () => {
  const standIn = read('desktop/installer/test-stand-in-host.mjs');
  const answered = standIn.match(/req\.method === 'POST' && req\.url === '(\/api\/v1\/[^']+)'/);
  assert.ok(answered, 'the stand-in has a POST route');
  assert.equal(answered[1], serverJoinPath(), 'the stand-in answers a path the server does not serve, so the lane proves nothing');
});
