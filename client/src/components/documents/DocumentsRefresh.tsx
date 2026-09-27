import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { DocumentsRefreshContext } from './documents-refresh';

/** Shares one documents-changed signal with every documents view below it (see documents-refresh.ts). */
export const DocumentsRefreshProvider = ({ children }: { children: ReactNode }) => {
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const value = useMemo(() => ({ version, bump }), [version, bump]);
  return <DocumentsRefreshContext.Provider value={value}>{children}</DocumentsRefreshContext.Provider>;
};
