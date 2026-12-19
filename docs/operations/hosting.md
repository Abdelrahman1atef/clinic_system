# Hosting — where to run it, what it costs, how it grows

The owner's question (2026-10-28): which host provider is best, what it costs, the steps, and what keeps hosting easy
and scalable later. This page fits the stack that already exists — `deploy/` and `deployment.md` stay the procedure;
nothing here replaces them.

- **Checked 2026-10-28.** Every price and rule has a numbered source in §7. Cloud prices change often and many pages
  only show a region's price in a calculator: **re-check each number in the provider's calculator before buying.**
  Figures marked *(est.)* are our estimates, not quotes; *(2×)* means twice a verified smaller size.
- **Not legal advice.** §2 is a plain reading of public law-firm and regulator summaries. Counsel must confirm it.
  This page closes nothing: hosting decision **D3** and owner item **L-2** (incl. the backup remote's region) stay open
  until the owner and counsel record them in `go-live-checklist.md` A1.
- Dollars are USD per month, on demand, before tax. SAR = USD × 3.75 (the fixed peg [40]).

## 1. The answer first

| Market · tier | Recommended | ≈ per month | Why | Runner-up |
|---|---|---|---|---|
| **Saudi · Pilot** (1–5 clinics) | **Oracle Cloud Riyadh**: one VM running `deploy/compose.yaml` as today, documents in Object Storage; backups to a bucket in **Oracle Jeddah** | **$80 (SAR 300)** | In the Kingdom, CST Class C [24]; the only provider with **two** Saudi regions, so the off-site backup also stays in the Kingdom (L-2); cheapest verified price [20]; 10 TB/month egress free [21] | Google Cloud Dammam via CNTXT: $190 (SAR 710), $130 (SAR 490) with a 1-year commitment [16][17] |
| **Saudi · Growth** (20–100) | Same provider, managed: Postgres HA + Redis + object storage, 2 API VMs behind a load balancer, 1 worker — **only after the fit test in §5.3** | **$800–1,000 (SAR 3,000–3,750)** | No migration from the pilot; data-loss window falls from 1 hour to minutes | Google Dammam (Cloud SQL HA); Azure *Saudi Arabia East* once live — its Postgres documents the role this app needs [34] |
| **Saudi · Scale** (100+) | Same provider: containers, separate workers, read replica, CDN for the public site, several zones | **$3,000–4,500 (SAR 11,250–16,900)** *(est.)* | Planning figure built from Dammam unit prices (§3.2) | — |
| **UAE · Pilot** | **Oracle Cloud Dubai or Abu Dhabi**, same shape — a **separate** stack (§2: UAE health data stays in the UAE) | ≈ $80 (SAR 300) | Same base rates as Jeddah expected — confirm | AWS UAE or Azure UAE North: $165–180 (SAR 620–675) [28][29] |
| **UAE · Growth** | AWS UAE (RDS Multi-AZ) or Azure UAE North (documents the role [34]) — whichever passes §5.3 | ≈ $650–900 | Most mature managed services in the UAE | Oracle Dubai managed services |
| **Egypt** | **Do not host Egyptian patients yet.** In-country option: Huawei Cloud Cairo, the only hyperscaler region [30] | not verified | Storing abroad needs a PDPC licence; health data adds consent and licensing duties (§2) | A local data centre |
| Kuwait, Qatar, Bahrain, Oman, Jordan | One decision per market with counsel (§2). In-country regions: Qatar (Google Doha [19], Azure Qatar Central [41]), Bahrain (AWS [14]); none confirmed live in Kuwait, Oman, Jordan [41] | — | | |
| **Staging / demo only** (fictional data) | Hetzner (EU) or DigitalOcean | $40–60 | 2–4× cheaper than the in-country VMs; **never** real patient data or a copy of production | Vultr |

Why not the others, today:

- **AWS and Azure have no Saudi region yet.** AWS lists Saudi Arabia as announced (target December 2026), not in its
  live list [14]; Microsoft says *Saudi Arabia East* takes workloads "from Q4 2026" [15] — we found no report that it is
  live. Re-check both in early 2027; both already run in the UAE.
- **Google Dammam** is a strong runner-up: the most complete managed set documented in the Kingdom (Cloud SQL,
  Memorystore). But its VM costs about 2.3× Oracle's, Saudi buyers must purchase through the reseller CNTXT [16], and
  it has one Saudi region, so off-site backups need a second in-Kingdom provider.
- **Alibaba Cloud Riyadh** (with stc, via SCCC), **Huawei Cloud Riyadh** (CST Class C [4]) and **stc cloud** are in the
  Kingdom and viable, but the prices we could read were higher (Alibaba 4 vCPU/16 GB ≈ $203 pay-as-you-go [25]) or are
  quote-only (Huawei, stc [26]).
- **Small local VPS sellers** (e.g. 4 vCPU/8 GB in Riyadh for $27.7 [27]) name no data centre and claim no
  certification or CST registration — fine for a test, not for patient data.

## 2. Residency rules, in plain words (counsel must confirm)

| Market | What the rules say | What it means for the database, documents and backups |
|---|---|---|
| **Saudi Arabia** | PDPL is in force. Data may leave the Kingdom only to a country on SDAIA's adequacy list or with safeguards (standard contractual clauses, binding common rules, an accreditation certificate); a **risk assessment** is required for continuous or widespread transfers of sensitive data — health data is sensitive [1][2]. The PDPL has no blanket localisation rule, but sector rules can add one [2]; **government** data must stay in the Kingdom [3]; NCA's controls bind government bodies and critical infrastructure [5]. We found **no published rule that explicitly obliges a private clinic** to keep records in the Kingdom (MOH / NHIC / CHI) — not found is not proof. | Keep **everything** in the Kingdom: database, document bucket, backup remote, Redis, logs, error tracker. It removes the transfer paperwork, matches what clinic buyers and any later insurer or government link expect, and costs little more (§3). Use a CST-registered provider [4]. |
| **UAE** | Federal Law 2/2019 (ICT in health fields), Art. 13: health data about health services given in the UAE may not be stored, processed or transferred outside the UAE, except the cases in Ministerial Resolution 51/2021 (research, insurance claims, wearables and a few more) [6]. The general PDPL leaves health data to that law [7]. Abu Dhabi (DoH) and Dubai (DHA) add their own rules [6]. | Everything in the UAE, backups included. A Saudi-hosted stack cannot serve UAE clinics. |
| **Egypt** | Law 151/2020 with its Executive Regulations, in force since 2 November 2025, grace to about 2 November 2026 [8]. Health data is sensitive: explicit written consent and stronger security [8], and law-firm summaries say Art. 12 of the law also requires a PDPC licence for it (not confirmed). Transferring abroad — **storing abroad counts** — needs a country with equivalent protection plus a separate PDPC licence or permit [8]. | Host in Egypt, or obtain the transfer licence; licensing applies either way. |
| **Qatar** | PDPPL 13/2016: health data is sensitive and needs authorisation [9]. The Ministry of Public Health requires health-insurance data to be stored and processed on systems or cloud **inside Qatar** (Decision 8/2022) [9]. | Expect hosting in Qatar. |
| **Kuwait** | No single data-protection law. CITRA's regulation 26/2024 requires disclosing transfers abroad [10]; the cloud framework and classification decision 7/2023 discourage keeping higher-classified personal data outside Kuwait [10]. | Counsel. No hyperscale region live yet (Google and Microsoft announced) [41]. |
| **Bahrain** | PDPL 30/2018: transfers to countries on the authority's adequacy list (Order 42/2022) or with its authorisation [11]. | Perhaps servable from a listed country; AWS has a Bahrain region [14]. |
| **Oman** | PDPL (Royal Decree 6/2022): health data needs a Ministry permit before processing; storing or processing sensitive data outside Oman needs Cyber Defense Center approval [12]. | In Oman, or with that approval. |
| **Jordan** | PDPL 24/2023: no transfer to a place with lower protection; an exception covers medical data needed for the patient's treatment; health is sensitive [13]. | Counsel to judge whether a KSA or UAE host is "not lower". |

**What "in the country" covers in this app**: PostgreSQL and its hourly/daily dumps (`BACKUP_REMOTE`), the document
bucket and its versions, Redis (sessions, and message jobs that carry names and phone numbers), the log store (029 —
redacted, but still personal identifiers), the error tracker (D7), and the operator console (same database). The
public site carries no patient data, so a CDN in front of it is fine. E-mail, SMS, WhatsApp and payment providers are
sub-processors — list them in the DPA (owner items L-1, P-4).

## 3. Providers and prices

### 3.0 Re-check 2026-11-01 (supersedes the older figures in 3.1 where they differ)

USD per month, 730 h, on demand. *(est.)* = worked out from unit prices. Re-check in the calculator before buying.

| Provider · Saudi region | VM 2 vCPU / 4 GB | VM 4 vCPU / 8 GB | Managed PostgreSQL | Managed Redis | Object storage | Egress | Notes |
|---|---|---|---|---|---|---|---|
| **Oracle** · Jeddah `me-jeddah-1` (GA 2020) + Riyadh `me-riyadh-1` (GA July 2024, center3) | E5.Flex 1 OCPU / 4 GB **$27.74** + 100 GB disk $4.25 [R1] | E5.Flex 2 OCPU / 8 GB **$55.48** + 160 GB disk $6.80 [R1] | OCI PostgreSQL: $0.098 per OCPU-hour on top of compute, plus $0.072/GB storage; minimum 1 OCPU / 16 GB ≈ $120 *(est.)*; Jeddah confirmed, Riyadh not [R1][R2] | OCI Cache $0.0194 per GB-hour, ≈ $28 for 2 GB *(est.)* [R1] | $0.0255/GB, S3-compatible [R1] | first 10 TB free, then $0.05/GB [R1] | Still the cheapest, and the only provider with two Saudi regions |
| **Google** · Dammam `me-central2` | e2-medium **$39.13** + pd-balanced $0.16/GB [R3] | e2-custom-4-8192 ≈ $129 *(est.)*; e2-standard-4 (4/16) $156.54 [R3] | Cloud SQL Enterprise 1 vCPU $79, 2 vCPU $158, compute only; HA ≈ 2× [R4] | Memorystore for Valkey listed; price not confirmed [R5] | $0.03/GB | not confirmed | Saudi buyers purchase through CNTXT [R6] |
| **Alibaba / sccc by stc** · Riyadh `me-central-1` | ecs.c6.large $76.21; burstable $40.30 [R7] | ecs.c6.xlarge $152.42 [R7] | RDS PostgreSQL listed; price not confirmed | listed | OSS listed | not confirmed | SAR billing; no public price list; SAR 1,000–5,000 sign-up credit [R8] |
| **Huawei** · Riyadh `me-east-1` (2023, 3 zones) | ≈ 52.77/month, currency not shown [R9] | ≈ 105.54/month, currency not shown [R9] | RDS PostgreSQL; the docs say the admin can set `bypassrls` [R10] | not confirmed | not confirmed | not confirmed | Ask for a quote |
| **AWS** Saudi Arabia | not open; target December 2026 [R11] | | | | | | |
| **Azure** Saudi Arabia East | not open on 1 Nov; target November 2026 [R12] | | | | | | |

**Managed PostgreSQL and our bypass role.** On PostgreSQL 15 only a superuser may create a `BYPASSRLS` role [R13]; on 16+ only a
superuser or a role that already holds `BYPASSRLS` [R14].
- AWS RDS: the master user lacks `BYPASSRLS` [R15].
- Google Cloud SQL: the admin is never a superuser [R16].
- Oracle: undocumented. Huawei: documents that it works. Azure: works only on 16+.
- **Package D3 P1** (`docs/audits/2026-10-25-production-readiness/18-d3-portable-deployment.md`) replaces the attribute with a
  permissive `rls_bypass` policy for a group role, which removes this blocker on every provider.
- Until then, the pilot runs PostgreSQL in compose (a real superuser), as in §1.

Sources for 3.0:
- [R1] Oracle price list API, updated 8 Oct 2026: https://apexapps.oracle.com/pls/apex/cetools/api/v1/products/?currencyCode=USD
- [R2] https://docs.oracle.com/en-us/iaas/Content/postgresql/supported-shapes.htm
- [R3] https://gcloud-compute.com/me-central2.html
- [R4] https://www.bytebase.com/dbcost/cloudsql/instance/db-standard-2/
- [R5] https://docs.cloud.google.com/memorystore/docs/valkey/locations
- [R6] https://docs.cloud.google.com/docs/dammam-region-access
- [R7] https://sparecores.com/server_prices?vendor=alicloud&regions=me-central-1&allocation=ondemand
- [R8] https://sccc.sa
- [R9] Huawei price calculator, `me-east-1`
- [R10] https://support.huaweicloud.com/intl/en-us/usermanual-rds-pg/rds_09_0068.html
- [R11] https://www.aboutamazon.com/news/aws/aws-cloud-region-saudi-arabia
- [R12] https://news.microsoft.com/source/emea/2026/02/microsoft-confirms-saudi-arabia-datacenter-region-available-for-customers-to-run-cloud-workloads-from-q4-2026/
- [R13] https://www.postgresql.org/docs/15/sql-createrole.html
- [R14] https://www.postgresql.org/docs/16/sql-createrole.html
- [R15] https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.Roles.rds_superuser.html
- [R16] https://docs.cloud.google.com/sql/docs/postgres/users

### 3.1 Unit prices (USD, on demand)

| Provider · region | Status 2026-10-28 | VM, about 4 vCPU / 16 GB | Managed PostgreSQL | Storage | Notes |
|---|---|---|---|---|---|
| **Oracle** · Riyadh, Jeddah | Live: Jeddah 2020, Riyadh October 2024 [23] | E5.Flex 2 OCPU (4 vCPU) / 16 GB: $0.092/h ≈ **$67** (Jeddah) [20] | OCI Database with PostgreSQL, live in Jeddah (2 DB systems per tenancy for now) [22]; Oracle's example 2 OCPU / 32 GB ≈ **$273 per node** [22] | Object ≈ $0.0255/GB; block ≈ $0.0425/GB; first 10 TB egress free [21] | CST Class C [24]; direct sign-up |
| **Google** · Dammam `me-central2` | Live | e2-standard-4 **$156.54** (1-year $98.62) [17] | Cloud SQL 2 vCPU / 7.5 GB $0.2162/h ≈ **$158**; HA $0.4324/h ≈ **$316** (compute only) [18] | Object $0.03/GB [19]; disk $0.16/GB [17] | Saudi buyers via CNTXT (cloud.cntxt.com); others need invoiced billing; Class C infrastructure [16] |
| **Alibaba** · Riyadh (SCCC, with stc) | Live [23] | ecs.g6.xlarge $0.2784/h ≈ **$203** pay-as-you-go [25] | not priced | not priced | Monthly subscription is cheaper — ask for a quote |
| **Huawei** · Riyadh | Live (2023) [23], CST Class C [4] | calculator only — not verified | not priced | not priced | Quote |
| **stc cloud** · Kingdom | Live | VMs "from 0.10465/hr" — currency not shown [26] | — | — | Quote |
| **Azure** · Saudi Arabia East | Announced "from Q4 2026" [15] | — | Flexible Server allows `BYPASSRLS` roles on PostgreSQL 16+ [34] | — | Re-check early 2027 |
| **AWS** · Saudi Arabia | Announced, target December 2026 [14] | — | — | — | Re-check early 2027 |
| **AWS** · UAE `me-central-1` | Live [14] | m7g.large (2/8) $0.10/h; 4/16 ≈ **$146** *(2×)* [28] | RDS db.m7g.large $0.205/h ≈ **$150**; Multi-AZ $0.41/h ≈ **$299** [28] | not verified | |
| **Azure** · UAE North | Live | D2as_v5 (2/8) $0.106/h; 4/16 ≈ **$155** *(2×)* [29] | not priced; `BYPASSRLS` on 16+ [34] | not verified | |
| **Oracle** · Dubai, Abu Dhabi | Live | Expect the Jeddah rates — confirm | as Oracle above | as above | |
| **Core42 (G42)** · UAE | Sovereign cloud | no public prices | | | Quote |
| **Huawei** · Cairo | Live since May 2024 — the only hyperscaler region in Egypt [30] | not verified | | | Quote |
| Hetzner · EU *(staging only)* | Live | CPX32 4 vCPU / 8 GB **€35.99** excl. VAT [31] | — | | |
| DigitalOcean *(staging only)* | Live | Basic 4 vCPU / 8 GB **$48** [32] | 2 vCPU / 4 GB **$60.90**; Valkey 1 GB $15 [32] | Spaces $5 for 250 GB [32] | |
| Vultr *(staging only)* | Live | 4 vCPU / 8 GB ≈ **$40** (third-party listing) [33] | | | |

### 3.2 Monthly totals per tier

**Pilot** — one VM, `--profile local-services` (bundled Postgres + Redis), documents in object storage, off-site
backups in the same country (sizing: `deployment.md` §1; 16 GB leaves room for the optional log stack):

| | Oracle Riyadh (+ Jeddah backups) | Google Dammam | AWS UAE / Azure UAE North |
|---|---|---|---|
| VM 4 vCPU / 16 GB | $67 [20] | $157, or $99 committed [17] | $146 / $155 *(2×)* [28][29] |
| Disk 150 GB | $6 [21] | $24 [17] | ≈ $15 *(est.)* |
| Object storage 200 GB (documents + backups) | $5 [21] | $6 [19] + ≈ $3 backups at a second in-Kingdom provider | ≈ $5 *(est.)* |
| Egress | free up to 10 TB [21] | a few dollars *(est.)* | a few dollars *(est.)* |
| **Total** | **≈ $80 (SAR 300)** | **≈ $190 (SAR 710); ≈ $130 (SAR 490) committed** | **≈ $165–180 (SAR 620–675)** |

Not included anywhere: domain, e-mail relay (P-4), uptime monitor, provider support plan, taxes.

**Growth** (≈ 20–100 clinics) — reference build on Google Dammam, the most completely priced:

| Item | ≈ per month |
|---|---|
| 2 × e2-standard-2 (Caddy + API) | $157 [17] |
| 1 × e2-standard-2 worker (after the worker split, §5.2) | $78 [17] |
| Cloud SQL PostgreSQL HA, 2 vCPU / 7.5 GB | $316 [18] |
| Database storage + backups, 100 GB | $40–60 *(est.)* |
| Memorystore Redis with a replica, 2–5 GB | $100–150 *(est.)* |
| Load balancer | $20–40 *(est.)* |
| Object storage 1 TB | $30 [19] |
| VM disks 150 GB, egress | $35–55 [17] *(egress est.)* |
| **Total** (+ $78 if the log stack gets its own VM) | **$775–885 → plan $800–1,000 (SAR 3,000–3,750)** |

Same shape elsewhere: **Oracle** 3 × E5.Flex 1 OCPU / 8 GB ≈ $101 + OCI PostgreSQL on 2 nodes ≈ $546 [22] + cache,
load balancer, storage → ≈ $750–900 *(est.)*. **AWS UAE** 3 × m7g.large ≈ $219 + RDS Multi-AZ $299 [28] + cache,
load balancer, S3 ≈ $100–150 *(est.)* → ≈ $650–700.

**Scale** (100+ clinics) — planning estimate on Google Dammam unit prices: Cloud SQL HA 4 vCPU ≈ $630 *(2×)* + read
replica ≈ $315 + database storage $100–150 + about six 4 vCPU / 16 GB nodes for containers ≈ $940 [17] + Redis HA
$200–300 + load balancer and CDN $50–100 + object storage 5 TB $150 [19] + egress $100–200 + logs and monitoring
$80–160 + staging $100–200 ≈ **$2,700–3,200; plan $3,000–4,500 (SAR 11,250–16,900)** with a support plan and headroom.

## 4. Step by step: from opening the account to the first clinic

Written for the recommended Oracle pilot; for another provider swap the console names, the steps stay the same.
Budget one to two working days, plus counsel and DNS time.

1. **Decide with counsel** (D3 / L-2): provider, region and the backup remote's region. Record provider, region, who
   approved and the date in `go-live-checklist.md` A1. Nothing below touches real patient data before this.
2. **Open the account** with Riyadh as the home region and subscribe to Jeddah too. Turn on multi-factor sign-in for
   the cloud administrator, use a named admin user (not the root login) for daily work, and set a **budget alert**
   (e.g. at $120/month).
3. **Network**: one virtual network with a public subnet. Firewall: 80 and 443 from anywhere; 22 from your own address
   only; everything else closed — `deploy/compose.yaml` also publishes 8443 (the public site's *local* default) and,
   with the `local-s3` profile, 9000/9001: keep them closed in production.
4. **Server**: Ubuntu LTS, E5.Flex 2 OCPU / 16 GB, 150 GB disk; install Docker Engine + Compose v2 and git; turn on
   automatic security updates.
5. **Buckets**: a private, versioned **documents** bucket in Riyadh for `STORAGE_DRIVER=s3` through the provider's
   S3-compatible endpoint (`deployment.md` §5); a private **backups** bucket in Jeddah with versioning and a retention
   rule, reached by credentials that cannot delete retained versions (go-live C5, S-3), set up as the `rclone` remote
   behind `BACKUP_REMOTE` (`backup-restore.md`, *Keys*). With the S3 driver the backup job leaves documents to the
   bucket, so also replicate the documents bucket to Jeddah if the provider offers it — an off-site copy that stays in
   the Kingdom. Upload and download one test file through the S3 API first (§5.3 item 7).
6. **DNS**: the app host, `admin.<domain>` and the public site (apex + `www`) point at the server; later, for clinic
   addresses, `*.<APP_BASE_DOMAIN>` (`tenant-lifecycle.md`).
7. **Lay down and fill** `deploy/.env` completely before the first `up` (`deployment.md` §3 table), the master key
   (`deployment.md` §7b), the S3 settings (`deployment.md` §5), then build the images on the server (`deployment.md` §2).
8. **First deploy** with `--profile local-services` (`deployment.md` §4, §6): `/health/ready` answers ready and
   `rls-check` exits 0.
9. **First Owner and first operator**: `bootstrap` and `platform-bootstrap` (`deployment.md` §7, §7b), then a second
   platform owner.
10. **Backups**: the offline `age` key with two custodians (S-1), the heartbeat in `BACKUP_HEARTBEAT_URL`, the first
    hourly backup visible in the Jeddah bucket (C1), and restore drill **K1** on a separate VM (`backup-restore.md`).
11. **Monitoring**: an external uptime monitor on `https://<app host>/health/ready` (D1); optionally the log stack
    (`deployment.md` §9, `logging.md`).
12. **Go live**: tick `go-live-checklist.md` A–K, then set the clinic up with `first-day-setup.md`.

## 5. Easy and scalable

### 5.1 Already in place

- **Containers and one topology file**: `api`, `web` (Caddy + the three static builds), `migrate`, `backup`, with
  `local-services` / `local-s3` profiles and an optional log stack (`compose.observability.yaml`).
- **A stateless API**: sessions, refresh tokens, rate limits, caches and queues live in Redis; documents can live in
  any S3-compatible bucket (`STORAGE_DRIVER=s3`, `storage-copy` moves existing files).
- **Safe releases**: `deploy.sh` builds the backup image, migrates first, and only then replaces the API; `rollback.sh`
  and expand-first migrations (`release-rollback.md`); a 10-second graceful drain on shutdown.
- **Backups that are proven**: hourly/daily `age`-encrypted dumps of one snapshot, heartbeat, `restore.sh` →
  `db-roles` → `rls-check` → `verify-restore`, and a local rehearsal script.
- **Health and alerts**: `/health` and `/health/ready` (database + Redis + storage — what a load balancer needs),
  JSON logs, Grafana alerts, the backup heartbeat.
- **TLS that scales to many clinics**: Caddy's automatic certificates, on-demand certificates for clinic
  sub-domains and custom domains (approved by `/internal/tls-ask`).
- **Isolation in the database**: forced row-level security and two roles; the API refuses unsafe settings.

### 5.2 What to add, and when

| When | Add | Why | Code change? | ≈ extra / month |
|---|---|---|---|---|
| Before the first real clinic | Documents in object storage (S3 driver, versioned private bucket) | The server holds no files, so it can be rebuilt or doubled; bucket versioning replaces the plain files mirror (AUD-10, S-4) | No | $5 |
| Before the first real clinic | External uptime monitor + provider budget alert | D1 / S-6; no surprise bills | No | $0–10 |
| Before the first real clinic | Secrets kept off the server too (provider vault or an encrypted copy of `deploy/.env` and the master key) | Rebuild the server from nothing | No | $0–5 |
| Before clinic #2 | Staging: same Compose on a small VM with the fictional demo clinic (`demo-clinic`) | Rehearse every release and migration | No | $40–80 |
| Before clinic #2 | CI back on + images from a registry (`gh workflow enable CI`, GHCR) | The server pulls tested images instead of building; rebuild `web` per environment (it bakes in `PUBLIC_*`) | No | $0 |
| ≈ 10 clinics | Infrastructure as code (OpenTofu or Terraform): network, VMs, buckets, DNS, alerts | A rebuild or a second country becomes a command | No (new files) | $0 |
| ≈ 10–20 clinics or the first SLA | Managed PostgreSQL with point-in-time recovery (≤ 15 min, D10) + managed Redis | Data loss from 1 h to minutes; patching and failover by the provider | Maybe — §5.3 | +$350–500 |
| Before a second API instance | **Split the workers from the API** (`ROLE=api\|worker`, planned in `SAAS_ARCHITECTURE.md` §12) | Today `server/src/server.ts` starts every BullMQ worker and scheduler inside the API, so two APIs run two of each — not tested that way | **Yes** | +$35–80 |
| ≈ 20–50 clinics | Two API instances behind one Caddy, or behind a provider load balancer | No single API; rolling releases | Config: Caddy upstreams; `TRUST_PROXY` = number of proxies; Caddy must trust the balancer's address or `PLATFORM_ALLOWED_IPS` sees the wrong client; more than one Caddy must share certificate storage [39] | +$60–100 |
| ≈ 20–50 clinics | CDN in front of the public site only | Faster landing pages; no patient data at the edge | No | $0–20 |
| ≈ 50+ clinics | Read replica for reports | Reports stop competing with the front desk | **Yes** — a read-only connection for `report.repository` | +$150–320 |
| ≈ 100 clinics | Containers with autoscaling (managed Kubernetes or a container service) | Capacity follows load | Mostly config: `migrate` becomes a pre-deploy job, `backup` a scheduled job, log collection moves off Docker's json-file logs | varies |
| Each new residency market | A full separate stack per country ("cell") | §2 | **Yes** — sign-up routing by country on the public site; one console per cell or a console across cells | +a pilot stack ($80–200) |
| Many new clinic addresses a week | Wildcard certificate for `*.<APP_BASE_DOMAIN>` by DNS-01 | Let's Encrypt allows 50 new certificates per registered domain per 7 days [38] | Yes, small: a Caddy build with the DNS provider's plugin in `deploy/web.Dockerfile` | $0 |

### 5.3 Managed PostgreSQL and Redis — fit test before moving data

One afternoon on a trial instance. Move only when every item passes.

1. **The bypass role** *(built, D3 P1 - no `BYPASSRLS` needed)*: the owner needs only `CREATEROLE` and `CREATEDB`.
   `node dist/cli/db-roles.js` (or `roles.sql`) creates the NOLOGIN group role `clinic_rls_bypass`, makes `clinic_bypass` and
   the owner members, and the migration gives every row-level-security table one permissive `rls_bypass` policy for the
   group; `clinic_app` is never a member. A non-superuser owner never names `SUPERUSER` / `BYPASSRLS` (PostgreSQL
   refuses it), so the same script runs on RDS, Cloud SQL, Azure and a self-managed server. Check: `rls-check` exits 0.
2. **Version**: the app runs on PostgreSQL 16, and so does the harness (`deploy/compose.yaml`). The backup image ships
   `postgresql16-client`, so client and server are the same major; a 17+ server needs that client bumped in
   `deploy/backup/Dockerfile` (**small change**).
3. **Migrations and isolation**: the `migrate` job (`db-roles` → `prisma migrate deploy` → `db-roles`) succeeds as the
   owner role and `rls-check` exits 0.
4. **Backup and restore**: `backup.sh` dumps (it uses `pg_dump --snapshot`); `restore.sh` into a fresh instance ends
   with `verify-restore: OK`.
5. **TLS**: add `sslmode=require` to the three database URLs (the backup scripts keep it).
6. **Redis** *(built, D3 P2)*: `REDIS_URL=rediss://user:password@host:6379/0` (or `REDIS_HOST` / `PORT` / `PASSWORD` /
   `REDIS_USERNAME` / `REDIS_TLS=true`, and `REDIS_TLS_CA_FILE` for a private CA). Set `maxmemory-policy noeviction` and
   persistence on — BullMQ needs both [36]; the API logs a warning at start-up when the policy evicts.
7. **Object storage**: one upload, one download and `storage-copy --dry-run`. The AWS SDK in the lockfile (3.1148)
   sends checksums some S3-compatible services refuse; if uploads fail, set `AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED`
   and `AWS_RESPONSE_CHECKSUM_VALIDATION=WHEN_REQUIRED` in `deploy/.env` [37] (no code change). Leave
   `S3_SERVER_SIDE_ENCRYPTION` empty if the header is refused and rely on the bucket's own encryption at rest: `AES256` for a managed
   S3 store (AWS, OCI), empty for the bundled `local-s3` MinIO (no KMS key - "Server side encryption specified but KMS is not configured")
   with the VM's disk encryption in its place. `/health/ready` writes and deletes a tiny probe object with the setting, so a refusal shows
   at the first deploy (the API stays not ready) instead of in every upload. With
   `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` both empty the SDK's default credential chain applies (an instance, task
   or workload identity) — *built, D3 P8*.

### 5.5 Three recipes (D3 P9)

Every recipe uses the same three images — `<IMAGE_REGISTRY>/clinic-api`, `clinic-web`, `clinic-backup`, tag = the release
revision — and the same configuration file (`deploy/env.production.example`: runtime, compose-only and build-only
sections). Build and publish them once, from any machine with Docker, to any registry:

```sh
set -a; . deploy/.env; set +a            # PUBLIC_* build settings, IMAGE_REGISTRY
deploy/scripts/build-images.sh <tag> --push   # api, web, backup; `docker login` first
```

(CI publishes the same three to GHCR on every green `master`.) A deploy needs no git checkout: only `deploy/` (compose
files, scripts, `.env`) and registry access.

#### A. One VPS, everything in Compose (the pilot)

1. Docker + the compose plugin; DNS `A` records for the app, console and public hosts (`APP_ADDRESS`, `ADMIN_ADDRESS`,
   `PUBLIC_SITE_ADDRESS`) to the VPS; ports 80, 443 and 8443 open.
2. `cp deploy/env.production.example deploy/.env`; fill the runtime section, `IMAGE_REGISTRY`, the hosts; leave
   `EDGE_MODE=caddy` (Caddy gets its own certificates; set `TLS_ASK_TOKEN`).
3. `COMPOSE_PROFILES=local-services deploy/scripts/deploy.sh <tag> --first-deploy` — bundled Postgres and Redis (it starts them
   first); `--first-deploy` is a flag of this one run (never a setting): an empty database has nothing to back up, the script refuses the flag
   when the database already has migrations, and every later deploy omits it. It pulls the images, takes a backup, applies the migrations, starts the API and waits for `/health/ready`, and starts the previous release again when
   it does not become healthy.
4. First clinic: `docs/operations/first-day-setup.md`. Backups: the `backup` service (crond in the image, hourly and 02:00
   `--daily`) to `BACKUP_REMOTE`.

#### B. A VPS plus managed PostgreSQL, Redis and object storage

1. Same VPS and DNS; no `local-services` profile. Point the runtime section at the managed services:
   - `DATABASE_URL`, `DATABASE_BYPASS_URL`, `DATABASE_MIGRATION_URL` with `?sslmode=require` (owner role: `CREATEROLE`,
     `CREATEDB`; no superuser needed);
   - `REDIS_URL=rediss://…` (+ `REDIS_TLS_CA_FILE` for a private CA), `maxmemory-policy noeviction`;
   - `STORAGE_DRIVER=s3` with the endpoint, region and bucket — keys, or none on a provider with workload identity;
     `AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED` if the store refuses the SDK's checksums.
2. `deploy/scripts/deploy.sh <tag> --first-deploy` for the first release (an empty managed database has nothing to back up; refused when
   it already has migrations), then `deploy/scripts/deploy.sh <tag>` for every later one; afterwards `docker compose … run --rm api node dist/cli/rls-check.js` must exit 0.
3. Backups: `backup.sh` dumps through the bypass role (`pg_dump --enable-row-security`); a restore runs `db-roles` first
   (`docs/operations/backup-restore.md`).

#### C. A generic container platform (ECS, Cloud Run, Nomad, Kubernetes, …)

| Piece | How |
|---|---|
| `migrate` | A pre-deploy / release job from the `clinic-api` image: `sh -c "node dist/cli/db-roles.js && npx prisma migrate deploy && node dist/cli/db-roles.js"`, env = runtime section. The release stops when it fails. |
| `api` | Service from `clinic-api`, `PROCESS_ROLE=api`, port 5000. Liveness `GET /health`, readiness `GET /health/ready`, stop grace ≥ 30 s. Any number of replicas. |
| `worker` | Service from the same image, `PROCESS_ROLE=worker`, `WORKER_HEALTH_PORT=5001` (probe `GET /health`). Run the workers in ONE place — dedicated `worker` processes, never alongside `PROCESS_ROLE=all`; replicas of the worker are safe (the schedulers are idempotent). |
| `web` | `clinic-web` with `EDGE_MODE=proxy`: plain HTTP on 80 behind the platform's load balancer or ingress, which ends TLS. Set `TRUSTED_PROXY_CIDRS` to the balancer's address range and `TRUST_PROXY` to the number of proxies in front of the API (balancer + this Caddy = 2), so rate limits, audit rows and `PLATFORM_ALLOWED_IPS` see the real client. Or skip `web` and serve the static builds from the platform's own static hosting and route `/api` to `api`. |
| `backup` | Two scheduled jobs from `clinic-backup`: `0 * * * *` `/backup.sh` and `0 2 * * *` `/backup.sh --daily`; env = `DATABASE_BYPASS_URL`, `BACKUP_AGE_RECIPIENT`, `BACKUP_REMOTE`, the rclone remote's settings, `BACKUP_HEARTBEAT_URL`, `BACKUP_HEARTBEAT_FILE` (the local profile's file switch; see `backup-restore.md`). |
| Logs | Stdout JSON (`docs/operations/logging.md`); the platform's collector reads them. |

