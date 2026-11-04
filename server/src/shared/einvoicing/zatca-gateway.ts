import { X509 } from 'jsrsasign';
import { timedCall } from '../log/outbound';
import {
  GatewayRejection,
  type ComplianceResult,
  type GatewayAnswer,
  type IssuedCertificate,
  type ProductionCertificate,
  type UnitCredentials,
  type UnitInvoiceTypes,
  type ZatcaGateway,
} from './provider';

/**
 * 063 (MVP v1.63 §12 rule 43; specs/063-clinic-einvoicing/contracts/gateway.md, research R7): the real gateway to ZATCA's Fatoora platform over HTTPS.
 * Paths, headers and answer shapes follow ZATCA's published integration behaviour as described by its developer community; they are CONFIRMED against the
 * simulation portal on the first real walk (research R10 item 4), which is why the base URL, timeouts and every path live in this one file. Only simulation
 * and production reach this code - the sandbox environment uses `sandboxZatcaGateway` and never the network.
 *
 * SAFE USE: ZATCA's answers are JSON only; no XML that came from outside is ever parsed. Nothing here logs a body, a certificate or a secret.
 */

export type ZatcaEnvironment = 'simulation' | 'production';

const BASE: Record<ZatcaEnvironment, string> = {
  simulation: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation',
  production: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core',
};

const TIMEOUT_MS = { onboarding: 10_000, report: 8_000, clear: 5_000 } as const;

const pemBody = (pem: string) => pem.replace(/-----[A-Z ]+-----|\s/g, '');
const toPem = (body: string) => `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)?.join('\n') ?? body}\n-----END CERTIFICATE-----\n`;

/** ZATCA's "binary security token" is the Base64 of the certificate's own Base64 text; the Basic credentials are that token and the secret. */
const tokenOf = (certificatePem: string) => Buffer.from(pemBody(certificatePem)).toString('base64');
const certificateOf = (token: string) => toPem(Buffer.from(token, 'base64').toString('utf8'));
const basic = (creds: UnitCredentials) => `Basic ${Buffer.from(`${tokenOf(creds.certificatePem)}:${creds.secret}`).toString('base64')}`;

/** `notAfter` of a certificate as a Date (jsrsasign gives `YYMMDDHHmmssZ`). */
const expiryOf = (certificatePem: string): Date => {
  const x509 = new X509();
  x509.readCertPEM(certificatePem);
  const t = x509.getNotAfter();
  return new Date(Date.UTC(2000 + Number(t.slice(0, 2)), Number(t.slice(2, 4)) - 1, Number(t.slice(4, 6)), Number(t.slice(6, 8)), Number(t.slice(8, 10)), Number(t.slice(10, 12))));
};

interface Json {
  [key: string]: unknown;
}

