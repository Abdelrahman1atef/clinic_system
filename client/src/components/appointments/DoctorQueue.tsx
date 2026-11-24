import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Megaphone } from 'lucide-react';
import type * as appointmentsApi from '../../api/appointments';
import { useFormatTime } from '../../utils/time';
import { RecordListItem, Badge, Button, SegmentedControl, cn } from '../ui';
import { VisitCategoryBadge } from '../encounters/VisitCategoryBadge';
import { rowCategoryOf } from '../encounters/visitCategory';
import { cardPatientName, groupOf, timerOf, type TodayGroup } from './todayGroups';
import { useTodayActions, type TodayAction } from './useTodayActions';
import { MoreActions } from './WaitingTable';
import { ALERTS, byTicket } from './waitingShared';

/** 067 (MVP v1.66 §8 rule 32): the doctor's three tabs and the arrival groups each holds. */
type Tab = 'waiting' | 'in_chair' | 'done';
const TABS: readonly Tab[] = ['waiting', 'in_chair', 'done'];
const TAB_GROUPS: Record<Tab, readonly TodayGroup[]> = { waiting: ['awaiting_payment', 'waiting'], in_chair: ['in_chair'], done: ['done'] };
const OPEN_GROUPS: readonly TodayGroup[] = ['awaiting_payment', 'waiting', 'in_chair'];

const tabOf = (card: appointmentsApi.TodayCard): Tab | null => {
  const group = groupOf(card.appointment.status);
  return TABS.find((tab) => TAB_GROUPS[tab].includes(group)) ?? null;
};

export interface DoctorQueueProps {
  cards: appointmentsApi.TodayCard[];
  /** The board's day (YYYY-MM-DD). */
  boardDate: string;
  /** The clock the waiting times read (ms). */
  now: number;
  /** Another day: the v1.52 past-day actions only (`useTodayActions` with `readOnly`). */
  readOnly?: boolean;
  onChanged: () => void;
  /** The patient's name opens the pre-visit panel (rule 18). */
  onOpen?: (card: appointmentsApi.TodayCard) => void;
}

/**
 * 067 (MVP v1.66 §8 rule 32; owner request 2026-11-23): the doctor's waiting room as a simple list — tabs *Waiting*, *In chair*
 * and *Done* with their counts, rows in ticket order, and one main button per row for the next step (*Call*, *Start visit*,
 * *Continue visit*, *Open visit*); every other action of the row is under *More*. No reception or payment columns.
 */
export function DoctorQueue({ cards, boardDate, now, readOnly = false, onChanged, onOpen }: DoctorQueueProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('waiting');
  const rows = useMemo(() => cards.filter((card) => tabOf(card) !== null).sort(byTicket), [cards]);
  const counts = useMemo(() => {
    const out: Record<Tab, number> = { waiting: 0, in_chair: 0, done: 0 };
    for (const card of rows) out[tabOf(card) as Tab] += 1;
    return out;
  }, [rows]);
  // Rule 33: a patient with two open arrivals today is flagged on both rows (the desk confirmed a second check-in).
  const twice = useMemo(() => {
    const seen = new Map<string, number>();
    for (const card of rows) if (OPEN_GROUPS.includes(groupOf(card.appointment.status))) seen.set(card.patient.id, (seen.get(card.patient.id) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([id]) => id));
  }, [rows]);
  const shown = rows.filter((card) => tabOf(card) === tab);

  return (
    <div className="space-y-ds-3" data-testid="doctor-queue">
      <SegmentedControl
        name="doctor_queue_tab"
        aria-label={t('doctorQueue.label')}
        value={tab}
        wrap
        options={TABS.map((value) => ({
          value,
          label: (
            <span className="inline-flex items-center gap-ds-1">
              {t(`doctorQueue.tabs.${value}`)}
              <span className="tabular-nums text-text-secondary">{counts[value]}</span>
            </span>
          ),
        }))}
        onChange={(value) => value && setTab(value)}
      />
      {shown.length === 0 ? (
        <p className="py-ds-4 text-center text-md text-text-secondary">{t(`doctorQueue.empty.${tab}`)}</p>
      ) : (
        <ul className="space-y-ds-2" aria-label={t(`doctorQueue.tabs.${tab}`)}>
          {shown.map((card) => (
            <DoctorQueueRow key={card.appointment.id} card={card} boardDate={boardDate} now={now} readOnly={readOnly} onChanged={onChanged} onOpen={onOpen} twice={twice.has(card.patient.id)} />
          ))}
        </ul>
      )}
    </div>
  );
}

interface RowProps extends Omit<DoctorQueueProps, 'cards'> {
  card: appointmentsApi.TodayCard;
  twice: boolean;
}

