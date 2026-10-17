/**
 * 028 (MVP v1.23 §25 P34): the migration seeds the Enterprise plan with this fixed id and makes it the column default
 * of `organizations.plan_id` — an organisation created without a choice keeps every module and no limits (the pre-028
 * behaviour). The operator console always sends an explicit plan.
 */
export const ENTERPRISE_PLAN_ID = '00000000-0000-4000-8000-0000000000e1';
