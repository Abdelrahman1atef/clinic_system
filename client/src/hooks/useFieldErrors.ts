import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError, type FieldErrorEntry } from '../api/client';

export interface FieldErrorsState {
  /** Message per field name, from the server's validation envelope. */
  fieldErrors: Record<string, string>;
  /** Every entry of that envelope, in the server's order — a field may carry more than one refusal. */
  fieldErrorList: FieldErrorEntry[];
  /** Summary banner text (server message or a generic fallback). */
  banner: string | null;
  setFromError: (err: unknown) => void;
  clearField: (name: string) => void;
  reset: () => void;
}

/**
 * 014 FR-002 (audit S001-1): moves focus to the first control marked invalid — inside the top-most open dialog when
 * there is one, else the page — and scrolls it into view. A group (e.g. a SegmentedControl) hands focus to its
 * current tab stop.
 */
export const focusFirstInvalid = () => {
  const dialogs = Array.from(document.querySelectorAll('dialog[open]'));
  const scope: ParentNode = dialogs[dialogs.length - 1] ?? document.querySelector('main') ?? document;
  const invalid = scope.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!invalid) return;
  const focusable = invalid.matches('input, select, textarea, button, [tabindex]')
    ? invalid
    : (invalid.querySelector<HTMLElement>('[tabindex="0"], input, select, textarea, button') ?? invalid);
  focusable.focus({ preventScroll: true });
  invalid.scrollIntoView?.({ block: 'center' });
};

/**
 * Maps an ApiError onto form controls: each field gets its own message via the
 * control's `error` prop and the summary shows in an <Alert> (clarification Q3).
 */
export const useFieldErrors = (): FieldErrorsState => {
  const { t } = useTranslation();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [fieldErrorList, setFieldErrorList] = useState<FieldErrorEntry[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  // Bumped whenever a response brings field errors, so the effect below runs after they are on screen.
  const [focusToken, setFocusToken] = useState(0);

  useEffect(() => {
    if (focusToken > 0) focusFirstInvalid();
  }, [focusToken]);

  const setFromError = useCallback(
    (err: unknown) => {
      if (isApiError(err)) {
        setFieldErrors(err.fieldErrors);
        setFieldErrorList(err.fieldErrorList);
        setBanner(err.message || t('errors.unexpected'));
        if (Object.keys(err.fieldErrors).length > 0) setFocusToken((n) => n + 1);
      } else {
        setFieldErrors({});
        setFieldErrorList([]);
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
    setFieldErrorList([]);
    setBanner(null);
  }, []);

  return { fieldErrors, fieldErrorList, banner, setFromError, clearField, reset };
};
