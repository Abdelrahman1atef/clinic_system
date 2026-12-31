import redis from '../../config/redis';
import { logger } from '../../config/logger';
import { badRequest } from '../../shared/errors';
import { cacheConfigured, cacheKey } from '../../shared/cache';
import { env, type DeploymentProfile } from '../../config/env';
import { FEATURE_KEYS, MODULES, SUB_FEATURES, TOGGLEABLE_MODULE_KEYS, moduleByKey, withholdMissingPrerequisites } from '../../config/modules';
import * as entitlementRepository from './entitlement.repository';

/**
 * 079 WP-07 T129-01 (§9.8): the eight stages, in the order they decide. A stage that comes earlier wins over every stage after it, so the order is the
 * rule rather than a description of one: a security hold is not a plan question, and an eligibility failure is not a commercial one.
 */
export const PRECEDENCE_STAGES = ['security', 'essential', 'legacy', 'grants', 'flags_overrides', 'eligibility', 'limits', 'action'] as const;
export type PrecedenceStage = (typeof PRECEDENCE_STAGES)[number];

/**
 * The stages this resolver does not decide, and where each is decided instead. Named rather than omitted, because a trace that lists four stages and says
 * nothing about the other four reads as though the resolver had considered them and found them satisfied.
 */
export const STAGES_ELSEWHERE: Record<Exclude<PrecedenceStage, 'essential' | 'grants' | 'flags_overrides' | 'eligibility'>, string> = {
  security: 'decided before the resolver is read: the tenant status machine (`shared/tenant-status.ts`) refuses a suspended, cancelled or deleting clinic, and a marketing flag cannot stand in for that hold',
  legacy: 'not an input yet: no agreement record exists (T070 is unbuilt), so the plan is the only purchased source',
  limits: 'decided by the limit module against recorded usage - this resolver grants or withholds a key and knows no cap',
  action: 'decided after the resolver: `requirePermission` intersects the answer with the caller role, branch and scope',
};

/** A platform switch's own state: on, off for ever, or on but not yet in force - the third is T083's `upcoming`, not a refusal. */
export type FlagState = 'on' | 'off' | 'not_started';

/** Why a key is (not) entitled — what the console's *Features* tab shows as source chips. */
export interface EntitlementSource {
  essential: boolean;
  plan: boolean;
  override: 'on' | 'off' | null;
  override_ends_at: string | null;
  specialty: boolean;
  flag: boolean | null;
  /**
   * The switch's own state, because `flag` collapses three of them: on, off for ever, and on but not in force yet. A caller that owes T083 the `upcoming`
   * state for the third and the resolver's `flag` reason for the second - the store - cannot tell them apart from the boolean, and should not be doing the
   * date arithmetic itself.
   */
  flag_state: FlagState | null;
  /**
   * 079 WP-07 T066-01: the prerequisite that kept this module out, when the plan, an override or the specialty would have granted it. Absent when
   * the module was withheld for one of those reasons instead - the graph is only ever the last word, so a clinic is never told "you need X" when the
   * real answer is "your plan does not include this".
   */
  prerequisite?: string;
  /** §9.8's stage that decided this key: the rule the answer came from, not the input it was read from. */
  stage: PrecedenceStage;
  /**
   * Who set a live override, when the input said so: the customer's own switch (`customer`) or an administrator's restriction (`platform`). Null when
   * there is no live override - or when the caller built the inputs without saying, which is why it is null rather than guessed.
   */
  override_actor: 'customer' | 'platform' | null;
}

export interface Entitlements {
  /** Entitled module keys (essential ones included). */
  modules: string[];
  /** Record-holding modules that are not entitled: existing records stay readable. */
  readOnlyModules: string[];
  /** Entitled feature keys: the entitled modules plus the entitled sub-features. */
  features: string[];
  sources: Record<string, EntitlementSource>;
}

const VERSION_KEY = 'entitlements:v';
const TTL_SECONDS = 60;

const keyOf = (organizationId: string) => cacheKey(organizationId, 'entitlements');

