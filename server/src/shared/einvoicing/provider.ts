/**
 * 032 (MVP v1.27 §25 rules B16–B17; research R8): the e-invoicing seam. Our side prepares each document — its place in
 * the chain (counter, previous hash, UUID), its hash, signature and the Phase 2 QR — and the provider clears a standard
 * invoice or records the report of a simplified one. A sandbox provider stands in until ZATCA onboarding (the operator's
 * solution unit and CSID); the real provider implements `submit`.
 */
export type EInvoiceType = 'standard' | 'simplified';

export interface Party {
  name: string;
  name_ar?: string | null;
  vat_number?: string | null;
  cr_number?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
}

export interface DocumentLine {
  description: string;
  quantity: string;
  unit_amount: string;
  amount: string;
}

export interface EInvoiceDocument {
  kind: 'invoice' | 'credit_note';
  number: string;
  issued_at: Date;
  type: EInvoiceType;
  seller: Party;
  buyer: Party;
  lines: DocumentLine[];
  subtotal: string;
  vat: string;
  total: string;
  currency: 'SAR';
  /** A credit note's original invoice. */
  reference?: { number: string; uuid: string | null } | null;
}

/** The document's place in the operator's chain (rule B16). */
export interface ChainPlace {
  icv: bigint;
  pih: string;
  uuid: string;
}

export interface PreparedDocument {
  hash: string;
  signature: string;
  qr: string;
}

export interface Submission {
  status: 'cleared' | 'reported' | 'rejected';
  message?: string;
}

export interface EInvoicingProvider {
  readonly name: string;
  /** Clears (standard) or reports (simplified); throws when the provider cannot be reached (the document stays pending). */
  submit(document: EInvoiceDocument, place: ChainPlace, prepared: PreparedDocument): Promise<Submission>;
}
