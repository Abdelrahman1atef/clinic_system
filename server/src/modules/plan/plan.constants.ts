/** 028: the five metered limits of a plan (`plans.limits`); a whole number ≥ 0, or `null` for unlimited. */
export const LIMIT_KEYS = ['users', 'providers', 'branches', 'messages_per_month', 'storage_bytes'] as const;
export type LimitKeyName = (typeof LIMIT_KEYS)[number];
export type PlanLimits = Record<LimitKeyName, number | null>;
