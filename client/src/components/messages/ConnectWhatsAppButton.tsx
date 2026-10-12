import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as communicationApi from '../../api/communication';
import { isApiError } from '../../api/client';
import { Alert, Button, useToast } from '../ui';
import { listenForSignup, loadFacebookSdk, requestSignupCode, type SignupSession } from './facebook-sdk';

const SESSION_WAIT_MS = 5000;

/**
 * 027 (MVP v1.22 §25 P3, research R6): *Connect WhatsApp* — Meta's Embedded Signup. The SDK loads when the button is
 * pressed; Meta hands back a one-time code and, by message, the ids it created; the server does the rest. The clinic never
 * sees or types a token.
 */
export default function ConnectWhatsAppButton({ config, onConnected }: { config: communicationApi.EmbeddedSignupConfig; onConnected: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef<SignupSession | null>(null);
  const waiter = useRef<((s: SignupSession) => void) | null>(null);

  useEffect(
    () =>
      listenForSignup(
        (s) => {
          session.current = s;
          waiter.current?.(s);
        },
        () => setBusy(false)
      ),
    []
  );

  const waitForSession = () =>
    new Promise<SignupSession | null>((resolve) => {
      if (session.current) return resolve(session.current);
      const timer = setTimeout(() => resolve(null), SESSION_WAIT_MS);
      waiter.current = (s) => {
        clearTimeout(timer);
        resolve(s);
      };
      return undefined;
    });

  const start = async () => {
    setBusy(true);
    setError(null);
    session.current = null;
    try {
      const sdk = await loadFacebookSdk(config);
      const code = await requestSignupCode(sdk, config);
      if (!code) return;
      const finished = await waitForSession();
      if (!finished) throw new Error('no_session');
      await communicationApi.connectWhatsApp({ code, ...finished });
      toast.show({ variant: 'success', message: t('communication.channels.connected_toast') });
      onConnected();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('communication.channels.connect_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-ds-2">
      <Button type="button" variant="primary" onClick={() => void start()} disabled={busy}>
        {busy ? t('communication.channels.connecting') : t('communication.channels.connect_whatsapp')}
      </Button>
      {error ? <Alert variant="error">{error}</Alert> : null}
    </div>
  );
}
