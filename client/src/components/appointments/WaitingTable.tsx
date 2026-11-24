import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Megaphone, MoreHorizontal } from 'lucide-react';
import type * as appointmentsApi from '../../api/appointments';
import { useFormatTime } from '../../utils/time';
import { dateLocale } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { namePair } from '../../utils/names';
import { useAuth } from '../../context/AuthContext';
import {
  Badge, Button, Modal, Popover, SegmentedControl, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, cn,
} from '../ui';
import { VisitCategoryBadge } from '../encounters/VisitCategoryBadge';
import { rowCategoryOf, typeShownBy } from '../encounters/visitCategory';
import { cardPatientName, cardProviderName, groupOf, timerOf, type TodayGroup } from './todayGroups';
import { useTodayActions, type TodayAction } from './useTodayActions';
import { ALERTS, byTicket } from './waitingShared';

/** 041 (MVP v1.40 §8 rule 27): the arrivals the table lists; *Not arrived* and *No-show / Cancelled* stay as cards. */
export const ARRIVED_GROUPS: readonly TodayGroup[] = ['awaiting_payment', 'waiting', 'in_chair', 'done'];

const FILTERS = ['all', 'awaiting_payment', 'waiting', 'in_chair', 'done'] as const;
type Filter = (typeof FILTERS)[number];
const OPEN_VISIT_GROUPS: readonly TodayGroup[] = ['awaiting_payment', 'waiting', 'in_chair'];

const inFilter = (filter: Filter, group: TodayGroup) => filter === 'all' || filter === group;

/** How many action icons a row shows before the rest go under *More* (the patient file is always an icon). */
const VISIBLE_ICONS = 3;


const STATUS_VARIANT: Record<TodayGroup, 'warning' | 'info' | 'success' | 'neutral' | 'secondary'> = {
  not_arrived: 'secondary', awaiting_payment: 'warning', waiting: 'info', in_chair: 'success', done: 'neutral', closed: 'neutral',
};


const staffLabel = (staff: appointmentsApi.StaffRef | null | undefined, language: string) => {
  if (!staff) return null;
  const name = namePair(staff.name, staff.name_ar, language).primary;
  return staff.employee_number ? `${name} · ${staff.employee_number}` : name;
};

export interface WaitingTableProps {
  cards: appointmentsApi.TodayCard[];
  /** The board's day (YYYY-MM-DD). */
  boardDate: string;
  /** The clock the waiting times read (ms). */
  now: number;
  /** Another day (reception notes N11/N19; v1.52 §8 rule 27): only the past-day actions of `useTodayActions`. */
  readOnly?: boolean;
  onChanged: () => void;
  /** The patient's name opens the pre-visit panel, as on the cards. */
  onOpen?: (card: appointmentsApi.TodayCard) => void;
}

/**
 * 041 (MVP v1.40 §8 rule 27; spec US2–US4): the day's arrivals as one table ordered by ticket — ticket, actions (icons with
 * their names; the rest under *More*), file number, patient, doctor and room, visit, arrival, waiting time, status (with *Called*),
 * payment, who checked in and — for payment readers — who took the fee. The actions are the card's (`useTodayActions`).
 */
