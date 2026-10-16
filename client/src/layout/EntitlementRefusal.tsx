import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../components/ui';
import { ENTITLEMENT_REFUSED_EVENT, PLAN_LIMIT_REACHED_EVENT } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { contactLine, formatLimitValue } from '../components/plan/limits';
import { LIMIT_KEYS, type LimitKey, type UpgradeHint } from '../api/plan';

interface PlanLimitDetail {
  message?: string;
  background?: boolean;
  limit?: string;
  allowed?: number;
  used?: number;
  upgrade_hint?: Partial<UpgradeHint>;
}

/**
 * 028: shows the server's translated "not in your plan" message as a toast whenever a call is refused for it, and — when a
 * creating call is refused because a plan limit is reached (§25 P36) — a toast that says which limit, how many the plan allows
 * and how many are used, then who to ask: the Owner gets the support contacts, everyone else is told to ask the Owner. The form
 * the user was filling stays as it was (nothing here touches it).
 */
export default function EntitlementRefusal() {
  const toast = useToast();
  const { t } = useTranslation();
  const { user } = useAuth();
  const isOwner = !!user?.roles?.includes('owner');

  useEffect(() => {
    const onRefused = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; background?: boolean }>).detail;
      if (detail?.message && !detail.background) toast.show({ variant: 'warning', message: detail.message });
    };
    window.addEventListener(ENTITLEMENT_REFUSED_EVENT, onRefused);
    return () => window.removeEventListener(ENTITLEMENT_REFUSED_EVENT, onRefused);
  }, [toast]);

  useEffect(() => {
    const onLimit = (event: Event) => {
      const detail = (event as CustomEvent<PlanLimitDetail>).detail;
      if (!detail || detail.background) return;
      const key = (LIMIT_KEYS as readonly string[]).includes(detail.limit ?? '') ? (detail.limit as LimitKey) : null;
      if (!key || typeof detail.allowed !== 'number' || typeof detail.used !== 'number') {
        if (detail.message) toast.show({ variant: 'warning', message: detail.message });
        return;
      }
      const contact = contactLine(detail.upgrade_hint);
      const hint = isOwner && contact ? t('planUsage.toast.owner', { contact }) : t('planUsage.toast.other');
      const what = t('planUsage.toast.limit', {
        allowed: formatLimitValue(key, detail.allowed),
        used: formatLimitValue(key, detail.used),
        limit: t(`planUsage.toast.names.${key}`),
      });
      toast.show({ variant: 'warning', message: `${what} ${hint}` });
    };
    window.addEventListener(PLAN_LIMIT_REACHED_EVENT, onLimit);
    return () => window.removeEventListener(PLAN_LIMIT_REACHED_EVENT, onLimit);
  }, [toast, t, isOwner]);

  return null;
}
