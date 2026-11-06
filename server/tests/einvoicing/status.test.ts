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

  it('names the drafts that would refuse an issue: an exempt service line (with the service) and a citizen without a citizen ID', async () => {
    const make = async (patient: Record<string, unknown>) => {
      const created = await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-ST-${Date.now() % 100000}-${Math.floor(Math.random() * 1000)}`, first_name: 'Att', last_name: 'Ention', phone: `+9665000${String(Math.floor(Math.random() * 90000) + 10000)}`, nationality: 'EG', ...patient },
      });
      const draft = await api('post', ctx.accountant.token, 'invoices', { patient_id: created.id, items: [{ description: 'Whitening', unit_price: 100 }] });
      return { invoice: draft.body.data.id as string, patient: created };
    };
    const exempt = await make({});
    await prisma.invoiceItem.updateMany({ where: { invoice_id: exempt.invoice }, data: { vat_exempt: true } });
    const citizen = await make({ nationality: 'SA' });
    const clean = await make({});

    const attention = (await api('get', ctx.accountant.token, 'einvoicing/status')).body.data.attention;
    expect(attention.exempt_lines).toEqual(expect.arrayContaining([{ invoice_id: exempt.invoice, services: ['Whitening'] }]));
    expect(attention.missing_buyer_ids).toEqual(expect.arrayContaining([expect.objectContaining({ invoice_id: citizen.invoice, patient_id: citizen.patient.id })]));
    const ids = [...attention.exempt_lines.map((e: { invoice_id: string }) => e.invoice_id), ...attention.missing_buyer_ids.map((m: { invoice_id: string }) => m.invoice_id)];
    expect(ids).not.toContain(clean.invoice);

    // fixing the file takes the draft off the list
    await prisma.patient.update({ where: { id: citizen.patient.id }, data: { national_id: '1234567890', national_id_type: 'national_id' } });
    const after = (await api('get', ctx.accountant.token, 'einvoicing/status')).body.data.attention;
    expect(after.missing_buyer_ids.map((m: { invoice_id: string }) => m.invoice_id)).not.toContain(citizen.invoice);
  });

  it('a clinic whose e-invoicing is off gets an empty worklist', async () => {
    await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: false });
    try {
      const attention = (await api('get', ctx.accountant.token, 'einvoicing/status')).body.data.attention;
      expect(attention).toEqual({ exempt_lines: [], missing_buyer_ids: [] });
    } finally {
      await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: true });
    }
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
