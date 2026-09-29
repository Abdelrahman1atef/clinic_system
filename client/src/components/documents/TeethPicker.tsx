import { useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Button, FormField, Toggle } from '../ui';
import PickOnChartButton from '../dental/picker/PickOnChartButton';
import { PERMANENT_TEETH, DECIDUOUS_TEETH, toothLabel, type LabelMode } from '../dental/teeth';

export interface TeethPickerProps {
  value: number[];
  onChange: (teeth: number[]) => void;
  labelMode?: LabelMode;
  name: string;
  label?: string;
  /** 016 US3: shows *Pick on chart*; the host dialog swaps its body for the picker while picking. */
  onPickOnChart?: () => void;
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

/** The picker's reading order, row by row — Shift-click ranges follow it (014 S012-1). */
const DISPLAY_ORDER = [...QUADRANTS, ...DECIDUOUS_QUADRANTS].flatMap(([, numbers]) => numbers);

export const TeethPicker = ({ value, onChange, labelMode: labelModeProp, name, label, onPickOnChart }: TeethPickerProps) => {
  // 013 B012-6: the chart's notation unless the caller says otherwise.
  const [storedMode] = useToothLabelMode();
  const labelMode = labelModeProp ?? storedMode;
  const { t } = useTranslation();
  const [showDeciduous, setShowDeciduous] = useState(false);
  const lastClicked = useRef<number | null>(null);

  const toggle = (n: number, e: MouseEvent) => {
    const set = new Set(value);
    const anchor = lastClicked.current;
    // 014 P5 (S012-1): Shift-click adds every tooth between the last one clicked and this one.
    if (e.shiftKey && anchor !== null && anchor !== n) {
      const [from, to] = [DISPLAY_ORDER.indexOf(anchor), DISPLAY_ORDER.indexOf(n)].sort((a, b) => a - b);
      DISPLAY_ORDER.slice(from, to + 1).forEach((tooth) => set.add(tooth));
    } else if (set.has(n)) set.delete(n);
    else set.add(n);
    lastClicked.current = n;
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
            onClick={(e) => toggle(n, e)}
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
        {onPickOnChart && (
          <div>
            <PickOnChartButton onClick={onPickOnChart} />
          </div>
        )}
        <Toggle checked={showDeciduous} onChange={setShowDeciduous} label={t('documents.teeth_picker.deciduous')} />
        {showDeciduous && DECIDUOUS_QUADRANTS.map(([q, nums]) => renderRow(`d-${q}`, nums))}
      </div>
    </FormField>
  );
};

TeethPicker.displayName = 'TeethPicker';