export function WaitingTable({ cards, boardDate, now, readOnly = false, onChanged, onOpen }: WaitingTableProps) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>('all');
  const arrived = useMemo(() => cards.filter((c) => ARRIVED_GROUPS.includes(groupOf(c.appointment.status))).sort(byTicket), [cards]);
  const counts = useMemo(() => {
    const out = {} as Record<Filter, number>;
    for (const f of FILTERS) out[f] = arrived.filter((c) => inFilter(f, groupOf(c.appointment.status))).length;
    return out;
  }, [arrived]);
  const shown = arrived.filter((c) => inFilter(filter, groupOf(c.appointment.status)));
  const openByPatient = new Map<string, number>();
  for (const card of arrived) {
    if (OPEN_VISIT_GROUPS.includes(groupOf(card.appointment.status))) {
      openByPatient.set(card.patient.id, (openByPatient.get(card.patient.id) ?? 0) + 1);
    }
  }
  // Fee details travel only to payment readers (`null` for everyone else) — the column follows the answer.
  const showFee = arrived.some((c) => c.fee_payments != null);

  return (
    <div className="space-y-ds-3">
      <SegmentedControl
        name="waiting_filter"
        aria-label={t('waiting.filter_label')}
        size="sm"
        value={filter}
        wrap
        options={FILTERS.map((f) => ({
          value: f,
          label: (
            <span className="inline-flex items-center gap-ds-1">
              {t(`waiting.filters.${f}`)}
              <span className="tabular-nums">{counts[f]}</span>
            </span>
          ),
        }))}
        onChange={(value) => value && setFilter(value)}
      />
      <Table aria-label={t('waiting.table_label')}>
        <TableHead>
          <TableRow>
            <TableHeaderCell className={STICKY_FIRST}>{t('waiting.columns.ticket')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.actions')}</TableHeaderCell>
            <TableHeaderCell className="max-sm:hidden">{t('waiting.columns.file')}</TableHeaderCell>
            <TableHeaderCell className="max-sm:hidden">{t('waiting.columns.patient')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.visit_at')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.provider')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.visit')}</TableHeaderCell>
            <TableHeaderCell>{t('coverage.fields.file_type')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.opened_by')}</TableHeaderCell>
            {showFee && <TableHeaderCell>{t('waiting.columns.fee_taken_by')}</TableHeaderCell>}
            <TableHeaderCell>{t('waiting.columns.arrived')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.waiting')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.status')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.payment')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.checked_in_by')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {shown.length === 0 ? (
            <TableRow>
              <TableCell colSpan={showFee ? 15 : 14} className="text-center text-text-secondary">
                {t('waiting.empty')}
              </TableCell>
            </TableRow>
          ) : (
            shown.map((card) => (
              <WaitingRow key={card.appointment.id} card={card} boardDate={boardDate} now={now} readOnly={readOnly} onChanged={onChanged} onOpen={onOpen} showFee={showFee} duplicateArrival={(openByPatient.get(card.patient.id) ?? 0) > 1 && OPEN_VISIT_GROUPS.includes(groupOf(card.appointment.status))} />
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

// FR-025: the ticket stays in view while the rest scrolls sideways; on a narrow screen the name and file number move under it
// (their own columns hide) and the actions are the first column to scroll — pinning them too left no room for the rest.
const STICKY_FIRST = 'sticky start-0 z-10 bg-surface max-sm:w-32 max-sm:min-w-32 max-sm:max-w-32';

interface WaitingRowProps extends Omit<WaitingTableProps, 'cards'> {
  card: appointmentsApi.TodayCard;
  showFee: boolean;
  duplicateArrival: boolean;
}

function WaitingRow({ card, boardDate, now, readOnly = false, onChanged, onOpen, showFee, duplicateArrival }: WaitingRowProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { name, actions, dialogs, chips } = useTodayActions(card, { boardDate, onChanged, readOnly });
  const { appointment } = card;
  const group = groupOf(appointment.status);
  const category = rowCategoryOf(appointment.type, card.visit_category);
  const showType = !category || typeShownBy(category) !== appointment.type;
  const timer = timerOf(card, now);
  const locale = dateLocale(i18n.language);
  const dayOf = (value: Date) => value.toLocaleDateString(locale, { timeZone: card.timezone, day: 'numeric', month: 'short' });
  const timeOf = (value: Date) => fmt(new Intl.DateTimeFormat('en-GB', {
    timeZone: card.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(value));
  const openedAt = card.encounter ? new Date(card.encounter.start_time) : null;
  const arrivedAt = appointment.check_in_time ? new Date(appointment.check_in_time) : null;
  const bookedDay = new Date(`${boardDate}T00:00:00Z`);
  const calledAt = appointment.called_at ? fmt(new Date(appointment.called_at).toTimeString().slice(0, 5)) : null;
  // 049 (MVP v1.47 §8 rule 22): a fee not set says why the row offers no *Check in*.
  const payment = chips.feeMissing ?? chips.einvoiceBlocker ?? chips.checkIn ?? chips.invoice ?? chips.billing;

  // The primary actions as icons and the rest under *More*. v1.52 (clinic feedback 2026-10-30): a past day keeps the card's
  // past-day actions (`useTodayActions` with `readOnly`) — *Open visit*, *Close visit*, *Patient file* — instead of none.
  const patientFile = actions.find((a) => a.key === 'patient');
  const primary = actions.filter((a) => a.primary && a.key !== 'patient');
  const icons = primary.slice(0, VISIBLE_ICONS);
  const more = [...primary.slice(VISIBLE_ICONS), ...actions.filter((a) => !a.primary)];

  return (
    <TableRow openOnClick className={cn(group === 'waiting' && calledAt && 'bg-warning-bg')}>
      <TableCell className={STICKY_FIRST}>
        <span className="text-lg font-bold tabular-nums text-text">{appointment.ticket_number ?? '—'}</span>
        {/* Narrow screens: the name and file number ride with the ticket (their own columns are hidden). */}
        {onOpen ? (
          <div className="sm:hidden">
            <Button
              variant="ghost" size="sm" data-row-details
              aria-label={t('waiting.open_patient_details', { name })}
              className="h-auto w-full justify-start p-0 text-text"
              onClick={() => onOpen(card)}
            >
              <span className="truncate">{name}</span>
            </Button>
          </div>
        ) : (
          <span className="block truncate text-sm font-semibold text-text sm:hidden">{name}</span>
        )}
        <span dir="ltr" className="block truncate text-xs tabular-nums text-text-secondary sm:hidden">{card.patient.patient_number}</span>
        {duplicateArrival && <Badge variant="warning" title={t('doctorQueue.twice_hint')}>{t('doctorQueue.twice')}</Badge>}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-ds-1">
          {icons.map((action) => (
            <ActionIcon key={action.key} action={action} />
          ))}
          {patientFile && <ActionIcon action={patientFile} />}
          {more.length > 0 && <MoreActions actions={more} />}
        </div>
        {dialogs}
      </TableCell>
      <TableCell className="max-sm:hidden">
        <span dir="ltr" className="whitespace-nowrap tabular-nums">{card.patient.patient_number}</span>
      </TableCell>
      <TableCell className="max-sm:hidden">
        <div className="flex items-center gap-ds-2">
          {onOpen ? (
            <Button data-row-details variant="ghost" size="sm" className="h-auto whitespace-nowrap p-0 font-semibold text-text underline-offset-2 hover:underline" onClick={() => onOpen(card)}>
              {cardPatientName(card, i18n.language)}
            </Button>
          ) : (
            <span className="whitespace-nowrap font-semibold text-text">{name}</span>
          )}
          <span className="flex items-center gap-ds-1 text-danger">
            {ALERTS.filter(({ key }) => card.patient.alert_flags[key]).map(({ key, icon: Icon }) => (
              <Icon key={key} className="h-4 w-4" role="img" aria-label={t(`today.alerts.${key}`)} />
            ))}
          </span>
          {card.has_intake && <CheckCircle2 className="h-4 w-4 text-success" role="img" aria-label={t('today.intake_recorded')} />}
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">
        {openedAt && Number.isFinite(openedAt.getTime()) ? (
          <><span className="block">{dayOf(openedAt)}</span><span className="block text-sm text-text-secondary">{timeOf(openedAt)}</span></>
        ) : (
          <>
            <span className="block">{bookedDay.toLocaleDateString(locale, { timeZone: 'UTC', day: 'numeric', month: 'short' })}</span>
            <span className="block text-sm text-text-secondary">{fmt(appointment.start_time)}</span>
          </>
        )}
      </TableCell>
      <TableCell>
        <span className="whitespace-nowrap">{cardProviderName(card.provider, i18n.language)}</span>
        {card.room && <span className="block text-sm text-text-secondary">{card.room.name}</span>}
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-ds-1">
          {category && <VisitCategoryBadge category={category} />}
          {showType && <Badge variant="secondary">{t(`appointments.types.${appointment.type}`)}</Badge>}
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {card.coverage === undefined ? '—' : t(`coverage.file_type.${card.coverage?.file_type ?? 'cash'}`)}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {staffLabel(card.opened_by, i18n.language) ?? t(card.encounter ? 'waiting.opener_unknown' : 'waiting.visit_not_started')}
      </TableCell>
      {showFee && (
        <TableCell className="whitespace-nowrap">
          <FeeTakenBy payments={card.fee_payments ?? null} />
        </TableCell>
      )}
      <TableCell className="whitespace-nowrap tabular-nums">
        {arrivedAt && Number.isFinite(arrivedAt.getTime()) ? (
          <>
            <span className="block">{dayOf(arrivedAt)}</span>
            <span className="block text-sm text-text-secondary">{timeOf(arrivedAt)}</span>
          </>
        ) : (
          '—'
        )}
      </TableCell>
      <TableCell className={cn('whitespace-nowrap', timer?.warning && 'font-medium text-warning-text')}>
        {timer ? (timer.kind === 'in_chair' ? t('waiting.in_chair_for', { count: timer.minutes }) : t('waiting.minutes', { count: timer.minutes })) : '—'}
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-ds-1">
          <Badge variant={STATUS_VARIANT[group]}>{t(`appointments.statuses.${appointment.status}`)}</Badge>
          {calledAt && (
            <span className="inline-flex items-center gap-ds-1 whitespace-nowrap text-sm text-warning-text">
              <Megaphone className="h-3 w-3" aria-hidden="true" />
              {t('waiting.called', { time: calledAt })}
              {(appointment.call_count ?? 0) > 1 && <span className="tabular-nums">{t('waiting.called_times', { count: appointment.call_count })}</span>}
            </span>
          )}
          {/* 053 phase 1b (MVP v1.51 §28 RX16): the visit's prescription is issued — *Print* / *Send* are the row's actions. */}
          {chips.prescription && <Badge variant={chips.prescription.variant}>{chips.prescription.label}</Badge>}
        </div>
      </TableCell>
      <TableCell>
        <span className="flex flex-wrap items-center gap-ds-1">
          {payment ? <Badge variant={payment.variant}>{payment.label}</Badge> : chips.followUp || chips.session ? null : '—'}
          {chips.session && (
            <Badge variant={chips.session.variant} title={chips.session.title} data-testid="session-chip">
              {chips.session.label}
            </Badge>
          )}
          {chips.followUp && (
            <Badge variant={chips.followUp.variant} title={chips.followUp.title}>
              {chips.followUp.label}
            </Badge>
          )}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap">{staffLabel(card.checked_in_by, i18n.language) ?? '—'}</TableCell>
    </TableRow>
  );
}

/** An action as an icon button whose name shows on hover and keyboard focus (and is its accessible name). */
function ActionIcon({ action }: { action: TodayAction }) {
  const { label, icon: Icon, run, busy } = action;
  return (
    <span className="group relative inline-flex">
      <Button variant={action.key === 'patient' ? 'ghost' : 'secondary'} size="sm" iconOnly aria-label={label} isLoading={busy} onClick={run}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </Button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full start-1/2 z-20 mb-ds-1 -translate-x-1/2 whitespace-nowrap rounded-sm bg-text px-ds-2 py-ds-1 text-[12px] text-surface opacity-0 transition-opacity duration-fast group-focus-within:opacity-100 group-hover:opacity-100 rtl:translate-x-1/2"
      >
        {label}
      </span>
    </span>
  );
}

/** *More*: the row's remaining actions in a menu. */
export function MoreActions({ actions }: { actions: TodayAction[] }) {
  const { t } = useTranslation();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button ref={anchor} variant="ghost" size="sm" iconOnly aria-label={t('waiting.actions.more')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={t('waiting.actions.more')}>
        <div role="menu" className="flex min-w-[200px] flex-col py-ds-1">
          {actions.map(({ key, label, icon: Icon, run }) => (
            <Button
              key={key}
              variant="ghost"
              role="menuitem"
              className="w-full justify-start rounded-none text-text"
              onClick={() => {
                setOpen(false);
                run();
              }}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </Button>
          ))}
        </div>
      </Popover>
    </>
  );
}

/** *Fee taken by*: the first recorder, *+n* with every payment of the consultation fee (payment readers only). */
function FeeTakenBy({ payments }: { payments: appointmentsApi.FeePayment[] | null }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!payments || payments.length === 0) return <>—</>;
  const currency = user?.organization?.currency ?? 'SAR';
  return (
    <span className="inline-flex items-center gap-ds-1">
      <span>{staffLabel(payments[0].received_by, i18n.language) ?? '—'}</span>
      {payments.length > 1 && (
        <Button variant="ghost" size="sm" className="h-auto px-ds-1 py-0" onClick={() => setOpen(true)}>
          {`+${payments.length - 1}`}
        </Button>
      )}
      {open && (
        <Modal open onClose={() => setOpen(false)} title={t('waiting.fee_details_title')} size="sm">
          <ul className="divide-y divide-border">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-ds-2 py-ds-2">
                <span className="font-semibold tabular-nums" dir="ltr">
                  {formatMoney(p.amount, currency, i18n.language)}
                </span>
                {p.kind === 'refund' && <Badge variant="warning">{t('waiting.refund')}</Badge>}
                <span className="text-sm text-text-secondary">{t(`payment.method.${p.payment_method}`, { defaultValue: p.payment_method })}</span>
                <span className="text-sm text-text-secondary tabular-nums">{new Date(p.paid_at).toLocaleTimeString(dateLocale(i18n.language), { hour: 'numeric', minute: '2-digit' })}</span>
                <span className="text-sm">{staffLabel(p.received_by, i18n.language) ?? '—'}</span>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </span>
  );
}

export default WaitingTable;
