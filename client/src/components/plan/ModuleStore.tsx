import { useTranslation } from 'react-i18next';
import type { StoreEntry } from '../../api/plan';
import { Badge } from '../ui';
import { groupByState, STATE_BADGE, STORE_STATES, withheldReasonKey } from './store';

/**
 * 079 WP-24 T140-01 (G74, LIFE-02): the modules the clinic's store answers for, grouped by the state the server gave them.
 *
 * Nothing here offers a purchase: the checkout is T141's and this slice has none, so a state that could be bought still shows only its state. A `withheld`
 * module carries the reason the resolver gave, and a `dependent` one names the prerequisite - the two things that would otherwise read as a broken feature.
 */
export function ModuleStore({ entries }: { entries: readonly StoreEntry[] }) {
  const { t } = useTranslation();
  const groups = groupByState(entries);
  const shown = STORE_STATES.filter((state) => groups[state].length > 0);
  if (shown.length === 0) return null;

  return (
    <div className="flex flex-col gap-ds-5">
      {shown.map((state) => (
        <section key={state} data-testid={`store-group-${state}`}>
          <h3 className="mb-ds-2 flex items-center gap-ds-2 text-md font-semibold text-text">
            {t(`planStore.state_${state}`)}
            <Badge variant={STATE_BADGE[state]}>{groups[state].length}</Badge>
          </h3>
          <ul className="flex flex-col gap-ds-2">
            {groups[state].map((entry) => {
              const reason = withheldReasonKey(entry);
              return (
                <li key={entry.key} data-testid={`store-${entry.key}`}>
                  <span className="font-medium text-text">{t(entry.name_key)}</span>
                  {entry.state === 'dependent' && entry.missing_prerequisite && (
                    <span className="block text-sm text-text-secondary">
                      {t('planStore.requires', { module: t(`modules.${entry.missing_prerequisite}.name`) })}
                    </span>
                  )}
                  {reason && <span className="block text-sm text-text-secondary">{t(reason)}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export default ModuleStore;
