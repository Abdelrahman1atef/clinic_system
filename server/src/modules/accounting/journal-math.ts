export interface JournalLineAmount {
  debitMinor: bigint;
  creditMinor: bigint;
}

export function isBalancedJournal(lines: readonly JournalLineAmount[]): boolean {
  if (lines.length < 2) return false;
  let balance = 0n;
  for (const { debitMinor, creditMinor } of lines) {
    const debit = debitMinor > 0n && creditMinor === 0n;
    const credit = creditMinor > 0n && debitMinor === 0n;
    if (!debit && !credit) return false;
    balance += debitMinor - creditMinor;
  }
  return balance === 0n;
}

interface AllocationWeight {
  id: string;
  weight: bigint;
}

/** Allocate exact minor units. Equal remainders are resolved in stable ID order. */
export function allocateMinorUnits(total: bigint, weights: readonly AllocationWeight[]): Map<string, bigint> {
  const ids = new Set(weights.map(({ id }) => id));
  if (ids.size !== weights.length || weights.some(({ weight }) => weight < 0n)) {
    throw new RangeError('Allocation requires unique IDs and nonnegative weights');
  }
  const totalWeight = weights.reduce((sum, { weight }) => sum + weight, 0n);
  if (totalWeight === 0n) throw new RangeError('Allocation requires a positive total weight');

  const magnitude = total < 0n ? -total : total;
  const shares = weights.map(({ id, weight }) => {
    const numerator = magnitude * weight;
    return { id, amount: numerator / totalWeight, remainder: numerator % totalWeight };
  });
  shares.sort((a, b) => {
    if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
  let remaining = magnitude - shares.reduce((sum, { amount }) => sum + amount, 0n);
  for (const share of shares) {
    if (remaining === 0n) break;
    share.amount += 1n;
    remaining -= 1n;
  }
  return new Map(shares.map(({ id, amount }) => [id, total < 0n ? -amount : amount]));
}
