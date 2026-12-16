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

// ---- 063 (MVP v1.63 §12 rule 43; specs/063-clinic-einvoicing/contracts/gateway.md): the clinic's port to ZATCA ------------------------------------
// The platform keeps using `EInvoicingProvider.submit` above (unchanged). A clinic onboards a solution unit and then reports / clears its own signed
// XML documents through `ZatcaGateway`; the sandbox implements it in-process, `zatca-gateway.ts` over HTTPS.

/** The unit's API credentials: the issued certificate is the client id, the issued secret the password (Basic auth, Security Features Standard section 5). */
export interface UnitCredentials {
  certificatePem: string;
  secret: string;
}

export interface IssuedCertificate {
  certificatePem: string;
  secret: string;
  requestId: string;
}

export interface ProductionCertificate extends IssuedCertificate {
  expiresAt: Date;
}

/** Which invoice types the unit will issue - decides the compliance checks ZATCA asks for. */
export type UnitInvoiceTypes = 'simplified' | 'standard' | 'both';

export interface ComplianceResult {
  passed: boolean;
  /** The checks still required (named like `simplified_invoice`, `standard_credit_note`) - the screen follows this list, not a fixed count. */
  pendingChecks: string[];
  message?: string;
}

/** `unauthorized` = ZATCA refused the credentials themselves (401 / 403: an expired or wrong CSID secret) - the document is fine, so it is neither accepted nor rejected. */
export type GatewayAnswer = { status: 'accepted' | 'rejected' | 'duplicate' | 'unauthorized'; message?: string };

/** ZATCA (or the sandbox) refused the request for a reason the user can act on (a wrong or expired one-time code, a failed check). Not thrown for an outage. */
export class GatewayRejection extends Error {
  constructor(
    readonly reason: 'otp_invalid' | 'otp_expired' | 'checks_pending' | 'rejected' | 'certificate_unreadable',
    message: string
  ) {
    super(message);
    this.name = 'GatewayRejection';
  }
}

export interface ZatcaGateway {
  readonly name: 'sandbox' | 'zatca';
  requestComplianceCsid(csrPem: string, otp: string, invoiceTypes: UnitInvoiceTypes): Promise<IssuedCertificate>;
  submitComplianceDocument(xml: string, hash: string, uuid: string, creds: UnitCredentials): Promise<ComplianceResult>;
  requestProductionCsid(requestId: string, creds: UnitCredentials): Promise<ProductionCertificate>;
  renewProductionCsid(csrPem: string, otp: string, creds: UnitCredentials): Promise<ProductionCertificate>;
  /** Simplified documents. Unreachable, 429 or 5xx: THROWS (the document stays pending). Only a validation refusal (400) is `status: 'rejected'`; a refused credential (401 / 403) is `status: 'unauthorized'`. */
  report(xml: string, hash: string, uuid: string, creds: UnitCredentials): Promise<GatewayAnswer>;
  /** Standard documents; the answer may carry ZATCA's stamped copy and its QR. */
  clear(xml: string, hash: string, uuid: string, creds: UnitCredentials): Promise<GatewayAnswer & { clearedXml?: string; clearedQr?: string }>;
}
