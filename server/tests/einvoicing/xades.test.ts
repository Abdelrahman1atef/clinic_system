import crypto from 'crypto';
import { generateKeyAndCsr, sandboxZatcaGateway } from '../../src/shared/einvoicing';
import { decodeTlv } from '../../src/shared/einvoicing/tlv';
import { hashOf, signHash, qrOf, verifyOwnDocument } from '../../src/shared/einvoicing/xades';
import { buildUbl, type UblDocumentInput } from '../../src/shared/einvoicing/ubl';

/** 063 (research R4 / R5): the hash transform, the signature, the XAdES block and the QR. */
const doc = (over: Partial<UblDocumentInput> = {}): UblDocumentInput => ({
  kind: 'invoice', subtype: '02', number: 'INV-2026-00007', uuid: '8d487816-70b8-4ade-a618-9d620b73814a', issuedAt: new Date('2026-11-03T09:41:08.000Z'), icv: 1n,
  pih: 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==', currency: 'SAR',
  seller: { name: 'Clinica Dental', vatNumber: '399999999900003', address: { street: 'King Fahd Rd', building: '1234', district: 'Olaya', city: 'Riyadh', postal: '12345' } },
  buyer: { name: 'Sara Ali' },
  lines: [{ id: 1, name: 'Scaling', quantity: '1', unitPrice: '100.00', net: '100.00', vatAmount: '15.00', vatRate: '15.00', category: 'S' }],
  taxSubtotals: [{ category: 'S', rate: '15.00', taxable: '100.00', tax: '15.00' }],
  totals: { lineExtension: '100.00', taxExclusive: '100.00', taxInclusive: '115.00', taxTotal: '15.00', payable: '115.00' }, ...over,
});

const identity = async () => {
  const keys = generateKeyAndCsr({
    environment: 'sandbox', commonName: 'TST-1-399999999900003', serial: '1-C|2-S|3-u', vatNumber: '399999999900003', organizationName: 'Clinica Dental',
    organizationUnit: 'Main', address: 'RRRD2929', businessCategory: 'Health', invoiceTypes: '0100',
  });
  const compliance = await sandboxZatcaGateway.requestComplianceCsid(keys.csrPem, '123456', 'simplified');
  return { privateKeyPem: keys.privateKeyPem, certificatePem: compliance.certificatePem };
};

/** What the documents module does: hash the unsigned document, sign, build the QR, assemble. */
const issue = async (d: UblDocumentInput, id: Awaited<ReturnType<typeof identity>>) => {
  const hash = hashOf(buildUbl(d));
  const signed = signHash(hash, id, d.issuedAt);
  const qr = qrOf({ sellerName: d.seller.name, vatNumber: d.seller.vatNumber ?? '', issuedAt: d.issuedAt, total: d.totals.taxInclusive, vatTotal: d.totals.taxTotal, signed });
  return { hash, signed, qr, xml: buildUbl(d, { extensions: signed.extensions, qr }) };
};

