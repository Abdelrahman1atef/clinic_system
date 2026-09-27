import { createContext, useCallback, useContext, useState } from 'react';

export interface DocumentsRefresh {
  /** Changes every time a document of the patient is uploaded, edited, archived or restored. */
  version: number;
  /** Announce such a change — every documents view under the same provider reloads. */
  bump: () => void;
}

/**
 * 013 B012-7 (research R9): one signal for the documents views of a patient — the profile's Documents list,
 * the timeline and viewer, the dental chart's tooth card, the visit's documents card — which live in
 * different subtrees. Without a provider a view falls back to its own counter and just reloads itself.
 */
export const DocumentsRefreshContext = createContext<DocumentsRefresh | null>(null);

export const useDocumentsRefresh = (): DocumentsRefresh => {
  const shared = useContext(DocumentsRefreshContext);
  const [local, setLocal] = useState(0);
  const localBump = useCallback(() => setLocal((v) => v + 1), []);
  return shared ?? { version: local, bump: localBump };
};
