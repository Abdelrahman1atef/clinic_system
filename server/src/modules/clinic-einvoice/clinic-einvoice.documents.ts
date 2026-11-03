import crypto from 'crypto';
import { AppError } from '../../shared/errors';
import { open } from '../../shared/secret-box';
import type { EInvoiceHooks, EInvoiceIssueContext, EInvoiceMode, EInvoiceSeller } from '../../shared/einvoice-hooks';
import { buildUbl, type UblDocumentInput, type UblParty } from '../../shared/einvoicing/ubl';
import { hashOf, qrOf, signHash } from '../../shared/einvoicing/xades';
import * as repo from './clinic-einvoice.repository';
import { decide } from './clinic-einvoice.gate';
import { planDocuments, money, type BuyerFacts, type DocumentPlan, type InvoiceFacts } from './clinic-einvoice.strategy';
import { CITIZEN_EXEMPTION } from './clinic-einvoice.constants';

/**
 * 063 (MVP v1.63 §12 rule 43; plan.md, data-model.md): creates the e-invoice documents of an issued invoice or credit note INSIDE the caller's transaction,
 * taking the unit's chain row last (the lock lasts until COMMIT). Billing reaches this only through `shared/einvoice-hooks.ts`.
 */
type Facts = NonNullable<Awaited<ReturnType<typeof repo.findInvoiceFactsTx>>>;
type Environment = 'sandbox' | 'simulation' | 'production';

const mismatch = (what: string) => new AppError(409, 'einvoicing.amount_mismatch', { what });

/** A stored decimal as halalas; a value that is not a whole number of halalas (a third decimal) cannot be an e-invoice amount. */
export const toHalalas = (value: { toString(): string } | string | number): number => {
  const [whole, fraction = ''] = String(value.toString()).split('.');
  if (/[1-9]/.test(fraction.slice(2))) throw mismatch('more than two decimals');
  return Math.round(Number(`${whole}.${fraction.slice(0, 2).padEnd(2, '0')}`) * 100);
};

const buyerOf = (patient: Facts['patient']): BuyerFacts => ({
  name: `${patient.first_name} ${patient.last_name}`.trim(),
  name_ar: patient.first_name_ar ? `${patient.first_name_ar} ${patient.last_name_ar ?? ''}`.trim() : null,
  national_id: patient.national_id,
  national_id_type: patient.national_id_type,
});

export const invoiceFactsOf = (invoice: Facts): InvoiceFacts => ({
  number: invoice.invoice_number ?? '',
  lines: invoice.items.map((i) => ({
    description: i.description,
    quantity: i.quantity,
    unit_price: toHalalas(i.unit_price),
    net: toHalalas(i.total),
    patient_share: toHalalas(i.patient_share),
    insurer_share: toHalalas(i.insurer_share),
    patient_tax: toHalalas(i.patient_tax),
    insurer_tax: toHalalas(i.insurer_tax),
    vat_exempt: i.vat_exempt,
  })),
  patient_total: toHalalas(invoice.patient_total),
  insurer_total: toHalalas(invoice.insurer_total),
  total: toHalalas(invoice.total),
  tax_amount: toHalalas(invoice.tax_amount),
  vat_rate: Number(invoice.vat_rate.toString()),
  citizen_exempt: invoice.vat_exempt_reason === 'citizen',
});

interface Context {
  settings: NonNullable<Awaited<ReturnType<typeof repo.findSettingsTx>>>;
  decision: ReturnType<typeof decide>;
  unit: Awaited<ReturnType<typeof repo.findUnitForGateTx>>;
}

const contextOf = async (ctx: EInvoiceIssueContext): Promise<Context | { decision: 'off'; settings: null; unit: null }> => {
  const settings = await repo.findSettingsTx(ctx.tx, ctx.organization_id);
  if (!settings) return { decision: 'off', settings: null, unit: null };
  const unit = await repo.findUnitForGateTx(ctx.tx, ctx.organization_id, settings.environment);
  return { settings, unit, decision: decide({ settings, unit, now: ctx.issued_at }) };
};

const modeWithoutDocument = (settings: Context['settings'] | null): EInvoiceMode => (settings?.vat_number ? 'phase1' : 'none');

