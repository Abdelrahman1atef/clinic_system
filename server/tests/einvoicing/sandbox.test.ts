import { decodeTlv, encodeTlv } from '../../src/shared/einvoicing/tlv';
import { INITIAL_PIH, prepare, typeFor, verifyPrepared, documentHash } from '../../src/shared/einvoicing/chain';
import { sandboxEInvoicing, setSandboxFailure } from '../../src/shared/einvoicing/sandbox';
import type { EInvoiceDocument } from '../../src/shared/einvoicing/provider';

/** 032 (MVP v1.27 §25 rule B16; research R8): the Phase 2 data our side prepares, and the sandbox provider. */
const doc = (over: Partial<EInvoiceDocument> = {}): EInvoiceDocument => ({
  kind: 'invoice',
  number: 'PINV-2026-00001',
  issued_at: new Date('2026-11-01T09:30:00.000Z'),
  type: 'standard',
  seller: { name: 'Clinic System Co.', vat_number: '300000000000003' },
  buyer: { name: 'Bright Smile', vat_number: '311111111111113' },
  lines: [{ description: 'Clinic — monthly', quantity: '1', unit_amount: '299.00', amount: '299.00' }],
  subtotal: '299.00',
  vat: '44.85',
  total: '343.85',
  currency: 'SAR',
  ...over,
});
const place = { icv: 1n, pih: INITIAL_PIH, uuid: '7b1d4f6e-2c3a-4b5d-8e9f-0a1b2c3d4e5f' };

describe('e-invoicing (sandbox)', () => {
  afterEach(() => setSandboxFailure('none'));

  it('encodes and decodes TLV records', () => {
    const payload = encodeTlv(['Seller', '300000000000003', Buffer.from([1, 2, 3])]);
    const tags = decodeTlv(payload);
    expect(tags.get(1)!.toString()).toBe('Seller');
    expect(tags.get(2)!.toString()).toBe('300000000000003');
    expect([...tags.get(3)!]).toEqual([1, 2, 3]);
    expect(() => encodeTlv(['x'.repeat(256)])).toThrow();
  });

  it('starts the chain from the ZATCA initial previous-invoice hash', () => {
    expect(INITIAL_PIH).toBe('NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==');
  });

  it('chooses standard for a buyer with a VAT number and simplified otherwise', () => {
    expect(typeFor({ name: 'A', vat_number: '311111111111113' })).toBe('standard');
    expect(typeFor({ name: 'A', vat_number: null })).toBe('simplified');
    expect(typeFor({ name: 'A', vat_number: '  ' })).toBe('simplified');
  });

  it('hashes the same document the same way and differently in another chain place', () => {
    expect(documentHash(doc(), place)).toBe(documentHash(doc(), { ...place }));
    expect(documentHash(doc(), { ...place, icv: 2n })).not.toBe(documentHash(doc(), place));
    expect(documentHash(doc(), { ...place, pih: 'other' })).not.toBe(documentHash(doc(), place));
  });

  it('prepares a signed document with the nine Phase 2 QR tags', () => {
    const prepared = prepare(doc(), place);
    expect(verifyPrepared(prepared)).toBe(true);
    const tags = decodeTlv(prepared.qr);
    expect([...tags.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(tags.get(1)!.toString()).toBe('Clinic System Co.');
    expect(tags.get(2)!.toString()).toBe('300000000000003');
    expect(tags.get(3)!.toString()).toBe('2026-11-01T09:30:00Z');
    expect(tags.get(4)!.toString()).toBe('343.85');
    expect(tags.get(5)!.toString()).toBe('44.85');
    expect(tags.get(6)!.toString()).toBe(prepared.hash);
  });

  it('clears standard, reports simplified, and can be unreachable or rejecting', async () => {
    expect(await sandboxEInvoicing.submit(doc(), place, prepare(doc(), place))).toEqual({ status: 'cleared' });
    const simplified = doc({ type: 'simplified', buyer: { name: 'B', vat_number: null } });
    expect(await sandboxEInvoicing.submit(simplified, place, prepare(simplified, place))).toEqual({ status: 'reported' });
    setSandboxFailure('unavailable');
    await expect(sandboxEInvoicing.submit(doc(), place, prepare(doc(), place))).rejects.toThrow();
    setSandboxFailure('reject');
    expect((await sandboxEInvoicing.submit(doc(), place, prepare(doc(), place))).status).toBe('rejected');
  });
});
