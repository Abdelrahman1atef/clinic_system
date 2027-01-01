// 028: cross-organisation by design — plan, override, specialty and flag rows of one organisation (no patient data).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import type { Prisma } from '@prisma/client';
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/** The specialties a clinic holds — the one input the local profile reads (there is no plan there). */
export const findSpecialties = async (
  organization_id: string
): Promise<{ slug: string; module_keys: string[]; enabled: boolean; is_primary: boolean }[]> =>
  (
    await bypassPrisma.organizationSpecialty.findMany({
      where: { organization_id },
      select: { enabled: true, is_primary: true, specialty: { select: { slug: true, module_keys: true } } },
    })
  ).map((row) => ({ ...row.specialty, enabled: row.enabled, is_primary: row.is_primary }));

/**
 * 079 WP-07 T068-01: a right replaced by another - the renewal, the reactivation, the version change.
 *
 * `feature_grants_one_live` allows one live row per capability and scope, so the replacement is one transaction and the order inside it is the invariant:
 * the new row is written already superseded, the old row is pointed at it, and only then does the new row go live. At no statement boundary are two rows
 * live for the same capability and scope, which is what the index exists to hold - and the three steps are here rather than in the caller so no caller can
 * get the order wrong.
 *
 * A right that has ended is still the live row by that index (`superseded_by IS NULL` asks which row is current, not which row still grants), so this
 * finds it exactly as it finds a right that has not ended, and the `revision` keeps climbing rather than restarting.
 */
export const replaceGrant = async (input: {
  organization_id: string;
  feature_key: string;
  scope: string;
  kind: string;
  ends_at: Date | null;
  origin: string;
  origin_ref?: string | null;
  version_rights?: string | null;
  reason: string;
  created_by?: string | null;
}) =>
  bypassPrisma.$transaction(async (tx) => {
    const current = await tx.featureGrant.findFirst({
      where: { organization_id: input.organization_id, feature_key: input.feature_key, scope: input.scope, superseded_by: null },
      select: { id: true, revision: true },
      orderBy: { revision: 'desc' },
    });
    const row = await tx.featureGrant.create({ data: { ...input, revision: (current?.revision ?? 0) + 1, superseded_by: current?.id ?? null } });
    if (current) await tx.featureGrant.update({ where: { id: current.id }, data: { superseded_by: row.id } });
    return tx.featureGrant.update({ where: { id: row.id }, data: { superseded_by: null } });
  });

/**
 * T141-01 (#1219): the live head of every grant chain a purchase line started.
 *
 * A grant names the invoice line that bought it (`origin_ref`), and a later purchase - an upgrade, a renewal - supersedes that row rather than editing it, so
 * the row naming this line is often history. A refund has to revoke what the clinic actually holds, so each chain is walked forward through `superseded_by`
 * to the row nothing supersedes, and only a head that is still live is returned: an ended head means the line was already refunded, which is a refusal rather
 * than a second revocation.
 */
export const liveHeadsFrom = async (organization_id: string, origin_ref: string, now: Date = new Date()) => {
  const rows = await bypassPrisma.featureGrant.findMany({
    where: { organization_id, origin_ref },
    select: { id: true, feature_key: true, scope: true, superseded_by: true, ends_at: true },
  });
  const heads: { id: string; feature_key: string; scope: string }[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    let current = row;
    // A chain longer than this is not a chain; the guard is here so a cycle in the data cannot hang a refund.
    for (let hop = 0; hop < 64 && current.superseded_by; hop += 1) {
      const next = await bypassPrisma.featureGrant.findUnique({
        where: { id: current.superseded_by },
        select: { id: true, feature_key: true, scope: true, superseded_by: true, ends_at: true },
      });
      if (!next) break;
      current = next;
    }
    if (seen.has(current.id)) continue;
    seen.add(current.id);
    const live = !current.ends_at || current.ends_at.getTime() > now.getTime();
    if (live && current.scope === 'organization') heads.push({ id: current.id, feature_key: current.feature_key, scope: current.scope });
  }
  return heads;
};

