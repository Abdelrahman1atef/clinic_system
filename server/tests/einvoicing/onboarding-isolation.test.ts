import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { INITIAL_PIH, sandboxZatcaGateway } from '../../src/shared/einvoicing';
import { apiOf, TAX } from './fixtures';

/**
 * 063 T058 (planner review point 5): the compliance-check documents are signed with the compliance certificate, use their own counter and chain, and leave the
 * unit's production chain (last number, last hash) and the document table untouched.
 */
describe('clinic e-invoicing: compliance checks stay out of the production chain (063)', () => {
  let ctx: CycleContext;
  const api = apiOf(app);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('signs with the compliance certificate, counts from 1 on its own, and changes nothing of the production chain', async () => {
    await api('put', ctx.ownerToken, 'einvoicing/settings', TAX);
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/start');
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-csid', { otp: '123456' });
    const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    const submitted: { xml: string; certificate: string }[] = [];
    const real = sandboxZatcaGateway.submitComplianceDocument.bind(sandboxZatcaGateway);
    const spy = jest.spyOn(sandboxZatcaGateway, 'submitComplianceDocument').mockImplementation(async (xml, hash, uuid, creds) => {
      submitted.push({ xml, certificate: creds.certificatePem });
      return real(xml, hash, uuid, creds);
    });
    try {
      const checks = await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-checks');
      expect(checks.body.data.passed).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(submitted).toHaveLength(3);
    for (const s of submitted) expect(s.certificate.replace(/\s/g, '')).toBe(unit.compliance_certificate!.replace(/\s/g, ''));
    // their own counter: 1, 2, 3 - and the first previous hash is the initial one
    submitted.forEach((s, i) => expect(s.xml).toContain(`<cbc:ID>ICV</cbc:ID><cbc:UUID>${i + 1}</cbc:UUID>`));
    expect(submitted[0].xml).toContain(INITIAL_PIH);
    const after = await prisma.eInvoiceUnit.findUniqueOrThrow({ where: { id: unit.id } });
    expect(after.last_icv).toBe(0n);
    expect(after.last_hash).toBe(INITIAL_PIH);
    expect(await prisma.eInvoiceDocument.count()).toBe(0);
  });
});
