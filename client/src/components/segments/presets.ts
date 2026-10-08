import { localToday } from '../../utils/date';
import type { SegmentFilter } from './filters';

/**
 * 024 contracts/ui.md `presets.ts` (spec US1, FR-005): the ready-made starts the builder offers on a new segment — one
 * click fills the conditions. *Birthdays this month* takes the month of the clinic's calendar day (`localToday` — the
 * device clock is the clinic's wall clock), so it is evaluated as written when saved; reopen it next month and re-pick.
 */
export const PRESET_KEYS = ['recall_due', 'owes_money', 'birthdays_this_month', 'agreed_to_marketing'] as const;
export type PresetKey = (typeof PRESET_KEYS)[number];

/** The filter a preset starts from (`today` = the clinic's date, `YYYY-MM-DD`). */
export const presetFilter = (key: PresetKey, today: string = localToday()): SegmentFilter => {
  switch (key) {
    case 'recall_due':
      return {
        logic: 'AND',
        conditions: [
          { field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 },
          { field: 'has_upcoming_appointment', operator: 'eq', value: false },
        ],
      };
    case 'owes_money':
      return { logic: 'AND', conditions: [{ field: 'outstanding_balance', operator: 'gt', value: 0 }] };
    case 'birthdays_this_month':
      return { logic: 'AND', conditions: [{ field: 'birth_month', operator: 'eq', value: Number(today.slice(5, 7)) }] };
    case 'agreed_to_marketing':
      return { logic: 'AND', conditions: [{ field: 'marketing_opt_in', operator: 'eq', value: true }] };
  }
};
