import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Input } from '../ui';
import { TEETH, parseToothList, toothLabel, toothNameParts, type LabelMode } from './teeth';

export interface ToothNumbersInputProps {
  /** The stored §10 tooth numbers, in the order chosen. */
  value: number[];
  /** Called on every keystroke with the teeth read so far and whether some typed part is not a tooth (the caller
   * refuses to save then). */
  onChange: (teeth: number[], invalid: boolean) => void;
  name?: string;
  label: string;
  error?: string;
  disabled?: boolean;
}

const textOf = (teeth: number[], mode: LabelMode) =>
  teeth.flatMap((n) => (TEETH.get(n) ? [toothLabel(TEETH.get(n)!, mode)] : [])).join(', ');

const sameTeeth = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * Owner 2026-10-23: the tooth field of a new procedure or planned procedure takes several teeth — typed in the
 * chart's notation and separated by commas, or picked on the chart — and each tooth is saved as its own entry.
 * One tooth reads exactly as ToothNumberInput does (its name as the hint).
 */
export default function ToothNumbersInput({ value, onChange, name = 'tooth_number', label, error, disabled }: ToothNumbersInputProps) {
  const { t } = useTranslation();
  const [mode] = useToothLabelMode();
  const [text, setText] = useState(() => textOf(value, mode));
  const [touched, setTouched] = useState(false);

  // Follow a value set from outside (the chart picker, a planned item) and the notation; leave the text alone while
  // it already reads as these teeth, so typing "14," is not rewritten under the cursor.
  const [synced, setSynced] = useState({ value, mode });
  if (!sameTeeth(synced.value, value) || synced.mode !== mode) {
    setSynced({ value, mode });
    if (!sameTeeth(parseToothList(text, mode).teeth, value)) setText(textOf(value, mode));
  }

  const { teeth, invalid } = parseToothList(text, mode);
  const parts = teeth.length === 1 ? toothNameParts(teeth[0]) : null;
  const hint =
    teeth.length > 1
      ? t('dental.tooth_input.several', { count: teeth.length })
      : parts
        ? t('dental.tooth_name', {
            quadrant: t(`dental.filters.${parts.quadrant}`),
            kind: t(parts.primary ? `dental.tooth_kind_primary.${parts.kind}` : `dental.tooth_kind.${parts.kind}`),
          })
        : t('dental.tooth_input.hint_list', { hint: t(`dental.tooth_input.hint_${mode}`) });
  const invalidMessage = touched && invalid ? t('dental.tooth_input.invalid', { notation: t(`dental.label_mode.${mode}`) }) : undefined;

  return (
    <Input
      name={name}
      dir="ltr"
      inputMode="text"
      autoComplete="off"
      label={label}
      disabled={disabled}
      value={text}
      hint={hint}
      error={error ?? invalidMessage}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        const read = parseToothList(next, mode);
        onChange(read.teeth, read.invalid);
      }}
      onBlur={() => setTouched(true)}
    />
  );
}
