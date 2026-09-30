# Research: Clinical Findings (017)

Decisions for [plan.md](./plan.md). Spec: [spec.md](./spec.md), clarified 2026-09-29: ICD-10-CM, the bilingual
chronic entry, the most-used list, and assistants recording symptoms and signs. MVP spec **v1.10** covers §9 rules
11–15, §10 rule 13, §19, §20 and §21 *Clinical Findings*.

## R1 — Extend `diagnoses` rather than add a findings table

- **Decision**: findings are rows of the existing `diagnoses` table, which gains:
  - `kind`: a new enum `ClinicalFindingKind` (diagnosis, symptom, sign, chronic_condition), default `diagnosis`;
  - `certainty`: a new enum `DiagnosisCertainty` (suspected, provisional, confirmed), nullable;
  - `catalog_item_id`: a nullable FK;
  - `name_ar`: `VarChar(255)`, nullable;
  - `tooth_numbers`: `Int[]` default `[]`.

  `type` becomes **nullable**. The service sets `secondary` or `primary` for diagnoses only, and `null` for other
  kinds (FR-008).
  - **Existing rows** keep `kind = diagnosis` and their `type`; their `certainty` stays `null`, shown as "—". We
    don't claim a certainty that was never recorded.
  - **New diagnoses** get `confirmed` when no certainty is given.
  - **Unchanged**: routes, the audit registry entry (`diagnoses`), the timeline source and the client API
    (`addDiagnosis` / `updateDiagnosis` / `removeDiagnosis`); they only gain fields.
- **Rationale**: MVP v1.10 amends the Diagnosis entity, as the spec requires (constitution I). One table keeps
  "diagnoses and procedures belong to an encounter" (§9 rule 5), the patient timeline and the audit wiring as they
  are.
- **Alternative rejected**: a separate `findings` table. It would duplicate the audit, timeline, scope and
  soft-delete logic and need a data migration of existing diagnoses.
- **Immutability**: `kind` and `catalog_item_id` cannot change on update (400 `errors.finding_kind_immutable`).
  Changing them means removing the finding and adding another. This keeps the snapshot rules simple.

## R2 — Granting the new permission pairs to existing organisations

- **Decision**: the migration `<ts>_clinical_findings` ends with a hand-written **data step**:
  1. `INSERT INTO permissions (id, resource, action) VALUES (gen_random_uuid(), 'clinical_catalog', 'read'), (…,
     'clinical_catalog', 'write'), (…, 'encounters', 'record_findings') ON CONFLICT (resource, action) DO NOTHING;`
  2. An `INSERT INTO role_permissions (role_id, permission_id, scope) SELECT …` that joins `roles` (`is_system` and
     the slug) with `permissions` by pair, following the default grants below, with `ON CONFLICT DO NOTHING`.

  | Pair | Owner | Admin | Doctor | Assistant |
  |---|---|---|---|---|
  | `clinical_catalog:read` | all | all | all | all |
  | `clinical_catalog:write` | all | all | — | — |
  | `encounters:record_findings` | all | all | own | all |

  `config/permissions.ts` gains the same three rows, so fresh organisations get them through `provisionDefaultRoles`.
