import { createHash, createPublicKey } from 'crypto';

/**
 * The desktop licence, as pure functions: what a licence file says, which of six states a machine is in, and what each state leaves open.
 *
 * The rule the user set on 1 January 2027 governs every line here, and it is a rule about what a licence may NOT do:
 *
 *  - clinical use never expires. A clinic keeps working, keeps its data and keeps every capability its plan carries, whatever this file says;
 *  - what a lapsed period closes is two gates and nothing else - updates and cloud backup. In his words: "نقفل التحديثات و النسخ الاحتياطى";
 *  - **local backup on the clinic's own machine never closes**, not even with no licence file at all. A clinic that could not back up would be
 *    exposed to losing its data, and that exposure would be ours, not theirs;
 *  - the Owner is warned while the period is still running - 30 days before it ends and again a week before - so the cut is never silent;
 *  - a renewal is a new signed file bound to the same installation, imported on one screen, with no internet and no reinstall.
 *
 * The two things that are never gated are `true` in the type rather than `boolean`, so closing them is a compile error and not a review question.
 *
 * A third gate - "new features" - appeared in an early draft of this file and has been removed. It was never his: it came in with a briefing, and it could
 * not have meant what it said, because a licence lists the modules a clinic paid for and carries no date for when each one arrived, so "features added
 * after the lapse" had nothing to compare against. Wired to a guard it would have closed the capability set the clinic already uses, which is the one
 * thing his rule forbids.
 *
 * Separate from the reading, the writing and the schedule for the reason `installation-identity.rules.ts` gives: the cases that matter are the
 * refusals - a licence copied onto another machine, a file edited by hand, a clock wound back - and a refusal has to be provable without a disk, a
 * database or a running server.
 */

/** What this file understands. A licence that names a later schema is refused rather than half-read: a newer field would be silently ignored. */
export const LICENCE_SCHEMA = 1;

/** The two warnings the Owner is given, in days before the paid period ends. 30 days was the user's number (1 January 2027); the second is the last call. */
export const WARNING_DAYS = 30;
export const FINAL_WARNING_DAYS = 7;

/**
 * How far a clock may disagree with the last time this machine saw before the disagreement is treated as a wound-back clock.
 *
 * Small on purpose. A clinic PC's clock does drift, and a machine that has been off for a month starts with the wrong time until Windows' time
 * service reaches it - but the answer to that is the same as the answer to a deliberate change: the licence is evaluated at the latest time this
 * installation has ever seen, which is a floor nobody can move backwards. The tolerance is the grace for a clock that is merely wrong by minutes.
 */
export const CLOCK_TOLERANCE_MS = 15 * 60 * 1000;

/**
 * What a signed licence carries.
 *
 * The binding is the installation's own identity - the identifier and the public key the installer minted (`%ProgramData%\Kelancare\keys\identity.key`,
 * row in `installation_identities`) - and not a machine name, a serial number or a MAC address. The identity is the one value this product already
 * treats as "which installation is this" (the restore check and the backup manifest both read it), so a licence bound to it needs no second identity
 * to be invented, and a licence file carried to a clinic that installed separately names an identifier that machine does not have.
 *
 * `features` is the paid set by name, not a bitmask: the store sells modules by name, and a licence that a person can read is a licence a support
 * call can settle in one sentence.
 */
export interface LicencePayload {
  schema: number;
  licence_id: string;
  /** What this licence is for: the installation it was sold to. */
  installation: {
    identifier: string;
    /** SHA-256 of the installation's public key, so a licence names the key and not only the row's identifier. */
    public_key_fingerprint: string;
  };
  clinic: { name: string };
  /** When the vendor issued it, and the last moment the paid period covers, both ISO-8601 with a time zone. */
  issued_at: string;
  paid_through: string;
  /** The paid features by module name; an empty list is a licence for updates and cloud backup only. */
  features: string[];
  /** Who signed it. One vendor today; named so a file from a reseller is not mistaken for one of ours. */
  issuer: string;
}

/** A licence file: the payload, and the vendor's Ed25519 signature over its canonical form. */
export interface LicenceEnvelope {
  payload: string;
  signature: string;
}

