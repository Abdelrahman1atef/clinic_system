import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, createUserWithRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { createClinic } from '../setup/identity';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedBranchServices } from '../../src/modules/service/service.service';
import { servicesReviewed } from '../../src/modules/onboarding/onboarding.service';
import { DEFAULT_SERVICES } from '../../src/modules/service/service.seed';

/**
 * 031 (MVP v1.26 §26 G22–G23; contracts/clinic-api.md *Onboarding*) and 049 (MVP v1.47 §5 SR1, SR7): the *Finish setup* list of
 * every clinic — required steps (a provider, each provider's consultation fees, the billing settings confirmed, working hours in
 * every branch) then the recommended ones — computed from the clinic's own data, never ticked by hand. §5 SR10 (2026-10-29): what a
 * branch or a member added later still needs — a doctor working in every branch, rooms, a price list, an invitation not accepted,
 * a Doctor-role member not marked as a provider — with the hidden card coming back for it.
 */
const API = '/api/v1/onboarding';

interface Item {
  key: string;
  required: boolean;
  done: boolean;
  path: string;
  blocks: string[];
  missing: { kind: string; id: string; invited?: boolean; fees?: string[]; reason?: string }[];
}

const REQUIRED = ['provider', 'consultation_fees', 'billing', 'hours', 'branch_providers'];
// 054 (MVP v1.54 §5): `follow_up_policy` (replaces 052's `free_follow_ups`) — recommended, done once the owner saved the policy card.
// 079 (#132): `accounting_book` — recommended, done once the book is activated (a draft book still refuses every invoice).
const RECOMMENDED = ['profile', 'follow_up_policy', 'rooms', 'services', 'staff', 'messaging', 'first_patient', 'first_appointment', 'accounting_book'];

