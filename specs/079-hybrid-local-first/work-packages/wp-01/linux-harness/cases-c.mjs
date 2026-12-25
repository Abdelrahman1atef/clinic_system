/**
 * POC-010 and POC-011: an invoice is created, priced, issued and read back; a payment is posted twice with one
 * idempotency key and counted once.
 *
 * The VAT is not read from the response and trusted - it is calculated here at 15% of the subtotal and compared, which
 * is what makes the case independent of the code it is testing.
 */
import crypto from 'node:crypto';
import {
  assertion,
  call,
  caseResult,
  dataOf,
  errorOf,
  guarded,
  itemsOf,
  readFixture,
  requireFixture,
  saveArtifact,
  signIn,
  writeFixture,
} from './lib.mjs';

async function poc010(owner) {
  const patientId = requireFixture('patient-id.txt', 'POC-004 creates the patient');
  const encounterId = readFixture('encounter-id.txt');
  const create = await call('POST', '/api/v1/invoices', {
    token: owner,
    body: encounterId ? { patient_id: patientId, encounter_id: encounterId } : { patient_id: patientId },
  });
  const invoiceId = dataOf(create)?.id ?? null;
  const item = invoiceId
    ? await call('POST', `/api/v1/invoices/${invoiceId}/items`, {
        token: owner,
        body: { description: 'Synthetic proof item', quantity: 2, unit_price: 100 },
      })
    : { status: 0 };
  const issue = invoiceId ? await call('POST', `/api/v1/invoices/${invoiceId}/issue`, { token: owner, body: {} }) : { status: 0 };
  const reread = invoiceId ? await call('GET', `/api/v1/invoices/${invoiceId}`, { token: owner }) : { status: 0 };
  const invoice = dataOf(reread) ?? {};
  const items = invoice.items ?? [];
  const subtotal = items.reduce((sum, i) => sum + Number(i.unit_price ?? 0) * Number(i.quantity ?? 0), 0);
  const vat = Number(invoice.vat_amount ?? invoice.tax_amount ?? 0);
  const total = Number(invoice.total ?? 0);
  const number = invoice.invoice_number ?? invoice.number ?? invoice.code ?? null;
  const expectedVat = Math.round(200 * 0.15 * 100) / 100;
  if (invoiceId) writeFixture('invoice-id.txt', invoiceId);
  saveArtifact('POC-010', 'invoice.json', { create: create.json, item: item.json, issue: issue.json, reread: reread.json });
  return caseResult({
    id: 'POC-010',
    status: 'pass',
    assertions: [
      assertion('the invoice is created', create.status === 201, 201, create.status),
      assertion('the line is accepted', item.status < 300, '2xx', item.status),
      assertion('the invoice issues', issue.status < 300, '2xx', issue.status),
      assertion('the invoice carries a number', typeof number === 'string' && number.length > 0, 'an invoice number', number),
      assertion('the subtotal is 2 x 100', Math.abs(subtotal - 200) < 0.01, 200, subtotal),
      assertion('VAT is 15% of the subtotal, calculated here', Math.abs(vat - expectedVat) < 0.02, expectedVat, vat),
      assertion('the total is subtotal plus VAT', Math.abs(total - (subtotal + vat)) < 0.02, subtotal + vat, total),
    ],
    facts: {
      patient_id: patientId,
      encounter_id: encounterId,
      invoice_id: invoiceId,
      invoice_number: number,
      items: items.length,
      subtotal,
      vat,
      total,
      create: { status: create.status, error: errorOf(create) },
      issue: { status: issue.status, error: errorOf(issue) },
    },
  });
}

async function poc011(owner) {
  const invoiceId = requireFixture('invoice-id.txt', 'POC-010 issues the invoice');
  const before = await call('GET', `/api/v1/invoices/${invoiceId}`, { token: owner });
  const outstanding = Number(dataOf(before)?.balance ?? dataOf(before)?.total ?? 0);
  const idempotencyKey = crypto.randomUUID();
  const body = { amount: outstanding, payment_method: 'cash' };
  const first = await call('POST', `/api/v1/invoices/${invoiceId}/payments`, {
    token: owner,
    headers: { 'Idempotency-Key': idempotencyKey },
    body,
  });
  const retry = await call('POST', `/api/v1/invoices/${invoiceId}/payments`, {
    token: owner,
    headers: { 'Idempotency-Key': idempotencyKey },
    body,
  });
  const after = await call('GET', `/api/v1/invoices/${invoiceId}`, { token: owner });
  const payments = dataOf(after)?.payments ?? [];
  const balance = Number(dataOf(after)?.balance ?? -1);
  saveArtifact('POC-011', 'payments.json', { first: first.json, retry: retry.json, after: after.json });
  return caseResult({
    id: 'POC-011',
    status: 'pass',
    assertions: [
      assertion('the payment is accepted', first.status < 300, '2xx', first.status),
      assertion('the retry with the same key is accepted', retry.status < 300, '2xx', retry.status),
      assertion('the invoice carries exactly one payment', payments.length === 1, 1, payments.length),
      assertion('the balance is zero', balance === 0, 0, balance),
    ],
    facts: {
      invoice_id: invoiceId,
      outstanding_before: outstanding,
      idempotency_key: idempotencyKey,
      first_payment: { status: first.status, id: dataOf(first)?.id ?? null, error: errorOf(first) },
      retry: { status: retry.status, id: dataOf(retry)?.id ?? null, error: errorOf(retry) },
      payments: payments.length,
      balance,
      paid_amount: dataOf(after)?.paid_amount ?? null,
    },
  });
}

export default async function run() {
  const owner = (await signIn('owner')).token;
  return [await guarded('POC-010', () => poc010(owner)), await guarded('POC-011', () => poc011(owner))];
}
