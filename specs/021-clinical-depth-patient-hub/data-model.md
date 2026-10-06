# Data Model: Clinical Depth and Patient Hub (021)

Source of truth: MVP spec **v1.16** (§5, §7–§10, §16, §18–§21). Four migrations (research R1). Every new table has a
UUID PK, `created_at`/`updated_at`, organisation/branch scoping through its patient
or encounter, and the §19 indexes in the migration that creates it.

## Migration 1 — `<ts>_hub_cycle` (Parts C, D)

| Table / enum | Change |
|---|---|
| `organizations` | + `voice_dictation_enabled BOOLEAN NOT NULL DEFAULT false` |
| `appointments` | + `rebooked_from UUID NULL REFERENCES appointments(id)`; index `(rebooked_from)` |
| `encounters` | index `(appointment_id)` if absent |
| `diagnoses` | + `laterality "FindingLaterality" NULL`; CHECK `laterality IS NULL OR cardinality(tooth_numbers) = 0` |
| enum `FindingLaterality` | `left, right, bilateral, unspecified` |
| `finding_suggestion_dismissals` (NEW) | `id`, `encounter_id` FK, `rule_key VARCHAR(40)`, `tooth_number SMALLINT`, `dismissed_by` FK users, `created_at`, `updated_at`; UNIQUE `(encounter_id, rule_key, tooth_number)`; rows are never deleted |
| enum `DocumentCategory` | + `report` |
| permissions data step (Parts C/D) | none (existing grants) |
| `organizations` (Part F) | + `follow_up_window_days SMALLINT NOT NULL DEFAULT 14 CHECK 1–365`; `logo` now holds a storage key |
| `users` (Part F) | + `employee_number VARCHAR(30) NULL` (UNIQUE `(organization_id, employee_number)` where not null), `default_room_id UUID NULL FK rooms` (same branch — service); `avatar` now holds a storage key |
| `patients` (Part F) | + `nationality CHAR(2) NULL` (ISO 3166-1 alpha-2, validated against `shared/countries.ts`), `photo_key VARCHAR(255) NULL`, `phone_secondary_normalized` / `whatsapp_normalized VARCHAR(20) NULL` (backfilled with the 013 SQL `canonical_phone()`), B-tree indexes on `national_id`, `email`, both new normalised phones |
| enum `FileType` | `cash, discount, insurance` |
| enum `VisitCategory` | `new_consultation, follow_up` |
| `insurance_companies` (NEW) | `id`, `organization_id`, `name VARCHAR(150)`, `name_ar VARCHAR(150) NULL`, `is_active BOOLEAN DEFAULT true`, timestamps; UNIQUE `(organization_id, name)` |
| `patient_coverages` (NEW) | `id`, `patient_id`, `file_type "FileType"`, `discount_pct DECIMAL(5,2) NULL`, `insurance_company_id UUID NULL FK`, `insurance_class VARCHAR(50)`, `policy_number VARCHAR(60)`, `policy_name VARCHAR(120)`, `member_number VARCHAR(60)`, `card_expiry DATE NULL`, `copay_pct`, `medication_copay_pct DECIMAL(5,2) NULL` (0–100), `is_current BOOLEAN DEFAULT true`, `valid_from DATE`, `valid_to DATE NULL`, `recorded_by`, timestamps; partial UNIQUE `(patient_id) WHERE is_current`; index `(insurance_company_id)`; CHECKs: discount → `discount_pct` not null; insurance → company and `card_expiry` not null; percentages 0–100 |
| `encounters` (Part F) | + `visit_category "VisitCategory" NOT NULL DEFAULT 'new_consultation'`, `case_closed BOOLEAN NOT NULL DEFAULT false`, `case_closed_at TIMESTAMPTZ NULL`, `case_closed_by UUID NULL`; index `(patient_id, provider_id, visit_category, started_at)` |
| permissions data step (Part F) | `insurance_companies:read` (all six system roles), `insurance_companies:write` (Owner, Admin, Accountant) |

**Rules**
- `rebooked_from` must reference a `no_show` or `cancelled` appointment of the same patient and branch (service).
- Appointment ← encounter cancelled: `in_progress → checked_in` (encounter-driven only; R7).
- Walk-in appointment (R8): created with the encounter; `source = walk_in`, `status = in_progress`,
  `check_in_time = now()`.

## Migration 2 — `<ts>_chart_depth` (Part A)

### Enums

