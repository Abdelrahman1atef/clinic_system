import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { setSandboxFailure } from '../../src/shared/einvoicing';
import { nextPause, runReportTick } from '../../src/modules/clinic-einvoice/clinic-einvoice.report';
import { bustStatus } from '../../src/shared/tenant-status';
import redis from '../../src/config/redis';

/**
 * 063 US3 (MVP v1.63 §12 rule 43; spec FR-017..FR-020): pending documents reach ZATCA in chain order; an outage keeps them pending with growing pauses and
 * never fails the desk; a refusal is `rejected` with ZATCA's words and tells the Owner; notices at 20 h and 24 h once per episode.
 *
 * These cases share one organisation and one Redis, and `runReportTick` sweeps every pending document of the organisation,
 * so a case that ends with a document still `pending` is not finished with it: the next case's tick finds it, and its
 * 20 h/24 h warning fires a notice nobody in that case asked for. Every case here ends with its documents `reported` or
 * `rejected`, and the case that pins the UTC-day boundary asserts the organisation has none left pending, because that
 * is the condition the sweep actually reads.
 */
describe('clinic e-invoicing: the reporting run (063)', () => {
  let ctx: CycleContext;
  let seq = 0;
  const TAX = {
    vat_number: '399999999900003', legal_name: 'عيادة الاختبار', legal_name_en: 'Test Clinic', address_building: '1234', address_street: 'King Fahd Road', address_district: 'Olaya',
    address_city: 'Riyadh', address_postal: '12345',
  };
  const api = (method: 'get' | 'post' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const issueOne = async () => {
    seq += 1;
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-RW-${seq}`, first_name: 'Rep', last_name: `P${seq}`, phone: `+9665000064${String(seq).padStart(2, '0')}`, nationality: 'EG' } });
    const draft = await api('post', ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Filling', unit_price: 100 }] });
    const issued = await api('post', ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(issued.status).toBe(200);
    return (await prisma.eInvoiceDocument.findFirstOrThrow({ where: { invoice_id: draft.body.data.id } })).id;
  };
  const doc = (id: string) => prisma.eInvoiceDocument.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await api('put', ctx.ownerToken, 'einvoicing/settings', TAX);
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/start');
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-csid', { otp: '123456' });
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-checks');
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/production-csid');
    expect((await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: true })).status).toBe(200);
  });
  afterEach(() => setSandboxFailure('none'));
  afterAll(disconnectDb);

  it('the pauses grow: 5 min, 15 min, 1 h, then hourly', () => {
    expect([1, 2, 3, 4, 9].map((n) => nextPause(n) / 60_000)).toEqual([5, 15, 60, 60, 60]);
  });

  it('reports pending documents in chain order and marks them reported', async () => {
    const a = await issueOne();
    const b = await issueOne();
    const result = await runReportTick(new Date());
    expect(result.reported).toBeGreaterThanOrEqual(2);
    expect(await doc(a)).toMatchObject({ status: 'reported', attempts: 1 });
    expect(await doc(b)).toMatchObject({ status: 'reported' });
    expect((await doc(a)).reported_at!.getTime()).toBeLessThanOrEqual((await doc(b)).reported_at!.getTime());
    expect(await prisma.eInvoiceAttempt.count({ where: { document_id: a, outcome: 'accepted' } })).toBe(1);
  });

  it('an unavailable gateway keeps the document pending with a growing pause - and never fails the desk', async () => {
    setSandboxFailure('unavailable');
    const id = await issueOne(); // the issue itself does not call ZATCA, so a down gateway never blocks it
    const now = new Date();
    await runReportTick(now);
    const first = await doc(id);
    expect(first).toMatchObject({ status: 'pending', attempts: 1 });
    expect(first.next_attempt_at!.getTime() - now.getTime()).toBe(5 * 60_000);
    // not due yet: a run a minute later does nothing
    await runReportTick(new Date(now.getTime() + 60_000));
    expect((await doc(id)).attempts).toBe(1);
    // due: the second attempt waits 15 minutes
    const later = new Date(now.getTime() + 6 * 60_000);
    await runReportTick(later);
    const second = await doc(id);
    expect(second.attempts).toBe(2);
    expect(second.next_attempt_at!.getTime() - later.getTime()).toBe(15 * 60_000);
    // the gateway returns: the document is delivered, never dropped
    setSandboxFailure('none');
    await runReportTick(new Date(later.getTime() + 16 * 60_000));
    expect((await doc(id)).status).toBe('reported');
  });

  it('a refusal marks the document rejected with the reason and tells the Owner', async () => {
    setSandboxFailure('reject');
    const id = await issueOne();
    const result = await runReportTick(new Date());
    expect(result.rejected).toBeGreaterThanOrEqual(1);
    const rejected = await doc(id);
    expect(rejected.status).toBe('rejected');
    expect(rejected.next_attempt_at).toBeNull();
    const owner = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, user_roles: { some: { role: { slug: 'owner' } } } } });
    const notice = await prisma.notification.findFirst({ where: { user_id: owner.id, title_key: 'notification.einvoice_rejected.title' } });
    expect(notice).not.toBeNull();
    // a second run does not report it again
    setSandboxFailure('none');
    await runReportTick(new Date());
    expect((await doc(id)).status).toBe('rejected');
  });

  it('refused credentials reject nothing: the documents stay pending, the unit stops, and the Owner is told once a day', async () => {
    const first = await issueOne();
    const second = await issueOne();
    setSandboxFailure('unauthorized');
    // Pinned, not the wall clock: the claim key for this notice is the UTC day of the tick
    // (`clinic-einvoice.report.ts:68`), so with `new Date()` a +10 minute tick that crosses UTC midnight is a new day and
    // the second notice is the code being right. The rows `issueOne()` wrote carry the real time, so they move onto the
    // pinned instant here and `+10`/`+30` below mean what the comments say at any hour the suite runs.
    const now = new Date(Date.UTC(2026, 0, 5, 9, 0, 0));
    await prisma.eInvoiceDocument.updateMany({
      where: { organization_id: ctx.organizationId },
      data: { first_pending_at: now, next_attempt_at: now },
    });
    const result = await runReportTick(now);
    expect(result.rejected).toBe(0);
    expect(result.postponed).toBeGreaterThanOrEqual(1);
    for (const id of [first, second]) {
      const d = await doc(id);
      expect(d.status).toBe('pending');
      expect(d.next_attempt_at).not.toBeNull();
    }
    // the second document of the unit was not even tried after the first was refused
    expect((await doc(second)).attempts).toBe(0);
    const owner = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, user_roles: { some: { role: { slug: 'owner' } } } } });
    const notices = () => prisma.notification.count({ where: { user_id: owner.id, title_key: 'notification.einvoice_certificate_refused.title' } });
    expect(await notices()).toBe(1);
    // a later run the same day does not tell again; once the credentials work, the documents are reported in chain order
    await runReportTick(new Date(now.getTime() + 10 * 60_000));
    expect(await notices()).toBe(1);
    setSandboxFailure('none');
    // the second refusal at +10 min moved the next attempt to +25 min, so +30 min is when both are due again
    await runReportTick(new Date(now.getTime() + 30 * 60_000));
    expect((await doc(first)).status).toBe('reported');
    expect((await doc(second)).status).toBe('reported');
  });

  it('tells the Owner again when the UTC day turns, because the claim key is the UTC day', async () => {
    // The behaviour above, pinned where it shows: 23:55 UTC is a refusal, and the +30 minute tick is 00:25 UTC the next
    // day, so the claim key is new and the Owner is told a second time within half an hour. Recorded as a test rather
    // than left to be discovered by a red run at midnight - whether "once a day" should follow the clinic's local day
    // instead of UTC is a product decision, filed separately.
    const id = await issueOne();
    setSandboxFailure('unauthorized');
    // 2026-01-06, deliberately not the 2026-01-05 the test above pins: the claim key carries the UTC day, so the same day
    // would still be claimed for this unit and `NX` would refuse the notice, which is the opposite of what this case is
    // here to show. Do not tidy the date back to match the test above it.
    const late = new Date(Date.UTC(2026, 0, 6, 23, 55, 0));
    await prisma.eInvoiceDocument.updateMany({
      where: { organization_id: ctx.organizationId },
      data: { first_pending_at: late, next_attempt_at: late },
    });
    const owner = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, user_roles: { some: { role: { slug: 'owner' } } } } });
    const notices = () => prisma.notification.count({ where: { user_id: owner.id, title_key: 'notification.einvoice_certificate_refused.title' } });
    // Independent of the test above, which leaves its own notice and its own claim behind: the claim for this day is
    // cleared by name so this case cannot pass or fail on another test's Redis state.
    await redis.del(`einvoice:notice:${ctx.organizationId}:certificate_refused:${(await doc(id)).unit_id}:2026-01-06`);
    const before = await notices();
    await runReportTick(late);
    expect(await notices()).toBe(before + 1);
    await runReportTick(new Date(late.getTime() + 30 * 60_000));
    expect(await notices()).toBe(before + 2);
    expect((await doc(id)).status).toBe('pending');
    // Settle the document before the case ends. Left pending and eleven months old by the wall clock, it would be found by
    // the next case's organisation-wide tick and warned about at 24 h, firing a notice that case never asked for.
    setSandboxFailure('none');
    await runReportTick(new Date(late.getTime() + 60 * 60_000));
    expect((await doc(id)).status).toBe('reported');
    expect(await prisma.eInvoiceDocument.count({ where: { organization_id: ctx.organizationId, status: 'pending' } })).toBe(0);
  });

  it('warns at 20 h and at 24 h of waiting, once each', async () => {
    setSandboxFailure('unavailable');
    const id = await issueOne();
    const issued = (await doc(id)).first_pending_at;
    const at = (hours: number) => new Date(issued.getTime() + hours * 3_600_000);
    const owner = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId, user_roles: { some: { role: { slug: 'owner' } } } } });
    const count = (key: string) => prisma.notification.count({ where: { user_id: owner.id, title_key: `notification.${key}.title` } });
    const nearBefore = await count('einvoice_deadline_near');
    const lateBefore = await count('einvoice_deadline_passed');

    await runReportTick(at(21));
    await runReportTick(at(21.5));
    expect(await count('einvoice_deadline_near')).toBe(nearBefore + 1);
    expect((await doc(id)).warned_20h_at).not.toBeNull();

    await runReportTick(at(25));
    await runReportTick(at(26));
    expect(await count('einvoice_deadline_passed')).toBe(lateBefore + 1);
    expect(await count('einvoice_deadline_near')).toBe(nearBefore + 1);
    expect((await doc(id)).status).toBe('pending'); // never dropped, even after the deadline
    // the gateway returns: it is delivered, late but delivered - and it no longer holds the unit back for the tests that follow (chain order)
    setSandboxFailure('none');
    await runReportTick(at(28));
    expect((await doc(id)).status).toBe('reported');
  });

  it.each(['suspended', 'cancelled'] as const)('still reports for a %s clinic: the 24-hour deadline is ZATCA\'s, not the subscription\'s', async (status) => {
    const id = await issueOne();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status } });
    await bustStatus(ctx.organizationId);
    try {
      await runReportTick(new Date());
      expect((await doc(id)).status).toBe('reported');
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
      await bustStatus(ctx.organizationId);
    }
  });

  it('a later document never overtakes a paused earlier one: the unit stops at the first document that is not due', async () => {
    const first = await issueOne();
    const second = await issueOne();
    const now = new Date();
    // the first document met an outage earlier and waits; the second was never tried and is due
    await prisma.eInvoiceDocument.update({ where: { id: first }, data: { attempts: 2, next_attempt_at: new Date(now.getTime() + 15 * 60_000) } });
    await runReportTick(now);
    expect((await doc(first)).status).toBe('pending');
    expect((await doc(second)).status).toBe('pending');
    expect((await doc(second)).attempts).toBe(0);
    await runReportTick(new Date(now.getTime() + 16 * 60_000));
    const a = await doc(first);
    const b = await doc(second);
    expect([a.status, b.status]).toEqual(['reported', 'reported']);
    expect(a.reported_at!.getTime()).toBeLessThanOrEqual(b.reported_at!.getTime());
  });

  it('a settled document is never moved again by a late writer', async () => {
    const id = await issueOne();
    await runReportTick(new Date());
    const settled = await doc(id);
    expect(settled.status).toBe('reported');
    const { updateDocument } = await import('../../src/modules/clinic-einvoice/clinic-einvoice.repository');
    const { runAsOrganization } = await import('../../src/shared/request-context');
    const moved = await runAsOrganization(ctx.organizationId, () => updateDocument(id, ctx.organizationId, { status: 'rejected', zatca_message: 'late' }));
    expect(moved.count).toBe(0);
    expect((await doc(id)).status).toBe('reported');
  });

  it('a run that finds the lock taken does nothing', async () => {
    await redis.set('einvoice:tick:lock', 'someone-else', 'EX', 30);
    try {
      expect(await runReportTick(new Date())).toMatchObject({ skipped_locked: true });
    } finally {
      await redis.del('einvoice:tick:lock');
    }
  });
});
