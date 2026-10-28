# Quickstart: validate prescriptions, phases 1a and 1b (053)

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

## Phase 1b — check the data steps

1. `SELECT allergy_status, count(*) FROM patients GROUP BY 1` → patients with allergies `listed`, the rest `unknown`.
2. The 1a role query above → the system Receptionist now holds `prescriptions:print`.
3. `SELECT seed_key FROM prescription_sets WHERE owner_user_id IS NULL` → six `dental:*` sets for a dental clinic;
   `SELECT type, channel, language FROM message_templates WHERE type = 'prescription'` → six templates; restarting the API
   adds none. `node dist/cli/rls-check.js` → `prescription_sets` covered.

## Phase 1b — scenarios

11. **A set in three clicks (US5, SC-001)** — a visit with diagnosis K04.7 → *Prescription*: the chips show *Dental
    abscess* and *Dental abscess — penicillin allergy* first → click *Dental abscess* (amoxicillin + ibuprofen, the
    diagnosis linked) → *Issue and print*. Switch off chlorhexidine in *Drug list* and use *After extraction* → a notice
    names the skipped drug. *Save as my set* on a draft → it shows among the chips for you only.
12. **Child dosing (US6)** — a 6-year-old with an intake weight of 20 kg today → amoxicillin 250 mg/5 mL: the hint reads
    30 mg/kg = 600 mg → **12 mL**; *Use weight dose*; issue → the print shows the weight and its day. A child never
    weighed → caution *record weight* → *Record weight* opens the intake; save 15 kg → the hint follows. 12 mL for a
    15 kg child → high *outside the range*. *Child — after extraction* for a 13 kg child → 8 mL paracetamol, 6.5 mL
    ibuprofen.
13. **Repeat, hub card, on course (US7)** — the patient hub → *Overview* → *Recent prescriptions* (last three, *Print*);
    with an open visit, *Repeat* → a draft there with the same drugs, checked again (a running course of the same class
    warns), no diagnosis copied. The hub header and the visit strip show *On course: Amoxicillin until <date>*; the
    patient's medicines are unchanged.
14. **Front desk (US8, SC-006)** — as the Receptionist on *Today*: the finished visit's card shows *Prescription ready* →
    *Print prescription* (A5 opens) or *Send prescription* → SMS → *Send* (2 clicks); the message is in the patient's
    *Messages* with the number, the drugs on one line joined by " ؛ " and the code. Yesterday's prescription, a draft or
    another branch's is not reachable (open `/prescriptions/<id>` → *not found*). As the Assistant: *Print* yes, *Send*
    refused. WhatsApp outside the 24-hour window needs the approved template (owner).
15. **Allergy status and pregnancy (US9)** — the patient form: tick *No known allergies* → the prescription's allergy
    caution is gone and the print says *None known*; add an allergy with it ticked → refused; clear the list → *not
    recorded* again. A female patient marked *Pregnant* → ibuprofen high; move the recorded day 300 days back → only an
    info asking to confirm. A male patient → the flag is not offered (the API refuses it).

## Gate (T023 + T041) — not run

Not run: the implementing agent had no test runner (the machine had under 0.5 GB free and another worktree's gate was
running). Run in this order and record the numbers here:

| Step | Command | Result |
|---|---|---|
| Prisma client | `cd server && npx prisma generate` | not run |
| Types | `npm run typecheck` (server, client, admin) | not run |
| Lint | `npm run lint` (server, client, admin) | not run |
| Server tests | folders shared, prescriptions, prescription-sets, drug-catalog, patients, communication (per file), migrations (per file), architecture, rbac, audit, isolation, entitlements, support-sessions, appointments, encounters, intake, organizations, users, text-suggestions, platform | not run |
| Client tests | 4 vitest shards | not run |
| Build | `npm run build:check` (client), admin build | not run |
| Migrations | `node scripts/check-migration-safety.mjs`, drift check | not run |
| Walk | scenarios 1–15 above, English and Arabic, 390 px and 1366 px | not done |
