import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, HeartPulse, Megaphone, Pill, ShieldAlert, UserX } from 'lucide-react';
import type * as appointmentsApi from '../../api/appointments';
import { useFormatTime } from '../../utils/time';
import { Badge, Button, cn } from '../ui';
import { CATEGORY_TONE, providerVisitCategory, rowCategoryOf, typeShownBy } from '../encounters/visitCategory';
import { usePermissions } from '../../hooks/usePermissions';
import { VisitCategoryBadge } from '../encounters/VisitCategoryBadge';
import { invoicePath } from '../billing/status';
import { cardProviderName, timerOf } from './todayGroups';
import { IncompleteBadge } from '../patients/IncompleteBadge';
import { useTodayActions } from './useTodayActions';

export interface TodayCardProps {
  card: appointmentsApi.TodayCard;
  /** The board's day (YYYY-MM-DD): check-in and the desk's intake are for today's appointments only. */
  boardDate: string;
  clinicToday?: string;
  /** The clock the timers read (ms). */
  now: number;
  /** Name the provider on the card — when no column names them (stacked and compact layouts). */
  showProvider?: boolean;
  /** After an action changed the appointment: the board reloads at once. */
  onChanged: () => void;
  /** Opens the appointment (the Today page: the appointment dialog). */
  onOpen?: (card: appointmentsApi.TodayCard) => void;
  /**
   * Reception notes N11/N19: another day on the dashboard's waiting room is for looking up — no check-in, intake, no-show,
   * visit start, payment, invoice or booking from it; opening the visit, the invoice or the patient file stays, and (v1.52 §8
   * rule 27) so does *Close visit* of a visit left open that day.
   */
  readOnly?: boolean;
  waitingRoom?: boolean;
}

const ALERTS = [
  { key: 'allergies', icon: ShieldAlert },
  { key: 'chronic', icon: HeartPulse },
  { key: 'medications', icon: Pill },
  { key: 'no_show', icon: UserX },
] as const;

/**
 * 021 ui §4 (FR-018): one appointment on the Today board — time, patient, alert icons, room, type, intake tick and the
 * running time — with the actions the user may take on it (041: decided by `useTodayActions`, shared with the waiting-room
 * table). The API enforces every rule again (§20).
 * 021 US16 (FR-107): coloured by visit category, which it also names (the type badge only when it says more).
 * 041 (MVP v1.40 §8 rules 24, 26): the ticket and *Called hh:mm*.
 */