/**
 * 079 WP-02 (#552): a local installation has no plan, so the plan withholds nothing.
 *
 * The plan exists because a platform administrator sells modules per clinic. A local installation has no platform administrator - the console prefix is
 * refused for it - and no plan record, so nothing the plan would sell is missing. The specialty is the one input that still applies: it is not a purchase,
 * it is what kind of clinic this is, and the modules a clinic runs follow it (079, specialty at setup). So a dentistry clinic on its own machine runs the
 * dental chart and not the skin record, exactly as a hosted one holding dentistry does.
 *
 * A clinic that recorded no specialty keeps every module. That is the safety net for an installation that somehow finished setup without the answer - it
 * must not lose a chart it is already using - and the setup always writes one, so it is never the normal answer.
 *
 * `sources` is empty on purpose rather than filled with plausible values: no plan, override or flag was consulted, and a source chip claiming `plan: true`
 * would be a lie a reader could not tell from a hosted clinic that really bought the module. The console that renders those chips is not served here anyway.
 */
export const localEntitlements = (
  specialties: readonly { slug: string; module_keys: string[]; enabled?: boolean; is_primary?: boolean }[] = [],
  overrides: readonly { key: string; enabled: boolean }[] = []
): Entitlements => {
  // A specialty the clinic switched off stops running. `specialties.length === 0` keeps its own meaning - a clinic that recorded no specialty at all
  // runs everything, because an install must never lose a chart it is already using - so the switch is read per row and never by emptying the list.
  const running = specialties.filter((s) => s.enabled !== false || s.is_primary === true);
  const held = new Set(running.map((s) => s.slug));
  const heldKeys = new Set(running.flatMap((s) => s.module_keys));
  const runs = (m: (typeof MODULES)[number]) =>
    specialties.length === 0 || m.specialty === 'core' || held.has(m.specialty) || heldKeys.has(m.key);
  // T139: the clinic's Owner can switch a module off on this machine, and that switch is an override row like any other. A local installation has no
  // plan to take a module away, so this is the only place one is withheld - and it is withheld only by an explicit `enabled: false`. The list is
  // `TOGGLEABLE_MODULE_KEYS`: an essential module is what the clinic is, so a row that tried to switch one off is ignored here rather than obeyed.
  const switchedOff = new Set(
    overrides.filter((o) => !o.enabled && TOGGLEABLE_MODULE_KEYS.includes(o.key)).map((o) => o.key)
  );
  const switched = MODULES.filter((m) => runs(m) && !switchedOff.has(m.key));
  // T139: the dependency graph is the last word here as well as on the hosted path. Without this pass the machine a clinic actually runs would show
  // pairs the hosted resolver calls impossible - `core.procurement` still entitled with `core.inventory` switched off, `dental.perio` with the dental
  // chart off, both automation tiers with manual messaging off - and `errors.module_requires_prerequisite` could never fire locally. Same fixpoint, same
  // reason: withholding one module can withhold the one that needed it.
  const entitledKeys = new Set(switched.map((m) => m.key));
  withholdMissingPrerequisites(entitledKeys);
  const entitled = MODULES.filter((m) => entitledKeys.has(m.key));
  return {
    modules: entitled.map((m) => m.key),
    // A record module the clinic does not run: its existing records stay readable, and every other action is refused (P33).
    readOnlyModules: MODULES.filter((m) => m.kind === 'records' && !entitledKeys.has(m.key)).map((m) => m.key),
    features: [...entitled.map((m) => m.key), ...SUB_FEATURES.filter((key) => entitledKeys.has(key.slice(0, key.lastIndexOf('.'))))],
    sources: {},
  };
};

/**
 * The inputs, with the override's actor optional: the repository always says who set it, and a hand-built input (a table case) may not, in which case the
 * trace reports `override_actor: null` rather than assuming an administrator.
 */
export type ResolveInputs = Omit<Awaited<ReturnType<typeof entitlementRepository.findInputs>>, 'overrides' | 'specialties'> & {
  overrides: { key: string; enabled: boolean; ends_at: Date | null; actor?: 'customer' | 'platform' }[];
  specialties: { slug: string; module_keys: string[]; enabled?: boolean; is_primary?: boolean }[];
};

