import crypto from 'crypto';
import { KJUR } from 'jsrsasign';

/**
 * 063 (MVP v1.63 §12 rule 43; research R4 / R9 / R10 item 1): the clinic's signing key and its certificate request. ZATCA wants a PKCS#10 request on
 * ECDSA secp256k1 whose subject and subject-alternative name carry the taxpayer's identity, and a certificate-template extension naming the environment.
 * Node's `crypto` makes the key and signs, but cannot build or sign a CSR - hence `jsrsasign` (plan, Complexity Tracking). We only BUILD requests here;
 * nothing in this file parses or verifies anything that came from outside.
 *
 * The attribute set follows ZATCA's SDK configuration (`csr.serial.number`, `csr.organization.identifier`, `csr.invoice.type`, …); the exact values per
 * environment are to be confirmed on the simulation walk (research R10 item 1).
 */

export type CsrEnvironment = 'sandbox' | 'simulation' | 'production';

/** ZATCA's certificate-template names (a BMPString in extension 1.3.6.1.4.1.311.20.2). */
const TEMPLATE_NAME: Record<CsrEnvironment, string> = {
  sandbox: 'TSTZATCA-Code-Signing',
  simulation: 'PREZATCA-Code-Signing',
  production: 'ZATCA-Code-Signing',
};

export interface CsrInput {
  environment: CsrEnvironment;
  /** Subject CN, e.g. `TST-886431145-399999999900003`. */
  commonName: string;
  /** `1-<solution>|2-<model>|3-<uuid>` — the unit's serial (ZATCA's convention). */
  serial: string;
  /** The taxpayer's 15-digit VAT number (organisation identifier, UID). */
  vatNumber: string;
  organizationName: string;
  organizationUnit: string;
  /** Registered address, free text. */
  address: string;
  businessCategory: string;
  /** Position 1 standard, position 2 simplified: `1000`, `0100` or `1100`. */
  invoiceTypes: '1000' | '0100' | '1100';
}

export interface KeyAndCsr {
  privateKeyPem: string;
  publicKeyPem: string;
  csrPem: string;
}

const oidAttr = (oid: string, value: string) => `/${oid}=${value.replace(/[/=]/g, ' ')}`;

/** Hex of a BMPString (tag 0x1e) for the template-name extension. */
const bmpString = (text: string): string => {
  const body = Buffer.from(text, 'utf16le').swap16();
  return `1e${body.length.toString(16).padStart(2, '0')}${body.toString('hex')}`;
};

/** A fresh secp256k1 key and the matching signed request. The private key is returned once, to be sealed by the caller — never stored or logged here. */
export const generateKeyAndCsr = (input: CsrInput): KeyAndCsr => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }) as string;

  const subject = `/C=SA/OU=${input.organizationUnit.replace(/[/=]/g, ' ')}/O=${input.organizationName.replace(/[/=]/g, ' ')}/CN=${input.commonName.replace(/[/=]/g, ' ')}`;
  // SN (surname) carries the unit serial, UID the VAT number, title the invoice types, registeredAddress and businessCategory as ZATCA's profile asks.
  const alternativeName =
    oidAttr('2.5.4.4', input.serial) +
    oidAttr('0.9.2342.19200300.100.1.1', input.vatNumber) +
    oidAttr('2.5.4.12', input.invoiceTypes) +
    oidAttr('2.5.4.26', input.address) +
    oidAttr('2.5.4.15', input.businessCategory);

  const csr = new KJUR.asn1.csr.CertificationRequest({
    subject: { str: subject },
    sbjpubkey: publicKeyPem,
    extreq: [
      // The generic OID form (hex value) is supported by the library but missing from its type definitions.
      { extname: '1.3.6.1.4.1.311.20.2', extn: bmpString(TEMPLATE_NAME[input.environment]) } as unknown as { extname: string },
      { extname: 'subjectAltName', array: [{ dn: { str: alternativeName } }] },
    ],
    sigalg: 'SHA256withECDSA',
    sbjprvkey: privateKeyPem,
  });

  return { privateKeyPem, publicKeyPem, csrPem: csr.getPEM() };
};

/** The subject and public key of a request we built (the sandbox gateway uses it to issue a test certificate). */
export const readOwnCsr = (csrPem: string): { subject: string; publicKeyPem: string } => {
  const param = KJUR.asn1.csr.CSRUtil.getParam(csrPem) as { subject: { str: string }; sbjpubkey: string };
  return { subject: param.subject.str, publicKeyPem: param.sbjpubkey };
};
