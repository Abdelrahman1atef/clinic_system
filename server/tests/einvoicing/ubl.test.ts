import { buildUbl, transactionCode, escapeXml, type UblDocumentInput } from '../../src/shared/einvoicing/ubl';

/** 063 (research R1 / R2): the UBL 2.1 document in the shape ZATCA's XML Implementation Standard v1.2 asks for. */
const seller = { name: 'Clinica Dental', vatNumber: '399999999900003', crNumber: '1010010000', address: { street: 'King Fahd Rd', building: '1234', district: 'Olaya', city: 'Riyadh', postal: '12345' } };

const base = (over: Partial<UblDocumentInput> = {}): UblDocumentInput => ({
  kind: 'invoice', subtype: '02', number: 'INV-2026-00007', uuid: '8d487816-70b8-4ade-a618-9d620b73814a', issuedAt: new Date('2026-11-03T09:41:08.000Z'),
  icv: 12n, pih: 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==', currency: 'SAR', seller,
  buyer: { name: 'Sara Ali' },
  lines: [{ id: 1, name: 'Scaling', quantity: '1', unitPrice: '100.00', net: '100.00', vatAmount: '15.00', vatRate: '15.00', category: 'S' }],
  taxSubtotals: [{ category: 'S', rate: '15.00', taxable: '100.00', tax: '15.00' }],
  totals: { lineExtension: '100.00', taxExclusive: '100.00', taxInclusive: '115.00', taxTotal: '15.00', payable: '115.00' },
  ...over,
});

describe('buildUbl', () => {
  it('writes a simplified invoice with the transaction code, counter, previous hash, uuid, date and time from the server instant', () => {
    const xml = buildUbl(base());
    expect(xml).toContain('<cbc:InvoiceTypeCode name="0200000">388</cbc:InvoiceTypeCode>');
    expect(xml).toContain('<cbc:ID>INV-2026-00007</cbc:ID>');
    expect(xml).toContain('<cbc:UUID>8d487816-70b8-4ade-a618-9d620b73814a</cbc:UUID>');
    expect(xml).toContain('<cbc:IssueDate>2026-11-03</cbc:IssueDate><cbc:IssueTime>09:41:08</cbc:IssueTime>');
    expect(xml).toContain('<cac:AdditionalDocumentReference><cbc:ID>ICV</cbc:ID><cbc:UUID>12</cbc:UUID></cac:AdditionalDocumentReference>');
    expect(xml).toContain('<cbc:ID>PIH</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">NWZlY2Vi');
    expect(xml).toContain('<cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>');
  });

  it('is compact: no whitespace between elements, so removing the signature, QR and extensions leaves the rest byte for byte', () => {
    const unsigned = buildUbl(base());
    expect(unsigned.slice(unsigned.indexOf('<Invoice'))).not.toMatch(/>\s+</);
    const final = buildUbl(base(), { extensions: '<ext:UBLExtensions>x</ext:UBLExtensions>', qr: 'QRPAYLOAD' });
    const stripped = final.replace('<ext:UBLExtensions>x</ext:UBLExtensions>', '').replace(/<cac:AdditionalDocumentReference><cbc:ID>QR<\/cbc:ID>.*?<\/cac:AdditionalDocumentReference>/, '');
    expect(stripped).toBe(unsigned);
  });

  it('puts the seller identity and address and the buyer name; the buyer carries a national ID only when given (scheme NAT)', () => {
    const xml = buildUbl(base());
    expect(xml).toContain('<cbc:ID schemeID="CRN">1010010000</cbc:ID>');
    expect(xml).toContain('<cac:PartyTaxScheme><cbc:CompanyID>399999999900003</cbc:CompanyID>');
    expect(xml).toContain('<cbc:StreetName>King Fahd Rd</cbc:StreetName><cbc:BuildingNumber>1234</cbc:BuildingNumber><cbc:CitySubdivisionName>Olaya</cbc:CitySubdivisionName>');
    expect(xml).toContain('<cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Sara Ali</cbc:RegistrationName>');
    expect(xml).not.toContain('schemeID="NAT"');
    const citizen = buildUbl(base({ buyer: { name: 'Sara Ali', nationalId: '1098765432' } }));
    expect(citizen).toContain('<cac:PartyIdentification><cbc:ID schemeID="NAT">1098765432</cbc:ID></cac:PartyIdentification>');
  });

  it('writes a zero-rated line (citizen healthcare) as category Z with the exemption reason code and text at document level', () => {
    const xml = buildUbl(
      base({
        buyer: { name: 'Sara Ali', nationalId: '1098765432' },
        lines: [{ id: 1, name: 'Scaling', quantity: '1', unitPrice: '100.00', net: '100.00', vatAmount: '0.00', vatRate: '0.00', category: 'Z' }],
        taxSubtotals: [{ category: 'Z', rate: '0.00', taxable: '100.00', tax: '0.00', exemptionCode: 'VATEX-SA-HEA', exemptionText: 'Private healthcare to citizen' }],
        totals: { lineExtension: '100.00', taxExclusive: '100.00', taxInclusive: '100.00', taxTotal: '0.00', payable: '100.00' },
      })
    );
    expect(xml).toContain('<cbc:TaxExemptionReasonCode>VATEX-SA-HEA</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>Private healthcare to citizen</cbc:TaxExemptionReason>');
    expect(xml).toContain('<cac:ClassifiedTaxCategory><cbc:ID>Z</cbc:ID><cbc:Percent>0.00</cbc:Percent>');
  });

  it('writes a credit note as 381 with a reference to the invoice and the reason in the payment means (BR-KSA-17)', () => {
    const xml = buildUbl(base({ kind: 'credit_note', number: 'CN-2026-00002', reference: 'INV-2026-00007', reason: 'Service not performed' }));
    expect(xml).toContain('<cbc:InvoiceTypeCode name="0200000">381</cbc:InvoiceTypeCode>');
    expect(xml).toContain('<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-2026-00007</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>');
    expect(xml).toContain('<cbc:InstructionNote>Service not performed</cbc:InstructionNote>');
    expect(buildUbl(base())).not.toContain('InstructionNote');
  });

  it('uses subtype 01 for a standard invoice and escapes markup in names and reasons', () => {
    expect(transactionCode('01')).toBe('0100000');
    const xml = buildUbl(base({ subtype: '01', lines: [{ id: 1, name: 'Crown <A&B> "x"', quantity: '2', unitPrice: '50.00', net: '100.00', vatAmount: '15.00', vatRate: '15.00', category: 'S' }] }));
    expect(xml).toContain('name="0100000">388');
    expect(xml).toContain('Crown &lt;A&amp;B&gt; &quot;x&quot;');
    expect(escapeXml("it's")).toBe('it&apos;s');
  });

  it('writes the totals exactly as given, the two tax totals and the signature marker', () => {
    const xml = buildUbl(base());
    expect(xml).toContain('<cbc:TaxInclusiveAmount currencyID="SAR">115.00</cbc:TaxInclusiveAmount>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">115.00</cbc:PayableAmount>');
    expect((xml.match(/<cac:TaxTotal>/g) ?? []).length).toBe(3); // document: the bare total and the one with the subtotal; line: one
    expect(xml).toContain('<cac:Signature><cbc:ID>urn:oasis:names:specification:ubl:signature:Invoice</cbc:ID>');
  });
});