/** Pure resolution of MVP §25 P32, with §9.8's stage recorded per key — exported for the table test. */
export const compute = (
  inputs: ResolveInputs,
  now: Date,
  profile: DeploymentProfile = 'hosted'
): Entitlements => {
  // #552: on a local installation only the specialty is consulted - no plan, override or flag is. The default keeps every existing caller and table case on
  // the hosted path.
  if (profile === 'local') return localEntitlements(inputs.specialties, inputs.overrides);
  const plan = new Set(inputs.planKeys);
  // 079 WP-07 T067-01 (G11): a permanent grant is a purchase too, and §9.8's stage 4 is where both purchases are read - the plan and the grants the
  // clinic holds by right. `findInputs` has already excluded the superseded rows and the grants that have not started.
  // `grants` is required by `ResolveInputs`, and the `?? []` is defence rather than a second contract: it covers a caller that reaches `compute` without the
  // type - a script, a REPL, a future untyped path - and it must not become the place the contract actually lives. A caller that omits grants is saying
  // there are none, and the type makes it say so.
  const granted = new Set((inputs.grants ?? []).map((g) => g.key));
  // T139: an override with no end date holds until it is changed, so it is live. `null > now` is false, so the null case has to be named rather than
  // relied on to fall out of the comparison.
  const overrides = new Map(inputs.overrides.filter((o) => o.ends_at === null || o.ends_at > now).map((o) => [o.key, o]));
  // T139: a specialty the clinic switched off stops running, so its modules stop being entitled - and the records modules among them stay readable
  // (P33) because that rule is about the module's kind, not about why it was withheld. The primary specialty cannot be switched off, so it counts as
  // held even if a row says otherwise: a clinic with no specialty has no catalogue to work from.
  const running = inputs.specialties.filter((s) => s.enabled !== false || s.is_primary === true);
  const specialtySlugs = new Set(running.map((s) => s.slug));
  const specialtyKeys = new Set(running.flatMap((s) => s.module_keys));
  const flags = new Map(inputs.flags.map((f) => [f.key, f]));

  const sources: Record<string, EntitlementSource> = {};
  const entitled = new Set<string>();

  const resolve = (key: string, essential: boolean, specialty: string) => {
    const override = overrides.get(key);
    const flag = flags.get(key);
    // The switch's own state, kept apart from the answer it feeds: `off` is off for ever, `not_started` is on but not in force yet. The entitlement answer
    // is the same for both, and the difference is what T083's `upcoming` state is made of.
    const flagState: FlagState | null = flag ? (flag.default_enabled ? (!flag.starts_at || flag.starts_at <= now ? 'on' : 'not_started') : 'off') : null;
    const flagOn = flagState === null ? null : flagState === 'on';
    const specialtyOk = specialty === 'core' || specialtySlugs.has(specialty) || specialtyKeys.has(key);
    // The stage is the first rule that decided the answer, in §9.8's order: essential, then a live override (with eligibility still binding), then the plan,
    // then eligibility, then the flag. A granted key therefore reports the stage that granted it, and a withheld one the stage that withheld it.
    const stage: PrecedenceStage = essential
      ? 'essential'
      : override
        ? (specialtyOk ? 'flags_overrides' : 'eligibility')
        : !plan.has(key) && !granted.has(key)
          ? 'grants'
          : !specialtyOk
            ? 'eligibility'
            : flagOn === false
              ? 'flags_overrides'
              : 'grants';
    sources[key] = {
      essential,
      plan: plan.has(key),
      override: override ? (override.enabled ? 'on' : 'off') : null,
      override_ends_at: override && override.ends_at ? override.ends_at.toISOString() : null,
      override_actor: override ? (override.actor ?? null) : null,
      specialty: specialtyOk,
      flag: flagOn,
      flag_state: flagState,
      stage,
    };
    if (essential) return true;
    // A live override beats the global flag (FR-024): a feature can be piloted for one clinic or stopped for one.
    if (override) return override.enabled && specialtyOk;
    return (plan.has(key) || granted.has(key)) && specialtyOk && flagOn !== false;
  };

  for (const m of MODULES) {
    if (resolve(m.key, m.kind === 'essential', m.specialty)) entitled.add(m.key);
  }

  // 079 WP-07 T066-01 (G10, FR-027): the dependency graph is the last word. A module whose prerequisite is not entitled goes too, and the reason
  // recorded on it names the prerequisite. The loop runs to a fixpoint because withholding a module can withhold the one that needed it - the graph
  // is validated acyclic at import, so this terminates, but it is written as a fixpoint rather than in graph order so a future edge cannot change
  // the answer by being added in the wrong place.
  // §9.8 stage 6 is where a dependency unavailable belongs, so the trace names eligibility rather than the stage that would have granted it.
  for (const [key, missing] of withholdMissingPrerequisites(entitled)) {
    sources[key] = { ...sources[key], prerequisite: missing, stage: 'eligibility' };
  }

  const features = new Set(entitled);
  for (const key of SUB_FEATURES) {
    // A sub-feature needs its parent module (the key without its last segment) as well.
    const parent = key.slice(0, key.lastIndexOf('.'));
    const own = resolve(key, false, 'core');
    if (own && entitled.has(parent)) features.add(key);
    // A sub-feature its own inputs grant, whose parent module is not entitled, is withheld at §9.8's eligibility stage (a dependency unavailable): the trace
    // must not report "granted by the plan" for something the parent then withholds. A sub-feature the plan does not carry is a different answer, and the
    // earlier stage already decided it - grants comes before eligibility, so that stage stays.
    else if (own && !entitled.has(parent) && sources[key]) sources[key] = { ...sources[key], stage: 'eligibility' };
  }

  return {
    modules: MODULES.filter((m) => entitled.has(m.key)).map((m) => m.key),
    readOnlyModules: MODULES.filter((m) => m.kind === 'records' && !entitled.has(m.key)).map((m) => m.key),
    features: FEATURE_KEYS.filter((k) => features.has(k)),
    sources,
  };
};

