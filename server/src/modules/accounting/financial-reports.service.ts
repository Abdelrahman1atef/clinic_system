import type { Prisma } from '@prisma/client';
import { AppError } from '../../shared/errors';
import { CsvNumber, toCsv } from '../../shared/csv';

type AccountTotals = { account_id: string; code: string; name_en: string; name_ar: string; type: 'asset'|'liability'|'equity'|'revenue'|'expense';
  statement_key: string; debit_minor: bigint; credit_minor: bigint };
const amount = (value: bigint) => value.toString();

const daysBetween = (left: string, right: string) => Math.floor((Date.parse(`${left}T00:00:00Z`) - Date.parse(`${right}T00:00:00Z`)) / 86_400_000);

async function receivableAging(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; through: string;
  branchIds?: readonly string[]; language: 'en'|'ar'; format?: 'json'|'csv' }) {
  const branchIds = input.branchIds ?? [];
  const journalRows = await tx.$queryRaw<Array<{ source_kind: string; source_id: string; event_kind: string; effective_day: string;
    payload: Prisma.JsonValue; mapping: string; branch_id: string; delta_minor: bigint }>>`SELECT e.source_kind,e.source_id,e.event_kind,j.effective_day::text AS effective_day,e.payload,
      a.source_mapping::text AS mapping,l.branch_id::text AS branch_id,sum(l.debit_minor-l.credit_minor)::bigint AS delta_minor
    FROM accounting_journals j JOIN accounting_source_events e ON e.organization_id=j.organization_id AND e.book_id=j.book_id AND e.id=j.event_id
    JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
    JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
    WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid AND j.effective_day<=${input.through}::date
      AND a.source_mapping IN ('patient_receivable','insurer_receivable')
      AND (${input.branchIds===undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))
    GROUP BY e.id,j.id,a.source_mapping,l.branch_id ORDER BY j.effective_day,e.captured_at,e.id`;
  type OpenItem = { payer: 'patient'|'insurer'; reference_id: string; branch_id: string; balance_minor: bigint; due_day: string; invoice_number: string | null };
  const balancesByKey = new Map<string, OpenItem>();
  const put = (row: typeof journalRows[number], referenceId: string, delta: bigint) => {
    if (!delta) return;
    const key = `${row.mapping}:${referenceId}:${row.branch_id}`;
    const item = balancesByKey.get(key) ?? { payer: row.mapping === 'patient_receivable' ? 'patient' : 'insurer', reference_id: referenceId,
      branch_id: row.branch_id, balance_minor: 0n, due_day: row.effective_day, invoice_number: null };
    item.balance_minor += delta;
    balancesByKey.set(key, item);
  };
  for (const row of journalRows) {
    const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload as Record<string, unknown> : {};
    const invoiceId = typeof payload.invoice_id === 'string' ? payload.invoice_id
      : typeof payload.target_invoice_id === 'string' ? payload.target_invoice_id
        : row.source_kind === 'invoice' ? row.source_id : null;
    if (row.source_kind === 'insurer_payment' && Array.isArray(payload.allocations)) {
      const allocations = payload.allocations.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .filter((item) => item.branch_id === row.branch_id && typeof item.invoice_id === 'string' && typeof item.amount_minor === 'string' && /^\d+$/.test(item.amount_minor));
      const allocated = allocations.reduce((sum,item)=>sum+BigInt(item.amount_minor as string),0n);
      if (allocated !== (row.delta_minor < 0n ? -row.delta_minor : row.delta_minor)) throw new AppError(500, 'accounting.report_receivable_allocation_mismatch');
      const sign = row.delta_minor < 0n ? -1n : 1n;
      for (const allocation of allocations) put(row, allocation.invoice_id as string, sign * BigInt(allocation.amount_minor as string));
      continue;
    }
    if (invoiceId) put(row, invoiceId, row.delta_minor);
    else if (row.source_kind === 'procedure' && typeof payload.patient_id === 'string') put(row, `procedure:${row.source_id}`, row.delta_minor);
    else {
      const referenceId = `unallocated:${row.source_kind}:${row.source_id}`;
      put(row, referenceId, row.delta_minor);
    }
  }
  const invoiceIds = [...new Set([...balancesByKey.values()].filter((item) => !item.reference_id.startsWith('procedure:') && !item.reference_id.startsWith('unallocated:')).map((item) => item.reference_id))];
  const invoices = invoiceIds.length ? await tx.invoice.findMany({ where: { organization_id: input.organizationId, id: { in: invoiceIds } },
    select: { id: true, invoice_number: true, invoice_date: true, due_date: true } }) : [];
  const invoiceMap = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const rows = [...balancesByKey.values()].filter((item) => item.balance_minor !== 0n).map((item) => {
    const invoice = invoiceMap.get(item.reference_id);
    const dueDay = invoice?.due_date?.toISOString().slice(0,10) ?? invoice?.invoice_date.toISOString().slice(0,10) ?? item.due_day;
    const ageDays = Math.max(0, daysBetween(input.through, dueDay));
    const current = ageDays === 0 ? item.balance_minor > 0n ? item.balance_minor : 0n : 0n;
    const days1to30 = ageDays >= 1 && ageDays <= 30 && item.balance_minor > 0n ? item.balance_minor : 0n;
    const days31to60 = ageDays >= 31 && ageDays <= 60 && item.balance_minor > 0n ? item.balance_minor : 0n;
    const days61to90 = ageDays >= 61 && ageDays <= 90 && item.balance_minor > 0n ? item.balance_minor : 0n;
    const over90 = ageDays > 90 && item.balance_minor > 0n ? item.balance_minor : 0n;
    return { payer: item.payer, reference_id: item.reference_id, invoice_number: invoice?.invoice_number ?? '', branch_id: item.branch_id,
      due_day: dueDay, age_days: String(ageDays), balance_minor: amount(item.balance_minor), current_minor: amount(current),
      days_1_30_minor: amount(days1to30), days_31_60_minor: amount(days31to60), days_61_90_minor: amount(days61to90), over_90_minor: amount(over90),
      credit_balance_minor: amount(item.balance_minor < 0n ? -item.balance_minor : 0n) };
  }).sort((a,b)=>a.due_day.localeCompare(b.due_day)||a.reference_id.localeCompare(b.reference_id)||a.payer.localeCompare(b.payer));
  const sum = (key: keyof typeof rows[number]) => rows.reduce((total,row)=>total+BigInt(row[key] || '0'),0n);
  const totals = { balance_minor: amount(sum('balance_minor')), current_minor: amount(sum('current_minor')), days_1_30_minor: amount(sum('days_1_30_minor')), days_31_60_minor: amount(sum('days_31_60_minor')),
    days_61_90_minor: amount(sum('days_61_90_minor')), over_90_minor: amount(sum('over_90_minor')), credit_balance_minor: amount(sum('credit_balance_minor')) };
  if (input.format !== 'csv') return { kind: 'receivable_aging', as_of: input.through, rows, totals };
  const headers = input.language === 'ar'
    ? { payer: 'الجهة', reference_id: 'مرجع المعاملة', invoice_number: 'رقم الفاتورة', branch_id: 'معرّف الفرع', due_day: 'تاريخ الاستحقاق', age_days: 'أيام التأخير', balance_minor: 'الرصيد بوحدات فرعية', current_minor: 'غير متأخر', days_1_30_minor: '1-30 يومًا', days_31_60_minor: '31-60 يومًا', days_61_90_minor: '61-90 يومًا', over_90_minor: 'أكثر من 90 يومًا', credit_balance_minor: 'رصيد دائن' }
    : { payer: 'Payer', reference_id: 'Reference', invoice_number: 'Invoice', branch_id: 'Branch ID', due_day: 'Due day', age_days: 'Days overdue', balance_minor: 'Balance (minor units)', current_minor: 'Current (minor units)', days_1_30_minor: '1–30 days (minor units)', days_31_60_minor: '31–60 days (minor units)', days_61_90_minor: '61–90 days (minor units)', over_90_minor: 'Over 90 days (minor units)', credit_balance_minor: 'Credit balance (minor units)' };
  const csvRows = [...rows, { payer: input.language === 'ar' ? 'الإجمالي' : 'Total', reference_id: '', invoice_number: '', branch_id: '', due_day: '', age_days: '', ...totals }];
  const csv = toCsv(csvRows.map((row)=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key, key.endsWith('_minor') ? new CsvNumber(value) : value]))),
    { guardFormulas: true, headers });
  return { kind: 'receivable_aging', as_of: input.through, rows, totals, csv };
}

