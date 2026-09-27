import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Button, FormField, Toggle } from '../ui';
import { PERMANENT_TEETH, DECIDUOUS_TEETH, toothLabel, type LabelMode } from '../dental/teeth';

export interface TeethPickerProps {
  value: number[];
  onChange: (teeth: number[]) => void;
  labelMode?: LabelMode;
  name: string;
  label?: string;
}

/** Contract: contracts/ui.md § TeethPicker — quadrant rows of toggle buttons + a deciduous reveal. */
const QUADRANTS: readonly [string, number[]][] = [
  ['ur', [8, 7, 6, 5, 4, 3, 2, 1]],
  ['ul', [9, 10, 11, 12, 13, 14, 15, 16]],
  ['ll', [24, 23, 22, 21, 20, 19, 18, 17]],
  ['lr', [25, 26, 27, 28, 29, 30, 31, 32]],
];

const DECIDUOUS_QUADRANTS: readonly [string, number[]][] = [
  ['ur', [55, 54, 53, 52, 51]],
  ['ul', [61, 62, 63, 64, 65]],
  ['ll', [75, 74, 73, 72, 71]],
  ['lr', [81, 82, 83, 84, 85]],
];

const toothByNumber = new Map([...PERMANENT_TEETH, ...DECIDUOUS_TEETH].map((t) => [t.number, t]));

export const TeethPicker = ({ value, onChange, labelMode: labelModeProp, name, label }: TeethPickerProps) => {
  // 013 B012-6: the chart's notation unless the caller says otherwise.
  const [storedMode] = useToothLabelMode();
  const labelMode = labelModeProp ?? storedMode;
  const { t } = useTranslation();
  const [showDeciduous, setShowDeciduous] = useState(false);

  const toggle = (n: number) => {
    const set = new Set(value);
    if (set.has(n)) set.delete(n);
    else set.add(n);
    onChange([...set].sort((a, b) => a - b));
  };

  const renderRow = (quadrant: string, numbers: number[]) => (
    <div key={quadrant} className="flex gap-ds-1">
      {numbers.map((n) => {
        const info = toothByNumber.get(n);
        const pressed = value.includes(n);
        return (
          <Button
            key={n}
            type="button"
            size="sm"
            variant={pressed ? 'primary' : 'secondary'}
            aria-pressed={pressed}
            onClick={() => toggle(n)}
          >
            {info ? toothLabel(info, labelMode) : n}
          </Button>
        );
      })}
    </div>
  );

  return (
    <FormField htmlFor={name} label={label}>
      <div dir="ltr" className="flex flex-col gap-ds-2" id={name}>
        {QUADRANTS.map(([q, nums]) => renderRow(q, nums))}
        <Toggle checked={showDeciduous} onChange={setShowDeciduous} label={t('documents.teeth_picker.deciduous')} />
        {showDeciduous && DECIDUOUS_QUADRANTS.map(([q, nums]) => renderRow(`d-${q}`, nums))}
      </div>
    </FormField>
  );
};

TeethPicker.displayName = 'TeethPicker';
