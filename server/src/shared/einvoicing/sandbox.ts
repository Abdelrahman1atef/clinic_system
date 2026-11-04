import crypto from 'crypto';
import { KJUR } from 'jsrsasign';
import { readOwnCsr } from './csr';
import {
  GatewayRejection,
  type ComplianceResult,
  type EInvoicingProvider,
  type GatewayAnswer,
  type IssuedCertificate,
  type ProductionCertificate,
  type Submission,
  type UnitCredentials,
  type UnitInvoiceTypes,
  type ZatcaGateway,
} from './provider';

/**
 * 032 (research R8): the sandbox e-invoicing provider — clears every standard invoice and records the report of every
 * simplified one, as the real provider will once ZATCA onboarding is done. `setSandboxFailure` makes it unreachable
 * (documents stay pending and are retried) or rejecting (finance sees the message) for tests and walks.
 */
type FailureMode = 'none' | 'unavailable' | 'reject' | 'unauthorized';

let failure: FailureMode = 'none';

export const setSandboxFailure = (mode: FailureMode) => {
  failure = mode;
};

export const sandboxEInvoicing: EInvoicingProvider = {
  name: 'sandbox',
  async submit(document): Promise<Submission> {
    if (failure === 'unavailable') throw new Error('Sandbox e-invoicing provider unavailable');
    if (failure === 'reject') return { status: 'rejected', message: 'Sandbox rejection: buyer VAT number is not valid' };
    return document.type === 'standard' ? { status: 'cleared' } : { status: 'reported' };
  },
};

// ---- 063: the sandbox ZatcaGateway (specs/063-clinic-einvoicing/contracts/gateway.md) ---------------------------------------------------------
// Deterministic and in-process, for tests, demos and a clinic's Sandbox environment. One-time code `123456` is accepted, `000000` is "expired", any other is
// refused. Each required compliance check passes once; the production certificate is issued only after all of them. `report` / `clear` follow the same
// `setSandboxFailure` switch as the platform sandbox above and answer `duplicate` for a hash already seen.

