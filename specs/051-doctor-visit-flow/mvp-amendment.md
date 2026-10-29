# MVP spec amendment v1.49 — feature 051 (doctor's visit flow)

Target: `docs/mvp-specification-v1.md` (line numbers as of `clinic_system-047`, v1.45; 048–050 add v1.46–v1.48 first).
Each block gives the **old** text and the **new** text. Rule numbers 26–27 are the next free §9 numbers after 046 (rule
25); renumber them if 048–050 took them.

## Document Version (line 3)

New first entry (the 1.45 entry and older become the parenthesised history, as each feature does):

> **Document Version:** 1.49 (1.49 — 2026-10-28, feature 051 (doctor's visit flow; clinic feedback 2026-10-27, owner
> decisions 2026-10-28): §8 rules 18 and 27 — *Open visit* starts, resumes or opens a visit (a completed one read-only),
> *Close visit* completes it from the page or the doctor's row, a provider's waiting room opens on *Open* with *Closed
> visits (n)*; §9 rule 16 — one *Diagnosis* section (intake, complaint, signs and symptoms, notes, diagnoses), *Visits*
> lists every visit the reader may see with an upload per visit (drift fixed: no two-row fold since 2026-10-23); rules 8,
> 10, 21 — *Close visit* names the completion; new rules 26 (a service linked to a diagnosis of the patient, required by
> `Organization.services_need_diagnosis`) and 27 (one procedure per tooth, quantity 1); §5 the setting; §9 Procedure
> `diagnosis_id`; §19 index; §20 note; §21 Encounter 5–11; §22 steps 9, 11, 14, 16.)

## §5 Organization (after line 648)

**New row**:
`| services_need_diagnosis | Boolean | Default: false | *v1.49* — a new service (§9 Procedure) must be linked to a diagnosis of the patient (§9 rule 26); changed by the Owner only (Organization Write) |`

**Line 753, old**: `PUT /api/v1/organizations/:id # Update organization (v1.16: + voice_dictation_enabled, follow_up_window_days)`
**New**: `… (v1.16: + voice_dictation_enabled, follow_up_window_days; v1.49: + services_need_diagnosis)`

## §8 rule 18 (lines 1607-1615) — append

**New sentence at the end**: *v1.49*: for a provider the *Done* group is folded behind *Show closed visits (n)*, as
*No-show / Cancelled* is; other users see it open.

## §8 rule 27 (lines 1727-1739)

**Old**: "… *Actions* — … *Call* (Checked-in), *Start visit* / *Open visit*, *Take payment* …" and "… with status
filters and their counts:"
**New**: "… *Actions* — … *Call* (Checked-in), *Open visit* (*v1.49*: one action — starts the visit of a Checked-in
appointment or resumes its open one (providers, §9 rule 8), opens an In-progress visit, opens a completed visit read-only
(Encounters Read with its scope); never while Awaiting payment (rule 22) or on a cancelled visit), *Close visit*
(*v1.49*: an In-progress visit, providers with Encounters Update and its scope — §9 rule 8 —, after a confirmation; the
§9 completion, refused for an empty visit), *Take payment* …" and "… with status filters and their counts (*v1.49*: a
provider's table opens on *Open* — Awaiting payment, Waiting, In chair — beside *Closed visits (n)* (Done) and *All*;
other users keep *All* and the per-status filters):"

## §9 Procedure entity (after line 1934)

**New row**:
`| diagnosis_id | UUID | FK → Diagnosis (opt.) | *v1.49* — the diagnosis the service treats (rule 26); kept when the diagnosis's visit is later cancelled |`

## §9 Encounter Flow (lines 1977-1999)

**Old**: `Record Chief Complaint ↓ Add Clinical / Examination Notes ↓ Record Diagnoses ↓ Perform Procedures …
↓ Complete Encounter (status: completed)`
**New**: `Diagnosis section: intake, chief complaint, signs and symptoms, clinical / examination notes, diagnoses ↓
Perform Procedures, each linked to a diagnosis (rule 26) … ↓ Close visit (complete the encounter, status: completed)`

