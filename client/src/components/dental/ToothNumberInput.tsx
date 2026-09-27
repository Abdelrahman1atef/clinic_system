import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Input } from '../ui';
import { TEETH, parseToothLabel, toothLabel, toothNameParts, type LabelMode } from './teeth';

export interface ToothNumberInputProps {
  /** The stored §10 tooth number, or null. */
  value: number | null;
  /** Called on every keystroke with the resolved tooth (null when empty or not a tooth) and whether the
   * typed text is non-empty but invalid (the caller refuses to save then). */
  onChange: (tooth: number | null, invalid: boolean) => void;
  name?: string;
  label: string;
  error?: string;
  disabled?: boolean;
}

const labelOf = (n: number | null, mode: LabelMode) => {
  const info = n == null ? undefined : TEETH.get(n);
  return info ? toothLabel(info, mode) : '';
};

/**
 * A tooth typed in the chart's notation (013 B010-1, research R8): "24" is the upper-left first premolar in
 * FDI, a lower incisor in Universal. The hint names the tooth it resolves to before anything is saved; the
 * stored number is always the §10 one. Switching the notation re-labels the chosen tooth, never re-reads it.
 */
export default function ToothNumberInput({ value, onChange, name = 'tooth_number', label, error, disabled }: ToothNumberInputProps) {
  const { t } = useTranslation();
  const [mode] = useToothLabelMode();
  const [text, setText] = useState(() => labelOf(value, mode));
  const [touched, setTouched] = useState(false);

  // Keep the text in step with the value set from outside (a picked planned item, an edit) and with the notation.
  // Unchanged when the text already names this tooth — or, with no value, while the user is mid-way through typing.
  const [synced, setSynced] = useState({ value, mode });
  if (synced.value !== value || synced.mode !== mode) {
    setSynced({ value, mode });
    if (parseToothLabel(text, mode) !== value) setText(labelOf(value, mode));
  }

  const parsed = parseToothLabel(text, mode);
  const invalid = text.trim() !== '' && parsed == null;
  const parts = parsed != null ? toothNameParts(parsed) : null;
  const toothName = parts
    ? t('dental.tooth_name', {
        quadrant: t(`dental.filters.${parts.quadrant}`),
        kind: t(parts.primary ? `dental.tooth_kind_primary.${parts.kind}` : `dental.tooth_kind.${parts.kind}`),
      })
    : undefined;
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
      hint={toothName ?? t(`dental.tooth_input.hint_${mode}`)}
      error={error ?? invalidMessage}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        const n = parseToothLabel(next, mode);
        onChange(n, next.trim() !== '' && n == null);
      }}
      onBlur={() => setTouched(true)}
    />
  );
}
