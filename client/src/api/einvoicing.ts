import api, { ApiError } from './client';

/**
 * 063 (MVP v1.63 §12 rule 43, specs/063-clinic-einvoicing/contracts/api.md): the clinic's ZATCA e-invoicing - settings, the onboarding steps, the switch,
 * the certificate and the documents. The server never returns a key, a secret or a request: nothing here can show one.
 */
export type EInvoiceEnvironment = 'sandbox' | 'simulation' | 'production';
export type EInvoiceStepState = 'done' | 'current' | 'todo';
export type EInvoiceStep = 'tax_details' | 'unit' | 'compliance_csid' | 'compliance_checks' | 'production_csid';
export type EInvoiceDocStatus = 'pending' | 'reported' | 'cleared' | 'rejected';
export type EInvoiceMode = 'none' | 'phase1' | 'phase2';

/** The ways forward a refused issue names (spec FR-032): the patient's ID, admitting without payment, or the certificate. */
export type EInvoiceFix = 'patient_national_id' | 'admit_unpaid' | 'renew_certificate' | 'emergency_switch';
const FIXES: readonly string[] = ['patient_national_id', 'admit_unpaid', 'renew_certificate', 'emergency_switch'];

/**
 * 063: the ways forward of an issue the e-invoicing refused (`error.fix` on a 409, and on the 422 the onboarding steps answer);
 * null for any other error. #57: an unreadable certificate is a 422 at the onboarding step and a 409 at issue, and both name
 * `renew_certificate`, so the fix is read from either status.
 */
export const einvoiceRefusalFix = (err: unknown): EInvoiceFix[] | null => {
  if (!(err instanceof ApiError) || (err.status !== 409 && err.status !== 422) || !err.details || typeof err.details !== 'object') return null;
  const fix = (err.details as { fix?: unknown }).fix;
  if (!Array.isArray(fix)) return null;
  const known = fix.filter((f): f is EInvoiceFix => typeof f === 'string' && FIXES.includes(f));
  return known.length > 0 ? known : null;
};

export interface EInvoiceSettings {
  enabled: boolean;
  environment: EInvoiceEnvironment;
  vat_number: string | null;
  legal_name: string | null;
  legal_name_en: string | null;
  address_building: string | null;
  address_street: string | null;
  address_district: string | null;
  address_city: string | null;
  address_postal: string | null;
  cr_number: string | null;
  insurer_share_mode: 'patient_only' | 'split';
  emergency_phase1: boolean;
  emergency_phase1_since: string | null;
}

export interface EInvoiceUnit {
  id: string;
  environment: EInvoiceEnvironment;
  status: 'registered' | 'compliance' | 'onboarded' | 'revoked' | 'expired';
  certificate_expires_at: string | null;
  compliance_checks: string[];
  last_icv: string;
  onboarded_at: string | null;
  revoked_at: string | null;
}

export interface EInvoiceStatus {
  settings: EInvoiceSettings | null;
  unit: EInvoiceUnit | null;
  decision: 'off' | 'allow' | 'allow_phase1' | 'block';
  certificate: { expires_at: string | null; days_left: number | null; notice_days: number[]; expired: boolean };
  counts: Record<EInvoiceDocStatus, number>;
  oldest_pending_at: string | null;
  steps: { step: EInvoiceStep; state: EInvoiceStepState }[];
  missing_tax_details: string[];
  /** T045: the drafts that would refuse an issue - an exempt service line (named) and a citizen without a citizen national ID. */
  attention?: {
    exempt_lines: { invoice_id: string; services: string[] }[];
    missing_buyer_ids: { invoice_id: string; patient_id: string; patient_number: string; name: string }[];
  };
}

export type TaxDetails = Partial<Pick<EInvoiceSettings, 'vat_number' | 'legal_name' | 'legal_name_en' | 'address_building' | 'address_street' | 'address_district' | 'address_city' | 'address_postal' | 'cr_number' | 'environment'>>;

export interface ComplianceResult {
  passed: boolean;
  pending: string[];
  results: { name: string; passed: boolean; message?: string }[];
}

export interface EInvoiceDocumentRow {
  id: string;
  invoice_id: string | null;
  credit_note_id: string | null;
  kind: 'invoice' | 'credit_note';
  buyer_kind: 'patient' | 'insurer';
  doc_type: 'simplified' | 'standard';
  icv: string;
  total: string;
  vat_total: string;
  issued_at: string;
  status: EInvoiceDocStatus;
  first_pending_at: string;
  attempts: number;
  reported_at: string | null;
  zatca_message: string | null;
  environment: EInvoiceEnvironment;
}

