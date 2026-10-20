# Data Model: Landing Experience (033)

No schema change and no migration.

## BodyRegion (existing)
- `anchor_key` — now meaningful: one of `BODY_ANCHORS` (head, brain, ent, eyes, face, mouth, teeth, gums, jaw, chest,
  lungs, abdomen, kidneys, pelvis, joints, skin, whole) or null; validated on console writes; the seed sets it on new
  regions and fills it only where it is null.
- New seeded regions: brain, ears-nose-throat (under head-and-neck), heart, lungs, abdomen, kidneys, pelvis,
  bones-joints, mind (no anchor).

## Specialty (existing)
- `coverage[]` items gain an optional `key` from `COVERAGE_KEYS` (JSON, no column change):
  `appointments → core.scheduling`, `patients → core.patients`, `visits → core.encounters`, `intake → core.intake`,
  `dental_chart → dental.chart`, `perio → dental.perio`, `treatment_plans → core.plans`, `documents → core.documents`,
  `billing → core.billing`, `insurance → core.billing.insurance`, `messaging → core.communication.manual`,
  `follow_ups → core.followups`, `reports → core.reports` (module keys as in `server/src/config/modules.ts`).
- Rule: an included keyed line whose module is a *specialty* module must be in `module_keys`.
- New seeded specialties (status *requested*): cardiology, orthopedics, ent, neurology, internal-medicine,
  obstetrics-gynecology, urology, gastroenterology, pulmonology, psychiatry, physiotherapy, general-practice.

## Site event (existing)
- New names: `body_zoom_out`, `workspace_card_opened`, `workspace_build_skipped`, `journey_back`.
- New props: `card`, `depth`, `skipped`, `stage`.
- Funnel steps: `explored` (body_region_selected), `proof_completed` (demo_completed).

## Screen manifest (site file `landing/src/data/screens.json`)
`{ generated_at, git_sha, steps: { <step>: { <lang>: { <device>: { width, height, files: [{ src, width, height, format }] } } } } }`
