import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Megaphone, Volume2 } from 'lucide-react';
import * as appointmentsApi from '../api/appointments';
import { useAuth } from '../context/AuthContext';
import { localToday } from '../utils/date';
import { namePair } from '../utils/names';
import { useFormatTime } from '../utils/time';
import { Alert, Button } from '../components/ui';
import { playChime, unlockSound } from '../components/appointments/callSound';
import { CALL_POLL_MS } from '../components/appointments/useCallWatcher';

/** The latest call large, and this many before it. */
const PREVIOUS = 5;

/**
 * 041 (MVP v1.40 §8 rule 26; spec US5, FR-015–FR-017): the waiting-hall screen — a browser on a TV in the hall, signed in with a
 * staff account that may read appointments. The latest call large (ticket, doctor, room) and the five before it, **never a patient
 * name, file number or phone** (the feed has none). It polls every 5 s while visible and chimes on a new call once *Start* was
 * pressed (browsers allow sound only after a click). Without the branch's `display` mode it says the screen is off.
 */
export default function WaitingDisplay() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const fmt = useFormatTime();
  const [mode, setMode] = useState<appointmentsApi.CallMode | null>(null);
  const [calls, setCalls] = useState<appointmentsApi.CallEntry[]>([]);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef<string | null | undefined>(undefined);
  const sound = useRef(false);

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const answer = await appointmentsApi.calls({ branch_id: user?.branch_id, date: localToday() });
        if (stopped) return;
        setFailed(false);
        setMode(answer.call_mode);
        setCalls(answer.calls);
        const newest = answer.calls[0]?.called_at ?? null;
        const known = latest.current;
        latest.current = newest;
        if (known !== undefined && newest !== null && newest !== known && sound.current) playChime();
      } catch {
        if (!stopped) setFailed(true);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), CALL_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [user?.branch_id]);

  const start = () => {
    unlockSound();
    sound.current = true;
    setStarted(true);
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  const doctor = (call: appointmentsApi.CallEntry) => namePair(call.provider.name, call.provider.name_ar, i18n.language).primary;
  const timeOf = (iso: string) => fmt(new Date(iso).toTimeString().slice(0, 5));
  const [now, ...before] = calls;

  return (
    <main className="flex min-h-screen flex-col gap-ds-6 bg-bg p-ds-8 text-text">
      <header className="flex flex-wrap items-center justify-between gap-ds-4">
        <h1 className="flex items-center gap-ds-3 text-h2 font-bold">
          <Megaphone className="h-8 w-8 text-primary" aria-hidden="true" />
          {t('waiting_display.title')}
        </h1>
        {!started && mode === 'display' && (
          <Button onClick={start}>
            <Volume2 className="h-5 w-5" aria-hidden="true" />
            {t('waiting_display.start')}
          </Button>
        )}
      </header>

      {failed && <Alert variant="error">{t('waiting_display.offline')}</Alert>}

      {mode !== null && mode !== 'display' ? (
        <Alert variant="info">
          <p className="font-semibold">{t('waiting_display.off')}</p>
          <p>{t('waiting_display.off_hint')}</p>
        </Alert>
      ) : mode === 'display' && !now ? (
        <p className="text-h3 text-text-secondary">{t('waiting_display.no_calls')}</p>
      ) : now ? (
        <>
          <section aria-live="polite" data-testid="latest-call" className="flex flex-col items-center gap-ds-4 rounded-lg border border-border bg-surface p-ds-8 text-center shadow-md">
            <p className="text-h3 text-text-secondary">{t('waiting_display.now_calling')}</p>
            <p className="text-[160px] font-bold leading-none tabular-nums text-primary">{now.ticket_number ?? '—'}</p>
            <p className="text-h2 font-semibold">{doctor(now)}</p>
            {now.room && <p className="text-h3 text-text-secondary">{now.room.name}</p>}
          </section>
          {before.length > 0 && (
            <section aria-label={t('waiting_display.previous')}>
              <h2 className="mb-ds-3 text-h3 text-text-secondary">{t('waiting_display.previous')}</h2>
              <ul className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2 lg:grid-cols-5">
                {before.slice(0, PREVIOUS).map((call) => (
                  <li key={call.appointment_id} data-testid="previous-call" className="rounded-md border border-border bg-surface p-ds-4 text-center">
                    <p className="text-[48px] font-bold leading-none tabular-nums">{call.ticket_number ?? '—'}</p>
                    <p className="mt-ds-2 font-semibold">{doctor(call)}</p>
                    {call.room && <p className="text-sm text-text-secondary">{call.room.name}</p>}
                    <p className="text-sm text-text-secondary tabular-nums">{timeOf(call.called_at)}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : null}
    </main>
  );
}
