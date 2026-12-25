# First-day clinic set-up

The steps a clinic owner follows right after `bootstrap` (`docs/operations/deployment.md` §7) creates the
organisation, main branch and first Owner — before the first real patient is booked. Each step matches an in-app
*Help* topic (Help button in the top header, reachable in one click from every screen); open the named topic for
numbered on-screen steps.

Do these in order — later steps depend on earlier ones (rooms and hours before booking, services before invoicing).

**Finish setup checklist (v1.47, 049).** The dashboard shows a **Finish setup** card: first the steps required before
work (a provider, consultation fees, billing confirmed, working hours), then the recommended ones; a bar at the top of
every screen counts the steps left. Use it as the running list for this page — a step leaves it as soon as it is done.
Help topic: **Finish setup**.

## 1. Organisation profile

**Administration → Organization.** The page edits the organisation's name, e-mail and phone, the licence number, the
prescription paper size, the patient file-number prefix, the voice-dictation and visit-record switches, the second-factor
requirement, and the logo — add the logo if you have one. It has **no field for the Arabic name, the timezone or the
country**: those are set once by `bootstrap` (`--org-name-ar`, `--timezone`, `--country`; the defaults are `SA` and
`Asia/Riyadh`) and drive every date and time in the application, so check them with the engineer before the first
patient. The **currency** is chosen under **Administration → Billing settings** (§5), not here.

**Specialty.** The setup asks what kind of clinic this is — *Dentistry* or *Dermatology* — and passes it as
`bootstrap --specialty <slug>` (a silent install passes `KELANCARE_CLINIC_SPECIALTY`; with neither, the clinic is a
dental clinic, as every install was before the question existed). It is not a label: the modules the clinic runs follow
it, so a dental clinic has the dental chart and the periodontal exam and no skin record, and a dermatology clinic the
reverse. A record module the clinic does not hold keeps its existing records readable and refuses every other action, so
nothing recorded is lost. **No screen in the app changes it** — it is chosen once, at setup, and a clinic that needs
another one is a platform decision rather than an in-app setting.

When that one answer was wrong — a dermatology clinic installed as a dental one — the repair is the same command run
again on the machine, by someone who is already an administrator on it:

```
docker compose exec app node dist/cli/bootstrap.js --set-specialty dermatology
```

It takes one thing, the registry's slug, and nothing else on the line: there is no clinic to create and no
`--org-name` to pass. It writes the specialty through the same path the setup does, so the clinic ends up holding
exactly what a correctly answered setup would have left it, and it records the change in the audit log as coming from
the machine. The clinic's `type` stays as the install set it — it decides the default specialty at creation and nothing
afterwards, while the modules follow the specialty itself. An unknown slug is refused with nothing written.

## 2. Branch, rooms and working hours

Help topic: **Set up rooms and working hours**.

**Administration → Branch settings.**

1. Confirm the branch's name, Arabic name, code, city and phone, and which branch is the main one. The branch form has
   **no address or country field**: the country decides how phone numbers are canonicalised (§7 of the MVP spec), and
   for the first branch it is the `--country` `bootstrap` was run with — confirm it with the engineer before importing
   or registering patients.
2. **Rooms**: add every room or chair the clinic uses. The calendar and the booking dialog only offer rooms that
   exist here.
3. **Working hours**: set the opening and closing time for each day the branch is open. Add any known holidays
   (single days or ranges) now — appointments cannot be booked against a closed day.
4. Save.

## 3. Staff and roles

Help topic: **Add staff and assign roles**.

**Administration → Users**, once per staff member — either way works:

- **Invite by e-mail** (feature 031, recommended): enter their name, e-mail and role(s); they get a link to choose their own
  password, valid 72 hours. Until they accept, the row shows *Invited* (it already holds a plan seat) and *Send again*
  sends a new link. Someone who already works at another clinic on this system joins with their existing password.
- **Add user** with an initial password:

1. Name, e-mail and employee number; mark them as a *provider* if they see patients (doctors, hygienists).
2. Assign a role — **Administration → Roles** shows exactly what each system role (Owner, Admin, Doctor,
   Assistant, Receptionist, Accountant) can do before you assign it, and lets you adjust grants per organisation.
3. Set their initial password; they sign in and change it themselves from the account menu (`docs/operations/
   support.md` covers the general *Change password* flow — no administrator help needed after the first sign-in).

The dashboard's **Finish setting up your clinic** card (feature 031, every clinic since 049 — MVP v1.47 §5 SR1–SR9) tracks
this set-up in two lists. **Needed before work** — who treats patients (at least one provider; an Owner who treats patients
presses *I treat patients myself*), each doctor's consultation fees (their own or the clinic default; 0 = free, an empty box
is *not set*), the billing settings saved once, working hours in every branch. Until these are done a bar on every screen
says how many are left, and only the actions that need them are refused with a link to fix them — a check-in or walk-in of
a doctor whose fee is not set while the clinic collects first, that doctor's walk-in visit, the check-in invoice, issuing
an invoice. **Recommended** — profile, rooms, services, *Invite your staff*, messaging, first patient, first appointment.
Each line opens the screen where it is done and ticks itself; *Hide* removes the card once the clinic is ready (it comes
back if a step is undone, e.g. a new doctor without fees).

**Second factor for the Owner and Admins (feature 028).** The first time an Owner or Admin signs in they are taken to
*Set up your authenticator*: scan the QR code with an authenticator app, type the 6-digit code, and **save the ten
recovery codes** (shown once) before continuing. Do this on day one for the Owner's bootstrap login and every Admin. Under
**Administration → Organization** the Owner can require it for everyone; staff can turn it on themselves from the account
menu (*Two-step sign-in*).

