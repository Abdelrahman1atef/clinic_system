import crypto from 'crypto';
import i18next from 'i18next';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, conflict, notFound } from '../../shared/errors';
import { fromHalalas, periodPrice, toHalalas, withVat, type PlanPrices } from '../../shared/subscription-math';
import { einvoicingProvider, prepare, typeFor, type EInvoiceDocument, type Party } from '../../shared/einvoicing';
import * as repo from './subscription.repository';
import { firstOffer, offerInForce } from '../plan/plan-offer.service';

/**
 * 032 (MVP v1.27 §25 rules B15–B18; research R7–R8): platform invoices and credit notes. A draft holds its lines and
 * totals; issuing numbers it (`PINV-YYYY-NNNNN`, year in Asia/Riyadh), snapshots seller and buyer, gives it its place in
 * the ZATCA chain and submits it — standard (buyer with a VAT number) cleared before it may be shared, simplified shared
 * at once and reported. A shared document never changes: corrections are credit notes (`PCN-YYYY-NNNNN`).
 */
export interface DraftLine {
  description: string;
  description_ar: string;
  plan_id?: string | null;
  period_start?: Date | null;
  period_end?: Date | null;
  quantity?: string;
  unit_halalas: number;
  amount_halalas: number;
  /** 079 WP-07 T130-02: the offer revision this line was priced from, and the amount as it was quoted - kept on the line, not recomputed later. */
  offer_revision_id?: string | null;
  charged_amount_minor?: bigint | null;
  charged_currency?: string | null;
  charged_minor_digits?: number | null;
}

export interface DraftInput {
  organization_id: string;
  subscription_id: string | null;
  kind: 'subscription' | 'proration' | 'manual';
  period_start?: Date | null;
  period_end?: Date | null;
  due_date?: Date | null;
  lines: DraftLine[];
}

const riyadhYear = (at: Date): number => Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(at));

export const sellerSnapshot = (): Party => ({
  name: env.SELLER_NAME,
  name_ar: env.SELLER_NAME_AR,
  vat_number: env.SELLER_VAT_NUMBER,
  cr_number: env.SELLER_CR_NUMBER,
  address: env.SELLER_ADDRESS,
  city: env.SELLER_CITY,
  country: 'SA',
});

export const buyerSnapshot = async (organization_id: string): Promise<Party> => {
  const org = await repo.findOrganization(organization_id);
  if (!org) throw notFound('errors.organization_not_found');
  const branch = org.branches[0];
  return {
    name: org.name,
    name_ar: org.name_ar,
    vat_number: org.tax_id?.trim() || null,
    address: branch?.address ?? null,
    city: branch?.city ?? null,
    country: branch?.country ?? org.country ?? null,
  };
};

export const createDraft = async (input: DraftInput) => {
  const subtotal = input.lines.reduce((sum, line) => sum + line.amount_halalas, 0);
  const amount = withVat(subtotal, env.BILLING_VAT_RATE);
  return repo.createInvoice(
    {
      organization_id: input.organization_id,
      subscription_id: input.subscription_id,
      kind: input.kind,
      status: 'draft',
      period_start: input.period_start ?? null,
      period_end: input.period_end ?? null,
      due_date: input.due_date ?? null,
      subtotal: amount.subtotal,
      vat_rate: String(env.BILLING_VAT_RATE),
      vat_amount: amount.vat,
      total: amount.total,
    },
    input.lines.map((line, index) => ({
      description: line.description.slice(0, 200),
      description_ar: line.description_ar.slice(0, 200),
      plan_id: line.plan_id ?? null,
      period_start: line.period_start ?? null,
      period_end: line.period_end ?? null,
      quantity: line.quantity ?? '1',
      unit_amount: fromHalalas(line.unit_halalas),
      amount: fromHalalas(line.amount_halalas),
      sort_order: index,
      // The snapshot: what this line charged, in the units it was quoted in, and the revision behind it. Null revision is honest - a plan with no
      // published revision is still sold at its own price, and a document issued before the revision table existed has none to point at.
      charged_amount_minor: line.charged_amount_minor ?? BigInt(Math.round(line.amount_halalas)),
      charged_currency: line.charged_currency ?? 'SAR',
      charged_minor_digits: line.charged_minor_digits ?? 2,
      offer_revision_id: line.offer_revision_id ?? null,
    }))
  );
};

