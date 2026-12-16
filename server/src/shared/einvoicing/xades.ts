import crypto from 'crypto';
import { DOMParser } from '@xmldom/xmldom';
import { C14nCanonicalization } from 'xml-crypto';
import { X509 } from 'jsrsasign';
import { encodeTlv } from './tlv';
import { ksaStamp } from './ksa-time';

/**
 * 063 (MVP v1.63 §12 rule 43; research R4 / R5): the document hash, the XAdES-BES signature block and the QR of a clinic e-invoice, following ZATCA's
 * Security Features Implementation Standards v1.2 and XML Implementation Standard v1.2.
 *
 * SAFE USE (planner review 2026-11-03, plan.md Complexity Tracking): this file only canonicalises and signs OUR OWN documents. It never verifies a
 * signature that came from outside and never parses XML that did not come from `ubl.ts` or from our own database; ZATCA's answers are JSON.
 *
 * Hash (XML BR-KSA-26): remove `ext:UBLExtensions`, the `cac:AdditionalDocumentReference` whose ID is `QR` and `cac:Signature`; canonicalise; SHA-256; Base64.
 * ZATCA names C14N 1.1; the library canonicalises with inclusive C14N 1.0, which gives the same bytes for a document without `xml:id` / `xml:base` (ours has
 * neither) - proven against ZATCA's own sample vectors in the tests, research R4. Two conventions of the signed-properties block follow ZATCA's samples and
 * are re-checked on the simulation walk (research R10 item 5): the certificate and signed-properties digests are the Base64 of the HEX of the SHA-256.
 */

const REMOVED = ['ext:UBLExtensions', 'cac:Signature'];

const parse = (xml: string) =>
  new DOMParser({
    onError: (level: string, message: string) => {
      if (level !== 'warning') throw new Error(`e-invoice XML is not well-formed: ${message}`);
    },
  }).parseFromString(xml, 'text/xml');

const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest();

const canonical = (node: Parameters<C14nCanonicalization['process']>[0]): string => new C14nCanonicalization().process(node, {});

/** The invoice hash, Base64 (the digest value, the QR's tag 6 and the next document's PIH). */
export const hashOf = (xml: string): string => {
  const doc = parse(xml);
  const root = doc.documentElement;
  if (!root) throw new Error('e-invoice XML has no root');
  const drop: Node[] = [];
  for (let child = root.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as unknown as Element;
    if (REMOVED.includes(element.nodeName)) drop.push(child as unknown as Node);
    else if (element.nodeName === 'cac:AdditionalDocumentReference') {
      const id = element.getElementsByTagName('cbc:ID')[0];
      if (id?.textContent === 'QR') drop.push(child as unknown as Node);
    }
  }
  for (const node of drop) root.removeChild(node as never);
  return sha256(canonical(root as never)).toString('base64');
};

export interface SigningIdentity {
  privateKeyPem: string;
  certificatePem: string;
}

export interface SignedBlock {
  hash: string;
  /** DER ECDSA signature of the hash, Base64 (SignatureValue and the QR's tag 7). */
  signature: string;
  /** The whole `ext:UBLExtensions` element to place at the top of the document. */
  extensions: string;
  /** DER SubjectPublicKeyInfo of the certificate's key (QR tag 8). */
  publicKeyDer: Buffer;
  /** The certificate's own signature by ZATCA's CA (QR tag 9 on a simplified document). */
  certificateSignature: Buffer;
}

const certificateDer = (pem: string): Buffer => Buffer.from(pem.replace(/-----[A-Z ]+-----|\s/g, ''), 'base64');

/** RFC 2253 issuer name from the certificate (reverse order, comma separated). */
const issuerName = (x509: X509): string =>
  x509
    .getIssuerString()
    .split('/')
    .filter(Boolean)
    .reverse()
    .join(', ');

