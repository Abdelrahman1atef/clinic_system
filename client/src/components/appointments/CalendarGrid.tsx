import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../../utils/time';
import { Button, cn, type BadgeVariant } from '../ui';
import type { Appointment, AppointmentStatus, CalendarData, Interval } from '../../api/appointments';
import { providerName } from '../../api/providers';
import { TimeRange } from '../TimeRange';
import { namePair } from '../../utils/names';
import { planSessionText } from '../treatment-plans/sessionText';

export const STATUS_VARIANT: Record<AppointmentStatus, BadgeVariant> = {
  scheduled: 'info',
  confirmed: 'primary',
  // 039 (MVP v1.35 §8 rule 22): money is due at the desk — the danger tone, named by its label (never colour alone).
  awaiting_payment: 'danger',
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
  // 039: in the clinic (the waiting tint) with the danger edge until the consultation is paid.
  awaiting_payment: 'border-danger bg-warning-bg text-warning-text',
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
  /** Called with (date, time, column key, room id of a room column) when an available cell is clicked. */
  onSlotClick?: (date: string, time: string, columnKey: string, roomId?: string) => void;
  /** 015 R7: today and the minutes now (the clinic's calendar day); earlier cells are shaded. Defaults to the local clock. */
  now?: { date: string; minutes: number };
  /** 014 P5 (S007-4): blocks that offer a one-click *Check in*, and what it does. */
  canCheckIn?: (appointment: Appointment) => boolean;
  onCheckIn?: (appointment: Appointment) => void;
  /** Blocks whose check-in is on its way (the button waits). */
  checkingIn?: readonly string[];
  /** 015 R9 (S007-6): blocks the user may drag, whether a column accepts the drop, and what a drop does. */
  canDrag?: (appointment: Appointment) => boolean;
  canDrop?: (columnKey: string) => boolean;
  onMove?: (appointment: Appointment, target: MoveTarget) => void;
  /** Blocks whose reschedule is on its way — not draggable meanwhile. */
  moving?: readonly string[];
  /** 046 (MVP v1.44 §8 rule 30): an action in a column's header (a doctor's *Reschedule day*), or none for that column. */
  columnAction?: (columnKey: string) => { label: string; onClick: () => void } | null;
}

export interface MoveTarget {
  date: string;
  start_time: string;
  provider_id?: string;
  room_id?: string;
}

/**
 * Day view: one column per provider (or room); week view: one column per day. Blocks are placed by
 * minutes so overlapping bookings (admin overrides) stay visible side by side.
 */
const localNow = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, minutes: d.getHours() * 60 + d.getMinutes() };
};

const inside = (intervals: Interval[], from: number, to: number) => intervals.some((i) => toMinutes(i.start_time) <= from && to <= toMinutes(i.end_time));

