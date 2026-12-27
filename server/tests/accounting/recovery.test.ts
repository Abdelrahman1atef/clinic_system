import appDb from '../../src/config/db';
import { captureAccountingSource, captureInsurerPaymentMovement, captureInvoiceCreditNote } from '../../src/modules/accounting/accounting.service';
import { processAccountingBatch } from '../../src/modules/accounting/accounting.processor';
import { runAsOrganization } from '../../src/shared/request-context';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';

beforeAll(seedReferenceRows);
afterAll(disconnectDb);

it('recovers durable source events after a transient posting failure and prevents concurrent duplicates', async () => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Accounting recovery clinic' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const day = new Date('2026-12-01T00:00:00.000Z');
  const book = await prisma.accountingBook.create({ data: {
    organization_id: organization.id, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh',
    fiscal_start_month: 1, cutover_day: day, stock_method: 'fifo', activated_at: day,
  } });
  await prisma.accountingPeriod.create({ data: { organization_id: organization.id, book_id: book.id, start_day: day } });
  const drawer = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
    code: 'DRAWER', name_en: 'Cash drawer', name_ar: 'الصندوق', type: 'asset', source_mapping: 'cash_drawer', statement_key: 'cash' } });
  const receivable = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
    code: 'PATIENT_AR', name_en: 'Patient receivable', name_ar: 'ذمم المرضى', type: 'asset', source_mapping: 'patient_receivable', statement_key: 'receivables' } });

  const captureReceipt = (sourceId: string) => runAsOrganization(organization.id, () => appDb.$transaction((tx) => captureAccountingSource(tx, {
    organization_id: organization.id, book_id: book.id, source_kind: 'patient_payment', source_id: sourceId,
    event_kind: 'receipt', source_version: 1, predecessor_id: null, effective_day: day,
    payload: { branch_id: branch.id, invoice_id: 'fixture-invoice', patient_id: 'fixture-patient', payment_method: 'cash', amount_minor: '1250', currency: 'SAR' },
    payload_hash: `hash-${sourceId}`,
  })));
  const retryable = await captureReceipt('recovery-payment');

  await prisma.$executeRawUnsafe(`CREATE FUNCTION test_fail_accounting_journal() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected transient accounting failure'; END $$`);
  await prisma.$executeRawUnsafe('CREATE TRIGGER test_fail_accounting_journal BEFORE INSERT ON accounting_journals FOR EACH ROW EXECUTE FUNCTION test_fail_accounting_journal()');
  try {
    const failed = await processAccountingBatch({ now: day, batchSize: 5 });
    expect(failed.deferred).toBe(1);
    const waiting = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: retryable.id } });
    expect(waiting).toMatchObject({ status: 'pending', attempt_count: 1, last_error_code: 'accounting_processing_error' });
    expect(waiting.next_attempt_at?.getTime()).toBe(day.getTime() + 30_000);
    expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id } })).toBe(0);
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS test_fail_accounting_journal ON accounting_journals');
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS test_fail_accounting_journal()');
  }

  const recovered = await processAccountingBatch({ now: new Date(day.getTime() + 30_001), batchSize: 5 });
  expect(recovered.posted).toBe(1);
  const posted = await prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: retryable.id } });
  expect(posted).toMatchObject({ status: 'posted', attempt_count: 2, last_error_code: null });
  expect(posted.processed_at).toBeInstanceOf(Date);
  const journal = await prisma.accountingJournal.findFirstOrThrow({ where: { organization_id: organization.id, event_id: retryable.id } });
  expect(await prisma.accountingJournalLine.findMany({ where: { organization_id: organization.id, journal_id: journal.id } })).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: drawer.id, branch_id: branch.id, debit_minor: 1250n, credit_minor: 0n }),
    expect.objectContaining({ account_id: receivable.id, branch_id: branch.id, debit_minor: 0n, credit_minor: 1250n }),
  ]));
  expect((await processAccountingBatch({ now: new Date(day.getTime() + 60_000), batchSize: 5 })).posted).toBe(0);
  expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id, event_id: retryable.id } })).toBe(1);

  const concurrent = await captureReceipt('concurrent-payment');
  const results = await Promise.all([
    processAccountingBatch({ now: new Date(day.getTime() + 60_000), batchSize: 5 }),
    processAccountingBatch({ now: new Date(day.getTime() + 60_000), batchSize: 5 }),
  ]);
  expect(results.reduce((sum, value) => sum + value.posted, 0)).toBe(1);
  expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id, event_id: concurrent.id } })).toBe(1);
});

