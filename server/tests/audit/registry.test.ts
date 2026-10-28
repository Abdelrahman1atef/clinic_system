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

  it('lets the audit log filter by the new entity types, each once', () => {
    expect(ENTITY_TYPES).toEqual(expect.arrayContaining(['support_access', 'support_session', 'announcement_dismissal', 'user', 'subscription']));
    expect(new Set(ENTITY_TYPES).size).toBe(ENTITY_TYPES.length);
  });
});
