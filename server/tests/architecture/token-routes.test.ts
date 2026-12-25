import fs from 'fs';
import path from 'path';
import app from '../../src/app';
import { disconnectDb } from '../setup/db';

/**
 * Finish plan D2 (audit SEC-06, C3-02, C1-12): a credential in a URL PATH is written to the access log (the proxy masks only the
 * query string), so a route that takes a token takes it in the query or the body. The few routes whose address is dictated by an
 * outside party (a provider's webhook URL, the sandbox gateway's page link) are listed with the reason.
 */
const appSource = fs.readFileSync(path.resolve(__dirname, '../../src/app.ts'), 'utf8');
const MOUNTS = [...appSource.matchAll(/app\.use\(\s*'([^']+)'/g)].map((m) => m[1]);
const mountPathOf = (layer: any): string => {
  const matching = MOUNTS.filter((prefix) => typeof layer.match === 'function' && layer.match(prefix));
  return matching.sort((a, b) => a.length - b.length)[0] ?? '';
};
const walk = (stack: any[], prefix = ''): string[] =>
  stack.flatMap((layer) => {
    if (layer.route) {
      const paths: string[] = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      return paths.map((p) => `${prefix}${p}`.replace(/\/+/g, '/'));
    }
    if (layer.handle?.stack) return walk(layer.handle.stack, `${prefix}${mountPathOf(layer)}`);
    return [];
  });

const DICTATED_BY_OUTSIDE: Record<string, string> = {
  '/api/v1/webhooks/whatsapp/:endpointToken': 'the address a clinic types into Meta\'s dashboard - the provider calls exactly that URL (the token only selects the clinic; the HMAC signs the call)',
  '/api/v1/webhooks/payments/sandbox/pay/:session': 'the sandbox gateway\'s hosted page link, a server-signed session id used in tests only',
};

afterAll(disconnectDb);

describe('no credential in a URL path (SEC-06)', () => {
  const router = (app as any).router ?? (app as any)._router;
  const paths = [...new Set(walk(router.stack))];

  it('no route has a :token / :code / :secret segment, apart from the listed ones', () => {
    const risky = paths.filter((p) => /:(token|code|secret|endpointToken|session)\b/i.test(p) && !DICTATED_BY_OUTSIDE[p]);
    expect({ risky }).toEqual({ risky: [] });
  });

  it('every listed exception still exists', () => {
    const gone = Object.keys(DICTATED_BY_OUTSIDE).filter((p) => !paths.includes(p));
    expect({ gone }).toEqual({ gone: [] });
  });

  it('the invitation lookup, the export download and the barcode scan take their token in the query', () => {
    expect(paths.some((p) => p.endsWith('/invitations'))).toBe(true);
    expect(paths).toContain('/api/v1/tenant-exports/download');
    expect(paths).toContain('/api/v1/catalog/barcodes');
    expect(paths.filter((p) => /\/invitations\/:token$/.test(p))).toEqual([]);
    expect(paths).not.toContain('/api/v1/tenant-exports/download/:token');
    expect(paths).not.toContain('/api/v1/catalog/barcodes/:code');
  });
});
