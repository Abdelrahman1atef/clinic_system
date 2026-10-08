import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { switchLanguage, t } from '../../setup';
import ConditionRow from '../../../components/segments/ConditionRow';
import type { DraftCondition } from '../../../components/segments/conditions';
import { validateFilter, filterErrorLabelKey } from '../../../components/segments/filters';
import { OPTIONS } from './fixtures';

/** A row with its own state, showing the client validation like the builder does. */
const Harness = ({ initial, onChange, readOnly }: { initial: DraftCondition; onChange?: (c: DraftCondition) => void; readOnly?: boolean }) => {
  const [condition, setCondition] = useState(initial);
  const result = validateFilter({ conditions: [condition] });
  const error = !result.ok ? t(filterErrorLabelKey(result.errors[0]), result.errors[0].params) : undefined;
  return (
    <ConditionRow
      index={0}
      condition={condition}
      options={OPTIONS}
      error={error}
      readOnly={readOnly}
      onChange={(c) => {
        setCondition(c);
        onChange?.(c);
      }}
      onRemove={() => undefined}
    />
  );
};

const renderRow = (initial: DraftCondition, extra: { onChange?: (c: DraftCondition) => void; readOnly?: boolean } = {}) =>
  render(<Harness initial={initial} {...extra} />);