/** Why an entitlement removed a module: the condition a clinic has to fix, in the order that decides its next step. */
export type WithheldReason = 'plan' | 'specialty' | 'override' | 'flag' | 'prerequisite';

/** The message key and audit cause for each reason - one place, so the middleware and the services cannot drift apart. */
export const WITHHELD_MESSAGES: Record<WithheldReason, { message: string; cause: WithheldReason }> = {
  plan: { message: 'errors.module_not_in_plan', cause: 'plan' },
  specialty: { message: 'errors.module_not_in_specialty', cause: 'specialty' },
  override: { message: 'errors.module_switched_off', cause: 'override' },
  flag: { message: 'errors.module_switched_off', cause: 'flag' },
  // The refusal names the prerequisite rather than the product: "you need the periodontal chart" is the next step, "not available" is not.
  prerequisite: { message: 'errors.module_requires_prerequisite', cause: 'prerequisite' },
};

/**
 * 079 WP-24 T140-01 (G74): why a purchase would not grant this module - the clinic's specialty, a live override that is off, or a platform switch that is
 * off or not yet in force. `null` when buying could still help, which includes a module the plan simply lacks and one waiting on a prerequisite.
 *
 * This is not `withheldReasonOf`: that answers "what should the clinic do next", so it names the plan for a module the plan lacks even when the specialty
 * would refuse that module too - true as a refusal, false as an offer. A store that read it would promise a purchase that grants nothing, and a refusal
 * that read it would point at a plan that cannot fix it.
 */
export const purchaseWithheldBy = (ent: Entitlements, key: string): WithheldReason | null => {
  const source = ent.sources[key];
  if (!source) return null;
  if (source.override === 'off') return 'override';
  if (source.specialty === false) return 'specialty';
  if (source.flag_state === 'off' || source.flag_state === 'not_started') return 'flag';
  return null;
};

/**
 * #115: the reason a module is not entitled, or null when it is. The order is the rule, because the sentence a clinic reads
 * decides its next step:
 *  - a live override that is off is the whole answer, and a live override that is on means the plan and the flag are not
 *    consulted at all (`compute`: `if (override) return override.enabled && specialtyOk`) - so the specialty is then the only
 *    blocker left, and telling that clinic its plan lacks a module its own override grants would be false;
 *  - with no override, a plan that does not carry the module is the blocker, because a specialty it would still be refused for
 *    is not the next step;
 *  - only a module the plan carries (or an override grants) can be stopped by the specialty.
 */
export const withheldReasonOf = (ent: Entitlements, key: string): WithheldReason | null => {
  if (ent.modules.includes(key)) return null;
  const source = ent.sources[key];
  if (!source) return 'plan';
  if (source.override === 'off') return 'override';
  if (!source.override && !source.plan) return 'plan';
  if (!source.specialty) return 'specialty';
  if (source.flag === false) return 'flag';
  // Last, because it is the only reason that is not about this module's own rights: a clinic that never bought the prerequisite should read that
  // first. `compute` only writes it when the module was otherwise entitled.
  if (source.prerequisite) return 'prerequisite';
  return 'plan';
};

