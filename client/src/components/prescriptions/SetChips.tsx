import { useTranslation } from 'react-i18next';
import { Layers, Star, User } from 'lucide-react';
import { setName, type PrescriptionSet } from '../../api/prescription-sets';
import { Chip } from '../ui';

export interface SetChipsProps {
  /** The caller's usable sets in the visit's order (matching codes, then personal, then clinic-wide). */
  sets: readonly PrescriptionSet[];
  disabled?: boolean;
  /** The set whose draft is being made (its chip shows busy). */
  busyId?: string | null;
  /** One click: a new draft from the set (RX18). */
  onPick: (set: PrescriptionSet) => void;
}

/**
 * 053 phase 1b (MVP v1.51 §28 RX18, SC-001): the set chips above the drug picker — those naming the visit's diagnosis first (a
 * star), then the doctor's own (a person), then the clinic's. One click fills a new draft: panel → chip → *Issue and print* =
 * three clicks. Each chip names its drugs on hover and for screen readers.
 */
export function SetChips({ sets, disabled, busyId, onPick }: SetChipsProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  if (sets.length === 0) return null;
  const drugs = (set: PrescriptionSet) => set.items.map((item) => [item.generic_name, item.strength].filter(Boolean).join(' ')).join(', ');
  return (
    <section aria-label={t('prescriptions.sets.title')} data-testid="set-chips" className="space-y-ds-1">
      <h4 className="flex items-center gap-ds-1 text-sm font-semibold text-text">
        <Layers className="h-4 w-4 text-text-secondary" aria-hidden="true" />
        {t('prescriptions.sets.title')}
      </h4>
      <ul className="flex flex-wrap gap-ds-2">
        {sets.map((set) => (
          <li key={set.id}>
            <Chip
              data-matches={set.matches ? 'true' : undefined}
              pressed={busyId === set.id}
              disabled={disabled}
              title={drugs(set)}
              aria-label={t('prescriptions.sets.use', { name: setName(set, arabic), drugs: drugs(set) })}
              onClick={() => onPick(set)}
            >
              {set.matches ? (
                <Star className="h-3.5 w-3.5" aria-hidden="true" />
              ) : set.scope === 'personal' ? (
                <User className="h-3.5 w-3.5" aria-hidden="true" />
              ) : null}
              {setName(set, arabic)}
            </Chip>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default SetChips;