| Enum | Values |
|---|---|
| `ToothConditionType` | + `crown_margin_leakage, filling_defect, open_contact, peri_implant_mucositis, peri_implantitis` |
| `ToothConditionDetail` (NEW) | `reversible, irreversible, symptomatic_apical_periodontitis, asymptomatic_apical_periodontitis, condensing_osteitis, acute_apical, chronic_apical, internal, external_cervical, tetracycline, fluorosis, non_vital, extrinsic, other_cause, active, arrested, active_cavitated, marginal, fracture, wear` |
| `PeriapicalLesionType` (NEW) | `granuloma, cyst, abscess` |
| `DentalProcedureKind` | + `crown_preparation, endo_dressing, root_filling_incomplete, apicoectomy, removable_partial_denture, removable_full_denture, healing_abutment, locator_attachment, bar_attachment, locator_overdenture, bar_overdenture` |
| `DentalMaterial` (NEW) | `amalgam, composite, glass_ionomer, temporary, lithium_disilicate, gold, zirconia, metal, metal_ceramic, telescopic, fibre, acrylic, metal_framework` |
| `MissingToothDetail` (NEW) | `fresh_socket, closed_gap` |
| `OrthoAppliance` / `OrthoDrift` / `OrthoVertical` (NEW) | `bracket, band` / `mesial, distal` / `extrusion, intrusion` |

### Columns

| Table | Columns |
|---|---|
| `tooth_records` | `missing_detail "MissingToothDetail" NULL`, `mobility SMALLINT NULL CHECK 0–3`, `mobility_recorded_at TIMESTAMPTZ NULL`, `mobility_recorded_by UUID NULL FK users`, `ortho_appliance NULL`, `ortho_drift NULL`, `ortho_vertical NULL`, `ortho_rotated BOOLEAN NOT NULL DEFAULT false` |
| `tooth_conditions` | `detail "ToothConditionDetail" NULL`, `lesion_type "PeriapicalLesionType" NULL`, `surface_details JSONB NULL`, `secondary BOOLEAN NOT NULL DEFAULT false`, `under_crown BOOLEAN NOT NULL DEFAULT false` |
| `tooth_procedures` | `material_code "DentalMaterial" NULL`, `parapulpal_pin BOOLEAN NOT NULL DEFAULT false`, `covered_teeth SMALLINT[] NOT NULL DEFAULT '{}'` |

### A.1 Condition detail rules (`shared/dental-rules.ts`, mirrored in `components/dental/rules.ts`)

| Condition | `detail` | Other fields |
|---|---|---|
| `pulpitis` | reversible, irreversible | — |
| `periapical_lesion` | symptomatic_apical_periodontitis, asymptomatic_apical_periodontitis, condensing_osteitis | `lesion_type` |
| `abscess` | acute_apical, chronic_apical | — |
| `resorption` | internal, external_cervical | — |
| `discoloration` | tetracycline, fluorosis, non_vital, extrinsic, other_cause | — |
| `root_caries` | active, arrested, active_cavitated | — |
| `filling_defect` | marginal, fracture, wear | surfaces required |
| `caries` | — | `surface_details{surface: {icdas 0–6, radiographic_depth E1/E2/D1/D2/D3}}` only for listed surfaces; `secondary`, `under_crown` |
| `open_contact` | — | surfaces ⊆ {M, D}, at least one |
| `peri_implant_mucositis`, `peri_implantitis` | — | tooth status must be `implant`; `peri_implantitis` severity mild/moderate/severe |
| all others | — | none of the above |

`missing_detail` only while `status = missing` (cleared by any status change). `mobility` not on a `missing` tooth.

### A.2 Materials per kind

| Kind | `material_code` |
|---|---|
| filling | amalgam, composite, glass_ionomer, temporary |
| inlay_onlay | lithium_disilicate, gold, composite, zirconia, metal, metal_ceramic, temporary |
| crown, bridge_abutment, bridge_pontic | lithium_disilicate, gold, composite, zirconia, metal, metal_ceramic, telescopic, temporary |
| veneer | lithium_disilicate, composite, zirconia, temporary |
| post_core | fibre, metal |
| removable_partial_denture, removable_full_denture, locator_overdenture, bar_overdenture | acrylic, metal_framework |
| others | none (`material` free text only for `other`; legacy free text kept read-only) |

`parapulpal_pin` only for `filling`.

### A.3 Kind × tooth state (refusals) and warnings

| Tooth state | Accepted kinds (others refused 422 `dental.kind_not_allowed_on_state`) |
|---|---|
| status `implant` | crown, bridge_abutment, healing_abutment, locator_attachment, bar_attachment, locator_overdenture, bar_overdenture, scaling, other |
| status `missing` | bridge_pontic, removable_partial_denture, removable_full_denture, implant, other |
| open `retained_root` condition | extraction, post_core, other |
| any other | every kind except healing_abutment / locator_attachment / bar_attachment (implant only) |

Planned procedures (§11) are checked only for a valid kind — not against the current tooth state and with no
material (they describe future work, e.g. a crown planned on a tooth that is missing today and will get an implant).