/** The reason for one module of one organisation - for the service-level checks that throw their own refusal. */
export const withheldReason = async (organizationId: string, key: string): Promise<WithheldReason | null> =>
  withheldReasonOf(await resolve(organizationId), key);

/**
 * The organisation's entitlements. Every call reads the database stamp (one aggregate query, see `findStamp`) and, on a
 * miss, the inputs themselves (four queries) and then computes; a hit costs the stamp query plus one Redis round trip.
 * That is a database round trip on every resolution, and `resolve` runs on every `requirePermission` - the cost of never
 * serving a plan that has been taken away, accepted for this app at this scale. The 60 s TTL still bounds the one input
 * that changes with time rather than with a write: an override whose `ends_at` passes.
 */
export const resolve = async (
  organizationId: string,
  profile: DeploymentProfile = env.DEPLOYMENT_PROFILE
): Promise<Entitlements> => {
  // #552: a local installation skips the stamp, the cache and the plan/override/flag inputs. There is no plan to read, so there is nothing to keep fresh -
  // and this is the path `requirePermission` takes on every request, so the bypass also takes a stamp query and a Redis probe off it. The specialty is one
  // query, uncached, because it decides the answer rather than going stale behind it.
  // T139: the override rows are read here as well. A local installation has no plan, but it does have the Owner's own switches, and they live in the
  // same table the hosted path reads - so a switch set on this machine is visible on this machine, which is the whole point of the switch. Two reads,
  // in parallel, on the path every request takes.
  if (profile === 'local') {
    const [specialties, overrides] = await Promise.all([
      entitlementRepository.findSpecialties(organizationId),
      entitlementRepository.findLiveOverrides(organizationId),
    ]);
    return localEntitlements(specialties, overrides);
  }
  const key = keyOf(organizationId);
  let version = '0';
  // The stamp is what makes the cache follow a change the API never heard about. The version stamp only moves when this
  // process (or a peer) calls bust/bustAll, so a plan written with SQL used to stay live for the whole TTL - which is
  // how a downgraded clinic kept writing on its old plan (e2e/entitlements.spec.ts, and master's own e2e run on
  // 2026-12-15). The database stamp moves on the write itself.
  let stamp = '';
  try {
    // The stamp is read BEFORE the inputs, and that order is the whole correctness argument: a write landing between the
    // two leaves this call storing {old stamp, new value}, which the next request misses - a wasted entry, never a stale
    // hit. The reverse order stores {new stamp, old value}, which IS a hit, and it would be served as stale for the rest
    // of the TTL. One refactor that swaps these two lines reverses the failure from harmless to fatal, and every test
    // would still pass.
    stamp = await entitlementRepository.findStamp(organizationId);
  } catch (err) {
    logger.warn('Entitlement stamp read failed', { error: (err as Error).message });
  }
  // #360: the local profile has no Redis. Asking first is what keeps this off the sign-in path's critical time: without it the read waited through ioredis's
  // reconnects against a host that does not resolve, and the sign-in outlived its client's timeout. With no store the value is computed and not cached.
  if (cacheConfigured()) {
    try {
      const [v, hit] = await redis.mget(VERSION_KEY, key);
      version = v ?? '0';
      if (hit && stamp) {
        const cached = JSON.parse(hit) as { v: string; stamp?: string; value: Entitlements };
        // `stamp` is required to be truthy: an entry written during a failed stamp read holds `stamp: ''`, and matching
        // two empty stamps would serve that entry for the rest of the TTL.
        if (cached.v === version && cached.stamp === stamp) return cached.value;
      }
    } catch (err) {
      logger.warn('Entitlement cache read failed', { error: (err as Error).message });
    }
  }
  const value = compute(await entitlementRepository.findInputs(organizationId, new Date()), new Date());
  if (stamp && cacheConfigured()) {
    try {
      await redis.set(key, JSON.stringify({ v: version, stamp, value }), 'EX', TTL_SECONDS);
    } catch (err) {
      logger.warn('Entitlement cache write failed', { error: (err as Error).message });
    }
  }
  return value;
};

