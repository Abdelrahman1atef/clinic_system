import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import api, { applySession } from './client';
import type { SessionResult } from './auth';

/** 028 US10 (contracts/platform-api.md *Passkeys*): the administrator's own passkeys and the WebAuthn ceremonies. */
export interface Passkey {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
  /** A synced (multi-device) passkey. */
  backup_eligible: boolean;
}

export const isSupported = (): boolean => browserSupportsWebAuthn();

export const list = async (): Promise<Passkey[]> => (await api.get<Passkey[]>('/auth/passkeys')).data;

/** Asks the browser to create a passkey (the API asks for a fresh code first), then stores it under `name`. */
export const add = async (name: string): Promise<Passkey> => {
  const options = (await api.post('/auth/passkeys/options')).data;
  const response = await startRegistration({ optionsJSON: options });
  return (await api.post<Passkey>('/auth/passkeys', { name, response })).data;
};

export const remove = async (id: string): Promise<void> => {
  await api.delete(`/auth/passkeys/${id}`);
};

/** Sign-in second step: the browser asks for the passkey, the API completes the sign-in. */
export const signIn = async (challenge_token: string): Promise<SessionResult> => {
  const options = (await api.post('/auth/passkey/options', { challenge_token })).data;
  const response = await startAuthentication({ optionsJSON: options });
  const session = (await api.post<SessionResult>('/auth/passkey/verify', { challenge_token, response })).data;
  applySession(session.access_token, session.expires_in);
  return session;
};

/** Step-up of the signed-in session with a passkey instead of a code. */
export const stepUp = async (): Promise<{ valid_until: string }> => {
  const options = (await api.post('/auth/passkey/options', {})).data;
  const response = await startAuthentication({ optionsJSON: options });
  return (await api.post<{ valid_until: string }>('/auth/passkey/verify', { response })).data;
};