/**
 * The seven answers a machine can give about its licence.
 *
 * `tampered` is not a second kind of lapse with a different punishment: an edited file and a period that ended both close the same three gates,
 * because the alternative - punishing a clinic for a file we cannot read - is the failure mode this design exists to avoid. The difference is what
 * the Owner is told and what is written to the audit log.
 *
 * `unbound` exists because the first draft of this file skipped the binding when the machine had no identity row - `identity !== null && !bindsTo(...)`
 * - which accepted any genuine licence, including another clinic's, on exactly the machine that cannot prove anything: a dump restored without its
 * identity. The absence of an identity is not permission to skip the question, it is the answer to it. A licence on a machine with no identity is
 * refused, and the sentence names the setup step that mints one, because a licence that cannot be imported on a healthy installation is its own defect.
 */
export type LicenceState = 'absent' | 'valid' | 'warning' | 'lapsed' | 'tampered' | 'unbound' | 'clock-backwards';

/**
 * What each state leaves open.
 *
 * `clinicalUse` and `localBackup` are the literal type `true`. That is the whole of the non-negotiable part of the rule, expressed where a future
 * change has to read it: there is no value of this interface that closes them.
 */
export interface LicenceGates {
  clinicalUse: true;
  localBackup: true;
  updates: boolean;
  cloudBackup: boolean;
}

/** The gates every state gets, in one place: closed only where the rule says closed. */
const gates = (open: boolean): LicenceGates => ({
  clinicalUse: true,
  localBackup: true,
  updates: open,
  cloudBackup: open,
});

/**
 * What a machine may do, by state.
 *
 * `valid` and `warning` are the same gates: a warning is a notice, not a restriction. `clock-backwards` is open for the same reason and by
 * construction - it is only ever reported while the paid period is still running, because a machine whose clock is behind and whose licence has
 * already ended is reported as `lapsed`, where the useful sentence is about the licence and not about the clock. A wrong clock is a fact to fix,
 * not a reason to take updates away from a clinic that has paid.
 */
export const gatesFor = (state: LicenceState): LicenceGates =>
  gates(state === 'valid' || state === 'warning' || state === 'clock-backwards');

/**
 * The canonical form a signature is taken over.
 *
 * Sorted keys and no whitespace, so the same payload always produces the same bytes: a signature over a re-serialised object is a signature over a
 * string whose order the JSON writer chose, and two writers that disagree turn a valid licence into an unreadable one. Arrays keep their order -
 * `features` is a set, but a canonicaliser that sorts it would be deciding something the payload should.
 */
export const canonicalPayload = (value: unknown): string => {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      return Object.keys(node as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((sorted, key) => {
          sorted[key] = walk((node as Record<string, unknown>)[key]);
          return sorted;
        }, {});
    }
    return node;
  };
  return JSON.stringify(walk(value));
};

/**
 * The fingerprint a licence names: SHA-256 over the key's DER, never over the text it was written in.
 *
 * The first version hashed the trimmed PEM string, which made the fingerprint a fact about a file rather than about a key: the same key written
 * with CRLF line endings, re-wrapped at a different width, or re-serialised by a restore from DER produced a different fingerprint, and the clinic
 * was then told its own licence had been issued to a different installation. Nothing has been issued yet, so there is no compatibility to keep -
 * and a restore that re-encodes a string is exactly the event this binding has to survive.
 *
 * A stored public key that does not parse has no DER to hash. It gets a value in a namespace of its own - the text, hashed behind a domain prefix -
 * so it can never collide with a real key's fingerprint and can never accidentally match a licence we issued for one. A machine in that state is a
 * machine whose identity is broken, and the refusal it reaches is the identity's own, not a wrong accusation about the licence.
 */
export const publicKeyFingerprint = (publicKeyPem: string): string => {
  try {
    const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
    return createHash('sha256').update(der).digest('hex');
  } catch {
    return createHash('sha256').update(`unparsed-public-key:${publicKeyPem.trim()}`, 'utf8').digest('hex');
  }
};

/** The identity facts a licence is checked against, read from the installation rather than from the licence file. */
export interface LocalIdentity {
  identifier: string;
  publicKeyFingerprint: string;
}