/** The plans for an invoice or credit note, read inside the transaction; throws the refusals that must stop the issue. */
const plansFor = async (ctx: EInvoiceIssueContext, settings: Context['settings']): Promise<{ plans: DocumentPlan[]; reference: string | null; reason: string | null; phase2: boolean }> => {
  if (ctx.kind === 'invoice') {
    const invoice = await repo.findInvoiceFactsTx(ctx.tx, ctx.organization_id, ctx.record_id);
    if (!invoice) throw new AppError(404, 'billing.invoice_not_found');
    if (invoice.organization.currency !== 'SAR') throw new AppError(409, 'einvoicing.currency_unsupported');
    const facts = invoiceFactsOf(invoice);
    const plans = planDocuments(settings.insurer_share_mode, facts, buyerOf(invoice.patient));
    for (const plan of plans) if (plan.halalas.gross !== facts.total && settings.insurer_share_mode === 'patient_only') throw mismatch(`document ${money(plan.halalas.gross)} against invoice ${money(facts.total)}`);
    return { plans, reference: null, reason: null, phase2: true };
  }
  const credit = await repo.findCreditFactsTx(ctx.tx, ctx.organization_id, ctx.record_id);
  if (!credit) throw new AppError(404, 'billing.invoice_not_found');
  const invoice = await repo.findInvoiceFactsTx(ctx.tx, ctx.organization_id, credit.invoice_id);
  if (!invoice) throw new AppError(404, 'billing.invoice_not_found');
  // A credit note on an invoice that has no signed document is a Phase 1 credit note: there is nothing to reference.
  if (invoice.einvoice_mode !== 'phase2') return { plans: [], reference: invoice.invoice_number, reason: credit.reason, phase2: false };
  const facts = invoiceFactsOf(invoice);
  const citizen = facts.citizen_exempt;
  const buyer = buyerOf(invoice.patient);
  if (citizen && (!buyer.national_id || buyer.national_id_type !== 'national_id')) throw new AppError(409, 'einvoicing.buyer_id_missing', { fix: ['patient_national_id', 'admit_unpaid'] });
  const gross = toHalalas(credit.patient_amount) + toHalalas(credit.insurer_amount);
  const tax = toHalalas(credit.patient_tax) + toHalalas(credit.insurer_tax);
  const net = gross - tax;
  if (net <= 0) throw mismatch('credit note without a net amount');
  const plan: DocumentPlan = {
    buyer_kind: 'patient',
    subtype: '02',
    buyer: citizen ? { name: buyer.name_ar || buyer.name, nationalId: buyer.national_id } : { name: '' },
    lines: [{ id: 1, name: credit.reason.slice(0, 200), quantity: '1', unitPrice: money(net), net: money(net), vatAmount: money(tax), vatRate: citizen ? '0.00' : facts.vat_rate.toFixed(2), category: citizen ? 'Z' : 'S' }],
    taxSubtotals: [
      citizen
        ? { category: 'Z', rate: '0.00', taxable: money(net), tax: money(tax), exemptionCode: CITIZEN_EXEMPTION.code, exemptionText: CITIZEN_EXEMPTION.text }
        : { category: 'S', rate: facts.vat_rate.toFixed(2), taxable: money(net), tax: money(tax) },
    ],
    totals: { lineExtension: money(net), taxExclusive: money(net), taxInclusive: money(gross), taxTotal: money(tax), payable: money(gross) },
    halalas: { net, tax, gross },
  };
  return { plans: [plan], reference: invoice.invoice_number, reason: credit.reason, phase2: true };
};

const beforeIssue: EInvoiceHooks['beforeIssue'] = async (ctx) => {
  const c = await contextOf(ctx);
  if (c.decision === 'off' || c.decision === 'allow_phase1') return;
  if (c.decision === 'block') throw new AppError(409, 'einvoicing.certificate_not_valid', { fix: ['renew_certificate', 'emergency_switch'] });
  // Everything that would stop an invoice's document is found BEFORE the issue writes anything; a credit note's record does not exist yet, so only the gate applies.
  if (ctx.kind === 'invoice') await plansFor(ctx, c.settings);
};

