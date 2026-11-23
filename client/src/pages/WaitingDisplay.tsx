import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Megaphone, Volume2, VolumeX } from 'lucide-react';
import type { CallMode } from '../api/appointments';
import * as waitingDisplayApi from '../api/waitingDisplay';
import { isApiError } from '../api/client';
import { namePair } from '../utils/names';
import { useFormatTime } from '../utils/time';
import { Alert, Button } from '../components/ui';
import { playChime, unlockSound } from '../components/appointments/callSound';
import { CALL_POLL_MS } from '../components/appointments/useCallWatcher';

/** The latest call large, and this many before it. */
const PREVIOUS = 5;

const storedKey = (): string | null => {
  try {
    return localStorage.getItem(waitingDisplayApi.DISPLAY_KEY_STORAGE);
  } catch {
    return null;
  }
};

const keepKey = (key: string | null) => {
  try {
    if (key) localStorage.setItem(waitingDisplayApi.DISPLAY_KEY_STORAGE, key);
    else localStorage.removeItem(waitingDisplayApi.DISPLAY_KEY_STORAGE);
  } catch {
    // Private mode / blocked storage: the screen keeps working until it is reloaded.
  }
};

/**
 * 041 (MVP v1.40 §8 rule 26; spec US5, FR-015–FR-017): the waiting-hall screen — a browser on a TV in the hall. The latest call
 * large (ticket, doctor, room) and the five before it, **never a patient name, file number or phone** (the feed has none). It
 * polls every 5 s while visible and chimes on a new call once *Start* was pressed (browsers allow sound only after a click).
 * Without the branch's `display` mode it says the screen is off.
 *
 * 044 (MVP v1.42; audit 2026-10-25 TEN-01): the TV no longer holds a staff session. It opens with the hall-screen link from
 * Branch settings: the key in `#key=` is kept in this browser (and dropped from the address bar), and only the calls feed
 * accepts it. A removed link stops the screen.
 */
export default function WaitingDisplay() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const fmt = useFormatTime();
  const [key, setKey] = useState<string | null>(() => {
    const fromLink = new URLSearchParams(location.hash.replace(/^#/, '')).get('key');
    if (fromLink) keepKey(fromLink);
    return fromLink ?? storedKey();
  });
  const [revoked, setRevoked] = useState(false);
  const [mode, setMode] = useState<CallMode | null>(null);
  const [calls, setCalls] = useState<waitingDisplayApi.HallCall[]>([]);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef<string | null | undefined>(undefined);
  const sound = useRef(false);

  // The key never stays in the address bar (a screenshot or a shared tab would carry it).
  useEffect(() => {
    if (location.hash) navigate(location.pathname, { replace: true });
  }, [location.hash, location.pathname, navigate]);

  useEffect(() => {
    if (!key) return;
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const poll = async () => {
      if (stopped || document.visibilityState === 'hidden') return;
      try {
        const answer = await waitingDisplayApi.calls(key as string);
        if (stopped) return;
        setFailed(false);
        setMode(answer.call_mode);
        setCalls(answer.calls);
        const newest = answer.calls[0]?.called_at ?? null;
        const known = latest.current;
        latest.current = newest;
        if (known !== undefined && newest !== null && newest !== known && sound.current) playChime({ loud: true });
      } catch (err) {
        if (stopped) return;
        if (isApiError(err) && (err.status === 401 || err.status === 403)) {
          stopped = true;
          clearInterval(timer);
          keepKey(null);
          setKey(null);
          setRevoked(true);
          return;
        }
        setFailed(true);
      }
    };
    void poll();
    timer = setInterval(() => void poll(), CALL_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [key]);

  const start = () => {
    unlockSound();
    sound.current = true;
    setStarted(true);
    // The click that unlocks sound plays it once, so whoever starts the screen hears that it works.
    playChime({ loud: true });
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  const doctor = (call: waitingDisplayApi.HallCall) => namePair(call.provider.name, call.provider.name_ar, i18n.language).primary;
  const timeOf = (iso: string) => fmt(new Date(iso).toTimeString().slice(0, 5));
  const [now, ...before] = calls;

  return (
    <main className="flex min-h-screen flex-col gap-ds-6 bg-bg p-ds-8 text-text">
      <header className="flex flex-wrap items-center justify-between gap-ds-4">
        <h1 className="flex items-center gap-ds-3 text-h2 font-bold">
          <Megaphone className="h-8 w-8 text-primary" aria-hidden="true" />
          {t('waiting_display.title')}
        </h1>
        {started && key && mode === 'display' && (
          <div className="flex items-center gap-ds-3">
            <span className="inline-flex items-center gap-ds-2 text-md font-semibold text-success" data-testid="sound-on">
              <Volume2 className="h-5 w-5" aria-hidden="true" />
              {t('waiting_display.sound_on')}
            </span>
            <Button variant="secondary" size="sm" onClick={() => playChime({ loud: true })}>{t('waiting_display.test_sound')}</Button>
          </div>
        )}
      </header>

      {/* Owner's request 2026-11-23: the screen must chime on each call. Browsers play sound only after a click on the page, so
          until someone presses the button the screen says so in large type (also after the TV reloads). */}
      {!started && key && mode === 'display' && (
        <section className="flex flex-col items-center gap-ds-4 rounded-lg border-2 border-warning bg-warning-bg p-ds-7 text-center" data-testid="sound-needed">
          <VolumeX className="h-12 w-12 text-warning-text" aria-hidden="true" />
          <p className="text-h2 font-bold text-text">{t('waiting_display.sound_needed')}</p>
          <p className="text-h3 text-text-secondary">{t('waiting_display.sound_needed_hint')}</p>
          <Button onClick={start} className="px-ds-7 text-h3">
            <Volume2 className="h-6 w-6" aria-hidden="true" />
            {t('waiting_display.start')}
          </Button>
        </section>
      )}

      {revoked ? (
        <Alert variant="warning">
          <p className="font-semibold">{t('waiting_display.revoked')}</p>
          <p>{t('waiting_display.revoked_hint')}</p>
        </Alert>
      ) : !key ? (
        <Alert variant="info">
          <p className="font-semibold">{t('waiting_display.no_link')}</p>
          <p>{t('waiting_display.no_link_hint')}</p>
        </Alert>
      ) : null}

      {failed && <Alert variant="error">{t('waiting_display.offline')}</Alert>}

      {!key ? null : mode !== null && mode !== 'display' ? (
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
