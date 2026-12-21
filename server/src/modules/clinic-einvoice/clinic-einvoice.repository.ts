import prisma from '../../config/db';
import { bypassDb } from '../../config/db-bypass';
import { Prisma } from '@prisma/client';
import type { Environment } from './clinic-einvoice.constants';

/**
 * 063 (MVP v1.63 §12 rule 43): the only file of the module that talks to Prisma. Every function takes the organisation. Key and secret columns are selected
 * only by the three `*Secrets` functions below, which only the module's own services call - never into a DTO (tests/architecture/clinic-einvoice.test.ts).
 */
type Tx = Prisma.TransactionClient;

// ---- settings ---------------------------------------------------------------------------------------------------------------------------

export const findSettings = (organization_id: string) => prisma.eInvoiceSettings.findUnique({ where: { organization_id } });

export const upsertSettings = (organization_id: string, data: Prisma.EInvoiceSettingsUncheckedUpdateInput) =>
  prisma.eInvoiceSettings.upsert({
    where: { organization_id },
    create: { organization_id, ...(data as Prisma.EInvoiceSettingsUncheckedCreateInput) },
    update: data,
  });

export const findSettingsTx = (tx: Tx, organization_id: string) => tx.eInvoiceSettings.findUnique({ where: { organization_id } });

// ---- units ------------------------------------------------------------------------------------------------------------------------------

/** What an answer may show of a unit: never a key, secret, certificate request or sealed box. */
export const UNIT_PUBLIC_SELECT = {
  id: true,
  environment: true,
  status: true,
  branch_id: true,
  certificate_expires_at: true,
  compliance_checks: true,
  last_icv: true,
  last_hash: true,
  onboarded_at: true,
  revoked_at: true,
  created_at: true,
} as const;

const LIVE = ['registered', 'compliance', 'onboarded'] as const;

export const findLiveUnit = (organization_id: string, environment: Environment) =>
  prisma.eInvoiceUnit.findFirst({ where: { organization_id, environment, branch_id: null, status: { in: [...LIVE] } }, select: UNIT_PUBLIC_SELECT });

/** The newest unit of an environment in any state (a revoked or expired one still explains the screen). */
export const findLatestUnit = (organization_id: string, environment: Environment) =>
  prisma.eInvoiceUnit.findFirst({ where: { organization_id, environment, branch_id: null }, orderBy: { created_at: 'desc' }, select: UNIT_PUBLIC_SELECT });

export const findUnitPublic = (id: string, organization_id: string) => prisma.eInvoiceUnit.findFirst({ where: { id, organization_id }, select: UNIT_PUBLIC_SELECT });

export const createUnit = (data: Prisma.EInvoiceUnitUncheckedCreateInput) => prisma.eInvoiceUnit.create({ data, select: UNIT_PUBLIC_SELECT });

export const updateUnit = (id: string, organization_id: string, data: Prisma.EInvoiceUnitUncheckedUpdateInput) =>
  prisma.eInvoiceUnit.updateMany({ where: { id, organization_id }, data });

/** The unit's sealed material for signing and for talking to ZATCA - only the module's own services call this. */
export const findUnitSecrets = (id: string, organization_id: string) =>
  prisma.eInvoiceUnit.findFirst({
    where: { id, organization_id },
    select: {
      id: true,
      environment: true,
      status: true,
      private_key_box: true,
      csr_pem: true,
      compliance_certificate: true,
      compliance_secret_box: true,
      compliance_request_id: true,
      production_certificate: true,
      production_secret_box: true,
      certificate_expires_at: true,
      common_name: true,
      serial: true,
    },
  });

/** The chain row, locked until the transaction ends (the caller takes it LAST, data-model.md locking order). */
export const lockUnitChain = async (tx: Tx, id: string, organization_id: string) => {
  const rows = await tx.$queryRaw<{ id: string; last_icv: bigint; last_hash: string; status: string; environment: Environment }[]>`
    SELECT "id", "last_icv", "last_hash", "status", "environment" FROM "einvoice_units" WHERE "id" = ${id}::uuid AND "organization_id" = ${organization_id}::uuid FOR UPDATE`;
  return rows[0] ?? null;
};