it('moves a source event arriving in a closed period to observable review', async () => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Accounting closed period clinic' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const day = new Date('2026-12-01T00:00:00.000Z');
  const book = await prisma.accountingBook.create({ data: { organization_id: organization.id, currency: 'SAR', minor_digits: 2,
    timezone: 'Asia/Riyadh', fiscal_start_month: 1, cutover_day: day, stock_method: 'fifo', activated_at: day } });
  const period = await prisma.accountingPeriod.create({ data: { organization_id: organization.id, book_id: book.id, start_day: day } });
  const drawer = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
    code: 'DRAWER', name_en: 'Cash drawer', name_ar: 'الصندوق', type: 'asset', source_mapping: 'cash_drawer', statement_key: 'cash' } });
  await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
    code: 'PATIENT_AR', name_en: 'Patient receivable', name_ar: 'ذمم المرضى', type: 'asset', source_mapping: 'patient_receivable', statement_key: 'receivables' } });
  const event = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => captureAccountingSource(tx, {
    organization_id: organization.id, book_id: book.id, source_kind: 'patient_payment', source_id: 'closed-period-payment',
    event_kind: 'receipt', source_version: 1, predecessor_id: null, effective_day: day,
    payload: { branch_id: branch.id, invoice_id: 'fixture-invoice', patient_id: 'fixture-patient', payment_method: 'cash', amount_minor: '100', currency: 'SAR' },
    payload_hash: 'closed-period-hash',
  })));
  await prisma.accountingPeriod.update({ where: { id: period.id }, data: { status: 'published' } });
  await processAccountingBatch({ now: day, batchSize: 5 });
  await expect(prisma.accountingSourceEvent.findUniqueOrThrow({ where: { id: event.id } })).resolves.toMatchObject({
    status: 'review', last_error_code: 'accounting_conflict', next_attempt_at: null,
  });
  expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id } })).toBe(0);
  expect(drawer.source_mapping).toBe('cash_drawer');
});

it('dates a credit note and an insurer reversal by the clinic\'s day, which after midnight is not the UTC day (#973)', async () => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Accounting after midnight clinic' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const day = new Date('2026-12-01T00:00:00.000Z');
  const book = await prisma.accountingBook.create({ data: { organization_id: organization.id, currency: 'SAR', minor_digits: 2,
    timezone: 'Asia/Riyadh', fiscal_start_month: 1, cutover_day: day, stock_method: 'fifo', activated_at: day } });
  // 01:30 on the first of January in Riyadh, and still December in UTC.
  const afterMidnight = new Date('2026-12-31T22:30:00.000Z');
  const amount = (value: string) => ({ toString: () => value });
  const payment = { id: 'insurer-payment-after-midnight', organization_id: organization.id, branch_id: branch.id,
    insurance_company_id: 'insurance-after-midnight', method: 'bank_transfer', payment_date: day, amount: amount('25.00') };

  const { reversal, credit } = await runAsOrganization(organization.id, () => appDb.$transaction(async (tx) => {
    await captureInsurerPaymentMovement(tx, payment, []);
    await captureAccountingSource(tx, { organization_id: organization.id, book_id: book.id, source_kind: 'invoice', source_id: 'invoice-after-midnight',
      event_kind: 'issued', source_version: 1, predecessor_id: null, effective_day: day, payload: { subtotal_minor: '10000', earned_minor: '10000' },
      payload_hash: 'invoice-after-midnight' });
    return {
      reversal: await captureInsurerPaymentMovement(tx, payment, [], afterMidnight),
      credit: await captureInvoiceCreditNote(tx, {
        note: { id: 'note-after-midnight', organization_id: organization.id, invoice_id: 'invoice-after-midnight', invoice_item_id: null,
          patient_amount: amount('10.00'), insurer_amount: amount('0.00'), patient_tax: amount('0.00'), insurer_tax: amount('0.00'), created_at: afterMidnight },
        invoice: { branch_id: branch.id, patient_balance: amount('90.00'), insurer_balance: amount('0.00') },
      }),
    };
  }));

  expect(reversal?.effective_day.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  expect(credit?.effective_day.toISOString()).toBe('2027-01-01T00:00:00.000Z');
});