const call = async (environment: ZatcaEnvironment, operation: string, method: string, path: string, headers: Record<string, string>, body: unknown, timeoutMs: number) =>
  timedCall('einvoicing', operation, async () => {
    const response = await fetch(`${BASE[environment]}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'Accept-Version': 'V2', 'Accept-Language': 'en', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const parsed = (await response.json().catch(() => ({}))) as Json;
    if (response.status >= 500) throw new Error(`ZATCA ${operation} answered ${response.status}`); // unreachable-like: the caller keeps the document pending
    return { status: response.status, body: parsed };
  });

/**
 * What an answer other than accepted / duplicate means for ONE document. Only 400 is a refusal of the document itself (a validation error): it is final.
 * 401 / 403 say the credentials were refused (an expired or wrong CSID secret) - every document of the unit would be refused the same way, so none is
 * rejected. Anything else (429, 404, an unexpected status) THROWS: the document stays pending and is tried again later. Audit finding of the 063 review.
 */
const refusalOf = (status: number, body: Json, operation: string): GatewayAnswer => {
  if (status === 400) return { status: 'rejected', message: messageOf(body) };
  if (status === 401 || status === 403) return { status: 'unauthorized', message: messageOf(body) };
  throw new Error(`ZATCA ${operation} answered ${status}`);
};

/** The first validation error ZATCA names, short enough to show the Owner. */
const messageOf = (body: Json): string => {
  const results = body.validationResults as { errorMessages?: { message?: string }[]; warningMessages?: { message?: string }[] } | undefined;
  const first = results?.errorMessages?.[0]?.message ?? results?.warningMessages?.[0]?.message ?? (body.message as string | undefined) ?? (body.error as string | undefined);
  return String(first ?? 'ZATCA refused the request').slice(0, 500);
};

const issued = (body: Json): IssuedCertificate => ({
  certificatePem: certificateOf(String(body.binarySecurityToken)),
  secret: String(body.secret),
  requestId: String(body.requestID),
});

export const zatcaGateway = (environment: ZatcaEnvironment): ZatcaGateway => ({
  name: 'zatca',

  async requestComplianceCsid(csrPem, otp, _types: UnitInvoiceTypes) {
    const { status, body } = await call(environment, 'compliance', 'POST', '/compliance', { OTP: otp }, { csr: Buffer.from(csrPem).toString('base64') }, TIMEOUT_MS.onboarding);
    if (status === 200) return issued(body);
    throw new GatewayRejection(status === 400 && /otp/i.test(messageOf(body)) ? 'otp_invalid' : 'rejected', messageOf(body));
  },

  async submitComplianceDocument(xml, hash, uuid, creds): Promise<ComplianceResult> {
    const { status, body } = await call(environment, 'compliance.invoice', 'POST', '/compliance/invoices', { Authorization: basic(creds) }, { invoiceHash: hash, uuid, invoice: Buffer.from(xml).toString('base64') }, TIMEOUT_MS.onboarding);
    const results = body.validationResults as { status?: string } | undefined;
    const passed = (status === 200 || status === 202) && results?.status !== 'ERROR';
    return { passed, pendingChecks: [], message: passed ? undefined : messageOf(body) };
  },

  async requestProductionCsid(requestId, creds): Promise<ProductionCertificate> {
    const { status, body } = await call(environment, 'production.csid', 'POST', '/production/csids', { Authorization: basic(creds) }, { compliance_request_id: requestId }, TIMEOUT_MS.onboarding);
    if (status !== 200) throw new GatewayRejection(/missing-compliancesteps|compliance/i.test(JSON.stringify(body)) ? 'checks_pending' : 'rejected', messageOf(body));
    const certificate = issued(body);
    return { ...certificate, expiresAt: expiryOf(certificate.certificatePem) };
  },

  async renewProductionCsid(csrPem, otp, creds): Promise<ProductionCertificate> {
    const { status, body } = await call(environment, 'production.renew', 'PATCH', '/production/csids', { OTP: otp, Authorization: basic(creds) }, { csr: Buffer.from(csrPem).toString('base64') }, TIMEOUT_MS.onboarding);
    if (status !== 200) throw new GatewayRejection(/otp/i.test(messageOf(body)) ? 'otp_invalid' : 'rejected', messageOf(body));
    const certificate = issued(body);
    return { ...certificate, expiresAt: expiryOf(certificate.certificatePem) };
  },

  async report(xml, hash, uuid, creds): Promise<GatewayAnswer> {
    const { status, body } = await call(environment, 'report', 'POST', '/invoices/reporting/single', { Authorization: basic(creds), 'Clearance-Status': '0' }, { invoiceHash: hash, uuid, invoice: Buffer.from(xml).toString('base64') }, TIMEOUT_MS.report);
    if (status === 200 || status === 202) return { status: 'accepted', message: status === 202 ? messageOf(body) : undefined };
    if (status === 409) return { status: 'duplicate', message: messageOf(body) };
    return refusalOf(status, body, 'report');
  },

  async clear(xml, hash, uuid, creds) {
    const { status, body } = await call(environment, 'clear', 'POST', '/invoices/clearance/single', { Authorization: basic(creds), 'Clearance-Status': '1' }, { invoiceHash: hash, uuid, invoice: Buffer.from(xml).toString('base64') }, TIMEOUT_MS.clear);
    if (status === 200 || status === 202) {
      const cleared = typeof body.clearedInvoice === 'string' ? Buffer.from(body.clearedInvoice, 'base64').toString('utf8') : undefined;
      return { status: 'accepted' as const, clearedXml: cleared };
    }
    if (status === 409) return { status: 'duplicate' as const, message: messageOf(body) };
    return refusalOf(status, body, 'clear');
  },
});