export const advanceChain = (tx: Tx, id: string, icv: bigint, hash: string) => tx.eInvoiceUnit.update({ where: { id }, data: { last_icv: icv, last_hash: hash }, select: { id: true } });

/** The unit the issue path signs with: the onboarded one of the environment, with its production material. */
export const findOnboardedUnitTx = (tx: Tx, organization_id: string, environment: Environment) =>
  tx.eInvoiceUnit.findFirst({
    where: { organization_id, environment, branch_id: null, status: 'onboarded' },
    select: { id: true, certificate_expires_at: true, private_key_box: true, production_certificate: true },
  });

/** The newest unit of the settings' environment in any state - the certificate gate reads its status and expiry (inside the issue transaction). */
export const findUnitForGateTx = (tx: Tx, organization_id: string, environment: Environment) =>
  tx.eInvoiceUnit.findFirst({ where: { organization_id, environment, branch_id: null }, orderBy: { created_at: 'desc' }, select: { id: true, status: true, certificate_expires_at: true } });

/** The unit's sealed signing material, read in the issue transaction. */
export const findSigningMaterialTx = (tx: Tx, id: string, organization_id: string) =>
  tx.eInvoiceUnit.findFirst({ where: { id, organization_id }, select: { id: true, private_key_box: true, production_certificate: true } });

// ---- the clinic records a document is made from (read-only, inside the issue transaction) -----------------------------------------------------

const PATIENT_SELECT = { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, national_id: true, national_id_type: true } as const;

export const findInvoiceFactsTx = (tx: Tx, organization_id: string, id: string) =>
  tx.invoice.findFirst({
    where: { id, organization_id },
    select: {
      id: true,
      invoice_number: true,
      status: true,
      einvoice_mode: true,
      vat_rate: true,
      vat_exempt_reason: true,
      total: true,
      tax_amount: true,
      patient_total: true,
      insurer_total: true,
      patient: { select: PATIENT_SELECT },
      organization: { select: { currency: true } },
      items: { orderBy: { created_at: 'asc' }, select: { description: true, quantity: true, unit_price: true, total: true, patient_share: true, insurer_share: true, patient_tax: true, insurer_tax: true, vat_exempt: true } },
    },
  });

export const findCreditFactsTx = (tx: Tx, organization_id: string, id: string) =>
  tx.creditNote.findFirst({
    where: { id, organization_id },
    select: { id: true, credit_number: true, reason: true, patient_amount: true, insurer_amount: true, patient_tax: true, insurer_tax: true, invoice_id: true },
  });

// ---- documents and counts ---------------------------------------------------------------------------------------------------------------

export const DOCUMENT_LIST_SELECT = {
  id: true,
  invoice_id: true,
  credit_note_id: true,
  kind: true,
  buyer_kind: true,
  doc_type: true,
  icv: true,
  total: true,
  vat_total: true,
  issued_at: true,
  status: true,
  first_pending_at: true,
  attempts: true,
  reported_at: true,
  zatca_message: true,
  environment: true,
} as const;

export interface DocumentFilter {
  status?: 'pending' | 'reported' | 'cleared' | 'rejected';
  kind?: 'invoice' | 'credit_note';
  invoice_id?: string;
  from?: Date;
  to?: Date;
  skip: number;
  take: number;
}

