import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronDown } from 'lucide-react';
import type { TodayCard as TodayCardData, TodayData } from '../../api/appointments';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, EmptyState, cn } from '../ui';
import { providerVisitCategory, rowCategoryOf } from '../encounters/visitCategory';
import { VisitCategoryLegend } from '../encounters/VisitCategoryBadge';
import { TodayCard } from './TodayCard';
import { TODAY_GROUPS, cardPatientName, cardProviderName, groupOf, isDoctorBoard, type TodayGroup } from './todayGroups';

export interface TodayBoardProps {
  data: TodayData;
  /** After a card action: the owner reloads the board. */
  onChanged: () => void;
  /** Opens a card's appointment (the Today page: the appointment dialog; the dashboard: the pre-visit panel). */
  onOpen?: (card: TodayCardData) => void;
  /** One list without provider columns — the dashboard's waiting list (US16). */
  compact?: boolean;
  sharedWaitingView?: boolean;
  /** Reception notes N11/N19: another day picked on the dashboard — the cards are shown without actions that change anything. */
  readOnly?: boolean;
  /** 041 (MVP v1.40 §8 rule 27): only these groups (the waiting-room table lists the arrivals; the cards keep the rest). */
  groups?: readonly TodayGroup[];
}

/** The groups shown open; `closed` (no-show / cancelled) is folded behind a button. */
const OPEN_GROUPS = TODAY_GROUPS.filter((g) => g !== 'closed');

/**
 * 039 (MVP v1.35 §8 rule 22): *At the desk — awaiting payment* is a short stop, listed only while someone is in it — a clinic that
 * does not collect before the waiting room never sees an empty group.
 */
const shownWhenEmpty = (group: TodayGroup) => group !== 'awaiting_payment';

/** How often the timers move (they count whole minutes). */
const TICK_MS = 30_000;

interface GroupListProps {
  sharedWaitingView?: boolean;
  cards: TodayCardData[];
  boardDate: string;
  clinicToday?: string;
  now: number;
  showProvider: boolean;
  onChanged: () => void;
  onOpen?: (card: TodayCardData) => void;
  readOnly?: boolean;
  groups?: readonly TodayGroup[];
}

