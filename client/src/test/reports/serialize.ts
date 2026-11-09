/** JSON for a React element tree that holds a context Provider (the reports' `RtlProvider`): a circular reference is left out instead of throwing. */
export const serialize = (value: unknown): string => {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === 'object' && item !== null) {
      if (seen.has(item)) return undefined;
      seen.add(item);
    }
    return item;
  });
};
