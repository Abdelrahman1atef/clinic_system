import { notReady, type Refusal } from './refusal';
import type { UpdateManifest } from './manifest';

/**
 * 079 (licence): the one place the update gate asks whether this installation may take a package.
 *
 * A lapsed period closes updates. It does not close clinical work and it does not close the clinic's own backup, and it does not make a package
 * untrustworthy either - so the refusal is code 3 (`notReady`: this package is fine, this installation cannot take it), never code 4. A support person
 * reading a 4 goes looking for a forged package; a clinic in this state needs a sentence about a renewal.
 *
 * **The security exception, and how narrow it is.** He decided on 1 January 2027, asked directly, that a security fix still goes out after a lapse -
 * it is his decision, recorded and dated, and not a reading of the two gates, which say only that updates and cloud backup close. So a package whose manifest
 * says `security: true` is accepted here - and only here: every other refusal in the gate still refuses it, because a broken signature, a schema this
 * machine cannot start from or a trust epoch it does not accept are facts about the package itself, and a lapse has nothing to do with them. The
 * exception only ever widens what a lapsed clinic may take; it can never narrow what a paying one may.
 *
 * What the exception produces is a fact for the journal, not a silent pass: `override` names the version and the reason, so the record says "this
 * clinic took 1.4.2 after its period ended because the package is a security fix" rather than "override used".
 */
export interface LicenceFact {
  /** True when the state machine says updates are open (valid, warning, or a clock that is behind while the period runs). */
  updates: boolean;
  /** The sentence the screen and `licence-status` print - the reason, in words a person can act on. */
  reason: string;
}

export interface LicenceOverride {
  kind: 'security-fix';
  version: string;
  reason: string;
}

export type LicenceDecision = { refusal: Refusal } | { override: LicenceOverride | null };

/**
 * The decision.
 *
 * An undefined fact is "no opinion" rather than "no licence": a hosted installation has no licence surface, and a gate that refused there would stop
 * every hosted update for a rule that does not apply to it. The desktop gate always passes a fact, because `licence-status` always answers one.
 */
export const evaluateLicence = (fact: LicenceFact | undefined, manifest: Pick<UpdateManifest, 'version' | 'security'>): LicenceDecision => {
  if (fact === undefined || fact.updates) return { override: null };
  if (manifest.security === true) {
    return { override: { kind: 'security-fix', version: manifest.version, reason: fact.reason } };
  }
  return {
    refusal: notReady(
      `this installation's paid period has ended, so it cannot take this update (${manifest.version}). ${fact.reason} `
      + 'Clinical work and the backup on this machine are unaffected. A security fix will still reach this installation; ordinary updates resume when a renewed licence is imported.',
    ),
  };
};
