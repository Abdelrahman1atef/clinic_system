import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from '../../i18n';
import * as appointmentsApi from '../../api/appointments';
import { isApiError } from '../../api/client';
import { boardHeld } from './boardHold';
import { POLL_INTERVAL_MS } from './todayGroups';
import { VISIT_ACTIVITY_EVENT } from './clinicActivity';

export interface TodayBoardQuery {
  date?: string;
  branchId?: string;
  providerId?: string;
}

export interface TodayBoardState {
  data: appointmentsApi.TodayData | null;
  error: string | null;
  loading: boolean;
  /** When the last successful load arrived (the dashboard shows "Updated hh:mm"). */
  updatedAt: Date | null;
  /** Loads now — after the user's own action, or from a refresh button. */
  refresh: () => Promise<void>;
}

// Bug D8: a payment dialog open on a card holds the board — a reload could move the card and drop the dialog.
const visible = () => (typeof document === 'undefined' || document.visibilityState !== 'hidden') && !boardHeld();

/**
 * research R10 (FR-018): the Today board's data, polled every 30 s while the tab is visible and refreshed when the tab
 * becomes visible again. A late answer to an older query never overwrites a newer one.
 * An explicit date pins the board; omitting it follows the clinic day.
 */
export const useTodayBoard = ({ date, branchId, providerId }: TodayBoardQuery): TodayBoardState => {
  const [data, setData] = useState<appointmentsApi.TodayData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const next = await appointmentsApi.today({ ...(date ? { date } : {}), ...(branchId ? { branch_id: branchId } : {}), ...(providerId ? { provider_id: providerId } : {}) });
      if (seq !== sequence.current) return;
      setData(next);
      setError(null);
      setUpdatedAt(new Date());
    } catch (err) {
      if (seq === sequence.current) setError(isApiError(err) ? err.message : i18n.t('errors.unexpected'));
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }, [date, branchId, providerId]);

  // A new day or provider loads at once; the previous board stays on screen until the answer arrives.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (visible()) void refresh();
    }, POLL_INTERVAL_MS);
    const onVisibility = () => {
      if (visible()) void refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(VISIT_ACTIVITY_EVENT, onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(VISIT_ACTIVITY_EVENT, onVisibility);
    };
  }, [refresh]);

  return { data, error, loading, updatedAt, refresh };
};

export default useTodayBoard;