export function TodayCard({ card, boardDate, clinicToday, now, showProvider = false, onChanged, onOpen, readOnly = false, waitingRoom = false }: TodayCardProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const navigate = useNavigate();
  const { isProvider } = usePermissions();
  const { name, actions, dialogs, chips } = useTodayActions(card, { boardDate, clinicToday, onChanged, readOnly, waitingRoom });

  const { appointment } = card;
  const timer = timerOf(card, now);
  // 021 US16 (FR-107): the row's colour and label — the visit category, or Emergency for an emergency booking.
  const category = isProvider ? providerVisitCategory(card.visit_category) : rowCategoryOf(appointment.type, card.visit_category);
  const showType = !isProvider && (!category || typeShownBy(category) !== appointment.type);
  const calledAt = appointment.called_at ? fmt(new Date(appointment.called_at).toTimeString().slice(0, 5)) : null;

  return (
    <article
      aria-label={`${fmt(appointment.start_time)} · ${name}`}
      data-category={category ?? undefined}
      className={cn('space-y-ds-2 rounded-md border border-border p-ds-3 shadow-xs', category ? CATEGORY_TONE[category].row : 'bg-surface')}
    >
      {/* Owner 2026-10-24: one row on a wide board — who and where the patient is at the start, the actions at the end; each part
          wraps on its own when the board is narrow. */}
      <div className="flex flex-wrap items-center justify-between gap-x-ds-4 gap-y-ds-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-ds-3 gap-y-ds-1">
          <div className="flex flex-wrap items-center gap-ds-2">
            {appointment.ticket_number != null && (
              <Badge variant="info">
                <span className="sr-only">{t('waiting.columns.ticket')} </span>
                <span className="tabular-nums">{appointment.ticket_number}</span>
              </Badge>
            )}
            <span dir="ltr" className="text-sm font-semibold tabular-nums text-text">{fmt(appointment.start_time)}</span>
            {onOpen ? (
              <Button variant="ghost" size="sm" className="h-auto p-0 font-semibold text-text underline-offset-2 hover:underline" onClick={() => onOpen(card)}>
                {name}
              </Button>
            ) : (
              <span className="font-semibold text-text">{name}</span>
            )}
            <span className="flex items-center gap-ds-1 text-danger">
              {ALERTS.filter(({ key }) => card.patient.alert_flags[key]).map(({ key, icon: Icon }) => (
                <Icon key={key} className="h-4 w-4" role="img" aria-label={t(`today.alerts.${key}`)} />
              ))}
            </span>
            {card.has_intake && <CheckCircle2 className="h-4 w-4 text-success" role="img" aria-label={t('today.intake_recorded')} />}
            <IncompleteBadge patient={card.patient} />
          </div>

          <div className="flex flex-wrap items-center gap-ds-2 text-sm text-text-secondary">
            <span dir="ltr" className="tabular-nums">{card.patient.patient_number}</span>
            {card.room && <span>{card.room.name}</span>}
            {showProvider && <span>{cardProviderName(card.provider, i18n.language)}</span>}
            {!waitingRoom && card.responsibility && (
              card.responsibility.receptionist
                ? <span>{t('careEpisode.responsible_receptionist')}: {cardProviderName(card.responsibility.receptionist, i18n.language)}</span>
                : <Badge variant="warning">{t('careEpisode.assignment_missing')}</Badge>
            )}
            {category && <VisitCategoryBadge category={category} providerView={isProvider} />}
            {isProvider && card.visit_category === 'pending_classification' && <Badge variant="warning">{t('visitCategory.review_needed')}</Badge>}
            {isProvider && appointment.type === 'emergency' && <Badge variant="danger">{t('appointments.types.emergency')}</Badge>}
            {showType && <Badge variant="secondary">{t(`appointments.types.${appointment.type}`)}</Badge>}
            {chips.invoice && <Badge variant={chips.invoice.variant}>{chips.invoice.label}</Badge>}
            {chips.billing && chips.planInvoiceId && (
              <Button
                variant="ghost"
                size="sm"
                className="h-auto p-0"
                aria-label={t('billing.no_charge.open_plan_invoice')}
                onClick={() => navigate(invoicePath(chips.planInvoiceId!))}
              >
                <Badge variant={chips.billing.variant}>{chips.billing.label}</Badge>
              </Button>
            )}
            {chips.billing && !chips.planInvoiceId && <Badge variant={chips.billing.variant}>{chips.billing.label}</Badge>}
            {chips.checkIn && <Badge variant={chips.checkIn.variant}>{chips.checkIn.label}</Badge>}
            {chips.feeMissing && <Badge variant={chips.feeMissing.variant}>{chips.feeMissing.label}</Badge>}
            {chips.einvoiceBlocker && (
              <Badge variant={chips.einvoiceBlocker.variant} title={chips.einvoiceBlocker.title}>
                {chips.einvoiceBlocker.label}
              </Badge>
            )}
            {chips.session && (
              <Badge variant={chips.session.variant} title={chips.session.title} data-testid="session-chip">
                {chips.session.label}
              </Badge>
            )}
            {!isProvider && chips.followUp && (
              <Badge variant={chips.followUp.variant} title={chips.followUp.title}>
                {chips.followUp.label}
              </Badge>
            )}
            {/* 053 phase 1b (MVP v1.51 §28 RX16): the visit's prescription is issued — *Print* / *Send* are among the card's actions. */}
            {chips.prescription && (
              <Badge variant={chips.prescription.variant} data-testid="prescription-ready">
                <Pill className="h-3 w-3" aria-hidden="true" />
                {chips.prescription.label}
              </Badge>
            )}
            {calledAt && (
              <Badge variant="warning">
                <Megaphone className="h-3 w-3" aria-hidden="true" />
                {t('waiting.called', { time: calledAt })}
                {(appointment.call_count ?? 0) > 1 && <span className="tabular-nums"> {t('waiting.called_times', { count: appointment.call_count })}</span>}
              </Badge>
            )}
          </div>

          {waitingRoom && appointment.status === 'in_progress' && <Badge variant="info">{t('appointments.statuses.in_progress')}</Badge>}
          {timer && !(waitingRoom && timer.kind === 'in_chair') && (
            <p
              className={cn('text-sm font-medium', timer.warning ? 'text-warning-text' : 'text-text-secondary')}
              data-warning={timer.warning ? 'true' : undefined}
            >
              {t(`today.${timer.kind}_for`, { count: timer.minutes })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-ds-1">
          {actions
            .map(({ key, label, icon: Icon, run, busy, variant }) => (
              <Button key={key} size="sm" variant={variant} isLoading={busy} onClick={run}>
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </Button>
            ))}
        </div>
      </div>

      {dialogs}
    </article>
  );
}

export default TodayCard;
