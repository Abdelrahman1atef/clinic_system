import { Suspense, lazy, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, LayoutGrid, ListOrdered, RefreshCw, Table2, UserPlus } from 'lucide-react';
import * as waitlistApi from '../../api/waitlist';
import type { TodayCard } from '../../api/appointments';
import type { TodayBoardState } from '../appointments/useTodayBoard';
import { TodayBoard } from '../appointments/TodayBoard';
import { usePermissions } from '../../hooks/usePermissions';
import { useAuth } from '../../context/AuthContext';
import { setPreference, usePreference, type WaitingView } from '../../preferences/store';
import { useCallWatcher } from '../appointments/useCallWatcher';
// 041 (MVP v1.40 §8 rule 27): the waiting-room table. Loaded with the dashboard: a lazy table made the bundler split the
// router into a chunk of its own (+7 KB on the first download).
import { WaitingTable } from '../appointments/WaitingTable';
import { useFormatTime } from '../../utils/time';

// Only opened from *Walk-in*: its own chunk keeps the dashboard's first download inside the client budget (2026-10-24).
const WalkInCheckInDialog = lazy(() => import('../appointments/WalkInCheckInDialog'));
// 041: the payment dialog opens on demand (walk-in fee) — its own chunk keeps the first download within budget.
const PaymentDialog = lazy(() => import('../billing/PaymentDialog'));

/** 041: what the cards keep in the table view — those who have not arrived (no ticket yet) and the no-shows / cancellations. */
const CARD_GROUPS = ['not_arrived', 'closed'] as const;
/** How often the table's waiting times move (they count whole minutes). */
const TICK_MS = 30_000;
import { addDays, dateLocale, localToday } from '../../utils/date';
import { Alert, Button, Input, SegmentedControl, Skeleton, cn } from '../ui';
import { groupOf, isDoctorBoard } from '../appointments/todayGroups';
import { DoctorQueue } from '../appointments/DoctorQueue';

/**
 * Reception walk (owner request 2026-10-19): today's waiting room and the appointment waitlist were both called «قائمة
 * الانتظار» and looked unrelated. The waiting room now names itself and points at the waitlist with its count of people
 * still waiting for a slot — one click to the Waitlist tab.
 */
function WaitlistLink({ reloadKey }: { reloadKey: unknown }) {
  const { t } = useTranslation();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    waitlistApi
      .list('waiting')
      .then((rows) => !cancelled && setCount(rows.length))
      .catch(() => !cancelled && setCount(null));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);
  if (count === null) return null;
  return (
    <Link to="/waitlist" className="inline-flex items-center gap-ds-1 text-sm font-semibold text-primary hover:underline">
      <ListOrdered className="h-4 w-4" aria-hidden="true" />
      {t('dashboard.waitlist_link', { count })}
    </Link>
  );
}

