import { MODULES, missingPrerequisites, type ModuleKind, type ModuleSpecialty } from '../../config/modules';
import { env, type DeploymentProfile } from '../../config/env';
import { resolve, type Entitlements, type WithheldReason } from '../entitlement/entitlement.service';

/**
 * 079 WP-24 T140-01 (G74, LIFE-02): what the clinic's store may show, and in which state.
 *
 * The store is not a second resolver. Every answer is read off the same `Entitlements` the request path is refused by, and the one thing it adds is
 * the forward look: a module the clinic does not hold because a prerequisite is missing is told apart from one it simply has not bought, and the
 * prerequisite is named by `missingPrerequisites` - the console's own function - so the store and the purchase path cannot name two different
 * prerequisites for the same refusal.
 *
 * Two states T140-01 names are deliberately absent here: `unavailable` and `upcoming` are catalogue facts (a plan retired, an offer not yet in
 * force), and the catalogue read they come from is WP-07's T083. This slice carries the states the clinic's own rights decide; the other two arrive
 * with that read rather than being guessed from the registry.
 *
 * `withheld` is not one of those catalogue states: it is a decision the resolver has already made and a purchase cannot change. `compute` gates every
 * specialty module on `specialtyOk`, so a clinic that does not run dentistry is refused `dental.chart` no matter what its plan carries - and a store
 * that called that module `eligible` would be offering what the request path denies, which is the one thing this read exists to prevent.
 */
export type StoreState = 'owned' | 'eligible' | 'dependent' | 'withheld';

export interface StoreEntry {
  key: string;
  kind: ModuleKind;
  specialty: ModuleSpecialty;
  name_key: string;
  state: StoreState;
  /** The first prerequisite the clinic does not hold, when `state` is `dependent`. */
  missing_prerequisite: string | null;
  /** Why the clinic cannot buy this module at all, when `state` is `withheld`: a purchase would not grant it. */
  withheld_by: WithheldReason | null;
}

/**
 * Why a purchase would not grant this module: the reasons `Entitlements` carries as facts the resolver decided.
 *
 * Read from `sources[key]` rather than from `withheldReasonOf`, which answers a different question - it names the next step for a refusal, and for a
 * module the plan does not carry it answers `plan` even when the specialty would refuse that module too. True as a message, false as an offer.
 *
 * The specialty: `compute` gates every specialty module on `specialtyOk`, so a clinic that does not run dentistry cannot buy the dental chart.
 * The flag: a switch that is off cannot be bought on. A switch that has not started yet is `upcoming` - a catalogue fact T083 owns - so it is left
 * alone here, and `flag_starts_at` is what tells the two apart: the boolean alone cannot.
 */
const withheldBy = (entitlements: Entitlements, key: string): WithheldReason | null => {
  const source = entitlements.sources[key];
  if (!source) return null;
  if (source.specialty === false) return 'specialty';
  if (source.flag === false && !source.flag_starts_at) return 'flag';
  return null;
};

/**
 * The store's state for a set of entitlements. Pure, so the agreement with the resolver is a unit test rather than an environment.
 *
 * `owned` is checked before `dependent` on purpose: the resolver withholds a module whose prerequisite is missing, so a key can appear in both
 * answers only if that rule changes - and when it does, the store should say the clinic has the module rather than that it is blocked on something.
 */
export const storeOf = (entitlements: Entitlements): StoreEntry[] => {
  const owned = new Set(entitlements.modules);
  const missing = new Map(missingPrerequisites(MODULES.map((module) => module.key), owned).map(({ key, missing: need }) => [key, need]));
  return MODULES.map((definition) => {
    // Owned first, then the reasons a purchase cannot fix, then the graph: a clinic refused a module for its specialty or a switch is not helped by being
    // told which prerequisite to buy first, and the resolver withholds every module of a specialty it does not run whether or not the plan carries it.
    const withheld = owned.has(definition.key) ? null : withheldBy(entitlements, definition.key);
    const state: StoreState = owned.has(definition.key)
      ? 'owned'
      : withheld
        ? 'withheld'
        : missing.has(definition.key)
          ? 'dependent'
          : 'eligible';
    return {
      key: definition.key,
      kind: definition.kind,
      specialty: definition.specialty,
      name_key: definition.name_key,
      state,
      missing_prerequisite: state === 'dependent' ? (missing.get(definition.key) ?? null) : null,
      withheld_by: withheld,
    };
  });
};

/** The clinic's own store: the resolver's answer, read once, and the same list for every caller. */
export const storeFor = async (organizationId: string, profile: DeploymentProfile = env.DEPLOYMENT_PROFILE): Promise<StoreEntry[]> =>
  storeOf(await resolve(organizationId, profile));
