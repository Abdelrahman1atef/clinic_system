# WP-12 | Data model proposals

Two additive tables. Both are new rows with no change to an existing column, both are optional by the "absent means inherit" rule, and neither is implemented. Written against `dab5d17`.

## 1. Branch specialty assignment (T079, G43, FR-039)

Today an organisation's specialties are `OrganizationSpecialty` rows (`schema.prisma:4996`) — organisation, specialty, one primary — and nothing connects them to a branch.

```
model BranchSpecialty {
  id              String   @id @default(uuid()) @db.Uuid
  organization_id String   @db.Uuid
  branch_id       String   @db.Uuid
  specialty_id    String   @db.Uuid
  created_at      DateTime @default(now())
  branch          Branch   @relation(fields: [branch_id], references: [id])
  organization    Organization @relation(fields: [organization_id], references: [id])
  specialty       Specialty    @relation(fields: [specialty_id], references: [id])

  @@unique([branch_id, specialty_id])
  @@index([organization_id, branch_id])
}
```

Rules, each of which is a test in `acceptance.md`:

1. **Subset.** A row is accepted only if `(organization_id, specialty_id)` exists in `OrganizationSpecialty`. Enforced in the service, in the same transaction as the read, and by a composite foreign key in the migration if Prisma's schema allows it (fall back to the service check plus a test).
2. **Absent means inherit.** `count(BranchSpecialty where branch_id) = 0` → the branch offers the organisation's set. This is what makes the table optional and the migration safe with no backfill.
3. **Removal cascades down.** Removing a specialty from the organisation removes its branch rows in the same transaction; a branch that loses its last row falls back to inheriting.
4. **History is never hidden.** A service, catalogue item or encounter that names a specialty stays readable when the branch no longer assigns it; reads return the row and the branch assignment is a filter on *what is offered*, not on what is *recorded*.

`OrganizationSpecialty.is_primary` stays organisation-level. A branch-level primary is deliberately not specified: no requirement asks for one, and a second "primary" with two meanings is how a data model starts lying.

## 2. Departments (T080, G44, FR-040)

No `Department` model exists. Accounting already carries a `department` dimension for cost allocation with a free `dimension_id` (`server/src/modules/accounting/cost-allocations.service.ts:7,22`; `financial-reports.service.ts:232`) and nothing to point it at.

```
model Department {
  id              String   @id @default(uuid()) @db.Uuid
  organization_id String   @db.Uuid
  branch_id       String   @db.Uuid
  name            String   @db.VarChar(120)
  name_ar         String?  @db.VarChar(120)
  status          DepartmentStatus @default(active)
  created_at      DateTime @default(now())
  updated_at      DateTime @updatedAt

  @@unique([branch_id, name])
  @@index([organization_id, branch_id])
}

model DepartmentMember {
  id              String   @id @default(uuid()) @db.Uuid
  organization_id String   @db.Uuid
  department_id   String   @db.Uuid
  user_id         String   @db.Uuid
  created_at      DateTime @default(now())

  @@unique([department_id, user_id])
}

model DepartmentService {
  id              String   @id @default(uuid()) @db.Uuid
  organization_id String   @db.Uuid
  department_id   String   @db.Uuid
  service_id      String   @db.Uuid
  created_at      DateTime @default(now())

  @@unique([department_id, service_id])
}
```

Rules:

1. **A department belongs to one branch** and never spans branches. Enforced by the column, not by a check.
2. **A person may be in several departments in one branch**; the join table carries no "primary".
3. **Optional in the strict sense.** An organisation with no departments behaves exactly as today: no existing query gains a department predicate, and every list that does not name one returns what it returned before.
4. **Accounting points at it, once it exists.** `dimension_id` for the `department` dimension becomes a foreign key in a later change (T080's own child), not in the same migration; until then it stays free-form and nothing validates it.
5. **No clinical semantics.** Whether a department may own a chart, a room or a schedule is open (§9 of the spec) and is not decided by this model.

## 3. What this data model does not touch

- No column on `Organization`, `Branch`, `User`, `Specialty` or `OrganizationSpecialty` changes type or nullability.
- No row is backfilled. Both tables are empty for every existing organisation after migration.
- No RLS policy is loosened: both tables carry `organization_id` like every tenant table, and the existing tenant-scope tests (`server/tests/architecture/tenant-tables.test.ts`, `tenant-scope.test.ts`) are the pattern the new tables must satisfy.
