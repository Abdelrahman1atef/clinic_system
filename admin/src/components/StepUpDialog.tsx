import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal } from '@clinic/ui';
import * as authApi from '../api/auth';
import * as passkeyApi from '../api/passkeys';
import { setStepUpHandler } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';

/**
 * 027 (MVP v1.22 §25 P5, contracts/ui.md): sensitive actions ask for the credential again. The API answers 403
 * `step_up_required`; the client library hands the request here, the administrator re-enters it, and the action
 * continues (the request is repeated once). One entry, a dialog over the action — never a separate screen.
 * 028 US10: an administrator with a passkey can confirm with it instead (one button; the browser prompt does the rest).
 *
 * #694: that credential is the **password**, not a code - the second factor is gone, and a live session alone must not be enough for an action that
 * reaches every clinic. This is a re-entry: it creates no session, and it is not satisfied by having signed in a minute ago.
 */
const StepUpContext = createContext<{ ask: () => Promise<boolean> } | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export const useStepUp = () => {
  const context = useContext(StepUpContext);
  if (!context) throw new Error('useStepUp must be used inside <StepUpProvider>');
  return context;
};

export function StepUpProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [hasPasskey, setHasPasskey] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const { fieldErrors, banner, setFromError, reset } = useFieldErrors();

  const close = useCallback(
    (ok: boolean) => {
      setOpen(false);
      setPassword('');
      reset();
      resolver.current?.(ok);
      resolver.current = null;
    },
    [reset]
  );

  const ask = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        // A second request waiting for the same prompt shares the open dialog.
        const previous = resolver.current;
        resolver.current = (ok) => {
          previous?.(ok);
          resolve(ok);
        };
        setOpen(true);
      }),
    []
  );

  useEffect(() => {
    setStepUpHandler(ask);
    return () => setStepUpHandler(null);
  }, [ask]);

  // Offer the passkey only to someone who has one and whose browser can use it; any failure here just hides the button.
  useEffect(() => {
    if (!open || !passkeyApi.isSupported()) return;
    let cancelled = false;
    passkeyApi
      .list()
      .then((items) => !cancelled && setHasPasskey(items.length > 0))
      .catch(() => !cancelled && setHasPasskey(false));
    return () => {
      cancelled = true;
    };
  }, [open]);

  const withPasskey = async () => {
    reset();
    setLoading(true);
    try {
      await passkeyApi.stepUp();
      close(true);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setLoading(true);
    try {
      await authApi.stepUp(password);
      close(true);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <StepUpContext.Provider value={{ ask }}>
      {children}
      <Modal
        open={open}
        onClose={() => close(false)}
        title={t('stepup.title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" type="button" onClick={() => close(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="step-up-form" isLoading={loading}>
              {t('stepup.confirm')}
            </Button>
          </>
        }
      >
        <form id="step-up-form" onSubmit={submit} className="space-y-ds-4" noValidate>
          <p className="text-md text-text-secondary">{t('stepup.explain')}</p>
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input
            name="password"
            type="password" revealable
            autoComplete="current-password"
            required
            label={t('stepup.password_label')}
            hint={t('stepup.password_hint')}
            value={password}
            error={fieldErrors.password}
            onChange={(e) => setPassword(e.target.value)}
            dir="ltr"
          />
          {hasPasskey && (
            <Button type="button" variant="secondary" className="w-full" disabled={loading} onClick={() => void withPasskey()}>
              {t('stepup.use_passkey')}
            </Button>
          )}
        </form>
      </Modal>
    </StepUpContext.Provider>
  );
}
