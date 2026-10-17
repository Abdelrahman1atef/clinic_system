import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, ADMIN_PASSWORD, SeededContext, asOrg } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SCOPE_RANK, SYSTEM_ROLE_SLUGS, permissionKey } from '../../src/config/permissions';
import type { Grant, PermissionScope, SystemRoleSlug } from '../../src/config/permissions';
import { effectivePermissions } from '../../src/modules/permission/permission.service';

/** The rank before 025 — `summary` and `financial` tied, so the first grant met won. */
const PREVIOUS_RANK: Record<PermissionScope, number> = { all: 3, own: 2, summary: 1, financial: 1 };

/** The merge `effectivePermissions` performs, for a given rank and role order. */
const merge = (rank: Record<PermissionScope, number>, slugs: SystemRoleSlug[]): Record<string, PermissionScope> => {
  const best = new Map<string, Grant>();
  for (const g of slugs.flatMap((slug) => DEFAULT_ROLE_GRANTS[slug])) {
    const key = permissionKey(g.resource, g.action);
    const current = best.get(key);
    if (!current || rank[g.scope] > rank[current.scope]) best.set(key, g);
  }
  return Object.fromEntries([...best].map(([key, g]) => [key, g.scope]));
};

const PAIRS: [SystemRoleSlug, SystemRoleSlug][] = SYSTEM_ROLE_SLUGS.flatMap((a, i) =>
  SYSTEM_ROLE_SLUGS.slice(i + 1).map((b): [SystemRoleSlug, SystemRoleSlug] => [a, b])
);

/** 025 T007 (research R5; MVP v1.20 §15 rule 3, FR-028): (b) + (c) resolves to (c); nothing else changes. */
describe('scope rank', () => {
  it('ranks financial with own, above summary', () => {
    expect(SCOPE_RANK).toEqual({ all: 3, own: 2, financial: 2, summary: 1 });
  });

  it.each(PAIRS)('%s + %s resolves the same in either order', (a, b) => {
    expect(merge(SCOPE_RANK, [a, b])).toEqual(merge(SCOPE_RANK, [b, a]));
  });

  it('changes nothing for any pair of system roles but reports:read of Doctor + Accountant', () => {
    const changed: string[] = [];
    for (const [a, b] of PAIRS) {
      const before = merge(PREVIOUS_RANK, [a, b]);
      const beforeReversed = merge(PREVIOUS_RANK, [b, a]);
      const after = merge(SCOPE_RANK, [a, b]);
      expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
      for (const key of Object.keys(after)) {
        if (before[key] !== after[key] || beforeReversed[key] !== after[key]) changed.push(`${a}+${b} ${key}`);
      }
    }
    expect(changed).toEqual(['doctor+accountant reports:read']);
    expect(merge(SCOPE_RANK, ['doctor', 'accountant'])['reports:read']).toBe('financial');
    expect(merge(SCOPE_RANK, ['accountant', 'doctor'])['reports:read']).toBe('financial');
  });

  it('keeps every single system role exactly as its §20 column', () => {
    for (const slug of SYSTEM_ROLE_SLUGS) {
      expect(merge(SCOPE_RANK, [slug])).toEqual(merge(PREVIOUS_RANK, [slug]));
    }
  });

  describe('a user holding the Doctor and Accountant roles', () => {
    let ctx: SeededContext;

    beforeAll(async () => {
      await resetDb();
      ctx = await seedOrgBranchAdmin();
    });
    afterAll(disconnectDb);

    it.each([
      [['doctor', 'accountant'] as SystemRoleSlug[]],
      [['accountant', 'doctor'] as SystemRoleSlug[]],
    ])('resolves reports:read to financial (%j)', async (slugs) => {
      const { userId, email } = await createUserWithRoles(app, ctx, slugs);
      const effective = await asOrg(ctx.organizationId, () => effectivePermissions(userId));
      expect(effective?.find((p) => p.resource === 'reports' && p.action === 'read')?.scope).toBe('financial');
      // The doctor's other qualified grants are untouched (messages:read summary, clinical export own).
      expect(effective?.find((p) => p.resource === 'messages' && p.action === 'read')?.scope).toBe('summary');
      expect(effective?.find((p) => p.resource === 'clinical_data' && p.action === 'export_anonymised')?.scope).toBe('own');
      // The login payload carries the same scope to the client (usePermissions scopeOf).
      const login = await request(app).post('/api/v1/auth/login').send({ email, password: ADMIN_PASSWORD });
      expect(login.status).toBe(200);
      expect(login.body.data.user.scopes['reports:read']).toBe('financial');
    });
  });
});