## §9 rule 8 (line 2018)

**Old**: "Only providers (users with `is_provider = true`) can create/complete encounters."
**New**: "… can create/complete encounters (*v1.49*: *Open visit* creates one, *Close visit* completes one — on the page
or the provider's waiting-room row). *Close visit* is not *Treatment finished* (rule 24): the case stays open."

## §9 rule 10 (line 2020) and rule 21 (lines 2122-2127)

**Old**: "… is saved together with *Complete visit* …" / "after *Complete visit* the encounter page offers …"
**New**: "… is saved together with *Close visit* …" / "after *Close visit* the encounter page offers …"

## §9 rule 16 (lines 2047-2078) — the *Revised 2026-10-19* and *v1.33* paragraphs and the marks table replaced

**Old** (drift): "the patient's earlier visits under them, then one large button per section — *Complaint and notes*,
*Diagnosis* (findings), *Services* … an open visit starts on *Complaint* … *v1.33 (feature 037, owner decision D1)*: the
earlier visits show the two most recent rows with *Show more* (up to five, as before); the eight section buttons stay."
and marks `Complaint | Saved complaint or notes`, `Findings | At least one finding`.
**New**: "*Revised 2026-10-19, 2026-10-23 and v1.49*: the page opens with the patient card and a short visit card side by
side, then one button per section, in this order: *Visits*, *Diagnosis*, *Services*, *Dental chart*, *Skin* (§27),
*Periodontal chart*, *Treatment plan*, *Documents*, *Summary* — each with its mark or count; sections the user may not read
are left out. One section is shown at a time (`?panel=`; the former `complaint` and `findings` open *Diagnosis*); an open
visit starts on *Diagnosis*, a finished one on *Summary*; switching keeps unsaved drafts.
- **Visits**: every visit of the patient the reader may see (Encounters Read with its scope, §20 (a)) — this visit first,
  marked *This visit*, then the rest by date, 20 a page with *Show more*; each row opens its visit and, for Documents Upload
  holders on a non-cancelled visit, offers *Add photo or X-ray* (file picker → upload dialog with that visit and category
  X-ray, §16). Shown to providers and full Encounters readers. The count is all rows.
- **Diagnosis**: the intake (rule 17), the chief complaint, *Signs and symptoms* (symptom and sign findings), the clinical
  and examination notes with one *Save notes*, and *Diagnosis* (diagnosis and chronic-condition findings, with the
  chart-derived suggestions of rule 22). Assistants write signs and symptoms only (rule 14).
- **Completion marks**: Diagnosis — at least one finding of kind diagnosis (count: all findings); Chart, Procedures
  (*Services*), Plan, Summary as before."
"Steps never block *Complete visit*" → "Steps never block *Close visit*. Only the empty-encounter rule applies; creating a
service may need a diagnosis (rule 26)." Summary warnings unchanged.

## §9 new rule 26 — Services and diagnoses (*v1.49*)

26. *v1.49* — **A service names its diagnosis.** A procedure may carry `diagnosis_id`: a finding of kind **diagnosis**, not
    removed, of the same patient, from a visit that is not cancelled — this visit or an earlier one (a later stage of
    earlier work keeps its first diagnosis) — and, for a caller whose Encounters scope is own records, from this visit or
    one of their own visits; anything else is refused (`errors.diagnosis_link_invalid`, field `diagnosis_id`).
    - With `Organization.services_need_diagnosis` on, a new procedure without a link is refused
      (`errors.procedure_diagnosis_required`); an edit may change the link but not clear it; cancelling is always allowed;
      services recorded before the setting was turned on keep no link.
    - With it off, the link is offered and pre-picked, never required.
    - The service form pre-picks the diagnosis whose teeth include the service's tooth, else the visit's only diagnosis,
      else the only one offered; with none it reminds the user, opens *Diagnosis* or records one in place.
    - A diagnosis linked to a non-cancelled procedure cannot be removed (409 `errors.diagnosis_linked_to_service`, naming
      the services). The *Services* section reminds when the visit has no diagnosis.
    - `GET /encounters/:id` carries `services_need_diagnosis` and, for an In-progress visit, `earlier_diagnoses` (the
      patient's linkable diagnoses of other visits within the reader's scope, newest first, at most 50); each procedure
      carries its `diagnosis` (id, code, names, visit).

