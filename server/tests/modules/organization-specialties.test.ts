import { prisma, resetDb, disconnectDb } from '../setup/db';
import { createOrganization } from '../../src/modules/organization/organization.service';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { runAsOrganization } from '../../src/shared/request-context';

/**
 * Live walk 2026-10-20 (MVP §25 P32, §26): a dental clinic made by `createOrganization` — the production bootstrap CLI
 * (`dist/cli/bootstrap.js`) and the demo clinic — got no specialty, so its dental chart and periodontal chart were
 * read-only ("not part of your clinic plan") although its plan includes them. Only the console's provisioning gave
 * Dentistry. The suite's own trigger (tests/setup/db.ts) hands every inserted organisation Dentistry, which hid it —
 * this file drops that trigger.
 */
describe('a clinic created by the organisation service gets its default specialty', () => {
  beforeAll(async () => {
    await resetDb();
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_give_dentistry ON "organizations"`);
  });
  afterAll(async () => {
    // The next file's resetDb puts the trigger back.
    await disconnectDb();
  });

  it('gives a dental clinic Dentistry, so its dental chart can be written', async () => {
    const created = await createOrganization({ name: 'Bootstrap Dental', currency: 'EGP', country: 'EG' });
    const rows = await prisma.organizationSpecialty.findMany({ where: { organization_id: created.id }, include: { specialty: true } });
    expect(rows.map((r) => [r.specialty.slug, r.is_primary])).toEqual([['dentistry', true]]);
    expect(await runAsOrganization(created.id, () => entitlementService.hasModule(created.id, 'dental.chart'))).toBe(true);
  });
});
