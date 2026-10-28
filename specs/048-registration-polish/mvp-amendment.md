# MVP spec amendment for feature 048: v1.45 → v1.46

Target file: `docs/mvp-specification-v1.md`. Line numbers are from the `clinic_system-047` worktree (`ce8f70d`, spec
v1.45). Each *old* string below occurs exactly once in that file (checked with `grep -c`). Apply them in one docs commit
before any code (constitution I; AGENTS.md §7): `docs(048): MVP spec v1.46 — gender figure, the clinic's day for a birth
date, Arabic waiting-list names`.

Behaviour amended: §7 rule 12 (H1, owner's go 2026-10-28). Clarified: the date rules now say "the clinic's today" and
fix the Arabic names. Unchanged: entities, enums, endpoints, permissions (§20), §18 and §19.

---

## 1. Document Version (line 3)

**Old** (the first line of the block; the rest of the 1.45 entry stays as it is):
```
> **Document Version:** 1.45 (1.45 — 2026-10-27, feature 047 (branch access, production readiness audit 2026-10-25 Wave 2
```
**New**:
```
> **Document Version:** 1.46 (1.46 — 2026-10-28, feature 048 (registration polish, the clinic's feedback of 2026-10-27;
> owner decisions 2026-10-28): §7 rule 12 — a patient without a photo shows a man or woman figure for a male or female
> patient, initials only when the gender is not recorded or `other`; `gender` row — the Male / Female choice carries the
> same figure; `date_of_birth` row and rule 15 — a date of birth (and an import's registration date) is never after the
> clinic's today in its own time zone (§5), today itself accepted at any hour, no lower limit; §8 rule 18 — Arabic
> names: the waiting room «قائمة الانتظار», the appointment waitlist «قائمة انتظار الحجز»; §21 Patient 6–7.)
> (1.45 — 2026-10-27, feature 047 (branch access, production readiness audit 2026-10-25 Wave 2
```

## 2. §7 Patient table: `date_of_birth` row (line 1170)

**Old**:
```
| date_of_birth          | Date      | Required on create   | Cannot be blanked later (v1.13); *v1.21*: may be missing on an imported patient (rule 19) |
```
**New**:
```
| date_of_birth          | Date      | Required on create   | Cannot be blanked later (v1.13); *v1.21*: may be missing on an imported patient (rule 19); *v1.46*: never after the clinic's today — its own calendar day in the organisation's time zone (§5), today accepted at any hour; no lower limit |
```

## 3. §7 Patient table: `gender` row (line 1171)

**Old**:
```
| gender                 | Enum      | male/female/other    | Required on create; cannot be blanked later (v1.14); *v1.21*: may be missing on an imported patient (rule 19) |
```
**New**:
```
| gender                 | Enum      | male/female/other    | Required on create; cannot be blanked later (v1.14); *v1.21*: may be missing on an imported patient (rule 19); *v1.46*: the Male / Female choice shows a man / woman figure beside its label, also as the patient's default picture (rule 12) |
```

## 4. §7 rule 12 *Photo* (lines 1295–1297): the behaviour change

**Old**:
```
    previous one (the replacement is audited); shown on every patient card, initials when none.
```
**New**:
```
    previous one (the replacement is audited); shown on every patient card. *v1.46*: when there is none (or while it
    loads, or when it cannot be read), a male or female patient shows a man or woman figure instead: the hub header,
    the pre-visit card, the search results, the patient list and the registration form's photo box, which follows the
    gender as it is picked. Initials remain when the gender is not recorded or is `other`, and for staff.
```

## 5. §7 rule 15 *Importing patients* (lines 1327 and 1332)

**Old** (line 1327):
```
    invalid (a date in the future, an unknown gender, a malformed e-mail, an unknown nationality code) refuses it.
```
**New**:
```
    invalid (a date after the clinic's today — *v1.46*: its own calendar day, as the `date_of_birth` row —, an unknown
    gender, a malformed e-mail, an unknown nationality code) refuses it.
```
**Old** (line 1332, a fragment of the line):
```
previous file number and registration date (not in the future; the import date when missing).
```
**New**:
```
previous file number and registration date (not after the clinic's today; the import date when missing).
```

## 6. §8 rule 18 *Today board* (line 1611): the Arabic names, a wording record only

**Old** (a fragment of the line):
```
It is the waiting list of the **clinic dashboard**, the home page
```
**New**:
```
It is the waiting list of the **clinic dashboard** (*v1.46*: named «قائمة الانتظار» in Arabic and
    *Waiting room* in English; the appointment waitlist of this section is «قائمة انتظار الحجز» / *Waitlist* on every
    screen and server message, so the two never share a name), the home page
```

## 7. §21 Edge Cases, *Patient* table (after row 5, line 4691)

**Old**:
```
| 5 | Minor patient (< 18) | Emergency contact is mandatory |
```
**New**:
```
| 5 | Minor patient (< 18) | Emergency contact is mandatory |
| 6 | Today's date of birth entered just after midnight (before 03:00 at UTC+3, 04:00 at UTC+4) | *v1.46*: accepted — "today" is the clinic's calendar day in its time zone (§5), never UTC; a later date is refused with `validation.future_date` on create, update and import; the form's calendar offers no later day |
| 7 | Patient without a photo | *v1.46*: the man / woman figure for a male / female patient; initials when the gender is not recorded or `other` (§7 rule 12) |
```

---

**Not amended** (checked):
- §20: no new resource or action.
- §6 rule 9: no new preference.
- §22.
- The constitution: no new principle or gate.

The rename itself needs no rule, because the spec fixed no Arabic label before v1.46 (`grep «غرفة الانتظار»` finds no
hit in the spec). §8 rule 18 records the names only so that a later change is a visible amendment.
