# Tenant data lifecycle and domains — operations (034)

How a clinic takes its data, how a cancelled clinic is deleted, how patients' data requests are kept, and how clinic
addresses and custom domains work. Authoritative rules: MVP spec §25 part 4 (rules L1–L20), §6 rule 27, §5.
Feature folder: `specs/034-tenant-lifecycle-domains/`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `TENANT_RETENTION_DAYS` | `90` | Days after cancellation before a deletion may run. **Placeholder until the legal decision D10** (medical-record retention, contract terms). |
| `TENANT_SUBDOMAINS` | `false` | `true`: `<slug>.<APP_BASE_DOMAIN>` serves the clinic app. Needs a wildcard DNS record `*.<APP_BASE_DOMAIN>` pointing at the proxy. |
| `APP_BASE_DOMAIN` | empty | The base of clinic addresses, e.g. `clinic.example.com` → `smile.clinic.example.com`. Development: `localhost` (browsers resolve `*.localhost`). |
| `TLS_ASK_TOKEN` | empty | Shared by Caddy and the API: Caddy sends it to `GET /internal/tls-ask`; the API refuses a wrong one (403). **Required in production whenever `EDGE_MODE=caddy`** (the default), whether or not clinic addresses or custom domains are on: ≥ 32 random characters, and the API refuses to start without it (`config/env.ts`); with no token set a production-mode API answers no ask at all (`internal.router.ts`). `EDGE_MODE=proxy` (a balancer ends TLS) needs none. |

The daily lifecycle job runs at 01:40 (scheduler `platform:lifecycle`, queue `tenant-lifecycle`). Run it once by hand
with `node dist/cli/lifecycle-tick.js [--at <ISO>]` (development: `npx tsx scripts/lifecycle-tick.ts`). Its steps, each
independent (one failing step never stops the others): export expiry and archive removal, deletion reminders, due
deletions, data-request reminders and overdue notices, custom-domain re-checks.

## Whole-clinic export (L1–L4)

- **Who**: an Owner from *Administration → Clinic data → Export everything*, or a platform owner from the console
  (*Clinic → Data → Export for the Owners*, fresh code). One export at a time per clinic; an Owner may ask three times
  in 24 hours.
- **What**: one `.tar.gz` — `README.txt`, `data/<table>.json` and `csv/<table>.csv` for every table that holds the
  clinic's records (secrets such as password hashes, second-factor secrets and domain tokens are never included),
  `files/<storage key>` for every stored file, and `manifest.json` (format version, row count per table, file count,
  files that could not be read). Built in the background inside the clinic's context, so row-level security keeps
  other clinics out by construction.
- **Delivery**: the Owners get a bell notice and an e-mail when it is ready. The download is a single-use link valid 5
  minutes, minted for a signed-in Owner; each download is recorded. The export is downloadable for 24 hours; the
  archive is removed from storage after 7 days. The console never downloads an export.
- **Failure**: a failed build is marked *Failed* with its reason and the Owners are told; asking again starts a new one.

## Deleting a cancelled clinic (L5–L10)

1. The clinic must be **cancelled**. On or after cancellation + `TENANT_RETENTION_DAYS`, a platform owner opens
   *Clinic → Data → Schedule deletion*, picks the day (the earliest allowed day is shown) and gives a reason (fresh code).
2. The clinic's Owners are told. The deletion runs **only after an Owner confirms it** in *Clinic data*: they type the
   clinic's address name and either have downloaded an export or state that the clinic keeps its records elsewhere.
   They can withdraw the confirmation until it runs.
3. Owners are reminded 30, 7 and 1 days before, each reminder offering a final export.
4. A platform owner can cancel until it runs (*Cancel deletion*, reason, fresh code). **Reactivating the clinic cancels
   it automatically.**
5. On the day, the lifecycle job runs confirmed deletions inside the clinic's context: stored files and export archives
   first, then every content table children-first (the order is derived from the schema; optional links are emptied
   first), recording a checkpoint after each step so a failed run resumes where it stopped on the next run. Staff
   accounts are kept but anonymised (e-mail `deleted+<id>@deleted.invalid`, names, phone and photo cleared, password
   and second factor removed, inactive, every session revoked) because audit entries refer to them. The organisation
   stays as a tombstone: names *Deleted clinic* / «عيادة محذوفة», contacts and logo cleared, status **deleted**, its
   address names reserved for ever. Audit logs (§17 — immutable) and platform records (status and plan history,
   subscriptions, platform invoices and payments, usage, platform audit) are kept. The deletion keeps its counts.
6. `deleted` is final: no sign-in, no request, no link, no address, no job reaches the clinic.

`tests/architecture/tenant-tables.test.ts` fails when a new table holding `organization_id` is not classified as
*deleted* or *kept* — add every new clinic table to `src/shared/tenant-tables.ts`.

## Patients' data requests (L11)

