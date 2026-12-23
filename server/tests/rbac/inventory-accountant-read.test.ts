import fs from 'fs';
import path from 'path';
import { moduleOf } from '../../src/config/modules';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';
import type { SystemRoleSlug } from '../../src/config/permissions';

/**
 * Owner ruling of 2026-12-23: the accountant reads inventory and purchasing and changes neither.
 *
 * The access half is `inventory:read` + `procurement:read` on the Accountant column; the refusal half is the *absence* of
 * `inventory:prepare` and `procurement:prepare`, which every write route asks for, plus the fact that the read was not
 * obtained by widening `accounting` (Owner-only since 078). The route-level proof that each role gets what this table says
 * is tests/rbac/matrix.test.ts, which drives all six roles against the stock and purchasing routes.
 */
const grantOf = (slug: SystemRoleSlug, resource: string, action: string) =>
  DEFAULT_ROLE_GRANTS[slug].find((g) => g.resource === resource && g.action === action) ?? null;

describe('accountant reads inventory and purchasing', () => {
  it('grants the accountant read on both capabilities, at full scope', () => {
    expect(grantOf('accountant', 'inventory', 'read')).toEqual({ resource: 'inventory', action: 'read', scope: 'all' });
    expect(grantOf('accountant', 'procurement', 'read')).toEqual({ resource: 'procurement', action: 'read', scope: 'all' });
  });

  it('refuses the accountant every write on both capabilities', () => {
    expect(grantOf('accountant', 'inventory', 'prepare')).toBeNull();
    expect(grantOf('accountant', 'procurement', 'prepare')).toBeNull();
    // and nothing else on those resources was granted to it either
    for (const resource of ['inventory', 'procurement']) {
      expect(DEFAULT_ROLE_GRANTS.accountant.filter((g) => g.resource === resource)).toHaveLength(1);
    }
  });

  it('leaves the other roles and the other capabilities where they were', () => {
    for (const slug of SYSTEM_ROLE_SLUGS) {
      expect(grantOf(slug, 'inventory', 'prepare') !== null).toBe(slug === 'owner' || slug === 'admin');
      expect(grantOf(slug, 'procurement', 'prepare') !== null).toBe(slug === 'owner' || slug === 'admin');
    }
    // equipment is not part of the ruling
    expect(SYSTEM_ROLE_SLUGS.filter((slug) => grantOf(slug, 'equipment', 'read') !== null)).toEqual(['owner', 'admin']);
    expect(SYSTEM_ROLE_SLUGS.filter((slug) => grantOf(slug, 'equipment', 'approve') !== null)).toEqual(['owner']);
    // the read did not arrive by widening the accounting book's own grants (078: finance rights are the Owner's)
    expect(SYSTEM_ROLE_SLUGS.filter((slug) => DEFAULT_ROLE_GRANTS[slug].some((g) => g.resource === 'accounting'))).toEqual(['owner']);
  });

  it('keeps the two capabilities in their own modules, so a plan can withhold them without hiding the read', () => {
    expect(moduleOf('inventory', 'read')).toBe('core.inventory');
    expect(moduleOf('procurement', 'read')).toBe('core.procurement');
  });

  it('ships the grant to clinics that already exist, and only that grant', () => {
    const dir = path.join(__dirname, '../../prisma/migrations');
    const folder = fs.readdirSync(dir).find((f) => f.endsWith('_accountant_reads_inventory_and_purchasing'));
    expect(folder).toBeDefined();
    const sql = fs.readFileSync(path.join(dir, folder!, 'migration.sql'), 'utf8');
    const grants = [...sql.matchAll(/\('(inventory|procurement)',\s*'(read|prepare)'\)/g)].map((m) => `${m[1]}:${m[2]}`);
    expect(grants).toEqual(['inventory:read', 'procurement:read']);
    expect(sql).toMatch(/"slug"\s*=\s*'accountant'/);
    expect(sql).toMatch(/ON CONFLICT \("role_id", "permission_id"\) DO NOTHING/);
    expect(sql).not.toMatch(/DELETE|UPDATE/i);
  });
});
