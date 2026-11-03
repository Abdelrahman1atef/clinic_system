/**
 * 063 (MVP v1.63 §12 rule 43; research R1 / R2): the clinic's e-invoice as a UBL 2.1 XML document in the shape ZATCA's XML Implementation Standard v1.2
 * requires (invoice 388, credit note 381, subtype 01 tax / 02 simplified in the transaction code `NNPNESB`). Pure: it formats what it is given and does no
 * money arithmetic - the caller proves the totals equal the clinic invoice (FR-015).
 *
 * The output is COMPACT (no whitespace between elements) on purpose: the document hash is taken over the canonical XML after `ext:UBLExtensions`, the
 * `cac:AdditionalDocumentReference` with ID `QR` and `cac:Signature` are removed, so the unsigned document and the final one must differ only by those
 * elements and not by any stray text node. `buildUbl(doc, {})` is what gets hashed; `buildUbl(doc, { extensions, qr })` is what is stored and reported.
 */
import { ksaStamp } from './ksa-time';

/** `debit_note` (383) exists only for the compliance-check documents ZATCA asks for (spec Open decision C): the clinic issues none. */
export type UblKind = 'invoice' | 'credit_note' | 'debit_note';
/** `01` tax (standard) invoice, `02` simplified tax invoice. */
export type UblSubtype = '01' | '02';

export interface UblAddress {
  street: string;
  building: string;
  district: string;
  city: string;
  postal: string;
}

export interface UblParty {
  name: string;
  /** 15-digit VAT registration number, when the party has one. */
  vatNumber?: string | null;
  /** The seller's commercial registration number (scheme CRN). */
  crNumber?: string | null;
  /** The buyer's national ID (scheme NAT) - mandatory with VATEX-SA-HEA (BR-KSA-49). */
  nationalId?: string | null;
  address?: UblAddress | null;
}

export type TaxCategory = 'S' | 'Z';

export interface UblLine {
  id: number;
  name: string;
  quantity: string;
  /** Unit price excluding VAT. */
  unitPrice: string;
  /** Quantity x price, excluding VAT, after any line discount. */
  net: string;
  vatAmount: string;
  vatRate: string;
  category: TaxCategory;
  /** `quantity x unitPrice - net` when the invoice discount lowered the line (a line-level allowance keeps price x quantity - allowance = net). */
  allowance?: string;
}

export interface UblTaxSubtotal {
  category: TaxCategory;
  rate: string;
  taxable: string;
  tax: string;
  /** Category Z needs one (BR-KSA-24 / -CL): `VATEX-SA-HEA` for the citizen healthcare exemption. */
  exemptionCode?: string | null;
  exemptionText?: string | null;
}

export interface UblDocumentInput {
  kind: UblKind;
  subtype: UblSubtype;
  /** The clinic's invoice or credit-note number (BT-1). */
  number: string;
  uuid: string;
  /** The instant the document is generated, from the server clock. */
  issuedAt: Date;
  /** The tamper-resistant counter (KSA-16) and the previous document's hash (KSA-13). */
  icv: bigint;
  pih: string;
  currency: 'SAR';
  seller: UblParty;
  buyer: UblParty;
  lines: UblLine[];
  taxSubtotals: UblTaxSubtotal[];
  totals: { lineExtension: string; taxExclusive: string; taxInclusive: string; taxTotal: string; payable: string };
  /** A credit note's original invoice number (the reference) and the reason (KSA-10, BR-KSA-17). */
  reference?: string | null;
  reason?: string | null;
  /** ZATCA code list 4461 subset: 10 cash, 48 card, 42 bank transfer, 30 credit transfer. */
  paymentMeansCode?: string;
}

export interface UblAssembly {
  /** The whole `ext:UBLExtensions` element (the XAdES signature block), once signed. */
  extensions?: string;
  /** The Base64 QR payload, once built. */
  qr?: string;
}

const NAMESPACES =
  'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ' +
  'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" ' +
  'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" ' +
  'xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"';

export const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const el = (name: string, content: string, attributes = ''): string => `<${name}${attributes ? ` ${attributes}` : ''}>${content}</${name}>`;
const text = (name: string, value: string, attributes = '') => el(name, escapeXml(value), attributes);
const amount = (name: string, value: string) => text(name, value, 'currencyID="SAR"');

const address = (a?: UblAddress | null): string =>
  a
    ? el(
        'cac:PostalAddress',
        text('cbc:StreetName', a.street) +
          text('cbc:BuildingNumber', a.building) +
          text('cbc:CitySubdivisionName', a.district) +
          text('cbc:CityName', a.city) +
          text('cbc:PostalZone', a.postal) +
          el('cac:Country', text('cbc:IdentificationCode', 'SA'))
      )
    : '';

const party = (p: UblParty, role: 'seller' | 'buyer'): string => {
  const ids =
    role === 'seller' && p.crNumber
      ? el('cac:PartyIdentification', text('cbc:ID', p.crNumber, 'schemeID="CRN"'))
      : role === 'buyer' && p.nationalId
        ? el('cac:PartyIdentification', text('cbc:ID', p.nationalId, 'schemeID="NAT"'))
        : '';
  const tax = p.vatNumber ? el('cac:PartyTaxScheme', text('cbc:CompanyID', p.vatNumber) + el('cac:TaxScheme', text('cbc:ID', 'VAT'))) : '';
  const legal = p.name ? el('cac:PartyLegalEntity', text('cbc:RegistrationName', p.name)) : '';
  return el('cac:Party', ids + address(p.address) + tax + legal);
};

