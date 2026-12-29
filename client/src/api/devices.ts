import api from './client';

/**
 * 079 (T029, WP-04 T132-01): the machines a clinic admitted, and the code that admits one.
 *
 * The exchange itself is the server's (`server/src/modules/device/`): a code minted here is single use and lives ten minutes, and the machine that
 * redeems it is handed the clinic's address and the fingerprint of the root it will be served. This module is only the two calls the Owner's screen
 * makes; it decides nothing.
 */
export interface ClinicDevice {
  id: string;
  name: string;
  /** The root the machine was handed at pairing, by SHA-256 fingerprint. A rebuilt host is a visible change rather than a silent one. */
  root_fingerprint: string;
  enrolled_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

/** What the Owner reads off the host and types on the machine that is joining: eight characters, ten minutes, one use. */
export interface PairingCode {
  code: string;
  expires_at: string;
  /** The fingerprint of the certificate this clinic serves - what the joining machine checks against what it is actually given. */
  fingerprint: string;
}

export const listDevices = async (): Promise<ClinicDevice[]> => (await api.get<ClinicDevice[]>('/devices')).data;

export const mintPairingCode = async (): Promise<PairingCode> => (await api.post<PairingCode>('/pairing-codes', {})).data;
