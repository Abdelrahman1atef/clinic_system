import { describe, it, expect, beforeEach } from 'vitest';
import { switchLanguage, t } from '../../setup';
import i18n from '../../../i18n';
import { describeCondition, describeFilter, monthName } from '../../../components/segments/describe';
import { SEGMENT_FIELDS, SEGMENT_FIELD_NAMES, type SegmentCondition } from '../../../components/segments/filters';
import { presetFilter, PRESET_KEYS } from '../../../components/segments/presets';

const BRANCHES = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Main', name_ar: 'الرئيسي' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'North', name_ar: null },
];

const words = (c: Partial<SegmentCondition> & Pick<SegmentCondition, 'field' | 'operator' | 'value'>) =>
  describeCondition(c as SegmentCondition, t, i18n.language, { branches: BRANCHES });

/** A sample condition for every field × operator of the catalogue. */
const sampleValue = (field: SegmentCondition['field'], operator: SegmentCondition['operator']): SegmentCondition['value'] => {
  const rule = SEGMENT_FIELDS[field];
  const one = (): string | number | boolean => {
    switch (rule.kind) {
      case 'enum':
        return rule.values![0];
      case 'int':
        return field === 'birth_month' ? 3 : 30;
      case 'money':
        return 200;
      case 'text':
        return 'Riyadh';
      case 'iso2':
        return 'SA';
      case 'uuid':
        return BRANCHES[0].id;
      case 'tag':
        return 'VIP';
      case 'date':
        return '2026-03-01';
      default:
        return true;
    }
  };
  if (operator === 'in') return [one(), rule.kind === 'uuid' ? BRANCHES[1].id : one()] as (string | number)[];
  if (operator === 'between') return rule.kind === 'date' ? ['2026-01-01', '2026-03-01'] : [20, 40];
  if (operator === 'more_than_days_ago' || operator === 'within_days') return 180;
  if (operator === 'is_null') return true;
  return one();
};

