import { env } from '../../config/env';
import * as audit from '../audit/audit.service';
import * as identity from '../../shared/installation-identity/installation-identity.repository';
import { publicKeyFingerprint, type LicenceAssessment, type LocalIdentity } from '../../shared/licence/licence.rules';
import { evaluate, importLicence as writeImported, readPreviousPayload, type ImportResult } from '../../shared/licence/licence.store';
import { hasVendorKey, vendorLicencePublicKey } from '../../shared/licence/licence.vendor-key';

/**
 * What the rest of the server asks about this installation's licence.
 *
 * Everything here is a composition of the pure pieces - the state machine, the store, the compiled-in vendor key and the identity row - and its job
 * is to be the only place that decides what those add up to. The screen, the route, the start-up watch and the update gate all call `status` rather
 * than assembling the facts themselves, because the way two answers to "is this clinic licensed" start disagreeing is by each of them reading a
 * different subset of the same four facts.
 *
 * `CLINIC_DATA_ROOT` is optional and empty by default: a hosted installation has no clinic data root and no licence surface either. Empty is not an
 * error - it is the answer "this installation is not one that carries a licence", and a route that says so is honest where a derived path would be
 * one rename away from reading the wrong folder.
 */

/** The live facts, in one object so a test can state them instead of arranging the environment around them. */
export interface LicenceDeps {
  dataRoot: string;
  vendorPublicKey: string;
  identity: () => Promise<LocalIdentity | null>;
  record: (entry: Parameters<typeof audit.record>[0]) => Promise<void>;
}

/** This installation's identity, as the binding needs it: the identifier and the fingerprint of the stored public key. */
export const localIdentity = async (): Promise<LocalIdentity | null> => {
  try {
    const row = await identity.read();
    if (!row) return null;
    return { identifier: row.identifier, publicKeyFingerprint: publicKeyFingerprint(row.publicKey) };
  } catch {
    // A row that cannot be read is null rather than an exception: the licence then answers `unbound`, which tells the Owner the identity is the
    // problem - and a machine with a broken identity row is exactly the one that must not be told its licence is invalid.
    return null;
  }
};

export const liveDeps = (): LicenceDeps => ({
  dataRoot: (env.CLINIC_DATA_ROOT ?? '').trim(),
  vendorPublicKey: vendorLicencePublicKey(),
  identity: localIdentity,
  record: audit.record,
});

export interface LicenceStatus extends LicenceAssessment {
  /** False on an installation that carries no licence at all: hosted, or a desktop install whose data root is not configured. */
  configured: boolean;
  /** What the Owner sends us to order or renew: the two values a licence is bound to, neither of them secret. */
  installation: { identifier: string; fingerprint: string } | null;
  /** Whether this build carries the vendor key that could recognise a licence at all. */
  vendorKeyPresent: boolean;
  /**
   * The end of the paid period as the licence states it, or null when there is no proven licence.
   *
   * It lives here rather than on the assessment because the assessment is the state machine's answer and the date is a fact about the file: the
   * warning that names it and the screen that shows it both come through `status`, so the two cannot disagree about the date a clinic was told.
   */
  paidThrough: string | null;
}

/**
 * The whole answer for one moment.
 *
 * The vendor key is checked before the file is, in effect, by the refusal a build without one produces: telling a clinic its licence is tampered
 * with when the truth is "this build was never given the key" would send them to us for a replacement file that would fail the same way.
 */
export const status = async (now: Date = new Date(), deps: LicenceDeps = liveDeps()): Promise<LicenceStatus> => {
  const local = await deps.identity();
  const base = {
    configured: deps.dataRoot !== '',
    installation: local === null ? null : { identifier: local.identifier, fingerprint: local.publicKeyFingerprint },
    vendorKeyPresent: hasVendorKey(),
  };
  if (deps.dataRoot === '') {
    return {
      ...base,
      state: 'absent',
      gates: { clinicalUse: true, localBackup: true, updates: false, cloudBackup: false },
      daysRemaining: 0,
      warning: 'none',
      evaluatedAt: now.toISOString(),
      paidThrough: null,
      reason: 'this installation carries no licence: it is either hosted, or a desktop installation whose data root is not configured.',
    };
  }
  const paidThrough = readPreviousPayload({ dataRoot: deps.dataRoot, identity: local, vendorPublicKey: deps.vendorPublicKey, now })?.paid_through ?? null;
  return { ...base, ...evaluate({ dataRoot: deps.dataRoot, identity: local, vendorPublicKey: deps.vendorPublicKey, now }), paidThrough };
};

// A type, not an interface: `ImportResult` is a union of an accepted and a refused import, and an interface cannot extend a union - it silently carries
// nothing, so `outcome.ok` and `outcome.refusal` did not exist at the call site. An intersection keeps both arms, so narrowing still works.
export type ImportOutcome = ImportResult & { status: LicenceStatus };

/**
 * Importing a renewed licence, and recording who did it.
 *
 * The audit entry is written whether the import succeeded or was refused: a refused import is still a person putting a file on the machine, and the
 * log that cannot answer "who tried, and with what" is the one asked for after an argument about a renewal. The entry holds the outcome and the
 * period, never the file's text - a licence is not a secret, but a log that stores documents is a log that has to be read carefully.
 *
 * The import deliberately does not compare the file's dates with the machine's clock. A clinic whose clock is behind would otherwise be refused a
 * licence whose period "has not started yet", and the state machine already measures a wrong clock where it belongs - in the assessment, not in the
 * write.
 */
export const importLicence = async (input: {
  text: string;
  user: { organization_id: string; id: string };
  now?: Date;
  deps?: LicenceDeps;
}): Promise<ImportOutcome> => {
  const deps = input.deps ?? liveDeps();
  const now = input.now ?? new Date();
  const local = await deps.identity();
  const result: ImportResult =
    deps.dataRoot === ''
      ? { ok: false, refusal: 'this installation carries no licence: there is no data root to write one to.' }
      : writeImported({ dataRoot: deps.dataRoot, identity: local, vendorPublicKey: deps.vendorPublicKey, now, text: input.text });

  const entityId = result.ok ? result.payload.licence_id : 'refused';
  await deps.record({
    organization_id: input.user.organization_id,
    user_id: input.user.id,
    action: result.ok ? 'update' : 'create',
    entity_type: 'licence',
    entity_id: entityId,
    description: audit.describe(result.ok ? 'update' : 'create', 'licence', entityId),
    changes: {
      imported: { before: null, after: result.ok },
      refusal: { before: null, after: result.ok ? null : result.refusal },
      paid_through: { before: null, after: result.ok ? result.payload.paid_through : null },
    },
  });

  // Written out per arm rather than spread: spreading a union produces an object whose arms no longer narrow, which is the same class of mistake as
  // extending one with an interface, and it would put the error back at the call site.
  const current = await status(now, deps);
  return result.ok
    ? { ok: true, payload: result.payload, previous: result.previous, shortened: result.shortened, status: current }
    : { ok: false, refusal: result.refusal, status: current };
};
