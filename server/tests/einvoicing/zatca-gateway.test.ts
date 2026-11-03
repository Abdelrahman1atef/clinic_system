import { zatcaGateway, generateKeyAndCsr, sandboxZatcaGateway, GatewayRejection } from '../../src/shared/einvoicing';

/**
 * 063 T025 (contracts/gateway.md): the real ZATCA client against recorded answers - paths, headers, Basic credentials, and the mapping of every kind of answer
 * (accepted / duplicate / rejected / OTP problem / pending checks / outage). `fetch` is replaced; nothing here touches the network.
 */
type Reply = { status: number; body: unknown };
const calls: { url: string; init: RequestInit }[] = [];
let next: Reply | Error = { status: 200, body: {} };
const realFetch = global.fetch;

beforeEach(() => {
  calls.length = 0;
  next = { status: 200, body: {} };
  global.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    if (next instanceof Error) throw next;
    return { status: next.status, json: async () => next && !(next instanceof Error) && next.body } as Response;
  }) as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

const csr = generateKeyAndCsr({
  environment: 'simulation', commonName: 'PRE-886431145-399999999900003', serial: '1-Clinic|2-Sys|3-ed22f1d8-e6a2-1118-9b58-d9a8f11e445f', vatNumber: '399999999900003',
  organizationName: 'Test Clinic', organizationUnit: 'Main', address: 'RRRD2929', businessCategory: 'Health', invoiceTypes: '0100',
});

/** A real-looking certificate and secret, made by the sandbox so the expiry reader has something to parse. */
const issuedBySandbox = async () => {
  const issued = await sandboxZatcaGateway.requestComplianceCsid(csr.csrPem, '123456', 'simplified');
  const body64 = issued.certificatePem.replace(/-----[A-Z ]+-----|\s/g, '');
  return { issued, token: Buffer.from(body64).toString('base64') };
};
const creds = async () => {
  const { issued } = await issuedBySandbox();
  return { certificatePem: issued.certificatePem, secret: issued.secret };
};

describe('real ZATCA gateway client', () => {
  it('sends the compliance request to the simulation base with the one-time code and no credentials', async () => {
    const { issued, token } = await issuedBySandbox();
    next = { status: 200, body: { binarySecurityToken: token, secret: 'S3CRET', requestID: '1234' } };
    const out = await zatcaGateway('simulation').requestComplianceCsid(csr.csrPem, '123456', 'simplified');
    expect(calls[0].url).toBe('https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation/compliance');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.OTP).toBe('123456');
    expect(headers.Authorization).toBeUndefined();
    expect(headers['Accept-Version']).toBe('V2');
    expect(out.requestId).toBe('1234');
    expect(out.secret).toBe('S3CRET');
    expect(out.certificatePem.replace(/\s/g, '')).toBe(issued.certificatePem.replace(/\s/g, ''));
  });

  it('uses the core base in production and Basic credentials of the certificate token and the secret', async () => {
    const c = await creds();
    next = { status: 200, body: { validationResults: { status: 'PASS' } } };
    await zatcaGateway('production').report('<Invoice/>', 'HASH', 'UUID', c);
    expect(calls[0].url).toBe('https://gw-fatoora.zatca.gov.sa/e-invoicing/core/invoices/reporting/single');
    const auth = (calls[0].init.headers as Record<string, string>).Authorization;
    const decoded = Buffer.from(auth.replace('Basic ', ''), 'base64').toString('utf8');
    expect(decoded.endsWith(`:${c.secret}`)).toBe(true);
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ invoiceHash: 'HASH', uuid: 'UUID' });
  });

  it('maps a bad one-time code to otp_invalid and any other refusal to rejected', async () => {
    next = { status: 400, body: { message: 'Invalid OTP' } };
    await expect(zatcaGateway('simulation').requestComplianceCsid(csr.csrPem, '999999', 'simplified')).rejects.toMatchObject({ reason: 'otp_invalid' });
    next = { status: 400, body: { message: 'Invalid CSR' } };
    await expect(zatcaGateway('simulation').requestComplianceCsid(csr.csrPem, '123456', 'simplified')).rejects.toBeInstanceOf(GatewayRejection);
  });

  it('maps reporting answers: accepted, accepted with warnings, duplicate, rejected', async () => {
    const c = await creds();
    const gateway = zatcaGateway('simulation');
    next = { status: 200, body: {} };
    expect((await gateway.report('<x/>', 'h', 'u', c)).status).toBe('accepted');
    next = { status: 202, body: { validationResults: { warningMessages: [{ message: 'BR-KSA-98 warning' }] } } };
    expect(await gateway.report('<x/>', 'h', 'u', c)).toMatchObject({ status: 'accepted', message: 'BR-KSA-98 warning' });
    next = { status: 409, body: { message: 'duplicate' } };
    expect((await gateway.report('<x/>', 'h', 'u', c)).status).toBe('duplicate');
    next = { status: 400, body: { validationResults: { errorMessages: [{ message: 'BR-KSA-12 seller address' }] } } };
    expect(await gateway.report('<x/>', 'h', 'u', c)).toMatchObject({ status: 'rejected', message: 'BR-KSA-12 seller address' });
    // review finding: only a 400 condemns a document; refused credentials are their own answer, anything else is retried later
    for (const status of [401, 403]) {
      next = { status, body: { message: 'Invalid credentials' } };
      expect(await gateway.report('<x/>', 'h', 'u', c)).toMatchObject({ status: 'unauthorized', message: 'Invalid credentials' });
      expect(await gateway.clear('<x/>', 'h', 'u', c)).toMatchObject({ status: 'unauthorized' });
    }
    for (const status of [404, 422, 429]) {
      next = { status, body: { message: 'later' } };
      await expect(gateway.report('<x/>', 'h', 'u', c)).rejects.toThrow(new RegExp(String(status)));
      await expect(gateway.clear('<x/>', 'h', 'u', c)).rejects.toThrow(new RegExp(String(status)));
    }
  });

  it('clearance returns the cleared copy ZATCA stamped', async () => {
    const c = await creds();
    next = { status: 200, body: { clearedInvoice: Buffer.from('<Invoice>cleared</Invoice>').toString('base64') } };
    const out = await zatcaGateway('simulation').clear('<x/>', 'h', 'u', c);
    expect(calls[0].url).toContain('/invoices/clearance/single');
    expect((calls[0].init.headers as Record<string, string>)['Clearance-Status']).toBe('1');
    expect(out).toMatchObject({ status: 'accepted', clearedXml: '<Invoice>cleared</Invoice>' });
  });

  it('an outage (5xx or network error) throws so the document stays pending', async () => {
    const c = await creds();
    next = { status: 503, body: {} };
    await expect(zatcaGateway('simulation').report('<x/>', 'h', 'u', c)).rejects.toThrow();
    next = new Error('ECONNRESET');
    await expect(zatcaGateway('simulation').report('<x/>', 'h', 'u', c)).rejects.toThrow('ECONNRESET');
  });

  it('holds the production certificate back with checks_pending when the compliance steps are missing', async () => {
    const c = await creds();
    next = { status: 400, body: { message: 'missing-compliancesteps' } };
    await expect(zatcaGateway('simulation').requestProductionCsid('1234', c)).rejects.toMatchObject({ reason: 'checks_pending' });
  });
});