/** 024 T016 (contracts/ui.md `describe.ts`): conditions in words, in English and Arabic. */
describe('segment conditions in words', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('words a condition of every field and operator in both languages (no raw key, no empty text)', async () => {
    for (const language of ['en', 'ar'] as const) {
      await switchLanguage(language);
      for (const field of SEGMENT_FIELD_NAMES) {
        for (const operator of SEGMENT_FIELDS[field].operators) {
          const text = words({ field, operator, value: sampleValue(field, operator) });
          expect(text, `${language} ${field} ${operator}`).not.toMatch(/segments\.|{{|undefined|NaN/);
          expect(text.length).toBeGreaterThan(3);
          expect(text).toContain(t(`segments.fields.${field}`));
          if (language === 'ar') expect(text).toMatch(/[؀-ۿ]/);
        }
      }
    }
  });

  it('reads like a sentence in English', () => {
    expect(words({ field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 })).toBe('Last visit more than 180 days ago');
    expect(words({ field: 'last_visit_date', operator: 'within_days', value: 1 })).toBe('Last visit within the last 1 day');
    expect(words({ field: 'last_visit_date', operator: 'lt', value: '2026-03-01' })).toBe('Last visit is before 2026-03-01');
    expect(words({ field: 'last_visit_date', operator: 'is_null', value: true })).toBe('Last visit is empty');
    expect(words({ field: 'last_visit_date', operator: 'is_null', value: false })).toBe('Last visit is not empty');
    expect(words({ field: 'tags', operator: 'contains', value: 'VIP' })).toBe('Tags includes VIP');
    expect(words({ field: 'gender', operator: 'eq', value: 'female' })).toBe('Gender is Female');
    expect(words({ field: 'age', operator: 'gt', value: 30 })).toBe('Age is more than 30 years');
    expect(words({ field: 'age', operator: 'between', value: [20, 40] })).toBe('Age is between 20 and 40 years');
    expect(words({ field: 'total_visits', operator: 'eq', value: 1 })).toBe('Completed visits is 1 visit');
    expect(words({ field: 'outstanding_balance', operator: 'gt', value: 0 })).toBe('Outstanding balance is more than 0.00');
    expect(words({ field: 'branch_id', operator: 'in', value: BRANCHES.map((b) => b.id) })).toBe('Branch is one of Main, North');
    expect(words({ field: 'branch_id', operator: 'eq', value: BRANCHES[1].id })).toBe('Branch is North');
    expect(words({ field: 'birth_month', operator: 'eq', value: 3 })).toBe('Birth month is March');
    expect(words({ field: 'nationality', operator: 'in', value: ['SA', 'EG'] })).toBe('Nationality is one of Saudi Arabia, Egypt');
    expect(words({ field: 'marketing_opt_in', operator: 'eq', value: true })).toBe('Agreed to marketing: Yes');
    expect(words({ field: 'has_upcoming_appointment', operator: 'eq', value: false })).toBe('Has an upcoming appointment: No');
    expect(words({ field: 'branch_id', operator: 'eq', value: '33333333-3333-4333-8333-333333333333' })).toBe('Branch is a branch no longer listed');
  });

  it('reads in Arabic with Arabic value labels, plural forms and branch names', async () => {
    await switchLanguage('ar');
    // 180 takes the Arabic "many" form (n % 100 in 11–99), 2 the dual.
    expect(words({ field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 })).toBe(`${t('segments.fields.last_visit_date')} منذ أكثر من 180 يومًا`);
    expect(words({ field: 'last_visit_date', operator: 'more_than_days_ago', value: 2 })).toBe(`${t('segments.fields.last_visit_date')} منذ أكثر من يومين`);
    expect(words({ field: 'gender', operator: 'eq', value: 'female' })).toContain(t('segments.values.gender.female'));
    expect(words({ field: 'branch_id', operator: 'in', value: BRANCHES.map((b) => b.id) })).toContain('الرئيسي، North');
    expect(words({ field: 'nationality', operator: 'eq', value: 'SA' })).toContain('السعودية');
    expect(words({ field: 'age', operator: 'gt', value: 3 })).toContain('3 سنوات');
    expect(monthName(3, 'ar')).toMatch(/[؀-ۿ]/);
  });

  it('joins a filter with and / or; no condition means every active patient', async () => {
    const filter = presetFilter('recall_due');
    expect(describeFilter(filter, t, 'en')).toBe('Last visit more than 180 days ago and Has an upcoming appointment: No');
    expect(describeFilter({ ...filter, logic: 'OR' }, t, 'en')).toContain(' or ');
    expect(describeFilter({ logic: 'AND', conditions: [] }, t, 'en')).toBe(t('segments.no_conditions'));
    await switchLanguage('ar');
    expect(describeFilter(filter, t, 'ar')).toContain(' و ');
  });
});

/** 024 T016 (contracts/ui.md `presets.ts`): the four ready-made starts. */
describe('segment presets', () => {
  it('offers recall due, owes money, birthdays this month and agreed to marketing — each a valid filter', () => {
    expect(PRESET_KEYS).toEqual(['recall_due', 'owes_money', 'birthdays_this_month', 'agreed_to_marketing']);
    expect(presetFilter('recall_due').conditions).toEqual([
      { field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 },
      { field: 'has_upcoming_appointment', operator: 'eq', value: false },
    ]);
    expect(presetFilter('owes_money').conditions).toEqual([{ field: 'outstanding_balance', operator: 'gt', value: 0 }]);
    expect(presetFilter('agreed_to_marketing').conditions).toEqual([{ field: 'marketing_opt_in', operator: 'eq', value: true }]);
  });

  it('takes this month from the clinic’s date for birthdays (29 February counts in February)', () => {
    expect(presetFilter('birthdays_this_month', '2026-10-08').conditions).toEqual([{ field: 'birth_month', operator: 'eq', value: 10 }]);
    expect(presetFilter('birthdays_this_month', '2028-02-29').conditions[0].value).toBe(2);
    expect(presetFilter('birthdays_this_month', '2027-01-01').conditions[0].value).toBe(1);
  });
});
