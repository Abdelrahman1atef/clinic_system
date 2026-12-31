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
  Badge, Button, Modal, Popover, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, cn,
} from '../ui';
import { VisitCategoryBadge } from '../encounters/VisitCategoryBadge';
import { providerVisitCategory, rowCategoryOf, typeShownBy } from '../encounters/visitCategory';
import { usePermissions } from '../../hooks/usePermissions';
import { cardPatientName, cardProviderName, groupOf, timerOf } from './todayGroups';
import { useTodayActions, type TodayAction } from './useTodayActions';
import { WaitingFilters } from './WaitingFilters';
import { ALERTS, OPEN_ARRIVALS, WAITING_GROUPS, byTicket, type WaitingFilter } from './waitingShared';

const ROW_ACTIONS = ['call', 'open_visit', 'visit_ticket', 'close_visit', 'receipt', 'open_invoice', 'rx_print'] as const;
/** How many of the row's actions are drawn as icons before the rest go under the menu: the whole list made the column wider
 *  than the patient's, and reception's day is spent on the first few. */
const VISIBLE_ICONS = 6;

const staffLabel = (staff: appointmentsApi.StaffRef | null | undefined, language: string) => {
  if (!staff) return null;
  const name = namePair(staff.name, staff.name_ar, language).primary;
  return staff.employee_number ? `${name} · ${staff.employee_number}` : name;
};

export interface WaitingTableProps {
  cards: appointmentsApi.TodayCard[];
  filter?: WaitingFilter;
  /** The board's day (YYYY-MM-DD). */
  boardDate: string;
  clinicToday?: string;
  /** The clock the waiting times read (ms). */
  now: number;
  /** Another day (reception notes N11/N19; v1.52 §8 rule 27): only the past-day actions of `useTodayActions`. */
  readOnly?: boolean;
  onChanged: () => void;
  /** The patient's name opens the pre-visit panel, as on the cards. */
  onOpen?: (card: appointmentsApi.TodayCard) => void;
}

/**
 * 041 (MVP v1.40 §8 rule 27; spec US2–US4): the day's arrivals as one table ordered by ticket — ticket, actions, patient
 * (with their file number and the visit's own badges), visit date and time with the waiting time, doctor and room, payment
 * and the desk (who checked the patient in, and who took the fee for payment readers). The actions are the card's
 * (`useTodayActions`).
 *
 * Owner 2026-12-31: the table had twelve columns and did not fit even his 32-inch screen — the action icons alone took the
 * width of a data column, and the rest of the row ran off the edge behind a horizontal scrollbar. The icons are now one
 * primary action beside a menu holding the rest, and the columns that repeated what a neighbouring cell already said (the
 * file number beside the patient, the file type beside the payment, the two desk names) are folded into that cell. Nothing
 * is lost from the row and nothing is left off the screen.
 */
