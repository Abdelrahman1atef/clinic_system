import fs from 'fs';
import path from 'path';

/**
 * The routes the Express app really registers, found by walking its router stack (shared by the authentication matrix and the guard walk,
 * tests/architecture/{auth-matrix,route-guards}.test.ts). Express 5 keeps mount paths inside matcher closures, so the prefixes are recovered
 * from app.ts itself and each layer confirms which one it owns via match().
 *
 * Each route also carries the handlers a request to it would pass through, in order: the middleware of its own router and of every router
 * it is mounted in (those whose path matches it), then its own handlers.
 */
export type RegisteredRoute = { method: string; path: string; handlers: Function[] };

const appSource = fs.readFileSync(path.resolve(__dirname, '../../src/app.ts'), 'utf8');
const MOUNTS = [...appSource.matchAll(/app\.use\(\s*'([^']+)'/g)].map((m) => m[1]);

// A router mounted at /api/v1/branches also matches the nested /api/v1/branches/:branchId/rooms prefix, so the shortest matching mount is
// the one that really owns the layer.
const mountPathOf = (layer: any): string => {
  const matching = MOUNTS.filter((prefix) => typeof layer.match === 'function' && layer.match(prefix));
  return matching.sort((a, b) => a.length - b.length)[0] ?? '';
};

const concrete = (p: string) => p.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');

/** A plain middleware layer (not a route, not a router) seen earlier in a stack, with the prefix of the stack it sits in. */
type Middleware = { layer: any; prefix: string };

const walk = (stack: any[], prefix: string, inherited: Middleware[]): RegisteredRoute[] => {
  const earlier: Middleware[] = [];
  return stack.flatMap((layer): RegisteredRoute[] => {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods ?? {}).filter((m) => layer.route.methods[m]);
      const paths: string[] = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      return methods.flatMap((method) =>
        paths.map((p) => {
          const full = `${prefix}${p}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
          const concreteFull = concrete(full);
          const applies = [...inherited, ...earlier].filter((m) => {
            const relative = concreteFull.startsWith(m.prefix) ? concreteFull.slice(m.prefix.length) || '/' : concreteFull;
            return typeof m.layer.match === 'function' && m.layer.match(relative);
          });
          return { method, path: full, handlers: [...applies.map((m) => m.layer.handle), ...layer.route.stack.map((l: any) => l.handle)] };
        })
      );
    }
    if (layer.handle?.stack) {
      return walk(layer.handle.stack, `${prefix}${mountPathOf(layer)}`, [...inherited, ...earlier]);
    }
    earlier.push({ layer, prefix });
    return [];
  });
};

/** Every route of the app (all realms), in registration order. */
export const registeredRoutes = (app: unknown): RegisteredRoute[] => {
  const router = (app as any).router ?? (app as any)._router;
  return walk(router.stack, '', []);
};

export const routeKey = (r: Pick<RegisteredRoute, 'method' | 'path'>) => `${r.method.toUpperCase()} ${r.path}`;
