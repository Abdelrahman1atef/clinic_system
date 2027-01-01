import api from './client';

/**
 * 079 (licence): this installation's licence, as the Owner's screen reads it.
 *
 * The server answers the whole state after an import, so the screen never has to guess what changed - the same rule the clinic's control surface
 * follows. `installation` is what the Owner sends us to order or renew: the identifier and the key fingerprint, neither of them a secret.
 */
export type LicenceState = 'absent' | 'valid' | 'warning' | 'lapsed' | 'tampered' | 'unbound' | 'clock-backwards';

export interface LicenceStatus {
  configured: boolean;
  state: LicenceState;
  gates: { clinicalUse: true; localBackup: true; updates: boolean; cloudBackup: boolean };
  daysRemaining: number;
  warning: 'none' | 'advance' | 'final';
  evaluatedAt: string;
  reason: string;
  installation: { identifier: string; fingerprint: string } | null;
  vendorKeyPresent: boolean;
}

export const getLicence = async (): Promise<LicenceStatus> => (await api.get<LicenceStatus>('/licence')).data;

/** The file's own text, read in the browser: the server never opens a path the client names. */
export const importLicence = async (text: string): Promise<LicenceStatus> => (await api.post<LicenceStatus>('/licence/import', { text })).data;
