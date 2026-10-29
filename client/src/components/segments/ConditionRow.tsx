import { useTranslation } from 'react-i18next';
import { Trash2, X } from 'lucide-react';
import type * as segmentsApi from '../../api/segments';
import { foldSearchText } from '../../utils/arabic';
import { COUNTRIES, countryName } from '../../utils/countries';
import { Button, Chip, Combobox, Input, SegmentedControl, Select, cn } from '../ui';
import { SEGMENT_FIELDS, type SegmentField, type SegmentOperator, type SegmentScalar } from './filters';
import { FIELD_GROUPS, FIELD_GROUP_NAMES, unitOf, withField, withOperator, type DraftCondition } from './conditions';
import { monthName, valueLabel } from './describe';
import { useCurrency } from '../../hooks/useCurrency';

/**
 * 024 contracts/ui.md `ConditionRow`: one condition of the segment builder — the field (grouped: Patient, Visits, Money,
 * Marketing), the comparisons that field takes, and a value control that fits it: a segmented choice for a short list
 * or yes / no, a drop-down for a longer one, a number box with its unit, a date box, two of them for *between*, and for
 * text values (cities, countries, nationalities, branches, tags) the organisation's known values to pick from — removable
 * chips, typing allowed where free text makes sense. Invalid values show the row's error and nothing is sent.
 */

export interface ConditionRowProps {
  index: number;
  condition: DraftCondition;
  options: segmentsApi.Options | null;
  /** The row's client (or server) validation message. */
  error?: string;
  readOnly?: boolean;
  onChange: (condition: DraftCondition) => void;
  onRemove: () => void;
}

interface Suggestion {
  value: string;
  label: string;
}

const MAX_SUGGESTIONS = 20;

/** The control's accessible name and id prefix for this row. */
const nameOf = (index: number, part: string) => `condition-${index}-${part}`;

const numberOf = (raw: string): number | '' => (raw.trim() === '' ? '' : Number(raw));

interface ValuePickerProps {
  name: string;
  label: string;
  values: SegmentScalar[];
  multiple: boolean;
  suggestions: Suggestion[];
  /** Typed text may be used as a value (cities, countries, tags); otherwise only a suggestion. */
  allowFree: boolean;
  labelOf: (value: SegmentScalar) => string;
  invalid: boolean;
  readOnly?: boolean;
  onChange: (values: SegmentScalar[]) => void;
}

/** Known values to pick from (`Combobox`) and the chosen ones as removable `Chip`s. */
function ValuePicker({ name, label, values, multiple, suggestions, allowFree, labelOf, invalid, readOnly, onChange }: ValuePickerProps) {
  const { t } = useTranslation();
  const chosen = new Set(values.map((v) => String(v).toLowerCase()));
  const add = (value: string) => {
    const v = value.trim();
    if (!v || chosen.has(v.toLowerCase())) return;
    onChange(multiple ? [...values, v] : [v]);
  };
  const load = async (query: string) => {
    const needle = foldSearchText(query);
    return suggestions
      .filter((s) => !chosen.has(s.value.toLowerCase()))
      .filter((s) => !needle || foldSearchText(s.label).includes(needle) || foldSearchText(s.value).includes(needle))
      .slice(0, MAX_SUGGESTIONS);
  };
  return (
    <div className={cn('flex min-w-0 flex-col gap-ds-2', invalid && 'rounded-sm ring-1 ring-danger')} data-testid={name}>
      {values.length > 0 && (
        <div className="flex flex-wrap gap-ds-1">
          {values.map((value) => (
            <Chip
              key={String(value)}
              pressed
              disabled={readOnly}
              aria-label={t('segments.builder.remove_value', { value: labelOf(value) })}
              onClick={() => onChange(values.filter((v) => v !== value))}
            >
              <span dir="auto">{labelOf(value)}</span>
              {!readOnly && <X className="h-3 w-3" aria-hidden="true" />}
            </Chip>
          ))}
        </div>
      )}
      {!readOnly && (multiple || values.length === 0) && (
        <Combobox<Suggestion>
          name={name}
          label={label}
          labelHidden
          placeholder={t('segments.builder.value_placeholder')}
          minChars={0}
          loadOptions={load}
          getKey={(s) => s.value}
          renderOption={(s) => <span dir="auto">{s.label}</span>}
          onSelect={(s) => add(s.value)}
          footer={allowFree ? (query) => (chosen.has(query.trim().toLowerCase()) ? null : { label: t('segments.builder.use_value', { value: query.trim() }), onSelect: () => add(query) }) : undefined}
          emptyLabel={t('segments.builder.no_known_values')}
        />
      )}
    </div>
  );
}