const money = (value: Prisma.Decimal | string | number) => fromHalalas(toHalalas(String(value)));

/**
 * 079 WP-07 T130-02 (COMM-11): a plan's line priced from the offer in force at the period start - the renewal that follows a price change charges the new
 * price, and the line records the revision it was charged at. A plan with no published revision is priced from its own row, as it was before this unit.
 */
/**
 * An amount in halalas (the documents' two-digit space) expressed in another minor-unit scale, so an amount and the scale stored beside it are always the
 * same quantity. A three-digit currency scales up by ten; the round is exact because the source is an integer number of halalas.
 */
export const inScale = (halalas: number, digits: number): bigint => BigInt(Math.round(halalas / 10 ** (2 - digits)));

export const pricedPlanLine = async (plan: PlanPrices & { id: string; name: string; name_ar: string }, cycle: 'monthly' | 'yearly', start: Date, end: Date): Promise<DraftLine> => {
  // `offer_revision_id` null on a line means exactly one thing: **this plan has never had a published revision for this cycle**. A revision that exists
  // but does not cover the period start is a different case - a start before the earliest `effective_from` - and it is priced at the earliest revision and
  // records it, because falling back to the plan row there would be the repricing this unit exists to close, one path over.
  const offer = (await offerInForce(plan.id, cycle, start)) ?? (await firstOffer(plan.id, cycle));
  const digits = offer?.minor_digits ?? 2;
  // The documents' arithmetic is in halalas (two minor digits); a revision quoted in another scale is converted once, here.
  const scale = 10 ** (2 - digits);
  const unit_halalas = offer ? Math.round(Number(offer.price_minor) * scale) : periodPrice(plan, cycle);
  return {
    ...planLine(plan, cycle, start, end),
    plan_id: plan.id,
    period_start: start,
    period_end: end,
    unit_halalas,
    amount_halalas: unit_halalas,
    offer_revision_id: offer?.id ?? null,
    charged_amount_minor: offer ? offer.price_minor : BigInt(Math.round(unit_halalas)),
    charged_currency: offer?.currency ?? 'SAR',
    charged_minor_digits: digits,
  };
};

/** The document the chain hashes — rebuilt the same way from the stored invoice when it is resubmitted. */
export const invoiceDocument = (invoice: repo.InvoiceRow): EInvoiceDocument => ({
  kind: 'invoice',
  number: invoice.number ?? '',
  issued_at: invoice.issue_date ?? new Date(0),
  type: (invoice.einvoice_type ?? 'simplified') as EInvoiceDocument['type'],
  seller: invoice.seller as unknown as Party,
  buyer: invoice.buyer as unknown as Party,
  lines: invoice.lines.map((line) => ({ description: line.description, quantity: String(line.quantity), unit_amount: money(line.unit_amount), amount: money(line.amount) })),
  subtotal: money(invoice.subtotal),
  vat: money(invoice.vat_amount),
  total: money(invoice.total),
  currency: 'SAR',
  reference: null,
});

/** Submits a numbered invoice's e-invoice and stores the provider's answer; an unreachable provider leaves it pending. */
export const submitInvoice = async (invoice: repo.InvoiceRow): Promise<repo.InvoiceRow> => {
  if (!invoice.einvoice_uuid || invoice.einvoice_icv === null || !invoice.einvoice_hash || !invoice.einvoice_qr) return invoice;
  const place = { icv: invoice.einvoice_icv, pih: invoice.einvoice_pih ?? '', uuid: invoice.einvoice_uuid };
  try {
    const answer = await einvoicingProvider().submit(invoiceDocument(invoice), place, { hash: invoice.einvoice_hash, signature: '', qr: invoice.einvoice_qr });
    return repo.updateInvoice(invoice.id, {
      einvoice_status: answer.status,
      einvoice_message: answer.message ?? null,
      einvoice_submitted_at: new Date(),
      einvoice_reported_at: answer.status === 'reported' ? new Date() : null,
    });
  } catch (err) {
    logger.warn('E-invoice submission failed — left pending', { invoice_id: invoice.id, error: (err as Error).message });
    return repo.updateInvoice(invoice.id, { einvoice_status: 'pending', einvoice_submitted_at: new Date() });
  }
};