async function payableAging(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; through: string;
  branchIds?: readonly string[]; language: 'en'|'ar'; format?: 'json'|'csv' }) {
  const branchIds = input.branchIds ?? [];
  const journalRows = await tx.$queryRaw<Array<{ source_kind: string; source_id: string; effective_day: string; payload: Prisma.JsonValue;
    branch_id: string; delta_minor: bigint }>>`SELECT e.source_kind,e.source_id,j.effective_day::text AS effective_day,e.payload,l.branch_id::text AS branch_id,
      sum(l.debit_minor-l.credit_minor)::bigint AS delta_minor FROM accounting_journals j
    JOIN accounting_source_events e ON e.organization_id=j.organization_id AND e.book_id=j.book_id AND e.id=j.event_id
    JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
    JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
    WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid AND j.effective_day<=${input.through}::date
      AND a.source_mapping='supplier_payable' AND (${input.branchIds===undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))
    GROUP BY e.id,j.id,l.branch_id ORDER BY j.effective_day,e.captured_at,e.id`;
  const balancesByKey = new Map<string, { bill_id: string; branch_id: string; balance_minor: bigint; due_day: string }>();
  for (const row of journalRows) {
    const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload as Record<string, unknown> : {};
    const billId = typeof payload.bill_id === 'string' ? payload.bill_id : typeof payload.supplier_bill_id === 'string' ? payload.supplier_bill_id
      : row.source_kind === 'supplier_bill' ? row.source_id : null;
    if (!billId) throw new AppError(500, 'accounting.report_payable_reference_missing');
    const key = `${billId}:${row.branch_id}`;
    const item = balancesByKey.get(key) ?? { bill_id: billId, branch_id: row.branch_id, balance_minor: 0n, due_day: row.effective_day };
    item.balance_minor -= row.delta_minor;
    balancesByKey.set(key, item);
  }
  const billIds = [...new Set([...balancesByKey.values()].map((item)=>item.bill_id))];
  const bills = billIds.length ? await tx.accountingSupplierBill.findMany({ where: { organization_id: input.organizationId, book_id: input.bookId, id: { in: billIds } },
    select: { id: true, supplier_number: true, due_day: true, supplier: { select: { code: true, name: true } } } }) : [];
  const byBill = new Map(bills.map((bill)=>[bill.id,bill]));
  const rows = [...balancesByKey.values()].filter((item)=>item.balance_minor !== 0n).map((item)=>{
    const bill = byBill.get(item.bill_id); const dueDay = bill?.due_day.toISOString().slice(0,10) ?? item.due_day;
    const ageDays = Math.max(0,daysBetween(input.through,dueDay));
    const positive = item.balance_minor > 0n ? item.balance_minor : 0n;
    return { bill_id: item.bill_id, supplier_number: bill?.supplier_number ?? '', supplier_code: bill?.supplier.code ?? '', supplier: bill?.supplier.name ?? '', branch_id: item.branch_id,
      due_day: dueDay, age_days: String(ageDays), balance_minor: amount(item.balance_minor), current_minor: amount(ageDays===0?positive:0n),
      days_1_30_minor: amount(ageDays>=1&&ageDays<=30?positive:0n), days_31_60_minor: amount(ageDays>=31&&ageDays<=60?positive:0n),
      days_61_90_minor: amount(ageDays>=61&&ageDays<=90?positive:0n), over_90_minor: amount(ageDays>90?positive:0n),
      credit_balance_minor: amount(item.balance_minor<0n?-item.balance_minor:0n) };
  }).sort((a,b)=>a.due_day.localeCompare(b.due_day)||a.bill_id.localeCompare(b.bill_id));
  const sum = (key: 'current_minor'|'days_1_30_minor'|'days_31_60_minor'|'days_61_90_minor'|'over_90_minor'|'credit_balance_minor') =>
    rows.reduce((total,row)=>total+BigInt(row[key]),0n);
  const totals = { balance_minor: amount(rows.reduce((total,row)=>total+BigInt(row.balance_minor),0n)), current_minor: amount(sum('current_minor')), days_1_30_minor: amount(sum('days_1_30_minor')), days_31_60_minor: amount(sum('days_31_60_minor')),
    days_61_90_minor: amount(sum('days_61_90_minor')), over_90_minor: amount(sum('over_90_minor')), credit_balance_minor: amount(sum('credit_balance_minor')) };
  if (input.format !== 'csv') return { kind: 'payable_aging', as_of: input.through, rows, totals };
  const headers = input.language === 'ar' ? { bill_id: 'معرّف الفاتورة', supplier_number: 'رقم المورد', supplier_code: 'رمز المورد', supplier: 'المورد', branch_id: 'معرّف الفرع',
      due_day: 'تاريخ الاستحقاق', age_days: 'أيام التأخير', balance_minor: 'الرصيد بوحدات فرعية', current_minor: 'غير متأخر', days_1_30_minor: '1-30 يومًا',
      days_31_60_minor: '31-60 يومًا', days_61_90_minor: '61-90 يومًا', over_90_minor: 'أكثر من 90 يومًا', credit_balance_minor: 'رصيد دائن' }
    : { bill_id: 'Bill ID', supplier_number: 'Supplier bill', supplier_code: 'Supplier code', supplier: 'Supplier', branch_id: 'Branch ID', due_day: 'Due day', age_days: 'Days overdue',
      balance_minor: 'Balance (minor units)', current_minor: 'Current (minor units)', days_1_30_minor: '1–30 days (minor units)', days_31_60_minor: '31–60 days (minor units)',
      days_61_90_minor: '61–90 days (minor units)', over_90_minor: 'Over 90 days (minor units)', credit_balance_minor: 'Credit balance (minor units)' };
  const csvRows = [...rows, { bill_id: '', supplier_number: '', supplier_code: '', supplier: input.language === 'ar' ? 'الإجمالي' : 'Total', branch_id: '', due_day: '', age_days: '', ...totals }];
  const csv = toCsv(csvRows.map((row)=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,key.endsWith('_minor')?new CsvNumber(value):value]))),{guardFormulas:true,headers});
  return { kind: 'payable_aging', as_of: input.through, rows, totals, csv };
}