**Clinic custom domains behind a balancer (`EDGE_MODE=proxy`).** There is no on-demand certificate in this mode — Caddy never sees
TLS. A clinic's own domain is certified where TLS ends: a provider-managed certificate for that host (ACM, Google-managed
certificates, …) or Cloudflare for SaaS custom hostnames pointing at the app host; the request then reaches Caddy as an
ordinary `Host` header, and the API's domain check (`/api/v1/domains`, the `_clinic-verify` TXT record) still decides which
clinic it belongs to. `<slug>.<APP_BASE_DOMAIN>` addresses need one wildcard certificate on the balancer.

Kubernetes manifests are written only when the owner picks a provider that needs them.

### 5.4 Code changes, in one list

*2026-11-02:* P1–P8 of that package are built (the bypass policy, Redis URL / TLS / user name, `PROCESS_ROLE`, `EDGE_MODE`, one web
image, `IMAGE_REGISTRY` and `build-images.sh`, backups as a job, the configuration sections and probes); §5.5 holds the recipes.

*2026-11-01:* the owner approved building the portability changes now, as package D3
(`docs/audits/2026-10-25-production-readiness/18-d3-portable-deployment.md`). It covers:
- the bypass policy;
- Redis URL, TLS and user name;
- the worker split (`PROCESS_ROLE`);
- an edge mode for load balancers and Cloudflare;
- one web image for every environment;
- any image registry;
- backups as a job;
- three tested recipes.

