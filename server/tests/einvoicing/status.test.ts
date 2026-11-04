import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { startAudit, waitForAudit } from '../setup/audit';
import { setSandboxFailure } from '../../src/shared/einvoicing';
import { runReportTick } from '../../src/modules/clinic-einvoice/clinic-einvoice.report';
import { apiOf, issueFor, onboard } from './fixtures';

/**
 * 063 US4 (spec FR-023, FR-024): the owner sees where the clinic stands - the counts match the list, the oldest waiting age, the certificate's days left and
 * expiry notices, and the XML download is audited and limited to the roles that read e-invoicing.
 */
describe('clinic e-invoicing: status (063)', () => {
  let ctx: CycleContext;
  const api = apiOf(app);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await startAudit();
    await onboard(app, ctx);
  });
  afterAll(async () => {
    setSandboxFailure('none');
    await disconnectDb();
  });

  it('counts match the list; oldest pending and certificate days are shown', async () => {
    await issueFor(app, ctx);
    await issueFor(app, ctx);
    setSandboxFailure('unavailable');
    await issueFor(app, ctx);
    await runReportTick(new Date());
    setSandboxFailure('none');
    const status = (await api('get', ctx.accountant.token, 'einvoicing/status')).body.data;
    const list = (await api('get', ctx.accountant.token, 'einvoicing/documents')).body.data;
    expect(status.counts.pending + status.counts.reported + status.counts.cleared + status.counts.rejected).toBe(list.total);
    expect(status.counts.pending).toBeGreaterThanOrEqual(1);
    expect(status.oldest_pending_at).not.toBeNull();
    expect(status.certificate.days_left).toBeGreaterThan(300);
    expect(status.unit.status).toBe('onboarded');
    expect(status.steps.map((s: { state: string }) => s.state)).toEqual(['done', 'done', 'done', 'done', 'done']);
  });

  it('a certificate inside the notice window is flagged, and the Owner is told once per threshold', async () => {
    const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    const original = unit.certificate_expires_at;
    await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() + 20 * 86_400_000) } });
    try {
      const status = (await api('get', ctx.ownerToken, 'einvoicing/status')).body.data;
      expect(status.certificate.days_left).toBeLessThanOrEqual(20);
      expect(status.certificate.expired).toBe(false);
      expect((await runReportTick(new Date())).expiring).toBe(1);
      expect((await runReportTick(new Date())).expiring).toBe(0);
      // later, inside the 7-day threshold, it speaks again once
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() + 5 * 86_400_000) } });
      expect((await runReportTick(new Date())).expiring).toBe(1);
    } finally {
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: original } });
    }
  });

  it('the XML download is audited, readable by Owner and Accountant, refused to the doctor', async () => {
    const doc = await prisma.eInvoiceDocument.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    const ok = await api('get', ctx.accountant.token, `einvoicing/documents/${doc.id}/xml`);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toContain('xml');
    expect(ok.text ?? Buffer.from(ok.body as Buffer).toString('utf8')).toContain('<Invoice');
    expect((await api('get', ctx.doctor.token, `einvoicing/documents/${doc.id}/xml`)).status).toBe(403);
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'einvoice', description: 'einvoice.document.xml_download' });
  });
});
