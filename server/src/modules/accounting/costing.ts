import { AppError } from '../../shared/errors';

/** Layer quantity is milli-units and value is exact minor-unit inventory value. */
export type StockLayer = { quantity_milli: bigint; value_minor: bigint };
export type StockValue = { quantity_milli: bigint; value_minor: bigint };
export type AllocationPart = { id: string; weight: bigint; amount_minor: bigint };
export type LateVarianceAllocation = { inventory_minor: bigint; consumed_expense_minor: bigint };

const positive = (value: bigint) => value > 0n;
const roundRatio = (numerator: bigint, denominator: bigint) => {
  if (denominator <= 0n) throw new AppError(422, 'validation.invalid_value');
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return quotient + (remainder * 2n >= denominator ? 1n : 0n);
};

/** Allocate an integer minor-unit total by weights, with stable ID tie-breaks and exact conservation. */
export function allocateMinorAmount(totalMinor: bigint, weights: Array<{ id: string; weight: bigint }>): AllocationPart[] {
  if (!weights.length || weights.some((item) => item.weight < 0n) || weights.every((item) => item.weight === 0n)) {
    throw new AppError(422, 'validation.invalid_value');
  }
  const positiveRows = weights.filter((item) => item.weight > 0n);
  const totalWeight = positiveRows.reduce((sum, item) => sum + item.weight, 0n);
  const sign = totalMinor < 0n ? -1n : 1n;
  const absolute = totalMinor < 0n ? -totalMinor : totalMinor;
  const calculated = positiveRows.map((item) => {
    const numerator = absolute * item.weight;
    return { ...item, amount: numerator / totalWeight, remainder: numerator % totalWeight };
  });
  let residual = absolute - calculated.reduce((sum, item) => sum + item.amount, 0n);
  const ranked = [...calculated].sort((a, b) => a.remainder === b.remainder
    ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1);
  for (const item of ranked) {
    if (residual === 0n) break;
    item.amount += 1n;
    residual -= 1n;
  }
  return [...calculated.map((item) => ({ id: item.id, weight: item.weight, amount_minor: item.amount * sign }))
    .sort((a, b) => a.id.localeCompare(b.id))];
}

/** Spread a payable/prepaid amount over periods; earliest periods take indivisible minor-unit remainders. */
export function spreadMinorAmount(totalMinor: bigint, periods: number): bigint[] {
  if (!Number.isInteger(periods) || periods < 1) throw new AppError(422, 'validation.invalid_value');
  const sign = totalMinor < 0n ? -1n : 1n;
  const absolute = totalMinor < 0n ? -totalMinor : totalMinor;
  const count = BigInt(periods);
  const base = absolute / count;
  const remainder = absolute % count;
  return Array.from({ length: periods }, (_, index) => (base + (BigInt(index) < remainder ? 1n : 0n)) * sign);
}

/** Extend a FIFO issue through immutable receipt layers and return the remaining layers.
 * Rounding is assigned to the issued portion; the remaining layer retains exact residual value. */
export function issueFifo(layers: readonly StockLayer[], quantityMilli: bigint): { cost_minor: bigint; layers: StockLayer[] } {
  if (!positive(quantityMilli) || layers.some((layer) => layer.quantity_milli < 0n || layer.value_minor < 0n)) {
    throw new AppError(422, 'validation.invalid_value');
  }
  const available = layers.reduce((sum, layer) => sum + layer.quantity_milli, 0n);
  if (quantityMilli > available) throw new AppError(409, 'accounting.stock_insufficient');
  let remaining = quantityMilli;
  let cost = 0n;
  const next: StockLayer[] = [];
  for (const layer of layers) {
    const issued = remaining < layer.quantity_milli ? remaining : layer.quantity_milli;
    const layerCost = issued === layer.quantity_milli ? layer.value_minor
      : roundRatio(issued * layer.value_minor, layer.quantity_milli);
    cost += layerCost;
    remaining -= issued;
    if (issued < layer.quantity_milli) next.push({ quantity_milli: layer.quantity_milli - issued, value_minor: layer.value_minor - layerCost });
    else if (layer.quantity_milli === 0n) next.push(layer);
  }
  return { cost_minor: cost, layers: next };
}

/** Add an already-valued receipt to a moving-average balance without losing its minor-unit total. */
export function receiveMovingAverage(stock: StockValue, quantityMilli: bigint, receiptValueMinor: bigint): StockValue {
  if (quantityMilli < 0n || receiptValueMinor < 0n) throw new AppError(422, 'validation.invalid_value');
  return { quantity_milli: stock.quantity_milli + quantityMilli, value_minor: stock.value_minor + receiptValueMinor };
}

/** Issue at the current moving average; rounding is taken from the remaining stock value so the ledger conserves value. */
export function issueMovingAverage(stock: StockValue, quantityMilli: bigint): { cost_minor: bigint; stock: StockValue } {
  if (!positive(quantityMilli) || quantityMilli > stock.quantity_milli || stock.quantity_milli <= 0n || stock.value_minor < 0n) {
    throw new AppError(409, 'accounting.stock_insufficient');
  }
  const cost = quantityMilli === stock.quantity_milli ? stock.value_minor : roundRatio(stock.value_minor * quantityMilli, stock.quantity_milli);
  return { cost_minor: cost, stock: { quantity_milli: stock.quantity_milli - quantityMilli, value_minor: stock.value_minor - cost } };
}

/** Allocate a late supplier price variance between still-held receipt quantity and quantity already consumed. */
export function allocateLateVariance(varianceMinor: bigint, receivedQuantityMilli: bigint, remainingQuantityMilli: bigint): LateVarianceAllocation {
  if (varianceMinor < 0n || receivedQuantityMilli <= 0n || remainingQuantityMilli < 0n || remainingQuantityMilli > receivedQuantityMilli) {
    throw new AppError(422, 'validation.invalid_value');
  }
  const inventoryMinor = roundRatio(varianceMinor * remainingQuantityMilli, receivedQuantityMilli);
  return { inventory_minor: inventoryMinor, consumed_expense_minor: varianceMinor - inventoryMinor };
}