/**
 * Issues a draft: number, snapshots, chain place, e-invoice data — then submits it (rule B16). Audit 2026-10-19 (AUD-12):
 * a draft someone else issued meanwhile (a payment's callback racing the charge that made it) is returned as it is —
 * never numbered, chained or submitted a second time.
 */
export const issue = async (invoiceId: string, organization_id: string, now: Date = new Date()): Promise<repo.InvoiceRow> => {
  const draft = await repo.findInvoice(invoiceId, organization_id);
  if (!draft) throw notFound('errors.not_found');
  if (draft.status !== 'draft') return draft;
  const [seller, buyer] = [sellerSnapshot(), await buyerSnapshot(organization_id)];
  const type = typeFor(buyer);
  const year = riyadhYear(now);
  const issued = await repo.issueInChain(
    `pinv:${year}`,
    (n) => `PINV-${year}-${String(n).padStart(5, '0')}`,
    (place) => {
      const uuid = crypto.randomUUID();
      const numbered = { ...draft, number: place.number, issue_date: now, seller, buyer, einvoice_type: type } as unknown as repo.InvoiceRow;
      const prepared = prepare(invoiceDocument(numbered), { icv: place.icv, pih: place.pih, uuid });
      return {
        hash: prepared.hash,
        write: (tx) =>
          tx.platformInvoice.update({
            where: { id: draft.id },
            data: {
              number: place.number, status: 'issued', issue_date: now, seller: seller as object, buyer: buyer as object,
              einvoice_type: type, einvoice_status: 'pending', einvoice_uuid: uuid, einvoice_icv: place.icv, einvoice_pih: place.pih,
              einvoice_hash: prepared.hash, einvoice_qr: prepared.qr,
              // 044 (rule B18, audit FIN-03): a sandbox document prints as a test, never as a tax invoice.
              einvoice_provider: einvoicingProvider().name,
            },
          }),
      };
    },
    async (tx) => (await repo.lockInvoice(tx, draft.id))?.status === 'draft'
  );
  const row = await repo.findInvoice(draft.id, organization_id);
  if (!row) throw notFound('errors.not_found');
  return issued ? submitInvoice(row) : row;
};

/** Whether the Owner may download the invoice now (rule B18). */
export const downloadable = (invoice: { status: string; einvoice_type: string | null; einvoice_status: string | null }) =>
  (invoice.status === 'issued' || invoice.status === 'paid') && (invoice.einvoice_type === 'simplified' || invoice.einvoice_status === 'cleared');

/** A shared invoice (cleared or reported) can no longer be voided (rule B17). */
const shared = (invoice: { einvoice_status: string | null }) => invoice.einvoice_status === 'cleared' || invoice.einvoice_status === 'reported';

/**
 * Audit FIN-15 (decision D18, as D2 for the clinic): an invoice that was ISSUED has a number and a place in the ZATCA chain (its hash is the next document's previous
 * hash), so it is never voided - whether or not its report has gone through yet - and is corrected by a credit note. Only a draft, which has neither, can be voided.
 */
export const voidInvoice = async (invoiceId: string, organization_id: string, reason: string): Promise<repo.InvoiceRow> => {
  const invoice = await repo.findInvoice(invoiceId, organization_id);
  if (!invoice) throw notFound('errors.not_found');
  if (invoice.status === 'void') return invoice;
  if (invoice.status === 'paid' || shared(invoice) || invoice.payments.some((p) => p.status === 'succeeded')) {
    throw conflict('errors.platform_invoice_shared');
  }
  if (invoice.status !== 'draft') throw conflict('errors.platform_invoice_issued');
  // Audit 2026-10-19 (AUD-16): only from the status read above — a payment, an issue or a report landing meanwhile wins
  // (a payment that then arrives for a voided invoice is refunded by its callback).
  if (!(await repo.voidIfOpen(invoice.id, invoice.status as 'draft' | 'issued', reason.slice(0, 300)))) {
    const current = await repo.findInvoice(invoice.id, organization_id);
    if (current?.status === 'void') return current;
    throw conflict('errors.platform_invoice_shared');
  }
  return (await repo.findInvoice(invoice.id, organization_id))!;
};