The list below is kept for its reasons.

Needed only when the step in §5.2 arrives: the worker split; a read-replica connection for reports; Redis TLS and
user name (if the provider forces them); a different bypass mechanism (only if no provider allows `BYPASSRLS`);
country routing and console per cell (second market); a Caddy build with a DNS or storage plugin (wildcard
certificates, several Caddy instances); the backup image's Postgres client for a 17+ server. Everything else in this
page is configuration, accounts and files.

## 6. Owner decisions

| # | Decision | Recommendation | Who |
|---|---|---|---|
| HOST-1 (= D3, L-2) | Provider and region for patient data, and the backup remote's region | Oracle Riyadh, backups in Oracle Jeddah; runner-up Google Dammam with backups at a second in-Kingdom provider. Counsel confirms in writing; record in go-live A1 | Owner + counsel |
| HOST-2 | Where documents live | Object storage from day one (S3 driver, private versioned bucket in the same country) | Owner |
| HOST-3 (D10) | Data-loss window | Bundled Postgres + hourly backups (≤ 1 h) for 1–5 clinics; managed Postgres with point-in-time recovery from the first SLA or ≈ 10–20 clinics | Owner |
| HOST-4 | Spending commitment | On demand for the first 3 months; then a 1-year commitment on the size you actually use (Google: $156.54 → $98.62 [17]) | Owner |
| HOST-5 | Staging and demo location | Outside the country only with fictional data and never a copy of production; otherwise a small in-country VM | Owner (counsel to confirm) |
| HOST-6 | Second market | One separate stack per residency market; budget a pilot stack per country plus the §5.4 code changes | Owner |
| HOST-7 | Egypt | Wait for Egyptian counsel and the PDPC licences; in-country means Huawei Cairo or a local data centre | Owner + counsel |
| HOST-8 (D7) | Error tracking | Leave `ERROR_TRACKING_DSN` empty, or self-host in the same country | Owner |
| HOST-9 | Managed database at Growth | Whichever in-country service passes §5.3; re-check the Azure and AWS Saudi regions in early 2027 | Owner |

