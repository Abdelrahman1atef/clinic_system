import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as messagesApi from '../../api/messages';
import { isApiError } from '../../api/client';
import { useToast } from '../ui';

/**
 * 023 US3 scenario 3 (contracts/ui.md *MessageHistory* — *Resend*): sends a failed or skipped message again. One click,
 * no confirmation — the original is never changed and the new message is queued to the patient's current recipient.
 * Success: toast *Message queued again* and `onResent` (the caller reloads its list); a refusal shows the server's own
 * translated reason (opted out, invalid number, rate limit…) as a toast.
 */
export function useResendMessage(onResent: (message: messagesApi.Message) => void) {
  const { t } = useTranslation();
  const toast = useToast();
  const [resending, setResending] = useState<string | null>(null);
  const busy = useRef(false);

  const resend = useCallback(
    async (message: messagesApi.Message) => {
      if (busy.current) return;
      busy.current = true;
      setResending(message.id);
      try {
        const created = await messagesApi.resend(message.id);
        toast.show({ variant: 'success', message: t('messages.resent_toast') });
        onResent(created);
      } catch (err) {
        toast.show({ variant: 'error', message: isApiError(err) && err.message ? err.message : t('errors.unexpected') });
      } finally {
        busy.current = false;
        setResending(null);
      }
    },
    [onResent, t, toast]
  );

  return { resending, resend };
}
