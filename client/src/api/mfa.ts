import api from './client';

/** 028 (MVP v1.23 §6 rule 22): the second step a correct password can earn, in place of a session. */
export interface FactorChallenge {
  challenge: 'code' | 'factor_setup';
  challenge_token: string;
  expires_in: number;
}

export const isChallenge = (value: unknown): value is FactorChallenge =>
  typeof value === 'object' && value !== null && 'challenge' in value && 'challenge_token' in value;

/** The secret and the `otpauth://` link an authenticator app reads (as a QR code or typed by hand). */
export interface FactorSetup {
  secret: string;
  otpauth_uri: string;
}

export interface FactorStatus {
  enrolled: boolean;
  required: boolean;
  recovery_codes_left: number;
}

/**
 * A wrong code answers 401, which the shared client would answer by refreshing the session and sending the request again —
 * doubling a failed attempt that counts towards the lock-out. These calls opt out of that retry.
 */
const once = { _retried: true } as unknown as NonNullable<Parameters<typeof api.post>[2]>;

/**
 * #98: one request per screen. The set-up screen's effect runs twice in a development build (React StrictMode mounts, cleans
 * up and mounts again), and the first request is already in flight when the cleanup runs - cancelling only ignores its result.
 * Two calls made at the same moment now share one POST, keyed by the credential the request carries, so the second mount
 * cannot mint a second secret. The entry is dropped as soon as the request settles, so a retry after a failure still asks.
 */
const inFlightSetups = new Map<string, Promise<FactorSetup>>();

const setupOnce = (key: string, request: () => Promise<FactorSetup>): Promise<FactorSetup> => {
  const existing = inFlightSetups.get(key);
  if (existing) return existing;
  const pending = request().finally(() => {
    if (inFlightSetups.get(key) === pending) inFlightSetups.delete(key);
  });
  inFlightSetups.set(key, pending);
  return pending;
};

/** Set-up from a signed-in session (*My account → Security → Turn on*). */
export const startSetup = (): Promise<FactorSetup> => setupOnce('session', async () => (await api.post<FactorSetup>('/auth/factor/setup', {}, once)).data);

/** Set-up during a sign-in that asks for it (a challenge token is the credential). */
export const startSetupFromChallenge = (challengeToken: string): Promise<FactorSetup> =>
  setupOnce(`challenge:${challengeToken}`, async () => (await api.post<FactorSetup>('/auth/factor/setup', { challenge_token: challengeToken })).data);

/** The first code from a signed-in session: the ten recovery codes, shown once. */
export const confirmSetup = async (code: string): Promise<string[]> =>
  (await api.post<{ recovery_codes: string[] }>('/auth/factor/confirm', { code }, once)).data.recovery_codes;

export const getStatus = async (): Promise<FactorStatus> => (await api.get<FactorStatus>('/users/me/factor')).data;

export const regenerateRecoveryCodes = async (code: string): Promise<string[]> =>
  (await api.post<{ recovery_codes: string[] }>('/users/me/factor/recovery-codes', { code }, once)).data.recovery_codes;

export const turnOff = async (code: string): Promise<void> => {
  await api.delete('/users/me/factor', { data: { code }, ...once });
};

/** An administrator (Users Write) clears another member's factor. */
export const resetFor = async (userId: string): Promise<void> => {
  await api.post(`/users/${userId}/factor/reset`);
};