- **Rationale**:
  - **Runs once**: a migration runs exactly once per database, whatever order boot and seed run in. That is the gap
    the exploration found: `createSystemRole` leaves existing roles untouched, and `syncOwnerGrants` covers Owners
    only.
  - **Safe**: the pairs are new, so no administrator can have changed them before. FR-006 ("grants an administrator
    changed before are left untouched") holds by construction.
- **Alternative rejected**: a boot-time "grant pairs created in this sync". `npm run seed` calls `syncCatalogue`
  first, so the boot would never see the pairs as new.
- **Reuse**: 019 uses the same pattern for `perio_chart`.

## R3 — Assistants on in-progress visits (clarified)

- **Decision**:
  - **Permission row**: `encounters:record_findings` with Doctor `own` and Assistant `all`. The (d) note in §20 reads
    `all` for this pair as "in-progress encounters of the user's branch" (§9 rule 14).
  - **Visibility**: `encounter.service` widens `scoped()` / `getEncounter` for a caller whose `encounters:read` is
    `own` **and** who holds `encounters:record_findings` with scope `all`. Such a caller sees encounters where
    `provider_id = actor.id` **or** (`status = in_progress` **and** `branch_id = actor.branch_id`). Anything else stays
    404, as today.
  - **Route guard**: finding writes (`POST /encounters/:id/diagnoses`, `PUT` / `DELETE /diagnoses/:id`) move from
    `requirePermission('encounters','update')` to a new `requireAnyPermission(['encounters','update'],
    ['encounters','record_findings'])` in `role.middleware.ts`. It passes when either grant exists and records the
    grants it matched on `req.permission`.
  - **Per-kind check in the service**:
    - A `diagnosis` or `chronic_condition` needs `encounters:update` in scope (Doctor own, Owner/Admin all).
    - A `symptom` or `sign` accepts either grant.
    - A kind-disallowed write answers 403 `errors.finding_kind_forbidden`.
  - **Everything else** (notes, procedures, completion, the chart) keeps `encounters:update` and its routes. The
    assistant cannot reach them: 403 from the route guard, and the controls are hidden in the client.
- **Rationale**: this is the smallest change that makes the clarified behaviour work. Scope `own` for an assistant
  means "none" today (they are not providers), so an explicit, audited widening tied to one action is clearer than
  changing `encounters:read`.

## R4 — Chronic condition to the patient (FR-015/016, §9 rule 13)

- **Decision**: inside `addDiagnosis` (and nowhere else — editing never touches the patient), when `kind =
  chronic_condition`, in one `prisma.$transaction`:
  1. create the finding;
  2. read `patients.chronic_conditions FOR UPDATE`;
  3. compute `entry = name_ar ? \`${name} / ${name_ar}\` : name`;
  4. skip when any existing item, trimmed and lower-cased, equals the name, `name_ar` or `entry`;
  5. otherwise set `chronic_conditions = [...list, entry]`.

  After the commit:
  - `auditService.record({ action: 'update', entity_type: 'patient', entity_id, description:
    \`finding:${diagnosisId}\`, changes: { chronic_conditions: { before, after } } })`, only when the list changed;
  - `invalidatePatient(patientId, branchId)`.
- **Rationale**: doctors lack `patients:update` (§20). The rule is a side effect of an authorised visit write,
  audited under the recording user.
- **Alternative rejected**: calling `PUT /patients/:id` from the client, which would need the grant.

## R5 — Arabic-insensitive search and ranking

- **Decision**: a new `server/src/shared/arabic.ts` exports `foldSearchText(s)`:
  - lower-case (`toLocaleLowerCase('en')`);
  - strip diacritics U+064B–U+065F and U+0670, and the tatweel U+0640;
  - map أ إ آ ٱ → ا, ة → ه, ى → ي, ؤ → و, ئ → ي;
  - Arabic-Indic digits → ASCII;
  - collapse whitespace.

  `search_text = fold([code, name, name_ar, ...synonyms].join(' '))` is maintained by the service on every write.
  The repository query (parameterised `$queryRaw`) is:

  ```sql
  SELECT … FROM clinical_catalog_items
  WHERE organization_id = $org AND is_active AND ($kind IS NULL OR kind = $kind)
    AND <every folded term t>: search_text LIKE '%' || t || '%'
  ORDER BY (lower(code) LIKE $first || '%') DESC, strpos(search_text, $first) ASC, name
  LIMIT 20
  ```

  `$first` is the first folded term. `search_text` starts with the code and then the English and Arabic names, so an
  earlier position ranks code and name-start matches above matches in synonyms. No extra columns are needed.
  A GIN trigram index on `search_text` (`pg_trgm` already exists, migration `patient_numbering`) keeps `LIKE '%t%'`
  fast (SC-003).
- **Most used (empty `q`)**:

  ```sql
  SELECT d.catalog_item_id, count(*) FROM diagnoses d
  JOIN encounters e ON e.id = d.encounter_id
  JOIN branches b ON b.id = e.branch_id
  WHERE b.organization_id = $org AND d.deleted_at IS NULL
    AND d.created_at > now() - interval '90 days' AND d.catalog_item_id IS NOT NULL
  GROUP BY 1 ORDER BY 2 DESC LIMIT 10
  ```

  It is joined to active items of the kind. Index: `diagnoses (catalog_item_id, created_at)`.
- **Rationale**: this meets FR-004 and SC-002/SC-003 with no search engine. The fold lives in `shared/`
  (constitution VI), and its unit test pins every mapping.
- **Client**: the same folding is mirrored in `client/src/utils/arabic.ts`, only to mark entries already on the
  visit. Search is always server-side.

## R6 — The seed (FR-002/003, clarified: ICD-10-CM)

- **Source**: all **billable** codes in K00–K14 from the CMS ICD-10-CM FY2026 tabular list (public domain), about
  300 entries. Plus about 25 symptoms, 25 signs and 25 chronic conditions relevant to dentistry.
  - Chronic conditions use their ICD-10-CM codes where one exists, e.g. E11.9, I10, D68.9, J45.909, I25.10, N18.9.
    Symptoms and signs without a suitable code are `local`, with no code.
  - Arabic names are drafted by the team. The owner reviews them (quickstart step 1), and the review is recorded in
    `docs/status-report.md`.
- **File**: `server/src/modules/clinical-catalog/clinical-catalog.seed.ts`. It is a typed, frozen array of
  `{ seed_key, kind, code_system, code, name, name_ar, synonyms, dental_condition?, tooth_status? }`. `seed_key` is
  the ICD code, or `local:<slug>` for code-less entries.
- **Seeding**: `seedOrganization(orgId)` inserts every entry whose `seed_key` is missing for that organisation, with
  `is_system = true`. It **never updates** existing rows, so clinic edits survive later releases (spec edge case).
  - It is called from `organization.service.createOrganization` after `provisionDefaultRoles`.
  - For existing organisations it runs from the boot loop `provisionAllOrganizations`, which is idempotent and cheap
    (one `SELECT seed_key` per organisation).
  - `npm run seed` also calls it.
- **Chart mapping** (FR-003):

  | ICD-10-CM code(s) | Chart mapping |
  |---|---|
  | K02.x (except K02.7) | `caries` |
  | K02.7 | `root_caries` |
  | K03.0 | `attrition` |
  | K03.1 | `abrasion` |
  | K03.2 | `erosion` |
  | K03.3 | `resorption` |
  | K03.6 | `calculus` |
  | K03.7 | `discoloration` |
  | K03.81 (cracked tooth) | `fracture` |
  | K04.0x | `pulpitis` |
  | K04.1 | `pulp_necrosis` |
  | K04.4 / K04.5 / K04.8 / K04.9x | `periapical_lesion` |
  | K04.6 / K04.7 | `abscess` |
  | K05.2x / K05.3x | `periodontitis` |
  | K08.3 | `retained_root` |
  | K08.1xx (complete loss) and K08.4xx (partial loss) | status `missing` |
  | K01.1 (impacted) | status `impacted` |
  | K00.6 (disturbances in tooth eruption) | none |

- **Seed-key field**: the MVP v1.10 catalogue table gains `seed_key`, which is optional and unique per organisation.
  This is a small v1.10 amendment made in the plan commit (constitution I: fields match the spec).

## R7 — The search box as a kit primitive (FR-020, constitution IV)

- **Decision**: a new `client/src/components/ui/Combobox.tsx`, generalised from `layout/HeaderPatientSearch.tsx`.
  - **Props**: `label`, `placeholder`, `loadOptions(query) → Promise<T[]>` (debounced 250 ms, stale responses
    dropped by sequence), `renderOption`, `getKey`, `onSelect`, `minChars` (0 opens on focus), `footer?`
    (`{ label, onSelect }` for *Add "…" as free text*), `emptyLabel`, `disabled`.
  - **Markup**: the kit `Input` with `role="combobox" aria-expanded aria-controls aria-activedescendant
    aria-autocomplete="list"` and a `role="listbox"` of options.
  - **Keys**: ↑/↓/Home/End/Enter/Escape, mirrored in RTL for ←/→ nothing. It closes on an outside pointer.
  - It also has a Gallery entry (en/ar) and its own test.
  - `HeaderPatientSearch` is **not** refactored in 017.

## R8 — Visit page UI

- **Decision**: `components/encounters/findings/EncounterFindingsCard.tsx` replaces the Diagnoses card on
  `pages/Encounter.tsx`. It contains:
  - a kind `SegmentedControl` (All, Diagnoses, Symptoms, Signs, Chronic) and the `Combobox`;
  - four groups (diagnoses, symptoms, signs, chronic conditions), each hidden when empty unless it is the chosen
    kind;
  - **Rows** carry:
    - the name in the UI language, with the other language muted, and a code `Badge`;
    - for diagnoses: a role `SegmentedControl` and a certainty `SegmentedControl`, each saving via `PUT` on change
      and rolling back on refusal (like `ToothPanel`'s status);
    - teeth chips in the user's notation with a `PickOnChartButton` that opens 016's `ToothPickerDialog` (multiple);
    - *Add to chart* (R9);
    - *Edit*, which opens `FindingDialog` (the evolved `DiagnosisDialog`: kind fixed after creation, name/code for
      free text, severity, description, notes);
    - *Remove*.
  - Items already on the visit are marked "on this visit" in the results, using the folded name compared with
    `catalog_item_id`.
- **Permissions in the client**:
  - `canDiagnose = can('encounters','update') && isOpen`;
  - `canRecordFindings = (canDiagnose || can('encounters','record_findings')) && isOpen`;
  - the kind filter only offers kinds the user may write.
- **Assistant view**: with `record_findings` but not `encounters:update`, `Encounter.tsx` hides *Complete*,
  *Cancel*, *Reopen*, *New plan*, the notes save, follow-up saving, *Add procedure* and the chart's write actions.
  It shows read-only content.
- **Visits list** (`pages/Encounters.tsx`): shows the in-progress visits of the branch for assistants (server R3).

## R9 — *Add to chart* (FR-017/018, §10 rule 13)

- **Decision**: client-side, reusing the audited endpoints.
  1. `getChart(patientId)`. If it is null, `initChart(patientId, defaultChartType(dob))`. The user has
     `dental_chart:write` because the button is gated on it.
  2. `listTeeth(chart.id)`, then map `tooth_numbers` to tooth ids. If any are missing: an error toast
     `encounter.findings.not_on_chart` naming them in the user's notation, and nothing is sent.
  3. **Condition mapping**: `addConditionsBulk(chartId, { tooth_ids, condition, severity: finding.severity ??
     'moderate', encounter_id })`.
  4. **Status mapping**: `setStatusBulk(chartId, tooth_ids, status)`.
  5. On success: a toast, the row shows *Added to chart* for the session, and the page's chart refresh signal fires.
     The signal comes from 018; in 017 the chart modal reloads on open anyway.
- **Rationale**: no new server coupling. The bulk actions are already all-or-nothing and audited per item (§10
  rule 9).

## R10 — Timeline (FR-019)

- **Decision**: `encounter.timeline.ts` passes `title_params.diagnoses` (English names) and `diagnoses_ar` (Arabic
  or English fallback), primary first, **diagnosis kind only**.
- **Client strings**:
  - `timeline.encounter_with_diagnoses`: `"Visit {{number}} — {{diagnoses}}"`, used when there are any; the Arabic
    variant uses `diagnoses_ar`.
  - `timeline.encounter`: unchanged otherwise.

## R11 — Catalogue module and admin page

- **Server**: `server/src/modules/clinical-catalog/` has `routes`, `controller`, `service`, `repository`,
  `validator`, `constants` and `seed`.
  - **Routes**, mounted at `/api/v1/clinical-catalog`:
    - `GET /` — `clinical_catalog:read`; query `q`, `kind`, `include_inactive`, which only takes effect with `write`.
    - `POST /` — write.
    - `PUT /:id` — write. Seeded entries accept only `name_ar`, `synonyms`, `dental_condition` and `tooth_status`;
      other fields give 400 `errors.catalog_system_field`.
    - `POST /:id/deactivate` and `/:id/activate` — write.
  - **Audit**: registry entry `{ route: 'clinical-catalog', entityType: 'clinical_catalog_item', model:
    'clinicalCatalogItem' }`. POST with an id and a sub-route is recorded as an update with a before-snapshot, as
    documented.
  - **Validation**:
    - `code` ≤ 32, unique per (organisation, code_system): 409 `errors.catalog_code_taken`.
    - `name` and `name_ar` required, ≤ 255.
    - `synonyms` ≤ 20 items of ≤ 100 characters.
    - Only one of `dental_condition` / `tooth_status` may be set.
- **Client**:
  - `pages/AdminClinicalCatalog.tsx` at `/admin/clinical-catalog` (`RequirePermission clinical_catalog:read`):
    `PageHeader`, a `FilterBar` (kind, active/inactive, search), a `TableCard`, add/edit `Modal` (EN/AR names,
    synonyms as `Chip` input, mapping `Select`), and *Deactivate*/*Reactivate*. Write controls are hidden without
    `clinical_catalog:write`.
  - A nav item goes in the **main** section after *Treatment plans* (`nav.clinical_catalog`, `BookMarked` icon,
    `permissions: ['clinical_catalog:read']`). Doctors and assistants browse it; admins edit it.
  - Resource and action labels: `resources.clinical_catalog` and `actions.record_findings` (for AdminRoles).

## R12 — Tests (constitution IX)

**Server**
- `tests/clinical-catalog/`:
  - `seed` — idempotent, never updates, new organisation seeded;
  - `search` — code prefix, English word, every Arabic letter-form pair, synonyms, kind filter, inactive hidden,
    ranking, limit;
  - `most-used` — 90-day window, kind, deleted findings ignored;
  - `crud` — clinic entry, seeded-field refusal, code clash, deactivate/activate, audit entries.
- `tests/encounters/findings.test.ts`:
  - kinds;
  - certainty only on diagnoses;
  - the default `confirmed`;
  - `type` null for other kinds;
  - catalogue snapshot (server copies);
  - an inactive or foreign item refused;
  - immutable kind and link;
  - tooth-number validation and dedupe;
  - 409 on a completed visit.
- `tests/encounters/chronic.test.ts`: the append, bilingual entry, duplicate forms skipped, the audit entry on the
  patient with before/after, no change on edit or delete, cache cleared, doctor without `patients:update`.
- `tests/encounters/assistant-findings.test.ts`:
  - an assistant lists and opens in-progress visits of their branch;
  - completed or other-branch visits give 404;
  - symptom and sign writes succeed;
  - diagnosis and chronic writes give 403;
  - notes, procedures and complete give 403.
- `tests/shared/arabic.test.ts`.
- **Permission replays**:
  - the migration data step, applied on a DB with an existing organisation, grants the defaults;
  - `rbac/matrix.test.ts` gains the five catalogue routes, with the diagnosis routes now `any-of`;
  - `architecture/auth-matrix.test.ts` gains the `CONTRACT` routes;
  - the `role-permissions` counts adapt.

**Client**
- `ui/Combobox.test.tsx` (keyboard, aria, debounce, stale drop, footer action) and a Gallery entry.
- `components/encounters/EncounterFindingsCard.test.tsx`: search, pick, free text, role and certainty one-click with
  rollback, groups, teeth via the picker, *Add to chart* (condition, status, missing teeth, no write access), the
  assistant variant.
- `pages/Encounter.test.tsx`: the assistant's read-only page, and the diagnoses card replaced.
- `pages/AdminClinicalCatalog.test.tsx`.
- `utils/arabic.test.ts`.
- The timeline string with diagnoses.
