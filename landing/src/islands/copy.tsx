import { createContext, useContext, type ReactNode } from 'react';
import type { Copy } from '../i18n';

/** 031: an island's strings, passed in by its page for one language and shared with its parts. */
const CopyContext = createContext<Copy | null>(null);

export function CopyProvider({ copy, children }: { copy: Copy; children: ReactNode }) {
  return <CopyContext.Provider value={copy}>{children}</CopyContext.Provider>;
}

export const useCopy = (): Copy => {
  const copy = useContext(CopyContext);
  if (!copy) throw new Error('useCopy outside a CopyProvider');
  return copy;
};
