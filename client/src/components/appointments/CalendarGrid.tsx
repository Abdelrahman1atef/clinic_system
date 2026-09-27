import { useTranslation } from 'react-i18next';
import { Button, cn, type BadgeVariant } from '../ui';
import type { Appointment, AppointmentStatus, CalendarData } from '../../api/appointments';
import { providerName } from '../../api/providers';

export const STATUS_VARIANT: Record<AppointmentStatus, BadgeVariant> = {
  scheduled: 'info',
  confirmed: 'primary',
  checked_in: 'warning',
  in_progress: 'warning',
  completed: 'success',
  cancelled: 'neutral',
  no_show: 'danger',
};

/** Token-based block colours per status (border + tint), mirroring the badge palette. */
const BLOCK_CLASS: Record<AppointmentStatus, string> = {
  scheduled: 'border-info bg-info-bg text-info-text',
  confirmed: 'border-primary bg-primary-light text-primary-strong',
  checked_in: 'border-warning bg-warning-bg text-warning-text',
  in_progress: 'border-warning bg-warning-bg text-warning-text',
  completed: 'border-success bg-success-bg text-success-text',
  cancelled: 'border-border bg-bg text-text-faint line-through',
  no_show: 'border-danger bg-danger-bg text-danger-text',
};

export const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};
const fromMinutes = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export const ROW_HEIGHT = 48; // px per step

export interface CalendarGridProps {
  data: CalendarData;
  /** Grid start/end in minutes since midnight (from the branch working hours). */
  startMinutes: number;
  endMinutes: number;
  step?: number;
  onSelect: (appointment: Appointment) => void;
  /** Called with (date, time) when an empty cell is clicked. */
  onSlotClick?: (date: string, time: string, columnKey: string) => void;
  /** 014 P5 (S007-4): blocks that offer a one-click *Check in*, and what it does. */
  canCheckIn?: (appointment: Appointment) => boolean;
  onCheckIn?: (appointment: Appointment) => void;
  /** Blocks whose check-in is on its way (the button waits). */
  checkingIn?: readonly string[];
}

/**
 * Day view: one column per provider (or room); week view: one column per day. Blocks are placed by
 * minutes so overlapping bookings (admin overrides) stay visible side by side.
 */
export function CalendarGrid({ data, startMinutes, endMinutes, step = 30, onSelect, onSlotClick, canCheckIn, onCheckIn, checkingIn = [] }: CalendarGridProps) {
  const { t, i18n } = useTranslation();
  const rows = Math.max(1, Math.ceil((endMinutes - startMinutes) / step));
  const columns =
    data.view === 'week'
      ? data.days.map((day) => ({ key: day, label: `${t(`hours.days.${new Date(`${day}T00:00:00Z`).getUTCDay()}`)} ${day.slice(5)}`, items: data.groups.flatMap((g) => g.items).filter((a) => a.date.slice(0, 10) === day), date: day }))
      : data.groups.map((g) => ({ key: g.key, label: g.key === 'unassigned' ? t('appointments.unassigned') : g.label, items: g.items, date: data.from }));

  const cellLabel = (a: Appointment) =>
    `${a.start_time}–${a.end_time} · ${i18n.language === 'ar' && a.patient.first_name_ar ? `${a.patient.first_name_ar} ${a.patient.last_name_ar ?? ''}` : `${a.patient.first_name} ${a.patient.last_name}`} · ${t(`appointments.statuses.${a.status}`)}`;

  if (columns.length === 0) {
    return <p className="py-ds-8 text-center text-md text-text-secondary">{t('appointments.no_columns')}</p>;
  }

  return (
    <div className="overflow-x-auto" data-testid="calendar-grid">
      <div className="grid min-w-[640px]" style={{ gridTemplateColumns: `72px repeat(${columns.length}, minmax(160px, 1fr))` }}>
        <div className="border-b border-border" />
        {columns.map((col) => (
          <div key={col.key} className="border-b border-s border-border px-ds-2 py-ds-2 text-center text-sm font-semibold text-text" role="columnheader">
            {data.view === 'day' && data.group_by === 'provider' ? col.label : col.label}
          </div>
        ))}

        <div className="relative" style={{ height: rows * ROW_HEIGHT }}>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="absolute end-ds-2 text-[11px] tabular-nums text-text-faint" style={{ top: i * ROW_HEIGHT - 7 }} dir="ltr">
              {fromMinutes(startMinutes + i * step)}
            </div>
          ))}
        </div>

        {columns.map((col) => (
          <div key={col.key} className="relative border-s border-border" style={{ height: rows * ROW_HEIGHT }} role="gridcell" aria-label={col.label}>
            {Array.from({ length: rows }, (_, i) => {
              const time = fromMinutes(startMinutes + i * step);
              return (
                <Button
                  key={i}
                  variant="ghost"
                  className={cn('absolute inset-x-0 h-auto w-full rounded-none border-b border-border/60 p-0 text-transparent hover:bg-primary-light focus-visible:z-10', !onSlotClick && 'pointer-events-none')}
                  style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }}
                  aria-label={`${t('appointments.book_at')} ${col.label} ${time}`}
                  onClick={() => onSlotClick?.(col.date, time, col.key)}
                  tabIndex={onSlotClick ? 0 : -1}
                />
              );
            })}
            {col.items.map((a) => {
              const top = ((toMinutes(a.start_time) - startMinutes) / step) * ROW_HEIGHT;
              const height = Math.max(ROW_HEIGHT * 0.6, ((toMinutes(a.end_time) - toMinutes(a.start_time)) / step) * ROW_HEIGHT - 2);
              const offerCheckIn = !!onCheckIn && !!canCheckIn?.(a);
              return (
                <div key={a.id} className="absolute inset-x-1 z-10" style={{ top, height }}>
                <Button
                  variant="ghost"
                  className={cn('h-full w-full items-start justify-start overflow-hidden rounded-sm border-s-4 px-ds-2 py-ds-1 text-start text-[12px] font-medium leading-tight shadow-xs hover:shadow-sm', BLOCK_CLASS[a.status], offerCheckIn && 'pe-[72px]')}
                  onClick={() => onSelect(a)}
                  aria-label={cellLabel(a)}
                  title={cellLabel(a)}
                >
                  <span className="flex flex-col gap-[2px]">
                    <span className="tabular-nums" dir="ltr">
                      {a.start_time}–{a.end_time}
                    </span>
                    <span className="truncate">
                      {i18n.language === 'ar' && a.patient.first_name_ar ? `${a.patient.first_name_ar} ${a.patient.last_name_ar ?? ''}` : `${a.patient.first_name} ${a.patient.last_name}`}
                    </span>
                    {data.view === 'week' && <span className="truncate text-[11px] opacity-80">{providerName(a.provider, i18n.language)}</span>}
                    {a.patient.no_show_flag && <span className="text-[11px] font-bold">{t('appointments.no_show_warning')}</span>}
                  </span>
                </Button>
                {offerCheckIn && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="absolute end-ds-1 top-ds-1 h-auto px-ds-2 py-[2px] text-[11px]"
                    isLoading={checkingIn.includes(a.id)}
                    aria-label={`${t('appointments.actions.check_in')}: ${cellLabel(a)}`}
                    onClick={() => onCheckIn?.(a)}
                  >
                    {t('appointments.actions.check_in')}
                  </Button>
                )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export default CalendarGrid;
