import { createContext, useCallback, useContext, useState } from 'react';

export interface MessagesRefresh {
  /** Changes every time a message to the patient is queued (the `messages-changed` signal). */
  version: number;
  /** Announce it — every message view under the same provider reloads. */
  bump: () => void;
}

/**
 * 023 contracts/ui.md *SendMessageDialog* (`messages-changed`), on the 013 documents signal: the send dialog opens from
 * the hub header, the hub's Billing tab and the appointment dialog, while the history lives in the *Messages* tab — a
 * different subtree. Without a provider the dialog falls back to its own counter (nothing else listens).
 */
export const MessagesRefreshContext = createContext<MessagesRefresh | null>(null);

export const useMessagesRefresh = (): MessagesRefresh => {
  const shared = useContext(MessagesRefreshContext);
  const [local, setLocal] = useState(0);
  const localBump = useCallback(() => setLocal((v) => v + 1), []);
  return shared ?? { version: local, bump: localBump };
};