/** 024 T016 (contracts/ui.md `ConditionRow`): field, comparison and a value control that fits the field. */
describe('<ConditionRow>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('groups the fields (Patient, Visits, Money, Marketing) and offers only the field’s comparisons', () => {
    renderRow({ field: 'age', operator: 'gt', value: 30 });
    const field = screen.getByRole('combobox', { name: t('segments.field') });
    const groups = within(field).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('label'))).toEqual(['patient', 'visits', 'money', 'marketing'].map((g) => t(`segments.field_groups.${g}`)));
    const operator = screen.getByRole('combobox', { name: t('segments.operator') });
    expect(within(operator).getAllByRole('option').map((o) => (o as HTMLOptionElement).value)).toEqual(['eq', 'gt', 'lt', 'gte', 'lte', 'between']);
  });

  it('enters an age as a number in years; between takes two', async () => {
    const onChange = vi.fn();
    renderRow({ field: 'age', operator: 'gt', value: 30 }, { onChange });
    expect(screen.getByText(t('segments.units.years'))).toBeInTheDocument();
    const box = screen.getByRole('spinbutton', { name: t('segments.value') });
    await userEvent.clear(box);
    await userEvent.type(box, '45');
    expect(onChange).toHaveBeenLastCalledWith({ field: 'age', operator: 'gt', value: 45 });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: t('segments.operator') }), 'between');
    expect(screen.getByRole('spinbutton', { name: t('segments.from') })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: t('segments.to') })).toBeInTheDocument();
  });

  it('shows the row’s error for an invalid value (an empty number, a reversed range)', async () => {
    renderRow({ field: 'age', operator: 'between', value: [50, 20] });
    expect(screen.getByRole('alert')).toHaveTextContent(t('segments.errors.range_order'));
    const from = screen.getByRole('spinbutton', { name: t('segments.from') });
    await userEvent.clear(from);
    await userEvent.type(from, '10');
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.clear(from);
    expect(screen.getByRole('alert')).toHaveTextContent(t('segments.errors.invalid_value'));
  });

  it('picks gender and preferred language with a segmented choice, a referral source from a list', async () => {
    const onChange = vi.fn();
    const { unmount } = renderRow({ field: 'gender', operator: 'eq', value: 'male' }, { onChange });
    await userEvent.click(screen.getByRole('radio', { name: t('segments.values.gender.female') }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'gender', operator: 'eq', value: 'female' });
    unmount();
    renderRow({ field: 'referral_source', operator: 'eq', value: 'walk_in' });
    const select = screen.getByRole('combobox', { name: t('segments.value') });
    expect(within(select).getAllByRole('option')).toHaveLength(6);
  });

  it('answers yes / no and empty / not empty with a segmented choice', async () => {
    const onChange = vi.fn();
    const { unmount } = renderRow({ field: 'marketing_opt_in', operator: 'eq', value: true }, { onChange });
    await userEvent.click(screen.getByRole('radio', { name: t('segments.values.no') }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'marketing_opt_in', operator: 'eq', value: false });
    unmount();
    renderRow({ field: 'last_visit_date', operator: 'is_null', value: true }, { onChange });
    await userEvent.click(screen.getByRole('radio', { name: t('segments.builder.not_empty') }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'last_visit_date', operator: 'is_null', value: false });
  });

  it('enters dates in a date box and days ago as a number of days', async () => {
    const onChange = vi.fn();
    const { container, unmount } = renderRow({ field: 'last_visit_date', operator: 'lt', value: '2026-03-01' }, { onChange });
    expect(container.querySelector('input[type="date"]')).toHaveValue('2026-03-01');
    unmount();
    renderRow({ field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 }, { onChange });
    expect(screen.getByRole('spinbutton', { name: t('segments.value') })).toHaveValue(180);
    expect(screen.getByText(t('segments.units.days'))).toBeInTheDocument();
  });

  it('picks a birth month by name', () => {
    renderRow({ field: 'birth_month', operator: 'eq', value: 3 });
    const select = screen.getByRole('combobox', { name: t('segments.value') });
    expect(select).toHaveValue('3');
    expect(within(select).getByRole('option', { name: 'March' })).toBeInTheDocument();
  });

  it('picks cities from the known values as removable chips (an empty list is refused)', async () => {
    const onChange = vi.fn();
    renderRow({ field: 'city', operator: 'in', value: [] }, { onChange });
    expect(screen.getByRole('alert')).toHaveTextContent(t('segments.errors.empty_list'));
    const box = screen.getByRole('combobox', { name: t('segments.value') });
    await userEvent.click(box);
    await userEvent.click(await screen.findByRole('option', { name: 'Riyadh' }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'city', operator: 'in', value: ['Riyadh'] });
    expect(screen.queryByRole('alert')).toBeNull();
    // A value typed by the user (not yet known) can be used too.
    await userEvent.type(screen.getByRole('combobox', { name: t('segments.value') }), 'Taif');
    await userEvent.click(await screen.findByRole('option', { name: t('segments.builder.use_value', { value: 'Taif' }) }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'city', operator: 'in', value: ['Riyadh', 'Taif'] });
    await userEvent.click(screen.getByRole('button', { name: t('segments.builder.remove_value', { value: 'Riyadh' }) }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'city', operator: 'in', value: ['Taif'] });
  });

  it('picks one tag for "includes" and branches by name', async () => {
    const onChange = vi.fn();
    const { unmount } = renderRow({ field: 'tags', operator: 'contains', value: '' }, { onChange });
    await userEvent.click(screen.getByRole('combobox', { name: t('segments.value') }));
    await userEvent.click(await screen.findByRole('option', { name: 'VIP' }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'tags', operator: 'contains', value: 'VIP' });
    // One value: the picker gives way to the chip.
    expect(screen.queryByRole('combobox', { name: t('segments.value') })).toBeNull();
    unmount();
    renderRow({ field: 'branch_id', operator: 'eq', value: '' }, { onChange });
    await userEvent.click(screen.getByRole('combobox', { name: t('segments.value') }));
    await userEvent.click(await screen.findByRole('option', { name: 'Main' }));
    expect(onChange).toHaveBeenLastCalledWith({ field: 'branch_id', operator: 'eq', value: OPTIONS.branches[0].id });
  });

  it('starts a field again with its first comparison and a default value', async () => {
    const onChange = vi.fn();
    renderRow({ field: 'age', operator: 'gt', value: 30 }, { onChange });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: t('segments.field') }), 'last_visit_date');
    expect(onChange).toHaveBeenLastCalledWith({ field: 'last_visit_date', operator: 'gt', value: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
  });

  it('is read-only without Segmentation Write: disabled controls, no remove', () => {
    renderRow({ field: 'city', operator: 'in', value: ['Riyadh'] }, { readOnly: true });
    expect(screen.getByRole('combobox', { name: t('segments.field') })).toBeDisabled();
    expect(screen.queryByRole('button', { name: t('segments.remove_condition') })).toBeNull();
    expect(screen.queryByRole('combobox', { name: t('segments.value') })).toBeNull();
    expect(screen.getByRole('button', { name: t('segments.builder.remove_value', { value: 'Riyadh' }) })).toBeDisabled();
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    renderRow({ field: 'gender', operator: 'eq', value: 'male' });
    await waitFor(() => expect(screen.getByRole('radio', { name: t('segments.values.gender.female') })).toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: t('segments.field') })).toHaveValue('gender');
  });
});
