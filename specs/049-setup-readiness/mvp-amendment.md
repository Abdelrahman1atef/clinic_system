# MVP specification amendment — v1.47 (feature 049, setup readiness)

Line numbers are those of `docs/mvp-specification-v1.md` at v1.45 (`clinic_system-047`, ce8f70d); 045 (v1.43) and 048 (v1.46)
will shift them — the quoted text is the anchor. Lane 3: this text is approved by the owner before any code.

## Document Version entry (top of the file, line 3)

> **Document Version:** 1.47 (1.47 — 2026-10-28, feature 049 (setup readiness; owner request and decisions 2026-10-28): §5
> *Setup Readiness Amendment* SR1–SR9 — a *Finish setup* list for Owner and Admin (dashboard card and banner until the required
> steps are done), computed from the clinic's data, for every clinic; a consultation fee **not set** is not 0 — the clinic's
> default fees are optional (NULL = not chosen) and the actions that need an undecided fee or unconfirmed billing settings are
> refused with `setup_required` and a link, nothing else; `billing_confirmed_at`; the Owner can be made a provider when the clinic
> is created (sign-up, console, bootstrap); §8 rules 22–23, §9 rule 8, §12 rules 12, 14, 17, 27, 28, 35, §25 P15, §26 G21–G22,
> §19, §20 note, §21 *Setup readiness*, §22 step 0. Existing clinics: a default fee of 0 becomes *not set* (re-asked once).)

## §5 Organization entity table (after line 646 `onboarding_hidden_at`) — new row
| billing_confirmed_at | Timestamp | Optional | *v1.47* — the first save of the billing settings (§12 rule 12; §5 SR3) |

## §5 — new subsection after the Organization rules: *Setup Readiness Amendment (v1.47, feature 049)*
- **SR1 — The setup list.** Computed from the clinic's data, never ticked by hand. **Required**: `provider` (at least one active
  user with `is_provider`), `consultation_fees` (every active or invited provider has a new-consultation and a follow-up fee —
  their own, else the clinic default — chosen, 0 allowed), `billing` (`billing_confirmed_at` set), `hours` (every active branch
  has an open working day). **Recommended**: profile, rooms, services, staff, messaging, first patient, first appointment (§26
  G22). A step of a module the clinic is not entitled to is left out (`core.billing` off → no `consultation_fees`, no `billing`).
  The clinic is **ready** when every required step is done.
- **SR2 — "Not set" is not 0.** `Organization.default_new_consultation_fee` / `default_follow_up_fee` are optional; NULL = not
  chosen; a new clinic starts with both NULL. A chosen value (0 = free) can be changed, never cleared. A provider's own fee NULL =
  the clinic default. A provider's fee for a category is their own, else the clinic's, else **not set** (§12 rule 14).
- **SR3 — Billing settings confirmed.** The first `PUT /billing-settings` (any save, a confirming one too) sets
  `billing_confirmed_at`, recorded in that save's audit entry; later saves keep it.
- **SR4 — Refusal.** Only the actions of SR5 are refused, with 409, the message `setup.consultation_fee_not_set` (the provider's
  name) or `setup.billing_not_confirmed`, and `{ code: 'setup_required', item, provider_id?, path }`; the app shows one toast with
  *Fix it* (to `path`) for a holder of the grant that fixes it (Services Write for fees and billing, Branches Write for hours),
  else "Ask an owner or an admin". Each refusal is logged as `setup.action_refused` (item and route only).
- **SR5 — Gated actions.** (a) A check-in (§8 rule 22) or walk-in check-in (§8 rule 23) of a provider whose fee for the visit
  category is not set, while the clinic collects first or the arrival is early (§8 rule 28) — before anything is written (no
  walk-in appointment is created); (b) a doctor's walk-in visit with the same fee not set while the clinic collects first; (c) the
  check-in invoice of such an appointment (§12 rule 28); (d) issuing any invoice while `billing_confirmed_at` is not set, and
  issuing a visit's invoice whose consultation is not billed by a check-in invoice while its fee is not set (§12 rule 17).