## 7. Sources (all checked 2026-10-28)

Law and regulation:
- [1] CMS, SDAIA transfer regulation (Arts. 3, 4, 7), 26 Sep 2024 — https://cms.law/en/omn/legal-updates/new-sdaia-rules-and-guidelines-published-as-ksa-s-personal-data-protection-framework-is-now-enforceable
- [2] DLA Piper, Saudi transfers — https://www.dlapiperdataprotection.com/index.html?t=transfer&c=SA
- [3] DLA Piper, CCRF v3 (government data) — https://www.dlapiper.com/en/insights/publications/2021/04/saudi-arabia-releases-version-3-of-its-cloud-computing-regulatory-framework
- [4] Huawei Cloud, CST classes A/B/C — https://www.huaweicloud.com/intl/en-us/securecenter/compliance/compliance-center/ksa-classc.html
- [5] NCA ECC — https://nca.gov.sa/ecc-en.pdf; scope summary — https://waqisec.com/en/guides/ecc/
- [6] UAE health data law — https://www.globalcompliancenews.com/2021/07/21/united-arab-emirates-health-data-law-permitted-transfers-of-health-data-06072021/ and https://nabadywhisper.com/en/blog/uae-health-data-law-federal-law-2-2019-localisation
- [7] HSF Kramer, UAE PDPL — https://www.hsfkramer.com/es/insights/2021-12/new-data-protection-law-introduced-in-the-uae-%E2%80%93-10-key-takeaways
- [8] Egypt — https://consortiolawfirm.com/cross-border-data-transfer-egypt-pdpl/ (23 Jun 2026) and https://chambers.com/articles/a-first-look-at-egypt-s-personal-data-protection-executive-regulations (19 Jan 2026)
- [9] Qatar — https://www.dlapiperdataprotection.com/index.html?t=transfer&c=QA and MOPH https://www.moph.gov.qa/_layouts/15/download.aspx?SourceUrl=%2FAdmin%2FLists%2FPublicationsAttachments%2FAttachments%2F226%2FQNHI-DATA-MANAGEMENT-ENG.pdf
- [10] Kuwait — https://www.dlapiperdataprotection.com/index.html?t=transfer&c=KW and http://www.glaco.com/wp-content/uploads/Kuwait-Data-Protection-Overview-Guidance-Note.pdf
- [11] Bahrain — https://www.dlapiperdataprotection.com/?t=transfer&c=BH
- [12] Oman MTCIT — https://mtcit.gov.om/sectors/governance/personal
- [13] Jordan — https://www.dlapiperdataprotection.com/index.html?t=transfer&c=JO