PDPL requests — access, correction, erasure, objection — are recorded by Owners and Admins in *Administration → Data
requests*: who asked (a patient, or a name), how it arrived, when. Each is due **30 days** after receipt and may be
extended **once** by 30 days with a reason (tell the person). Refusing needs a reason. Erasure requests show the
retention note: medical records are kept for the legal retention period. Owners and Admins are reminded 7 days before
the due date and told when a request is overdue. **Recording a request changes no patient record** — the clinic acts on
it with the existing tools (correct the record, export the patient's file, archive a document).

The 30-day deadline follows the PDPL Implementing Regulations; **a legal review of the deadline and the wording is an
owner item** (`docs/todo-later.md`).

## Clinic addresses (L12–L16, §6 rule 27)

- Every clinic has an **address name** (its slug). The Owner changes it in *Administration → Address and domains*:
  3–40 lower-case letters, digits and hyphens, not starting or ending with a hyphen, not a reserved word, never used
  before, at most once a day. Former names keep working and redirect to the current one; they are never given to
  another clinic.
- With `TENANT_SUBDOMAINS=true`, `https://<slug>.<APP_BASE_DOMAIN>` serves the clinic app; its sign-in page shows the
  clinic's name (in the page language) and logo. An unknown or deleted address shows a neutral page linking to the main
  sign-in. The main address keeps working for everyone.
- **The address never grants access.** Signing in on another clinic's address creates no session there: the server
  answers a hand-over (a single-use code valid 60 seconds, bound to the user and to their own address) and the browser
  continues on the user's own address, which redeems it. A refresh from another clinic's address is refused
  (`wrong_host`). Cookies are host-only — each address has its own session.
- Browser origins allowed by CORS and the same-site guard are the configured ones plus current clinic addresses and
  active custom domains (refreshed within 60 seconds of a change). Password-reset, set-password and invitation e-mails
  link to the clinic's own address (custom domain, else subdomain, else `CLIENT_URL`).

## Custom domains (L17–L18)

- Only clinics whose plan includes the **`org.custom_domains`** module (the Enterprise placeholder plan — decision D9)
  can add one. The Owner adds the host, creates the two DNS records shown — `TXT _clinic-verify.<host>` with the token
  and a `CNAME <host>` pointing at the service — and presses *Verify*. A verified host is *active*.
- The daily job checks every active and pending host: a pending host whose record appeared becomes active; an active
  host whose record is missing three days in a row is turned off (*record missing*) and the Owners are told. The Owner
  can remove a host; a platform owner can disable one from the console (reason, fresh code). A removed or disabled host
  can be added again (a new token, verified anew). A host belongs to one clinic only.
- **Certificates**: Caddy obtains them on the first visit (on-demand TLS) after asking `GET /internal/tls-ask?domain=`
  (with `TLS_ASK_TOKEN`), which answers 200 only for an active custom domain of a clinic that is not deleted, or for a
  current or former `<slug>.<APP_BASE_DOMAIN>` (a former name loads, then moves to the current one). Every public site answers 404 for `/internal/*`. Let's Encrypt rate limits apply
  per registered domain — a large number of new subdomains in one week can hit them; a wildcard certificate (a DNS
  plugin for Caddy) is the alternative if that ever matters.

## Backups and the quarterly restore drill (L19)

Backups are described in `docs/operations/backup-restore.md`. **Every quarter** a platform owner restores the latest
backup into a separate environment following that runbook, checks it with `node dist/cli/verify-restore.js`, and
records the drill in the console (*Health → Restore drills → Record drill*: day, minutes, passed / failed, notes). The
console shows the last successful drill and warns when none passed in the last 90 days.

## Audit (L20)

Export requests and downloads, every deletion step, every data-request change and every address or domain change are
recorded in the clinic's audit log (while the clinic exists); operator actions are also in the platform audit log
(`lifecycle.*` actions).

## Troubleshooting

| Symptom | Check |
|---|---|
| An export stays *Queued* | Is the API's queue worker running (Redis reachable)? `GET /health/ready`; console *Health → Queues → tenant-lifecycle*. |
| A deletion did not run on its day | Was it confirmed by an Owner? Did the lifecycle job run (`lifecycle.step` log lines at 01:40)? A failed run logs `Tenant deletion failed; it resumes on the next run` with the deletion id; fix the cause and run `lifecycle-tick`. |
| A clinic address shows the neutral page | `TENANT_SUBDOMAINS`, `APP_BASE_DOMAIN`, the wildcard DNS record; the slug may have changed (the former name redirects). |
| A custom domain has no certificate | Is it *active*? Does `curl -s -o /dev/null -w '%{http_code}' "http://api:5000/internal/tls-ask?domain=<host>&token=<TLS_ASK_TOKEN>"` (from the proxy's network) answer 200? Caddy's log shows the ask and the ACME attempt. |
| Someone is sent to another address after signing in | Expected: they signed in on another clinic's address and were handed over to their own. |