- **SR6 — Never refused for setup.** Everything else: registration, booking (§8 rule 1 decides), check-in while the clinic does
  not collect first, *Let in without payment*, charting, completing a visit (§12 rules 13 and 27 decide its billing), payments
  on issued invoices, reports, messages.
- **SR7 — Who sees it.** `GET /api/v1/onboarding` (Organization Read — Owner, Admin) answers `ready` and each step with
  `required`, `done`, `path`, `blocks` and `missing` (the providers and the fees they lack; the branches without hours), for every
  clinic. Card on the dashboard; a banner on every screen while not ready (not on a read-only clinic, not on the dashboard);
  *Hide* (G22) only once ready; a required step undone later shows card and banner again. The `provider` step offers *I treat
  patients myself* (the user's own `PUT /users/:id`, Users Write) and *Add a doctor*.
- **SR8 — The Owner who treats patients.** Every way a clinic is made (§25 P15 — console, sign-up G21, `bootstrap`) asks whether
  the Owner treats patients; yes → the Owner is created with `is_provider = true`.
- **SR9 — Upgrade.** On v1.47 an existing clinic's default fee of exactly 0 becomes NULL (not set) and any other value stays;
  provider fees stay; `billing_confirmed_at` = the earliest of its first recorded billing-settings save, first issued invoice or
  first payment (none → not confirmed).

## §6 User entity, `is_provider` row (line 806)
- Old: `| is_provider | Boolean | Default: false | Is this user a clinical provider? |`
- New: `… | Is this user a clinical provider? *v1.47*: the Owner gets `true` at creation when the creator says the Owner treats
  patients (§5 SR8) |`

## §8 rule 22, *Check-in* bullet (lines 1646–1653)
- Old (end): "… otherwise to Checked-in as before. The answer is the appointment (its `status` says which)."
- New (appended): "*v1.47*: when the fee of the visit category is **not set** (§5 SR2) and the clinic collects first, the
  check-in is refused with `setup_required` (§5 SR4) and nothing changes."

## §8 rule 23 (lines 1672–1684)
- Old: "… rule 22 still decides Checked-in or Awaiting payment." / "… it is refused with 409 `encounter.walk_in_payment_required`"
- New (appended to each): walk-in check-in — "*v1.47*: a fee not set while the clinic collects first → `setup_required` before the
  appointment is made"; walk-in visit — "*v1.47*: while the clinic collects first, a fee **not set** is refused with
  `setup_required` (it was let through as 0)".

## §9 rule 8 (line 2018)
- Old: "8. Only providers (users with `is_provider = true`) can create/complete encounters."
- New (appended): "*v1.47*: the refusal offers a Users Write holder *Mark me as a provider* (§5 SR7)."

## §12 v1.17 entity table, Organization row (line 3120)
- Old: "`default_new_consultation_fee` (Decimal, default 0), `default_follow_up_fee` (Decimal, default 0)"
- New: "`default_new_consultation_fee`, `default_follow_up_fee` (Decimal, optional — *v1.47*: NULL = not chosen, §5 SR2)"

## §12 rule 12 (line 3138)
- Old: "… and each provider's fees (`PUT /users/:id/fees`). Changes apply to drafts prepared afterwards, never to issued invoices,
  and are audited."
- New (appended): "*v1.47*: the first save sets `billing_confirmed_at` (§5 SR3); a default fee left empty stays *not set* and a
  chosen one is never cleared; the answer carries both."

## §12 rule 14 (lines 3148–3153)
- Old: "one `consultation` line when the fee is > 0 — … `default_follow_up_fee` (0 by default, so no line)"
- New: "one `consultation` line when the fee is **chosen** and > 0 — … `default_follow_up_fee` (*v1.47*: not set by default); a
  fee **not set** (§5 SR2) adds no line and leaves the visit's consultation undecided (rule 17 refuses its issue)"

## §12 rule 17 (line 3166)
- New (appended): "*v1.47*: refused with `setup_required` while `billing_confirmed_at` is not set, and for a visit's invoice whose
  consultation is undecided (rule 14) and not billed by a check-in invoice (rule 29) — after the fee is chosen, *Refresh* adds it."

## §12 rule 27, *On completion* (lines 3215–3219)
- Old: "… else `free_follow_up` for a `follow_up` encounter; otherwise (e.g. a new consultation at a fee of 0 …) no reason."
- New: "… else `free_follow_up` for a `follow_up` encounter whose follow-up fee was **chosen** 0; otherwise (a fee not set — *v1.47*
  —, a new consultation at a fee of 0, …) no reason, so the visit stays *Not invoiced*."