/** Clears one organisation's cached resolution (plan, override, specialty or status change). */
export const bust = async (organizationId: string): Promise<void> => {
  if (!cacheConfigured()) return;
  try {
    await redis.del(keyOf(organizationId));
  } catch (err) {
    logger.warn('Entitlement cache bust failed', { error: (err as Error).message });
  }
};

/** Clears every organisation's resolution (a global flag changed) by bumping the version key. */
export const bustAll = async (): Promise<void> => {
  if (!cacheConfigured()) return;
  try {
    await redis.incr(VERSION_KEY);
  } catch (err) {
    logger.warn('Entitlement version bump failed', { error: (err as Error).message });
  }
};

export const hasModule = async (organizationId: string, key: string): Promise<boolean> =>
  (await resolve(organizationId)).modules.includes(key);

export const hasFeature = async (organizationId: string, key: string): Promise<boolean> =>
  (await resolve(organizationId)).features.includes(key);

/**
 * T139: every module the Owner can switch, with the state the screen shows. `enabled` comes from the resolver rather than from the row, because a
 * module can be withheld for a reason that is not a switch - a specialty the clinic does not run - and a screen that read the rows alone would
 * offer a toggle for something the clinic never had. `set_by`/`set_at` are the row's, and are null when the state comes from the plan or the
 * specialty instead of a decision the Owner made here.
 */
export const moduleStates = async (
  organizationId: string,
  profile: DeploymentProfile = env.DEPLOYMENT_PROFILE
): Promise<
  Array<{
    key: string;
    kind: string;
    specialty: string;
    name_key: string;
    enabled: boolean;
    set_by: string | null;
    set_at: string | null;
    reason: string | null;
  }>
> => {
  const [entitlements, rows] = await Promise.all([
    resolve(organizationId, profile),
    entitlementRepository.findLiveOverrides(organizationId),
  ]);
  const entitled = new Set(entitlements.modules);
  return TOGGLEABLE_MODULE_KEYS.map((key) => {
    const definition = moduleByKey(key);
    const row = rows.find((r) => r.key === key);
    return {
      key,
      kind: definition?.kind ?? 'tool',
      specialty: definition?.specialty ?? 'core',
      name_key: definition?.name_key ?? `modules.${key}.name`,
      enabled: entitled.has(key),
      set_by: row ? row.set_by : null,
      set_at: row ? row.updated_at.toISOString() : null,
      reason: row ? row.reason : null,
    };
  });
};

/**
 * T139: one switch, written as an override row with no end date - it holds until the Owner changes it again. The caller has already refused a key
 * that is not toggleable and a support session; this is the write and the cache bust, in that order, so the next request on this machine resolves
 * the new state rather than the one it cached a second ago.
 */