/**
 * Whether this licence was sold to this installation.
 *
 * Both halves are compared. The identifier alone would be enough to stop the file being carried to another clinic's fresh install, and the
 * fingerprint is here because an installation whose database was replaced under a new key keeps its identifier and loses its key: the licence must
 * not go on naming a key that is no longer this machine's.
 */
export const bindsTo = (payload: LicencePayload, identity: LocalIdentity): boolean =>
  payload.installation.identifier === identity.identifier &&
  payload.installation.public_key_fingerprint === identity.publicKeyFingerprint;

/** True when the payload is shaped like a licence at all. Field-by-field rather than a schema library, so the refusals can name the field. */
export const payloadProblem = (payload: unknown): string | null => {
  const value = payload as Partial<LicencePayload> | null;
  if (!value || typeof value !== 'object') return 'the licence has no payload';
  if (value.schema !== LICENCE_SCHEMA) return `the licence is schema ${String(value.schema)}, and this build reads schema ${LICENCE_SCHEMA}`;
  if (typeof value.licence_id !== 'string' || value.licence_id.trim() === '') return 'the licence has no id';
  if (!value.installation || typeof value.installation.identifier !== 'string' || typeof value.installation.public_key_fingerprint !== 'string') {
    return 'the licence names no installation';
  }
  if (!value.clinic || typeof value.clinic.name !== 'string') return 'the licence names no clinic';
  if (typeof value.issued_at !== 'string' || Number.isNaN(Date.parse(value.issued_at))) return 'the licence has no readable issue date';
  if (typeof value.paid_through !== 'string' || Number.isNaN(Date.parse(value.paid_through))) return 'the licence has no readable paid-through date';
  if (!Array.isArray(value.features) || value.features.some((feature) => typeof feature !== 'string')) return 'the licence lists no readable features';
  if (typeof value.issuer !== 'string' || value.issuer.trim() === '') return 'the licence names no issuer';
  return null;
};

/** The two warnings, named so the screen and the audit log say the same thing. */
export type LicenceWarning = 'none' | 'advance' | 'final';

export interface LicenceAssessment {
  state: LicenceState;
  gates: LicenceGates;
  /** Days left in the paid period, rounded up; negative once it has ended. */
  daysRemaining: number;
  /** Which warning the Owner is owed now, and `none` outside both windows. */
  warning: LicenceWarning;
  /** The time the state was computed at - the later of the machine's clock and the last time this installation saw. */
  evaluatedAt: string;
  /** Why the state is what it is, in one sentence, for the audit log and the Owner's screen. */
  reason: string;
}

