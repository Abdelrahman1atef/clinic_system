import fs from 'fs';
import path from 'path';
import app from '../../src/app';
import { resolveRoute } from '../../src/modules/audit/audit.constants';
import { disconnectDb } from '../setup/db';

/**
 * Finish plan B4 (audit AUDIT-01, G1): the audit middleware records only routes that resolve to a registry entry - a new write route
 * that is neither registered nor recorded by its own service passes unrecorded, and nothing noticed. This test walks every mutating
 * clinic route and requires each one to resolve to an audit entry or to be listed in `unresolved-routes.json` - the routes known to be
 * recorded by their own service (or not at all, with the reason in the module's own notes). A NEW write route that is in neither fails
 * here, and so does a listed route that no longer exists, so the list cannot rot.
 *
 * Regenerate the list (after reading what changed): `UPDATE_AUDIT_ROUTES=1 npx jest tests/audit/registry-completeness.test.ts`.
 */
type Route = { method: string; path: string };

const appSource = fs.readFileSync(path.resolve(__dirname, '../../src/app.ts'), 'utf8');
const MOUNTS = [...appSource.matchAll(/app\.use\(\s*'([^']+)'/g)].map((m) => m[1]);

const mountPathOf = (layer: any): string => {
  const matching = MOUNTS.filter((prefix) => typeof layer.match === 'function' && layer.match(prefix));
  return matching.sort((a, b) => a.length - b.length)[0] ?? '';
};

const walk = (stack: any[], prefix = ''): Route[] =>
  stack.flatMap((layer) => {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods ?? {}).filter((m) => layer.route.methods[m]);
      const paths: string[] = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      return methods.flatMap((method) => paths.map((p) => ({ method: method.toUpperCase(), path: `${prefix}${p}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1') })));
    }
    if (layer.handle?.stack) return walk(layer.handle.stack, `${prefix}${mountPathOf(layer)}`);
    return [];
  });

const LIST = path.resolve(__dirname, 'unresolved-routes.json');
const key = (r: Route) => `${r.method} ${r.path}`;
const concrete = (p: string) => p.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');

describe('audit registry completeness (AUDIT-01)', () => {
  afterAll(disconnectDb);

  const router = (app as any).router ?? (app as any)._router;
  const mutating = walk(router.stack).filter(
    (r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method) && r.path.startsWith('/api/v1/') && !r.path.startsWith('/api/v1/platform')
  );
  const unresolved = [...new Set(mutating.filter((r) => resolveRoute(r.method, concrete(r.path)) === null).map(key))].sort();

  // The list maps each route to WHY the middleware does not record it: self-audited by its service (named), a read despite the
  // method, an auth / session step, or a signed provider callback. Regenerating keeps the reasons written; a new route gets an
  // empty one, which fails the test below until someone writes the reason (or fixes the gap).
  const readList = (): Record<string, string> => JSON.parse(fs.readFileSync(LIST, 'utf8'));
  if (process.env.UPDATE_AUDIT_ROUTES === '1') {
    const before = readList();
    fs.writeFileSync(LIST, `${JSON.stringify(Object.fromEntries(unresolved.map((k) => [k, before[k] ?? ''])), null, 2)}\n`);
  }

  it('walks a believable number of mutating routes', () => {
    expect(mutating.length).toBeGreaterThan(150);
  });

  it('every mutating route resolves to an audit entry or is on the known list of self-audited / unrecorded routes', () => {
    const known = new Set<string>(Object.keys(readList()));
    const added = unresolved.filter((k) => !known.has(k));
    expect({ newlyUnrecorded: added }).toEqual({ newlyUnrecorded: [] });
  });

  it('the known list holds no route that has gone or is recorded by the middleware now', () => {
    const stale = Object.keys(readList()).filter((k) => !unresolved.includes(k));
    expect({ stale }).toEqual({ stale: [] });
  });

  it('every listed route says why it is not recorded by the middleware', () => {
    const withoutReason = Object.entries(readList()).filter(([, why]) => typeof why !== 'string' || why.trim().length < 15).map(([route]) => route);
    expect({ withoutReason }).toEqual({ withoutReason: [] });
  });

  it('the provider schedule write (AUDIT-01) is recorded by its service, so it is on the list - and not by silence', () => {
    expect(unresolved).toContain('PUT /api/v1/providers/:id/schedule');
    expect(fs.readFileSync(path.resolve(__dirname, '../../src/modules/provider/provider.service.ts'), 'utf8')).toContain("entity_type: 'provider_schedule'");
  });
});