const signingTimeText = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * A certificate OpenSSL cannot read at all - not a signature that fails to verify, but a certificate whose own DER is
 * malformed, so there is no public key to check anything with. Named so the caller can say what to do about it instead
 * of surfacing a bare `asn1 encoding routines` error (#57).
 */
export class UnreadableCertificate extends Error {
  constructor(readonly reason: string) {
    super(`The certificate could not be read: ${reason}`);
    this.name = 'UnreadableCertificate';
  }
}

/** The certificate's public key; throws `UnreadableCertificate` when OpenSSL refuses the certificate itself. */
export const certificatePublicKey = (pem: string): crypto.KeyObject => {
  try {
    return crypto.createPublicKey(pem);
  } catch (err) {
    throw new UnreadableCertificate((err as Error).message);
  }
};

const DS = 'http://www.w3.org/2000/09/xmldsig#';
const XADES = 'http://uri.etsi.org/01903/v1.3.2#';

/** Signs a document hash: one ECDSA signature, the XAdES block around it and the values the QR needs. */
export const signHash = (hash: string, identity: SigningIdentity, signingTime: Date): SignedBlock => {
  const signature = crypto.sign('sha256', Buffer.from(hash, 'base64'), crypto.createPrivateKey(identity.privateKeyPem)).toString('base64');
  // The certificate is read first, so a certificate that cannot be read is named as such before anything else looks at it.
  const publicKey = certificatePublicKey(identity.certificatePem);
  const der = certificateDer(identity.certificatePem);
  const x509 = new X509();
  x509.readCertPEM(identity.certificatePem);

  const certificateDigest = Buffer.from(sha256(der).toString('hex')).toString('base64');
  const serial = BigInt(`0x${x509.getSerialNumberHex()}`).toString();
  const signedProperties =
    `<xades:SignedProperties xmlns:xades="${XADES}" xmlns:ds="${DS}" Id="xadesSignedProperties">` +
    `<xades:SignedSignatureProperties><xades:SigningTime>${signingTimeText(signingTime)}</xades:SigningTime>` +
    `<xades:SigningCertificate><xades:Cert><xades:CertDigest><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>` +
    `<ds:DigestValue>${certificateDigest}</ds:DigestValue></xades:CertDigest><xades:IssuerSerial><ds:X509IssuerName>${issuerName(x509)}</ds:X509IssuerName>` +
    `<ds:X509SerialNumber>${serial}</ds:X509SerialNumber></xades:IssuerSerial></xades:Cert></xades:SigningCertificate></xades:SignedSignatureProperties></xades:SignedProperties>`;
  const propertiesDigest = Buffer.from(sha256(canonical(parse(signedProperties).documentElement as never)).toString('hex')).toString('base64');

  const transform = (xpath: string) => `<ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116"><ds:XPath>${xpath}</ds:XPath></ds:Transform>`;
  const signedInfo =
    `<ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2006/12/xml-c14n11"></ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"></ds:SignatureMethod>` +
    `<ds:Reference Id="invoiceSignedData" URI=""><ds:Transforms>` +
    transform('not(//ancestor-or-self::ext:UBLExtensions)') +
    transform('not(//ancestor-or-self::cac:Signature)') +
    transform("not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])") +
    `<ds:Transform Algorithm="http://www.w3.org/2006/12/xml-c14n11"></ds:Transform></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${hash}</ds:DigestValue></ds:Reference>` +
    `<ds:Reference Type="http://www.w3.org/2000/09/xmldsig#SignatureProperties" URI="#xadesSignedProperties"><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>` +
    `<ds:DigestValue>${propertiesDigest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;

  const properties = signedProperties.replace(` xmlns:xades="${XADES}" xmlns:ds="${DS}"`, '');
  const block =
    `<ds:Signature xmlns:ds="${DS}" Id="signature">${signedInfo}<ds:SignatureValue>${signature}</ds:SignatureValue>` +
    `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${der.toString('base64')}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>` +
    `<ds:Object><xades:QualifyingProperties xmlns:xades="${XADES}" Target="signature">${properties}</xades:QualifyingProperties></ds:Object></ds:Signature>`;
  const extensions =
    `<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI><ext:ExtensionContent>` +
    `<sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2" xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2" xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">` +
    `<sac:SignatureInformation><cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID><sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>${block}</sac:SignatureInformation>` +
    `</sig:UBLDocumentSignatures></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>`;

  return {
    hash,
    signature,
    extensions,
    publicKeyDer: publicKey.export({ type: 'spki', format: 'der' }) as Buffer,
    certificateSignature: Buffer.from(x509.getSignatureValueHex(), 'hex'),
  };
};

export interface QrInput {
  sellerName: string;
  vatNumber: string;
  issuedAt: Date;
  total: string;
  vatTotal: string;
  /** Phase 2 only. */
  signed?: SignedBlock;
}

/** Phase 1: tags 1-5. Phase 2 (simplified): tags 1-9, at most 700 Base64 characters (Security Features Standard 4.1). */
export const qrOf = (input: QrInput): string => {
  // Tag 3 is the XML's IssueDate and IssueTime (Saudi local time, no suffix), from the same function that writes them.
  const basics = [input.sellerName, input.vatNumber, ksaStamp(input.issuedAt).timestamp, input.total, input.vatTotal];
  const values: (string | Buffer)[] = input.signed
    ? [...basics, Buffer.from(input.signed.hash, 'base64'), Buffer.from(input.signed.signature, 'base64'), input.signed.publicKeyDer, input.signed.certificateSignature]
    : basics;
  const payload = encodeTlv(values);
  if (payload.length > 700) throw new Error('The QR payload is longer than 700 characters');
  return payload;
};

/** A self-check of our own stored document: the digest inside it equals the recomputed hash and the signature verifies under the certificate's key. */
export const verifyOwnDocument = (xml: string): { hashMatches: boolean; signatureValid: boolean } => {
  const doc = parse(xml);
  const digest = doc.getElementsByTagName('ds:DigestValue')[0]?.textContent ?? '';
  const signature = doc.getElementsByTagName('ds:SignatureValue')[0]?.textContent ?? '';
  const certificate = doc.getElementsByTagName('ds:X509Certificate')[0]?.textContent ?? '';
  const pem = `-----BEGIN CERTIFICATE-----\n${certificate}\n-----END CERTIFICATE-----`;
  const hash = hashOf(xml);
  return {
    hashMatches: digest === hash,
    signatureValid: crypto.verify('sha256', Buffer.from(hash, 'base64'), crypto.createPublicKey(pem), Buffer.from(signature, 'base64')),
  };
};