/**
 * T141-01: every grant a purchase writes, in one transaction - all of them or none.
 *
 * `replaceGrant` is one right's transaction, and a sale writes several: writing them one at a time means a failure on the second line leaves the first line's
 * capability granted on a sale that never completed, which is a right nobody paid for. The order inside each chain is the same invariant as `replaceGrant`'s -
 * the new row is written already superseded, the old row is pointed at it, and only then does the new row go live.
 */
export const replaceGrants = async (inputs: {
  organization_id: string;
  feature_key: string;
  scope: string;
  kind: string;
  ends_at: Date | null;
  origin: string;
  origin_ref?: string | null;
  version_rights?: string | null;
  reason: string;
  created_by?: string | null;
}[]) =>
  bypassPrisma.$transaction(async (tx) => {
    const written: { id: string; feature_key: string; revision: number }[] = [];
    for (const input of inputs) {
      const current = await tx.featureGrant.findFirst({
        where: { organization_id: input.organization_id, feature_key: input.feature_key, scope: input.scope, superseded_by: null },
        select: { id: true, revision: true },
        orderBy: { revision: 'desc' },
      });
      const row = await tx.featureGrant.create({ data: { ...input, revision: (current?.revision ?? 0) + 1, superseded_by: current?.id ?? null } });
      if (current) await tx.featureGrant.update({ where: { id: current.id }, data: { superseded_by: row.id } });
      const live = await tx.featureGrant.update({ where: { id: row.id }, data: { superseded_by: null } });
      written.push({ id: live.id, feature_key: live.feature_key, revision: live.revision });
    }
    return written;
  });

export const findInputs = async (organization_id: string, now: Date) => {
  const [organization, overrides, specialties, flags, grants] = await Promise.all([
    bypassPrisma.organization.findUnique({ where: { id: organization_id }, select: { plan: { select: { module_keys: true } } } }),
    bypassPrisma.tenantFeatureOverride.findMany({
      // T139: an override with no `ends_at` is a switch that holds until it is changed, so it is live. Dropping the null rows here is what made a
      // permanent switch invisible to the resolver that reads them.
      where: { organization_id, OR: [{ ends_at: null }, { ends_at: { gt: now } }] },
      select: { key: true, enabled: true, ends_at: true, set_by: true, narrowed_by: true, reason: true },
    }),
    bypassPrisma.organizationSpecialty.findMany({
      where: { organization_id },
      select: { enabled: true, is_primary: true, specialty: { select: { slug: true, module_keys: true } } },
    }),
    bypassPrisma.featureFlag.findMany({ select: { key: true, default_enabled: true, starts_at: true } }),
    // 079 WP-07 T067-01: the resolver's fifth input - what the clinic holds by right rather than by plan. A superseded row is history, and a grant that
    // has ended is not read here: `compute` decides what an ended grant means (held but inactive), and this query answers "what is live now".
    bypassPrisma.featureGrant.findMany({
      where: {
        organization_id,
        // `scope` is part of the grant's meaning (`data-model.md` §2): an allowance or a device-scoped right is not a clinic-wide capability, and reading
        // one as though it were would hand the whole clinic what was sold to one branch. The resolver understands clinic-wide today, and says so here
        // rather than by omission.
        scope: 'organization',
        superseded_by: null,
        starts_at: { lte: now },
        OR: [{ ends_at: null }, { ends_at: { gt: now } }],
      },
      select: { feature_key: true, ends_at: true },
    }),
  ]);
  // T129-01 (§9.8 stage 5): the customer's own switch and an administrator's restriction are the same row with a different author, so the author is read
  // here - one extra query, and only when the clinic has a live override - and the trace can tell a person "you turned this off" from "we did".
  const authors = overrides.length
    ? new Set((await bypassPrisma.platformAdmin.findMany({ where: { id: { in: overrides.map((o) => o.set_by) } }, select: { id: true } })).map((a) => a.id))
    : new Set<string>();
  return {
    planKeys: organization?.plan.module_keys ?? [],
    overrides: overrides.map((o) => ({
      key: o.key,
      enabled: o.enabled,
      ends_at: o.ends_at,
      // The row's author, which the narrowing rule reads: `actor` below says whether that author is a platform administrator, and this says who it is -
      // the service keeps it as the row's `set_by` when the clinic narrows the row rather than taking the authorship over.
      set_by: o.set_by,
      actor: authors.has(o.set_by) ? ('platform' as const) : ('customer' as const),
      // T139 (#1178): the row's own words, so a clinic confirming a restriction can leave them in place rather than rewriting the platform's reason.
      reason: o.reason,
      // T139 (#1178): the clinic has narrowed a row the platform wrote. The author is still the platform; this says the clinic's hand is on it, which is
      // what makes "the clinic may put back what it narrowed" different from "the clinic may overrule a restriction".
      narrowed: o.narrowed_by !== null,
      narrowed_by: o.narrowed_by,
    })),
    specialties: specialties.map((s) => ({ ...s.specialty, enabled: s.enabled, is_primary: s.is_primary })),
    flags,
    grants: grants.map((g) => ({ key: g.feature_key, ends_at: g.ends_at })),
  };
};

