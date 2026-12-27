import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';

/**
 * 079 WP-07 T068-01 (G11, G24; COMM-02): a recurring software right lapses, and comes back without rebuilding anything.
 *
 * The subscription half of COMM-02 is held by `tests/subscriptions/subscription-kinds.test.ts` - a service subscription lapses and the clinic does not
 * move. This file is the grant half: `feature_grants` is where a recurring right lives, `ends_at` is when it lapses, and the sentence it holds is that
 * a right which lapses takes the capability away and nothing else. The clinic's own rows are not touched by the lapse and not rebuilt by the return;
 * the same rows are there, with the same ids, before and after.
 *
 * Grace is deliberately absent. §9.6's diagram has an Active -> Grace -> Expired path, and the frozen master says in as many words that "the exact
 * effects of expiration, refund, revocation, grace and reactivation require explicit policy approval". No such policy exists yet, so there is no grace
 * window here to invent one for: an ended grant is ended, and the day a window is approved it belongs to `findInputs`' `ends_at` filter, in one place.
 */
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-27T12:00:00Z');

const grant = async (
  organizationId: string,
  key: string,
  overrides: Partial<{ kind: string; ends_at: Date | null; superseded_by: string | null; revision: number }> = {}
) =>
  prisma.featureGrant.create({
    data: {
      organization_id: organizationId,
      feature_key: key,
      kind: overrides.kind ?? 'recurring',
      origin: 'order',
      reason: 'bought with a recurring software order',
      ends_at: overrides.ends_at === undefined ? new Date(NOW.getTime() + 30 * DAY) : overrides.ends_at,
      superseded_by: overrides.superseded_by ?? null,
      revision: overrides.revision ?? 1,
    },
  });

describe('079 WP-07 T068-01: a recurring right lapses and comes back', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    // The plan carries patients and nothing else, so the key under test can only come from the grant.
    const plan = await prisma.plan.create({
      data: { code: 'lapse-plan', name: 'Lapse', name_ar: 'انقضاء', module_keys: ['core.patients'] },
    });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: plan.id, status: 'active' } });
  });
  afterEach(() => prisma.featureGrant.deleteMany());
  afterAll(disconnectDb);

  it('takes the capability away when the right ends, and leaves the clinic and its records alone', async () => {
    const patient = await prisma.patient.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_number: 'L-1', first_name: 'Lapse', last_name: 'Case', phone: '+966500000101' },
    });
    const ended = await grant(ctx.organizationId, 'core.inventory', { ends_at: new Date(NOW.getTime() - DAY) });

    const answer = await entitlementService.resolve(ctx.organizationId, 'hosted');
    expect(answer.modules).not.toContain('core.inventory');
    // The right is still on the record - the row is not deleted when it ends, which is what makes the return below a return rather than a new sale.
    expect(await prisma.featureGrant.findUnique({ where: { id: ended.id } })).not.toBeNull();
    // And the clinic's own data is exactly as it was: the lapse is a commercial event, not a data event.
    expect(await prisma.patient.findUnique({ where: { id: patient.id } })).not.toBeNull();
  });

  it('comes back when a new right supersedes the ended one, with nothing rebuilt', async () => {
    const patient = await prisma.patient.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_number: 'L-2', first_name: 'Return', last_name: 'Case', phone: '+966500000102' },
    });
    const ended = await grant(ctx.organizationId, 'core.inventory', { ends_at: new Date(NOW.getTime() - DAY) });
    const before = { patients: await prisma.patient.count({ where: { organization_id: ctx.organizationId } }) };
    expect((await entitlementService.resolve(ctx.organizationId, 'hosted')).modules).not.toContain('core.inventory');

    // The return: a new right supersedes the ended one, which is how this table keeps history. Deleting the old row would lose the answer to "what did
    // this clinic hold, and when".
    //
    // Three statements, in one transaction, because the table allows one live row per capability and scope (`feature_grants_one_live`) and there is no
    // product path that supersedes a grant yet - that is the half of T068-01 this file does not supply. The new row is written superseded, the old row is
    // pointed at it, and only then does the new row go live: at no statement boundary are two rows live, which is what the index is for.
    const renewed = await prisma.$transaction(async (tx) => {
      const row = await tx.featureGrant.create({
        data: {
          organization_id: ctx.organizationId,
          feature_key: 'core.inventory',
          kind: 'recurring',
          origin: 'order',
          reason: 'renewed',
          ends_at: new Date(NOW.getTime() + 30 * DAY),
          revision: 2,
          superseded_by: ended.id,
        },
      });
      await tx.featureGrant.update({ where: { id: ended.id }, data: { superseded_by: row.id } });
      return tx.featureGrant.update({ where: { id: row.id }, data: { superseded_by: null } });
    });

    const answer = await entitlementService.resolve(ctx.organizationId, 'hosted');
    expect(answer.modules).toContain('core.inventory');
    expect(answer.sources['core.inventory'].stage).toBe('grants');
    // Nothing rebuilt: the same patient row, the same id, the same count. Access returned; the clinic's records were never the grant's to rebuild.
    expect(await prisma.patient.findUnique({ where: { id: patient.id } })).not.toBeNull();
    expect(await prisma.patient.count({ where: { organization_id: ctx.organizationId } })).toBe(before.patients);
  });

  it('is untouched by the clock when the right is permanent', async () => {
    // The contrast, and the reason the expiry rule is the grant's own `ends_at` rather than a sweeping "recurring means expiring": a permanent right has
    // no end to pass, and the same instant that ends the recurring one leaves this one live.
    const permanent = await grant(ctx.organizationId, 'core.inventory', { kind: 'permanent', ends_at: null });

    const answer = await entitlementService.resolve(ctx.organizationId, 'hosted');
    expect(answer.modules).toContain('core.inventory');
    expect(await prisma.featureGrant.findUnique({ where: { id: permanent.id } })).toMatchObject({ ends_at: null });
  });
});