export default function ConditionRow({ index, condition, options, error, readOnly, onChange, onRemove }: ConditionRowProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const language = i18n.language;
  const { field, operator, value } = condition;
  const rule = SEGMENT_FIELDS[field];
  const invalid = !!error;
  const unit = unitOf(field, operator);
  const errorId = nameOf(index, 'error');
  const lookups = { branches: options?.branches, moneyDigits: units.digits };
  const labelOf = (v: SegmentScalar) => valueLabel(field, v, t, language, lookups);

  const fieldOptions = FIELD_GROUP_NAMES.flatMap((group) =>
    FIELD_GROUPS[group].map((f) => ({ value: f, label: t(`segments.fields.${f}`), group: t(`segments.field_groups.${group}`) }))
  );
  const operatorLabel = (op: SegmentOperator) =>
    rule.kind === 'date' && (op === 'gt' || op === 'lt' || op === 'between') ? t(`segments.date_operators.${op}`) : t(`segments.operators.${op}`);

  const suggestionsFor = (f: SegmentField): Suggestion[] => {
    switch (f) {
      case 'city':
        return (options?.cities ?? []).map((v) => ({ value: v, label: v }));
      case 'country':
        return (options?.countries ?? []).map((v) => ({ value: v, label: v }));
      case 'tags':
        return (options?.tags ?? []).map((v) => ({ value: v, label: v }));
      case 'nationality': {
        const known = options?.nationalities ?? [];
        const rest = COUNTRIES.map((c) => c.code).filter((code) => !known.includes(code));
        return [...known, ...rest].map((code) => ({ value: code, label: countryName(code, language.startsWith('ar')) }));
      }
      case 'branch_id':
        return (options?.branches ?? []).map((b) => ({ value: b.id, label: labelOf(b.id) }));
      case 'birth_month':
        return Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthName(i + 1, language) }));
      default:
        return (rule.values ?? []).map((v) => ({ value: v, label: labelOf(v) }));
    }
  };

  const numberInput = (part: string, current: unknown, set: (v: number | '') => void, ariaLabel: string) => (
    <Input
      type="number"
      name={nameOf(index, part)}
      aria-label={ariaLabel}
      dir="ltr"
      inputMode={rule.kind === 'money' ? 'decimal' : 'numeric'}
      step={rule.kind === 'money' ? units.step : '1'}
      min={unit === 'days' ? 1 : (rule.min ?? 0)}
      max={unit === 'days' ? 3650 : rule.max}
      value={current === '' || current === undefined || current === null ? '' : String(current)}
      disabled={readOnly}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? errorId : undefined}
      onChange={(e) => set(numberOf(e.target.value))}
      className="w-32"
    />
  );

  const dateInput = (part: string, current: unknown, set: (v: string) => void, ariaLabel: string) => (
    <Input
      type="date"
      name={nameOf(index, part)}
      aria-label={ariaLabel}
      dir="ltr"
      value={typeof current === 'string' ? current : ''}
      disabled={readOnly}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? errorId : undefined}
      onChange={(e) => set(e.target.value)}
      className="w-44"
    />
  );

  const pair = (Array.isArray(value) ? value : ['', '']) as unknown[];
  const setPair = (i: 0 | 1, v: unknown) => onChange({ ...condition, value: i === 0 ? [v, pair[1]] : [pair[0], v] });
  const unitText = unit ? <span className="text-sm text-text-secondary">{t(`segments.units.${unit}`)}</span> : null;
  const valueAria = t('segments.value');

  const control = (() => {
    if (operator === 'is_null') {
      return (
        <SegmentedControl<'true' | 'false'>
          name={nameOf(index, 'value')}
          aria-label={valueAria}
          disabled={readOnly}
          value={value === false ? 'false' : 'true'}
          onChange={(v) => onChange({ ...condition, value: v === 'true' })}
          options={[
            { value: 'true', label: t('segments.builder.empty') },
            { value: 'false', label: t('segments.builder.not_empty') },
          ]}
        />
      );
    }
    if (operator === 'more_than_days_ago' || operator === 'within_days') {
      return (
        <div className="flex items-center gap-ds-2">
          {numberInput('value', value, (v) => onChange({ ...condition, value: v }), valueAria)}
          {unitText}
        </div>
      );
    }
    if (operator === 'between') {
      const control2 = rule.kind === 'date' ? dateInput : numberInput;
      return (
        <div className="flex flex-wrap items-center gap-ds-2">
          {control2('from', pair[0], (v) => setPair(0, v), t('segments.from'))}
          <span className="text-sm text-text-secondary">{t('segments.builder.and')}</span>
          {control2('to', pair[1], (v) => setPair(1, v), t('segments.to'))}
          {unitText}
        </div>
      );
    }
    const list = operator === 'in';
    switch (rule.kind) {
      case 'bool':
        return (
          <SegmentedControl<'true' | 'false'>
            name={nameOf(index, 'value')}
            aria-label={valueAria}
            disabled={readOnly}
            value={value === false ? 'false' : 'true'}
            onChange={(v) => onChange({ ...condition, value: v === 'true' })}
            options={[
              { value: 'true', label: t('segments.values.yes') },
              { value: 'false', label: t('segments.values.no') },
            ]}
          />
        );
      case 'enum':
        if (!list && (rule.values?.length ?? 0) <= 3) {
          return (
            <SegmentedControl
              name={nameOf(index, 'value')}
              aria-label={valueAria}
              disabled={readOnly}
              value={typeof value === 'string' ? value : null}
              onChange={(v) => onChange({ ...condition, value: v ?? '' })}
              options={(rule.values ?? []).map((v) => ({ value: v, label: labelOf(v) }))}
            />
          );
        }
        if (!list) {
          return (
            <Select
              name={nameOf(index, 'value')}
              aria-label={valueAria}
              disabled={readOnly}
              value={typeof value === 'string' ? value : ''}
              onChange={(e) => onChange({ ...condition, value: e.target.value })}
              options={(rule.values ?? []).map((v) => ({ value: v, label: labelOf(v) }))}
            />
          );
        }
        break;
      case 'int':
      case 'money':
        if (field === 'birth_month' && !list) {
          return (
            <Select
              name={nameOf(index, 'value')}
              aria-label={valueAria}
              disabled={readOnly}
              value={String(value ?? '')}
              onChange={(e) => onChange({ ...condition, value: Number(e.target.value) })}
              options={suggestionsFor('birth_month')}
            />
          );
        }
        if (!list) {
          return (
            <div className="flex items-center gap-ds-2">
              {numberInput('value', value, (v) => onChange({ ...condition, value: v }), valueAria)}
              {unitText}
            </div>
          );
        }
        break;
      case 'date':
        return dateInput('value', value, (v) => onChange({ ...condition, value: v }), valueAria);
      default:
        break;
    }
    // Text values, nationalities, branches, tags — and every `in` list: known values as chips.
    const values = (Array.isArray(value) ? value : value === '' || value === undefined || value === null ? [] : [value]) as SegmentScalar[];
    const numeric = rule.kind === 'int';
    return (
      <ValuePicker
        name={nameOf(index, 'value')}
        label={valueAria}
        values={values}
        multiple={list}
        suggestions={suggestionsFor(field)}
        allowFree={rule.kind === 'text' || rule.kind === 'tag'}
        labelOf={(v) => labelOf(numeric ? Number(v) : v)}
        invalid={invalid}
        readOnly={readOnly}
        onChange={(next) => {
          const typed = numeric ? next.map((v) => Number(v)) : next;
          onChange({ ...condition, value: list ? typed : (typed[0] ?? '') });
        }}
      />
    );
  })();

  return (
    <div className="rounded-md border border-border bg-surface p-ds-3" data-testid={`condition-${index}`}>
      <div className="flex flex-wrap items-start gap-ds-2">
        <div className="w-56">
          <Select
            name={nameOf(index, 'field')}
            aria-label={t('segments.field')}
            disabled={readOnly}
            value={field}
            onChange={(e) => onChange(withField(e.target.value as SegmentField))}
            options={fieldOptions}
          />
        </div>
        <div className="w-48">
          <Select
            name={nameOf(index, 'operator')}
            aria-label={t('segments.operator')}
            disabled={readOnly || rule.operators.length === 1}
            value={operator}
            onChange={(e) => onChange(withOperator(condition, e.target.value as SegmentOperator))}
            options={rule.operators.map((op) => ({ value: op, label: operatorLabel(op) }))}
          />
        </div>
        <div className="min-w-0 flex-1">{control}</div>
        {!readOnly && (
          <Button variant="ghost" size="sm" iconOnly aria-label={t('segments.remove_condition')} onClick={onRemove}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-ds-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