it('holds a dependent insurer reversal until its receipt revision is eligible and posted', async () => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Accounting event order clinic' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const day = new Date('2026-12-01T00:00:00.000Z');
  const book = await prisma.accountingBook.create({ data: { organization_id: organization.id, currency: 'SAR', minor_digits: 2,
    timezone: 'Asia/Riyadh', fiscal_start_month: 1, cutover_day: day, stock_method: 'fifo', activated_at: day } });
  await prisma.accountingPeriod.create({ data: { organization_id: organization.id, book_id: book.id, start_day: day } });
  for (const account of [
    { code: 'BANK', name_en: 'Bank', name_ar: 'البنك', type: 'asset' as const, source_mapping: 'bank' as const, statement_key: 'cash' },
    { code: 'UNAPPLIED', name_en: 'Unapplied insurer', name_ar: 'مقبوضات التأمين غير المخصصة', type: 'liability' as const, source_mapping: 'unapplied_insurer' as const, statement_key: 'liabilities' },
  ]) await prisma.accountingAccount.create({ data: { ...account, organization_id: organization.id, book_id: book.id } });
  const payment = { id: 'insurer-payment-ordering', organization_id: organization.id, branch_id: branch.id,
    insurance_company_id: 'insurance-ordering', method: 'bank_transfer', payment_date: day, amount: { toString: () => '25.00' } };
  const receipt = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => captureInsurerPaymentMovement(tx, payment, [])));
  const reversal = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
    captureInsurerPaymentMovement(tx, payment, [], new Date('2026-12-02T00:00:00.000Z'))));
  expect(reversal?.predecessor_id).toBe(receipt?.id);
  await prisma.accountingSourceEvent.update({ where: { id: receipt!.id }, data: { next_attempt_at: new Date(day.getTime() + 3_600_000) } });

  await processAccountingBatch({ now: day, batchSize: 10 });
  expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id, event_id: { in: [receipt!.id, reversal!.id] } } })).toBe(0);
  expect(await prisma.accountingSourceEvent.findMany({ where: { id: { in: [receipt!.id, reversal!.id] } }, orderBy: { source_version: 'asc' } }))
    .toEqual(expect.arrayContaining([expect.objectContaining({ id: receipt!.id, status: 'pending' }), expect.objectContaining({ id: reversal!.id, status: 'pending' })]));

  await prisma.accountingSourceEvent.update({ where: { id: receipt!.id }, data: { next_attempt_at: null } });
  await processAccountingBatch({ now: new Date(day.getTime() + 3_600_001), batchSize: 10 });
  expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id, event_id: { in: [receipt!.id, reversal!.id] } } })).toBe(2);
  expect(await prisma.accountingSourceEvent.findMany({ where: { id: { in: [receipt!.id, reversal!.id] } } }))
    .toEqual(expect.arrayContaining([expect.objectContaining({ id: receipt!.id, status: 'posted' }), expect.objectContaining({ id: reversal!.id, status: 'posted' })]));
});
