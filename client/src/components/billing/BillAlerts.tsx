import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as billingApi from '../../api/billing';
import { usePermissions } from '../../hooks/usePermissions';
import { usePreference } from '../../preferences/store';
import { namePair } from '../../utils/names';
import { playChime } from '../appointments/callSound';
import { POLL_INTERVAL_MS } from '../appointments/todayGroups';
import { useToast } from '../ui';
import { invoicePath } from './status';

/** How many rows the home card reads (and watches for new ones); the badge uses the answer's `count`. */
export const CARD_ROWS = 5;
/** The pop-up stays long enough to be read from across the desk. */
const POPUP_MS = 20_000;

interface BillAlertsState {
  /** The reader is desk staff (Invoices Read + Payments Create): the card, badge and pop-ups exist only for them. */
  eligible: boolean;
  loaded: boolean;
  count: number;
  items: billingApi.ToCollectRow[];
  currency: string;
  refresh: () => void;
}

const IDLE: BillAlertsState = { eligible: false, loaded: false, count: 0, items: [], currency: '', refresh: () => undefined };
const BillAlertsContext = createContext<BillAlertsState>(IDLE);

/** 060 (MVP v1.60 §12 rule 40): the desk's bills to collect — the home card, the *Invoices* badge and the pop-up share one poll. */
export const useBillAlerts = () => useContext(BillAlertsContext);

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * Reads `GET /billing/to-collect?take=5` every 30 s while the tab is visible and when it becomes visible (the Today board's pattern,
 * no new transport). The first answer is the baseline; a row id not seen before — kept per tab — raises a pop-up with *Take payment*
 * and, unless switched off (`bill_alert_sound`), the call chime (browsers play it only after the page was clicked once).
 */
export function BillAlertsProvider({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const sound = usePreference('bill_alert_sound');
  const eligible = can('invoices', 'read') && can('payments', 'create');
  const [data, setData] = useState<billingApi.ToCollectPage | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const sequence = useRef(0);
  const soundRef = useRef(sound);
  soundRef.current = sound;

  const announce = useCallback(
    (row: billingApi.ToCollectRow, currency: string) => {
      const name = namePair(row.patient.name, row.patient.name_ar, i18n.language).primary;
      const doctor = row.doctor ? namePair(row.doctor.name, row.doctor.name_ar, i18n.language).primary : null;
      toast.show({
        variant: 'info',
        duration: POPUP_MS,
        message: t(doctor ? 'bill_alerts.popup_doctor' : 'bill_alerts.popup', { patient: name, amount: row.patient_balance, currency, doctor }),
        action: { label: t('bill_alerts.take'), onClick: () => navigate(invoicePath(row.id)) },
      });
      if (soundRef.current !== false) playChime();
    },
    [i18n.language, navigate, t, toast],
  );

  const refresh = useCallback(async () => {
    if (!eligible) return;
    const mine = ++sequence.current;
    try {
      const page = await billingApi.toCollect({ take: CARD_ROWS });
      if (mine !== sequence.current) return;
      if (seen.current === null) seen.current = new Set(page.items.map((r) => r.id));
      else {
        for (const row of page.items) {
          if (!seen.current.has(row.id)) {
            seen.current.add(row.id);
            announce(row, page.currency);
          }
        }
      }
      setData(page);
    } catch {
      // a missed poll is retried at the next one; the card keeps its last answer
    }
  }, [announce, eligible]);

  useEffect(() => {
    if (!eligible) return undefined;
    void refresh();
    const timer = setInterval(() => {
      if (visible()) void refresh();
    }, POLL_INTERVAL_MS);
    const onVisibility = () => {
      if (visible()) void refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [eligible, refresh]);

  const value = useMemo<BillAlertsState>(
    () => ({
      eligible,
      loaded: data !== null,
      count: data?.count ?? 0,
      items: data?.items ?? [],
      currency: data?.currency ?? '',
      refresh: () => void refresh(),
    }),
    [eligible, data, refresh],
  );
  return <BillAlertsContext.Provider value={value}>{children}</BillAlertsContext.Provider>;
}
