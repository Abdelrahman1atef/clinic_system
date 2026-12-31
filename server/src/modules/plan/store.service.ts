import { MODULES, missingPrerequisites, type ModuleKind, type ModuleSpecialty } from '../../config/modules';
import { env, type DeploymentProfile } from '../../config/env';
import { resolve, type Entitlements } from '../entitlement/entitlement.service';

/**
 * 079 WP-24 T140-01 (G74, LIFE-02): what the clinic's store may show, and in which state.
 *
 * The store is not a second resolver. Every answer is read off the same `Entitlements` the request path is refused by, and the one thing it adds is
 * the forward look: a module the clinic does not hold because a prerequisite is missing is told apart from one it simply has not bought, and the
 * prerequisite is named by `missingPrerequisites` - the console's own function - so the store and the purchase path cannot name two different
 * prerequisites for the same refusal.
 *
 * Two states T140-01 names are deliberately absent here: `unavailable` and `upcoming` are catalogue facts (a plan retired, an offer not yet in
 * force), and the catalogue read they come from is WP-07's T083. This slice carries the three states the clinic's own rights decide; the other two
 * arrive with that read rather than being guessed from the registry.
 */
export type StoreState = 'owned' | 'eligible' | 'dependent';

export interface StoreEntry {
  key: string;
  kind: ModuleKind;
  specialty: ModuleSpecialty;
  name_key: string;
  state: StoreState;
  /** The first prerequisite the clinic does not hold, when `state` is `dependent`. */
  missing_prerequisite: string | null;
}

/**
 * The store's state for a set of entitlements. Pure, so the agreement with the resolver is a unit test rather than an environment.
 *
 * `owned` is checked before `dependent` on purpose: the resolver withholds a module whose prerequisite is missing, so a key can appear in both
 * answers only if that rule changes - and when it does, the store should say the clinic has the module rather than that it is blocked on something.
 */
export const storeOf = (entitlements: Entitlements): StoreEntry[] => {
  const owned = new Set(entitlements.modules);
  const missing = new Map(missingPrerequisites(MODULES.map((module) => module.key), owned).map(({ key, missing: need }) => [key, need]));
  return MODULES.map((definition) => ({
    key: definition.key,
    kind: definition.kind,
    specialty: definition.specialty,
    name_key: definition.name_key,
    state: owned.has(definition.key) ? 'owned' : missing.has(definition.key) ? 'dependent' : 'eligible',
    missing_prerequisite: owned.has(definition.key) ? null : (missing.get(definition.key) ?? null),
  }));
};

/** The clinic's own store: the resolver's answer, read once, and the same list for every caller. */
export const storeFor = async (organizationId: string, profile: DeploymentProfile = env.DEPLOYMENT_PROFILE): Promise<StoreEntry[]> =>
  storeOf(await resolve(organizationId, profile));
