import fs from 'fs';
import path from 'path';
import { PREFERENCE_ENTITY_TYPE } from '../../src/modules/notification/notification.constants';
import { ENTITY_TYPES, findResource } from '../../src/modules/audit/audit.registry';
import { resolveRoute } from '../../src/modules/audit/audit.constants';

const ID = '11111111-1111-4111-8111-111111111111';

/**
 * 028 T017a (MVP v1.23 §17 rule 9, constitution VII): every new clinic write route is audited — by its own service,
 * because none of them lies on a path the generic middleware turns into an entry. This test pins both halves: the
 * middleware must NOT also record them (no duplicate, no entry without the before / after the service knows), and
 * the entity types the services use must be filterable in the audit log.
 */
describe('audit registry — commerce and growth (028 T017a)', () => {
  it.each([
    ['POST', '/api/v1/auth/factor/verify'],
    ['POST', '/api/v1/auth/factor/setup'],
    ['POST', '/api/v1/auth/factor/confirm'],
    ['GET', '/api/v1/users/me/factor'],
    ['DELETE', '/api/v1/users/me/factor'],
    ['POST', '/api/v1/users/me/factor/recovery-codes'],
    ['POST', `/api/v1/users/${ID}/factor/reset`],
    ['POST', `/api/v1/announcements/${ID}/dismiss`],
    ['PUT', '/api/v1/support-access'],
    ['POST', `/api/v1/support-access/sessions/${ID}/approve`],
    ['POST', `/api/v1/support-access/sessions/${ID}/decline`],
    ['POST', `/api/v1/support-access/sessions/${ID}/end`],
    ['POST', '/api/v1/auth/support-session'],
    ['POST', '/api/v1/auth/support-session/end'],
    // 032: recorded by the subscription service (entity `subscription`).
    ['POST', '/api/v1/subscription/checkout'],
    ['POST', '/api/v1/subscription/pay'],
    ['POST', '/api/v1/subscription/change'],
    ['DELETE', '/api/v1/subscription/scheduled-change'],
    ['POST', '/api/v1/subscription/cancel'],
    ['POST', '/api/v1/subscription/resume'],
    ['POST', '/api/v1/subscription/card'],
  ])('leaves %s %s to the service that records it', (method, path) => {
    expect(resolveRoute(method, path)).toBeNull();
  });

  it('marks the factor sub-path of a user as self-audited', () => {
    expect(findResource('users')?.selfAudited).toContain('factor');
  });

  // 052 (MVP v1.50 §12 rule 38): *Send bill* is recorded by the invoice service (the draft's create or update, or a read) — the
  // middleware must not add an update of the visit; the visit's billing read is not a recorded read.
  it('leaves POST /encounters/:id/bill to the invoice service and records no read of GET /encounters/:id/billing', () => {
    expect(findResource('encounters')?.selfAudited).toContain('bill');
    expect(resolveRoute('POST', `/api/v1/encounters/${ID}/bill`)).toBeNull();
    expect(resolveRoute('GET', `/api/v1/encounters/${ID}/billing`)).toBeNull();
  });

  it('has no generic resource for the new surfaces', () => {
    for (const route of ['support-access', 'announcements', 'plan', 'specialties']) expect(findResource(route)).toBeUndefined();
  });

  it('names the type a notification preference write records, which the scan below cannot see', () => {
    // 079 WP-14 T092-03: the write passes its type as a constant to the service's own helper, so no `entity_type: '...'` literal
    // exists for the scan to read - the shape, not just the type, is why this case is here beside it rather than in the suite.
    expect(ENTITY_TYPES).toContain(PREFERENCE_ENTITY_TYPE);
  });

  it('lets the audit log filter by the new entity types, each once', () => {
    expect(ENTITY_TYPES).toEqual(expect.arrayContaining(['support_access', 'support_session', 'announcement_dismissal', 'user', 'subscription']));
    expect(new Set(ENTITY_TYPES).size).toBe(ENTITY_TYPES.length);
  });
});

/**
 * The audit screen offers exactly `ENTITY_TYPES` (`meta()` in `audit.service.ts`) and the filter validates against the same list
 * (`audit.validator.ts`), so a type a service writes but the registry does not name is a row that exists in the log and cannot be
 * found by the person looking for it. This case holds the two lists together by reading the code that writes them: `catalog_item_unit`
 * and `catalog_item_barcode` reached master that way, and 25 other types had been missing for longer.
 */
describe('audit registry — every entity type the code writes is filterable', () => {
  const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return sourceFiles(path);
      return entry.name.endsWith('.ts') ? [path] : [];
    });

  it('names every literal entity_type a service records, and can fail when one is missing', () => {
    const written = new Set<string>();
    for (const file of sourceFiles(path.resolve(__dirname, '../../src'))) {
      for (const match of fs.readFileSync(file, 'utf8').matchAll(/entity_type:\s*'([a-z_]+)'/g)) written.add(match[1]);
    }
    // The scan has to have read something: an empty walk, a moved directory or a broken pattern would otherwise pass silently, and
    // this case would report a clean registry without having looked at it.
    expect(written.size).toBeGreaterThan(50);
    const missing = [...written].filter((type) => !ENTITY_TYPES.includes(type)).sort();
    expect({ missing }).toEqual({ missing: [] });
  });
});
