import { useCallback, useEffect, useState } from 'react';

/**
 * Issue #991: the accounting screens carry two audiences. A clinic owner reads money, a percentage and a date; an
 * accountant reconciling the book wants the identifiers the export carries. The screens show the first by default and
 * offer the second behind one switch, remembered per browser so it does not have to be found twice.
 */
const STORAGE_KEY = 'clinic.accounting.fullBook';

const read = (): boolean => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
};

export interface AccountantView {
  /** True when the reader asked for the full book: identifiers and internal keys are shown. */
  fullBook: boolean;
  toggle: () => void;
  set: (value: boolean) => void;
}

export const useAccountantView = (): AccountantView => {
  const [fullBook, setFullBook] = useState<boolean>(read);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(fullBook));
    } catch {
      // A browser that refuses storage keeps the choice for this visit only; that is not worth an error on screen.
    }
  }, [fullBook]);

  const toggle = useCallback(() => setFullBook((current) => !current), []);

  return { fullBook, toggle, set: setFullBook };
};
