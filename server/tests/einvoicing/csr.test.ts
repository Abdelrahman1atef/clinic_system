import crypto from 'crypto';
import { KJUR } from 'jsrsasign';
import { generateKeyAndCsr, readOwnCsr, type CsrInput } from '../../src/shared/einvoicing';

/** 063 (research R4 / R9 / R10 item 1): the clinic's secp256k1 key and certificate request. */
const input: CsrInput = {
  environment: 'simulation', commonName: 'TST-886431145-399999999900003', serial: '1-Clinic|2-Sys|3-ed22f1d8-e6a2-1118-9b58-d9a8f11e445f', vatNumber: '399999999900003',
  organizationName: 'Test Clinic', organizationUnit: 'Main Branch', address: 'RRRD2929', businessCategory: 'Health', invoiceTypes: '1100',
};

describe('generateKeyAndCsr', () => {
  it('makes a secp256k1 key and a request whose subject carries the taxpayer identity', () => {
    const { privateKeyPem, publicKeyPem, csrPem } = generateKeyAndCsr(input);
    const key = crypto.createPrivateKey(privateKeyPem);
    expect(key.asymmetricKeyType).toBe('ec');
    expect(key.asymmetricKeyDetails?.namedCurve).toBe('secp256k1');
    expect(csrPem).toContain('BEGIN CERTIFICATE REQUEST');
    const own = readOwnCsr(csrPem);
    expect(own.subject).toBe('/C=SA/OU=Main Branch/O=Test Clinic/CN=TST-886431145-399999999900003');
    expect(crypto.createPublicKey(own.publicKeyPem).export({ type: 'spki', format: 'pem' })).toBe(publicKeyPem);
  });

  it('signs the request with the new key (the library verifies it) and names the environment template', () => {
    const { csrPem } = generateKeyAndCsr(input);
    expect((KJUR.asn1.csr.CSRUtil as unknown as { verifySignature: (pem: string) => boolean }).verifySignature(csrPem)).toBe(true);
    const der = Buffer.from(csrPem.replace(/-----[A-Z ]+-----|\s/g, ''), 'base64');
    expect(der.includes(Buffer.from('PREZATCA-Code-Signing', 'utf16le').swap16())).toBe(true);
    const production = Buffer.from(generateKeyAndCsr({ ...input, environment: 'production' }).csrPem.replace(/-----[A-Z ]+-----|\s/g, ''), 'base64');
    expect(production.includes(Buffer.from('PREZATCA-Code-Signing', 'utf16le').swap16())).toBe(false);
  });

  it('makes a different key every time and never puts the private key in the request', () => {
    const a = generateKeyAndCsr(input);
    const b = generateKeyAndCsr(input);
    expect(a.privateKeyPem).not.toBe(b.privateKeyPem);
    expect(a.csrPem).not.toContain('PRIVATE KEY');
  });

  it('keeps a slash or an equals sign in a name from breaking the subject', () => {
    const { csrPem } = generateKeyAndCsr({ ...input, organizationName: 'A/B=C Clinic' });
    expect(readOwnCsr(csrPem).subject).toContain('O=A B C Clinic');
  });
});
