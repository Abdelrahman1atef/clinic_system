import request from 'supertest';
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import app from '../../src/app';
import appDb from '../../src/config/db';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { captureAccountingSource, postAccountingSource } from '../../src/modules/accounting/accounting.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

describe('management cost allocations and profitability', () => {
  let ctx: CycleContext; let bookId: string; let expenseAccountId: string; let cashAccountId: string; let revenueAccountId: string;
  let serviceA: string; let serviceB: string; let categoryId: string; let expenseLineId: string; let sourceJournalId: string;
  let destinationBranchId: string; let dueFromId: string; let dueToId: string;
  let makeSource: (sourceKind: string, payload: Prisma.InputJsonValue, lines: Array<{ accountId: string; debitMinor: bigint; creditMinor: bigint; branchId?: string }>) => Promise<string>;
  beforeAll(async () => {
    await resetDb(); ctx = await seedCycleContext(app);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { currency: true, timezone: true } });
    const book = await prisma.accountingBook.create({ data: { organization_id: ctx.organizationId, currency: org.currency, minor_digits: 2,
      timezone: org.timezone, fiscal_start_month: 1, cutover_day: new Date('2026-01-01'), stock_method: 'fifo', activated_at: new Date() } });
    bookId = book.id;
    await prisma.tenantFeatureOverride.create({ data: { organization_id: ctx.organizationId, key: 'core.accounting', enabled: true,
      reason: 'cost allocation integration test', ends_at: new Date(Date.now() + 86_400_000), set_by: ctx.userId } });
    await prisma.accountingPeriod.create({ data: { organization_id: ctx.organizationId, book_id: bookId, start_day: new Date('2026-08-01') } });
    for (const action of ['read','prepare','approve','export']) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'accounting', action } } });
      await prisma.rolePermission.create({ data: { organization_id: ctx.organizationId, role_id: ctx.roles.accountant, permission_id: permission.id, scope: 'all' } });
    }
    await bust(ctx.organizationId);
    const [expense,cash,revenue,dueFrom,dueTo] = await Promise.all([
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'CA-EXP', name_en: 'Shared overhead', name_ar: 'تكلفة مشتركة', type: 'expense', statement_key: 'operating_expense' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'CA-CASH', name_en: 'Allocation cash', name_ar: 'نقد التوزيع', type: 'asset', statement_key: 'cash', source_mapping: 'cash_drawer' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'CA-REV', name_en: 'Service revenue', name_ar: 'إيراد الخدمة', type: 'revenue', statement_key: 'service_revenue' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'CA-DUE-FROM', name_en: 'Due from branch', name_ar: 'مستحق من الفرع', type: 'asset', statement_key: 'interbranch' } }),
      prisma.accountingAccount.create({ data: { organization_id: ctx.organizationId, book_id: bookId, code: 'CA-DUE-TO', name_en: 'Due to branch', name_ar: 'مستحق للفرع', type: 'liability', statement_key: 'interbranch' } }),
    ]);
    expenseAccountId=expense.id; cashAccountId=cash.id; revenueAccountId=revenue.id; dueFromId=dueFrom.id; dueToId=dueTo.id;
    destinationBranchId=(await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Allocation destination', code: 'CA2', is_main: false } })).id;
    const category = await prisma.serviceCategory.create({ data: { organization_id: ctx.organizationId, name: 'Clinical', name_ar: 'سريري' } }); categoryId=category.id;
    const services = await Promise.all(['Allocation service A','Allocation service B'].map((name,index)=>prisma.service.create({ data: { organization_id: ctx.organizationId,
      branch_id: ctx.branchId, category_id: categoryId, code: `CA-SVC-${index}`, name, name_ar: `${name} بالعربية`, default_price: '100.000' } })));
    serviceA=services[0].id; serviceB=services[1].id;
    makeSource = async (sourceKind: string, payload: Prisma.InputJsonValue, lines: Array<{ accountId: string; debitMinor: bigint; creditMinor: bigint; branchId?: string }>) => {
      const sourceId=randomUUID(); const effectiveDay=new Date('2026-08-15T00:00:00Z'); const payloadHash=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      return runAsOrganization(ctx.organizationId,()=>appDb.$transaction(async(tx)=>{
        const event=await captureAccountingSource(tx,{organization_id:ctx.organizationId,book_id:bookId,source_kind:sourceKind,source_id:sourceId,event_kind:'posted',
          source_version:1,predecessor_id:null,effective_day:effectiveDay,payload,payload_hash:payloadHash});
        const posted=await postAccountingSource(tx,{organizationId:ctx.organizationId,bookId,eventId:event.id,payloadHash,postingMonth:'2026-08-01',actorId:ctx.userId,
          lines:lines.map((line)=>({ ...line, branchId: line.branchId ?? ctx.branchId }))});
        return posted.journalId;
      }));
    };
    sourceJournalId=await makeSource('shared_expense',{ branch_id:ctx.branchId, amount_minor:'10001' },[
      {accountId:expenseAccountId,debitMinor:10001n,creditMinor:0n},{accountId:cashAccountId,debitMinor:0n,creditMinor:10001n},
    ]);
    await makeSource('procedure',{ branch_id:ctx.branchId, service_id:serviceA, provider_id:ctx.userId, recognized_minor:'20000' },[
      {accountId:cashAccountId,debitMinor:20000n,creditMinor:0n},{accountId:revenueAccountId,debitMinor:0n,creditMinor:20000n},
    ]);
    const sourceLine=await prisma.accountingJournalLine.findFirstOrThrow({where:{organization_id:ctx.organizationId,book_id:bookId,journal_id:sourceJournalId,account_id:expenseAccountId}});
    expenseLineId=sourceLine.id;
  },120_000);
  afterAll(disconnectDb);

  it('prepares, independently approves, preserves, and reports a conserved weighted allocation without changing the ledger', async () => {
    const key=`cost-allocation-${randomUUID()}`;
    const body={ source_line_id:expenseLineId,reason:'Allocate shared clinical overhead by service revenue',lines:[
      {dimension:'service',dimension_id:serviceA,weight:'60'},{dimension:'service',dimension_id:serviceB,weight:'40'},
    ]};
    const draft=await request(app).post('/api/v1/accounting/cost-allocations').set(bearer(ctx.accountant.token)).set('Idempotency-Key',key).send(body).expect(200);
    expect(draft.body.data).toMatchObject({status:'draft',source_amount_minor:'10001'});
    expect(draft.body.data.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({dimension_id:serviceA,weight:'60',amount_minor:'6001'}),
      expect.objectContaining({dimension_id:serviceB,weight:'40',amount_minor:'4000'}),
    ]));
    expect(draft.body.data.lines.reduce((sum:number,line:{amount_minor:string})=>sum+Number(line.amount_minor),0)).toBe(10001);
    const replay=await request(app).post('/api/v1/accounting/cost-allocations').set(bearer(ctx.accountant.token)).set('Idempotency-Key',key).send(body).expect(200);
    expect(replay.body.data).toMatchObject({id:draft.body.data.id,replayed:true});
    await request(app).post(`/api/v1/accounting/cost-allocations/${draft.body.data.id}/approve`).set(bearer(ctx.accountant.token)).expect(409);
    const before=await request(app).get('/api/v1/accounting/reports/cost_allocation_detail?from=2026-08-01&through=2026-08-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(before.body.data.totals).toMatchObject({source_expense_minor:'10001',approved_allocated_minor:'0',unallocated_minor:'10001'});
    const approved=await request(app).post(`/api/v1/accounting/cost-allocations/${draft.body.data.id}/approve`).set(bearer(ctx.ownerToken)).expect(200);
    expect(approved.body.data).toMatchObject({status:'approved',approved_by:ctx.userId});
    const after=await request(app).get('/api/v1/accounting/reports/cost_allocation_detail?from=2026-08-01&through=2026-08-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(after.body.data.totals).toMatchObject({source_expense_minor:'10001',approved_allocated_minor:'10001',unallocated_minor:'0'});
    expect(after.body.data.rows[0].allocations).toHaveLength(2);
    const csv=await request(app).get('/api/v1/accounting/reports/cost_allocation_detail?from=2026-08-01&through=2026-08-31&format=csv').set(bearer(ctx.ownerToken)).expect(200);
    expect(csv.text).toContain('Total'); expect(csv.text).toContain('10001');
    const serviceReport=await request(app).get('/api/v1/accounting/reports/service_profitability?from=2026-08-01&through=2026-08-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(serviceReport.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({dimension_id:serviceA,revenue_minor:'20000',allocated_cost_minor:'6001',margin_after_allocation_minor:'13999'}),
      expect.objectContaining({dimension_id:serviceB,revenue_minor:'0',allocated_cost_minor:'4000',margin_after_allocation_minor:'-4000'}),
    ]));
    expect(serviceReport.body.data.totals).toMatchObject({revenue_minor:'20000',total_expense_minor:'10001',unallocated_cost_minor:'0',net_profit_minor:'9999'});
    const doctorReport=await request(app).get('/api/v1/accounting/reports/doctor_profitability?from=2026-08-01&through=2026-08-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(doctorReport.body.data.rows).toEqual(expect.arrayContaining([expect.objectContaining({dimension_id:ctx.userId,revenue_minor:'20000'})]));
    const departmentReport=await request(app).get('/api/v1/accounting/reports/department_profitability?from=2026-08-01&through=2026-08-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(departmentReport.body.data.rows).toEqual(expect.arrayContaining([expect.objectContaining({dimension_id:categoryId,revenue_minor:'20000'})]));
    const profitCsv=await request(app).get('/api/v1/accounting/reports/service_profitability?from=2026-08-01&through=2026-08-31&format=csv').set(bearer(ctx.ownerToken)).expect(200);
    expect(profitCsv.text).toContain('Allocation service A'); expect(profitCsv.text).toContain('13999');
    await makeSource('interbranch_transfer',{ branch_id:ctx.branchId, destination_branch_id:destinationBranchId, amount_minor:'500' },[
      {accountId:dueFromId,debitMinor:500n,creditMinor:0n,branchId:ctx.branchId}, {accountId:cashAccountId,debitMinor:0n,creditMinor:500n,branchId:ctx.branchId},
      {accountId:cashAccountId,debitMinor:500n,creditMinor:0n,branchId:destinationBranchId}, {accountId:dueToId,debitMinor:0n,creditMinor:500n,branchId:destinationBranchId},
    ]);
    const consolidatedCash=await request(app).get('/api/v1/accounting/reports/direct_cash_flow?from=2026-08-01&through=2026-08-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(consolidatedCash.body.data.totals).toMatchObject({operating_minor:'9999',investing_minor:'0',financing_minor:'0'});
    const consolidatedBranch=await request(app).get('/api/v1/accounting/reports/branch_profitability?from=2026-08-01&through=2026-08-31').set(bearer(ctx.ownerToken)).expect(200);
    expect(consolidatedBranch.body.data.totals).toMatchObject({net_earned_revenue_minor:'20000',expenses_minor:'10001',net_profit_minor:'9999'});
    const unchanged=await prisma.accountingJournalLine.findFirstOrThrow({where:{id:expenseLineId}});
    expect(unchanged.debit_minor).toBe(10001n); expect(await prisma.accountingJournal.count({where:{organization_id:ctx.organizationId,book_id:bookId}})).toBe(3);
    await expect(prisma.accountingCostAllocation.update({where:{organization_id_book_id_id:{organization_id:ctx.organizationId,book_id:bookId,id:draft.body.data.id}},data:{reason:'rewrite'}})).rejects.toThrow();
  });
});