export interface AssessmentInput {
  /**
   * Whether a licence file is on this machine at all.
   *
   * Kept apart from `payload` because the two failures are different sentences and were one field in the first draft of this file: a machine with
   * no file is `absent` and owes the Owner nothing but a way to import one, while a machine with a file that will not parse is `tampered` and owes
   * the Owner a sentence about a file that is there and wrong. Reading "no payload" as "no file" told the second machine the first machine's story.
   */
  present: boolean;
  /** The proven payload, or null when the file could not be proven. */
  payload: LicencePayload | null;
  /** Whether the signature and the binding held. A payload that is present but unproven is `tampered`, never `lapsed`. */
  verified: boolean;
  /** Why verification failed, when it did. */
  refusal?: string;
  /** This machine's clock. */
  now: Date;
  /**
   * The latest time this installation has ever recorded seeing, or null on a machine that has never recorded one. A licence period is measured
   * against the later of the two, so winding the clock back cannot lengthen a paid period - it can only make the machine look wrong.
   */
  lastSeen: Date | null;
  identity: LocalIdentity | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The one function the start-up check, the schedule, the screen and the audit log all read.
 *
 * Order matters and is deliberate: an absent file is `absent` before anything else is asked; a file that does not verify is `tampered` even if its
 * dates would have said `valid`; and only a verified payload is measured against the clock. A wound-back clock is reported as its own state because
 * the Owner's sentence is different - "this computer's date is behind the last time the clinic used it" is a fact somebody can fix, where "your
 * licence ended" would be a wrong accusation.
 */
export const assess = (input: AssessmentInput): LicenceAssessment => {
  const lastSeen = input.lastSeen;
  const movedBack = lastSeen !== null && input.now.getTime() < lastSeen.getTime() - CLOCK_TOLERANCE_MS;
  const evaluatedAt = new Date(movedBack ? lastSeen.getTime() : input.now.getTime());

  if (!input.present) {
    return {
      state: 'absent',
      gates: gatesFor('absent'),
      daysRemaining: 0,
      warning: 'none',
      evaluatedAt: evaluatedAt.toISOString(),
      reason: 'this installation has no licence file. Clinical use and local backup work; updates and cloud backup are closed until a licence is imported.',
    };
  }

  const problem = input.payload ? payloadProblem(input.payload) : input.refusal ?? 'the licence file could not be read';
  if (problem !== null || !input.verified || !input.payload) {
    return {
      state: 'tampered',
      gates: gatesFor('tampered'),
      daysRemaining: 0,
      warning: 'none',
      evaluatedAt: evaluatedAt.toISOString(),
      reason: `this installation's licence could not be proven (${problem ?? input.refusal ?? 'the signature did not verify'}). Clinical use and local backup work; updates and cloud backup are closed until a valid licence is imported.`,
    };
  }

  // Fail closed. A machine with no identity cannot show that a licence belongs to it, so the licence is refused rather than accepted by default:
  // the state this reaches is a database restored without its identity row, and "no identity" must never read as "any licence will do".
  if (input.identity === null) {
    return {
      state: 'unbound',
      gates: gatesFor('unbound'),
      daysRemaining: 0,
      warning: 'none',
      evaluatedAt: evaluatedAt.toISOString(),
      reason: 'this installation has no identity, so no licence can be shown to belong to it. Clinical use and local backup work; updates and cloud backup stay closed until this installation has its identity - the setup mints one at install, and a restore that came back without the identity key (\\keys\\identity.key under the data folder) is the usual cause.',
    };
  }

  if (!bindsTo(input.payload, input.identity)) {
    return {
      state: 'tampered',
      gates: gatesFor('tampered'),
      daysRemaining: 0,
      warning: 'none',
      evaluatedAt: evaluatedAt.toISOString(),
      reason: 'this licence was issued to a different installation. Clinical use and local backup work; updates and cloud backup are closed until this installation\'s own licence is imported.',
    };
  }

  const end = Date.parse(input.payload.paid_through);
  const remainingMs = end - evaluatedAt.getTime();
  const daysRemaining = Math.ceil(remainingMs / DAY_MS);

  if (remainingMs <= 0) {
    return {
      state: 'lapsed',
      gates: gatesFor('lapsed'),
      daysRemaining,
      warning: 'none',
      evaluatedAt: evaluatedAt.toISOString(),
      reason: `the paid period ended on ${input.payload.paid_through}. Clinical use and local backup work; updates and cloud backup resume when a renewed licence is imported.`,
    };
  }

  // The clock check comes after the lapse check on purpose: a machine whose clock is behind is reported as such only while its licence is still
  // running, because once the period has ended the clock has nothing left to extend and the useful sentence is the ordinary one.
  const warning: LicenceWarning = daysRemaining <= FINAL_WARNING_DAYS ? 'final' : daysRemaining <= WARNING_DAYS ? 'advance' : 'none';
  if (movedBack) {
    return {
      state: 'clock-backwards',
      gates: gatesFor('clock-backwards'),
      daysRemaining,
      warning,
      evaluatedAt: evaluatedAt.toISOString(),
      reason: `this computer's date (${input.now.toISOString()}) is behind the last time this installation was used (${lastSeen!.toISOString()}). The licence is measured at the later time; clinical use and local backup work.`,
    };
  }

  return {
    state: warning === 'none' ? 'valid' : 'warning',
    gates: gatesFor(warning === 'none' ? 'valid' : 'warning'),
    daysRemaining,
    warning,
    evaluatedAt: evaluatedAt.toISOString(),
    reason:
      warning === 'none'
        ? `this installation is licensed until ${input.payload.paid_through}.`
        : `this installation's paid period ends on ${input.payload.paid_through} (${daysRemaining} day${daysRemaining === 1 ? '' : 's'} left). Clinical use and local backup are unaffected; updates and cloud backup close when it ends.`,
  };
};