/** A refund recorded with its credit note: the payment's refunded amount moves from `from` to `to` (halalas as money strings). */
export interface RefundRecord {
  payment_id: string;
  from: string;
  to: string;
  status: 'refunded' | 'partially_refunded';
}

const creditExceeded = () => new AppError(400, 'errors.validation_error', [{ field: 'amount', key: 'errors.credit_exceeds_invoice' }]);

/**
 * A credit note against an issued or paid invoice for `totalHalalas` (VAT included — the VAT part is derived at the
 * invoice's rate), numbered and chained like an invoice, of the invoice's e-invoice type (rule B17).
 *
 * Audit 2026-10-19 (AUD-12/16): the invoice row is locked and its credit re-added inside the numbering transaction, so two
 * credit notes at once never exceed the invoice; with `refund`, the payment's refunded amount moves in the same
 * transaction only if nothing was refunded since it was read (409 `errors.refund_unrecorded` otherwise — nothing written).
 */
export const creditNote = async (
  invoiceId: string,
  organization_id: string,
  input: { total_halalas: number; reason: string; payment_id?: string | null; admin_id?: string | null; refund?: RefundRecord },
  now: Date = new Date()
) => {
  const invoice = await repo.findInvoice(invoiceId, organization_id);
  if (!invoice || invoice.status === 'draft' || invoice.status === 'void') throw notFound('errors.not_found');
  const credited = invoice.credit_notes.reduce((sum, note) => sum + toHalalas(String(note.total)), 0);
  const total = toHalalas(String(invoice.total));
  if (input.total_halalas <= 0 || credited + input.total_halalas > total) throw creditExceeded();
  const guard = async (tx: Prisma.TransactionClient) => {
    const locked = await repo.lockInvoice(tx, invoice.id);
    if (!locked || locked.status === 'draft' || locked.status === 'void') throw notFound('errors.not_found');
    if (toHalalas(await repo.creditedTotal(tx, invoice.id)) + input.total_halalas > total) throw creditExceeded();
    const { refund } = input;
    if (refund && !(await repo.recordRefund(tx, refund.payment_id, refund.from, refund.to, refund.status))) throw conflict('errors.refund_unrecorded');
    return true;
  };
  const rate = Number(invoice.vat_rate);
  const subtotal = Math.floor((input.total_halalas * 100 * 2 + (100 + rate)) / (2 * (100 + rate)));
  const vat = input.total_halalas - subtotal;
  const year = riyadhYear(now);
  const type = (invoice.einvoice_type ?? 'simplified') as EInvoiceDocument['type'];
  const note = await repo.issueInChain(`pcn:${year}`, (n) => `PCN-${year}-${String(n).padStart(5, '0')}`, (place) => {
    const uuid = crypto.randomUUID();
    const document: EInvoiceDocument = {
      kind: 'credit_note',
      number: place.number,
      issued_at: now,
      type,
      seller: invoice.seller as unknown as Party,
      buyer: invoice.buyer as unknown as Party,
      lines: [{ description: input.reason.slice(0, 200), quantity: '1', unit_amount: fromHalalas(subtotal), amount: fromHalalas(subtotal) }],
      subtotal: fromHalalas(subtotal),
      vat: fromHalalas(vat),
      total: fromHalalas(input.total_halalas),
      currency: 'SAR',
      reference: { number: invoice.number ?? '', uuid: invoice.einvoice_uuid },
    };
    const prepared = prepare(document, { icv: place.icv, pih: place.pih, uuid });
    return {
      hash: prepared.hash,
      write: (tx) =>
        tx.platformCreditNote.create({
          data: {
            organization_id, invoice_id: invoice.id, number: place.number, subtotal: fromHalalas(subtotal), vat_amount: fromHalalas(vat),
            total: fromHalalas(input.total_halalas), reason: input.reason.slice(0, 300), payment_id: input.payment_id ?? null,
            // The credit carries the amount it credited and the revision the invoice line was charged at. The amount is expressed in the **same** minor
            // units as the digits and currency recorded beside it - both come from the line being credited - because a two-digit total written beside a
            // three-digit scale is a credit a thousandth of what was paid, in a row that looks consistent.
            charged_amount_minor: inScale(input.total_halalas, invoice.lines[0]?.charged_minor_digits ?? 2),
            charged_currency: invoice.lines[0]?.charged_currency ?? 'SAR',
            charged_minor_digits: invoice.lines[0]?.charged_minor_digits ?? 2,
            offer_revision_id: invoice.lines[0]?.offer_revision_id ?? null,
            einvoice_type: type, einvoice_status: 'pending', einvoice_uuid: uuid, einvoice_icv: place.icv, einvoice_pih: place.pih,
            einvoice_hash: prepared.hash, einvoice_qr: prepared.qr, einvoice_provider: einvoicingProvider().name,
            created_by_admin_id: input.admin_id ?? null, created_at: now,
          },
        }),
    };
  }, guard);
  if (!note) throw creditExceeded(); // the guard throws its own reason; never reached
  return submitCreditNote(note, invoice);
};