/** The next step of a row: *Call* a waiting patient not called yet (when the doctor may call), else the visit in its state. */
const mainActionOf = (group: TodayGroup, actions: TodayAction[], called: boolean, t: (key: string) => string): TodayAction | null => {
  const find = (key: string) => actions.find((action) => action.key === key) ?? null;
  const open = find('open_visit');
  if (group === 'waiting') {
    const call = find('call');
    if (call && !called) return { ...call, label: t('doctorQueue.call') };
    return open ? { ...open, label: t('doctorQueue.start') } : null;
  }
  if (group === 'in_chair') return open ? { ...open, label: t('doctorQueue.continue') } : null;
  if (group === 'done') return open ? { ...open, label: t('doctorQueue.open') } : null;
  return null;
};

function DoctorQueueRow({ card, boardDate, now, readOnly = false, onChanged, onOpen, twice }: RowProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { name, actions, dialogs, chips } = useTodayActions(card, { boardDate, onChanged, readOnly });
  const { appointment } = card;
  const group = groupOf(appointment.status);
  const category = rowCategoryOf(appointment.type, card.visit_category);
  const timer = timerOf(card, now);
  const calledAt = appointment.called_at ? fmt(new Date(appointment.called_at).toTimeString().slice(0, 5)) : null;
  const main = mainActionOf(group, actions, !!appointment.called_at, t);
  const more = actions.filter((action) => action.key !== main?.key);
  const MainIcon = main?.icon;

  return (
    <RecordListItem
      className={cn(
        'flex flex-wrap items-center gap-x-ds-4 gap-y-ds-2 rounded-md border border-border bg-surface p-ds-3',
        group === 'waiting' && calledAt && 'bg-warning-bg',
      )}
    >
      <span className="w-10 shrink-0 text-center text-h3 font-bold tabular-nums text-text" aria-label={t('waiting.columns.ticket')}>
        {appointment.ticket_number ?? '—'}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-ds-2">
          {onOpen ? (
            <Button data-row-details variant="ghost" size="sm" className="h-auto p-0 text-md font-semibold text-text underline-offset-2 hover:underline" onClick={() => onOpen(card)}>
              {cardPatientName(card, i18n.language)}
            </Button>
          ) : (
            <span className="text-md font-semibold text-text">{name}</span>
          )}
          <span className="flex items-center gap-ds-1 text-danger">
            {ALERTS.filter(({ key }) => card.patient.alert_flags[key]).map(({ key, icon: Icon }) => (
              <Icon key={key} className="h-4 w-4" role="img" aria-label={t(`today.alerts.${key}`)} />
            ))}
          </span>
          {card.has_intake && <CheckCircle2 className="h-4 w-4 text-success" role="img" aria-label={t('today.intake_recorded')} />}
          {category && <VisitCategoryBadge category={category} />}
          {chips.session && <Badge variant={chips.session.variant} title={chips.session.title}>{chips.session.label}</Badge>}
          {twice && (
            <Badge variant="warning" title={t('doctorQueue.twice_hint')}>
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              {t('doctorQueue.twice')}
            </Badge>
          )}
          {chips.prescription && <Badge variant={chips.prescription.variant}>{chips.prescription.label}</Badge>}
        </div>
        <div className="mt-ds-1 flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1 text-sm text-text-secondary">
          <span dir="ltr" className="tabular-nums">{card.patient.patient_number}</span>
          {timer && (
            <span className={cn('tabular-nums', timer.warning && 'font-medium text-warning-text')}>
              {timer.kind === 'in_chair' ? t('doctorQueue.in_chair_for', { count: timer.minutes }) : t('doctorQueue.waiting_for', { count: timer.minutes })}
            </span>
          )}
          {calledAt && (
            <span className="inline-flex items-center gap-ds-1 text-warning-text">
              <Megaphone className="h-3 w-3" aria-hidden="true" />
              {t('waiting.called', { time: calledAt })}
            </span>
          )}
          {group === 'awaiting_payment' && <span className="font-medium text-warning-text">{t('doctorQueue.at_desk')}</span>}
        </div>
      </div>
      <div className="flex items-center gap-ds-2">
        {main && MainIcon && (
          <Button variant={main.key === 'call' ? 'secondary' : 'primary'} isLoading={main.busy} onClick={main.run}>
            <MainIcon className="h-4 w-4" aria-hidden="true" />
            {main.label}
          </Button>
        )}
        {more.length > 0 && <MoreActions actions={more} />}
      </div>
      {dialogs}
    </RecordListItem>
  );
}

export default DoctorQueue;