const where = (organization_id: string, f: Partial<DocumentFilter>): Prisma.EInvoiceDocumentWhereInput => ({
  organization_id,
  ...(f.status ? { status: f.status } : {}),
  ...(f.kind ? { kind: f.kind } : {}),
  ...(f.invoice_id ? { invoice_id: f.invoice_id } : {}),
  ...(f.from || f.to ? { issued_at: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
});

export const listDocuments = async (organization_id: string, f: DocumentFilter) => {
  const [items, total] = await Promise.all([
    prisma.eInvoiceDocument.findMany({ where: where(organization_id, f), orderBy: [{ issued_at: 'desc' }], skip: f.skip, take: f.take, select: DOCUMENT_LIST_SELECT }),
    prisma.eInvoiceDocument.count({ where: where(organization_id, f) }),
  ]);
  return { items, total };
};

export const findDocument = (id: string, organization_id: string) =>
  prisma.eInvoiceDocument.findFirst({
    where: { id, organization_id },
    select: { ...DOCUMENT_LIST_SELECT, attempt_rows: { orderBy: { at: 'desc' }, take: 20, select: { at: true, action: true, outcome: true, http_status: true, message: true } } },
  });

/** The documents of one invoice and of the credit notes of that invoice, oldest chain place first (no XML). */
export const findDocumentsOfInvoice = (organization_id: string, invoice_id: string) =>
  prisma.eInvoiceDocument.findMany({
    where: { organization_id, OR: [{ invoice_id }, { credit_note: { invoice_id } }] },
    orderBy: { icv: 'asc' },
    select: { id: true, credit_note_id: true, kind: true, buyer_kind: true, doc_type: true, status: true, qr: true, cleared_qr: true, environment: true, zatca_message: true, issued_at: true, seller: true, print: true },
  });

export const findDocumentXml = (id: string, organization_id: string) =>
  prisma.eInvoiceDocument.findFirst({ where: { id, organization_id }, select: { id: true, xml: true, cleared_xml: true, kind: true, icv: true } });

export const countByStatus = async (organization_id: string) => {
  const rows = await prisma.eInvoiceDocument.groupBy({ by: ['status'], where: { organization_id }, _count: { _all: true } });
  return Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<'pending' | 'reported' | 'cleared' | 'rejected', number>>;
};

export const oldestPending = (organization_id: string) =>
  prisma.eInvoiceDocument.findFirst({ where: { organization_id, status: 'pending' }, orderBy: { first_pending_at: 'asc' }, select: { first_pending_at: true } });

// ---- documents written inside the issue transaction ------------------------------------------------------------------------------------

export const createDocumentTx = (tx: Tx, data: Prisma.EInvoiceDocumentUncheckedCreateInput) => tx.eInvoiceDocument.create({ data, select: { id: true, icv: true, status: true } });

export const createAttempt = (data: Prisma.EInvoiceAttemptUncheckedCreateInput) => prisma.eInvoiceAttempt.create({ data, select: { id: true } });

/** Only a document that is still pending moves: a run that lost its lock or a console retry racing a report can never overwrite a settled document (`count` 0 = it had moved). */
export const updateDocument = (id: string, organization_id: string, data: Prisma.EInvoiceDocumentUncheckedUpdateInput) =>
  prisma.eInvoiceDocument.updateMany({ where: { id, organization_id, status: 'pending' }, data });

export const organizationCurrency = async (organization_id: string) => (await prisma.organization.findUnique({ where: { id: organization_id }, select: { currency: true } }))?.currency ?? null;

// ---- the reporting run (runs as the organisation, inside runAsOrganization) --------------------------------------------------------------------

/**
 * Every pending document, oldest chain place first per unit. The run walks each unit in ICV order and stops at the first document that is not due yet:
 * ZATCA must receive a unit's documents in the order they were chained (review finding - a later document must never overtake a paused earlier one).
 */
export const findPendingInChainOrder = (organization_id: string, take: number) =>
  prisma.eInvoiceDocument.findMany({
    where: { organization_id, status: 'pending' },
    orderBy: [{ unit_id: 'asc' }, { icv: 'asc' }],
    take,
    select: { id: true, unit_id: true, doc_type: true, kind: true, uuid: true, hash: true, xml: true, icv: true, attempts: true, environment: true, invoice_id: true, credit_note_id: true, next_attempt_at: true },
  });

/** Pending documents that crossed the 20 h or 24 h mark of their deadline and have not been warned about at that mark yet. */
export const findDocumentsToWarn = (organization_id: string, now: Date) => {
  const h = 3_600_000;
  return prisma.eInvoiceDocument.findMany({
    where: {
      organization_id,
      status: 'pending',
      OR: [
        { first_pending_at: { lte: new Date(now.getTime() - 20 * h) }, warned_20h_at: null },
        { first_pending_at: { lte: new Date(now.getTime() - 24 * h) }, warned_24h_at: null },
      ],
    },
    select: { id: true, first_pending_at: true, warned_20h_at: true, warned_24h_at: true },
  });
};

/** Recipients of a notice: active members holding one of the roles. */
export const findRecipients = (organization_id: string, roles: readonly string[]) =>
  prisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { slug: { in: [...roles] } } } } },
    select: { id: true, email: true },
    orderBy: { created_at: 'asc' },
  });