async function costAllocationDetail(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; from?: string; through: string;
  branchIds?: readonly string[]; language: 'en'|'ar'; format?: 'json'|'csv' }) {
  const branchIds = input.branchIds ?? [];
  const raw = await tx.$queryRaw<Array<{ line_id: string; journal_id: string; effective_day: string; branch_id: string; branch: string;
    account_id: string; account_code: string; account_name: string; source_amount_minor: bigint; allocation_id: string|null; allocation_status: string|null;
    dimension: string|null; dimension_id: string|null; dimension_name: string|null; weight: bigint|null; amount_minor: bigint|null }>>`SELECT l.id AS line_id,j.id AS journal_id,j.effective_day::text AS effective_day,
      b.id::text AS branch_id,CASE WHEN ${input.language}='ar' THEN COALESCE(b.name_ar,b.name) ELSE b.name END AS branch,a.id AS account_id,a.code AS account_code,
      CASE WHEN ${input.language}='ar' THEN a.name_ar ELSE a.name_en END AS account_name,l.debit_minor-l.credit_minor AS source_amount_minor,
      ca.id AS allocation_id,ca.status::text AS allocation_status,cal.dimension::text AS dimension,cal.dimension_id::text AS dimension_id,
      CASE WHEN ${input.language}='ar' THEN cal.dimension_name_ar ELSE cal.dimension_name_en END AS dimension_name,cal.weight,cal.amount_minor
    FROM accounting_journals j JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
    JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
    JOIN branches b ON b.organization_id=l.organization_id AND b.id=l.branch_id
    LEFT JOIN accounting_cost_allocations ca ON ca.organization_id=l.organization_id AND ca.book_id=l.book_id AND ca.source_line_id=l.id
    LEFT JOIN accounting_cost_allocation_lines cal ON cal.organization_id=ca.organization_id AND cal.book_id=ca.book_id AND cal.allocation_id=ca.id
    WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid AND a.type='expense'
      AND j.effective_day>=${input.from ?? '0001-01-01'}::date AND j.effective_day<=${input.through}::date
      AND (${input.branchIds===undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))
    ORDER BY j.effective_day,j.id,l.id,cal.line_number`;
  type Detail = { line_id: string; journal_id: string; effective_day: string; branch_id: string; branch: string; account_id: string; account_code: string;
    account_name: string; source_amount_minor: bigint; allocation_id: string|null; allocation_status: string|null;
    allocations: Array<{ dimension: string; dimension_id: string; dimension_name: string; weight: string; amount_minor: string }> };
  const byLine = new Map<string,Detail>();
  for (const row of raw) {
    const detail = byLine.get(row.line_id) ?? { line_id: row.line_id, journal_id: row.journal_id, effective_day: row.effective_day, branch_id: row.branch_id,
      branch: row.branch, account_id: row.account_id, account_code: row.account_code, account_name: row.account_name, source_amount_minor: row.source_amount_minor,
      allocation_id: row.allocation_id, allocation_status: row.allocation_status, allocations: [] };
    if (row.dimension && row.dimension_id && row.dimension_name && row.weight !== null && row.amount_minor !== null) detail.allocations.push({
      dimension: row.dimension, dimension_id: row.dimension_id, dimension_name: row.dimension_name, weight: row.weight.toString(), amount_minor: row.amount_minor.toString() });
    byLine.set(row.line_id, detail);
  }
  const rows = [...byLine.values()].map((line) => {
    const approved = line.allocation_status === 'approved' ? line.allocations.reduce((sum,item)=>sum+BigInt(item.amount_minor),0n) : 0n;
    if (approved > line.source_amount_minor) throw new AppError(500, 'accounting.report_cost_allocation_mismatch');
    return { line_id: line.line_id, journal_id: line.journal_id, effective_day: line.effective_day, branch_id: line.branch_id, branch: line.branch,
      account_id: line.account_id, account_code: line.account_code, account: line.account_name, source_amount_minor: amount(line.source_amount_minor),
      allocation_id: line.allocation_id ?? '', allocation_status: line.allocation_status ?? 'unallocated', allocations: line.allocations,
      allocated_minor: amount(approved), unallocated_minor: amount(line.source_amount_minor-approved) };
  });
  const totals = { source_expense_minor: amount(rows.reduce((sum,row)=>sum+BigInt(row.source_amount_minor),0n)),
    approved_allocated_minor: amount(rows.reduce((sum,row)=>sum+BigInt(row.allocated_minor),0n)),
    unallocated_minor: amount(rows.reduce((sum,row)=>sum+BigInt(row.unallocated_minor),0n)) };
  if (BigInt(totals.source_expense_minor) !== BigInt(totals.approved_allocated_minor)+BigInt(totals.unallocated_minor)) throw new AppError(500,'accounting.report_cost_allocation_mismatch');
  if (input.format !== 'csv') return { kind: 'cost_allocation_detail', from: input.from ?? null, through: input.through, rows, totals };
  const csvRows = [...rows.map((row)=>({ ...row, allocations: JSON.stringify(row.allocations) })),
    { line_id: input.language==='ar'?'الإجمالي':'Total', journal_id: '', effective_day: '', branch_id: '', branch: '', account_id: '', account_code: '', account: '',
      source_amount_minor: totals.source_expense_minor, allocation_id: '', allocation_status: '', allocations: '', allocated_minor: totals.approved_allocated_minor, unallocated_minor: totals.unallocated_minor }];
  const labels = input.language==='ar'
    ? { line_id:'معرّف السطر',journal_id:'معرّف القيد',effective_day:'التاريخ',branch_id:'معرّف الفرع',branch:'الفرع',account_id:'معرّف الحساب',account_code:'رمز الحساب',account:'الحساب',source_amount_minor:'المصروف الأصلي (وحدات فرعية)',allocation_id:'معرّف التوزيع',allocation_status:'حالة التوزيع',allocations:'تفاصيل التوزيع',allocated_minor:'الموزع المعتمد (وحدات فرعية)',unallocated_minor:'غير الموزع (وحدات فرعية)' }
    : { line_id:'Source line',journal_id:'Journal',effective_day:'Date',branch_id:'Branch ID',branch:'Branch',account_id:'Account ID',account_code:'Account code',account:'Expense account',source_amount_minor:'Original expense (minor units)',allocation_id:'Allocation ID',allocation_status:'Allocation status',allocations:'Allocation detail',allocated_minor:'Approved allocated (minor units)',unallocated_minor:'Unallocated (minor units)' };
  const csv=toCsv(csvRows.map((row)=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,key.endsWith('_minor')?new CsvNumber(String(value)):value]))),{guardFormulas:true,headers:labels});
  return { kind: 'cost_allocation_detail', from: input.from ?? null, through: input.through, rows, totals, csv };
}