Do this for every member of staff who will touch the system on day one, including yourself if you want a named
account separate from the Owner's bootstrap login.

## 4. Services and pricing

Help topic: **Set up services and pricing**.

**Administration → Services.** Add every procedure the clinic performs: its name in both languages, its category
and its default price. Set a different fee for a specific provider only where one doctor actually charges
differently for the same service. These are the only two places prices come from — the visit's procedure dialog
and new invoice lines — so an incomplete list here means front-desk and clinical staff cannot find what they need
on day one.

## 5. Billing settings

**Administration → Billing settings.** Set the VAT rate (VAT is always calculated on top of the line amounts — there is
no *included* option), the citizen exemption rule that applies to this clinic, any organisation-wide default fees, the
payment terms in days (0 = due the day it is issued), the discount cap, the check-in payment rule, and the clinic's
currency. There is no free-text terms field. *v1.47*: a new clinic's default consultation fees are **not set** — choose them (0 means free) or give every
doctor their own, and press *Save* once even if nothing changes: no invoice is issued before the first save, and a doctor
without a fee cannot be checked in while the clinic collects the fee first. If the clinic accepts insurance, add the insurer(s) under **Administration → Insurance companies**
first (coverage rules are configured per plan there).

**Follow-up policy card (054).** Further down the same page, the **Follow-up policy** card sets the follow-up window and
the number of free follow-ups (the inputs moved here from *Organization*). Press **Save follow-up policy** once, even if
you keep the defaults: the step stays on the *Finish setup* list until then. Help topic: **Follow-up policy**.

**E-invoicing (063, optional until the clinic is registered with ZATCA).** **Administration → E-invoicing** is for the
Owner only: tax details, create the unit, the one-time code from the Fatoora portal, the checks, the production
certificate, then the switch. Until the switch is on, invoices keep their current form and nothing is reported. Do not
start it before the clinic's VAT number and an authorised Fatoora user are at hand; the full steps are in
`docs/operations/einvoicing.md`.

## 6. Communication settings and templates

**Administration → Communication.** Decide the message channel for each of WhatsApp/SMS/e-mail (`none` if the
clinic is not ready to send patient messages yet, or `log` only for an internal test — never point a real
WhatsApp/SMS/e-mail provider at anything but genuine patient contacts). Review the bilingual default templates
(confirmation, reminders, invoice issued, overdue, follow-up) and the send window; adjust wording to the clinic's
voice if needed. This step can be done later, but do it before relying on automated reminders.

## 7. Bring in existing patients (optional)

Help topic: **Import patients from a file**. If the clinic already has a patient list (paper, Excel or another
system):

1. **Patients → Import** (one click from the patients list, Owner/Admin only).
2. Download the bilingual template, or use the clinic's own file if its columns are close enough — English first
   name, last name and phone are required; a missing date of birth or gender imports the patient as *Incomplete*
   rather than refusing the row (front desk completes it at the next visit).
3. Review the preview (Ready / Possible duplicate / Refused, with reasons) before importing; tick any possible
   duplicate you know is a different person.
4. Import. The old file number is kept and searchable; imported patients do not receive marketing consent from the
   file and are not counted as new registrations in reports (they show as *Imported*).
5. An applied import can be undone within 30 days for any patient nobody has touched since, if something went
   wrong.

If the clinic has no existing digital list, skip this step — patients register normally at their first visit.

## 8. Walk the critical path once

Before trusting the system with a real patient, have one staff member of each role (receptionist, doctor,
assistant, accountant) walk their part of §22 of the MVP spec once on this clinic's own data: register a patient,
book, check in, open the visit, chart a finding/procedure, complete the visit, issue an invoice, take a payment.
This is the same journey `e2e/critical-path.spec.ts` runs automatically in CI against a throwaway dataset — doing
it by hand here, once, on the real clinic's set-up catches anything specific to this branch's hours, services or
roles before day one.

## 9. Record custody of the backup key

Numbered because an installer follows this sheet, and a procedure that lives in a file they have to go and find is a procedure they will not
perform. The full background is `docs/operations/local-backup-keys.md`; these are the steps to do now.

1. Confirm the key media and the second copy exist, in two places, and that you know who holds each. Nothing on the machine can check this; you
   are the one saying it.
2. Run the recovery once, exactly as *The lost-key drill* describes: `check-key.sh` returns `OK`, `restore.sh` into a scratch database,
   `verify-restore` prints `OK`, then destroy the scratch database and put the media back.
3. Record the drill and the custody facts in one command:

   ```sh
   node dist/cli/custody-record.js --kind established --recipient "<the age recipient in deploy/.env>" --by "<your name>" \
     --second-copy --second-copy-place "<where the second copy is>" --holder-primary "<name>" --holder-second "<name>" \
     --checked-at "<today>" --drill-at "<when you ran step 2>"
   ```

4. Open *Clinic data* in the app and read **Backup key custody** back to the owner. Two headings: what this installation can prove, and what
   your clinic is telling it. If a line says **not said**, that is a fact nobody has entered yet, not a no.
5. Tick checklist line C2 with the date `check-key.sh` last returned `OK`.

## Reference

Everything above feeds `docs/operations/go-live-checklist.md` section E. If something does not work as expected
while setting up, see `docs/operations/support.md`.