describe('xades', () => {
  it('hashes the document without its signature, QR and extensions: the final document has the same hash as the unsigned one', async () => {
    const id = await identity();
    const { hash, xml } = await issue(doc(), id);
    expect(xml).toContain('<ext:UBLExtensions>');
    expect(xml).toContain('<cbc:ID>QR</cbc:ID>');
    expect(hashOf(xml)).toBe(hash);
    expect(hash).toMatch(/^[A-Za-z0-9+/]{43}=$/);
  });

  it('changes the hash for any change to the content, and not for the order of attributes (canonical form)', () => {
    const base = hashOf(buildUbl(doc()));
    expect(hashOf(buildUbl(doc({ totals: { lineExtension: '100.00', taxExclusive: '100.00', taxInclusive: '115.01', taxTotal: '15.01', payable: '115.01' } })))).not.toBe(base);
    expect(hashOf(buildUbl(doc({ icv: 2n })))).not.toBe(base);
    const a = '<Invoice xmlns:cbc="urn:c"><cbc:X b="1" a="2">v</cbc:X></Invoice>';
    const b = '<Invoice xmlns:cbc="urn:c"><cbc:X a="2" b="1">v</cbc:X></Invoice>';
    expect(hashOf(a)).toBe(hashOf(b));
  });

  it('signs the hash with the clinic key: the self-check passes and a tampered document fails', async () => {
    const id = await identity();
    const { xml } = await issue(doc(), id);
    expect(verifyOwnDocument(xml)).toEqual({ hashMatches: true, signatureValid: true });
    const tampered = xml.replace('<cbc:PayableAmount currencyID="SAR">115.00', '<cbc:PayableAmount currencyID="SAR">1.00');
    expect(verifyOwnDocument(tampered).hashMatches).toBe(false);
    const other = await identity();
    const swapped = (await issue(doc(), other)).xml.replace(/<ds:SignatureValue>.*?<\/ds:SignatureValue>/, xml.match(/<ds:SignatureValue>.*?<\/ds:SignatureValue>/)![0]);
    expect(verifyOwnDocument(swapped).signatureValid).toBe(false);
  });

  it('writes the XAdES-BES block: references, transforms, certificate, signing time and the signed-properties digest', async () => {
    const id = await identity();
    const { xml } = await issue(doc(), id);
    expect(xml).toContain('Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"');
    expect(xml).toContain("<ds:XPath>not(//ancestor-or-self::ext:UBLExtensions)</ds:XPath>");
    expect(xml).toContain("<ds:XPath>not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])</ds:XPath>");
    expect(xml).toContain('<xades:SigningTime>2026-11-03T09:41:08Z</xades:SigningTime>');
    expect(xml).toContain('URI="#xadesSignedProperties"');
    expect(xml).toMatch(/<ds:X509IssuerName>CN=Sandbox ZATCA CA<\/ds:X509IssuerName><ds:X509SerialNumber>\d+<\/ds:X509SerialNumber>/);
    expect(xml).toContain(`<ds:X509Certificate>${id.certificatePem.replace(/-----[A-Z ]+-----|\s/g, '')}</ds:X509Certificate>`);
  });

  it('builds the Phase 2 QR with nine tags (name, VAT, time, total, VAT total, hash, signature, public key, stamp) within 700 characters', async () => {
    const id = await identity();
    const { qr, hash, signed } = await issue(doc(), id);
    expect(qr.length).toBeLessThanOrEqual(700);
    const tags = decodeTlv(qr);
    expect([...tags.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(tags.get(1)!.toString('utf8')).toBe('Clinica Dental');
    expect(tags.get(2)!.toString('utf8')).toBe('399999999900003');
    expect(tags.get(3)!.toString('utf8')).toBe('2026-11-03T12:41:08');
    expect(tags.get(4)!.toString('utf8')).toBe('115.00');
    expect(tags.get(5)!.toString('utf8')).toBe('15.00');
    expect(tags.get(6)!.toString('base64')).toBe(hash);
    expect(tags.get(7)!.toString('base64')).toBe(signed.signature);
    expect(tags.get(8)!.equals(signed.publicKeyDer)).toBe(true);
    expect(tags.get(9)!.length).toBeGreaterThan(60);
    expect(crypto.verify('sha256', Buffer.from(hash, 'base64'), crypto.createPublicKey({ key: tags.get(8)!, format: 'der', type: 'spki' }), tags.get(7)!)).toBe(true);
  });

  it('the longest clinic name the settings accept (150 UTF-8 bytes) still fits the 700-character QR with the real signature, keys and hash', async () => {
    const id = await identity();
    const seller = { name: '\u0639'.repeat(75), vatNumber: '399999999900003', address: { street: 'King Fahd Rd', building: '1234', district: 'Olaya', city: 'Riyadh', postal: '12345' } };
    expect(Buffer.byteLength(seller.name, 'utf8')).toBe(150);
    const { qr } = await issue(doc({ seller }), id);
    expect(qr.length).toBeLessThanOrEqual(700);
  });

  it('builds the Phase 1 QR with the five basic tags only', () => {
    const qr = qrOf({ sellerName: 'Clinica Dental', vatNumber: '399999999900003', issuedAt: new Date('2026-11-03T09:41:08.000Z'), total: '115.00', vatTotal: '15.00' });
    expect([...decodeTlv(qr).keys()]).toEqual([1, 2, 3, 4, 5]);
  });

  it('refuses a QR longer than 700 characters', () => {
    expect(() => qrOf({ sellerName: 'x'.repeat(250), vatNumber: '1', issuedAt: new Date(), total: '1', vatTotal: '0', signed: { hash: 'AA==', signature: 'AA==', extensions: '', publicKeyDer: Buffer.alloc(250), certificateSignature: Buffer.alloc(250) } })).toThrow(/700/);
  });

  it('chains documents: the second document carries the first one\'s hash as its previous hash, and a different hash of its own', async () => {
    const id = await identity();
    const first = await issue(doc({ icv: 1n }), id);
    const second = await issue(doc({ icv: 2n, number: 'INV-2026-00008', pih: first.hash }), id);
    expect(second.xml).toContain(first.hash);
    expect(second.hash).not.toBe(first.hash);
  });

  it('refuses XML that is not well-formed instead of hashing something else', () => {
    expect(() => hashOf('<Invoice><cbc:ID></Invoice>')).toThrow(/well-formed/);
  });
});
