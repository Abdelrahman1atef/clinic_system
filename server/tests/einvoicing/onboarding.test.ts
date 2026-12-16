import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setSandboxFailure } from '../../src/shared/einvoicing';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 063 US1 (MVP v1.63 §12 rule 43; spec FR-001..FR-006): the Owner connects the clinic to ZATCA in the sandbox - tax details before any gateway
 * call, one-time code -> compliance certificate -> checks -> production certificate, every step retryable, and no key or secret in any answer.
 */
describe('clinic e-invoicing onboarding (063)', () => {
  let ctx: SeededContext;
  let owner: string;
  let accountant: string;
  let receptionist: string;

  const TAX = {
    vat_number: '399999999900003',
    legal_name: 'عيادة الاختبار',
    legal_name_en: 'Test Clinic',
    address_building: '1234',
    address_street: 'King Fahd Road',
    address_district: 'Olaya',
    address_city: 'Riyadh',
    address_postal: '12345',
  };
  const call = (method: 'get' | 'post' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/einvoicing/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };

  beforeAll(async () => {
    await startAudit();
  });
  beforeEach(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    accountant = (await createUserWithRoles(app, ctx, ['accountant'])).token;
    receptionist = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
  });
  afterEach(() => setSandboxFailure('none'));
  afterAll(async () => {
    await disconnectDb();
  });

  it('validates tax details before anything else', async () => {
    const bad = await call('put', owner, 'settings', { vat_number: '12345' });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain('vat_number');
    const start = await call('post', owner, 'onboarding/start');
    expect(start.status).toBe(422);
    expect(start.body.error.fields).toEqual(expect.arrayContaining(['vat_number', 'legal_name', 'address_city']));
  });

  it('refuses a clinic name that cannot fit the QR code, and accepts the longest one that does (review finding: 422, never a 500 at issue)', async () => {
    const tooLong = await call('put', owner, 'settings', { legal_name: 'ع'.repeat(80) }); // 160 bytes
    expect(tooLong.status).toBe(400);
    expect(JSON.stringify(tooLong.body)).toContain('legal_name');
    const longest = await call('put', owner, 'settings', { legal_name: 'ع'.repeat(75) }); // 150 bytes
    expect(longest.status).toBe(200);
    await call('put', owner, 'settings', { legal_name: 'عيادة الاختبار' });
  });

  it('only the Owner manages; the Accountant reads the status; the receptionist is refused', async () => {
    expect((await call('put', accountant, 'settings', TAX)).status).toBe(403);
    expect((await call('post', accountant, 'onboarding/start')).status).toBe(403);
    expect((await call('get', accountant, 'status')).status).toBe(200);
    expect((await call('get', receptionist, 'status')).status).toBe(403);
    expect((await call('put', owner, 'settings', TAX)).status).toBe(200);
  });

  it('goes from tax details to an onboarded unit and never returns key material', async () => {
    expect((await call('put', owner, 'settings', TAX)).status).toBe(200);
    const started = await call('post', owner, 'onboarding/start');
    expect(started.status).toBe(201);
    expect(JSON.stringify(started.body)).not.toMatch(/PRIVATE KEY|private_key|csr|secret/i);

    const row = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    expect(JSON.stringify(row.private_key_box)).not.toContain('PRIVATE KEY');
    expect(row.status).toBe('registered');

    const wrong = await call('post', owner, 'onboarding/compliance-csid', { otp: '999999' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.message).toBeDefined();
    const expired = await call('post', owner, 'onboarding/compliance-csid', { otp: '000000' });
    expect(expired.status).toBe(422);
    // the step is retryable: nothing changed
    expect((await prisma.eInvoiceUnit.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('registered');

    // the compliance checks cannot run before the compliance certificate
    expect((await call('post', owner, 'onboarding/compliance-checks')).status).toBe(409);

    const csid = await call('post', owner, 'onboarding/compliance-csid', { otp: '123456' });
    expect(csid.status).toBe(200);
    expect(JSON.stringify(csid.body)).not.toMatch(/BEGIN|secret/i);

    const checks = await call('post', owner, 'onboarding/compliance-checks');
    expect(checks.status).toBe(200);
    expect(checks.body.data.passed).toBe(true);

    const production = await call('post', owner, 'onboarding/production-csid');
    expect(production.status).toBe(200);
    const status = await call('get', accountant, 'status');
    expect(status.body.data.unit.status).toBe('onboarded');
    expect(status.body.data.certificate.days_left).toBeGreaterThan(300);
    expect(JSON.stringify(status.body)).not.toMatch(/BEGIN|private_key|_box|csr/i);
  });

  it('an unreachable gateway changes nothing and answers 503', async () => {
    await call('put', owner, 'settings', TAX);
    await call('post', owner, 'onboarding/start');
    setSandboxFailure('unavailable');
    const res = await call('post', owner, 'onboarding/compliance-csid', { otp: '123456' });
    expect(res.status).toBe(503);
    setSandboxFailure('none');
    expect((await call('post', owner, 'onboarding/compliance-csid', { otp: '123456' })).status).toBe(200);
  });

  it('an unreadable certificate is a 422 that names the way out, not a 500 (#57)', async () => {
    await call('put', owner, 'settings', TAX);
    await call('post', owner, 'onboarding/start');
    await call('post', owner, 'onboarding/compliance-csid', { otp: '123456' });
    const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    await prisma.eInvoiceUnit.update({
      where: { id: unit.id },
      data: { compliance_certificate: '-----BEGIN CERTIFICATE-----\nnot a certificate\n-----END CERTIFICATE-----' },
    });

    const res = await call('post', owner, 'onboarding/compliance-checks');
    expect(res.status).toBe(422);
    // the client offers the way forward from `error.fix`, and the action says what the way forward is
    expect(res.body.error).toMatchObject({ action: 'reissue', fix: ['renew_certificate'] });
    // the unit keeps its state, so the repair is revoke then start, not a retry of this step
    expect((await prisma.eInvoiceUnit.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe('compliance');
  });

  it('the switch needs an onboarded, unexpired unit; the unit and the audit trail carry no secret', async () => {
    await call('put', owner, 'settings', TAX);
    expect((await call('put', owner, 'switch', { enabled: true })).status).toBe(409);
    await call('post', owner, 'onboarding/start');
    await call('post', owner, 'onboarding/compliance-csid', { otp: '123456' });
    await call('post', owner, 'onboarding/compliance-checks');
    await call('post', owner, 'onboarding/production-csid');
    expect((await call('put', owner, 'switch', { enabled: true })).status).toBe(200);
    // the environment cannot change while the switch is on
    expect((await call('put', owner, 'settings', { environment: 'simulation' })).status).toBe(409);
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'einvoice', description: 'einvoice.switch' });
    const audit = await prisma.auditLog.findMany({ where: { organization_id: ctx.organizationId, entity_type: 'einvoice' } });
    expect(audit.length).toBeGreaterThan(3);
    expect(JSON.stringify(audit)).not.toMatch(/BEGIN|private_key|secret_box/i);
  });
});
