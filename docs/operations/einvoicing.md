# Clinic e-invoicing (ZATCA) — runbook

Feature 063 · MVP spec v1.63 §12 rule 43 · spec `specs/063-clinic-einvoicing/` · module `server/src/modules/clinic-einvoice/`.

A VAT-registered clinic connects to ZATCA's Fatoora platform from **Admin → E-invoicing** (Owner manages; Admin and Accountant read). From then on every invoice and credit note it issues gets a signed UBL document, a Phase 2 QR and a place on one hash chain, and a background run reports the documents to ZATCA within 24 hours. The desk never waits for ZATCA.

## What is built, and what is not

| Built | Not built / owner-gated |
|---|---|
| Onboarding in the test (sandbox) environment, end to end | Real ZATCA walk — needs the pilot clinic's VAT number and Fatoora login (owner item, `docs/todo-later.md`) |
| Simplified (B2C) documents to the patient, citizen category Z + VATEX-SA-HEA | Insurer share as a standard (cleared) invoice — **Open decision A / Q1**, waits for the owner (`split` mode throws 501) |
| Credit notes referencing the invoice, `credit-and-reissue` | Behaviour when the certificate is not valid — **Q4**: built as *block + Owner emergency switch* (`clinic-einvoice.gate.ts`) |
| Reporting run every 5 minutes, retries, 20 h / 24 h notices | Phase 1 QR on invoices issued without a document (print shows no QR today) |
| Signed XML in the clinic's data export | Debit notes (compliance-check documents only) |

## Onboarding (the Owner, once per environment)

1. Fill the **tax details**: 15-digit VAT number (starts and ends with 3), legal name (Arabic, English), national address (4-digit building number, street, district, city, 5-digit postal code).
2. **Create unit** — the system generates the clinic's signing key and certificate request. The private key is sealed (`shared/secret-box`) and never leaves the system, never appears in an answer, a log line or an audit entry.
3. In the **Fatoora portal** (Onboard a device), generate a **one-time code** (6 digits, short-lived) and type it under *Connect*. A wrong or expired code can simply be retried with a new one.
4. **Run checks** — ZATCA's test documents (invoice, credit note, debit note per type). They use the compliance certificate and a throw-away counter; they are never stored as invoices and never touch the production chain.
5. **Get production certificate**, then turn the switch **on**. Invoices issued before this stay as they are (Phase 1 form, never reported retroactively).

Environments: *Test (sandbox)* never reaches the network (documents are marked **test document**); *simulation* and *production* talk to `gw-fatoora.zatca.gov.sa`. A production server refuses the sandbox unless `ALLOW_SANDBOX_EINVOICING=true`.

## Every day

- The reporting run (`einvoice:tick`, every 5 minutes; one job however many servers run) sends pending documents in chain order. An outage keeps them pending with growing pauses (5 min, 15 min, 1 h, then hourly) and **never drops one**.
- **20 hours** and **24 hours** after issue, the Owners and Admins get a notice (bell and e-mail), once. Past 24 hours ZATCA must also be told through its dedicated late-reporting form (outside this system).
- A refused document is marked *Refused* with ZATCA's reason; the Owner is told. Open the invoice → **Credit and reissue** (credits what remains and makes a new draft with the same lines). An issued invoice is never cancelled.
- Run once by hand: `node dist/cli/einvoice-tick.js [--at <ISO>]` (or `npx tsx scripts/einvoice-tick.ts`).

## Certificate

- The status page shows the expiry date and days left; notices at **30** and **7** days.
- **Renew** with a new one-time code: same unit, same chain, new key and certificate (the old one keeps working until the new one is installed).
- After expiry or revocation the clinic cannot sign: **issuing is blocked** with a clear message. The Owner can switch the **emergency** mode on (audited, with a reason): invoices are issued without a signed document (basic QR only) so the desk keeps working, and a banner shows until the certificate is renewed and the mode is ended.
- **Revoke** if the key may be exposed; then set up again.

## The 24-hour backlog (what to do)

1. Admin → E-invoicing → *Waiting* documents, oldest first; check the ZATCA message column.
2. Gateway unreachable: nothing to do, the run retries. Check `GET /health/ready`, outbound HTTPS, and the log event for target `einvoicing`.
3. A document waiting past 24 hours: file ZATCA's late-reporting form, keep the reference in the invoice notes.
4. A refused document: read the reason, fix the cause (patient national ID, VAT number, address), then *Credit and reissue*.

## Patients and the desk

- A citizen (nationality = the branch's country) needs a **citizen national ID** on the file when the clinic exempts citizens from VAT; without it the issue is refused with *buyer ID missing*. The Today card carries `einvoice_blockers` so reception sees it before the payment; *Admit unpaid* still works.
- A service that is VAT-exempt for any other reason cannot be e-invoiced in this release (`einvoicing.exempt_line_unsupported`, naming the services).

## Data and retention

- The signed XML of every document is in the clinic's **data export** (`einvoice/` folder) — the clinic, as the taxpayer, must keep them for the statutory period. Key and secret columns are never exported. Counsel item **L-4** (does the platform also keep copies?) is open in `docs/todo-later.md`.
- Deleting a clinic removes its e-invoice rows with the rest of its data (`shared/tenant-tables.ts`).

## Where things are

| Thing | Where |
|---|---|
| Settings, unit, documents, attempts | tables `einvoice_settings`, `einvoice_units`, `einvoice_documents` (immutable content), `einvoice_attempts` — forced RLS |
| Sandbox / real gateway | `server/src/shared/einvoicing/{sandbox,zatca-gateway}.ts`; the port is `provider.ts` |
| The seam billing uses | `server/src/shared/einvoice-hooks.ts` (billing never imports the module) |
| Rules likely to change | `clinic-einvoice.gate.ts` (Q4), `clinic-einvoice.strategy.ts` (Q1 split) |
| Timing of the part under the chain lock | `npx tsx scripts/einvoice-build-timing.ts` (about 3 ms per document) |
