/**
 * 063: how long the part of an issue that runs while the unit's chain row is locked takes (build -> hash -> sign -> QR -> final XML), measured with the sandbox
 * certificate and no database: `npx tsx scripts/einvoice-build-timing.ts [iterations]`. The budget is a few milliseconds per document (plan.md, locking order).
 */
import crypto from 'crypto';
import { generateKeyAndCsr, sandboxZatcaGateway } from '../src/shared/einvoicing';
import { buildUbl, type UblDocumentInput } from '../src/shared/einvoicing/ubl';
import { hashOf, qrOf, signHash } from '../src/shared/einvoicing/xades';

const ms = (start: bigint) => Number(process.hrtime.bigint() - start) / 1e6;

async function main() {
  const iterations = Number(process.argv[2] ?? 50);
  const { privateKeyPem, csrPem } = generateKeyAndCsr({
    environment: 'sandbox', commonName: 'TST-1-399999999900003', serial: '1-C|2-S|3-ed22f1d8-e6a2-1118-9b58-d9a8f11e445f', vatNumber: '399999999900003',
    organizationName: 'Test Clinic', organizationUnit: 'Main', address: 'RRRD2929', businessCategory: 'Health', invoiceTypes: '0100',
  });
  const issued = await sandboxZatcaGateway.requestComplianceCsid(csrPem, '123456', 'simplified');
  const input = (icv: number, pih: string): UblDocumentInput => ({
    kind: 'invoice', subtype: '02', number: `INV-2026-${icv}`, uuid: crypto.randomUUID(), issuedAt: new Date(), icv: BigInt(icv), pih, currency: 'SAR',
    seller: { name: 'Test Clinic', vatNumber: '399999999900003', address: { street: 'King Fahd Road', building: '1234', district: 'Olaya', city: 'Riyadh', postal: '12345' } },
    buyer: { name: '' },
    lines: Array.from({ length: 6 }, (_, i) => ({ id: i + 1, name: `Service ${i + 1}`, quantity: '1', unitPrice: '100.00', net: '100.00', vatAmount: '15.00', vatRate: '15.00', category: 'S' as const })),
    taxSubtotals: [{ category: 'S', rate: '15.00', taxable: '600.00', tax: '90.00' }],
    totals: { lineExtension: '600.00', taxExclusive: '600.00', taxInclusive: '690.00', taxTotal: '90.00', payable: '690.00' },
    reference: null, reason: null,
  });
  const totals = { build: 0, hash: 0, sign: 0, finish: 0 };
  let pih = 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';
  for (let i = 1; i <= iterations; i += 1) {
    const doc = input(i, pih);
    let t = process.hrtime.bigint();
    const unsigned = buildUbl(doc);
    totals.build += ms(t);
    t = process.hrtime.bigint();
    const hash = hashOf(unsigned);
    totals.hash += ms(t);
    t = process.hrtime.bigint();
    const signed = signHash(hash, { privateKeyPem, certificatePem: issued.certificatePem }, doc.issuedAt);
    totals.sign += ms(t);
    t = process.hrtime.bigint();
    const qr = qrOf({ sellerName: doc.seller.name, vatNumber: doc.seller.vatNumber ?? '', issuedAt: doc.issuedAt, total: doc.totals.taxInclusive, vatTotal: doc.totals.taxTotal, signed });
    buildUbl(doc, { extensions: signed.extensions, qr });
    totals.finish += ms(t);
    pih = hash;
  }
  const per = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number((v / iterations).toFixed(2))]));
  console.log(JSON.stringify({ iterations, ms_per_document: per, total_ms_per_document: Number((Object.values(per).reduce((a, b) => a + b, 0)).toFixed(2)) }));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