`covered_teeth`: required for removable kinds and the bar kinds, ≥ 1 tooth, one arch, includes the row's tooth (the
lowest); forbidden for other kinds.

Warnings (save succeeds, `warnings[]` returned): `dental.warn_work_on_missing` (filling / root canal / caries on a
missing tooth), `dental.warn_leakage_without_crown`, `dental.warn_implant_mobility` (mobility 3 on an implant),
`dental.warn_denture_over_present` (removable kind covering present natural teeth).

### A.4 Chart-derived suggestion table (`shared/finding-rules.ts`)

| Rule key | Matches (open condition linked to / touched in the encounter) | Code |
|---|---|---|
| `caries_enamel_pit` | caries; surface O; max ICDAS 1–2 or depth E1–E2 | K02.51 |
| `caries_enamel_smooth` | caries; surface M/D/B/L/I; same depth | K02.61 |
| `caries_dentin_pit` | caries; surface O; ICDAS 3–6 or D1–D3 | K02.52 |
| `caries_dentin_smooth` | caries; surface M/D/B/L/I; same depth | K02.62 |
| `root_caries` | root_caries | K02.7 |
| `pulpitis_reversible` / `_irreversible` | pulpitis + detail | K04.01 / K04.02 |
| `pulp_necrosis` | pulp_necrosis | K04.1 |
| `apical_symptomatic` / `_asymptomatic` | periapical_lesion + detail | K04.4 / K04.5 |
| `radicular_cyst` | periapical_lesion + lesion_type cyst | K04.8 |
| `abscess_acute` / `_chronic` | abscess + detail | K04.7 / K04.6 |
| `attrition` / `abrasion` / `erosion` / `resorption` | same type | K03.0 / K03.1 / K03.2 / K03.3 |
| `calculus` | calculus | K03.6 |
| `retained_root` | retained_root | K08.3 |

A caries condition with no ICDAS/depth gives no suggestion (unknown depth). Missing teeth produce no suggestion
(partial-loss codes need class and cause — chosen by the clinician). One suggestion per (rule key, tooth).

## Migration 3 — `<ts>_perio_depth` (Part B)

### Enums

| Enum | Values |
|---|---|
| `PerioExamType` | `initial, re_evaluation, maintenance, custom` |
| `ImplantPerioStatus` | `healthy, mucositis, peri_implantitis, treated` |
| `GingivalPhenotype` | `thin, medium, thick` |
| `PerioAssessmentStatus` | `suggested, confirmed` |
| `PerioDiagnosis` | `health, gingivitis, periodontitis` |
| `PerioStage` | `stage_1, stage_2, stage_3, stage_4` |
| `PerioExtent` | `localized, generalized, molar_incisor` |
| `PerioGrade` | `grade_a, grade_b, grade_c` |
| `SmokingStatus` | `none, under_10, ten_or_more` |
| `DiabetesStatus` | `none, hba1c_under_7, hba1c_7_or_more` |

(Enum values may not start with a digit, so "10 or more a day" is `ten_or_more`, as in MVP v1.16.)

### Columns

| Table | Columns |
|---|---|
| `perio_exams` | `exam_type "PerioExamType" NOT NULL DEFAULT 'initial'`, `exam_type_label VARCHAR(60) NULL` (required when custom), `indices TEXT[] NOT NULL DEFAULT '{}'` |
| `perio_tooth_readings` | `implant_status NULL`, `phenotype NULL`, `ktw_b SMALLINT NULL` / `ktw_l` (0–15), `miller_b` / `miller_l SMALLINT NULL` (1–4), `cej_visible_b` / `cej_visible_l BOOLEAN NULL`, `step_b` / `step_l BOOLEAN NULL`, `copied_layers TEXT[] NOT NULL DEFAULT '{}'` |
| `perio_sites` | `plaque BOOLEAN NULL`, `plaque_index SMALLINT NULL` (0–3), `gingival_index SMALLINT NULL` (0–3), `mpi SMALLINT NULL` (0–3), `mbi SMALLINT NULL` (0–3) |

Validation: implant-only fields (`implant_status`, `mpi`, `mbi`) refused on non-implant readings; `indices` is
recomputed by the server after each tooth save (sets with ≥ 1 value).

### `perio_assessments` (NEW)

| Column | Type |
|---|---|
| `id` | UUID PK |
| `perio_exam_id` | UUID UNIQUE FK perio_exams |
| `patient_id`, `branch_id` | UUID FK |
| `status` | `PerioAssessmentStatus` NOT NULL DEFAULT suggested |
| `suggested` | JSONB NOT NULL (`{diagnosis, stage, extent, grade, recall_interval_months, reasons: [{field, rule, values}], missing: [field]}`) |
| `diagnosis`, `stage`, `extent`, `grade` | enums, NULL until confirmed |
| `override_reasons` | JSONB NULL (`{field: text}`) |
| `smoking`, `diabetes` | enums NULL |
| `hba1c` | DECIMAL(4,1) NULL (3.0–20.0) |
| `hba1c_date` | DATE NULL |
| `teeth_lost_perio` | SMALLINT NULL (0–32) |
| `bone_loss_pct` | SMALLINT NULL (0–100) |
| `recall_interval_months` | SMALLINT NULL (3/4/6/9/12) |
| `next_recall_date` | DATE NULL |
| `confirmed_at`, `confirmed_by` | NULL |
| `created_at`, `updated_at` | |

