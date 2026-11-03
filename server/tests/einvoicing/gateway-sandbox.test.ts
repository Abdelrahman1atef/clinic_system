import { generateKeyAndCsr, sandboxZatcaGateway, setSandboxCertificateLifetimeDays, setSandboxFailure, checkNameOf, GatewayRejection, type CsrInput } from '../../src/shared/einvoicing';

/** 063 (contracts/gateway.md): the sandbox ZatcaGateway - one-time code rules, compliance checks, production certificate, report / clear and the failure modes. */
const csrInput: CsrInput = {
  environment: 'sandbox', commonName: 'TST-886431145-399999999900003', serial: '1-Clinic|2-Sys|3-ed22f1d8-e6a2-1118-9b58-d9a8f11e445f', vatNumber: '399999999900003',
  organizationName: 'Test Clinic', organizationUnit: 'Main', address: 'RRRD2929', businessCategory: 'Health', invoiceTypes: '0100',
};
const doc = (code: '388' | '381' | '383', subtype: '01' | '02') => `<Invoice><cbc:InvoiceTypeCode name="${subtype}00000">${code}</cbc:InvoiceTypeCode></Invoice>`;

describe('sandbox ZatcaGateway', () => {
  const gateway = sandboxZatcaGateway;
  afterEach(() => {
    setSandboxFailure('none');
    setSandboxCertificateLifetimeDays(365);
  });

  const onboard = async (types: 'simplified' | 'standard' | 'both' = 'simplified') => {
    const { csrPem } = generateKeyAndCsr(csrInput);
    const compliance = await gateway.requestComplianceCsid(csrPem, '123456', types);
    return { csrPem, compliance, creds: { certificatePem: compliance.certificatePem, secret: compliance.secret } };
  };

  it('classifies a document from its transaction type code', () => {
    expect(checkNameOf(doc('388', '02'))).toBe('simplified_invoice');
    expect(checkNameOf(doc('381', '02'))).toBe('simplified_credit_note');
    expect(checkNameOf(doc('383', '01'))).toBe('standard_debit_note');
    expect(checkNameOf('<Invoice/>')).toBeNull();
  });

  it('accepts the one-time code 123456, refuses 000000 as expired and any other as invalid', async () => {
    const { csrPem } = generateKeyAndCsr(csrInput);
    await expect(gateway.requestComplianceCsid(csrPem, '000000', 'simplified')).rejects.toMatchObject({ reason: 'otp_expired' });
    await expect(gateway.requestComplianceCsid(csrPem, '999999', 'simplified')).rejects.toMatchObject({ reason: 'otp_invalid' });
    const ok = await gateway.requestComplianceCsid(csrPem, '123456', 'simplified');
    expect(ok.certificatePem).toContain('BEGIN CERTIFICATE');
    expect(ok.secret.length).toBeGreaterThan(10);
  });

  it('keeps the production certificate back until every required check passed, then issues it', async () => {
    const { compliance, creds } = await onboard('simplified');
    await expect(gateway.requestProductionCsid(compliance.requestId, creds)).rejects.toMatchObject({ reason: 'checks_pending' });
    const first = await gateway.submitComplianceDocument(doc('388', '02'), 'h1', 'u1', creds);
    expect(first).toMatchObject({ passed: false, pendingChecks: ['simplified_credit_note', 'simplified_debit_note'] });
    await gateway.submitComplianceDocument(doc('381', '02'), 'h2', 'u2', creds);
    const last = await gateway.submitComplianceDocument(doc('383', '02'), 'h3', 'u3', creds);
    expect(last).toEqual({ passed: true, pendingChecks: [] });
    const production = await gateway.requestProductionCsid(compliance.requestId, creds);
    expect(production.certificatePem).toContain('BEGIN CERTIFICATE');
    expect(production.expiresAt.getTime()).toBeGreaterThan(Date.now() + 300 * 86_400_000);
  });

  it('asks for six checks when the unit issues both standard and simplified documents, and ignores a document that is not part of the list', async () => {
    const { creds } = await onboard('both');
    const answer = await gateway.submitComplianceDocument(doc('388', '02'), 'h', 'u', creds);
    expect(answer.pendingChecks).toHaveLength(5);
    const ignored = await gateway.submitComplianceDocument('<Invoice/>', 'h', 'u', creds);
    expect(ignored.passed).toBe(false);
    expect(ignored.pendingChecks).toHaveLength(5);
  });

  it('renews with a fresh one-time code and honours a short certificate lifetime', async () => {
    const { csrPem, creds } = await onboard();
    setSandboxCertificateLifetimeDays(20);
    const renewed = await gateway.renewProductionCsid(csrPem, '123456', creds);
    expect(renewed.expiresAt.getTime()).toBeLessThan(Date.now() + 21 * 86_400_000);
    await expect(gateway.renewProductionCsid(csrPem, '000000', creds)).rejects.toBeInstanceOf(GatewayRejection);
  });

  it('reports and clears following the failure switch, and answers duplicate for a hash seen before', async () => {
    const { creds } = await onboard();
    expect(await gateway.report('<x/>', 'hash-1', 'u', creds)).toEqual({ status: 'accepted' });
    expect(await gateway.report('<x/>', 'hash-1', 'u', creds)).toEqual({ status: 'duplicate' });
    expect(await gateway.clear('<y/>', 'hash-2', 'u', creds)).toMatchObject({ status: 'accepted', clearedXml: '<y/>' });
    setSandboxFailure('reject');
    expect(await gateway.report('<z/>', 'hash-3', 'u', creds)).toMatchObject({ status: 'rejected' });
    setSandboxFailure('unavailable');
    await expect(gateway.report('<z/>', 'hash-4', 'u', creds)).rejects.toThrow(/unavailable/);
    await expect(gateway.clear('<z/>', 'hash-5', 'u', creds)).rejects.toThrow(/unavailable/);
  });
});
