import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal } from '@clinic/ui';
import * as authApi from '../api/auth';
import { setStepUpHandler } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';

/**
 * 027 (MVP v1.22 §25 P5, contracts/ui.md): sensitive actions ask for a fresh authenticator code. The API answers 403
 * `step_up_required`; the client library hands the request here, the administrator types one code, and the action
 * continues (the request is repeated once). One code entry, a dialog over the action — never a separate screen.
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
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const { fieldErrors, banner, setFromError, reset } = useFieldErrors();

  const close = useCallback(
    (ok: boolean) => {
      setOpen(false);
      setCode('');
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

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setLoading(true);
    try {
      await authApi.stepUp(code);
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
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
            label={t('signin.code')}
            hint={t('signin.code_hint')}
            value={code}
            error={fieldErrors.code}
            onChange={(e) => setCode(e.target.value)}
            dir="ltr"
          />
        </form>
      </Modal>
    </StepUpContext.Provider>
  );
}
