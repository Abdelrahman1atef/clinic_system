import type { Prisma } from '@prisma/client';

/**
 * 063 (MVP v1.63 §12 rule 43; plan.md): the seam between billing and clinic e-invoicing, like `clinical-hooks` and `checkin-payment`. The invoice module
 * calls `runBeforeIssue` and `runOnIssued` inside its issue (and credit-note) transaction and never imports the e-invoicing module; the module registers its
 * handlers once at boot. With nothing registered (the CLIs, the platform, tests of other modules) both are no-ops and the document mode stays `none`.
 *
 * LOCK ORDER (data-model.md): `runOnIssued` must be the LAST thing the caller does in its transaction, after every other write - it takes the unit's chain
 * row `FOR UPDATE`, and a row lock lasts until COMMIT.
 */
export type EInvoiceMode = 'none' | 'phase1' | 'phase2';

export interface EInvoiceIssueContext {
  tx: Prisma.TransactionClient;
  organization_id: string;
  actor_id: string;
  branch_id: string;
  kind: 'invoice' | 'credit_note';
  /** The invoice id, or the credit note id. */
  record_id: string;
  /** The one instant of the issue: the printed time and the document time are the same. */
  issued_at: Date;
}

/** What an invoice answer shows of its documents: no XML, no key - the QR text and the state. */
export interface EInvoiceDocumentSummary {
  id: string;
  /** Set on a credit note's document: which note it belongs to (the print of the note draws its own QR). */
  credit_note_id: string | null;
  kind: 'invoice' | 'credit_note';
  buyer_kind: 'patient' | 'insurer';
  doc_type: 'simplified' | 'standard';
  status: 'pending' | 'reported' | 'cleared' | 'rejected';
  qr: string;
  /** A sandbox document is a test document: it is marked on the print and never counts for ZATCA. */
  test: boolean;
  zatca_message: string | null;
  /** The instant of the document - the printed time of the invoice (Annex 2: date and time of issue). */
  issued_at: string;
}

/** The seller as the document names it (Annex 2: name, address, VAT number) - read from the clinic's e-invoicing settings. */
export interface EInvoiceSeller {
  name: string;
  name_en: string | null;
  vat_number: string | null;
  cr_number: string | null;
  address: string;
}

export interface EInvoiceHooks {
  /** May refuse the issue (throws an `AppError`): certificate gate, unsupported lines, missing buyer ID, amount mismatch. */
  beforeIssue(ctx: EInvoiceIssueContext): Promise<void>;
  /** Creates the document(s) in the caller's transaction and answers the mode to stamp on the invoice / credit note. */
  onIssued(ctx: EInvoiceIssueContext): Promise<{ mode: EInvoiceMode }>;
  /** The documents of an invoice (and of its credit notes), for the invoice page and print. */
  documentsOf(organization_id: string, invoice_id: string): Promise<EInvoiceDocumentSummary[]>;
  /** The seller block of the print; `null` while the clinic has not entered its e-invoicing details. */
  sellerOf(organization_id: string): Promise<EInvoiceSeller | null>;
}

let hooks: EInvoiceHooks | null = null;

export const registerEInvoiceHooks = (registered: EInvoiceHooks | null) => {
  hooks = registered;
};

export const runBeforeIssue = async (ctx: EInvoiceIssueContext): Promise<void> => {
  if (hooks) await hooks.beforeIssue(ctx);
};

export const runOnIssued = async (ctx: EInvoiceIssueContext): Promise<{ mode: EInvoiceMode }> => (hooks ? hooks.onIssued(ctx) : { mode: 'none' });

export const runSellerOf = async (organization_id: string): Promise<EInvoiceSeller | null> => (hooks ? hooks.sellerOf(organization_id) : null);

export const runDocumentsOf = async (organization_id: string, invoice_id: string): Promise<EInvoiceDocumentSummary[]> => (hooks ? hooks.documentsOf(organization_id, invoice_id) : []);
