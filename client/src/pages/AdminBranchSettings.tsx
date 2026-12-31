import { BranchTeam } from '../components/users/BranchTeam';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Building2, CalendarOff, Clock, Copy, DoorOpen, Megaphone, Plus, Star, Trash2, Users, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useFormatTime } from '../utils/time';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import * as branchesApi from '../api/branches';
import { isApiError } from '../api/client';
import { localToday, dateLocale } from '../utils/date';
import { nextInSeries } from '../utils/series';
import { TimeRange } from '../components/TimeRange';
import { CallModeCard } from '../components/branches/CallModeCard';
import { notifySetupChanged } from '../components/setup/setupSignal';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Chip,
  cn,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Table,
  TableActions,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  TimeField,
  useToast,
} from '../components/ui';

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const ROOM_TYPES: branchesApi.RoomType[] = ['exam', 'procedure', 'general'];
const ROOM_STATUSES: branchesApi.RoomStatus[] = ['active', 'inactive', 'maintenance'];

// #1196: the printed identity fields are part of the branch row; blank means "print the organisation's", and a cleared field is sent as null.
const emptyBranch = {
  name: '', name_ar: '', code: '', city: '', phone: '', is_main: false,
  address: '', address_ar: '', license_number: '', tax_id: '', payment_instructions: '', payment_instructions_ar: '',
};
const emptyRoom = { name: '', code: '', type: 'exam' as branchesApi.RoomType, capacity: '1', status: 'active' as branchesApi.RoomStatus, notes: '' };
const emptyHoliday = { name: '', date: '', end_date: '', is_recurring: false };
const emptyRange = { start_time: '09:00', end_time: '17:00', break_start: '', break_end: '' };

const statusVariant = (status: branchesApi.RoomStatus) => (status === 'active' ? 'success' : status === 'maintenance' ? 'warning' : 'neutral');

/** 015 US5: two ranges are "the same" when start, end and break match — the ones *Apply to every day* repeats. */
const sameRange = (a: branchesApi.WorkingHours, b: branchesApi.WorkingHours) =>
  a.start_time === b.start_time && a.end_time === b.end_time && (a.break_start ?? '') === (b.break_start ?? '') && (a.break_end ?? '') === (b.break_end ?? '');

/** A holiday's next date: its own date, or — when recurring — this year's (or next year's) same day. */
const nextOccurrence = (h: branchesApi.Holiday, today: string): string => {
  const date = h.date.slice(0, 10);
  if (!h.is_recurring) return date;
  const year = Number(today.slice(0, 4));
  const thisYear = `${year}${date.slice(4)}`;
  return thisYear >= today ? thisYear : `${year + 1}${date.slice(4)}`;
};

/** 013 B006-2 (006 edge case): upcoming holidays first, soonest first; past ones after, most recent first. */
const sortHolidays = (list: branchesApi.Holiday[], today: string) => {
  const withNext = list.map((h) => ({ h, next: nextOccurrence(h, today) }));
  const upcoming = withNext.filter((x) => x.next >= today).sort((a, b) => a.next.localeCompare(b.next));
  const past = withNext.filter((x) => x.next < today).sort((a, b) => b.next.localeCompare(a.next));
  return [...upcoming, ...past];
};