/** The open groups and the folded no-show / cancelled one, for one provider or for the whole board. */
function GroupList({ cards, boardDate, clinicToday, now, showProvider, onChanged, onOpen, readOnly, groups = TODAY_GROUPS, sharedWaitingView = false }: GroupListProps) {
  const { t } = useTranslation();
  const { isProvider, canFully } = usePermissions();
  const [unfolded, setUnfolded] = useState(false);
  const [doneUnfolded, setDoneUnfolded] = useState(false);
  const foldId = useId();
  const doneFoldId = useId();
  const presentedGroup = (card: TodayCardData) =>
    sharedWaitingView && card.appointment.status === 'in_progress' ? 'waiting' : groupOf(card.appointment.status);
  const byGroup = (group: TodayGroup) => cards.filter((card) => presentedGroup(card) === group);
  const closed = groups.includes('closed') ? byGroup('closed') : [];
  // 051 (MVP v1.49 §8 rule 18): the doctor's board keeps *Done* behind *Show closed visits (n)*, as it keeps no-shows.
  const foldDone = !sharedWaitingView && isDoctorBoard(isProvider, canFully('appointments', 'read')) && groups.includes('done');
  const done = foldDone ? byGroup('done') : [];
  const renderCards = (list: TodayCardData[]) => (
    <div className="space-y-ds-2">
      {list.map((card) => (
        <TodayCard key={card.appointment.id} card={card} boardDate={boardDate} clinicToday={clinicToday} now={now} showProvider={showProvider} onChanged={onChanged} onOpen={onOpen} readOnly={readOnly} waitingRoom={sharedWaitingView} />
      ))}
    </div>
  );

  return (
    <div className="space-y-ds-4">
      {OPEN_GROUPS.filter((group) => groups.includes(group) && !(foldDone && group === 'done') && !(sharedWaitingView && group === 'in_chair')).map((group) => {
        const list = byGroup(group);
        if (list.length === 0 && !shownWhenEmpty(group)) return null;
        return (
          <div key={group} role="group" aria-label={t(`today.groups.${group}`)} className="space-y-ds-2">
            <h3 className="flex items-center justify-between text-sm font-semibold text-text-secondary">
              <span>{t(`today.groups.${group}`)}</span>
              <span className="tabular-nums">{list.length}</span>
            </h3>
            {list.length === 0 ? <p className="text-sm text-text-faint">{t('today.none')}</p> : renderCards(list)}
          </div>
        );
      })}
      {done.length > 0 && (
        <div className="space-y-ds-2">
          <Button variant="ghost" size="sm" aria-expanded={doneUnfolded} aria-controls={doneFoldId} onClick={() => setDoneUnfolded((v) => !v)}>
            <ChevronDown className={cn('h-4 w-4 transition-transform', doneUnfolded && 'rotate-180')} aria-hidden="true" />
            {t('today.closed_visits_toggle', { count: done.length })}
          </Button>
          {doneUnfolded && (
            <div id={doneFoldId} role="group" aria-label={t('today.groups.done')}>
              {renderCards(done)}
            </div>
          )}
        </div>
      )}
      {closed.length > 0 && (
        <div className="space-y-ds-2">
          <Button variant="ghost" size="sm" aria-expanded={unfolded} aria-controls={foldId} onClick={() => setUnfolded((v) => !v)}>
            <ChevronDown className={cn('h-4 w-4 transition-transform', unfolded && 'rotate-180')} aria-hidden="true" />
            {t('today.closed_toggle', { count: closed.length })}
          </Button>
          {unfolded && (
            <div id={foldId} role="group" aria-label={t('today.groups.closed')}>
              {renderCards(closed)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 021 ui §4 (FR-017–FR-019, MVP v1.16 §8 rule 18): the Today board — a column per provider holding the groups *Not
 * arrived*, *At the desk — awaiting payment* (039), *Waiting*, *In chair*, *Done* and the folded *No-show / cancelled*; on a narrow screen (or `compact`) one list
 * with the provider named on each card. The timers move every 30 s; a card that changed group is announced politely.
 * Presentational: the owner loads and refreshes the data (`useTodayBoard`).
 */
export function TodayBoard({ data, onChanged, onOpen, compact = false, readOnly = false, groups = TODAY_GROUPS, sharedWaitingView = false }: TodayBoardProps) {
  const { isProvider } = usePermissions();
  const { t, i18n } = useTranslation();
  const wide = useMediaQuery('(min-width: 768px)');
  const stacked = compact || !wide;
  const [now, setNow] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState('');
  const previous = useRef<Map<string, TodayGroup> | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // Each new answer: restart the clock and announce the cards that moved to another group.
  useEffect(() => {
    setNow(Date.now());
    const current = new Map(data.cards.map((c) => [c.appointment.id, groupOf(c.appointment.status)]));
    const before = previous.current;
    previous.current = current;
    if (!before) return;
    const moved = data.cards.filter((c) => before.has(c.appointment.id) && before.get(c.appointment.id) !== current.get(c.appointment.id));
    if (moved.length === 0) return;
    setAnnouncement(
      moved.map((c) => t('today.moved', {
        name: cardPatientName(c, i18n.language),
        group: t(sharedWaitingView && c.appointment.status === 'in_progress' ? 'appointments.statuses.in_progress' : `today.groups.${groupOf(c.appointment.status)}`),
      })).join(' ')
    );
    // Announce on new data only — not when the language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Columns follow the board's provider list, then anyone else with a card; only providers with cards get one.
  const columns = useMemo(() => {
    const order = new Map(data.providers.map((p, i) => [p.id, i]));
    const providers = new Map<string, TodayCardData['provider']>();
    for (const card of data.cards) if (!providers.has(card.provider.id)) providers.set(card.provider.id, card.provider);
    return [...providers.values()].sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER));
  }, [data]);

  // 021 US16 (FR-107): rows are coloured by visit category — the key to the colours goes with them.
  const coloured = data.cards.some((c) => (isProvider ? providerVisitCategory(c.visit_category) : rowCategoryOf(c.appointment.type, c.visit_category)) !== null);

  return (
    <div data-testid="today-board" data-layout={stacked ? 'stacked' : 'columns'}>
      <p className="sr-only" aria-live="polite">{announcement}</p>
      {coloured && <VisitCategoryLegend className="mb-ds-3" providerView={isProvider} />}
      {data.cards.length === 0 ? (
        <EmptyState icon={<CalendarDays />} title={t('today.empty')} className="py-ds-6" />
      ) : stacked ? (
        <GroupList cards={data.cards} boardDate={data.date} clinicToday={data.today} now={now} showProvider sharedWaitingView={sharedWaitingView} onChanged={onChanged} onOpen={onOpen} readOnly={readOnly} groups={groups} />
      ) : (
        <div className="grid grid-cols-2 gap-ds-4 xl:grid-cols-3">
          {columns.map((provider) => (
            <ProviderColumn key={provider.id} provider={provider} cards={data.cards.filter((c) => c.provider.id === provider.id)} boardDate={data.date} clinicToday={data.today} now={now} onChanged={onChanged} onOpen={onOpen} readOnly={readOnly} groups={groups} />
          ))}
        </div>
      )}
    </div>
  );
}

interface ProviderColumnProps extends Omit<GroupListProps, 'showProvider'> {
  provider: TodayCardData['provider'];
}

function ProviderColumn({ provider, cards, ...rest }: ProviderColumnProps) {
  const { i18n } = useTranslation();
  const nameId = useId();
  return (
    <section aria-labelledby={nameId} className="min-w-0 rounded-md border border-border bg-surface-subtle p-ds-3">
      <h2 className="mb-ds-3 flex items-center justify-between text-md font-semibold text-text">
        <span id={nameId} className="truncate">{cardProviderName(provider, i18n.language)}</span>
        <span className="text-sm tabular-nums text-text-secondary">{cards.length}</span>
      </h2>
      <GroupList cards={cards} showProvider={false} {...rest} />
    </section>
  );
}

export default TodayBoard;
