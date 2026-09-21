import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../api/client';

export interface FieldErrorsState {
  /** Message per field name, from the server's validation envelope. */
  fieldErrors: Record<string, string>;
  /** Summary banner text (server message or a generic fallback). */
  banner: string | null;
  setFromError: (err: unknown) => void;
  clearField: (name: string) => void;
  reset: () => void;
}

/**
 * Maps an ApiError onto form controls: each field gets its own message via the
 * control's `error` prop and the summary shows in an <Alert> (clarification Q3).
 */
export const useFieldErrors = (): FieldErrorsState => {
  const { t } = useTranslation();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);

  const setFromError = useCallback(
    (err: unknown) => {
      if (isApiError(err)) {
        setFieldErrors(err.fieldErrors);
        setBanner(err.message || t('errors.unexpected'));
      } else {
        setFieldErrors({});
        setBanner(t('errors.unexpected'));
      }
    },
    [t]
  );

  const clearField = useCallback((name: string) => {
    setFieldErrors((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    setFieldErrors({});
    setBanner(null);
  }, []);

  return { fieldErrors, banner, setFromError, clearField, reset };
};