Providers and prices:
- [14] AWS regions (34, none in Saudi) — https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html; Saudi target — https://www.aboutamazon.com/news/aws/aws-cloud-region-saudi-arabia
- [15] Microsoft, Saudi Arabia East — https://news.microsoft.com/source/emea/2026/02/microsoft-confirms-saudi-arabia-datacenter-region-available-for-customers-to-run-cloud-workloads-from-q4-2026/
- [16] Google, Dammam access (CNTXT) — https://docs.cloud.google.com/docs/dammam-region-access?hl=en
- [17] Dammam VM and disk prices (updated 25 Oct 2026) — https://gcloud-compute.com/me-central2.html
- [18] Cloud SQL Dammam — https://sparecores.com/database/gcp/db-n1-standard-2 and https://www.bytebase.com/dbcost/cloudsql/instance/db-standard-2.md
- [19] Google Cloud Storage pricing (Dammam $0.03, Doha listed) — https://cloud.google.com/storage/pricing
- [20] OCI E5.Flex 2c16g in Jeddah — https://calculator.holori.com/oci/vm/VM.Standard.E5.Flex-2c16g?region=me-jeddah-1; base rates — https://blogs.oracle.com/cloud-infrastructure/e5-standard-instance-4th-gen-amd-epyc-processors
- [21] OCI storage and egress (list prices as of April 2026, third-party) — https://cloudpricecalculators.com/oci-calculator/
- [22] OCI PostgreSQL example price — https://blogs.oracle.com/cloud-infrastructure/oci-database-postgres; Jeddah limit — https://docs.oracle.com/en-us/iaas/Content/postgresql/known-issues.htm
- [23] Saudi cloud regions overview — https://alskyline.com/kb/cloud-regions-saudi-arabia-2026-guide; Oracle Riyadh live — https://www.arabnews.pk/node/2576267
- [24] Oracle, CST Class C — https://blogs.oracle.com/cloud-infrastructure/post/oci-achieves-cst-class-c-in-saudi-arabia
- [25] Alibaba Riyadh prices — https://sparecores.com/server_prices?regions=me-central-1&vendor=alicloud&allocation=ondemand&vcpus_min=2&memory_min=8
- [26] stc cloud marketplace — https://cloud.stc.com.sa/marketplace
- [27] LightNode Riyadh — https://go.lightnode.com/riyadh-vps
- [28] AWS UAE — https://sparecores.com/server_prices?regions=me-central-1&vendor=aws&allocation=ondemand&vcpus_min=2&memory_min=8 and https://sparecores.com/database/aws/db.m7g.large
- [29] Azure UAE North — https://sparecores.com/server_prices?regions=uaenorth&vendor=azure&allocation=ondemand&vcpus_min=2&memory_min=8
- [30] Huawei Cloud Cairo — https://www.huaweicloud.com/intl/en-us/news/20240523155312706.html
- [31] Hetzner — https://www.hetzner.com/cloud/regular-performance/
- [32] DigitalOcean — https://www.digitalocean.com/pricing/droplets, /pricing/managed-databases, /pricing/spaces-object-storage
- [33] Vultr (third-party, March 2026) — https://getdeploying.com/vultr-vs-digitalocean

