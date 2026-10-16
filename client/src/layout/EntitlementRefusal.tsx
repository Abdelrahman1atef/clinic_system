import { useEffect } from 'react';
import { useToast } from '../components/ui';
import { ENTITLEMENT_REFUSED_EVENT } from '../api/client';

/** 028: shows the server's translated "not in your plan" message as a toast whenever a call is refused for it. */
export default function EntitlementRefusal() {
  const toast = useToast();
  useEffect(() => {
    const onRefused = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; background?: boolean }>).detail;
      if (detail?.message && !detail.background) toast.show({ variant: 'warning', message: detail.message });
    };
    window.addEventListener(ENTITLEMENT_REFUSED_EVENT, onRefused);
    return () => window.removeEventListener(ENTITLEMENT_REFUSED_EVENT, onRefused);
  }, [toast]);
  return null;
}
