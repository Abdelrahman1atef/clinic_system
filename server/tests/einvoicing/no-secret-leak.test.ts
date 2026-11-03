import os from 'os';
import path from 'path';
import fs from 'fs';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { captureLogs, type LogCapture } from '../setup/log-capture';
import { startAudit, waitForAudit } from '../setup/audit';
import { LocalFileStorage, setStorage, storage } from '../../src/shared/storage';
import { readTarGz } from '../setup/tar-reader';
import * as exportService from '../../src/modules/tenant-export/tenant-export.service';
import { apiOf, issueFor, onboard } from './fixtures';

/**
 * 063 US4 (spec SC-007, FR-004, FR-024): after a clinic completed onboarding and issued documents, no private key, secret, one-time code or certificate
 * request appears in any API answer, log line, audit entry or tenant export. The export carries the signed XML (one file each) and the index without it.
 */
describe('clinic e-invoicing: nothing secret leaves (063)', () => {
  let ctx: CycleContext;
  let logs: LogCapture;
  const api = apiOf(app);
  const FORBIDDEN = /PRIVATE KEY|BEGIN EC|private_key_box|compliance_secret_box|production_secret_box|csr_pem|BEGIN CERTIFICATE REQUEST/;

  beforeAll(async () => {
    setStorage(new LocalFileStorage(fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-leak-'))));
    await resetDb();
    ctx = await seedCycleContext(app);
    await startAudit();
    logs = captureLogs();
    await onboard(app, ctx);
  });
  afterAll(async () => {
    logs.restore();
    await disconnectDb();
  });

  it('API answers carry no key, secret or request', async () => {
    const invoice = await issueFor(app, ctx);
    const answers = [
      await api('get', ctx.ownerToken, 'einvoicing/status'),
      await api('get', ctx.ownerToken, 'einvoicing/documents'),
      await api('get', ctx.ownerToken, `invoices/${invoice.id}`),
      await api('put', ctx.ownerToken, 'einvoicing/settings', { cr_number: '1010101010' }),
    ];
    for (const a of answers) {
      expect(a.status).toBe(200);
      expect(JSON.stringify(a.body)).not.toMatch(FORBIDDEN);
    }
    const doc = await prisma.eInvoiceDocument.findFirstOrThrow({ where: { invoice_id: invoice.id } });
    const detail = await api('get', ctx.ownerToken, `einvoicing/documents/${doc.id}`);
    expect(JSON.stringify(detail.body)).not.toMatch(FORBIDDEN);
    expect(JSON.stringify(detail.body)).not.toContain('<Invoice');
  });

  it('no log line carries a key, a secret, the code or the XML', async () => {
    const text = logs.text();
    expect(text).not.toMatch(FORBIDDEN);
    expect(text).not.toContain('123456'.concat('"'));
    expect(text).not.toContain('<Invoice');
  });

  it('no audit entry carries one', async () => {
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'einvoice', description: 'einvoice.switch' });
    const rows = await prisma.auditLog.findMany({ where: { organization_id: ctx.organizationId, entity_type: 'einvoice' } });
    expect(rows.length).toBeGreaterThan(3);
    expect(JSON.stringify(rows)).not.toMatch(FORBIDDEN);
  });

  it('the export holds every signed XML and the index, and no key material', async () => {
    const docs = await prisma.eInvoiceDocument.count({ where: { organization_id: ctx.organizationId } });
    expect(docs).toBeGreaterThan(0);
    const made = await api('post', ctx.ownerToken, 'tenant-exports');
    expect(made.status).toBe(201);
    await exportService.runExport(made.body.data.id);
    const row = await prisma.tenantExport.findUniqueOrThrow({ where: { id: made.body.data.id } });
    const opened = await storage().open(row.storage_key!);
    const chunks: Buffer[] = [];
    for await (const c of opened!.stream) chunks.push(Buffer.from(c as Buffer));
    const entries = readTarGz(Buffer.concat(chunks));
    const xml = entries.filter((e) => e.path.startsWith('einvoice/'));
    expect(xml).toHaveLength(docs);
    expect(xml[0].data.toString('utf8')).toContain('<Invoice');
    const index = entries.find((e) => e.path === 'csv/einvoice_documents.csv')!.data.toString('utf8');
    expect(index).toContain('status');
    expect(index).not.toContain('<Invoice');
    expect(entries.map((e) => e.path)).not.toContain('data/einvoice_units.json');
    const all = entries.map((e) => e.data.toString('utf8')).join('\n');
    expect(all).not.toMatch(FORBIDDEN);
  });
});