Technical:
- [34] Azure PostgreSQL and `BYPASSRLS` — https://learn.microsoft.com/en-us/azure/postgresql/security/security-access-control
- [35] PostgreSQL `CREATE ROLE` — https://www.postgresql.org/docs/16/sql-createrole.html; RDS — https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.Roles.rds_superuser.html; Cloud SQL — https://docs.cloud.google.com/sql/docs/postgres/users
- [36] BullMQ in production — https://docs.bullmq.io/guide/going-to-production
- [37] AWS SDK checksum settings — https://docs.aws.amazon.com/sdkref/latest/guide/feature-dataintegrity.html
- [38] Let's Encrypt rate limits — https://letsencrypt.org/docs/rate-limits/
- [39] Caddy shared storage — https://caddyserver.com/docs/automatic-https
- [40] SAMA, riyal peg — https://sama.gov.sa/en-US/News/Pages/news-557.aspx
- [41] Azure Qatar Central (live since August 2022) — https://news.microsoft.com/en-xm/2022/08/31/microsoft-opens-first-global-datacenter-region-in-qatar-bringing-new-opportunities-for-a-cloud-first-economy/; Kuwait announced, not live — https://www.datacenterdynamics.com/en/news/google-to-bring-cloud-region-to-kuwait/ and https://www.datacenterdynamics.com/en/news/microsoft-to-develop-azure-cloud-region-in-kuwait/

Could not be opened on 2026-10-28 (403 or script-only pages): Oracle's own price list and [24]; Google's Cloud SQL,
Memorystore and Cloud Storage price tables (the Dammam Cloud SQL figures come from [18], the $0.03 storage price from
search extracts of [19]; Memorystore is an estimate); the AWS S3 and ElastiCache UAE prices; Huawei, stc and Core42
prices. Known only from search extracts, not opened: [3], [5], [7], the MOPH document in [9], the GLA note in [10],
the Microsoft page in [41]. Re-check all of these before buying or relying on them.
