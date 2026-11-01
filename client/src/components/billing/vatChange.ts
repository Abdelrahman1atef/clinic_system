import type { TFunction } from 'i18next';

interface Terms {
  vat_rate?: string | number;
  vat_exempt_reason?: string;
  lines?: unknown[];
}

/**
 * 061 (MVP v1.61 §12 rule 42; FR-005): the lines that name what changed, built from the refusal's `before` / `after`
 * (`details`, only the differing terms) — the rate, the citizen exemption, a service's tax status. Empty when the
 * details carry nothing readable, so the generic message stands alone.
 */
export const vatChangeLines = (details: unknown, t: TFunction): string[] => {
  const { before, after } = (details ?? {}) as { before?: Terms; after?: Terms };
  if (!before || !after) return [];
  const out: string[] = [];
  if (before.vat_rate !== undefined && after.vat_rate !== undefined) {
    out.push(t('invoice.vat_changed_rate', { before: Number(before.vat_rate), after: Number(after.vat_rate) }));
  }
  if (after.vat_exempt_reason !== undefined && before.vat_exempt_reason !== after.vat_exempt_reason) {
    out.push(t(after.vat_exempt_reason === 'none' ? 'invoice.vat_changed_exempt_off' : 'invoice.vat_changed_exempt_on'));
  }
  if (after.lines !== undefined) out.push(t('invoice.vat_changed_lines'));
  return out;
};
