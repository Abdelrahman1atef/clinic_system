import fs from 'fs';
import path from 'path';
import app from '../../src/app';
import { disconnectDb } from '../setup/db';
import { registeredRoutes } from '../setup/routes';
import { buildOpenApi } from '../../scripts/lib/openapi';

/**
 * Audit G13 (MVP §2): the committed OpenAPI document (docs/api/openapi.json) is the one built from the routes the app registers - a new route, a changed
 * permission gate or a changed validator that is not in it fails here, so the document cannot drift. Refresh it with `npm run openapi` (needs the
 * development .env) or `OPENAPI_UPDATE=1 npx jest tests/architecture/openapi.test.ts`.
 */
const target = path.resolve(__dirname, '../../../docs/api/openapi.json');

type Operation = { operationId: string; tags: string[]; security: object[]; parameters?: { name: string; in: string }[]; responses: Record<string, unknown>; 'x-required-permissions'?: unknown[] };
type Document = { openapi: string; paths: Record<string, Record<string, Operation>>; components: { securitySchemes: Record<string, unknown>; schemas: Record<string, unknown> } };

afterAll(disconnectDb);

describe('the OpenAPI document (audit G13)', () => {
  const routes = registeredRoutes(app);
  const built = buildOpenApi(routes) as unknown as Document;
  const text = `${JSON.stringify(built, null, 2)}\n`;

  it('is the committed docs/api/openapi.json (run `npm run openapi` after a route, gate or validator change)', () => {
    if (process.env.OPENAPI_UPDATE) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, text);
    }
    expect(fs.existsSync(target)).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe(text);
  });

  it('describes every registered route once, under its own method and path', () => {
    const expected = new Set(routes.map((r) => `${r.method.toLowerCase()} ${r.path.replace(/:(\w+)/g, '{$1}')}`).filter((k) => /^(get|post|put|patch|delete) /.test(k)));
    const actual = new Set(Object.entries(built.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m} ${p}`)));
    expect([...expected].filter((k) => !actual.has(k))).toEqual([]);
    expect([...actual].filter((k) => !expected.has(k))).toEqual([]);
    expect(actual.size).toBeGreaterThan(400);
  });

  it('is a well-formed OpenAPI 3.0 document: unique operation ids, resolvable references, declared security schemes, path parameters in the path', () => {
    expect(built.openapi).toBe('3.0.3');
    const operations = Object.entries(built.paths).flatMap(([p, ops]) => Object.entries(ops).map(([method, op]) => ({ p, method, op })));
    const ids = operations.map(({ op }) => op.operationId);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    const references = [...JSON.stringify(built).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map((m) => m[1]);
    expect(references.filter((name) => !(name in built.components.schemas))).toEqual([]);
    const schemes = operations.flatMap(({ op }) => op.security.flatMap((s) => Object.keys(s)));
    expect(schemes.filter((name) => !(name in built.components.securitySchemes))).toEqual([]);
    for (const { p, op } of operations) {
      const declared = [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      const described = (op.parameters ?? []).filter((x) => x.in === 'path').map((x) => x.name).sort();
      expect(described).toEqual(declared);
      expect(op.tags.length).toBe(1);
      expect(op.responses).toHaveProperty('2XX');
    }
  });

  it('carries the permission gates of the routes (the guard walk\'s metadata) and tells signed-in routes from public ones', () => {
    const operations = Object.values(built.paths).flatMap((ops) => Object.values(ops));
    expect(operations.filter((op) => op['x-required-permissions']).length).toBeGreaterThan(200);
    expect(built.paths['/api/v1/auth/login'].post.security).toEqual([]);
    expect(built.paths['/api/v1/patients'].get.security).toEqual([{ bearerAuth: [] }]);
    expect(built.paths['/api/v1/patients'].get['x-required-permissions']).toEqual([{ mode: 'all', permissions: ['patients:read'] }]);
    expect(built.paths['/api/v1/platform/tenants'].get.security).toEqual([{ platformBearer: [] }]);
  });
});