const onIssued: EInvoiceHooks['onIssued'] = async (ctx) => {
  const c = await contextOf(ctx);
  if (c.decision === 'off') return { mode: modeWithoutDocument(c.settings) };
  if (c.decision === 'allow_phase1') return { mode: 'phase1' };
  if (c.decision === 'block') throw new AppError(409, 'einvoicing.certificate_not_valid');

  const { plans, reference, reason, phase2 } = await plansFor(ctx, c.settings);
  if (!phase2) return { mode: modeWithoutDocument(c.settings) };

  const material = await repo.findSigningMaterialTx(ctx.tx, c.unit!.id, ctx.organization_id);
  if (!material?.production_certificate) throw new AppError(409, 'einvoicing.certificate_not_valid');
  const privateKeyPem = open(material.private_key_box as never, `einvoice:${ctx.organization_id}:${material.id}:key`);
  const number = await numberOf(ctx);
  const timezone = await repo.findOrganizationTimezoneTx(ctx.tx, ctx.organization_id);

  // The chain row, locked LAST: from here to COMMIT only document inserts and one unit update run (data-model.md, locking order).
  const chain = await repo.lockUnitChain(ctx.tx, material.id, ctx.organization_id);
  if (!chain || chain.status !== 'onboarded') throw new AppError(409, 'einvoicing.certificate_not_valid');
  let icv = BigInt(chain.last_icv);
  let pih = chain.last_hash;
  for (const plan of plans) {
    icv += 1n;
    const address = { street: c.settings.address_street ?? '', building: c.settings.address_building ?? '', district: c.settings.address_district ?? '', city: c.settings.address_city ?? '', postal: c.settings.address_postal ?? '' };
    const seller: UblParty = { name: c.settings.legal_name ?? '', vatNumber: c.settings.vat_number, crNumber: c.settings.cr_number, address };
    // The same seller, kept on the document: the print of this invoice or credit note reads it back, whatever the settings say later.
    const snapshot: EInvoiceSeller = { name: seller.name, name_en: c.settings.legal_name_en, vat_number: c.settings.vat_number, cr_number: c.settings.cr_number, address, timezone };
    const input: UblDocumentInput = {
      kind: ctx.kind,
      subtype: plan.subtype,
      number,
      uuid: crypto.randomUUID(),
      issuedAt: ctx.issued_at,
      icv,
      pih,
      currency: 'SAR',
      seller,
      buyer: plan.buyer,
      lines: plan.lines,
      taxSubtotals: plan.taxSubtotals,
      totals: plan.totals,
      reference: ctx.kind === 'credit_note' ? reference : null,
      reason: ctx.kind === 'credit_note' ? reason : null,
    };
    const hash = hashOf(buildUbl(input));
    const signed = signHash(hash, { privateKeyPem, certificatePem: material.production_certificate }, ctx.issued_at);
    const qr = qrOf({ sellerName: seller.name, vatNumber: seller.vatNumber ?? '', issuedAt: ctx.issued_at, total: plan.totals.taxInclusive, vatTotal: plan.totals.taxTotal, signed });
    const xml = buildUbl(input, { extensions: signed.extensions, qr });
    await repo.createDocumentTx(ctx.tx, {
      organization_id: ctx.organization_id,
      unit_id: material.id,
      invoice_id: ctx.kind === 'invoice' ? ctx.record_id : null,
      credit_note_id: ctx.kind === 'credit_note' ? ctx.record_id : null,
      kind: ctx.kind,
      buyer_kind: plan.buyer_kind,
      doc_type: plan.subtype === '02' ? 'simplified' : 'standard',
      uuid: input.uuid,
      icv,
      pih,
      hash,
      xml,
      qr,
      total: plan.totals.taxInclusive,
      vat_total: plan.totals.taxTotal,
      issued_at: ctx.issued_at,
      first_pending_at: ctx.issued_at,
      next_attempt_at: ctx.issued_at,
      environment: c.settings.environment as Environment,
      seller: snapshot,
    });
    pih = hash;
  }
  await repo.advanceChain(ctx.tx, material.id, icv, pih);
  return { mode: 'phase2' };
};

/** The clinic's own number for the record (the invoice's INV-… or the credit note's CN-…), read in the transaction. */
const numberOf = async (ctx: EInvoiceIssueContext): Promise<string> => {
  if (ctx.kind === 'invoice') return (await repo.findInvoiceFactsTx(ctx.tx, ctx.organization_id, ctx.record_id))?.invoice_number ?? '';
  return (await repo.findCreditFactsTx(ctx.tx, ctx.organization_id, ctx.record_id))?.credit_number ?? '';
};

const documentsOf: EInvoiceHooks['documentsOf'] = async (organization_id, invoice_id) =>
  (await repo.findDocumentsOfInvoice(organization_id, invoice_id)).map((d) => ({
    id: d.id,
    credit_note_id: d.credit_note_id,
    kind: d.kind,
    buyer_kind: d.buyer_kind,
    doc_type: d.doc_type,
    status: d.status,
    qr: d.cleared_qr ?? d.qr,
    test: d.environment === 'sandbox',
    zatca_message: d.zatca_message,
    issued_at: d.issued_at.toISOString(),
    seller: d.seller as unknown as EInvoiceSeller,
  }));

export const einvoiceHooks: EInvoiceHooks = { beforeIssue, onIssued, documentsOf };
