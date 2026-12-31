// 062 (export quality, layer B, spec A5/A6): the entry points of the exports driven in the REAL built app - the file name of the download, the report event the browser sends before it,
// the money figures of the PDF against the values the API returned for the same invoice (SC-004), the toast of a forced failure, and the data exports' names and shapes.
//
// Runs after the clinical journeys (the critical path's clinic, the front desk's invoices and payments, the doctor's bill hand-off): it only READS what they left - an issued invoice
// with a payment, a patient with a chart, the audit log - and never writes clinical or money data. Layer A (`e2e/exports/`) proves the documents themselves without a stack; this file
// proves the buttons that produce them.
//
// Run on the e2e stack (docker, `deploy/compose.e2e.yaml`; see global-setup.ts):  cd e2e; npx playwright test --project=exports-ui
// It needs the whole chain before it (`dependencies`), so `--project=exports-ui` runs the earlier projects first.
import fs from 'node:fs';
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { t } from './helpers/i18n';
import { parsePdf } from './exports/lib/pdf';
import type { Download, Page } from '@playwright/test';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const TODAY = /\d{4}-\d{2}-\d{2}/;

interface Payment { id: string; payment_number: string; amount: string; balance_after?: string }
interface InvoiceJson { id: string; invoice_number: string | null; currency: string; subtotal: string; tax_amount: string; discount_amount: string; patient_paid: string; patient_balance: string; payments: Payment[]; patient: { id: string } }

/** What the API answered to the page for one call (the envelope's `data`). */
const dataOf = async (page: Page, urlPart: RegExp): Promise<{ data: unknown; url: string }> => {
  const response = await page.waitForResponse((r) => urlPart.test(r.url()) && r.request().method() === 'GET' && r.ok());
  return { data: ((await response.json()) as { data: unknown }).data, url: response.url() };
};

const bytesOf = async (download: Download): Promise<Uint8Array> => new Uint8Array(fs.readFileSync((await download.path()) as string));

/** The numbers with two decimals a PDF prints, without their thousands separators ("1,500.00" -> "1500.00"): the figures to hold against the API's. */
const figuresIn = (text: string): Set<string> => new Set([...text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).matchAll(/\d[\d,]*\.\d{2}/g)].map((m) => m[0].replace(/,/g, '')));

/** The menu of a report (Print / Save): open it by its button, choose *Save PDF*, return the download and the report event posted for it. */
const savePdf = async (page: Page, menuLabel: string, kind: string) => {
  const event = page.waitForRequest((r) => r.url().includes('/api/v1/report-events') && r.method() === 'POST' && (r.postDataJSON() as { kind?: string }).kind === kind);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: menuLabel, exact: true }).first().click();
  await page.getByRole('button', { name: t('en', 'reports.menu.save_pdf'), exact: true }).click();
  return { file: await download, body: (await event).postDataJSON() as Record<string, unknown> };
};

test.describe.configure({ mode: 'serial' });

let invoice: InvoiceJson;

test.beforeEach(async ({ page, bootstrapInfo }) => {
  await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
});

/** Opens the clinic's first issued invoice that has a payment (the front desk's journeys leave one) and keeps what the API said about it. */
const openPaidInvoice = async (page: Page): Promise<InvoiceJson> => {
  // `?view=invoices`, because the bare path does not show this list to everyone: `Invoices.tsx:84` resolves the view as
  // `requested === 'invoices' ? 'invoices' : requested === 'visits' ? 'visits' : canCollect ? 'to-collect' : 'invoices'`,
  // so a user who can collect lands on *Bills to collect*, which returns early (`:177-185`) and calls
  // `/billing/to-collect` (`api/billing.ts:252`). Waiting for the list there waited thirty seconds for a request the page
  // had no reason to make.
  const listed = dataOf(page, /\/api\/v1\/invoices(\?|$)/);
  await page.goto('/billing/invoices?view=invoices');
  const rows = ((await listed).data as { items?: { id: string; invoice_number?: string | null; status: string; patient_total?: string; patient_balance?: string }[] }).items ?? [];
  // An issued invoice with a payment: `status !== 'draft'` alone is not enough, because *Bills to collect* carries rows
  // that have no invoice number at all - a bill, not an issued invoice - and the file name below is built from that
  // number, so picking one would compare a name against `null.pdf` and ask the detail endpoint for an id that is not an
  // invoice. Requiring the number is the same condition the PDF and the report event depend on.
  const paid = rows.find(
    (r) => r.status !== 'draft' && !!r.invoice_number && Number(r.patient_total ?? 0) - Number(r.patient_balance ?? 0) > 0,
  );
  expect(paid, 'an issued invoice with a payment is left by the earlier journeys').toBeTruthy();
  const detail = dataOf(page, new RegExp(`/api/v1/invoices/${paid!.id}$`));
  await page.goto(`/billing/invoices/${paid!.id}`);
  return (await detail).data as InvoiceJson;
};

test('the invoice PDF: file name, report event, and every money figure equals the API (SC-004)', async ({ page }) => {
  invoice = await openPaidInvoice(page);
  const { file, body } = await savePdf(page, t('en', 'invoice.actions.print'), 'invoice');
  // the name carries the invoice number, never a UUID
  expect(file.suggestedFilename()).toBe(`${invoice.invoice_number}.pdf`);
  expect(file.suggestedFilename()).not.toMatch(UUID);
  // the report event names what was printed and for whom
  expect(body).toMatchObject({ kind: 'invoice', format: 'pdf', patient_id: invoice.patient.id, subject_id: invoice.id });
  // SC-004: the figures on the page are the figures of the API
  const pdf = await parsePdf(await bytesOf(file));
  const text = pdf.text;
  expect(text).toContain(invoice.invoice_number as string);
  const printed = figuresIn(text);
  for (const [name, value] of Object.entries({ subtotal: invoice.subtotal, tax: invoice.tax_amount, paid: invoice.patient_paid, balance: invoice.patient_balance })) {
    if (Number(value) !== 0) expect(printed, `the invoice PDF prints ${name} ${value}`).toContain(Number(value).toFixed(2));
  }
  // every page carries the footer's "page x of y"
  expect(pdf.pages.length).toBeGreaterThan(0);
  expect(text).toMatch(/Page 1 of \d+|صفحة/);
});

