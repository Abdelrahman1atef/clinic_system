import { useEffect, useRef } from 'react';
import * as appointmentsApi from '../../api/appointments';
import { noteInteraction, playChime } from './callSound';

/** 041 (research R8): how often an open board asks for new calls in the sound modes (≤ 10 s promised, spec FR-014). */
export const CALL_POLL_MS = 5_000;

export interface CallWatcherOptions {
  /** The branch's call mode; only `sound` and `display` watch. */
  mode: appointmentsApi.CallMode | undefined;
  branchId: string | undefined;
  /** The board's day (`YYYY-MM-DD`). */
  date: string;
  /** The viewer — their own calls never chime here. */
  userId: string | undefined;
  /** A new call arrived (anyone's): the board reloads to show it. */
  onNewCall: () => void;
}

/**
 * 041 (MVP v1.40 §8 rule 26; spec FR-014): in the `sound` and `display` modes an open waiting room polls the calls feed every
 * 5 s while visible; a call newer than the last one seen chimes (unless the viewer made it) and reloads the board. The first
 * answer is the starting point — what was already called never chimes.
 */
export function useCallWatcher({ mode, branchId, date, userId, onNewCall }: CallWatcherOptions) {
  const latest = useRef<string | null | undefined>(undefined);
  const callback = useRef(onNewCall);
  useEffect(() => {
    callback.current = onNewCall;
  }, [onNewCall]);

  useEffect(() => {
    if (mode !== 'sound' && mode !== 'display') return undefined;
    latest.current = undefined;
    let stopped = false;
    const mark = () => noteInteraction();
    window.addEventListener('pointerdown', mark, { once: true });
    window.addEventListener('keydown', mark, { once: true });

    const poll = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const { calls } = await appointmentsApi.calls({ branch_id: branchId, date });
        if (stopped) return;
        const known = latest.current;
        latest.current = calls[0]?.called_at ?? null;
        if (known === undefined) return;
        const fresh = calls.filter((c) => known === null || c.called_at > known);
        if (fresh.length === 0) return;
        if (fresh.some((c) => c.called_by_id !== userId)) playChime();
        callback.current();
      } catch {
        // The next poll tries again; the board keeps its own refresh.
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), CALL_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('pointerdown', mark);
      window.removeEventListener('keydown', mark);
    };
  }, [mode, branchId, date, userId]);
}
