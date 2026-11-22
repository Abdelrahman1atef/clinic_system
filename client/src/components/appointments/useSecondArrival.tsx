import { useState } from 'react';
import { isApiError } from '../../api/client';
import { secondArrivalsOf, type OpenArrival } from '../../api/appointments';
import { SecondArrivalDialog } from './SecondArrival';

/**
 * 067: catches a check-in refused for a second arrival. `intercept(err, retry)` is true when the error asked for the desk's
 * confirmation — the dialog opens, and *Check in again* runs `retry` (the same check-in with `confirmSecondArrival`).
 */
export function useSecondArrival() {
  const [pending, setPending] = useState<{ arrivals: OpenArrival[]; name?: string; retry: () => void } | null>(null);
  const intercept = (err: unknown, retry: () => void, name?: string) => {
    const arrivals = isApiError(err) && err.status === 409 ? secondArrivalsOf(err.details) : null;
    if (!arrivals) return false;
    setPending({ arrivals, name, retry });
    return true;
  };
  const dialog = pending ? (
    <SecondArrivalDialog
      arrivals={pending.arrivals}
      name={pending.name}
      onKeep={() => setPending(null)}
      onConfirm={() => {
        const { retry } = pending;
        setPending(null);
        retry();
      }}
    />
  ) : null;
  return { intercept, dialog };
}