const taxCategory = (category: TaxCategory, rate: string, exemption?: { code?: string | null; text?: string | null }): string =>
  el(
    'cac:TaxCategory',
    text('cbc:ID', category, 'schemeID="UN/ECE 5305" schemeAgencyID="6"') +
      text('cbc:Percent', rate) +
      (category === 'Z' && exemption?.code ? text('cbc:TaxExemptionReasonCode', exemption.code) + text('cbc:TaxExemptionReason', exemption.text ?? '') : '') +
      el('cac:TaxScheme', text('cbc:ID', 'VAT', 'schemeID="UN/ECE 5153" schemeAgencyID="6"'))
  );

/** The ZATCA transaction code `NNPNESB`: subtype, then flags third-party / nominal / export / summary / self-billed all off. */
export const transactionCode = (subtype: UblSubtype): string => `${subtype}00000`;

export const buildUbl = (doc: UblDocumentInput, assembly: UblAssembly = {}): string => {
  // Saudi local date and time, no suffix (research R11); the QR's timestamp is built from the same function.
  const { date: issueDate, time: issueTime } = ksaStamp(doc.issuedAt);
  const typeCode = doc.kind === 'credit_note' ? '381' : doc.kind === 'debit_note' ? '383' : '388';
  const isNote = doc.kind !== 'invoice';

  const lines = doc.lines
    .map((line) => {
      return el(
        'cac:InvoiceLine',
        text('cbc:ID', String(line.id)) +
          text('cbc:InvoicedQuantity', line.quantity, 'unitCode="PCE"') +
          amount('cbc:LineExtensionAmount', line.net) +
          (line.allowance
            ? el('cac:AllowanceCharge', text('cbc:ChargeIndicator', 'false') + text('cbc:AllowanceChargeReason', 'discount') + amount('cbc:Amount', line.allowance))
            : '') +
          el('cac:TaxTotal', amount('cbc:TaxAmount', line.vatAmount) + amount('cbc:RoundingAmount', (Number(line.net) + Number(line.vatAmount)).toFixed(2))) +
          el(
            'cac:Item',
            text('cbc:Name', line.name) +
              el(
                'cac:ClassifiedTaxCategory',
                text('cbc:ID', line.category) + text('cbc:Percent', line.vatRate) + el('cac:TaxScheme', text('cbc:ID', 'VAT'))
              )
          ) +
          el('cac:Price', amount('cbc:PriceAmount', line.unitPrice))
      );
    })
    .join('');

  const subtotals = doc.taxSubtotals
    .map((t) =>
      el(
        'cac:TaxSubtotal',
        amount('cbc:TaxableAmount', t.taxable) + amount('cbc:TaxAmount', t.tax) + taxCategory(t.category, t.rate, { code: t.exemptionCode, text: t.exemptionText })
      )
    )
    .join('');

  const referenceBlock =
    isNote && doc.reference ? el('cac:BillingReference', el('cac:InvoiceDocumentReference', text('cbc:ID', doc.reference))) : '';

  const paymentMeans = el(
    'cac:PaymentMeans',
    text('cbc:PaymentMeansCode', doc.paymentMeansCode ?? '10') + (isNote && doc.reason ? text('cbc:InstructionNote', doc.reason) : '')
  );

  const qrReference = assembly.qr
    ? el('cac:AdditionalDocumentReference', text('cbc:ID', 'QR') + el('cac:Attachment', text('cbc:EmbeddedDocumentBinaryObject', assembly.qr, 'mimeCode="text/plain"')))
    : '';

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    el(
      'Invoice',
      (assembly.extensions ?? '') +
        text('cbc:ProfileID', 'reporting:1.0') +
        text('cbc:ID', doc.number) +
        text('cbc:UUID', doc.uuid) +
        text('cbc:IssueDate', issueDate) +
        text('cbc:IssueTime', issueTime) +
        text('cbc:InvoiceTypeCode', typeCode, `name="${transactionCode(doc.subtype)}"`) +
        text('cbc:DocumentCurrencyCode', doc.currency) +
        text('cbc:TaxCurrencyCode', doc.currency) +
        referenceBlock +
        el('cac:AdditionalDocumentReference', text('cbc:ID', 'ICV') + text('cbc:UUID', doc.icv.toString())) +
        el(
          'cac:AdditionalDocumentReference',
          text('cbc:ID', 'PIH') + el('cac:Attachment', text('cbc:EmbeddedDocumentBinaryObject', doc.pih, 'mimeCode="text/plain"'))
        ) +
        qrReference +
        el('cac:Signature', text('cbc:ID', 'urn:oasis:names:specification:ubl:signature:Invoice') + text('cbc:SignatureMethod', 'urn:oasis:names:specification:ubl:dsig:enveloped:xades')) +
        el('cac:AccountingSupplierParty', party(doc.seller, 'seller')) +
        el('cac:AccountingCustomerParty', party(doc.buyer, 'buyer')) +
        el('cac:Delivery', text('cbc:ActualDeliveryDate', issueDate) + text('cbc:LatestDeliveryDate', issueDate)) +
        paymentMeans +
        el('cac:TaxTotal', amount('cbc:TaxAmount', doc.totals.taxTotal)) +
        el('cac:TaxTotal', amount('cbc:TaxAmount', doc.totals.taxTotal) + subtotals) +
        el(
          'cac:LegalMonetaryTotal',
          amount('cbc:LineExtensionAmount', doc.totals.lineExtension) +
            amount('cbc:TaxExclusiveAmount', doc.totals.taxExclusive) +
            amount('cbc:TaxInclusiveAmount', doc.totals.taxInclusive) +
            amount('cbc:AllowanceTotalAmount', '0.00') +
            amount('cbc:PrepaidAmount', '0.00') +
            amount('cbc:PayableAmount', doc.totals.payable)
        ) +
        lines,
      NAMESPACES
    )
  );
};