describe('onboarding checklist — the Finish setup list', () => {
  let ctx: SeededContext;
  let token: string;
  let invitedId: string;
  let providerId: string;

  const read = async (as?: string) => {
    const res = await request(app).get(API).set(bearer(as ?? token));
    expect(res.status).toBe(200);
    const items = res.body.data.items as Item[];
    const byKey = new Map(items.map((i) => [i.key, i]));
    return { body: res.body.data, items, item: (key: string) => byKey.get(key) as Item };
  };
  const put = (url: string, body: Record<string, unknown>) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    // A clinic as the product makes it (§5 SR2): no default fee chosen, billing settings not confirmed — and made from the
    // console (no `signup_at`): 049 lists the steps for every clinic, not only self-service sign-ups.
    ctx = await seedOrgBranchAdmin({ setup: false });
    await seedBranchServices(ctx.branchId, ctx.organizationId);
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('is listed for a clinic made without sign-up: the required steps first, each with its screen and what it holds back', async () => {
    const { body, items, item } = await read();
    expect(body).toMatchObject({ ready: false, hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null });
    expect(items.map((i) => i.key)).toEqual([...REQUIRED, ...RECOMMENDED]);
    expect(items.filter((i) => i.required).map((i) => i.key)).toEqual(REQUIRED);
    expect(item('provider')).toMatchObject({ done: false, path: '/admin/users', blocks: ['booking', 'visits'], missing: [] });
    expect(item('billing')).toMatchObject({ done: false, path: '/admin/billing', blocks: ['issue_invoice'] });
    expect(item('consultation_fees')).toMatchObject({ path: '/admin/billing', blocks: ['check_in', 'walk_in', 'visit_invoice'] });
    expect(item('hours')).toMatchObject({ done: false, path: '/admin/branch', missing: [{ kind: 'branch', id: ctx.branchId, name: 'Main' }] });
    // No provider at all: the `provider` step says it — the branches are not listed a second time.
    expect(item('branch_providers')).toMatchObject({ done: true, path: '/admin/users', blocks: ['booking', 'visits'], missing: [] });
    expect(RECOMMENDED.every((key) => !item(key).done && item(key).blocks.length === 0)).toBe(true);
    expect(item('messaging')).toMatchObject({ required: false, path: '/admin/communication' });
  });

  it('refuses to hide while a required step is open', async () => {
    const res = await request(app).post(`${API}/hide`).set(bearer(token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.onboarding_incomplete'));
  });

  it('is for Organization Read holders only — a receptionist cannot fix it', async () => {
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    expect((await request(app).get(API).set(bearer(receptionist.token))).status).toBe(403);
    expect((await request(app).post(`${API}/hide`).set(bearer(receptionist.token)).send({})).status).toBe(403);
  });

  it('lists each provider — an invited one too — with the fees not set, until their own fee or a clinic default covers them', async () => {
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    invitedId = (
      await prisma.user.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'invited-dr@test.clinic', password_hash: '!invited',
          first_name: 'Invited', last_name: 'Doctor', is_provider: true, status: 'invited',
        },
      })
    ).id;
    let { item } = await read();
    expect(item('provider').done).toBe(true);
    expect(item('consultation_fees').done).toBe(false);
    expect(item('consultation_fees').missing).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'provider', id: ctx.userId, invited: false, fees: ['new_consultation', 'follow_up'] }),
        expect.objectContaining({ kind: 'provider', id: invitedId, invited: true, fees: ['new_consultation', 'follow_up'] }),
      ])
    );

    // The Owner's own new-consultation fee; the follow-up still falls back to a default that is not set.
    expect((await put(`users/${ctx.userId}/fees`, { new_consultation_fee: 150 })).status).toBe(200);
    ({ item } = await read());
    expect(item('consultation_fees').missing.find((m) => m.id === ctx.userId)?.fees).toEqual(['follow_up']);

    // A clinic default of 0 is a choice (free follow-ups): it covers both; the invited doctor still lacks a new-consultation fee.
    expect((await put('billing-settings', { default_follow_up_fee: 0 })).status).toBe(200);
    ({ item } = await read());
    expect(item('consultation_fees').missing.map((m) => [m.id, m.fees])).toEqual([[invitedId, ['new_consultation']]]);

    expect((await put('billing-settings', { default_new_consultation_fee: 100 })).status).toBe(200);
    ({ item } = await read());
    expect(item('consultation_fees')).toMatchObject({ done: true, missing: [] });
  });

  it('ticks billing from the first save of Billing settings (`billing_confirmed_at`), not from the audit trail', async () => {
    expect((await read()).item('billing').done).toBe(true);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { billing_confirmed_at: null } });
    expect((await read()).item('billing').done).toBe(false);
    expect((await put('billing-settings', {})).status).toBe(200);
    expect((await read()).item('billing').done).toBe(true);
  });

  it('asks for working hours in every active branch, naming the ones without', async () => {
    await seedBranchCalendar(ctx);
    expect((await read()).item('hours')).toMatchObject({ done: true, missing: [] });
    const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', name_ar: 'الشمال', code: 'NOR' } });
    expect((await read()).item('hours')).toMatchObject({ done: false, missing: [{ kind: 'branch', id: north.id, name: 'North', name_ar: 'الشمال' }] });
    await prisma.workingHours.create({ data: { branch_id: north.id, day_of_week: 0, start_time: '09:00', end_time: '17:00' } });
    expect((await read()).item('hours').done).toBe(true);
    // The Owner treats patients and works in every branch (`branches:access_all`): North has its doctor.
    expect((await read()).item('branch_providers')).toMatchObject({ done: true, missing: [] });
    // A branch closed again leaves every list.
    await prisma.branch.update({ where: { id: north.id }, data: { status: 'inactive' } });
  });

  it('ticks the recommended steps from the clinic data and records the first appointment once', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { signup_at: new Date(Date.now() - 12 * 60 * 1000), tax_id: '300000000000003' } });
    const consultation = await prisma.service.findFirstOrThrow({ where: { branch_id: ctx.branchId, name: 'Consultation' } });
    expect((await put(`services/${consultation.id}`, { default_price: 150 })).status).toBe(200);
    let { item } = await read();
    // SR10: the doctor invited earlier has not joined yet — the team step names them until they do.
    expect(item('staff')).toMatchObject({ done: false, missing: [expect.objectContaining({ kind: 'member', id: invitedId, reason: 'invited' })] });
    await prisma.user.update({ where: { id: invitedId }, data: { status: 'active' } });
    ({ item } = await read());
    expect([item('profile').done, item('rooms').done, item('services').done, item('staff').done, item('first_patient').done]).toEqual([true, true, true, true, true]);
    expect([item('first_appointment').done, item('messaging').done]).toEqual([false, false]);

    const provider = await seedProvider(app, ctx);
    providerId = provider.id;
    const patient = await prisma.patient.findFirstOrThrow({ where: { branch_id: ctx.branchId } });
    const date = nextDate(0);
    const book = (start_time: string) => request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patient.id, provider_id: provider.id, date, start_time });
    expect((await book('09:00')).status).toBe(201);
    const first = await read();
    ({ item } = first);
    expect(item('first_appointment').done).toBe(true);
    expect(first.body.first_appointment_at).not.toBeNull();
    expect(first.body.minutes_to_first_appointment).toBeGreaterThanOrEqual(11);
    expect(first.body.minutes_to_first_appointment).toBeLessThanOrEqual(13);

    expect((await book('10:00')).status).toBe(201);
    expect((await read()).body.first_appointment_at).toBe(first.body.first_appointment_at);
  });

  // 054 (MVP v1.54 §5, FR-007, owner decision 2026-10-30): every owner chooses the follow-up policy in one card — recommended,
  // never blocking; the first save of the window / allowance stamps it, a later save keeps the stamp.
  it('asks the owner to set the follow-up policy, done once saved (Billing settings → Follow-up policy)', async () => {
    const { item, body } = await read();
    expect(item('follow_up_policy')).toMatchObject({ required: false, done: false, path: '/admin/billing#follow-up-policy', blocks: [] });
    expect(body.items.some((i: { key: string }) => i.key === 'free_follow_ups')).toBe(false);
    expect((await put(`organizations/${ctx.organizationId}`, { follow_up_window_days: 30, free_follow_ups: 2 })).status).toBe(200);
    const after = await read();
    expect(after.item('follow_up_policy').done).toBe(true);
    expect(after.body.ready).toBe(body.ready);
    const stamp = (await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).follow_up_policy_confirmed_at;
    expect(stamp).not.toBeNull();
    expect((await put(`organizations/${ctx.organizationId}`, { free_follow_ups: 3 })).status).toBe(200);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).follow_up_policy_confirmed_at).toEqual(stamp);
  });

  it('is ready once the required steps are done (messaging stays optional), hides, and comes back when a required step is undone', async () => {
    expect((await read()).body.ready).toBe(true);
    const res = await request(app).post(`${API}/hide`).set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ hidden: true });
    expect((await read()).body.hidden).toBe(true);
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'organization', description: 'onboarding_hidden' });

    // A default fee no longer chosen (as on an upgraded clinic, §5 SR9): the providers relying on it are listed again.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: null } });
    try {
      const { body, item } = await read();
      expect(body).toMatchObject({ ready: false, hidden: false });
      expect(item('consultation_fees').missing.map((m) => m.id)).toEqual(expect.arrayContaining([invitedId]));
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 100 } });
    }
    expect((await read()).body).toMatchObject({ ready: true, hidden: true });
  });

  it('lists what a branch added later needs — a doctor working there (required), rooms, a price list — and brings the hidden card back', async () => {
    expect((await read()).body).toMatchObject({ ready: true, hidden: true });
    const south = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'South', name_ar: 'الجنوب', code: 'SOU' } });
    await prisma.workingHours.create({ data: { branch_id: south.id, day_of_week: 0, start_time: '09:00', end_time: '17:00' } });
    // The Owner (every branch) no longer treats patients: the doctors left work in Main only.
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: false } });
    try {
      let { body, item } = await read();
      expect(body).toMatchObject({ ready: false, hidden: false });
      expect(item('branch_providers')).toMatchObject({ done: false, missing: [{ kind: 'branch', id: south.id, name: 'South', name_ar: 'الجنوب' }] });
      expect(item('rooms')).toMatchObject({ done: false, missing: [expect.objectContaining({ kind: 'branch', id: south.id })] });
      expect(item('services')).toMatchObject({ done: false, missing: [expect.objectContaining({ kind: 'branch', id: south.id })] });

      // Assigned to South (§6 rule 35): ready again — but the card stays while the new branch lacks rooms and services.
      await prisma.userBranch.create({ data: { organization_id: ctx.organizationId, user_id: providerId, branch_id: south.id } });
      ({ body, item } = await read());
      expect(item('branch_providers')).toMatchObject({ done: true, missing: [] });
      expect(body).toMatchObject({ ready: true, hidden: false });

      await prisma.room.create({ data: { branch_id: south.id, name: 'Chair 1' } });
      await seedBranchServices(south.id, ctx.organizationId);
      ({ body, item } = await read());
      expect([item('rooms').done, item('services').done]).toEqual([true, true]);
      expect(body).toMatchObject({ ready: true, hidden: true });
    } finally {
      await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    }
  });

  it('lists a member invited later until they join, and a Doctor-role member not marked as a provider; *Hide* dismisses them again', async () => {
    const late = await prisma.user.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'late-invite@test.clinic', password_hash: '!invited', first_name: 'Late', last_name: 'Invite', status: 'invited' },
    });
    let { body, item } = await read();
    expect(body).toMatchObject({ ready: true, hidden: false });
    expect(item('staff')).toMatchObject({ done: false, missing: [expect.objectContaining({ kind: 'member', id: late.id, reason: 'invited' })] });
    await prisma.user.update({ where: { id: late.id }, data: { status: 'active' } });
    expect((await read()).body.hidden).toBe(true);

    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    ({ body, item } = await read());
    expect(body).toMatchObject({ ready: true, hidden: false });
    expect(item('staff').missing).toEqual([expect.objectContaining({ kind: 'member', id: doctor.userId, reason: 'not_provider' })]);

    // Hidden again: what was listed then no longer brings the card back.
    expect((await request(app).post(`${API}/hide`).set(bearer(token)).send({})).status).toBe(200);
    ({ body, item } = await read());
    expect(body).toMatchObject({ ready: true, hidden: true });
    expect(item('staff').done).toBe(false);
    await prisma.user.update({ where: { id: doctor.userId }, data: { is_provider: true } });
    expect((await read()).item('staff')).toMatchObject({ done: true, missing: [] });
  });

  it('leaves out the fee and billing steps in a clinic without the billing module', async () => {
    await prisma.tenantFeatureOverride.create({
      data: { organization_id: ctx.organizationId, key: 'core.billing', enabled: false, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
    });
    await entitlementService.bust(ctx.organizationId);
    try {
      expect((await read()).items.map((i) => i.key)).toEqual(['provider', 'hours', 'branch_providers', ...RECOMMENDED]);
    } finally {
      await prisma.tenantFeatureOverride.deleteMany({ where: { organization_id: ctx.organizationId, key: 'core.billing' } });
      await entitlementService.bust(ctx.organizationId);
    }
  });

  it('answers each clinic about its own providers and branches only (two organisations)', async () => {
    const other = await createClinic('Second Onboarding');
    await prisma.user.create({
      data: {
        organization_id: other.organizationId, branch_id: other.branchId, email: 'owner@second-onboarding.test', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Second', last_name: 'Owner', is_provider: true, user_roles: { create: [{ role_id: other.roles.owner }] },
      },
    });
    const theirs = await read(await loginAs(app, 'owner@second-onboarding.test'));
    expect(theirs.item('hours').missing.map((m) => m.id)).toEqual([other.branchId]);
    expect(theirs.item('consultation_fees')).toMatchObject({ done: true, missing: [] });
    expect((await read()).item('hours').missing.map((m) => m.id)).not.toContain(other.branchId);
  });

  it('counts only a clinic-owned service as reviewed', () => {
    expect(servicesReviewed(DEFAULT_SERVICES.map((s) => ({ name: s.name, default_price: String(s.default_price) })))).toBe(false);
    expect(servicesReviewed([{ name: 'Consultation', default_price: '120.00' }])).toBe(true);
    expect(servicesReviewed([{ name: 'Whitening', default_price: '100.00' }])).toBe(true);
  });
});