/** The seller exactly as one signed document names it (Annex 2), snapshotted when the document was issued - a reprint never follows later changes of the settings. */
export interface EInvoiceSeller {
  name: string;
  name_en: string | null;
  vat_number: string | null;
  cr_number: string | null;
  address: { building: string; street: string; district: string; city: string; postal: string };
}

/** What a printed e-invoice shows besides the seller: the lines, tax subtotals and totals exactly as the signed XML carries them (amounts as text, two decimals). */
export interface EInvoicePrint {
  lines: { id: number; name: string; quantity: string; unit_price: string; discount: string | null; taxable: string; vat_rate: string; vat_amount: string; total: string }[];
  subtotals: { category: string; rate: string; taxable: string; vat: string; exemption: string | null }[];
  totals: { taxable: string; vat: string; total: string };
  /** The buyer's name and national ID: only for private healthcare to a citizen, else null. */
  buyer: { name: string; national_id: string } | null;
}

/** A Phase 1 invoice or credit note has no signed XML: its own seller and basic QR (tags 1-5), fixed when it was issued. */
export interface EInvoicePhase1 {
  seller: EInvoiceSeller;
  qr: string;
}

/** What an invoice answer shows of its documents (no XML). */
export interface InvoiceEInvoice {
  mode: EInvoiceMode;
  phase1?: EInvoicePhase1 | null;
  documents: { id: string; issued_at: string; seller: EInvoiceSeller; print: EInvoicePrint | null; credit_note_id: string | null; kind: 'invoice' | 'credit_note'; buyer_kind: 'patient' | 'insurer'; doc_type: 'simplified' | 'standard'; status: EInvoiceDocStatus; qr: string; test: boolean; zatca_message: string | null }[];
}

export const getStatus = async (): Promise<EInvoiceStatus> => (await api.get<EInvoiceStatus>('/einvoicing/status')).data;
export const saveSettings = async (body: TaxDetails): Promise<EInvoiceStatus> => (await api.put<EInvoiceStatus>('/einvoicing/settings', body)).data;
export const startOnboarding = async (): Promise<void> => void (await api.post('/einvoicing/onboarding/start'));
export const complianceCsid = async (otp: string): Promise<void> => void (await api.post('/einvoicing/onboarding/compliance-csid', { otp }));
export const complianceChecks = async (): Promise<ComplianceResult> => (await api.post<ComplianceResult>('/einvoicing/onboarding/compliance-checks')).data;
export const productionCsid = async (): Promise<void> => void (await api.post('/einvoicing/onboarding/production-csid'));
export const renewCertificate = async (otp: string): Promise<void> => void (await api.post('/einvoicing/certificate/renew', { otp }));
export const revokeCertificate = async (reason: string): Promise<void> => void (await api.post('/einvoicing/certificate/revoke', { confirm: true, reason }));
export const setSwitch = async (enabled: boolean): Promise<EInvoiceStatus> => (await api.put<EInvoiceStatus>('/einvoicing/switch', { enabled })).data;
export const setEmergency = async (on: boolean, reason: string): Promise<EInvoiceStatus> => (await api.put<EInvoiceStatus>('/einvoicing/emergency', { on, reason })).data;

export interface DocumentQuery {
  status?: EInvoiceDocStatus;
  kind?: 'invoice' | 'credit_note';
  invoice_id?: string;
  skip?: number;
  take?: number;
}
export const listDocuments = async (query: DocumentQuery = {}): Promise<{ items: EInvoiceDocumentRow[]; total: number }> =>
  (await api.get<{ items: EInvoiceDocumentRow[]; total: number }>('/einvoicing/documents', { params: query })).data;
export const retryDocument = async (id: string): Promise<EInvoiceDocumentRow> => (await api.post<EInvoiceDocumentRow>(`/einvoicing/documents/${id}/retry`)).data;
export const downloadXml = async (id: string): Promise<Blob> => (await api.get<Blob>(`/einvoicing/documents/${id}/xml`, { responseType: 'blob' })).data;
export const creditAndReissue = async (invoiceId: string, reason: string): Promise<{ credit_note: { id: string }; draft: { id: string } | null }> =>
  (await api.post<{ credit_note: { id: string }; draft: { id: string } | null }>(`/invoices/${invoiceId}/credit-and-reissue`, { reason })).data;