export const findOrganizationLocale = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { locale: true } }))?.locale ?? 'ar';

/**
 * #190: the clinic's own time zone, for a notice that is "once a day" - the day is the clinic's day, not UTC's. Falls back to UTC only for an organisation
 * that has none, which no clinic created through setup can be (the wizard asks the country and the country decides the zone).
 */
export const findOrganizationTimeZone = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } }))?.timezone ?? 'UTC';

/** The clinic's live onboarded unit with its expiry, for the 30 / 7 day notices (reads no secret). */
export const findOnboardedUnitExpiry = (organization_id: string) =>
  prisma.eInvoiceUnit.findFirst({ where: { organization_id, status: 'onboarded', branch_id: null }, orderBy: { created_at: 'desc' }, select: { id: true, certificate_expires_at: true } });

/** Whether the clinic exempts its citizens (the billing setting the issue reads). */
export const findCitizenExemption = async (organization_id: string) =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { vat_exempt_citizens: true } }))?.vat_exempt_citizens ?? false;

/** Patients whose nationality is their branch's country but whose file lacks a citizen national ID: the e-invoice to them cannot be made. */
export const findCitizensWithoutId = async (organization_id: string, patient_ids: readonly string[]) => {
  const rows = await prisma.patient.findMany({
    where: { organization_id, id: { in: [...patient_ids] } },
    select: { id: true, nationality: true, national_id: true, national_id_type: true, branch: { select: { country: true } } },
  });
  return rows.filter((p) => !!p.nationality && p.nationality === p.branch?.country && (!p.national_id || p.national_id_type !== 'national_id')).map((p) => p.id);
};

// ---- needs attention (T045) ----------------------------------------------------------------------------------------------------------------

/**
 * The drafts an e-invoicing clinic could not issue today (FR-029, FR-032): a draft with a VAT-exempt service line (only the citizen exemption is built, the service is named),
 * and a citizen's draft whose patient file has no citizen national ID. Newest first, at most 20 of each - a worklist, not a report.
 */
export const findAttention = async (organization_id: string) => {
  const [exempt, noId] = await Promise.all([
    prisma.invoice.findMany({
      where: { organization_id, status: 'draft', vat_exempt_reason: 'none', items: { some: { vat_exempt: true } } },
      orderBy: { created_at: 'desc' },
      take: 20,
      select: { id: true, items: { where: { vat_exempt: true }, select: { description: true } } },
    }),
    prisma.invoice.findMany({
      where: { organization_id, status: 'draft', vat_exempt_reason: 'citizen', patient: { OR: [{ national_id: null }, { national_id_type: { not: 'national_id' } }] } },
      orderBy: { created_at: 'desc' },
      take: 20,
      select: { id: true, patient: { select: { id: true, patient_number: true, first_name: true, last_name: true } } },
    }),
  ]);
  return { exempt, noId };
};

// ---- master-key rotation (cli/rewrap-secrets.ts and the start-up key check only) -------------------------------------------------------------

/** The three sealed columns of a unit; a rotation re-wraps each one, a start-up check reads their key ids. */
export const SEALED_UNIT_COLUMNS = ['private_key_box', 'compliance_secret_box', 'production_secret_box'] as const;
export type SealedUnitColumn = (typeof SEALED_UNIT_COLUMNS)[number];

/** Every unit's sealed boxes across all clinics, through the audited bypass client (review finding: without them a rotation orphaned every clinic's signing key). */
export const findAllSealed = () =>
  bypassDb.eInvoiceUnit.findMany({ select: { id: true, private_key_box: true, compliance_secret_box: true, production_secret_box: true } });

export const saveSealed = (id: string, column: SealedUnitColumn, box: Prisma.InputJsonValue) =>
  bypassDb.eInvoiceUnit.update({ where: { id }, data: { [column]: box } });