export const setModuleEnabled = async (input: {
  organizationId: string;
  key: string;
  enabled: boolean;
  actorId: string;
}): Promise<void> => {
  // What the module was before the switch, read from the resolver rather than from the row: a module can be off because a specialty does not run it,
  // and an entry that reported the row's previous value would call that "on" and record a change that did not happen.
  // T139: a switch may narrow what the clinic has and may not widen it. On a hosted clinic the plan is what was sold, so enabling a module the plan or a
  // grant does not carry is refused here, at the only place a customer writes an override - the resolver keeps the meaning it has always had, where an
  // override (the platform's pilot row included) can turn a feature on for one clinic. A local installation has no plan, so nothing is withheld there and
  // the switch is the only thing that withholds a module.
  const live = await entitlementRepository.findInputs(input.organizationId, new Date());
  // T139: the platform's decision and the clinic's switch are the same row, so without a rule the last writer wins by accident. The rule is: a platform
  // restriction is not overruled from inside the clinic. Switching on a module a platform administrator switched off is refused, with a reason the
  // screen can show, rather than written over the row - the restriction keeps meaning what it says, and the trace still names who wrote it.
  const platformRow = live.overrides.find((o) => o.key === input.key && o.actor === 'platform');
  // A restriction the clinic has not touched is not the clinic's to overrule. One it has narrowed is different: putting back what it narrowed is the
  // clinic undoing its own decision, not overruling the platform's.
  if (input.enabled && platformRow !== undefined && !platformRow.enabled && !platformRow.narrowed) throw badRequest('errors.module_disabled_by_platform');
  if (input.enabled && env.DEPLOYMENT_PROFILE !== 'local') {
    const purchased = live.planKeys.includes(input.key) || (live.grants ?? []).some((g) => g.key === input.key);
    if (!purchased) throw badRequest('errors.module_not_purchased');
  }
  const before = (await resolve(input.organizationId)).modules.includes(input.key);
  // T139: the switch and its audit row are one transaction, and the entry names the override row's own id - `entity_id` is a uuid column, so the module
  // key the first version wrote there was refused by the database while the fire-and-forget path swallowed the error: the switch took effect and the
  // trail was empty. Writing both together is what makes "if the trail cannot be written, the switch did not happen" true rather than a hope.
  // T139 (#1178): who wrote the row and who acted are two facts, and a narrowing keeps them apart. Switching off a module the platform set does not make
  // the row the clinic's own: `set_by` stays the platform's, so the record still says who imposed the restriction, and `narrowed_by` names the person who
  // narrowed it. The audit entry names that person and the reason. Putting the row back restores the platform's authorship with it.
  // Three writes, not two. A clinic narrowing a module the platform had on is the only one that marks the row: it is the only one where the clinic's
  // decision and the platform's disagree. Confirming a restriction the platform already set is agreement - the row keeps its author and its words and
  // gains no mark, because nothing was narrowed. Putting back what the clinic narrowed restores the platform's authorship with it.
  const narrowing = !input.enabled && platformRow !== undefined && platformRow.enabled;
  const confirming = !input.enabled && platformRow !== undefined && !platformRow.enabled && !platformRow.narrowed;
  const restoring = input.enabled && platformRow !== undefined && platformRow.narrowed;
  await entitlementRepository.writeModuleSwitch({
    organization_id: input.organizationId,
    key: input.key,
    enabled: input.enabled,
    reason: narrowing
      ? 'narrowed by the clinic on a module the platform set'
      : confirming
        ? platformRow!.reason
        : input.enabled
          ? 'switched on by the clinic'
          : 'switched off by the clinic',
    set_by: narrowing || confirming || restoring ? platformRow!.set_by : input.actorId,
    narrowed_by: narrowing ? input.actorId : null,
    actor: input.actorId,
    before,
  });
  await bust(input.organizationId);
};

/**
 * T139: the specialties this clinic holds, with the state the screen shows. A specialty is a kind of clinic, not a purchase, so it is never withheld by
 * a plan - but a clinic that runs two of them can stop running one, and its modules stop with it while the records it already holds stay readable.
 * The primary one is never switchable: a clinic with no specialty has no catalogue to work from.
 */
export const specialtyStates = async (
  organizationId: string
): Promise<
  Array<{
    slug: string;
    name: string;
    name_ar: string;
    enabled: boolean;
    is_primary: boolean;
    switchable: boolean;
    set_by: string | null;
    set_at: string;
    module_keys: string[];
  }>
> => {
  const rows = await entitlementRepository.findSpecialtyRows(organizationId);
  const specialties = await entitlementRepository.findSpecialties(organizationId);
  return rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    name_ar: row.name_ar,
    enabled: row.enabled,
    is_primary: row.is_primary,
    switchable: !row.is_primary,
    set_by: row.disabled_by,
    set_at: row.updated_at.toISOString(),
    module_keys: specialties.find((s) => s.slug === row.slug)?.module_keys ?? [],
  }));
};

/**
 * T139: switch one specialty of this clinic off, or back on. Off stops new work and keeps every record the clinic already holds - the assignment row
 * stays, and only the modules it carries stop being entitled. The primary specialty is refused here as well as in the screen, because a route is where
 * a rule is enforced and a screen is only where it is explained.
 */
export const setSpecialtyEnabled = async (input: {
  organizationId: string;
  slug: string;
  enabled: boolean;
  actorId: string;
}): Promise<number> => {
  const rows = await entitlementRepository.findSpecialtyRows(input.organizationId);
  const row = rows.find((r) => r.slug === input.slug);
  if (!row) throw badRequest('errors.specialty_not_held');
  if (row.is_primary && !input.enabled) throw badRequest('errors.primary_specialty_cannot_be_switched_off');
  const assignment = await entitlementRepository.writeSpecialtySwitch({
    organization_id: input.organizationId,
    slug: input.slug,
    enabled: input.enabled,
    actorId: input.actorId,
    before: row.enabled,
  });
  const changed = assignment ? 1 : 0;
  await bust(input.organizationId);
  return changed;
};