export function WaitingTable({ cards, filter, boardDate, clinicToday, now, readOnly = false, onChanged, onOpen }: WaitingTableProps) {
  const { t } = useTranslation();
  const [localFilter, setLocalFilter] = useState<WaitingFilter>('waiting');
  const selectedFilter = filter ?? localFilter;
  const arrived = useMemo(() => cards.filter((c) => WAITING_GROUPS.all.includes(groupOf(c.appointment.status))).sort(byTicket), [cards]);
  const shown = arrived.filter((c) => WAITING_GROUPS[selectedFilter].includes(groupOf(c.appointment.status)));
  const openByPatient = new Map<string, number>();
  for (const card of arrived) {
    if (OPEN_ARRIVALS.includes(groupOf(card.appointment.status))) {
      openByPatient.set(card.patient.id, (openByPatient.get(card.patient.id) ?? 0) + 1);
    }
  }
  // Fee details travel only to payment readers (`null` for everyone else) — the column follows the answer.
  const showFee = arrived.some((c) => c.fee_payments != null);

  return (
    <div className="space-y-ds-3">
      {filter === undefined && <WaitingFilters cards={arrived} value={localFilter} onChange={setLocalFilter} />}
      {clinicToday && boardDate < clinicToday && shown.some((card) => card.coverage !== undefined) && (
        <p className="text-sm text-text-secondary">{t('coverage.history.day_precision')}</p>
      )}
      <Table numbered={false} aria-label={t('waiting.table_label')}>
        <TableHead>
          <TableRow>
            <TableHeaderCell className={STICKY_FIRST}>{t('waiting.columns.ticket')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.actions')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.patient')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.visit_at')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.provider')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.payment')}</TableHeaderCell>
            <TableHeaderCell>{t('waiting.columns.desk')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {shown.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="text-center text-text-secondary">
                {t(`waiting.empty_${selectedFilter}`)}
              </TableCell>
            </TableRow>
          ) : (
            shown.map((card) => (
              <WaitingRow key={card.appointment.id} card={card} boardDate={boardDate} clinicToday={clinicToday} now={now} readOnly={readOnly} onChanged={onChanged} onOpen={onOpen} showFee={showFee} duplicateArrival={(openByPatient.get(card.patient.id) ?? 0) > 1 && OPEN_ARRIVALS.includes(groupOf(card.appointment.status))} />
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

interface WaitingRowProps extends Omit<WaitingTableProps, 'cards' | 'filter'> {
  card: appointmentsApi.TodayCard;
  showFee: boolean;
  duplicateArrival: boolean;
}

function WaitingRow({ card, boardDate, clinicToday, now, readOnly = false, onChanged, onOpen, showFee, duplicateArrival }: WaitingRowProps) {
  const { t, i18n } = useTranslation();
  const { isProvider } = usePermissions();
  const fmt = useFormatTime();
  const { name, actions, dialogs, chips } = useTodayActions(card, { boardDate, clinicToday, onChanged, readOnly, waitingRoom: true });
  const { appointment } = card;
  const group = groupOf(appointment.status);
  const category = isProvider ? providerVisitCategory(card.visit_category) : rowCategoryOf(appointment.type, card.visit_category);
  const showType = !isProvider && (!category || typeShownBy(category) !== appointment.type);
  const followUp = isProvider ? null : chips.followUp;
  const timer = timerOf(card, now);
  const locale = dateLocale(i18n.language);
  const dayOf = (value: Date) => value.toLocaleDateString(locale, { timeZone: card.timezone, day: 'numeric', month: 'short' });
  const timeOf = (value: Date) => fmt(new Intl.DateTimeFormat('en-GB', {
    timeZone: card.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(value));
  const openedAt = card.encounter ? new Date(card.encounter.start_time) : null;
  const bookedDay = new Date(`${boardDate}T00:00:00Z`);
  const calledAt = appointment.called_at ? fmt(new Date(appointment.called_at).toTimeString().slice(0, 5)) : null;
  // 049 (MVP v1.47 §8 rule 22): a fee not set says why the row offers no *Check in*.
  const payment = chips.feeMissing ?? chips.einvoiceBlocker ?? chips.checkIn ?? chips.invoice ?? chips.billing;

  // The row's actions, in the card's own order: the ones reception works with all day stay one click away, the tail of the
  // list sits under *More*. They are drawn small (28px) because this column was as wide as a data column and the table ran
  // off the screen behind it; nothing moved behind a second click that was one click before.
  const patientFile = actions.find((action) => action.key === 'patient');
  const rowActions = ROW_ACTIONS.flatMap((key) => actions.filter((action) => action.key === key));
  const extras = actions.filter((action) => action !== patientFile && !rowActions.includes(action));
  const icons = [...rowActions, ...extras.filter((action) => action.primary)].slice(0, VISIBLE_ICONS);
  const more = [...rowActions, ...extras].filter((action) => !icons.includes(action));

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
          {more.length > 0 && <MoreActions actions={more} label={t('waiting.columns.actions')} />}
        </div>
        {dialogs}
      </TableCell>
      <TableCell className="max-sm:hidden">
        <div className="flex flex-col gap-ds-1">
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
          <div className="flex flex-wrap items-center gap-ds-1 text-sm text-text-secondary">
            <span dir="ltr" className="tabular-nums">{card.patient.patient_number}</span>
            {category && <VisitCategoryBadge category={category} providerView={isProvider} />}
            {isProvider && card.visit_category === 'pending_classification' && <Badge variant="warning">{t('visitCategory.review_needed')}</Badge>}
            {isProvider && appointment.type === 'emergency' && <Badge variant="danger">{t('appointments.types.emergency')}</Badge>}
            {showType && <Badge variant="secondary">{t(`appointments.types.${appointment.type}`)}</Badge>}
            {chips.prescription && <Badge variant={chips.prescription.variant}>{chips.prescription.label}</Badge>}
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {openedAt && Number.isFinite(openedAt.getTime()) ? (
          <><span className="block">{dayOf(openedAt)}</span><span className="block text-sm text-text-secondary">{timeOf(openedAt)}</span></>
        ) : (
          <>
            <span className="block">{bookedDay.toLocaleDateString(locale, { timeZone: 'UTC', day: 'numeric', month: 'short' })}</span>
            <span className="block text-sm text-text-secondary">{fmt(appointment.start_time)}</span>
          </>
        )}
        {/* Design 2026-12-31: the elapsed wait moved out of its own column into this cell, so it carries its name - an
            unlabelled `20 د` under the time reads as part of the date. The empty case keeps the same shape: a bare dash
            where a labelled value would otherwise be reads as missing data. */}
        <div className={cn('mt-1 text-sm text-text-secondary', timer?.warning && 'font-medium text-warning-text')}>
          {t('waiting.waiting_value', { value: timer && timer.kind !== 'in_chair' ? t('waiting.minutes', { count: timer.minutes }) : '—' })}
        </div>
        {calledAt && (
          <div className="mt-1 flex items-center gap-ds-1 text-sm text-warning-text">
            <Megaphone className="h-3 w-3" aria-hidden="true" />
            {t('waiting.called', { time: calledAt })}
            {(appointment.call_count ?? 0) > 1 && <span className="tabular-nums">{t('waiting.called_times', { count: appointment.call_count })}</span>}
          </div>
        )}
      </TableCell>
      <TableCell>
        <span className="whitespace-nowrap">{cardProviderName(card.provider, i18n.language)}</span>
        {card.room && <span className="block text-sm text-text-secondary">{card.room.name}</span>}
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-ds-1">
          {payment ? <Badge variant={payment.variant}>{payment.label}</Badge> : followUp || chips.session ? null : '—'}
          {chips.session && (
            <Badge variant={chips.session.variant} title={chips.session.title} data-testid="session-chip">
              {chips.session.label}
            </Badge>
          )}
          {followUp && (
            <Badge variant={followUp.variant} title={followUp.title}>
              {followUp.label}
            </Badge>
          )}
          {card.coverage !== undefined && <Badge variant="neutral">{t(`coverage.file_type.${card.coverage?.file_type ?? 'cash'}`)}</Badge>}
        </div>
      </TableCell>
      <TableCell>
        {/* Design 2026-12-31: this is the last column, and at 1280 wide its nowrap content was cut by the table's edge -
            `سجل الحضور: ٧` ran into the frame with the digit clipped. The label and the code wrap instead of holding one
            line, so the cell fits whatever width the other six columns leave it. */}
        <div className="flex flex-col gap-ds-1 text-sm">
          <span className="flex flex-wrap items-baseline gap-x-ds-1">
            <span>{t('waiting.columns.checked_in_by')}:</span>
            <bdi className="tabular-nums">{card.checked_in_by?.employee_number || '—'}</bdi>
          </span>
          {showFee && (
            <span className="flex flex-wrap items-baseline gap-x-ds-1">
              <span>{t('waiting.columns.fee_taken_by')}:</span>
              <FeeTakenBy payments={card.fee_payments ?? null} />
            </span>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

/** An action as an icon button whose name shows on hover and keyboard focus (and is its accessible name). */
function ActionIcon({ action }: { action: TodayAction }) {
  const { label, icon: Icon, run, busy } = action;
  return (
    <span className="group relative inline-flex">
      <Button variant={action.key === 'patient' ? 'ghost' : 'secondary'} size="sm" iconOnly aria-label={label} isLoading={busy} onClick={run} className="h-7 w-7">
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

/** The row's remaining actions in a menu, under the name of what it holds (`Actions` on the waiting table, *More* elsewhere). */
export function MoreActions({ actions, label }: { actions: TodayAction[]; label?: string }) {
  const { t } = useTranslation();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const name = label ?? t('waiting.actions.more');
  return (
    <>
      <Button ref={anchor} variant="secondary" size="sm" iconOnly aria-label={name} title={name} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={name}>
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
      <bdi>{payments[0].received_by?.employee_number || '—'}</bdi>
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