Indexes: UNIQUE `(perio_exam_id)`; `(branch_id, next_recall_date)`; `(patient_id, created_at)`.

**State machine** (§18): `suggested → confirmed` (PUT with `confirm: true`, all of diagnosis — and for
periodontitis stage, extent, grade — present; overrides need a reason); `confirmed → suggested` when the exam is
reopened (confirmed values kept). Created in the same transaction as exam completion; recomputed `suggested` on
re-completion and on every PUT that changes risk factors or `bone_loss_pct`.

### `microbiology_samples` (NEW)

| Column | Type |
|---|---|
| `id` | UUID PK |
| `patient_id`, `branch_id` | UUID FK |
| `sample_date` | DATE NOT NULL (not in the future) |
| `sites` | VARCHAR(200) NULL |
| `laboratory` | VARCHAR(120) NULL |
| `counts` | JSONB NOT NULL — keys ⊆ panel codes `aa, pg, tf, td, pi, pm, fn, cr, en, ec, cs, total`; values 0–9 integers (0 = not detected, n = 10ⁿ) |
| `notes` | TEXT NULL |
| `recorded_by` | UUID FK users |
| `deleted_at` | TIMESTAMPTZ NULL (soft delete) |
| `created_at`, `updated_at` | |

Index `(patient_id, sample_date)`. Permission data step: `perio_chart:analyze`, `microbiology:read`,
`microbiology:write` for system roles per §20.

## Migration 4 — `<ts>_clinical_exchange` (Part E)

| Table / enum | Change |
|---|---|
| enum `ClinicalImportStatus` | `previewed, applied, discarded` |
| enum `ClinicalImportFormat` | `fhir_r4` |
| `clinical_imports` (NEW) | `id`, `patient_id`, `branch_id`, `imported_by`, `file_name VARCHAR(255)`, `format`, `status` DEFAULT previewed, `items JSONB` (`[{id, kind: condition|procedure|status|perio_exam, summary, mappable, reason?, accepted?, result_id?}]`), `patient_mismatch BOOLEAN`, `applied_at NULL`, `created_at`, `updated_at`; index `(patient_id, created_at)` |
| `tooth_conditions`, `tooth_procedures`, `perio_exams` | + `clinical_import_id UUID NULL FK clinical_imports` |
| `tooth_procedures` | `procedure_id` → NULLABLE; CHECK `procedure_id IS NOT NULL OR clinical_import_id IS NOT NULL`; existing unique index kept |
| permissions data step | `clinical_data:export`, `export_anonymised`, `export_cohort`, `import` per §20 |

**State machine**: `previewed → applied` (once; 409 when not previewed) or `previewed → discarded`.

## Derived (not stored)

- **Hub summary** (§7 rule 8) — assembled from registered sources (R4).
- **Tooth history** (§7 rule 10) — from registered sources (R6).
- **Today board cards** (§8 rule 18).
- **Cairo type** per side, **recession** (= GM when > 0), **closed pockets**, **needs-treatment ranking**, **surface
  areas**, **ICC / Bland–Altman / Pearson / chi-square** — pure functions in `shared/perio*.ts`.
- **Latest mobility** — chart value vs last completed exam (R15).
- **Chart-derived suggestions** (A.4).

## Preferences (JSON `users.preferences`, §6 rule 9)

| Key | Type / values | Default |
|---|---|---|
| `perio_probing_order` | `standard \| bern \| right_to_left \| custom` | standard |
| `perio_probing_custom` | `[{segment: 'ur_b'\|'ul_b'\|'ul_o'\|'ur_o'\|'ll_o'\|'lr_o'\|'lr_b'\|'ll_b', direction: 'md'\|'dm'}] × 8, each segment once` | — |
| `perio_entry_mode` | `passes \| pairs` | passes |
| `perio_indices` | subset of `plaque, pi_gi, implant_indices, recession` | [] |
| `perio_graph_mirror` | boolean | false |
| `hide_wisdom_teeth` | boolean | false |
| `chart_layers` | subset of `pulp, bone, ortho` | [ortho] |
| `chart_summary_grouping` | `jaw \| quadrant \| sextant` | quadrant |
| `voice_dictation` | boolean | false |
| `sidebar_collapsed` | boolean | false |
