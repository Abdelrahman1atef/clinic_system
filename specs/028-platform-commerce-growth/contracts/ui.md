# UI contract — 028

Both apps: only `@clinic/ui` kit components, token utilities, every string in `en` and `ar`, RTL-correct. Click
counts from the screen where the user starts (docs/rules.md §6a).

## Operator console (`admin/`)

Navigation (SUPER_ADMIN §3): **Operate** — Overview, Clinics, Support sessions, Staff search, Health · **Commerce** —
Plans, Feature flags · **Growth** — Leads, Specialties, Demand, Funnel · **Platform** — Announcements, Audit log,
Administrators, Settings. Items hide when the role lacks the read key.

| Screen | Content | Actions (clicks) |
|---|---|---|
| Overview (027 + tiles) | + trials ending this week, clinics near / over a limit, overrides ending in 14 days, new leads this week, leads due for anonymisation | each tile opens its filtered list (1) |
| Clinic page header | status chip, plan, trial end | *Extend trial* (2: button → reason dialog), *Activate* (2 + code), *Start support session* (2 + code) |
| Clinic → Plan & limits | plan with history; limits with usage bars (80 % / 100 % colours); overrides with end dates | *Change plan* (2 + code), *Override limit* (2 + code), *Remove override* (2) |
| Clinic → Features | every module: on / off / read-only, source badges | *Override* (2 + code), *Remove* (2) |
| Clinic → Profile | + specialties chips | *Edit specialties* (2) |
| Clinic → Support access | setting (read-only for the operator), sessions | *Start session* (2 + code), *Open* (1), *End* (1) |
| Clinic → Staff | + "factor: on / off / required" column | *Reset second factor* (2 + code) |
| Support sessions | all sessions, filters | *Open*, *End* |
| Plans | table: code, names, prices (placeholder badge), limits, modules, public, status, clinics | *New plan* / *Edit* (drawer, 2), *Retire* (2 + code) |
| Feature flags | key, description, default, start, overrides count | *Edit* (2 + code) |
| Announcements | list with state (scheduled / live / ended) and a preview in both languages | *New* (2), *Edit*, *End* (2) |
| Leads | search, filters, review flag, assigned | *New lead* (2: button → form with live duplicate check), *Export* (2 + code) |
| Lead page | contact, consents, lawful basis, status stepper, timeline, requests, demos, WhatsApp click-to-chat link | *Change status* (1–2), *Assign* (2), *Add note* (2), *Merge* (3), *Convert* (1 → pre-filled create-clinic form), *Erase* (2 + code) |
| Specialties | tree by body region; status chips; inconsistent flag | *New* / *Edit* (drawer), *Change status* (2: dialog with note), *Notify requesters* (2) |
| Demand | table per specialty with score and "not rated" markers; free-text requests | row → leads (1); *Map to specialty* (2) |
| Funnel | steps with counts and conversions, biggest drop highlighted | filters |
| Settings | *Passkey required* toggle | toggle (1 + code) |
| My account → Passkeys | list | *Add passkey* (2 + code + browser prompt), *Remove* (2 + code) |
| Sign-in | after password: *Use passkey* (default when registered) or *Use code* | — |

## Clinic app (`client/`)

| Where | Change |
|---|---|
| Login | second step: 6-digit code, *Use a recovery code* toggle; set-up step when required (QR, confirm, recovery codes shown once with *Copy* and *Download*) |
| My account → Security | two-step sign-in card: status, *Turn on*, *New recovery codes*, *Turn off* (hidden when required) |
| Settings → Plan and usage (Owner, Admin) | plan, modules (included / read-only / not included), limit bars, overrides, trial days left, upgrade contacts |
| Settings → Support access (Owner) | setting (3 options, 1 click), pending requests (*Approve* / *Decline*, 1 each), active (*End*, 1), history with *View activity* link |
| Users list | factor column; row menu *Reset second factor* (Users Write) |
| Support session | `/support-session` landing (exchanging…, errors), banner in every page (mode, operator, countdown, *End session*), "session ended" screen |
| Entitlements | tool modules vanish from menus / tabs / routes; record modules show their records with a `NotInPlanNotice` and no create / edit buttons |
| Limits | refusal toast: "Your plan allows N users (you have N). Ask your clinic Owner to upgrade" / Owner: "Contact us: phone, WhatsApp, e-mail"; usage near the limit shown on Plan and usage |
| Bell | announcement items (severity colour), *Dismiss* for dismissible ones; critical announcements in the status banner |
| Trial banner | "Trial — N days left" (Owners); "Trial ended — contact us" during the grace |
