import { applyAdvanceLines, applyPatientCreditLines, correctPatientPaymentLines, deliveredRevenueLines, deferredInvoiceLines, patientAdvanceReceiptLines, refundPatientCreditLines, revenueCreditLines } from '../../src/modules/accounting/revenue-postings';
import { isBalancedJournal } from '../../src/modules/accounting/journal-math';
import appDb from '../../src/config/db';
import { allocateMinorUnits, classifyPackageDelta, effectiveAllocationAmounts, captureInsurerPaymentMovement, captureIssuedInvoice, capturePatientPaymentMovement, captureProcedureDelivery, postInsurerPaymentMovement, postIssuedInvoice, postPatientPaymentMovement, postProcedureDelivery } from '../../src/modules/accounting/accounting.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';

beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const accounts = {
  deferred_service: 'deferred',
  patient_receivable: 'patient-ar',
  insurer_receivable: 'insurer-ar',
  service_revenue: 'revenue',
  tax_payable: 'tax',
  bank: 'bank',
  cash_drawer: 'drawer',
  processor_clearing: 'processor',
  patient_advance: 'advance',
  credit_payable: 'credit',
} as const;
const branchId = 'branch';

describe('accounting revenue postings', () => {
  it('earns delivered value once across deferred and payer balances', () => {
    const lines = deliveredRevenueLines({ branchId, accounts, amountMinor: 300n, deferredAppliedMinor: 200n,
      patientReceivableMinor: 50n, insurerReceivableMinor: 50n });
    expect(isBalancedJournal(lines)).toBe(true);
    expect(lines).toEqual([
      { accountId: 'deferred', branchId, debitMinor: 200n, creditMinor: 0n },
      { accountId: 'patient-ar', branchId, debitMinor: 50n, creditMinor: 0n },
      { accountId: 'insurer-ar', branchId, debitMinor: 50n, creditMinor: 0n },
      { accountId: 'revenue', branchId, debitMinor: 0n, creditMinor: 300n },
    ]);
  });

  it('defers an issued invoice and its tax instead of recognizing service revenue', () => {
    const lines = deferredInvoiceLines({ branchId, accounts, patientMinor: 100n, insurerMinor: 200n,
      patientTaxMinor: 7n, insurerTaxMinor: 8n, taxMinor: 15n });
    expect(isBalancedJournal(lines)).toBe(true);
    expect(lines.find(({ accountId }) => accountId === 'revenue')).toBeUndefined();
    expect(lines.find(({ accountId }) => accountId === 'patient-ar')).toMatchObject({ debitMinor: 107n });
    expect(lines.find(({ accountId }) => accountId === 'deferred')).toMatchObject({ creditMinor: 300n });
    expect(lines.find(({ accountId }) => accountId === 'tax')).toMatchObject({ creditMinor: 15n });
  });

  it('records an advance receipt once and applies it without a second cash movement', () => {
    const receipt = patientAdvanceReceiptLines({ branchId, accounts, cashAccount: 'cash_drawer', amountMinor: 900n });
    const application = applyAdvanceLines({ branchId, accounts, amountMinor: 300n });
    expect(isBalancedJournal(receipt)).toBe(true);
    expect(receipt).toContainEqual({ accountId: 'drawer', branchId, debitMinor: 900n, creditMinor: 0n });
    expect(isBalancedJournal(application)).toBe(true);
    expect(application).not.toContainEqual(expect.objectContaining({ accountId: 'drawer' }));
  });

  it('reverses earned, deferred and tax amounts into receivable and retained credit', () => {
    const lines = revenueCreditLines({ branchId, accounts, earnedMinor: 40n, deferredMinor: 60n, taxMinor: 15n,
      receivableReductionMinor: 100n, patientCreditMinor: 15n });
    expect(isBalancedJournal(lines)).toBe(true);
    expect(lines.find(({ accountId }) => accountId === 'revenue')).toMatchObject({ debitMinor: 40n });
    expect(lines.find(({ accountId }) => accountId === 'deferred')).toMatchObject({ debitMinor: 60n });
    expect(lines.find(({ accountId }) => accountId === 'tax')).toMatchObject({ debitMinor: 15n });
    expect(lines.find(({ accountId }) => accountId === 'credit')).toMatchObject({ creditMinor: 15n });
  });

  it('keeps patient and insurer receivables separated in the delivered allocation', () => {
    const patientDue = deliveredRevenueLines({ branchId, accounts, amountMinor: 300n, deferredAppliedMinor: 0n,
      patientReceivableMinor: 100n, insurerReceivableMinor: 200n });
    expect(isBalancedJournal(patientDue)).toBe(true);
    expect(patientDue.find(({ accountId }) => accountId === 'insurer-ar')).toMatchObject({ debitMinor: 200n });
    expect(patientDue.find(({ accountId }) => accountId === 'patient-ar')).toMatchObject({ debitMinor: 100n });
  });

  it('reinstates receivable on a real payment return and settles retained credits by application or refund', () => {
    const correction = correctPatientPaymentLines({ branchId, accounts, cashAccount: 'bank', amountMinor: 75n });
    const application = applyPatientCreditLines({ branchId, accounts, amountMinor: 40n });
    const refund = refundPatientCreditLines({ branchId, accounts, cashAccount: 'cash_drawer', amountMinor: 35n });
    expect([correction, application, refund].every(isBalancedJournal)).toBe(true);
    expect(correction).toContainEqual({ accountId: 'patient-ar', branchId, debitMinor: 75n, creditMinor: 0n });
    expect(application).not.toContainEqual(expect.objectContaining({ accountId: 'drawer' }));
    expect(refund).toContainEqual({ accountId: 'drawer', branchId, debitMinor: 0n, creditMinor: 35n });
  });

  it('rejects negative or unreconciled financial inputs', () => {
    expect(() => deliveredRevenueLines({ branchId, accounts, amountMinor: 300n, deferredAppliedMinor: 50n,
      patientReceivableMinor: 50n, insurerReceivableMinor: 50n })).toThrow(/reconcile/);
    expect(() => patientAdvanceReceiptLines({ branchId, accounts, cashAccount: 'bank', amountMinor: -1n })).toThrow(/negative/);
    expect(() => deferredInvoiceLines({ branchId, accounts, patientMinor: 0n, insurerMinor: 0n,
      patientTaxMinor: 0n, insurerTaxMinor: 0n, taxMinor: 0n })).toThrow(/reconcile/);
  });

  it('allocates fixed package minor units exactly with stable largest-remainder rounding', () => {
    expect(allocateMinorUnits(1001n, [1n, 1n, 1n])).toEqual([334n, 334n, 333n]);
    expect(allocateMinorUnits(901n, [1n, 2n])).toEqual([300n, 601n]);
    expect(allocateMinorUnits(5n, [0n, 0n, 0n])).toEqual([2n, 2n, 1n]);
    expect(allocateMinorUnits(0n, [1n, 1n])).toEqual([0n, 0n]);
    expect(() => allocateMinorUnits(-1n, [1n])).toThrow();
    expect(effectiveAllocationAmounts([{ planned_procedure_id: 'one', amount_minor: 90000n }], { toString: () => '60.00' }))
      .toEqual(new Map([['one', 54000n]]));
    expect(classifyPackageDelta(54000n, 0n, 90000n)).toEqual({ delta: 54000n, deferredDelta: 54000n, unbilledDelta: 0n });
    expect(classifyPackageDelta(90000n, 54000n, 90000n)).toEqual({ delta: 36000n, deferredDelta: 36000n, unbilledDelta: 0n });
    expect(classifyPackageDelta(0n, 90000n, 30000n)).toEqual({ delta: -90000n, deferredDelta: -30000n, unbilledDelta: -60000n });
  });

  it('captures a performed procedure with its source commit and records later corrections as versioned deltas', async () => {
    const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Revenue source clinic' } });
    const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
    const actor = await prisma.user.create({ data: { organization_id: organization.id, branch_id: branch.id,
      email: `revenue-accounting-${organization.id}@example.test`, password_hash: 'unused', first_name: 'Revenue', last_name: 'Actor' } });
    const book = await prisma.accountingBook.create({ data: {
      organization_id: organization.id, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh',
      fiscal_start_month: 1, cutover_day: new Date('2026-12-01'), stock_method: 'fifo', activated_at: new Date(),
    } });
    await prisma.accountingPeriod.create({ data: { organization_id: organization.id, book_id: book.id, start_day: new Date('2026-12-01') } });
    const revenue = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'REV', name_en: 'Service revenue', name_ar: 'إيراد الخدمات', type: 'revenue', source_mapping: 'service_revenue', statement_key: 'revenue' } });
    const patientAr = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'PATIENT_AR', name_en: 'Patient receivable', name_ar: 'ذمم المرضى', type: 'asset', source_mapping: 'patient_receivable', statement_key: 'receivables' } });
    const drawer = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'DRAWER', name_en: 'Cash drawer', name_ar: 'الصندوق', type: 'asset', source_mapping: 'cash_drawer', statement_key: 'cash' } });
    const insurerAr = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'INSURER_AR', name_en: 'Insurer receivable', name_ar: 'ذمم شركات التأمين', type: 'asset', source_mapping: 'insurer_receivable', statement_key: 'receivables' } });
    const deferredService = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'DEFERRED', name_en: 'Deferred service', name_ar: 'خدمات مؤجلة', type: 'liability', source_mapping: 'deferred_service', statement_key: 'liabilities' } });
    const deferred = deferredService;
    const unbilled = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'UNBILLED', name_en: 'Unbilled service', name_ar: 'خدمات غير مفوترة', type: 'asset', source_mapping: 'unbilled_service', statement_key: 'receivables' } });
    const taxPayable = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'TAX', name_en: 'Tax payable', name_ar: 'ضريبة مستحقة', type: 'liability', source_mapping: 'tax_payable', statement_key: 'liabilities' } });
    const bank = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'BANK', name_en: 'Bank', name_ar: 'البنك', type: 'asset', source_mapping: 'bank', statement_key: 'cash' } });
    const unappliedInsurer = await prisma.accountingAccount.create({ data: { organization_id: organization.id, book_id: book.id,
      code: 'UNAPPLIED_INSURER', name_en: 'Unapplied insurer receipts', name_ar: 'مقبوضات تأمين غير مخصصة', type: 'liability', source_mapping: 'unapplied_insurer', statement_key: 'liabilities' } });
    const procedure = {
      id: '40c2e30a-2c7c-4d0b-87d2-503b0d769c01', organization_id: organization.id, encounter_id: '40c2e30a-2c7c-4d0b-87d2-503b0d769c02',
      patient_id: '40c2e30a-2c7c-4d0b-87d2-503b0d769c03', provider_id: '40c2e30a-2c7c-4d0b-87d2-503b0d769c04',
      service_id: null, planned_procedure_id: null, treatment_plan_id: null, status: 'completed',
      performed_at: new Date('2026-12-03T10:00:00Z'), quantity: 1, unit_price: { toString: () => '100.00' },
      discount: { toString: () => '0.00' }, total_price: { toString: () => '100.00' },
    };
    await expect(runAsOrganization(organization.id, () => appDb.$transaction(async (tx) => {
      await captureProcedureDelivery(tx, procedure, null, branch.id);
      throw new Error('simulate source transaction failure');
    }))).rejects.toThrow('simulate source transaction failure');
    expect(await prisma.accountingSourceEvent.count({ where: { organization_id: organization.id, book_id: book.id } })).toBe(0);

    const first = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => captureProcedureDelivery(tx, procedure, null, branch.id)));
    const corrected = { ...procedure, total_price: { toString: () => '75.00' } };
    const second = await runAsOrganization(organization.id, () => appDb.$transaction((tx) => captureProcedureDelivery(tx, corrected, procedure, branch.id)));
    expect(first).toMatchObject({ source_version: 1, payload: expect.objectContaining({ net_minor: '10000', delta_minor: '10000' }) });
    expect(second).toMatchObject({ source_version: 2, predecessor_id: first?.id,
      payload: expect.objectContaining({ net_minor: '7500', delta_minor: '-2500' }) });
    const posted = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postProcedureDelivery(tx, { organizationId: organization.id, bookId: book.id, eventId: first!.id, actorId: actor.id })));
    expect(posted).toMatchObject({ replayed: false, review: false });
    expect(await prisma.accountingJournalLine.findMany({ where: { journal_id: posted.journalId! }, orderBy: { credit_minor: 'asc' } }))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ account_id: unbilled.id, debit_minor: 10000n, credit_minor: 0n }),
        expect.objectContaining({ account_id: revenue.id, debit_minor: 0n, credit_minor: 10000n }),
      ]));
    const replayed = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postProcedureDelivery(tx, { organizationId: organization.id, bookId: book.id, eventId: first!.id, actorId: actor.id })));
    expect(replayed).toMatchObject({ journalId: posted.journalId, replayed: true });
    const recovered = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postProcedureDelivery(tx, { organizationId: organization.id, bookId: book.id, eventId: second!.id, actorId: actor.id })));
    expect(recovered.journalId).not.toBe(posted.journalId);
    expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id } })).toBe(2);

    const patient = await prisma.patient.create({ data: { organization_id: organization.id, branch_id: branch.id,
      patient_number: 'P-REV-FIXED', first_name: 'Package', last_name: 'Patient', phone: '+966500123456' } });
    const fixedPlan = await prisma.treatmentPlan.create({ data: { organization_id: organization.id, branch_id: branch.id,
      patient_id: patient.id, provider_id: actor.id, plan_number: 'TP-REV-FIXED', title: 'Fixed package', pricing_mode: 'fixed_plan' } });
    const phase = await prisma.treatmentPhase.create({ data: { organization_id: organization.id, treatment_plan_id: fixedPlan.id,
      phase_number: 1, name: 'Package phase', sort_order: 1 } });
    const packageItems = await Promise.all([
      prisma.plannedProcedure.create({ data: { organization_id: organization.id, treatment_phase_id: phase.id, name: 'First', estimated_price: 1, final_price: 1, sort_order: 1 } }),
      prisma.plannedProcedure.create({ data: { organization_id: organization.id, treatment_phase_id: phase.id, name: 'Second', estimated_price: 1, final_price: 1, sort_order: 2 } }),
      prisma.plannedProcedure.create({ data: { organization_id: organization.id, treatment_phase_id: phase.id, name: 'Third', estimated_price: 1, final_price: 1, sort_order: 3 } }),
    ]);
    const agreement = await prisma.planAgreement.create({ data: { organization_id: organization.id, treatment_plan_id: fixedPlan.id,
      version: 1, pricing_mode: 'fixed_plan', agreed_total: 10.01, currency: 'SAR', billing_schedule: 'by_phase',
      phase_amounts: [{ phase_id: phase.id, amount: '10.01' }], vat_snapshot: { vat_rate: '0', vat_exempt_citizens: false }, accepted_by: actor.id } });
    await prisma.treatmentPlanAllocation.create({ data: { organization_id: organization.id, book_id: book.id,
      treatment_plan_id: fixedPlan.id, agreement_id: agreement.id, version: 1, reason: 'Approved relative standalone price allocation',
      status: 'approved', prepared_by: null, approved_by: actor.id, lines: { create: packageItems.map((item, index) => ({ planned_procedure_id: item.id, amount_minor: [334n, 334n, 333n][index] })) } } });
    const packageProcedure = { ...procedure, id: '50c2e30a-2c7c-4d0b-87d2-503b0d769c01', patient_id: patient.id,
      treatment_plan_id: fixedPlan.id, planned_procedure_id: packageItems[0].id };
    const packageEvent = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      captureProcedureDelivery(tx, packageProcedure, null, branch.id)));
    expect(packageEvent?.payload).toMatchObject({ package_allocation_minor: '334', allocation_version: 1 });
    const packagePosting = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postProcedureDelivery(tx, { organizationId: organization.id, bookId: book.id, eventId: packageEvent!.id, actorId: actor.id })));
    expect(packagePosting.review).toBe(false);
    const packageLines = await prisma.accountingJournalLine.findMany({ where: { journal_id: packagePosting.journalId! } });
    expect(packageLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: unbilled.id, debit_minor: 334n, credit_minor: 0n }),
      expect.objectContaining({ account_id: revenue.id, debit_minor: 0n, credit_minor: 334n }),
    ]));
    expect(packageLines.filter((line) => line.debit_minor > 0n).reduce((sum, line) => sum + line.debit_minor, 0n)).toBe(334n);
    expect(packageLines.filter((line) => line.credit_minor > 0n).reduce((sum, line) => sum + line.credit_minor, 0n)).toBe(334n);
    expect(await prisma.accountingSourceEvent.findUnique({ where: { id: packageEvent!.id } })).toMatchObject({ status: 'posted' });
    expect(await prisma.accountingJournal.count({ where: { organization_id: organization.id } })).toBe(3);

    const payment = { id: 'payment-fixture-1', organization_id: organization.id, invoice_id: 'invoice-fixture-1',
      patient_id: 'patient-fixture-1', kind: 'payment' as const, payment_method: 'cash',
      payment_date: new Date('2026-12-03T00:00:00Z'), amount: { toString: () => '25.00' } };
    const receipt = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      capturePatientPaymentMovement(tx, payment, branch.id)));
    const receiptJournal = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postPatientPaymentMovement(tx, { organizationId: organization.id, bookId: book.id, eventId: receipt!.id, actorId: actor.id })));
    expect(receiptJournal.review).toBe(false);
    expect(await prisma.accountingJournalLine.findMany({ where: { journal_id: receiptJournal.journalId! } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: drawer.id, debit_minor: 2500n, credit_minor: 0n }),
      expect.objectContaining({ account_id: patientAr.id, debit_minor: 0n, credit_minor: 2500n }),
    ]));

    const issuedInvoice = { id: 'invoice-fixture-issued', organization_id: organization.id, patient_id: 'patient-fixture-1',
      insurance_company_id: 'insurance-fixture-1', invoice_date: new Date('2026-12-03T00:00:00Z'),
      subtotal: { toString: () => '100.00' }, patient_total: { toString: () => '66.00' },
      insurer_total: { toString: () => '44.00' }, tax_amount: { toString: () => '10.00' },
      vat_rate: { toString: () => '10.00' }, vat_exempt_reason: 'none' };
    const issuedLine = { id: 'invoice-line-fixture-1', procedure_id: procedure.id, planned_procedure_id: null,
      plan_agreement_id: null, treatment_phase_id: null, line_kind: 'procedure', total: { toString: () => '100.00' },
      patient_share: { toString: () => '60.00' }, insurer_share: { toString: () => '40.00' },
      patient_tax: { toString: () => '6.00' }, insurer_tax: { toString: () => '4.00' }, vat_exempt: false };
    // #129: the outcome says what the ledger did; the source event is read back by the document it came from.
    expect(await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      captureIssuedInvoice(tx, issuedInvoice, [issuedLine], branch.id)))).toEqual({ posted: true });
    const invoiceEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: organization.id,
      source_kind: 'invoice', source_id: issuedInvoice.id } });
    const invoiceJournal = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postIssuedInvoice(tx, { organizationId: organization.id, bookId: book.id, eventId: invoiceEvent.id, actorId: actor.id })));
    expect(invoiceJournal.review).toBe(false);
    expect(await prisma.accountingJournalLine.findMany({ where: { journal_id: invoiceJournal.journalId! } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: patientAr.id, debit_minor: 6600n, credit_minor: 0n }),
      expect.objectContaining({ account_id: insurerAr.id, debit_minor: 4400n, credit_minor: 0n }),
      expect.objectContaining({ account_id: unbilled.id, debit_minor: 0n, credit_minor: 10000n }),
      expect.objectContaining({ account_id: taxPayable.id, debit_minor: 0n, credit_minor: 1000n }),
    ]));
    const deliveredAndBilled = await prisma.accountingJournalLine.findMany({ where: { organization_id: organization.id,
      journal: { event_id: { in: [first!.id, invoiceEvent.id] } } } });
    expect(deliveredAndBilled.filter((line) => line.account_id === revenue.id).reduce((sum, line) => sum + line.credit_minor - line.debit_minor, 0n)).toBe(10000n);
    expect(deliveredAndBilled.filter((line) => line.account_id === deferredService.id).reduce((sum, line) => sum + line.debit_minor - line.credit_minor, 0n)).toBe(0n);

    const preDeliveryInvoice = { ...issuedInvoice, id: 'invoice-before-delivery', patient_total: { toString: () => '110.00' }, insurer_total: { toString: () => '0.00' } };
    const plannedLine = { ...issuedLine, id: 'invoice-line-before-delivery', procedure_id: null, planned_procedure_id: 'planned-procedure-fixture',
      patient_share: { toString: () => '100.00' }, insurer_share: { toString: () => '0.00' }, patient_tax: { toString: () => '10.00' }, insurer_tax: { toString: () => '0.00' } };
    expect(await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      captureIssuedInvoice(tx, preDeliveryInvoice, [plannedLine], branch.id)))).toEqual({ posted: true });
    const preDeliveryEvent = await prisma.accountingSourceEvent.findFirstOrThrow({ where: { organization_id: organization.id,
      source_kind: 'invoice', source_id: preDeliveryInvoice.id } });
    const preDeliveryJournal = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postIssuedInvoice(tx, { organizationId: organization.id, bookId: book.id, eventId: preDeliveryEvent.id, actorId: actor.id })));
    expect(await prisma.accountingJournalLine.findMany({ where: { organization_id: organization.id, journal_id: preDeliveryJournal.journalId! } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: deferredService.id, debit_minor: 0n, credit_minor: 10000n }),
      expect.objectContaining({ account_id: taxPayable.id, debit_minor: 0n, credit_minor: 1000n }),
    ]));

    const insurerPayment = { id: 'insurer-payment-fixture-1', organization_id: organization.id, branch_id: branch.id,
      insurance_company_id: 'insurance-fixture-1', method: 'bank_transfer', payment_date: new Date('2026-12-03T00:00:00Z'),
      amount: { toString: () => '30.00' } };
    const allocations = [{ invoice_id: 'invoice-fixture-issued', branch_id: branch.id, amount: { toString: () => '20.00' } }];
    const insurerReceipt = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      captureInsurerPaymentMovement(tx, insurerPayment, allocations)));
    const insurerReceiptJournal = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postInsurerPaymentMovement(tx, { organizationId: organization.id, bookId: book.id, eventId: insurerReceipt!.id, actorId: actor.id })));
    expect(insurerReceiptJournal.review).toBe(false);
    expect(await prisma.accountingJournalLine.findMany({ where: { journal_id: insurerReceiptJournal.journalId! } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: bank.id, debit_minor: 3000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: insurerAr.id, debit_minor: 0n, credit_minor: 2000n }),
      expect.objectContaining({ account_id: unappliedInsurer.id, debit_minor: 0n, credit_minor: 1000n }),
    ]));
    const insurerReversal = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      captureInsurerPaymentMovement(tx, insurerPayment, allocations, new Date('2026-12-04T00:00:00Z'))));
    const insurerReversalJournal = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
      postInsurerPaymentMovement(tx, { organizationId: organization.id, bookId: book.id, eventId: insurerReversal!.id, actorId: actor.id })));
    expect(insurerReversalJournal.review).toBe(false);
    expect(await prisma.accountingJournalLine.findMany({ where: { journal_id: insurerReversalJournal.journalId! } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: bank.id, debit_minor: 0n, credit_minor: 3000n }),
      expect.objectContaining({ account_id: insurerAr.id, debit_minor: 2000n, credit_minor: 0n }),
      expect.objectContaining({ account_id: unappliedInsurer.id, debit_minor: 1000n, credit_minor: 0n }),
    ]));
  });
});