## §12 rule 28 (line 3286)
- Old: "with 422 `invoice.no_consultation_fee` when that fee is 0 (a free follow-up — nothing to collect)"
- New: "… when that fee is 0; *v1.47*: with 409 `setup_required` when it is not set (§5 SR4)"

## §12 rule 35 (lines 3346–3356)
- Old: "… `no_fee` when the fee is 0, else `pending`"
- New: "… `no_fee` when the fee is 0, *v1.47* `fee_not_set` (with `fee: null` and the link of §5 SR4) when it is not set, else `pending`"

## §25 P15 (line 5396)
- New (appended): "*v1.47*: the request may say the Owner treats patients (`owner.is_provider`, §5 SR8); a new clinic's default
  fees start not set (§5 SR2)."

## §26 G21 (line 6212)
- New (appended to the field list): "whether the owner treats patients (`owner_is_provider`, stored on the PendingSignup and passed
  to P15 — §5 SR8)". Entity `PendingSignup`: + `owner_is_provider` (Boolean, default false).

## §26 G22 (lines 6221–6226)
- Old: "**Onboarding checklist** (`GET /api/v1/onboarding`, Owner and Admin): items computed from the clinic's data — profile …,
  billing settings saved (a recorded save) …; `POST /api/v1/onboarding/hide` … allowed once every required item is done."
- New: "**Onboarding checklist** — *v1.47*: the *Finish setup* list of §5 SR1/SR7, for every clinic (not only sign-ups):
  required provider, consultation fees, billing settings confirmed (`billing_confirmed_at`, not the audit trail) and working hours
  per branch; recommended profile, rooms, services, staff, messaging, first patient, first appointment; `hide` as before."

## §19 Database design (after the v1.45 rows)
- *v1.47*: `organizations.default_new_consultation_fee` / `default_follow_up_fee` nullable without default; +
  `organizations.billing_confirmed_at`; + `pending_signups.owner_is_provider`. No new table or index; no row-level-security
  change. Migration `…_setup_readiness` with the SR9 data step (per organisation) and a rollback file (NULL → 0).

## §20 Notes (after the v1.45 note)
- *v1.47* (setup readiness, §5 SR1–SR9): no new permission. The setup list is Organization Read (Owner, Admin); fixing it uses
  existing grants — Services Write (fees, billing settings), Branches Write (hours), Users Write (*I treat patients myself*). A
  `setup_required` refusal is not a permission refusal: it answers every role the same way.

## §21 — new table *Setup readiness (v1.47, §5 SR1–SR9)*
| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Doctor's fee not set, clinic collects first, patient arrives | Check-in and walk-in check-in refused with the link; nothing written |
| 2 | Same, clinic does not collect first | Check-in allowed; at completion no consultation line and no `free_follow_up`; the issue waits for the fee |
| 3 | A fee of 0 chosen | Free: no line, `free_follow_up` for a follow-up, check-in invoice refused as `no_consultation_fee` |
| 4 | A doctor's own fee cleared while the clinic default is not set | The doctor is *not set* again; card and banner return |
| 5 | New doctor (ticked or invited) without own fees | Listed under consultation fees until covered by own or default fees |
| 6 | First invoice before billing settings were saved | Refused with the link; one *Save* confirms (the currency then locks at the first issue, §12 rule 34) |
| 7 | Required step done, then undone | The hidden card and the banner come back |
| 8 | Clinic without the billing module | No fee or billing steps; no setup refusal |
| 9 | Existing clinic on upgrade | Default 0 → not set; other values kept; confirmation from history (§5 SR9) |

## §22 Critical path (line 4981 table) — step 0 note
- *v1.47*: the bootstrapped clinic starts not ready: a check-in is refused with `setup_required`; the Owner chooses the fees and
  saves *Billing settings*; the 23 steps then run as before.