async function dimensionProfitability(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; kind: string; from?: string; through: string;
  branchIds?: readonly string[]; language: 'en'|'ar'; format?: 'json'|'csv' }) {
  const branchIds = input.branchIds ?? [];
  const revenue = await tx.$queryRaw<Array<{ dimension_id: string|null; dimension_name_en: string; dimension_name_ar: string; revenue_minor: bigint }>>`SELECT
      CASE WHEN ${input.kind}='doctor_profitability' THEN COALESCE(e.payload->>'provider_id',p.provider_id::text)
        WHEN ${input.kind}='service_profitability' THEN COALESCE(e.payload->>'service_id',p.service_id::text) ELSE c.id::text END AS dimension_id,
      CASE WHEN ${input.kind}='doctor_profitability' THEN COALESCE(NULLIF(concat_ws(' ',u.first_name,u.last_name),''),'Unattributed') WHEN ${input.kind}='service_profitability' THEN COALESCE(s.name,'Unattributed')
        ELSE COALESCE(c.name,'Unattributed') END AS dimension_name_en,
      CASE WHEN ${input.kind}='doctor_profitability' THEN COALESCE(NULLIF(concat_ws(' ',u.first_name_ar,u.last_name_ar),''),NULLIF(concat_ws(' ',u.first_name,u.last_name),''),'غير منسوب') WHEN ${input.kind}='service_profitability' THEN COALESCE(s.name_ar,s.name,'غير منسوب')
        ELSE COALESCE(c.name_ar,c.name,'غير منسوب') END AS dimension_name_ar,
      sum(l.credit_minor-l.debit_minor)::bigint AS revenue_minor
    FROM accounting_journals j JOIN accounting_source_events e ON e.organization_id=j.organization_id AND e.book_id=j.book_id AND e.id=j.event_id
    JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
    JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
    LEFT JOIN procedures p ON e.source_kind='procedure' AND p.organization_id=e.organization_id AND p.id::text=e.source_id
    LEFT JOIN services s ON s.organization_id=e.organization_id AND s.id::text=COALESCE(e.payload->>'service_id',p.service_id::text)
    LEFT JOIN service_categories c ON c.organization_id=s.organization_id AND c.id=s.category_id
    LEFT JOIN users u ON u.organization_id=e.organization_id AND u.id::text=COALESCE(e.payload->>'provider_id',p.provider_id::text)
    WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid AND e.source_kind='procedure' AND a.type='revenue'
      AND j.effective_day>=${input.from ?? '0001-01-01'}::date AND j.effective_day<=${input.through}::date
      AND (${input.branchIds===undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))
    GROUP BY 1,2,3 ORDER BY 2`;
  const direct = await tx.$queryRaw<Array<{ dimension_id: string; dimension_name_en: string; dimension_name_ar: string; amount_minor: bigint }>>`SELECT
      e.payload->>'provider_id' AS dimension_id,concat_ws(' ',u.first_name,u.last_name) AS dimension_name_en,
      COALESCE(NULLIF(concat_ws(' ',u.first_name_ar,u.last_name_ar),''),concat_ws(' ',u.first_name,u.last_name)) AS dimension_name_ar,
      sum(l.debit_minor-l.credit_minor)::bigint AS amount_minor
    FROM accounting_journals j JOIN accounting_source_events e ON e.organization_id=j.organization_id AND e.book_id=j.book_id AND e.id=j.event_id
    JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
    JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
    JOIN users u ON u.organization_id=e.organization_id AND u.id::text=e.payload->>'provider_id'
    WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid AND e.source_kind='payroll' AND a.type='expense'
      AND j.effective_day>=${input.from ?? '0001-01-01'}::date AND j.effective_day<=${input.through}::date
      AND NOT EXISTS (SELECT 1 FROM accounting_cost_allocations ca WHERE ca.organization_id=l.organization_id AND ca.book_id=l.book_id
        AND ca.source_line_id=l.id AND ca.status='approved')
      AND (${input.branchIds===undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[])) GROUP BY 1,2,3`;
  const allocated = await tx.$queryRaw<Array<{ dimension_id: string; dimension_name_en: string; dimension_name_ar: string; amount_minor: bigint }>>`SELECT
      cal.dimension_id::text AS dimension_id,cal.dimension_name_en,cal.dimension_name_ar,sum(cal.amount_minor)::bigint AS amount_minor
    FROM accounting_cost_allocation_lines cal JOIN accounting_cost_allocations ca ON ca.organization_id=cal.organization_id AND ca.book_id=cal.book_id AND ca.id=cal.allocation_id
    WHERE ca.organization_id=${input.organizationId}::uuid AND ca.book_id=${input.bookId}::uuid AND ca.status='approved'
      AND cal.dimension=${input.kind==='doctor_profitability'?'doctor':input.kind==='service_profitability'?'service':'department'}::"AccountingCostDimension"
      AND ca.source_effective_day>=${input.from ?? '0001-01-01'}::date AND ca.source_effective_day<=${input.through}::date
      AND (${input.branchIds===undefined}::boolean OR ca.source_branch_id=ANY(${branchIds}::uuid[])) GROUP BY 1,2,3`;
  const otherAllocated = await tx.$queryRaw<Array<{ total_minor: bigint }>>`SELECT COALESCE(sum(cal.amount_minor),0)::bigint AS total_minor
    FROM accounting_cost_allocation_lines cal JOIN accounting_cost_allocations ca ON ca.organization_id=cal.organization_id AND ca.book_id=cal.book_id AND ca.id=cal.allocation_id
    WHERE ca.organization_id=${input.organizationId}::uuid AND ca.book_id=${input.bookId}::uuid AND ca.status='approved'
      AND cal.dimension<>${input.kind==='doctor_profitability'?'doctor':input.kind==='service_profitability'?'service':'department'}::"AccountingCostDimension"
      AND ca.source_effective_day>=${input.from ?? '0001-01-01'}::date AND ca.source_effective_day<=${input.through}::date
      AND (${input.branchIds===undefined}::boolean OR ca.source_branch_id=ANY(${branchIds}::uuid[]))`;
  const [expenseRows, revenueTotals] = await Promise.all([tx.$queryRaw<Array<{ total_minor: bigint }>>`SELECT COALESCE(sum(l.debit_minor-l.credit_minor),0)::bigint AS total_minor
    FROM accounting_journals j JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
    JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
    WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid AND a.type='expense'
      AND j.effective_day>=${input.from ?? '0001-01-01'}::date AND j.effective_day<=${input.through}::date
      AND (${input.branchIds===undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))`, tx.$queryRaw<Array<{ total_minor: bigint }>>`SELECT COALESCE(sum(l.credit_minor-l.debit_minor),0)::bigint AS total_minor
    FROM accounting_journals j JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
    JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
    WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid AND a.type='revenue'
      AND j.effective_day>=${input.from ?? '0001-01-01'}::date AND j.effective_day<=${input.through}::date
      AND (${input.branchIds===undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))`]);
  const byId = new Map<string,{ dimension_id: string; dimension_name_en: string; dimension_name_ar: string; revenue: bigint; direct: bigint; allocated: bigint }>();
  const get = (id: string, en: string, ar: string) => { const prior=byId.get(id); if (prior) return prior;
    const value={ dimension_id:id,dimension_name_en:en,dimension_name_ar:ar,revenue:0n,direct:0n,allocated:0n }; byId.set(id,value); return value; };
  for (const row of revenue) { if (!row.dimension_id) continue;
    get(row.dimension_id,row.dimension_name_en,row.dimension_name_ar).revenue+=row.revenue_minor; }
  const mappedPayroll = direct.reduce((sum,row)=>sum+row.amount_minor,0n);
  if (input.kind==='doctor_profitability') for (const row of direct) if (row.dimension_id) get(row.dimension_id,row.dimension_name_en,row.dimension_name_ar).direct+=row.amount_minor;
  for (const row of allocated) get(row.dimension_id,row.dimension_name_en,row.dimension_name_ar).allocated+=row.amount_minor;
  const rows = [...byId.values()].map((row) => { const before=row.revenue-row.direct; const after=before-row.allocated; return {
    dimension_id:row.dimension_id, dimension:input.language==='ar'?row.dimension_name_ar:row.dimension_name_en, revenue_minor:amount(row.revenue), direct_cost_minor:amount(row.direct),
    margin_before_allocation_minor:amount(before), allocated_cost_minor:amount(row.allocated), margin_after_allocation_minor:amount(after),
    net_margin_basis_points:row.revenue===0n?'':amount(after*10_000n/row.revenue) }; }).sort((a,b)=>a.dimension.localeCompare(b.dimension)||a.dimension_id.localeCompare(b.dimension_id));
  const totalRevenue=revenueTotals[0]?.total_minor??0n;
  const attributedRevenue=rows.reduce((sum,row)=>sum+BigInt(row.revenue_minor),0n);
  const unattributedRevenue=totalRevenue-attributedRevenue;
  const directTotal=[...byId.values()].reduce((sum,row)=>sum+row.direct,0n);
  const allocatedTotal=[...byId.values()].reduce((sum,row)=>sum+row.allocated,0n);
  const totalExpense=expenseRows[0]?.total_minor??0n;
  const otherAllocatedTotal=otherAllocated[0]?.total_minor??0n;
  const otherDirectTotal=input.kind==='doctor_profitability'?0n:mappedPayroll;
  const otherAttributed=otherAllocatedTotal+otherDirectTotal;
  if (directTotal+allocatedTotal+otherAttributed>totalExpense) throw new AppError(500,'accounting.report_cost_allocation_mismatch');
  const totalNetProfit=totalRevenue-totalExpense;
  const totals={ revenue_minor:amount(totalRevenue), unattributed_revenue_minor:amount(unattributedRevenue), total_expense_minor:amount(totalExpense),
    direct_cost_minor:amount(directTotal), allocated_cost_minor:amount(allocatedTotal), other_attributed_cost_minor:amount(otherAttributed),
    unallocated_cost_minor:amount(totalExpense-directTotal-allocatedTotal-otherAttributed),
    net_profit_minor:amount(totalNetProfit), margin_before_allocation_minor:amount(totalNetProfit), margin_after_allocation_minor:amount(totalNetProfit),
    net_margin_basis_points:totalRevenue===0n?'':amount(totalNetProfit*10_000n/totalRevenue) };
  if(input.format!=='csv') return {kind:input.kind,from:input.from??null,through:input.through,rows,totals};
  const csvRows=[...rows,{dimension_id:input.language==='ar'?'الإجمالي':'Total',dimension:'',revenue_minor:totals.revenue_minor,direct_cost_minor:totals.direct_cost_minor,
    other_attributed_cost_minor:totals.other_attributed_cost_minor,unallocated_cost_minor:totals.unallocated_cost_minor,
    margin_before_allocation_minor:totals.margin_before_allocation_minor,allocated_cost_minor:totals.allocated_cost_minor,
    margin_after_allocation_minor:totals.margin_after_allocation_minor,net_margin_basis_points:totals.net_margin_basis_points}];
  const csv=toCsv(csvRows.map((row)=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,key.endsWith('_minor')||key.endsWith('_basis_points')?new CsvNumber(String(value)):value]))),
    {guardFormulas:true,headers:input.language==='ar'?{dimension_id:'معرّف البعد',dimension:'البعد',revenue_minor:'الإيراد (وحدات فرعية)',direct_cost_minor:'التكلفة المباشرة (وحدات فرعية)',
      other_attributed_cost_minor:'تكاليف منسوبة لأبعاد أخرى (وحدات فرعية)',unallocated_cost_minor:'تكاليف غير موزعة (وحدات فرعية)',
      margin_before_allocation_minor:'الربح قبل التوزيع (وحدات فرعية)',allocated_cost_minor:'التكلفة الموزعة (وحدات فرعية)',margin_after_allocation_minor:'الربح بعد التوزيع (وحدات فرعية)',net_margin_basis_points:'صافي الهامش (نقاط أساس)'}
      :{dimension_id:'Dimension ID',dimension:'Dimension',revenue_minor:'Revenue (minor units)',direct_cost_minor:'Direct costs (minor units)',
      other_attributed_cost_minor:'Costs attributed to other dimensions (minor units)',unallocated_cost_minor:'Unallocated costs (minor units)',
      margin_before_allocation_minor:'Profit before allocation (minor units)',allocated_cost_minor:'Allocated cost (minor units)',margin_after_allocation_minor:'Profit after allocation (minor units)',net_margin_basis_points:'Net margin (basis points)'}});
  return {kind:input.kind,from:input.from??null,through:input.through,rows,totals,csv};
}