export const submitCreditNote = async (note: Prisma.PlatformCreditNoteGetPayload<object>, invoice: repo.InvoiceRow) => {
  const document: EInvoiceDocument = {
    kind: 'credit_note',
    number: note.number,
    issued_at: note.created_at,
    type: (note.einvoice_type ?? 'simplified') as EInvoiceDocument['type'],
    seller: invoice.seller as unknown as Party,
    buyer: invoice.buyer as unknown as Party,
    lines: [{ description: note.reason, quantity: '1', unit_amount: money(note.subtotal), amount: money(note.subtotal) }],
    subtotal: money(note.subtotal),
    vat: money(note.vat_amount),
    total: money(note.total),
    currency: 'SAR',
    reference: { number: invoice.number ?? '', uuid: invoice.einvoice_uuid },
  };
  try {
    const answer = await einvoicingProvider().submit(document, { icv: note.einvoice_icv ?? 0n, pih: note.einvoice_pih ?? '', uuid: note.einvoice_uuid ?? '' }, {
      hash: note.einvoice_hash ?? '', signature: '', qr: note.einvoice_qr ?? '',
    });
    return repo.updateCreditNote(note.id, {
      einvoice_status: answer.status, einvoice_message: answer.message ?? null, einvoice_submitted_at: new Date(),
      einvoice_reported_at: answer.status === 'reported' ? new Date() : null,
    });
  } catch (err) {
    logger.warn('Credit note e-invoice submission failed — left pending', { credit_note_id: note.id, error: (err as Error).message });
    return repo.updateCreditNote(note.id, { einvoice_status: 'pending', einvoice_submitted_at: new Date() });
  }
};

/** Bilingual line text for a plan period (stored on the line in both languages). */
export const planLine = (plan: { name: string; name_ar: string }, cycle: 'monthly' | 'yearly', start: Date, end: Date) => {
  const fmt = (lng: 'en' | 'ar', at: Date) => at.toLocaleDateString(lng === 'ar' ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric' });
  const text = (lng: 'en' | 'ar') =>
    i18next.getFixedT(lng)('billing_platform.plan_line', { plan: lng === 'ar' ? plan.name_ar : plan.name, cycle: i18next.getFixedT(lng)(`billing_platform.cycle_${cycle}`), from: fmt(lng, start), to: fmt(lng, end), interpolation: { escapeValue: false } });
  return { description: text('en'), description_ar: text('ar') };
};

export const prorationLine = (plan: { name: string; name_ar: string }, days: number, total: number) => {
  const text = (lng: 'en' | 'ar') =>
    i18next.getFixedT(lng)('billing_platform.proration_line', { plan: lng === 'ar' ? plan.name_ar : plan.name, days, total, interpolation: { escapeValue: false } });
  return { description: text('en'), description_ar: text('ar') };
};