test('the receipt PDF: its own name and event, the amount and the balance right after that payment', async ({ page }) => {
  invoice ??= await openPaidInvoice(page);
  if (page.url().indexOf(invoice.id) < 0) {
    const detail = dataOf(page, new RegExp(`/api/v1/invoices/${invoice.id}$`));
    await page.goto(`/billing/invoices/${invoice.id}`);
    await detail;
  }
  const payment = invoice.payments[0];
  expect(payment, 'the invoice has a payment').toBeTruthy();
  const { file, body } = await savePdf(page, t('en', 'payment.receipt'), 'receipt');
  expect(file.suggestedFilename()).toBe(`${payment.payment_number}.pdf`);
  expect(body).toMatchObject({ kind: 'receipt', format: 'pdf', subject_id: payment.id });
  const printed = figuresIn((await parsePdf(await bytesOf(file))).text);
  expect(printed).toContain(Number(payment.amount).toFixed(2));
  // the receipt prints the SERVER's balance after this payment (balance_after), not a figure the page worked out
  if (payment.balance_after !== undefined) expect(printed).toContain(Number(payment.balance_after).toFixed(2));
});

test('a forced failure shows an error toast with its reference and saves nothing', async ({ page }) => {
  invoice ??= await openPaidInvoice(page);
  const detail = dataOf(page, new RegExp(`/api/v1/invoices/${invoice.id}$`));
  await page.goto(`/billing/invoices/${invoice.id}`);
  await detail;
  let downloads = 0;
  page.on('download', () => (downloads += 1));
  // the PDF engine is a lazy chunk: when the browser cannot load it, the export fails - the person must be told, and no file is saved
  await page.route(/\/assets\/[^/]*(Report|PageFooter|pdf|renderer|fonts)[^/]*\.js/i, (route) => route.abort());
  await page.getByRole('button', { name: t('en', 'invoice.actions.print'), exact: true }).first().click();
  await page.getByRole('button', { name: t('en', 'reports.menu.save_pdf'), exact: true }).click();
  await expect(page.getByRole('alert').or(page.locator('[role="status"]')).filter({ hasText: /./ }).first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  expect(downloads).toBe(0);
});

test('the clinical export: parts sent from the page, a CSV named by what it holds and the day, with the byte-order mark', async ({ page }) => {
  invoice ??= await openPaidInvoice(page);
  await page.goto(`/patients/${invoice.patient.id}?tab=chart`);
  await page.getByRole('button', { name: t('en', 'exchange.export.title'), exact: true }).first().click();
  await page.getByLabel(t('en', 'exchange.export.format')).selectOption('csv');
  const request = page.waitForRequest((r) => /\/clinical-export/.test(r.url()));
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: t('en', 'exchange.export.download'), exact: true }).click();
  expect(new URL((await request).url()).searchParams.get('parts')).toBe('chart');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^clinical-export(-[\w-]+)?-chart-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(file.suggestedFilename()).not.toMatch(UUID);
  const bytes = fs.readFileSync((await file.path()) as string);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
});

test('the audit log export: a CSV of the page\'s filters, named by the day, recorded as an export', async ({ page }) => {
  await page.goto('/admin/audit-logs');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: t('en', 'audit.export_csv'), exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(new RegExp(`^audit-log-${TODAY.source}\\.csv$`));
  const text = fs.readFileSync((await file.path()) as string, 'utf8').replace(/^﻿/, '');
  // 064: the actor's staff code in the branch of the operation has its own column.
  expect(text.split('\r\n')[0]).toBe('Time,Actor,Staff code,Action,Record type,Record,Description,Source,Changed fields');
  // the export itself is in the log the next time it is read, and no value of a change is in the file
  await page.reload();
  await expect(page.getByText(/export audit_log/i).first()).toBeVisible();
});

test('a report table downloads as Excel next to its CSV', async ({ page }) => {
  await page.goto('/reports');
  const download = page.waitForEvent('download');
  // a table's button is named by its table ("Download <table> as Excel"), the bare label only when no table is named
  await page.getByRole('button', { name: /Excel/ }).first().click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  const bytes = fs.readFileSync((await file.path()) as string);
  expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK');
});

test('the treatment plan PDF: named by the plan number, with its report event', async ({ page }) => {
  const listed = dataOf(page, /\/api\/v1\/treatment-plans\?/);
  await page.goto('/treatment-plans');
  const plans = ((await listed).data as { items?: { id: string; plan_number: string }[] }).items ?? [];
  test.skip(plans.length === 0, 'the earlier journeys left no treatment plan');
  const detail = dataOf(page, new RegExp(`/api/v1/treatment-plans/${plans[0].id}$`));
  await page.goto(`/treatment-plans/${plans[0].id}`);
  await detail;
  const { file, body } = await savePdf(page, t('en', 'treatment_plan.report.print'), 'treatment_plan');
  expect(file.suggestedFilename()).toBe(`treatment-plan-${plans[0].plan_number}.pdf`);
  expect(body).toMatchObject({ kind: 'treatment_plan', format: 'pdf', subject_id: plans[0].id });
  expect((await parsePdf(await bytesOf(file))).text).toContain(plans[0].plan_number);
});
