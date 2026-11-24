/**
 * 069 (client data cache): what a saved change does to the kept answers — in this tab and, through a broadcast channel,
 * in the person's other tabs of the same clinic. Only tags travel between tabs, never data.
 */
import { forgetsEverything, isBackgroundWrite, resourceOf, tagsForWrite } from './routes';
import { clear, currentScope, invalidate, type Invalidation } from './store';

const CHANNEL_NAME = 'clinic-data-cache';

type ChangeMessage = { scope: string; all?: boolean } & Invalidation;

let channel: BroadcastChannel | null | undefined;
const getChannel = (): BroadcastChannel | null => {
  if (channel !== undefined) return channel;
  if (typeof BroadcastChannel === 'undefined') {
    channel = null;
    return channel;
  }
  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<ChangeMessage>) => {
    const message = event.data;
    // Another clinic or person in the other tab: their changes say nothing about this tab's answers.
    if (!message || message.scope !== currentScope()) return;
    if (message.all) clear();
    else invalidate({ tags: message.tags, volatile: message.volatile });
  };
  return channel;
};

const share = (message: Omit<ChangeMessage, 'scope'>) => {
  const scope = currentScope();
  if (scope) getChannel()?.postMessage({ ...message, scope });
};

/** Applies a change here and in the other tabs. */
export const applyChange = (change: Invalidation & { all?: boolean }): void => {
  if (change.all) clear();
  else invalidate(change);
  share(change);
};

/**
 * A write to `url` succeeded: its resource and what is built from it are stale, and — unless it was a background save —
 * so is every volatile answer (lists and records may show what the change touched).
 */
export const noteWrite = (url: string | undefined): void => {
  if (forgetsEverything(url)) {
    applyChange({ all: true });
    return;
  }
  if (isBackgroundWrite(url)) {
    // Its own resource only — a preferences save must not drop the providers list built from users.
    applyChange({ tags: [resourceOf(url)] });
    return;
  }
  applyChange({ tags: tagsForWrite(url), volatile: true });
};

/** Starts listening for the other tabs' changes (the API client calls this once). */
export const listenForChanges = (): void => {
  getChannel();
};
