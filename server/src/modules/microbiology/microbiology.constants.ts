/** MVP §10 rule P23 / FR-096 (v1.16, 021 research R25) — the 12-species subgingival panel. */
export const PANEL_CODES = ['aa', 'pg', 'tf', 'td', 'pi', 'pm', 'fn', 'cr', 'en', 'ec', 'cs', 'total'] as const;
export type PanelCode = (typeof PANEL_CODES)[number];

/** 0 = not detected, n = 10^n (semi-quantitative). */
export const PANEL_VALUE_MIN = 0;
export const PANEL_VALUE_MAX = 9;

export const SITES_MAX = 200;
export const LABORATORY_MAX = 120;
export const NOTES_MAX = 2000;

export const SAMPLE_FIELDS = ['sample_date', 'sites', 'laboratory', 'counts', 'notes'] as const;

/** Every key of `counts` must be one of the panel codes, every value an integer 0-9. */
export const isValidCounts = (counts: unknown): counts is Partial<Record<PanelCode, number>> => {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return false;
  return Object.entries(counts as Record<string, unknown>).every(
    ([key, value]) => (PANEL_CODES as readonly string[]).includes(key) && typeof value === 'number' && Number.isInteger(value) && value >= PANEL_VALUE_MIN && value <= PANEL_VALUE_MAX
  );
};
