# Quickstart: validate prescriptions, phase 1a (053)

## Prerequisites

- `docker compose up -d` (Postgres 5433, Redis 6379); `cd server && npx prisma generate && npm run prisma:deploy &&
  npm run db:roles`.
- API and clinic app running (`npm run dev` in `server/` and `client/`).
- A dental clinic (the demo clinic or the owner's), a doctor who is a **provider**, and a patient with an allergy
  ("Penicillin / بنسلين") and a current medication ("Warfarin").

## Check the data steps

1. `SELECT code FROM plans WHERE NOT ('core.prescriptions' = ANY(module_keys))` → no rows.
2. `SELECT key, default_enabled FROM feature_flags WHERE key = 'core.prescriptions'` → one row, on.
3. `SELECT r.slug, p.resource, p.action FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON
   p.id = rp.permission_id WHERE p.resource IN ('prescriptions','drug_catalog') ORDER BY 1,2,3` → Owner / Admin all four,
   Doctor read + write (own) + print, Assistant read + print, nothing for Receptionist / Accountant.
4. `node dist/cli/rls-check.js` → `drug_catalog_items`, `prescriptions`, `prescription_items`, `prescription_diagnoses`
   covered by a forced policy.
5. `SELECT count(*) FROM drug_catalog_items WHERE seed_key LIKE 'dental:%'` → 30 for a dental clinic (0 for a
   dermatology-only clinic); restarting the API adds none.

## Scenarios

1. **Licence** — as the doctor, open a visit → *Prescription* (right after *Diagnosis*): the hint says the licence is
   added in *Administration → Users → staff details* and *Issue and print* is off. As Admin add the doctor's licence and
   specialty there, and the clinic's licence and paper size (A5) in *Administration → Organisation*.
2. **Three clicks (SC-001)** — record a diagnosis (K04.7) → *Prescribe* on its row (section opens, diagnosis linked) →
   *Add a drug* → pick *Amoxicillin 500 mg* from the most used → *Issue and print*. Count the clicks after the section:
   drug, issue = 2 (3 with the section). The A5 print opens: Arabic for an Arabic-speaking patient, right to left,
   "Amoxicillin" in Latin, directions in Arabic, the allergies line, the prescriber's licence, a QR of "RX-2026-00001 ·
   code". The section shows 1 and a tick; *Summary* lists it; *Next steps* offers *Print prescription*.
3. **High warning (RX10)** — for the penicillin-allergic patient, add amoxicillin → *Safety warnings* shows *High:
   covers penicillins…*; the button reads *Issue anyway*; type a reason → issue. *Administration → Audit log* shows the
   issue with the acknowledged key and the reason. Add ibuprofen for the warfarin patient → high interaction warning.
4. **Typed and controlled** — type "Salt rinse" → *Add "Salt rinse" as a typed drug* → info "not checked". Type the
   generic name of an entry marked controlled (mark one in *Drug list* first) → it is never offered; issuing a typed line
   with that name answers *drug unavailable*.
5. **Correct and cancel (RX8)** — on the issued prescription: *Correct* → it is cancelled and a draft copy opens; issue the
   copy → a new number. *Cancel prescription* without a reason → refused; with "Wrong drug" → cancelled; *Print* reprints
   with *CANCELLED*.
6. **Window (RX2)** — close the visit: the section stays editable today; tomorrow (or with the clock moved) it is
   read-only with *The visit is closed*. Reopen as Admin → editable again. Cancel a visit with a draft and an issued one →
   the draft is gone, the issued one says *Visit cancelled*.
7. **Two tabs** — open the same draft in two tabs and issue in both → one number, the other tab gets *stale update*.
8. **Drug list (US4)** — *Administration → Drug list*: add a drug, edit a starter drug's usual dose (its generic name,
   form, strength and route are locked), switch one off (it disappears from the prescriber's list; issued prescriptions
   keep their copy), switch it on.
9. **Timeline and access** — the patient hub → *Timeline*: *Prescription RX-… issued: Amoxicillin*. As a receptionist
   the section, the timeline type and the drug list are absent (1b adds the desk's print). In a support session every
   prescription write answers *read only*.
10. **Module off** — console → *Feature flags* → `core.prescriptions` off: the visit's section is read-only with the *not
    in your plan* refusal on writes; reads and prints still work.

## Gate (T023) — not run

Not run: the implementing agent had no test runner (the machine had under 0.5 GB free and another worktree's gate was
running). Run in this order and record the numbers here:

| Step | Command | Result |
|---|---|---|
| Prisma client | `cd server && npx prisma generate` | not run |
| Types | `npm run typecheck` (server, client, admin) | not run |
| Lint | `npm run lint` (server, client, admin) | not run |
| Server tests | folders shared, prescriptions, drug-catalog, migrations (per file), architecture, rbac, audit, isolation, entitlements, support-sessions, encounters, intake, organizations, users, text-suggestions, platform | not run |
| Client tests | 4 vitest shards | not run |
| Build | `npm run build:check` (client), admin build | not run |
| Migrations | `node scripts/check-migration-safety.mjs`, drift check | not run |
| Walk | scenarios 1–10 above, English and Arabic, 390 px and 1366 px | not done |