/**
 * 028: the stamp is the inputs themselves, folded into one string - the plan's keys, the tenant's overrides, the
 * specialty set with those specialties' own keys, and the feature flags. A resolution cached under a different stamp is
 * a miss, so a plan changed behind the API's back (SQL, a script, a support action) is read stale only until the next
 * request rather than for the life of the TTL.
 *
 * Two properties it has to keep, both easy to lose in an edit:
 *
 * - The values are in it, not row counts. A dump and restore that reassigns transaction ids in insert order can
 *   reproduce the same count against different data; it cannot reproduce the same values by accident of ordering.
 * - It is injective. Every free-form value is hashed before it is joined, so a key or slug containing one of the
 *   separators cannot make two different states produce the same string - `feature_flags.key` is a free VarChar(80), and
 *   a flag named with a comma would otherwise be enough for the stamp to match while the data differs. Every part is
 *   also coalesced: `concat_ws` skips NULLs, so an organisation with no plan would otherwise shift the remaining parts
 *   into another position and collide with a different state.
 *
 * `feature_flags` is global and has no index to narrow by, so that part is a small sequential scan on every resolution.
 * The other three are index lookups.
 */
export const findStamp = async (organization_id: string): Promise<string> => {
  const rows = await bypassPrisma.$queryRaw<{ stamp: string | null }[]>`
    SELECT concat_ws('|',
      (SELECT coalesce(md5(p.module_keys::text), '')
         FROM organizations o JOIN plans p ON p.id = o.plan_id WHERE o.id = ${organization_id}::uuid),
      -- T139: ends_at is nullable and every Owner switch is written with a null end date, so concatenating ends_at::text gave NULL for exactly the rows
      -- this change adds, string_agg skipped them, and a clinic whose only overrides were switches stamped like a clinic with none. coalesce is the
      -- shape the grant aggregate below already uses.
      (SELECT coalesce(string_agg(md5(key) || ':' || enabled::text || ':' || coalesce(ends_at::text, '-'), ',' ORDER BY md5(key)), '')
         FROM tenant_feature_overrides WHERE organization_id = ${organization_id}::uuid),
      (SELECT coalesce(string_agg(md5(s.slug) || ':' || md5(s.module_keys::text) || ':' || os.enabled::text, ',' ORDER BY md5(s.slug)), '')
         FROM organization_specialties os JOIN specialties s ON s.id = os.specialty_id
        WHERE os.organization_id = ${organization_id}::uuid),
      (SELECT coalesce(string_agg(md5(key) || ':' || default_enabled::text || ':' || coalesce(starts_at::text, '-'), ',' ORDER BY md5(key)), '')
         FROM feature_flags),
      (SELECT coalesce(string_agg(md5(feature_key) || ':' || scope || ':' || coalesce(ends_at::text, '-') || ':' || revision::text, ',' ORDER BY md5(feature_key)), '')
         FROM feature_grants WHERE organization_id = ${organization_id}::uuid AND superseded_by IS NULL)
    ) AS stamp`;
  return rows[0]?.stamp ?? '';
};

