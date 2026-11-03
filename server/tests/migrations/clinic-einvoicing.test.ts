import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * 063 (MVP v1.63 §12 rule 43, §19, §20): the `clinic_einvoicing` migration - the four tenant tables under forced row-level security with both policies, the
 * constraints that keep the chain and the documents honest, the immutability of a document's generated content, and the permission data step replayed.
 */
const FOLDER_SUFFIX = '_clinic_einvoicing';
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith(FOLDER_SUFFIX));
  if (!folder) throw new Error('clinic_einvoicing migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** The DATA STEP blocks as statements - a `DO $$ ... $$` block stays one statement. */
const dataStepStatements = (): string[] => {
  const sql = migrationSql();
  const body = sql
    .slice(sql.lastIndexOf('\n', sql.indexOf('DATA STEP 1')))
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  const out: string[] = [];
  let current = '';
  let inBlock = false;
  for (const line of body.split('\n')) {
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBlock = !inBlock;
    if (!inBlock && line.trimEnd().endsWith(';')) {
      if (current.trim()) out.push(current.trim());
      current = '';
    }
  }
  return out;
};
const runDataSteps = async () => {
  for (const statement of dataStepStatements()) await prisma.$executeRawUnsafe(statement);
};

const TABLES = ['einvoice_settings', 'einvoice_units', 'einvoice_documents', 'einvoice_attempts'];

describe('clinic_einvoicing migration', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('puts the four tables under forced row-level security with a tenant_isolation and an rls_bypass policy', async () => {
    const tables = await prisma.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY(${TABLES}) AND relkind = 'r'`;
    expect(tables.map((t) => t.relname).sort()).toEqual([...TABLES].sort());
    expect(tables.every((t) => t.relrowsecurity && t.relforcerowsecurity)).toBe(true);
    const policies = await prisma.$queryRaw<{ tablename: string; policyname: string }[]>`SELECT tablename, policyname FROM pg_policies WHERE tablename = ANY(${TABLES})`;
    for (const table of TABLES) {
      expect(policies.filter((p) => p.tablename === table).map((p) => p.policyname).sort()).toEqual(['rls_bypass', 'tenant_isolation']);
    }
  });

  it('refuses a malformed VAT number, a document with neither or both clinic records, and a counter below 1', async () => {
    await expect(prisma.$executeRawUnsafe(`INSERT INTO einvoice_settings (id, organization_id, vat_number, updated_at) VALUES (gen_random_uuid(), '${ctx.organizationId}', '12345', now())`)).rejects.toThrow(/vat_number_check/);
    const unit = await prisma.eInvoiceUnit.create({
      data: { organization_id: ctx.organizationId, environment: 'sandbox', common_name: 'TST', serial: '1-a|2-b|3-c', private_key_box: { v: 1 }, csr_pem: 'csr', last_hash: 'h' },
    });
    const base = `'${ctx.organizationId}', '${unit.id}', 'invoice', 'patient', 'simplified', gen_random_uuid(), 1, 'p', 'h', '<x/>', 'q', 1, 0, now(), now(), 'sandbox', now()`;
    const cols = 'organization_id, unit_id, kind, buyer_kind, doc_type, uuid, icv, pih, hash, xml, qr, total, vat_total, issued_at, first_pending_at, environment, updated_at';
    await expect(prisma.$executeRawUnsafe(`INSERT INTO einvoice_documents (id, ${cols}) VALUES (gen_random_uuid(), ${base})`)).rejects.toThrow(/source_check|kind_check/);
    await expect(
      prisma.$executeRawUnsafe(`INSERT INTO einvoice_documents (id, invoice_id, credit_note_id, ${cols}) VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), ${base})`)
    ).rejects.toThrow(/source_check/);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO einvoice_documents (id, invoice_id, ${cols}) VALUES (gen_random_uuid(), gen_random_uuid(), ${base.replace(", 1, 'p'", ", 0, 'p'")})`
      )
    ).rejects.toThrow(/icv_check/);
  });

  it('keeps one live unit per clinic and environment (a revoked one can be replaced)', async () => {
    const make = (status: 'registered' | 'revoked') =>
      prisma.eInvoiceUnit.create({
        data: { organization_id: ctx.organizationId, environment: 'simulation', status, common_name: 'TST', serial: '1-a|2-b|3-c', private_key_box: { v: 1 }, csr_pem: 'csr', last_hash: 'h' },
      });
    await make('registered');
    await expect(make('registered')).rejects.toThrow();
    const revoked = await make('revoked');
    expect(revoked.status).toBe('revoked');
  });

  it('keeps the generated content of a document immutable but lets its status and cleared copy move; a chain place is unique per unit', async () => {
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-EINV-1', first_name: 'E', last_name: 'Inv', phone: '+966500088001' } });
    const invoice = await prisma.invoice.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, invoice_date: new Date(), created_by: ctx.userId } });
    const unit = await prisma.eInvoiceUnit.create({
      data: { organization_id: ctx.organizationId, environment: 'production', common_name: 'TST', serial: '1-a|2-b|3-c', private_key_box: { v: 1 }, csr_pem: 'csr', last_hash: 'h' },
    });
    const data = {
      organization_id: ctx.organizationId, unit_id: unit.id, invoice_id: invoice.id, kind: 'invoice' as const, buyer_kind: 'patient' as const, doc_type: 'simplified' as const,
      uuid: '11111111-1111-4111-8111-111111111111', icv: 1n, pih: 'p', hash: 'h', xml: '<x/>', qr: 'q', total: '115.00', vat_total: '15.00', issued_at: new Date(), first_pending_at: new Date(), environment: 'production' as const,
      seller: { name: 'Clinic', name_en: null, vat_number: '399999999900003', cr_number: null, address: { building: '1', street: 's', district: 'd', city: 'c', postal: '12345' }, timezone: 'Asia/Riyadh' },
    };
    const document = await prisma.eInvoiceDocument.create({ data });
    await expect(prisma.eInvoiceDocument.create({ data: { ...data, uuid: '22222222-2222-4222-8222-222222222222' } })).rejects.toThrow(); // same chain place and same buyer
    await expect(prisma.eInvoiceDocument.update({ where: { id: document.id }, data: { xml: '<tampered/>' } })).rejects.toThrow(/immutable/);
    await expect(prisma.eInvoiceDocument.update({ where: { id: document.id }, data: { icv: 2n } })).rejects.toThrow(/immutable/);
    await expect(prisma.eInvoiceDocument.update({ where: { id: document.id }, data: { seller: { name: 'Someone else' } } })).rejects.toThrow(/immutable/);
    const moved = await prisma.eInvoiceDocument.update({ where: { id: document.id }, data: { status: 'reported', reported_at: new Date(), attempts: 1, cleared_xml: '<cleared/>' } });
    expect(moved).toMatchObject({ status: 'reported', cleared_xml: '<cleared/>', xml: '<x/>' });
  });

  it('data step: Owner reads and manages, Admin and Accountant read, everyone else nothing; idempotent', async () => {
    await prisma.rolePermission.deleteMany({ where: { role: { organization_id: ctx.organizationId }, permission: { resource: 'einvoicing' } } });
    await runDataSteps();
    await runDataSteps();
    const rows = await prisma.rolePermission.findMany({
      where: { role: { organization_id: ctx.organizationId }, permission: { resource: 'einvoicing' } },
      include: { role: { select: { slug: true } }, permission: { select: { action: true } } },
    });
    const got: Record<string, string[]> = {};
    for (const r of rows) (got[r.role.slug] ??= []).push(`${r.permission.action}:${r.scope}`);
    for (const slug of Object.keys(got)) got[slug].sort();
    const expected = Object.fromEntries(
      SYSTEM_ROLE_SLUGS.map((slug) => [slug, DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'einvoicing').map((g) => `${g.action}:${g.scope}`).sort()] as const).filter(([, v]) => v.length > 0)
    );
    expect(got).toEqual(expected);
    expect(Object.keys(expected).sort()).toEqual(['accountant', 'admin', 'owner']);
  });
});
