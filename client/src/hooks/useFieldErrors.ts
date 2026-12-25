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
  /** Field messages the form can state itself, before any request: no banner, and focus moves to the first field. */
  showFieldErrors: (errors: Record<string, string>) => void;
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

  /**
   * A corrected field drops its message — every message, not only the first. The envelope keeps one entry per refusal, so a list left
   * holding the old entries leaves sentences on screen after the person has fixed what they complained about, which tells them their
   * correction did not work.
   */
  const clearField = useCallback((name: string) => {
    setFieldErrors((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
    setFieldErrorList((prev) => (prev.some((entry) => entry.field === name) ? prev.filter((entry) => entry.field !== name) : prev));
  }, []);

  const reset = useCallback(() => {
    setFieldErrors({});
    setFieldErrorList([]);
    setBanner(null);
  }, []);

  /**
   * A refusal the form makes itself, before it sends anything. The messages are the caller's — each one names its own field — so no
   * summary is shown: a banner repeating "check the form" over a form that already says what is wrong is the sentence this exists to
   * remove. Focus moves to the first field, as it does for the server's own refusal.
   */
  const showFieldErrors = useCallback((errors: Record<string, string>) => {
    setFieldErrors(errors);
    // The list is the server's; a refusal the form makes itself replaces it rather than standing beside it.
    setFieldErrorList([]);
    setBanner(null);
    if (Object.keys(errors).length > 0) setFocusToken((n) => n + 1);
  }, []);

  return { fieldErrors, fieldErrorList, banner, setFromError, clearField, reset, showFieldErrors };
};
