import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 049 (MVP v1.47 §5 SR2–SR3, §12 rule 12): "not set" is not 0 in *Billing settings*. A new clinic's default fees are `null` (not
 * chosen) and its settings unconfirmed; the first save — a confirming one too — stamps `billing_confirmed_at` in that save's audit
 * entry; later saves keep it; a chosen default (0 = free) can be changed but never cleared back to "not set".
 */
describe('billing settings: chosen fees and the first confirmation (§5 SR2–SR3)', () => {
  let ctx: SeededContext;
  let token: string;

  const get = () => request(app).get('/api/v1/billing-settings').set(bearer(token));
  const put = (body: Record<string, unknown>) => request(app).put('/api/v1/billing-settings').set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin({ setup: false });
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('reads a new clinic\'s default fees as not set (null) and its settings as unconfirmed', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ default_new_consultation_fee: null, default_follow_up_fee: null, billing_confirmed_at: null });
  });

  it('stamps the first save — even one that changes nothing — and records it in that save\'s audit entry', async () => {
    const res = await put({});
    expect(res.status).toBe(200);
    const confirmed = res.body.data.billing_confirmed_at as string;
    expect(confirmed).toEqual(expect.any(String));
    expect(res.body.data).toMatchObject({ default_new_consultation_fee: null, default_follow_up_fee: null });
    const row = await waitForAudit({ entity_type: 'billing_settings', entity_id: ctx.organizationId });
    expect(row.changes).toMatchObject({ billing_confirmed_at: { before: null, after: confirmed } });
    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(stored.billing_confirmed_at?.toISOString()).toBe(confirmed);
  });

  it('keeps the confirmation on later saves', async () => {
    const before = (await get()).body.data.billing_confirmed_at as string;
    const res = await put({ vat_rate: 5 });
    expect(res.status).toBe(200);
    expect(res.body.data.billing_confirmed_at).toBe(before);
  });

  it('takes 0 as a chosen fee (free) and never clears a chosen fee back to not set', async () => {
    const chosen = await put({ default_new_consultation_fee: 0, default_follow_up_fee: '25' });
    expect(chosen.body.data).toMatchObject({ default_new_consultation_fee: '0.00', default_follow_up_fee: '25.00' });
    const emptied = await put({ default_new_consultation_fee: null, default_follow_up_fee: null });
    expect(emptied.status).toBe(200);
    expect(emptied.body.data).toMatchObject({ default_new_consultation_fee: '0.00', default_follow_up_fee: '25.00' });
    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(stored.default_new_consultation_fee?.toString()).toBe('0');
  });

  it('lists invited providers with the active ones, so their fees can be chosen before they join (§5 SR1)', async () => {
    const invited = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'invited-doctor@test.clinic', password_hash: '!invited',
        first_name: 'Invited', last_name: 'Doctor', is_provider: true, status: 'invited',
      },
    });
    const res = await get();
    expect((res.body.data.providers as { id: string }[]).map((p) => p.id)).toContain(invited.id);
  });
});