## §9 new rule 27 — One procedure per tooth (*v1.49*)

27. *v1.49* — **Quantity follows the teeth.** A service recorded on several teeth is saved as one procedure per tooth,
    each of quantity 1; the form shows "N (one per tooth)" and the total N × the per-tooth total. The API refuses a new
    procedure with a tooth and quantity above 1 (`errors.quantity_per_tooth`, field `quantity`), and an edit that raises a
    toothed procedure above 1 or sets a tooth on one above 1. Work spanning teeth (§10 rule 15 `covered_teeth` kinds) and
    services without a tooth keep a free quantity. Rows recorded before v1.49 keep theirs. The *Services* list shows each
    row's tooth with its surfaces in the reader's notation (§10 *v1.41* note), the covered teeth of spanning work, or "—".

## §9 API Endpoints (lines 2160, 2180-2182)

**New notes**: `GET /api/v1/encounters/:id # … v1.49: + services_need_diagnosis, earlier_diagnoses (rule 26)`;
`POST /encounters/:id/procedures`, `PUT /procedures/:id` `# v1.49: + diagnosis_id (rule 26), quantity rule 27`.

## §19 Indexes (after line 4425)

**New row**: `| procedures | (diagnosis_id) | B-Tree (*v1.49*) |`

## §20 Permission matrix notes (after line 4629) — no new pair

**New bullet**: "*v1.49*: *Open visit* on a completed visit needs Encounters Read with its scope; *Close visit* on the
waiting-room row is Encounters Update with its scope, providers only (§9 rule 8); linking a service to a diagnosis is part
of the procedure write (Encounters Update with its scope), and the diagnoses offered follow Encounters Read (a); the
*Services need a diagnosis* setting is Organization Write (Owner)."

## §21 Encounter (lines 4721-4729) — new rows

| # | Edge Case | Business Rule |
|---|---|---|
| 5 | Removing a diagnosis a service is linked to | Refused, naming the services; allowed once they are cancelled |
| 6 | Continuing earlier work (root canal stage 2) | The service links the earlier visit's diagnosis (§9 rule 26) |
| 7 | *Services need a diagnosis* turned on with older unlinked services | They stay; an edit may not clear a link; a cancel is free |
| 8 | Another doctor's earlier diagnosis (own-scope doctor) | Not offered and refused; the doctor records one on this visit |
| 9 | A linked diagnosis's visit cancelled later | The link stays; that diagnosis is not offered for new links |
| 10 | One service on several teeth | One procedure per tooth, quantity 1 each; spanning work keeps its quantity |
| 11 | *Close visit* on an empty visit from the waiting room | Refused (empty encounter); the row stays in *Open* |

## §22 Critical path (lines 4998-5019)

**Old → new**: "9. Doctor opens the encounter" → "9. Doctor opens the encounter (*Open visit*)"; "11. Doctor adds
diagnosis" → "11. Doctor adds a diagnosis (the *Diagnosis* section)"; "14. Doctor performs procedures (linked to treatment
plan)" → "14. Doctor performs procedures (linked to the treatment plan and to a diagnosis)"; "16. Doctor completes
encounter" → "16. Doctor closes the encounter (*Close visit*)". Module row *Encounters*: "Create, add notes/diagnoses/
procedures, complete" → "Create (*Open visit*), add notes/diagnoses/procedures linked to a diagnosis, close (*Close visit*)".
