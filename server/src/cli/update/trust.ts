/**
 * 079 (WP-06 slice 1): what this machine will accept an update from.
 *
 * `C:\ProgramData\Kelancare\Configuration\update-trust.json`:
 *
 *   { "epoch": 1, "certificate_thumbprints": ["<sha1 hex>"], "require_signature": true }
 *
 * The file is absent on every clinic machine today, and absent means refuse: an update path that runs without a certificate is the same hole as a
 * check nobody reads. `require_signature` exists so the value is written down and read rather than assumed - and a `false` in it is refused as a
 * configuration fault rather than honoured, because the plan requires signed updates (§7.5) and a switch that turns that off is a switch somebody turns
 * off.
 */
import fs from 'fs';

import { notReady, untrusted, type Refusal } from './refusal';

export interface UpdateTrust {
  epoch: number;
  certificate_thumbprints: string[];
  require_signature: boolean;
}

export const TRUST_FILE = 'update-trust.json';

export type TrustRead = { ok: true; trust: UpdateTrust } | { ok: false; refusal: Refusal };

/** `sha1` thumbprints, upper or lower case, no spaces - what `Get-AuthenticodeSignature` reports. */
const THUMBPRINT = /^[0-9a-f]{40}$/i;

export const readTrust = (configurationDir: string): TrustRead => {
  const file = `${configurationDir.replace(/[\\/]+$/, '')}/${TRUST_FILE}`;
  if (!fs.existsSync(file)) {
    return { ok: false, refusal: notReady('no signing certificate is configured on this machine, so no update can be applied') };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, refusal: notReady(`${TRUST_FILE} is not readable JSON, so this machine has no signing certificate it can check against`) };
  }

  const trust = parsed as Partial<UpdateTrust>;
  if (typeof trust !== 'object' || trust === null) {
    return { ok: false, refusal: notReady(`${TRUST_FILE} is not a trust file this product can read`) };
  }
  if (trust.require_signature === false) {
    // Not "honour it and carry on": the plan requires signed updates, and a file that says otherwise is a configuration fault to be fixed rather than
    // an instruction to follow.
    return { ok: false, refusal: notReady(`${TRUST_FILE} says require_signature is false, and this product does not apply unsigned updates`) };
  }
  if (trust.require_signature !== true) {
    return { ok: false, refusal: notReady(`${TRUST_FILE} does not say whether signatures are required, so this machine cannot accept an update`) };
  }
  if (!Array.isArray(trust.certificate_thumbprints) || trust.certificate_thumbprints.length === 0) {
    return { ok: false, refusal: notReady(`${TRUST_FILE} names no certificate, so this machine has nothing to check a signature against`) };
  }
  if (!trust.certificate_thumbprints.every((thumbprint) => typeof thumbprint === 'string' && THUMBPRINT.test(thumbprint))) {
    return { ok: false, refusal: notReady(`${TRUST_FILE} carries a certificate thumbprint that is not a thumbprint`) };
  }
  if (typeof trust.epoch !== 'number' || !Number.isInteger(trust.epoch) || trust.epoch < 1) {
    return { ok: false, refusal: notReady(`${TRUST_FILE} does not carry a trust epoch`) };
  }

  return { ok: true, trust: trust as UpdateTrust };
};

/** The package was signed under an older epoch than this machine accepts: its trust is out of date, which makes it a package not to install. */
export const evaluateTrustEpoch = (manifestEpoch: number, trust: UpdateTrust): Refusal | null =>
  manifestEpoch >= trust.epoch
    ? null
    : untrusted('the update package was signed under an older trust epoch than this machine accepts');

/** The signer must be one of the thumbprints this machine accepts, compared without case or spaces. */
export const isTrustedThumbprint = (thumbprint: string, trust: UpdateTrust): boolean => {
  const normalise = (value: string) => value.replace(/\s+/g, '').toUpperCase();
  return trust.certificate_thumbprints.some((accepted) => normalise(accepted) === normalise(thumbprint));
};