/** Spec §5 Module 1 — branches, rooms, weekly working hours and holidays of the organisation. */
export default function AdminBranchSettings() {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { user } = useAuth();
  const { can } = usePermissions();
  const toast = useToast();
  const canWrite = can('branches', 'write');
  // §5 SR10: the *Finish setup* list opens a branch (`?branch=`) at the section it lacks (`#hours`, `#rooms`).
  const [searchParams] = useSearchParams();
  const focusBranch = searchParams.get('branch');
  const { hash } = useLocation();

  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  const [branchId, setBranchId] = useState<string>('');
  const [loadedBranchId, setLoadedBranchId] = useState('');
  const [failedBranchId, setFailedBranchId] = useState('');
  const branchRequest = useRef(0);
  const activeBranch = useRef('');
  const [rooms, setRooms] = useState<branchesApi.Room[]>([]);
  const [hours, setHours] = useState<branchesApi.WorkingHours[]>([]);
  const [holidays, setHolidays] = useState<branchesApi.Holiday[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // dialogs
  const [branchModal, setBranchModal] = useState<{ mode: 'create' } | { mode: 'edit'; branch: branchesApi.Branch } | null>(null);
  const [branchForm, setBranchForm] = useState(emptyBranch);
  const [roomModal, setRoomModal] = useState<{ mode: 'create' } | { mode: 'edit'; room: branchesApi.Room } | null>(null);
  const [roomForm, setRoomForm] = useState(emptyRoom);
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [holidayForm, setHolidayForm] = useState(emptyHoliday);
  const [rangeDay, setRangeDay] = useState<number | null>(null);
  const [rangeForm, setRangeForm] = useState(emptyRange);
  // 015 US5: edit a range (optionally on every matching day), copy a day, holiday range clash, copy holidays.
  const [editRange, setEditRange] = useState<branchesApi.WorkingHours | null>(null);
  const [applyMatching, setApplyMatching] = useState(false);
  const [copyDay, setCopyDay] = useState<number | null>(null);
  const [copyTargets, setCopyTargets] = useState<number[]>([]);
  const [clashDates, setClashDates] = useState<string[] | null>(null);
  const [copyHolidaysOpen, setCopyHolidaysOpen] = useState(false);
  const [copySource, setCopySource] = useState('');
  const [confirm, setConfirm] = useState<{ kind: 'room' | 'holiday' | 'hours'; id: string; label: string } | null>(null);
  // 013 B006-3: deleted rooms are hidden unless asked for — then they can be reactivated.
  const [showInactive, setShowInactive] = useState(false);
  const [saving, setSaving] = useState(false);
  const form = useFieldErrors();

  const loadBranches = useCallback(async () => {
    try {
      const list = await branchesApi.list();
      setBranches(list);
      const focused = focusBranch && list.some((b) => b.id === focusBranch) ? focusBranch : '';
      setBranchId((prev) => prev || focused || user?.branch_id || list[0]?.id || '');
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [t, user?.branch_id, focusBranch]);

  const loadBranch = useCallback(async (id: string) => {
    if (!id || activeBranch.current !== id) return;
    const request = ++branchRequest.current;
    setFailedBranchId('');
    try {
      const [r, h, d] = await Promise.all([branchesApi.listRooms(id, showInactive), branchesApi.listWorkingHours(id), branchesApi.listHolidays(id)]);
      if (request !== branchRequest.current) return;
      setLoadedBranchId(id);
      setRooms(r);
      setHours(h);
      setHolidays(d);
    } catch (err) {
      if (request !== branchRequest.current) return;
      setFailedBranchId(id);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [t, showInactive]);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  useEffect(() => {
    activeBranch.current = branchId;
    void loadBranch(branchId);
  }, [branchId, loadBranch]);

  const selected = branches.find((b) => b.id === branchId) ?? null;
  const selectedName = selected ? branchesApi.branchName(selected, i18n.language) : '';

  useEffect(() => {
    if (focusBranch && selected && loadedBranchId === selected.id && ['#team', '#rooms', '#hours', '#holidays', '#calling'].includes(hash)) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [selected, hash, loadedBranchId]);
  const today = localToday();
  const lockedMain = branchModal?.mode === 'edit' && branchModal.branch.is_main;
  const dayName = (d: number) => t(`hours.days.${d}`);
  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { dateStyle: 'medium' });

  /** Runs a write; the action may return interpolation values for the success toast, `onError` sees a failure first. */
  const run = async (action: () => Promise<Record<string, string | number> | void>, successKey: string, onError?: (err: unknown) => void) => {
    setSaving(true);
    form.reset();
    try {
      const params = await action();
      toast.show({ variant: 'success', message: t(successKey, params ?? {}) });
      // 049 (MVP v1.47 §5 SR7): branches and their hours are steps of the *Finish setup* list — its views read it again.
      notifySetupChanged();
      return true;
    } catch (err) {
      onError?.(err);
      form.setFromError(err);
      return false;
    } finally {
      setSaving(false);
    }
  };

  // ---- branches
  const openBranch = (branch?: branchesApi.Branch) => {
    form.reset();
    setBranchForm(branch
      ? {
          name: branch.name, name_ar: branch.name_ar ?? '', code: branch.code, city: branch.city ?? '', phone: branch.phone ?? '', is_main: branch.is_main,
          address: branch.address ?? '', address_ar: branch.address_ar ?? '', license_number: branch.license_number ?? '', tax_id: branch.tax_id ?? '',
          payment_instructions: branch.payment_instructions ?? '', payment_instructions_ar: branch.payment_instructions_ar ?? '',
        }
      : emptyBranch);
    setBranchModal(branch ? { mode: 'edit', branch } : { mode: 'create' });
  };
  const submitBranch = async (e: FormEvent) => {
    e.preventDefault();
    // #1196: `null` for a cleared field, never `''` and never `undefined` - the first would store an empty string that reads as "set", the second
    // would make a field impossible to clear once it has a value.
    const cleared = (value: string) => (value.trim() === '' ? null : value.trim());
    const payload: branchesApi.BranchInput = {
      name: branchForm.name, name_ar: branchForm.name_ar || undefined, code: branchForm.code, is_main: branchForm.is_main,
      city: cleared(branchForm.city), phone: cleared(branchForm.phone),
      address: cleared(branchForm.address), address_ar: cleared(branchForm.address_ar),
      license_number: cleared(branchForm.license_number), tax_id: cleared(branchForm.tax_id),
      payment_instructions: cleared(branchForm.payment_instructions), payment_instructions_ar: cleared(branchForm.payment_instructions_ar),
    };
    const ok = await run(async () => {
      if (branchModal?.mode === 'edit') await branchesApi.update(branchModal.branch.id, payload);
      else await branchesApi.create(payload);
      await loadBranches();
    }, branchModal?.mode === 'edit' ? 'branch_settings.branch_saved' : 'branch_settings.branch_created');
    if (ok) setBranchModal(null);
  };

  // ---- rooms
  const openRoom = (room?: branchesApi.Room) => {
    form.reset();
    setRoomForm(room ? { name: room.name, code: room.code ?? '', type: room.type, capacity: String(room.capacity), status: room.status, notes: room.notes ?? '' } : emptyRoom);
    setRoomModal(room ? { mode: 'edit', room } : { mode: 'create' });
  };
  // 014 P6 (S006-5 / S006-4a): *Save and add another* keeps the dialog open for the next one in the series.
  const roomNameRef = useRef<HTMLInputElement>(null);
  const holidayNameRef = useRef<HTMLInputElement>(null);
  const focusSoon = (ref: React.RefObject<HTMLInputElement | null>) => requestAnimationFrame(() => ref.current?.focus());

  const submitRoom = (e: FormEvent) => {
    e.preventDefault();
    void saveRoom(false);
  };

  const saveRoom = async (again: boolean) => {
    const payload: branchesApi.RoomInput = { name: roomForm.name, code: roomForm.code || undefined, type: roomForm.type, capacity: Number(roomForm.capacity), status: roomForm.status, notes: roomForm.notes || undefined };
    const ok = await run(async () => {
      if (roomModal?.mode === 'edit') await branchesApi.updateRoom(roomModal.room.id, payload);
      else await branchesApi.createRoom(branchId, payload);
      await loadBranch(branchId);
    }, roomModal?.mode === 'edit' ? 'rooms.saved' : 'rooms.created');
    if (!ok) return;
    if (again) {
      setRoomForm((prev) => ({ ...prev, name: nextInSeries(prev.name), code: nextInSeries(prev.code) }));
      focusSoon(roomNameRef);
    } else setRoomModal(null);
  };

  // ---- working hours
  const openRange = (day: number) => {
    form.reset();
    setRangeForm(emptyRange);
    setRangeDay(day);
  };
  const submitRange = async (e: FormEvent) => {
    e.preventDefault();
    if (rangeDay === null) return;
    const payload: branchesApi.WorkingHoursInput = {
      day_of_week: rangeDay,
      start_time: rangeForm.start_time,
      end_time: rangeForm.end_time,
      break_start: rangeForm.break_start || undefined,
      break_end: rangeForm.break_end || undefined,
    };
    const ok = await run(async () => {
      await branchesApi.createWorkingHours(branchId, payload);
      await loadBranch(branchId);
    }, 'hours.saved');
    if (ok) setRangeDay(null);
  };

  // 015 US5 (S006-2): edit a range from its pill; the checkbox repeats the edit on every day with the same range.
  const matchingDays = editRange ? hours.filter((h) => h.id !== editRange.id && sameRange(h, editRange)) : [];
  const openEdit = (range: branchesApi.WorkingHours) => {
    form.reset();
    setRangeForm({ start_time: range.start_time, end_time: range.end_time, break_start: range.break_start ?? '', break_end: range.break_end ?? '' });
    setApplyMatching(false);
    setEditRange(range);
  };
  const submitEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRange) return;
    const payload = {
      start_time: rangeForm.start_time,
      end_time: rangeForm.end_time,
      break_start: rangeForm.break_start || null,
      break_end: rangeForm.break_end || null,
      ...(applyMatching && matchingDays.length > 0 ? { apply_to_matching: true } : {}),
    };
    const ok = await run(async () => {
      await branchesApi.updateWorkingHours(editRange.id, payload);
      await loadBranch(branchId);
    }, 'hours.saved');
    if (ok) setEditRange(null);
  };

  // 015 US5 (S006-1): copy one day's ranges onto other days.
  const rangesText = (day: number) => {
    const ranges = hours.filter((h) => h.day_of_week === day);
    return ranges.length === 0
      ? t('hours.closed')
      : ranges.map((r, i) => (
          <span key={r.id}>
            {i > 0 && ', '}
            <TimeRange from={r.start_time} to={r.end_time} />
          </span>
        ));
  };
  const openCopy = (day: number) => {
    form.reset();
    setCopyTargets([]);
    setCopyDay(day);
  };
  const toggleTarget = (day: number) => setCopyTargets((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  const submitCopy = async (e: FormEvent) => {
    e.preventDefault();
    if (copyDay === null || copyTargets.length === 0) return;
    const ok = await run(async () => {
      setHours(await branchesApi.copyWorkingHours(branchId, copyDay, [...copyTargets].sort((a, b) => a - b)));
    }, 'branch_settings.hours_copied');
    if (ok) setCopyDay(null);
  };

  // ---- holidays
  const submitHoliday = (e: FormEvent) => {
    e.preventDefault();
    void saveHoliday(false);
  };

  const saveHoliday = async (again: boolean) => {
    setClashDates(null);
    const ok = await run(async () => {
      if (holidayForm.end_date) {
        await branchesApi.createHolidayRange(branchId, { name: holidayForm.name, date: holidayForm.date, end_date: holidayForm.end_date, is_recurring: holidayForm.is_recurring });
      } else {
        await branchesApi.createHoliday(branchId, { name: holidayForm.name, date: holidayForm.date, is_recurring: holidayForm.is_recurring });
      }
      await loadBranch(branchId);
    }, 'holidays.created', (err) => {
      const dates = isApiError(err) && err.status === 409 ? (err.details as { dates?: string[] } | undefined)?.dates : undefined;
      if (dates?.length) setClashDates(dates);
    });
    if (!ok) return;
    if (again) {
      setHolidayForm((prev) => ({ ...emptyHoliday, is_recurring: prev.is_recurring }));
      focusSoon(holidayNameRef);
    } else {
      setHolidayOpen(false);
      setHolidayForm(emptyHoliday);
    }
  };

  // 015 US5 (S006-4b): copy another branch's upcoming and recurring holidays here.
  const otherBranches = branches.filter((b) => b.id !== branchId);
  const openCopyHolidays = () => {
    form.reset();
    setCopySource(otherBranches[0]?.id ?? '');
    setCopyHolidaysOpen(true);
  };
  const submitCopyHolidays = async (e: FormEvent) => {
    e.preventDefault();
    if (!copySource) return;
    const ok = await run(async () => {
      const result = await branchesApi.copyHolidays(branchId, copySource);
      await loadBranch(branchId);
      return { created: result.created.length, skipped: result.skipped.length };
    }, 'branch_settings.holidays_copied');
    if (ok) setCopyHolidaysOpen(false);
  };

  // ---- deletes
  // 013 B006-1: a failed delete keeps the dialog open with the server's reason; opening one starts clean.
  const openConfirm = (target: { kind: 'room' | 'holiday' | 'hours'; id: string; label: string }) => {
    form.reset();
    setConfirm(target);
  };

  const reactivateRoom = (room: branchesApi.Room) =>
    run(async () => {
      await branchesApi.updateRoom(room.id, { status: 'active' });
      await loadBranch(branchId);
    }, 'rooms.reactivated');

  const performDelete = async () => {
    if (!confirm) return;
    const target = confirm;
    const ok = await run(async () => {
      if (target.kind === 'room') await branchesApi.removeRoom(target.id);
      if (target.kind === 'holiday') await branchesApi.removeHoliday(target.id);
      if (target.kind === 'hours') await branchesApi.removeWorkingHours(target.id);
      await loadBranch(branchId);
    }, target.kind === 'room' ? 'rooms.deleted' : target.kind === 'holiday' ? 'holidays.deleted' : 'hours.deleted');
    if (ok) setConfirm(null);
  };

  const onBranchField = (e: ChangeEvent<HTMLInputElement>) => {
    setBranchForm({ ...branchForm, [e.target.name]: e.target.value });
    form.clearField(e.target.name);
  };
  const onRoomField = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setRoomForm({ ...roomForm, [e.target.name]: e.target.value });
    form.clearField(e.target.name);
  };
  const onRangeTime = (name: 'start_time' | 'end_time' | 'break_start' | 'break_end') => (value: string) => {
    setRangeForm((f) => ({ ...f, [name]: value }));
    form.clearField(name);
  };

  return (
    <div>
      <PageHeader
        title={t('branch_settings.title')}
        icon={<Building2 />}
        actions={
          canWrite && (
            <Button onClick={() => openBranch()}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('branch_settings.add_branch')}
            </Button>
          )
        }
      />

      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {loading ? (
        <div className="space-y-ds-4">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
          <Skeleton variant="block" />
        </div>
      ) : (
        <div className="grid items-start gap-ds-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <Card title={t('branch_settings.branches')}>
            <ul className="grid gap-ds-2 sm:grid-cols-2 lg:grid-cols-1">
              {branches.map((branch) => {
                const active = branch.id === branchId;
                const name = branchesApi.branchName(branch, i18n.language);
                return (
                  <li key={branch.id} className={cn(
                    'min-w-0 rounded-lg border p-ds-2',
                    active ? 'border-primary bg-primary-light' : 'border-border',
                  )}>
                    <Button
                      variant="ghost"
                      className="h-auto w-full justify-start whitespace-normal break-words text-start"
                      aria-label={name}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => {
                        if (!active) {
                          activeBranch.current = branch.id;
                          branchRequest.current += 1;
                          setBranchId(branch.id);
                        }
                      }}
                    >
                      <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block">{name}</span>
                        <span className="block text-sm font-normal text-text-secondary">
                          <bdi>{branch.code}</bdi>{branch.city && <> · {branch.city}</>}
                        </span>
                      </span>
                    </Button>
                    <div className="mt-ds-2 flex items-center gap-ds-1">
                      <Badge variant={branch.status === 'active' ? 'success' : 'neutral'}>{t(`common.${branch.status}`)}</Badge>
                      {branch.is_main && (
                        <Badge variant="primary">
                          <span className="flex items-center gap-ds-1">
                            <Star className="h-3 w-3 shrink-0" aria-hidden="true" />
                            {t('branch_settings.main')}
                          </span>
                        </Badge>
                      )}
                      {canWrite && (
                        <Button variant="ghost" size="sm" className="ms-auto shrink-0 whitespace-nowrap px-ds-2!" onClick={() => openBranch(branch)}>
                          {t('common.edit')}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          {selected && (
            <div className="min-w-0 space-y-ds-5">
              <div className="rounded-xl border border-border bg-surface p-ds-4">
                <h2 className="break-words text-xl font-semibold text-text">{selectedName}</h2>
                <nav aria-label={selectedName} className="mt-ds-3 flex flex-wrap gap-ds-2 text-sm">
                  {[
                    ...(can('users', 'read') ? [{ id: 'team', label: 'branch_settings.team', icon: Users }] : []),
                    { id: 'rooms', label: 'rooms.title', icon: DoorOpen },
                    { id: 'hours', label: 'hours.title', icon: Clock },
                    { id: 'calling', label: 'branch_settings.calls.title', icon: Megaphone },
                    { id: 'holidays', label: 'holidays.title', icon: CalendarOff },
                  ].map(({ id, label, icon: Icon }) => (
                    <Button key={id} variant="secondary" size="sm" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="min-h-10 rounded-md hover:border-primary hover:bg-primary-soft">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {t(label)}
                    </Button>
                  ))}
                </nav>
              </div>
              {failedBranchId === branchId && (
                <Button variant="secondary" onClick={() => { setError(null); void loadBranch(branchId); }}>{t('common.retry')}</Button>
              )}
              {loadedBranchId !== branchId ? (
                failedBranchId !== branchId && <div role="status" aria-label={t('common.loading')}><Skeleton variant="block" /></div>
              ) : (
                <>
                  {can('users', 'read') && <BranchTeam key={selected.id} branchId={selected.id} branchName={selectedName} />}
                  <div id="rooms">
                    <TableCard
                      title={t('branch_settings.section_for', { section: t('rooms.title'), branch: selectedName })}
                      actions={
                        <div className="flex flex-wrap items-center gap-ds-3">
                          <Checkbox label={t('rooms.show_inactive')} checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                          {canWrite && (
                            <Button size="sm" onClick={() => openRoom()}>
                              <DoorOpen className="h-4 w-4" aria-hidden="true" />
                              {t('rooms.add_room')}
                            </Button>
                          )}
                        </div>
                      }
                    >
                      <Table>
                        <TableHead>
                          <TableRow>
                            <TableHeaderCell>{t('rooms.name')}</TableHeaderCell>
                            <TableHeaderCell>{t('rooms.code')}</TableHeaderCell>
                            <TableHeaderCell>{t('rooms.type')}</TableHeaderCell>
                            <TableHeaderCell>{t('rooms.capacity')}</TableHeaderCell>
                            <TableHeaderCell>{t('common.status')}</TableHeaderCell>
                            <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {rooms.length === 0 ? (
                            <TableEmpty message={t('rooms.empty')} colSpan={6} icon={<DoorOpen />} />
                          ) : (
                            rooms.map((room) => (
                              <TableRow openOnClick key={room.id}>
                                <TableCell className="font-medium">{room.name}</TableCell>
                                <TableCell dir="ltr">{room.code ?? '—'}</TableCell>
                                <TableCell>{t(`rooms.types.${room.type}`)}</TableCell>
                                <TableCell className="tabular-nums">{room.capacity}</TableCell>
                                <TableCell>
                                  <Badge variant={statusVariant(room.status)}>{t(`rooms.statuses.${room.status}`)}</Badge>
                                </TableCell>
                                <TableCell align="end">
                                  {canWrite && (
                                    <TableActions>
                                      <Button data-row-details variant="ghost" size="sm" onClick={() => openRoom(room)}>
                                        {t('common.edit')}
                                      </Button>
                                      {room.status === 'inactive' ? (
                                        <Button variant="ghost" size="sm" isLoading={saving} onClick={() => reactivateRoom(room)}>
                                          {t('rooms.reactivate')}
                                        </Button>
                                      ) : (
                                        <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => openConfirm({ kind: 'room', id: room.id, label: room.name })} aria-label={`${t('common.delete')}: ${room.name}`}>
                                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                                        </Button>
                                      )}
                                    </TableActions>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                    </TableCard>
                  </div>

                  <Card id="hours" title={t('branch_settings.section_for', { section: t('hours.title'), branch: selectedName })}>
                    <ul className="divide-y divide-border">
                      {DAYS.map((day) => {
                        const ranges = hours.filter((h) => h.day_of_week === day);
                        return (
                          <li key={day} className="flex flex-wrap items-center gap-ds-3 py-ds-3">
                            <span className="w-[120px] shrink-0 font-medium text-text">{dayName(day)}</span>
                            <div className="flex flex-1 flex-wrap items-center gap-ds-2">
                              {ranges.length === 0 && <span className="text-sm text-text-faint">{t('hours.closed')}</span>}
                              {ranges.map((range) => (
                                <span key={range.id} className="inline-flex items-center gap-ds-1 rounded-pill border border-border bg-bg px-ds-3 py-ds-1 text-sm tabular-nums">
                                  {canWrite ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-auto gap-ds-1 px-0 py-0 font-normal text-text hover:bg-transparent"
                                      aria-label={`${t('branch_settings.edit_range')}: ${dayName(day)} ${fmt(range.start_time)}–${fmt(range.end_time)}`}
                                      onClick={() => openEdit(range)}
                                    >
                                      <Clock className="h-3 w-3 text-text-faint" aria-hidden="true" />
                                      <TimeRange from={range.start_time} to={range.end_time} />
                                    </Button>
                                  ) : (
                                    <>
                                      <Clock className="h-3 w-3 text-text-faint" aria-hidden="true" />
                                      <TimeRange from={range.start_time} to={range.end_time} />
                                    </>
                                  )}
                                  {range.break_start && range.break_end && (
                                    <span className="text-text-faint">
                                      ({t('hours.break')} <bdi>{range.break_start}</bdi>–<bdi>{range.break_end}</bdi>)
                                    </span>
                                  )}
                                  {canWrite && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      iconOnly
                                      aria-label={`${t('hours.remove_range')}: ${dayName(day)} ${fmt(range.start_time)}–${fmt(range.end_time)}`}
                                      onClick={() => openConfirm({ kind: 'hours', id: range.id, label: `${dayName(day)} ${fmt(range.start_time)}–${fmt(range.end_time)}` })}
                                    >
                                      <X className="h-3 w-3" aria-hidden="true" />
                                    </Button>
                                  )}
                                </span>
                              ))}
                            </div>
                            {canWrite && ranges.length > 0 && (
                              <Button variant="ghost" size="sm" onClick={() => openCopy(day)} aria-label={`${t('branch_settings.copy_to')}: ${dayName(day)}`}>
                                <Copy className="h-4 w-4" aria-hidden="true" />
                                {t('branch_settings.copy_to')}
                              </Button>
                            )}
                            {canWrite && (
                              <Button variant="secondary" size="sm" onClick={() => openRange(day)} aria-label={`${t('hours.add_range')}: ${dayName(day)}`}>
                                <Plus className="h-4 w-4" aria-hidden="true" />
                                {t('hours.add_range')}
                              </Button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </Card>

                  {/* 041 (MVP v1.40 §8 rule 26): how *Call patient* reaches this branch's waiting room. */}
                  <div id="calling">
                    <CallModeCard key={selected.id} branch={selected} canWrite={canWrite} onSaved={(saved) => setBranches((list) => list.map((b) => (b.id === saved.id ? saved : b)))} />
                  </div>

                  <div id="holidays">
                    <TableCard
                      title={t('branch_settings.section_for', { section: t('holidays.title'), branch: selectedName })}
                      actions={
                        canWrite && (
                          <div className="flex flex-wrap items-center gap-ds-3">
                            {otherBranches.length > 0 && (
                              <Button variant="secondary" size="sm" onClick={openCopyHolidays}>
                                <Copy className="h-4 w-4" aria-hidden="true" />
                                {t('branch_settings.copy_holidays')}
                              </Button>
                            )}
                            <Button size="sm" onClick={() => { form.reset(); setClashDates(null); setHolidayForm(emptyHoliday); setHolidayOpen(true); }}>
                              <CalendarOff className="h-4 w-4" aria-hidden="true" />
                              {t('holidays.add_holiday')}
                            </Button>
                          </div>
                        )
                      }
                    >
                      <Table>
                        <TableHead>
                          <TableRow>
                            <TableHeaderCell>{t('holidays.date')}</TableHeaderCell>
                            <TableHeaderCell>{t('holidays.name')}</TableHeaderCell>
                            <TableHeaderCell>{t('holidays.recurring')}</TableHeaderCell>
                            <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {holidays.length === 0 ? (
                            <TableEmpty message={t('holidays.empty')} colSpan={4} icon={<CalendarOff />} />
                          ) : (
                            sortHolidays(holidays, today).map(({ h, next }) => (
                              <TableRow key={h.id}>
                                <TableCell className="tabular-nums" dir="ltr">{formatDate(next)}</TableCell>
                                <TableCell className="font-medium">
                                  {h.name}
                                  {next < today && <Badge variant="neutral" className="ms-ds-2">{t('holidays.past')}</Badge>}
                                </TableCell>
                                <TableCell>{h.is_recurring ? t('common.yes') : t('common.no')}</TableCell>
                                <TableCell align="end">
                                  {canWrite && (
                                    <TableActions>
                                      <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => openConfirm({ kind: 'holiday', id: h.id, label: h.name })} aria-label={`${t('common.delete')}: ${h.name}`}>
                                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                                      </Button>
                                    </TableActions>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                    </TableCard>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Branch dialog */}
      <Modal
        open={branchModal !== null}
        onClose={() => setBranchModal(null)}
        title={branchModal?.mode === 'edit' ? t('branch_settings.edit_branch') : t('branch_settings.add_branch')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBranchModal(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="branch-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="branch-form" onSubmit={submitBranch} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input required name="name" label={t('branch_settings.branch_name')} value={branchForm.name} error={form.fieldErrors.name} onChange={onBranchField} />
            <Input name="name_ar" dir="rtl" label={t('branch_settings.branch_name_ar')} value={branchForm.name_ar} error={form.fieldErrors.name_ar} onChange={onBranchField} />
            <Input required name="code" dir="ltr" label={t('branch_settings.code')} value={branchForm.code} error={form.fieldErrors.code} onChange={onBranchField} />
            <Input name="city" label={t('branch_settings.city')} value={branchForm.city} error={form.fieldErrors.city} onChange={onBranchField} />
            <Input name="phone" dir="ltr" label={t('organization.phone')} value={branchForm.phone} error={form.fieldErrors.phone} onChange={onBranchField} />
            {/* #1196: the branch's own printed identity - address, licence, tax number, payment instructions in both languages. */}
            <Input name="address" maxLength={1000} label={t('branch_settings.branch_address')} value={branchForm.address} error={form.fieldErrors.address} onChange={onBranchField} />
            <Input name="address_ar" dir="rtl" maxLength={1000} label={t('branch_settings.branch_address_ar')} value={branchForm.address_ar} error={form.fieldErrors.address_ar} onChange={onBranchField} />
            <Input name="license_number" dir="ltr" label={t('branch_settings.license_number')} value={branchForm.license_number} error={form.fieldErrors.license_number} onChange={onBranchField} />
            <Input name="tax_id" dir="ltr" label={t('branch_settings.tax_id')} value={branchForm.tax_id} error={form.fieldErrors.tax_id} onChange={onBranchField} />
            <Input name="payment_instructions" label={t('branch_settings.payment_instructions')} value={branchForm.payment_instructions} error={form.fieldErrors.payment_instructions} onChange={onBranchField} />
            <Input name="payment_instructions_ar" dir="rtl" label={t('branch_settings.payment_instructions_ar')} value={branchForm.payment_instructions_ar} error={form.fieldErrors.payment_instructions_ar} onChange={onBranchField} />
            <p className="text-xs text-text-muted md:col-span-2">{t('branch_settings.identity_hint')}</p>
          </div>
          {/* 013 B006-4: the main branch stays main until another branch is made main (§5 single main branch). */}
          <Checkbox
            label={t('branch_settings.set_main')}
            checked={branchForm.is_main}
            disabled={lockedMain}
            hint={lockedMain ? t('branch_settings.main_locked_hint') : undefined}
            onChange={(e) => setBranchForm({ ...branchForm, is_main: e.target.checked })}
          />
        </form>
      </Modal>

      {/* Room dialog */}
      <Modal
        open={roomModal !== null}
        onClose={() => setRoomModal(null)}
        title={roomModal?.mode === 'edit' ? t('rooms.edit_room') : t('rooms.add_room')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRoomModal(null)}>{t('common.cancel')}</Button>
            {roomModal?.mode !== 'edit' && (
              <Button variant="secondary" disabled={saving} onClick={() => void saveRoom(true)}>{t('common.save_and_add_another')}</Button>
            )}
            <Button type="submit" form="room-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="room-form" onSubmit={submitRoom} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input ref={roomNameRef} required name="name" label={t('rooms.name')} value={roomForm.name} error={form.fieldErrors.name} onChange={onRoomField} />
            <Input name="code" dir="ltr" label={t('rooms.code')} value={roomForm.code} error={form.fieldErrors.code} onChange={onRoomField} />
            <Select name="type" label={t('rooms.type')} value={roomForm.type} error={form.fieldErrors.type} onChange={onRoomField} options={ROOM_TYPES.map((v) => ({ value: v, label: t(`rooms.types.${v}`) }))} />
            <Input name="capacity" type="number" min={1} max={100} dir="ltr" label={t('rooms.capacity')} value={roomForm.capacity} error={form.fieldErrors.capacity} onChange={onRoomField} />
            <Select name="status" label={t('common.status')} value={roomForm.status} error={form.fieldErrors.status} onChange={onRoomField} options={ROOM_STATUSES.map((v) => ({ value: v, label: t(`rooms.statuses.${v}`) }))} />
            <Input name="notes" label={t('rooms.notes')} value={roomForm.notes} error={form.fieldErrors.notes} onChange={onRoomField} />
          </div>
        </form>
      </Modal>

      {/* Working-hours range dialog */}
      <Modal
        open={rangeDay !== null}
        onClose={() => setRangeDay(null)}
        title={rangeDay === null ? '' : `${t('hours.add_range')} — ${dayName(rangeDay)}`}
        // Live walk 2026-10-20: two time fields a row at the small size left each part 53 px — the hour, minute and
        // AM/PM were hidden behind the arrows.
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRangeDay(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="range-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="range-form" onSubmit={submitRange} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          <div className="grid grid-cols-2 gap-ds-4">
            <TimeField required name="start_time" label={t('hours.start')} value={rangeForm.start_time} error={form.fieldErrors.start_time} onChange={onRangeTime('start_time')} />
            <TimeField required name="end_time" label={t('hours.end')} value={rangeForm.end_time} error={form.fieldErrors.end_time} onChange={onRangeTime('end_time')} />
            <TimeField name="break_start" label={t('hours.break_start')} value={rangeForm.break_start} error={form.fieldErrors.break_start} onChange={onRangeTime('break_start')} />
            <TimeField name="break_end" label={t('hours.break_end')} value={rangeForm.break_end} error={form.fieldErrors.break_end} onChange={onRangeTime('break_end')} />
          </div>
        </form>
      </Modal>

      {/* Edit-range dialog (015 US5) */}
      <Modal
        open={editRange !== null}
        onClose={() => setEditRange(null)}
        title={editRange === null ? '' : `${t('branch_settings.edit_range')} — ${dayName(editRange.day_of_week)}`}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditRange(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="edit-range-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="edit-range-form" onSubmit={submitEdit} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          <div className="grid grid-cols-2 gap-ds-4">
            <TimeField required name="start_time" label={t('hours.start')} value={rangeForm.start_time} error={form.fieldErrors.start_time} onChange={onRangeTime('start_time')} />
            <TimeField required name="end_time" label={t('hours.end')} value={rangeForm.end_time} error={form.fieldErrors.end_time} onChange={onRangeTime('end_time')} />
            <TimeField name="break_start" label={t('hours.break_start')} value={rangeForm.break_start} error={form.fieldErrors.break_start} onChange={onRangeTime('break_start')} />
            <TimeField name="break_end" label={t('hours.break_end')} value={rangeForm.break_end} error={form.fieldErrors.break_end} onChange={onRangeTime('break_end')} />
          </div>
          {matchingDays.length > 0 && (
            <Checkbox
              label={t('branch_settings.apply_to_matching')}
              hint={matchingDays.map((h) => dayName(h.day_of_week)).join(', ')}
              checked={applyMatching}
              onChange={(e) => setApplyMatching(e.target.checked)}
            />
          )}
        </form>
      </Modal>

      {/* Copy-day dialog (015 US5) */}
      <Modal
        open={copyDay !== null}
        onClose={() => setCopyDay(null)}
        title={copyDay === null ? '' : `${t('branch_settings.copy_to')} — ${dayName(copyDay)}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCopyDay(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="copy-hours-form" disabled={copyTargets.length === 0} isLoading={saving}>{t('branch_settings.copy_action')}</Button>
          </>
        }
      >
        <form id="copy-hours-form" onSubmit={submitCopy} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          <p className="text-md text-text-secondary">{t('branch_settings.copy_to_hint', { day: copyDay === null ? '' : dayName(copyDay) })}</p>
          <div className="flex flex-wrap gap-ds-2">
            {DAYS.filter((d) => d !== copyDay).map((d) => (
              <Chip key={d} size="md" pressed={copyTargets.includes(d)} onClick={() => toggleTarget(d)}>
                <span>{dayName(d)}</span>
                <span className="text-sm text-text-faint tabular-nums">{rangesText(d)}</span>
              </Chip>
            ))}
          </div>
        </form>
      </Modal>

      {/* Copy-holidays dialog (015 US5) */}
      <Modal
        open={copyHolidaysOpen}
        onClose={() => setCopyHolidaysOpen(false)}
        title={t('branch_settings.copy_holidays')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCopyHolidaysOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" form="copy-holidays-form" disabled={!copySource} isLoading={saving}>{t('branch_settings.copy_action')}</Button>
          </>
        }
      >
        <form id="copy-holidays-form" onSubmit={submitCopyHolidays} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          <Select
            name="source_branch_id"
            label={t('branch_settings.copy_holidays_from')}
            hint={t('branch_settings.copy_holidays_hint')}
            value={copySource}
            error={form.fieldErrors.source_branch_id}
            onChange={(e) => setCopySource(e.target.value)}
            options={otherBranches.map((b) => ({ value: b.id, label: branchesApi.branchName(b, i18n.language) }))}
          />
        </form>
      </Modal>

      {/* Holiday dialog */}
      <Modal
        open={holidayOpen}
        onClose={() => setHolidayOpen(false)}
        title={t('holidays.add_holiday')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setHolidayOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="secondary" disabled={saving} onClick={() => void saveHoliday(true)}>{t('common.save_and_add_another')}</Button>
            <Button type="submit" form="holiday-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="holiday-form" onSubmit={submitHoliday} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          <Input ref={holidayNameRef} required name="name" label={t('holidays.name')} value={holidayForm.name} error={form.fieldErrors.name} onChange={(e) => { setHolidayForm({ ...holidayForm, name: e.target.value }); form.clearField('name'); }} />
          <Input required type="date" name="date" dir="ltr" label={t('holidays.date')} value={holidayForm.date} error={form.fieldErrors.date} onChange={(e) => { setHolidayForm({ ...holidayForm, date: e.target.value }); form.clearField('date'); setClashDates(null); }} />
          <Input
            type="date"
            name="end_date"
            dir="ltr"
            label={t('branch_settings.holiday_to')}
            value={holidayForm.end_date}
            min={holidayForm.date || undefined}
            error={form.fieldErrors.end_date ?? (clashDates ? t('branch_settings.holiday_clash', { dates: clashDates.map(formatDate).join(', ') }) : undefined)}
            onChange={(e) => { setHolidayForm({ ...holidayForm, end_date: e.target.value }); form.clearField('end_date'); setClashDates(null); }}
          />
          <Checkbox label={t('holidays.recurring')} checked={holidayForm.is_recurring} onChange={(e) => setHolidayForm({ ...holidayForm, is_recurring: e.target.checked })} />
        </form>
      </Modal>

      {/* Delete confirmation */}
      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={t('common.confirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={performDelete} isLoading={saving}>{t('common.delete')}</Button>
          </>
        }
      >
        {form.banner && <Alert variant="error" className="mb-ds-3">{form.banner}</Alert>}
        <p className="text-md text-text">{t('branch_settings.delete_confirm', { name: confirm?.label ?? '' })}</p>
      </Modal>
    </div>
  );
}