export function CalendarGrid({ data, startMinutes, endMinutes, step = 30, onSelect, onSlotClick, now, canCheckIn, onCheckIn, checkingIn = [], canDrag, canDrop, onMove, moving = [] , columnAction}: CalendarGridProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const [dragged, setDragged] = useState<Appointment | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  // Blocks go inert once a drag is under way so a drop lands on the time cell beneath them (including the dragged block's own footprint).
  const [inert, setInert] = useState(false);
  const rows = Math.max(1, Math.ceil((endMinutes - startMinutes) / step));
  const columns =
    data.view === 'week'
      ? data.days.map((day) => ({ key: day, label: `${t(`hours.days.${new Date(`${day}T00:00:00Z`).getUTCDay()}`)} ${day.slice(5)}`, items: data.groups.flatMap((g) => g.items).filter((a) => a.date.slice(0, 10) === day), date: day }))
      : data.groups.map((g) => ({ key: g.key, label: g.key === 'unassigned' ? t('appointments.unassigned') : namePair(g.label, g.label_ar, i18n.language).primary, items: g.items, date: data.from }));

  const clock = now ?? localNow();
  const availabilityOf = (date: string) => data.availability?.find((d) => d.date === date);
  const holidayOf = (date: string) => availabilityOf(date)?.holiday ?? null;

  /** Bookable intervals of a column on its day; `null` = the server sent nothing for the day (every cell stays open). */
  const intervalsOf = (col: { key: string; date: string }): Interval[] | null => {
    const day = availabilityOf(col.date);
    if (!day) return null;
    if (data.view === 'week') return day.providers[Object.keys(day.providers)[0] ?? ''] ?? [];
    return data.group_by === 'room' ? day.open : (day.providers[col.key] ?? []);
  };
  const isAvailable = (col: { key: string; date: string }, from: number) => {
    const intervals = intervalsOf(col);
    if (!intervals) return true;
    if (col.date < clock.date || (col.date === clock.date && from < clock.minutes)) return false;
    return inside(intervals, from, from + step);
  };

  const draggable = (a: Appointment) => !!onMove && !!canDrag?.(a) && !moving.includes(a.id);
  /** The place a drop on this cell means; null when it is the block's current place or the column refuses it. */
  const targetOf = (col: { key: string; date: string }, time: string): MoveTarget | null => {
    if (!dragged || !onMove || (canDrop && !canDrop(col.key))) return null;
    const byRoom = data.view === 'day' && data.group_by === 'room';
    const byProvider = data.view === 'day' && data.group_by === 'provider';
    const target: MoveTarget = {
      date: col.date,
      start_time: time,
      ...(byProvider && col.key !== 'unassigned' ? { provider_id: col.key } : {}),
      ...(byRoom && col.key !== 'unassigned' ? { room_id: col.key } : {}),
    };
    const same =
      target.date === dragged.date.slice(0, 10) &&
      target.start_time === dragged.start_time &&
      (!target.provider_id || target.provider_id === dragged.provider_id) &&
      (!target.room_id || target.room_id === dragged.room_id);
    return same ? null : target;
  };

  const cellLabel = (a: Appointment) =>
    `${fmt(a.start_time)}–${fmt(a.end_time)} · ${i18n.language === 'ar' && a.patient.first_name_ar ? `${a.patient.first_name_ar} ${a.patient.last_name_ar ?? ''}` : `${a.patient.first_name} ${a.patient.last_name}`} · ${t(`appointments.statuses.${a.status}`)}${planSessionText(a.plan_session, t) ? ` · ${planSessionText(a.plan_session, t)}` : ''}`;

  if (columns.length === 0) {
    const holiday = holidayOf(data.from);
    return <p className="py-ds-8 text-center text-md text-text-secondary">{holiday ? t('appointments.holiday_column', { name: holiday }) : t('appointments.no_columns')}</p>;
  }

  return (
    <div className="overflow-x-auto" data-testid="calendar-grid">
      <div className="grid min-w-[640px]" style={{ gridTemplateColumns: `72px repeat(${columns.length}, minmax(160px, 1fr))` }}>
        <div className="border-b border-border" />
        {columns.map((col) => (
          <div key={col.key} className="border-b border-s border-border px-ds-2 py-ds-2 text-center text-sm font-semibold text-text" role="columnheader">
            {col.label}
            {holidayOf(col.date) && <span className="block text-[11px] font-normal text-text-secondary">{t('appointments.holiday_column', { name: holidayOf(col.date) })}</span>}
            {(() => {
              const extra = columnAction?.(col.key);
              return extra ? (
                <Button size="sm" variant="ghost" className="mt-ds-1 font-normal" onClick={extra.onClick}>
                  {extra.label}
                </Button>
              ) : null;
            })()}
          </div>
        ))}

        <div className="relative" style={{ height: rows * ROW_HEIGHT }}>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="absolute end-ds-2 text-[11px] tabular-nums text-text-faint" style={{ top: i * ROW_HEIGHT - 7 }} dir="ltr">
              {fmt(fromMinutes(startMinutes + i * step))}
            </div>
          ))}
        </div>

        {columns.map((col) => (
          <div key={col.key} className="relative border-s border-border" style={{ height: rows * ROW_HEIGHT }} role="gridcell" aria-label={col.label}>
            {Array.from({ length: rows }, (_, i) => {
              const time = fromMinutes(startMinutes + i * step);
              if (!isAvailable(col, startMinutes + i * step)) {
                return <div key={i} className="cal-unavailable absolute inset-x-0 border-b border-border/60" style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }} aria-hidden="true" data-unavailable="true" />;
              }
              return (
                <Button
                  key={i}
                  variant="ghost"
                  className={cn('absolute inset-x-0 h-auto w-full rounded-none border-b border-border/60 p-0 text-transparent hover:bg-primary-light focus-visible:z-10', !onSlotClick && !dragged && 'pointer-events-none', hover === `${col.key}|${time}` && 'bg-primary-light')}
                  style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }}
                  aria-label={`${t('appointments.book_at')} ${col.label} ${fmt(time)}`}
                  onClick={() => onSlotClick?.(col.date, time, col.key, data.view === 'day' && data.group_by === 'room' && col.key !== 'unassigned' ? col.key : undefined)}
                  tabIndex={onSlotClick ? 0 : -1}
                  onDragOver={(e) => {
                    if (!targetOf(col, time)) return;
                    e.preventDefault();
                    if (hover !== `${col.key}|${time}`) setHover(`${col.key}|${time}`);
                  }}
                  onDragLeave={() => setHover(null)}
                  onDrop={(e) => {
                    const target = targetOf(col, time);
                    const moved = dragged;
                    setHover(null);
                    setDragged(null);
                    setInert(false);
                    if (!target || !moved) return;
                    e.preventDefault();
                    onMove?.(moved, target);
                  }}
                />
              );
            })}
            {col.items.map((a) => {
              const top = ((toMinutes(a.start_time) - startMinutes) / step) * ROW_HEIGHT;
              const height = Math.max(ROW_HEIGHT * 0.6, ((toMinutes(a.end_time) - toMinutes(a.start_time)) / step) * ROW_HEIGHT - 2);
              const offerCheckIn = !!onCheckIn && !!canCheckIn?.(a);
              return (
                <div
                  key={a.id}
                  className={cn('absolute inset-x-1 z-10', inert && 'pointer-events-none')}
                  style={{ top, height }}
                  draggable={draggable(a) || undefined}
                  data-draggable={draggable(a) ? 'true' : undefined}
                  onDragStart={(e) => {
                    if (!draggable(a)) return;
                    e.dataTransfer.setData('text/plain', a.id);
                    e.dataTransfer.effectAllowed = 'move';
                    setDragged(a);
                    setTimeout(() => setInert(true), 0);
                  }}
                  onDragEnd={() => {
                    setInert(false);
                    setDragged(null);
                    setHover(null);
                  }}
                >
                <Button
                  variant="ghost"
                  className={cn('h-full w-full items-start justify-start overflow-hidden rounded-sm border-s-4 px-ds-2 py-ds-1 text-start text-[12px] font-medium leading-tight shadow-xs hover:shadow-sm', BLOCK_CLASS[a.status], offerCheckIn && 'pe-[72px]')}
                  onClick={() => onSelect(a)}
                  aria-label={cellLabel(a)}
                  title={cellLabel(a)}
                >
                  <span className="flex flex-col gap-[2px]">
                    <span className="tabular-nums">
                      <TimeRange from={a.start_time} to={a.end_time} />
                    </span>
                    <span className="truncate">
                      {i18n.language === 'ar' && a.patient.first_name_ar ? `${a.patient.first_name_ar} ${a.patient.last_name_ar ?? ''}` : `${a.patient.first_name} ${a.patient.last_name}`}
                    </span>
                    {data.view === 'week' && <span className="truncate text-[11px] opacity-80">{providerName(a.provider, i18n.language)}</span>}
                    {/* todo-later 475: *Session 2 of 3 planned* on a card of an open plan - only where the card has the height for another line - three lines of text fit from 60 px in the day view, four from 76 px in the week view (every card's title and label carry it too) */}
                    {height >= (data.view === 'week' ? 76 : 60) && planSessionText(a.plan_session, t) && (
                      <span className="truncate text-[11px] opacity-80" data-testid="plan-session">
                        {planSessionText(a.plan_session, t)}
                      </span>
                    )}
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
