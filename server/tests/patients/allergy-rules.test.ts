import { checkPregnancy, resolveAllergyStatus } from '../../src/modules/patient/patient.rules';

/** 053 phase 1b (MVP v1.51 §7, §28 RX21): the allergy status and the pregnancy flag as pure rules. */
describe('allergy status (resolveAllergyStatus)', () => {
  it.each([
    ['allergies make it listed whatever was stored', ['Latex'], undefined, 'unknown', 'listed'],
    ['"none known" with allergies is refused', ['Latex'], 'none_known', 'unknown', null],
    ['"listed" sent with allergies stays listed', ['Latex'], 'listed', undefined, 'listed'],
    ['an empty list on registration is unknown', [], undefined, undefined, 'unknown'],
    ['"none known" with an empty list is kept', [], 'none_known', undefined, 'none_known'],
    ['clearing a listed patient returns to unknown', [], undefined, 'listed', 'unknown'],
    ['an untouched "none known" stays', [], undefined, 'none_known', 'none_known'],
    ['"listed" sent with no allergies is unknown', [], 'listed', 'none_known', 'unknown'],
  ] as const)('%s', (_name, allergies, requested, current, expected) => {
    expect(resolveAllergyStatus(allergies, requested, current)).toBe(expected);
  });
});

describe('pregnancy flag (checkPregnancy)', () => {
  const today = '2026-10-28';
  it('accepts no flag whoever the patient is', () => {
    expect(checkPregnancy('male', { status: null, on: null, due: null }, today)).toBeNull();
  });
  it('accepts a female patient\'s flag with a due date after the recorded day', () => {
    expect(checkPregnancy('female', { status: 'pregnant', on: '2026-10-01', due: '2027-04-01' }, today)).toBeNull();
    expect(checkPregnancy('female', { status: 'breastfeeding', on: today, due: null }, today)).toBeNull();
  });
  it.each([
    ['a male patient', 'male', { status: 'pregnant', on: null, due: null }, { field: 'pregnancy_status', key: 'patient.pregnancy_female_only' }],
    ['no gender recorded', null, { status: 'breastfeeding', on: null, due: null }, { field: 'pregnancy_status', key: 'patient.pregnancy_female_only' }],
    ['a recorded day after today', 'female', { status: 'pregnant', on: '2026-10-29', due: null }, { field: 'pregnancy_status_on', key: 'validation.future_date' }],
    ['a due date while breastfeeding', 'female', { status: 'breastfeeding', on: today, due: '2027-01-01' }, { field: 'pregnancy_due_on', key: 'patient.due_date_pregnant_only' }],
    ['a due date before the recorded day', 'female', { status: 'pregnant', on: today, due: '2026-10-01' }, { field: 'pregnancy_due_on', key: 'patient.due_before_recorded' }],
  ] as const)('refuses %s', (_name, gender, value, expected) => {
    expect(checkPregnancy(gender, { ...value }, today)).toEqual(expected);
  });
});