/** The sandbox's own certificate authority - a test key, never trusted by anything. */
let authority: { privateKeyPem: string } | null = null;
const authorityKey = () => {
  if (!authority) authority = { privateKeyPem: crypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
  return authority.privateKeyPem;
};

let certificateLifetimeDays = 365;
/** Tests and walks: how long the next production certificate lives (a short one exercises expiry and the 30-day notice). */
export const setSandboxCertificateLifetimeDays = (days: number) => {
  certificateLifetimeDays = days;
};

const asn1Time = (date: Date) => date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z';

const issueCertificate = (csrPem: string, days: number): { certificatePem: string; expiresAt: Date } => {
  const { subject, publicKeyPem } = readOwnCsr(csrPem);
  const notBefore = new Date();
  const expiresAt = new Date(notBefore.getTime() + days * 86_400_000);
  const certificate = new KJUR.asn1.x509.Certificate({
    version: 3,
    serial: { hex: crypto.randomBytes(8).toString('hex') },
    issuer: { str: '/CN=Sandbox ZATCA CA' },
    notbefore: asn1Time(notBefore),
    notafter: asn1Time(expiresAt),
    subject: { str: subject },
    sbjpubkey: publicKeyPem,
    sigalg: 'SHA256withECDSA',
    cakey: authorityKey(),
  } as never);
  return { certificatePem: certificate.getPEM(), expiresAt };
};

interface SandboxRequest {
  csrPem: string;
  required: Set<string>;
  passed: Set<string>;
}
/** Compliance requests by the id handed out with the compliance certificate; a document finds its request by the certificate it is submitted under. */
const requests = new Map<string, SandboxRequest>();
const requestOfCertificate = new Map<string, string>();
const seenHashes = new Set<string>();

const requiredChecks = (types: UnitInvoiceTypes): string[] => {
  const of = (family: 'simplified' | 'standard') => [`${family}_invoice`, `${family}_credit_note`, `${family}_debit_note`];
  return types === 'both' ? [...of('standard'), ...of('simplified')] : of(types);
};

/** The check a document satisfies, read from its transaction type code (`<cbc:InvoiceTypeCode name="0200000">388`). */
export const checkNameOf = (xml: string): string | null => {
  const match = /<cbc:InvoiceTypeCode[^>]*\bname="(\d{2})\d{5}"[^>]*>(\d{3})</.exec(xml);
  if (!match) return null;
  const family = match[1] === '01' ? 'standard' : match[1] === '02' ? 'simplified' : null;
  const kind = ({ '388': 'invoice', '381': 'credit_note', '383': 'debit_note' } as Record<string, string>)[match[2]];
  return family && kind ? `${family}_${kind}` : null;
};

const unavailableOrReject = (): GatewayAnswer | null => {
  if (failure === 'unavailable') throw new Error('Sandbox e-invoicing provider unavailable');
  if (failure === 'reject') return { status: 'rejected', message: 'Sandbox rejection: buyer VAT number is not valid' };
  if (failure === 'unauthorized') return { status: 'unauthorized', message: 'Sandbox: the certificate or secret was refused' };
  return null;
};

const otpProblem = (otp: string): GatewayRejection | null => {
  if (otp === '000000') return new GatewayRejection('otp_expired', 'The one-time code has expired - generate a new one in the Fatoora portal.');
  if (otp !== '123456') return new GatewayRejection('otp_invalid', 'The one-time code is not valid.');
  return null;
};

export const sandboxZatcaGateway: ZatcaGateway = {
  name: 'sandbox',

  async requestComplianceCsid(csrPem, otp, invoiceTypes): Promise<IssuedCertificate> {
    if (failure === 'unavailable') throw new Error('Sandbox e-invoicing provider unavailable');
    const problem = otpProblem(otp);
    if (problem) throw problem;
    const requestId = crypto.randomUUID();
    requests.set(requestId, { csrPem, required: new Set(requiredChecks(invoiceTypes)), passed: new Set() });
    const { certificatePem } = issueCertificate(csrPem, 1);
    requestOfCertificate.set(certificatePem, requestId);
    return { certificatePem, secret: crypto.randomBytes(24).toString('base64'), requestId };
  },

  async submitComplianceDocument(xml, _hash, _uuid, creds: UnitCredentials): Promise<ComplianceResult> {
    if (failure === 'unavailable') throw new Error('Sandbox e-invoicing provider unavailable');
    const requestId = requestOfCertificate.get(creds.certificatePem);
    const target = requestId ? requests.get(requestId) : undefined;
    if (!target) throw new GatewayRejection('rejected', 'Unknown compliance request.');
    const name = checkNameOf(xml);
    const stillRequired = () => [...target.required].filter((c) => !target.passed.has(c));
    if (!name || !target.required.has(name)) return { passed: false, pendingChecks: stillRequired(), message: 'This document type is not part of the compliance checks.' };
    target.passed.add(name);
    return { passed: stillRequired().length === 0, pendingChecks: stillRequired() };
  },

  async requestProductionCsid(requestId, creds): Promise<ProductionCertificate> {
    if (failure === 'unavailable') throw new Error('Sandbox e-invoicing provider unavailable');
    const request = requests.get(requestId);
    if (!request || creds.certificatePem.length === 0) throw new GatewayRejection('rejected', 'Unknown compliance request.');
    const pending = [...request.required].filter((c) => !request.passed.has(c));
    if (pending.length > 0) throw new GatewayRejection('checks_pending', `Compliance checks still required: ${pending.join(', ')}`);
    const { certificatePem, expiresAt } = issueCertificate(request.csrPem, certificateLifetimeDays);
    return { certificatePem, secret: crypto.randomBytes(24).toString('base64'), requestId: crypto.randomUUID(), expiresAt };
  },

  async renewProductionCsid(csrPem, otp, creds): Promise<ProductionCertificate> {
    if (failure === 'unavailable') throw new Error('Sandbox e-invoicing provider unavailable');
    const problem = otpProblem(otp);
    if (problem) throw problem;
    if (creds.certificatePem.length === 0) throw new GatewayRejection('rejected', 'The unit has no certificate to renew.');
    const { certificatePem, expiresAt } = issueCertificate(csrPem, certificateLifetimeDays);
    return { certificatePem, secret: crypto.randomBytes(24).toString('base64'), requestId: crypto.randomUUID(), expiresAt };
  },

  async report(_xml, hash): Promise<GatewayAnswer> {
    const refused = unavailableOrReject();
    if (refused) return refused;
    if (seenHashes.has(hash)) return { status: 'duplicate' };
    seenHashes.add(hash);
    return { status: 'accepted' };
  },

  async clear(xml, hash) {
    const refused = unavailableOrReject();
    if (refused) return refused;
    if (seenHashes.has(hash)) return { status: 'duplicate' as const };
    seenHashes.add(hash);
    // The sandbox stamps nothing: it hands back the same XML as the cleared copy.
    return { status: 'accepted' as const, clearedXml: xml };
  },
};
