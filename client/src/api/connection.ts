import { useSyncExternalStore } from 'react';
import i18n from '../i18n';
import { formatReference } from '../utils/reference';

/**
 * 026 (R28, D17, FR-041/FR-042): a tiny store outside React — like the in-memory access token in `client.ts` —
 * so the axios interceptor (plain code, no component tree) and the crash screen (rendered *outside* every
 * provider when it catches) can both read and update it. `ConnectionBanner` and any other component read it
 * through `useConnection()`.
 */
export type ServiceState = 'ok' | 'restarting';

/**
 * #249: `saved` is not a service state - it says the answer on screen came from the cache after a read threw. It used to be folded into `restarting`, which
 * told every clinic the service was unavailable while the app was displaying data it had and the network was fine. Only a request that actually failed may
 * claim an outage.
 */
export type DataState = 'live' | 'saved';

export interface ConnectionSnapshot {
  /** `navigator.onLine` / the `online`/`offline` window events — the browser's own connectivity signal. */
  online: boolean;
  /** Set by the API interceptor: `restarting` while a request got no response or a 502/503/504, back to `ok`
   * on the next successful response (R28). */
  service: ServiceState;
  /** `saved` while what is on screen came from a kept answer (#249). Never an outage. */
  data: DataState;
}

/** Mirrors `api/auth.ts`'s `SupportContact` structurally (not imported from there — this module must stay free
 * of any dependency on the auth module so `client.ts` can import it without a cycle). */
export interface SupportContact {
  phone?: string;
  whatsapp?: string;
  email?: string;
}

let online = typeof navigator === 'undefined' ? true : navigator.onLine;
let service: ServiceState = 'ok';
let data: DataState = 'live';
let snapshot: ConnectionSnapshot = { online, service, data };
let supportContact: SupportContact | null = null;
// 079 (#358): on a clinic's own machine there is nobody to contact, so the line under a server error names the file the installation keeps instead.
let localLogHint: string | null = null;

const listeners = new Set<() => void>();
const publish = () => {
  snapshot = { online, service, data };
  listeners.forEach((listener) => listener());
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    online = true;
    publish();
  });
  window.addEventListener('offline', () => {
    online = false;
    publish();
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = () => snapshot;

/** Plain (non-hook) read of the current state — for the interceptor's own branching and for tests that do not
 * want to mount a component just to read it. */
export const getConnectionSnapshot = getSnapshot;

/** Marks the API as unreachable or answering 502/503/504 (R28) — idempotent, no-op if already set. */
export const setServiceRestarting = () => {
  if (service === 'restarting') return;
  service = 'restarting';
  publish();
};

/** Marks the API healthy again — called after any successful response. */
export const setServiceOk = () => {
  if (service === 'ok' && data === 'live') return;
  service = 'ok';
  data = 'live';
  publish();
};

/**
 * Marks that the answer on screen came from a kept copy because the read threw (#249). This is **not** an outage: the service may be answering every other
 * request, and the banner it used to raise told the clinic its work might not have saved.
 */
export const setServingSavedData = () => {
  if (data === 'saved') return;
  data = 'saved';
  publish();
};

/** `useSyncExternalStore` hook for `ConnectionBanner` and anything else that cares. */
export const useConnection = (): ConnectionSnapshot => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

/** 026 (D19, FR-056): `AuthContext` calls this whenever the session's `support` changes (login, logout, a
 * silent refresh) — `null` once signed out or when the operator configured nothing. */
export const setSupportContact = (contact: SupportContact | null) => {
  supportContact = contact;
};

export const currentSupportContact = (): SupportContact | null => supportContact;

/** 079 (#358): the sentence a local installation adds to a server error - where its own record of the fault is. */
export const setLocalLogHint = (hint: string | null) => {
  localLogHint = hint;
};

/** One line combining whichever channels are configured, or `null` when none are (FR-056: "with none configured
 * the line is hidden"). Used wherever an unexpected error is shown as plain text (the API interceptor, the crash
 * screen) — `Help.tsx` renders the same contact as separate clickable links instead. */
export const supportContactLine = (): string | null => {
  const contact = supportContact;
  if (!contact) return null;
  const parts: string[] = [];
  if (contact.phone) parts.push(`${i18n.t('support.phone')}: ${contact.phone}`);
  if (contact.whatsapp) parts.push(`${i18n.t('support.whatsapp')}: ${contact.whatsapp}`);
  if (contact.email) parts.push(`${i18n.t('support.email')}: ${contact.email}`);
  if (!parts.length) return null;
  return i18n.t('support.contact_line', { details: parts.join(i18n.t('support.separator')) });
};

/** 026 (D7, FR-020, FR-041): the message for a genuinely unexpected error — the reference (when the server gave
 * one) plus the support contact line (when configured). Shared by the API interceptor and `ErrorBoundary` so
 * every unexpected error reads the same way. */
export const unexpectedErrorMessage = (reference?: string): string => {
  const base = reference
    ? i18n.t('errors.unexpected_with_reference', { reference: formatReference(reference) })
    : i18n.t('errors.unexpected');
  // The contact first when there is one; the file on a clinic's own machine, where there is not.
  const line = supportContactLine();
  const hint = localLogHint;
  const extra = [line, hint].filter(Boolean).join(' ');
  return extra ? `${base} ${extra}` : base;
};

/** Test-only: restores the quiet defaults (online, service ok, no support contact) between tests — module state
 * otherwise outlives any one test within the same file. Never called from application code. */
export const __resetConnectionForTests = () => {
  online = true;
  service = 'ok';
  supportContact = null;
  snapshot = { online, service, data };
};