/** T139: the live switch rows - what is set, by whom, why, and whether it has an end date. Read by the resolver's local path and by the screen. */
export const findLiveOverrides = async (
  organization_id: string,
  now = new Date()
): Promise<{ key: string; enabled: boolean; ends_at: Date | null; set_by: string; reason: string; updated_at: Date }[]> =>
  bypassPrisma.tenantFeatureOverride.findMany({
    where: { organization_id, OR: [{ ends_at: null }, { ends_at: { gt: now } }] },
    select: { key: true, enabled: true, ends_at: true, set_by: true, reason: true, updated_at: true },
  });

/**
 * T139: write one switch. The table holds at most one row per key (`@@unique([organization_id, key])`), so this replaces the last decision rather
 * than adding a second row with a later date, and `ends_at` null is what makes it hold until the Owner changes it again. `reason` is NOT NULL, so
 * every switch says why it was made, even the ones the product itself wrote.
 */
export const upsertOverride = async (input: {
  organization_id: string;
  key: string;
  enabled: boolean;
  reason: string;
  set_by: string;
}): Promise<void> => {
  await bypassPrisma.tenantFeatureOverride.upsert({
    where: { organization_id_key: { organization_id: input.organization_id, key: input.key } },
    create: {
      organization_id: input.organization_id,
      key: input.key,
      enabled: input.enabled,
      reason: input.reason,
      set_by: input.set_by,
      ends_at: null,
      narrowed_by: null,
    },
    // T139 (#1178): this is the write that is not the clinic's switch - an administrator's row, written with their own `set_by`. A row re-written by its
    // author is the author's again: the clinic's earlier narrowing does not survive it, and leaving the mark behind would say the clinic had narrowed a
    // restriction it never touched, which is exactly what would let it switch that restriction on.
    update: { enabled: input.enabled, reason: input.reason, set_by: input.set_by, ends_at: null, narrowed_by: null },
  });
};

/**
 * T139: one switch and its audit row, in one transaction, owned by the repository that already holds the bypass client.
 *
 * The audit entry's `entity_id` is a uuid column, so the row the switch writes supplies it - a module key would be refused by the database, and the
 * fire-and-forget audit path swallowed that refusal: the switch took effect and the trail said nothing. Writing both here also keeps the privileged
 * client out of the service, where the layering check (and the reason for it) says it does not belong: a trail that cannot be written rolls the switch
 * back, and a module the clinic cannot switch leaves nothing behind.
 */
export const writeModuleSwitch = async (input: {
  organization_id: string;
  key: string;
  enabled: boolean;
  reason: string;
  /** The row's author: the person who wrote it, or the platform administrator whose restriction the clinic narrowed. */
  set_by: string;
  /** The person who narrowed a platform-written row, when that is what happened. */
  narrowed_by?: string | null;
  /** Who acted, for the trail. Not always the row's author: narrowing keeps the platform's authorship and must not be recorded as the platform's act. */
  actor: string;
  before: boolean;
}): Promise<{ id: string }> =>
  bypassPrisma.$transaction(async (tx) => {
    const row = await upsertOverrideWithin(tx, input);
    await tx.auditLog.create({
      data: {
        organization_id: input.organization_id,
        // The trail names the person who acted, never the row's author: a narrowing written as the platform's own act would hide the clinic's decision,
        // which is the one fact this record exists for.
        user_id: input.actor,
        action: 'update',
        entity_type: 'feature_override',
        entity_id: row.id,
        description: `feature_override ${input.key} switched ${input.enabled ? 'on' : 'off'} (${input.reason})`,
        changes: { enabled: { before: input.before, after: input.enabled } },
      },
    });
    return row;
  });