/** General-ledger report source: posted immutable journal lines only, optionally narrowed to permitted branches. */
async function balances(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; from?: string; through: string; branchIds?: readonly string[] }) {
  const from = input.from ?? '0001-01-01';
  const branchIds = input.branchIds ?? [];
  return tx.$queryRaw<AccountTotals[]>`SELECT a.id AS account_id, a.code, a.name_en, a.name_ar, a.type::text AS type, a.statement_key,
      COALESCE(sum(l.debit_minor),0)::bigint AS debit_minor, COALESCE(sum(l.credit_minor),0)::bigint AS credit_minor
    FROM accounting_accounts a
    LEFT JOIN accounting_journals j ON j.organization_id=a.organization_id AND j.book_id=a.book_id
      AND j.effective_day >= ${from}::date AND j.effective_day <= ${input.through}::date
    LEFT JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id AND l.account_id=a.id
      AND (${input.branchIds === undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))
    WHERE a.organization_id=${input.organizationId}::uuid AND a.book_id=${input.bookId}::uuid
    GROUP BY a.id ORDER BY a.code`;
}

export async function financialStatement(tx: Prisma.TransactionClient, input: { organizationId: string; bookId: string; kind: string;
  from?: string; through: string; branchIds?: readonly string[]; language: 'en'|'ar'; format?: 'json'|'csv' }) {
  if (!['trial_balance','income_statement','balance_sheet','direct_cash_flow','branch_profitability','receivable_aging','payable_aging','cost_allocation_detail',
    'service_profitability','doctor_profitability','department_profitability'].includes(input.kind)) throw new AppError(422, 'accounting.report_kind_invalid');
  if (input.from && input.from > input.through) throw new AppError(422, 'errors.validation_error');
  if (input.kind === 'receivable_aging') return receivableAging(tx, input);
  if (input.kind === 'payable_aging') return payableAging(tx, input);
  if (input.kind === 'cost_allocation_detail') return costAllocationDetail(tx, input);
  if (['service_profitability','doctor_profitability','department_profitability'].includes(input.kind)) return dimensionProfitability(tx, input);
  let reportRows: Array<Record<string, unknown>>;
  let totals: Record<string, string>;
  if (input.kind === 'branch_profitability') {
    const branchIds = input.branchIds ?? [];
    const branches = await tx.$queryRaw<Array<{ branch_id: string; branch_name: string; revenue_minor: bigint; expenses_minor: bigint }>>`SELECT b.id AS branch_id,
        b.name AS branch_name, COALESCE(sum(CASE WHEN j.id IS NOT NULL AND a.type='revenue' THEN l.credit_minor-l.debit_minor ELSE 0 END),0)::bigint AS revenue_minor,
        COALESCE(sum(CASE WHEN j.id IS NOT NULL AND a.type='expense' THEN l.debit_minor-l.credit_minor ELSE 0 END),0)::bigint AS expenses_minor
      FROM branches b LEFT JOIN accounting_journal_lines l ON l.organization_id=b.organization_id AND l.branch_id=b.id
      LEFT JOIN accounting_journals j ON j.organization_id=l.organization_id AND j.book_id=l.book_id AND j.id=l.journal_id
        AND j.effective_day >= ${input.from ?? '0001-01-01'}::date AND j.effective_day <= ${input.through}::date
      LEFT JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
      WHERE b.organization_id=${input.organizationId}::uuid AND (${input.branchIds === undefined}::boolean OR b.id=ANY(${branchIds}::uuid[]))
      GROUP BY b.id ORDER BY b.name`;
    reportRows = branches.map((branch) => { const net = branch.revenue_minor-branch.expenses_minor; return { branch_id: branch.branch_id, branch: branch.branch_name,
      net_earned_revenue_minor: amount(branch.revenue_minor), expenses_minor: amount(branch.expenses_minor), net_profit_minor: amount(net),
      net_margin_basis_points: branch.revenue_minor === 0n ? '' : amount(net*10_000n/branch.revenue_minor) }; });
    totals = { net_earned_revenue_minor: amount(branches.reduce((sum,row)=>sum+row.revenue_minor,0n)),
      expenses_minor: amount(branches.reduce((sum,row)=>sum+row.expenses_minor,0n)), net_profit_minor: amount(branches.reduce((sum,row)=>sum+row.revenue_minor-row.expenses_minor,0n)) };
  } else if (input.kind === 'direct_cash_flow') {
    const branchIds = input.branchIds ?? [];
    const movements = await tx.$queryRaw<Array<{ journal_id: string; effective_day: string; branch_id: string; cash_minor: bigint; investing: boolean; financing: boolean }>>`SELECT j.id AS journal_id,
        j.effective_day::text AS effective_day, l.branch_id::text AS branch_id,
        sum(CASE WHEN a.statement_key='cash' AND a.type='asset' THEN l.debit_minor-l.credit_minor ELSE 0 END)::bigint AS cash_minor,
        bool_or(COALESCE(a.source_mapping::text,'') NOT IN ('bank','cash_drawer','processor_clearing') AND a.statement_key='fixed_assets') AS investing,
        bool_or(COALESCE(a.source_mapping::text,'') NOT IN ('bank','cash_drawer','processor_clearing') AND a.type='equity') AS financing
      FROM accounting_journals j JOIN accounting_journal_lines l ON l.organization_id=j.organization_id AND l.book_id=j.book_id AND l.journal_id=j.id
      JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
      WHERE j.organization_id=${input.organizationId}::uuid AND j.book_id=${input.bookId}::uuid
        AND j.effective_day >= ${input.from ?? '0001-01-01'}::date AND j.effective_day <= ${input.through}::date
        AND (${input.branchIds === undefined}::boolean OR l.branch_id=ANY(${branchIds}::uuid[]))
        GROUP BY j.id,j.effective_day,l.branch_id HAVING sum(CASE WHEN a.statement_key='cash' AND a.type='asset' THEN l.debit_minor-l.credit_minor ELSE 0 END)<>0
      ORDER BY j.effective_day,j.id`;
    reportRows = movements.map((movement) => ({ journal_id: movement.journal_id, date: movement.effective_day, branch_id: movement.branch_id,
      operating_minor: !movement.investing && !movement.financing ? amount(movement.cash_minor) : '0',
      investing_minor: movement.investing ? amount(movement.cash_minor) : '0', financing_minor: movement.financing ? amount(movement.cash_minor) : '0' }));
    totals = { operating_minor: amount(movements.filter((m)=>!m.investing&&!m.financing).reduce((sum,m)=>sum+m.cash_minor,0n)),
      investing_minor: amount(movements.filter((m)=>m.investing).reduce((sum,m)=>sum+m.cash_minor,0n)),
      financing_minor: amount(movements.filter((m)=>m.financing).reduce((sum,m)=>sum+m.cash_minor,0n)) };
  } else {
    const rows = await balances(tx, { ...input, from: input.kind === 'income_statement' ? input.from : undefined });
  if (input.kind === 'income_statement') {
    const selected = rows.filter((row) => ['revenue','expense'].includes(row.type));
    reportRows = selected.map((row) => ({ account_id: row.account_id, code: row.code, name: input.language === 'ar' ? row.name_ar : row.name_en,
      category: row.type, amount_minor: amount(row.type === 'revenue' ? row.credit_minor-row.debit_minor : row.debit_minor-row.credit_minor) }));
    const revenue = selected.filter((row) => row.type === 'revenue').reduce((s,row) => s+row.credit_minor-row.debit_minor,0n);
    const expenses = selected.filter((row) => row.type === 'expense').reduce((s,row) => s+row.debit_minor-row.credit_minor,0n);
    totals = { net_earned_revenue_minor: amount(revenue), expenses_minor: amount(expenses), net_profit_minor: amount(revenue-expenses),
      net_margin_basis_points: revenue === 0n ? '' : ((revenue-expenses)*10_000n/revenue).toString() };
  } else if (input.kind === 'balance_sheet') {
    const selected = rows.filter((row) => ['asset','liability','equity'].includes(row.type));
    const currentEarnings = rows.filter((row) => ['revenue','expense'].includes(row.type)).reduce((sum,row) =>
      sum + (row.type === 'revenue' ? row.credit_minor-row.debit_minor : row.credit_minor-row.debit_minor), 0n);
    reportRows = selected.map((row) => ({ account_id: row.account_id, code: row.code, name: input.language === 'ar' ? row.name_ar : row.name_en,
      category: row.type, balance_minor: amount(row.type === 'asset' ? row.debit_minor-row.credit_minor : row.credit_minor-row.debit_minor) }));
    reportRows.push({ account_id: 'current-earnings', code: '', name: input.language === 'ar' ? 'أرباح الفترة' : 'Current earnings',
      category: 'equity', balance_minor: amount(currentEarnings) });
    totals = { assets_minor: amount(selected.filter((r)=>r.type==='asset').reduce((s,r)=>s+r.debit_minor-r.credit_minor,0n)),
      liabilities_minor: amount(selected.filter((r)=>r.type==='liability').reduce((s,r)=>s+r.credit_minor-r.debit_minor,0n)),
      equity_minor: amount(selected.filter((r)=>r.type==='equity').reduce((s,r)=>s+r.credit_minor-r.debit_minor,0n)+currentEarnings) };
  } else {
    reportRows = rows.map((row) => ({ account_id: row.account_id, code: row.code, name: input.language === 'ar' ? row.name_ar : row.name_en,
      category: row.type, debit_minor: amount(row.debit_minor), credit_minor: amount(row.credit_minor),
      balance_minor: amount(['asset','expense'].includes(row.type) ? row.debit_minor-row.credit_minor : row.credit_minor-row.debit_minor) }));
    totals = { debit_minor: amount(rows.reduce((s,r)=>s+r.debit_minor,0n)), credit_minor: amount(rows.reduce((s,r)=>s+r.credit_minor,0n)) };
  }
  }
  const result = { kind: input.kind, from: input.from ?? null, through: input.through, rows: reportRows, totals };
  if (input.format !== 'csv') return result;
  const csvRows = [...reportRows, { name: input.language === 'ar' ? 'الإجمالي' : 'Total', ...totals }]
    .map((row) => Object.fromEntries(Object.entries(row).map(([key,value]) => [key,
      typeof value === 'string' && /^-?\d+$/.test(value) && (key.endsWith('_minor') || key.endsWith('_basis_points')) ? new CsvNumber(value) : value])));
  const keys = [...new Set(csvRows.flatMap((row) => Object.keys(row)))];
  const labels: Record<string, string> = input.language === 'ar'
    ? { account_id: 'معرّف الحساب', branch_id: 'معرّف الفرع', branch: 'الفرع', date: 'التاريخ', journal_id: 'معرّف القيد', code: 'الرمز', name: 'الحساب', category: 'الفئة',
      amount_minor: 'المبلغ بوحدات فرعية', debit_minor: 'المدين بوحدات فرعية', credit_minor: 'الدائن بوحدات فرعية', balance_minor: 'الرصيد بوحدات فرعية',
      net_earned_revenue_minor: 'صافي الإيراد المكتسب بوحدات فرعية', expenses_minor: 'المصروفات بوحدات فرعية', net_profit_minor: 'صافي الربح بوحدات فرعية',
      net_margin_basis_points: 'هامش الربح بنقاط الأساس', assets_minor: 'الأصول بوحدات فرعية', liabilities_minor: 'الالتزامات بوحدات فرعية', equity_minor: 'حقوق الملكية بوحدات فرعية',
      operating_minor: 'التدفق التشغيلي بوحدات فرعية', investing_minor: 'التدفق الاستثماري بوحدات فرعية', financing_minor: 'التدفق التمويلي بوحدات فرعية' }
    : { account_id: 'Account ID', branch_id: 'Branch ID', branch: 'Branch', date: 'Date', journal_id: 'Journal ID', code: 'Code', name: 'Account', category: 'Category',
      amount_minor: 'Amount in minor units', debit_minor: 'Debit in minor units', credit_minor: 'Credit in minor units', balance_minor: 'Balance in minor units',
      net_earned_revenue_minor: 'Net earned revenue in minor units', expenses_minor: 'Expenses in minor units', net_profit_minor: 'Net profit in minor units',
      net_margin_basis_points: 'Net margin in basis points', assets_minor: 'Assets in minor units', liabilities_minor: 'Liabilities in minor units', equity_minor: 'Equity in minor units',
      operating_minor: 'Operating cash flow in minor units', investing_minor: 'Investing cash flow in minor units', financing_minor: 'Financing cash flow in minor units' };
  return { ...result, csv: toCsv(csvRows, { guardFormulas: true, headers: Object.fromEntries(keys.map((key) => [key, labels[key] ?? key])) }) };
}
