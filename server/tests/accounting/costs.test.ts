import { allocateLateVariance, allocateMinorAmount, issueFifo, issueMovingAverage, receiveMovingAverage, spreadMinorAmount } from '../../src/modules/accounting/costing';
import { classifyPayrollComponent } from '../../src/modules/accounting/payroll-import';

describe('accounting cost calculations', () => {
  it('conserves FIFO value through a partial layer issue', () => {
    const receiptLayers = [
      { quantity_milli: 10_000n, value_minor: 1_000n },
      { quantity_milli: 10_000n, value_minor: 2_000n },
    ];
    const issued = issueFifo(receiptLayers, 12_000n);
    expect(issued.cost_minor).toBe(1_400n);
    expect(issued.layers).toEqual([{ quantity_milli: 8_000n, value_minor: 1_600n }]);
    expect(issued.cost_minor + issued.layers.reduce((sum, layer) => sum + layer.value_minor, 0n)).toBe(3_000n);
  });

  it('matches moving average value and conserves the remaining stock', () => {
    const stock = receiveMovingAverage(receiveMovingAverage({ quantity_milli: 0n, value_minor: 0n }, 10_000n, 1_000n), 10_000n, 2_000n);
    expect(stock).toEqual({ quantity_milli: 20_000n, value_minor: 3_000n });
    const issued = issueMovingAverage(stock, 12_000n);
    expect(issued).toEqual({ cost_minor: 1_800n, stock: { quantity_milli: 8_000n, value_minor: 1_200n } });
    expect(issued.cost_minor + issued.stock.value_minor).toBe(stock.value_minor);
  });

  it('allocates late supplier variance between stock on hand and consumed expense', () => {
    const variance = allocateLateVariance(2_000n, 10_000n, 6_000n);
    expect(variance).toEqual({ inventory_minor: 1_200n, consumed_expense_minor: 800n });
    expect(variance.inventory_minor + variance.consumed_expense_minor).toBe(2_000n);
  });

  it('assigns allocation residuals deterministically and conserves minor units', () => {
    const result = allocateMinorAmount(1_001n, [{ id: 'b', weight: 1n }, { id: 'a', weight: 1n }, { id: 'c', weight: 1n }]);
    expect(result).toEqual([
      { id: 'a', weight: 1n, amount_minor: 334n },
      { id: 'b', weight: 1n, amount_minor: 334n },
      { id: 'c', weight: 1n, amount_minor: 333n },
    ]);
    expect(result.reduce((sum, item) => sum + item.amount_minor, 0n)).toBe(1_001n);
  });

  it('allocates 60/40 management cost weights and conserves the source amount', () => {
    const allocation = allocateMinorAmount(100n, [{ id: 'service-a', weight: 60n }, { id: 'service-b', weight: 40n }]);
    expect(allocation.map((part) => part.amount_minor)).toEqual([60n, 40n]);
    expect(allocation.reduce((total, part) => total + part.amount_minor, 0n)).toBe(100n);
  });

  it('spreads prepaid costs with deterministic residual minor units', () => {
    expect(spreadMinorAmount(300n, 3)).toEqual([100n, 100n, 100n]);
    expect(spreadMinorAmount(600n, 12)).toEqual(Array(12).fill(50n));
    expect(spreadMinorAmount(1_001n, 3)).toEqual([334n, 334n, 333n]);
  });

  it('reconciles the quickstart prepaid coverage weights across month boundaries', () => {
    const janWeight = 16n * 28n;
    const febWeight = 15n * 31n;
    const releases = allocateMinorAmount(913n, [{ id: '2027-01', weight: janWeight }, { id: '2027-02', weight: febWeight }]);
    expect(releases.map((entry) => entry.amount_minor)).toEqual([448n, 465n]);
    expect(releases.reduce((sum, entry) => sum + entry.amount_minor, 0n)).toBe(913n);
  });

  it('confirms matching payroll accruals without duplicate expense and reviews conflicts', () => {
    expect(classifyPayrollComponent({ row_key: 'payroll-jan-provider-1', amount_minor: 5_000n,
      existing_accrual: { amount_minor: 5_000n } })).toBe('confirm_existing');
    expect(classifyPayrollComponent({ row_key: 'payroll-jan-provider-1', amount_minor: 5_500n,
      existing_accrual: { amount_minor: 5_000n } })).toBe('review_conflict');
    expect(classifyPayrollComponent({ row_key: 'payroll-jan-provider-1', amount_minor: 5_000n,
      imported: { row_key: 'payroll-jan-provider-1', amount_minor: 5_000n } })).toBe('duplicate_replay');
    expect(classifyPayrollComponent({ row_key: 'payroll-jan-provider-1', amount_minor: 5_500n,
      imported: { row_key: 'payroll-jan-provider-1', amount_minor: 5_000n } })).toBe('review_conflict');
  });
});