/** T139: the same for a specialty's assignment row - the row's id is the entity, and `null` means this clinic does not hold the slug. */
export const writeSpecialtySwitch = async (input: {
  organization_id: string;
  slug: string;
  enabled: boolean;
  actorId: string;
  before: boolean;
}): Promise<{ id: string } | null> =>
  bypassPrisma.$transaction(async (tx) => {
    const assignment = await setSpecialtyEnabledWithin(tx, input);
    if (!assignment) return null;
    await tx.auditLog.create({
      data: {
        organization_id: input.organization_id,
        user_id: input.actorId,
        action: 'update',
        entity_type: 'organization_specialty',
        entity_id: assignment.id,
        description: `organization_specialty ${input.slug} switched ${input.enabled ? 'on' : 'off'}`,
        changes: { enabled: { before: input.before, after: input.enabled } },
      },
    });
    return assignment;
  });

/**
 * T139: the switch and its audit row, in one transaction.
 *
 * The audit entry's `entity_id` is a uuid column, and a module key (`core.reports`) is not one - the first version of this wrote the key and the database
 * refused the insert, which the fire-and-forget audit path swallowed: the switch took effect and the trail said nothing. So the row's own id is the entity
 * and the entry is written by the same transaction, which means a trail that cannot be written leaves the clinic's switches exactly as they were.
 */
export const upsertOverrideWithin = async (
  tx: Prisma.TransactionClient,
  input: { organization_id: string; key: string; enabled: boolean; reason: string; set_by: string; narrowed_by?: string | null }
): Promise<{ id: string }> =>
  tx.tenantFeatureOverride.upsert({
    where: { organization_id_key: { organization_id: input.organization_id, key: input.key } },
    create: {
      organization_id: input.organization_id,
      key: input.key,
      enabled: input.enabled,
      reason: input.reason,
      set_by: input.set_by,
      narrowed_by: input.narrowed_by ?? null,
      ends_at: null,
    },
    update: { enabled: input.enabled, reason: input.reason, set_by: input.set_by, narrowed_by: input.narrowed_by ?? null, ends_at: null },
    select: { id: true },
  });

/** T139: the same, for a specialty's assignment row - its id is what the audit entry names, and `null` means this clinic does not hold the slug. */
export const setSpecialtyEnabledWithin = async (
  tx: Prisma.TransactionClient,
  input: { organization_id: string; slug: string; enabled: boolean; actorId: string }
): Promise<{ id: string } | null> => {
  const row = await tx.organizationSpecialty.findFirst({
    where: { organization_id: input.organization_id, specialty: { slug: input.slug } },
    select: { id: true },
  });
  if (!row) return null;
  await tx.organizationSpecialty.update({
    where: { id: row.id },
    data: { enabled: input.enabled, disabled_by: input.enabled ? null : input.actorId },
  });
  return row;
};

/** T139: the specialties this clinic holds, as the screen shows them - running or switched off, primary or not, and who switched it off. */
export const findSpecialtyRows = async (
  organization_id: string
): Promise<{ slug: string; name: string; name_ar: string; enabled: boolean; is_primary: boolean; disabled_by: string | null; updated_at: Date }[]> =>
  (
    await bypassPrisma.organizationSpecialty.findMany({
      where: { organization_id },
      select: {
        enabled: true,
        is_primary: true,
        disabled_by: true,
        updated_at: true,
        specialty: { select: { slug: true, name: true, name_ar: true } },
      },
    })
  ).map((row) => ({
    slug: row.specialty.slug,
    name: row.specialty.name,
    name_ar: row.specialty.name_ar,
    enabled: row.enabled,
    is_primary: row.is_primary,
    disabled_by: row.disabled_by,
    updated_at: row.updated_at,
  }));

/**
 * T139: switch one specialty of this clinic. The assignment row stays either way - the clinic still holds the specialty, it just stops running it -
 * which is what keeps its existing records readable (P33). `updateMany` rather than `update`, because the unique key is (organization_id,
 * specialty_id) and the caller knows the slug: a slug this clinic does not hold changes nothing, and the caller reads the rows back to see that.
 */
export const setSpecialtyEnabled = async (input: {
  organization_id: string;
  slug: string;
  enabled: boolean;
  actorId: string;
}): Promise<number> => {
  const result = await bypassPrisma.organizationSpecialty.updateMany({
    where: { organization_id: input.organization_id, specialty: { slug: input.slug } },
    data: { enabled: input.enabled, disabled_by: input.enabled ? null : input.actorId },
  });
  return result.count;
};
