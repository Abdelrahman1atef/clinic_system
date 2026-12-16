import crypto from 'crypto';
import { X509 } from 'jsrsasign';
import { generateKeyAndCsr } from '../../src/shared/einvoicing';
import { positiveSerial, sandboxZatcaGateway, setSandboxSerial } from '../../src/shared/einvoicing/sandbox';
import { certificatePublicKey, signHash, UnreadableCertificate } from '../../src/shared/einvoicing/xades';

/**
 * 063 / issue #57: the serial the sandbox CSID issuer puts in the certificate. jsrsasign writes the serial bytes verbatim
 * as a DER INTEGER, so a serial whose first byte has the high bit set is written as a negative number and one that begins
 * `0x00` above a low second byte carries a redundant sign pad. OpenSSL refuses the second (`asn1 encoding
 * routines::illegal padding`), and the certificate cannot be read at all - so `signHash` fails on a certificate that
 * jsrsasign itself parsed happily. 1 in 256 random serials used to land there.
 */
const csrPem = () =>
  generateKeyAndCsr({
    environment: 'sandbox', commonName: 'TST-1-399999999900003', serial: '1-C|2-S|3-u', vatNumber: '399999999900003', organizationName: 'Clinica Dental',
    organizationUnit: 'Main', address: 'RRRD2929', businessCategory: 'Health', invoiceTypes: '0100',
  }).csrPem;

/** The certificate the gateway hands out for a given serial (null: its own random one). */
const issue = async (serial: string | null): Promise<string> => {
  setSandboxSerial(serial);
  try {
    const { certificatePem } = await sandboxZatcaGateway.requestComplianceCsid(csrPem(), '123456', 'simplified');
    return certificatePem;
  } finally {
    setSandboxSerial(null);
  }
};

const serialOf = (certificatePem: string): string => {
  const x509 = new X509();
  x509.readCertPEM(certificatePem);
  return x509.getSerialNumberHex().toLowerCase();
};

describe('the sandbox certificate a clinic signs with', () => {
  it('writes a serial as a positive DER INTEGER: padded only when the high bit would make it negative', () => {
    const serial = (hex: string) => positiveSerial(Buffer.from(hex, 'hex'));
    expect(serial('ff8d9d81562fbca7')).toBe('00ff8d9d81562fbca7');
    expect(serial('002d9d81562fbca7')).toBe('2d9d81562fbca7');
    expect(serial('008d9d81562fbca7')).toBe('008d9d81562fbca7');
    expect(serial('00008d9d81562fbca7')).toBe('008d9d81562fbca7');
    expect(serial('7f8d9d81562fbca7')).toBe('7f8d9d81562fbca7');
    expect(serial('0000000000000000')).toBe('01');
    // Never negative, whatever the first byte.
    for (const hex of ['80', 'ff', '00', '0080', '007f', 'ff00', '00ff']) expect(parseInt(serial(hex).slice(0, 2), 16)).toBeLessThan(0x80);
  });

  it('issues a certificate OpenSSL can read for every serial that used to break it', async () => {
    for (const hex of ['ff8d9d81562fbca7', 'ff7d9d81562fbca7', '002d9d81562fbca7', '008d9d81562fbca7', '7f8d9d81562fbca7', '00008d9d81562fbca7']) {
      const certificatePem = await issue(hex);
      expect(() => crypto.createPublicKey(certificatePem)).not.toThrow();
      expect(serialOf(certificatePem)).toBe(positiveSerial(Buffer.from(hex, 'hex')));
    }
  });

  it('issues a readable certificate for its own random serials, and never a negative one', async () => {
    for (let i = 0; i < 32; i += 1) {
      const certificatePem = await issue(null);
      expect(() => crypto.createPublicKey(certificatePem)).not.toThrow();
      expect(parseInt(serialOf(certificatePem).slice(0, 2), 16)).toBeLessThan(0x80);
    }
  });

  it('names a certificate it cannot read, so the caller can say what to do instead of signing', () => {
    const broken = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgII\n-----END CERTIFICATE-----\n';
    expect(() => certificatePublicKey(broken)).toThrow(UnreadableCertificate);
    const privateKeyPem = crypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const hash = crypto.createHash('sha256').update('a document').digest('base64');
    expect(() => signHash(hash, { privateKeyPem, certificatePem: broken }, new Date('2026-11-03T09:41:08.000Z'))).toThrow(UnreadableCertificate);
  });
});
