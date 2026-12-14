import request from 'supertest';
import type { Express } from 'express';
import { bearer } from '../setup/auth';
import { prisma } from '../setup/db';
import type { CycleContext } from '../cycle/fixtures';

/** 063: shared helpers of the e-invoicing suites (a clinic onboarded in the sandbox, invoices issued through the API). */
export const TAX = {
  vat_number: '399999999900003',
  legal_name: 'عيادة الاختبار',
  legal_name_en: 'Test Clinic',
  address_building: '1234',
  address_street: 'King Fahd Road',
  address_district: 'Olaya',
  address_city: 'Riyadh',
  address_postal: '12345',
};

export const apiOf = (app: Express) => (method: 'get' | 'post' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
  const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
  return body ? r.send(body) : r;
};

/**
 * 063: every call below is a precondition, and a precondition nobody checks turns a failed call into a
 * symptom three lines later. A `/issue` that returns 409 or 500 used to surface as "no e-invoice document",
 * which reads like the switch logic is wrong when it is the call that failed. This stops at the call, names
 * it and prints what came back.
 */
const ok = (res: request.Response, what: string, expected?: number) => {
  const passed = expected === undefined ? res.status >= 200 && res.status < 300 : res.status === expected;
  if (!passed) {
    throw new Error(`${what} returned ${res.status}${expected === undefined ? '' : `, expected ${expected}`}: ${JSON.stringify(res.body).slice(0, 500)}`);
  }
  return res;
};

/** The five onboarding calls in the sandbox; `enable` also turns the switch on. */
export const onboard = async (app: Express, ctx: CycleContext, enable = true) => {
  const api = apiOf(app);
  ok(await api('put', ctx.ownerToken, 'einvoicing/settings', TAX), 'PUT einvoicing/settings');
  ok(await api('post', ctx.ownerToken, 'einvoicing/onboarding/start'), 'POST einvoicing/onboarding/start');
  ok(await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-csid', { otp: '123456' }), 'POST einvoicing/onboarding/compliance-csid');
  ok(await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-checks'), 'POST einvoicing/onboarding/compliance-checks');
  ok(await api('post', ctx.ownerToken, 'einvoicing/onboarding/production-csid'), 'POST einvoicing/onboarding/production-csid');
  // MUTATION, not to be merged: the switch call is made to fail, to show the helper names it.
  if (enable) ok(await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: 'yes' as unknown as boolean }), 'PUT einvoicing/switch');
};

let seq = 0;
/** A patient (not a citizen unless told) and an issued invoice for them; returns the invoice id and number. */
export const issueFor = async (app: Express, ctx: CycleContext, patient: Record<string, unknown> = {}, unitPrice = 100) => {
  seq += 1;
  const created = await prisma.patient.create({
    data: { branch_id: ctx.branchId, patient_number: `P-EF-${Date.now() % 1000000}-${seq}`, first_name: 'Ein', last_name: `P${seq}`, phone: `+9665${String(70000000 + (Date.now() % 1000000) * 10 + seq).slice(-8)}`, nationality: 'EG', ...patient },
  });
  const api = apiOf(app);
  const draft = ok(await api('post', ctx.accountant.token, 'invoices', { patient_id: created.id, items: [{ description: 'Filling', unit_price: unitPrice }] }), 'POST invoices');
  const issued = ok(await api('post', ctx.accountant.token, `invoices/${draft.body.data.id}/issue`), 'POST invoices/:id/issue', 200);
  return { id: draft.body.data.id as string, number: issued.body.data?.invoice_number as string, status: issued.status, patientId: created.id };
};