const hhmm = (at: Date) => `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;

export interface WaitingListProps {
  /** The dashboard's board (`useTodayBoard`) — shared with the statistics, which reload after each good load. */
  board: TodayBoardState;
  /** A row was chosen — the dashboard opens the pre-visit panel. */
  onOpen: (card: TodayCard) => void;
  /** The day shown (`YYYY-MM-DD`) and its picker (reception notes N11/N19); without `onDateChange` there is no picker. */
  date?: string;
  onDateChange?: (date: string) => void;
}

/**
 * Reception notes N11/N19 (2026-10-21/22): a patient who opened a consultation yesterday, left and came back today must be
 * found on yesterday's list — previous / date / next / *Today*, as on the Today page. Another day is for looking up, opening and
 * closing its visits (v1.52 §8 rule 27) — nothing that checks in, calls or takes money.
 */
function DayPicker({ date, onChange }: { date: string; onChange: (date: string) => void }) {
  const { t } = useTranslation();
  const today = localToday();
  return (
    <div className="flex items-center gap-ds-1">
      <Button variant="secondary" size="sm" iconOnly aria-label={t('dashboard.waiting_list.previous_day')} onClick={() => onChange(addDays(date, -1))}>
        <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
      </Button>
      <Input
        type="date"
        name="waiting_room_date"
        dir="ltr"
        aria-label={t('dashboard.waiting_list.day')}
        value={date}
        onChange={(e) => onChange(e.target.value || today)}
      />
      <Button variant="secondary" size="sm" iconOnly aria-label={t('dashboard.waiting_list.next_day')} onClick={() => onChange(addDays(date, 1))}>
        <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
      </Button>
      {date !== today && (
        <Button variant="ghost" size="sm" onClick={() => onChange(today)}>
          {t('appointments.today')}
        </Button>
      )}
    </div>
  );
}

/**
 * 021 US16 (FR-103, FR-106, FR-107; MVP v1.16 §8 rules 18–19): the dashboard's waiting list — the Today board in one
 * column. Its title is a button that reloads the list at once (useful after the connection dropped) next to the time of
 * the last good load; a failed reload says so and keeps the last list. Rows are coloured by visit category, with the
 * legend and a label on each row (the board's own).
 */
export function WaitingList({ board, onOpen, date, onDateChange }: WaitingListProps) {
  const { t, i18n } = useTranslation();
  const { can, isProvider, canFully } = usePermissions();
  // 067 (MVP v1.66 §8 rule 32): a doctor's own board is the simple list, without the table / cards switch.
  const doctorBoard = isDoctorBoard(isProvider, canFully('appointments', 'read'));
  const otherDay = !!date && date !== localToday();
  const fmt = useFormatTime();
  const titleId = useId();
  const updatedId = useId();
  const [refreshing, setRefreshing] = useState(false);
  // 037 (MVP v1.33 §8 rule 21; reception note N14): a walk-in from the waiting room — find the patient, check in, take the fee.
  const showWalkIn = !otherDay && can('appointments', 'create');
  const [walkIn, setWalkIn] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  // 041 (MVP v1.40 §8 rule 27): the table by default, today's cards behind the switch — remembered for the user (§6 rule 9).
  const view = usePreference('waiting_view');
  const { user } = useAuth();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [board.data]);
  // 041 (rule 26): in the sound modes a call made elsewhere chimes here and reloads the board (today only).
  useCallWatcher({
    mode: otherDay ? undefined : board.data?.call_mode,
    branchId: board.data?.branch_id,
    date: board.data?.date ?? localToday(),
    userId: user?.id,
    onNewCall: () => void board.refresh(),
  });

  const updated = board.updatedAt ? fmt(hhmm(board.updatedAt)) : null;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await board.refresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section aria-labelledby={titleId} className="rounded-md border border-border bg-surface p-ds-5 shadow-xs">
      <header className="mb-ds-4 flex flex-wrap items-center justify-between gap-ds-3">
        <h2 id={titleId} className="text-h3 text-text">
          <Button
            variant="ghost"
            className="-ms-ds-2 px-ds-2 py-ds-1 text-text"
            aria-describedby={updatedId}
            title={t('dashboard.waiting_list.refresh_hint')}
            isLoading={refreshing}
            onClick={() => void refresh()}
          >
            {!refreshing && <RefreshCw className="h-4 w-4" aria-hidden="true" />}
            <span className="text-h3">{t('dashboard.waiting_list.title')}</span>
          </Button>
        </h2>
        <div className="flex flex-wrap items-center gap-ds-4">
          {showWalkIn && (
            <Button variant="secondary" size="sm" onClick={() => setWalkIn(true)}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {t('dashboard.waiting_list.walk_in')}
            </Button>
          )}
          {!doctorBoard && <SegmentedControl<WaitingView>
            name="waiting_view"
            aria-label={t('waiting.view_label')}
            size="sm"
            value={view}
            options={[
              { value: 'table', label: t('waiting.view.table'), icon: <Table2 className="h-4 w-4" aria-hidden="true" /> },
              { value: 'cards', label: t('waiting.view.cards'), icon: <LayoutGrid className="h-4 w-4" aria-hidden="true" /> },
            ]}
            onChange={(next) => next && setPreference('waiting_view', next)}
          />}
          {date && onDateChange && <DayPicker date={date} onChange={onDateChange} />}
          <WaitlistLink reloadKey={board.updatedAt?.getTime()} />
          <p id={updatedId} className={cn('text-sm text-text-secondary', !updated && 'sr-only')}>
            {updated ? t('dashboard.waiting_list.updated', { time: updated }) : t('dashboard.waiting_list.refresh_hint')}
          </p>
        </div>
      </header>

      {board.error && (
        <Alert variant="error" className="mb-ds-4">
          {board.data && updated ? t('dashboard.waiting_list.refresh_failed', { time: updated }) : board.error}
        </Alert>
      )}
      {board.data?.holiday && (
        <Alert variant="warning" className="mb-ds-4">
          {t('today.closed', { name: board.data.holiday.name })}
        </Alert>
      )}
      {otherDay && date && (
        <Alert variant="info" className="mb-ds-4">
          {t('dashboard.waiting_list.other_day', {
            date: new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
          })}
        </Alert>
      )}

      {board.loading && !board.data ? (
        <div className="space-y-ds-3">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
          <Skeleton variant="block" />
        </div>
      ) : board.data && doctorBoard ? (
        <div className="space-y-ds-5">
          <DoctorQueue cards={board.data.cards} boardDate={board.data.date} now={now} readOnly={otherDay} onChanged={() => void board.refresh()} onOpen={onOpen} />
          {board.data.cards.some((c) => (CARD_GROUPS as readonly string[]).includes(groupOf(c.appointment.status))) && (
            <TodayBoard compact readOnly={otherDay} data={board.data} groups={CARD_GROUPS} onChanged={() => void board.refresh()} onOpen={onOpen} />
          )}
        </div>
      ) : board.data && view === 'table' ? (
        <div className="space-y-ds-5">
          <WaitingTable cards={board.data.cards} boardDate={board.data.date} now={now} readOnly={otherDay} onChanged={() => void board.refresh()} onOpen={onOpen} />
          {board.data.cards.some((c) => (CARD_GROUPS as readonly string[]).includes(groupOf(c.appointment.status))) && (
            <TodayBoard compact readOnly={otherDay} data={board.data} groups={CARD_GROUPS} onChanged={() => void board.refresh()} onOpen={onOpen} />
          )}
        </div>
      ) : board.data ? (
        <TodayBoard compact readOnly={otherDay} data={board.data} onChanged={() => void board.refresh()} onOpen={onOpen} />
      ) : null}

      {walkIn && (
        <Suspense fallback={null}>
          <WalkInCheckInDialog
            open
            onClose={() => setWalkIn(false)}
            onDone={() => {
              setWalkIn(false);
              void board.refresh();
            }}
            onPay={(invoice) => setPayingId(invoice.id)}
          />
        </Suspense>
      )}
      {payingId && (
        <Suspense fallback={null}>
          <PaymentDialog
            open
            invoiceId={payingId}
            onClose={() => {
              setPayingId(null);
              void board.refresh();
            }}
          />
        </Suspense>
      )}
    </section>
  );
}

export default WaitingList;
