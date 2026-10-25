# Main-agent verification ledger (claims re-read in code)

| Agent | Claim | Main-agent check | Result |
|---|---|---|---|
| SPEC-G | walk-in endpoint replaced free-slot search | appointment.routes.ts:30 `POST /walk-in` | CONFIRMED |
| SPEC-G | doctor walk-in visit refused while consultation due | encounter.service.ts:215 409 `encounter.walk_in_payment_required` | CONFIRMED |
| SPEC-G | 041 checked_in_by / called_by plain uuid | schema.prisma:1108-1112 | CONFIRMED |
| C6 | C6-01 webhook endpoint token never shown | channel.service.ts:118-132 presentSetting omits endpoint_token; only created at :265; no UI/doc shows `/webhooks/whatsapp/<token>` (grep admin/src client/src docs/operations: none) | CONFIRMED |
| C6 | C6-01 app_secret optional, per-endpoint check needs it | channel.service.ts:222 optional; webhook.validator.ts:50-54 401 without app_secret (agent's line numbers 158-162 were wrong) | CONFIRMED (line numbers corrected) |
| C6 | C6-03 boot recovery re-enqueues queued rows without age bound | message.repository.ts:250-251 `created_at < before` only; message.queue.ts:215 | CONFIRMED (stale age floor only) |
| C6 | C6-04 production accepts `*_PROVIDER=log` | env.ts production block (lines ~362-412) has no channel rule; only gateway/einvoice | CONFIRMED |
| SPEC-D | D-02 seed-report-demo refuses only APP_ENV=production and *_test | scripts/seed-report-demo.ts:483-486 + shared/deployment.ts:13-17 | CONFIRMED (staging allowed) |
| (own) | EINVOICE_PROVIDER only `sandbox` | env.ts:295 `oneOf('EINVOICE_PROVIDER', ['sandbox'])` | CONFIRMED — no real ZATCA driver exists |
| (own) | PAYMENT_GATEWAY=sandbox allowed in production with ALLOW_SANDBOX_BILLING | env.ts production block | CONFIRMED |
| SPEC-E | CI has no workflow_dispatch; backup-restore only on master/schedule | ci.yml:3-9 triggers push/pull_request/schedule; :286 `if: ref==master || schedule` | CONFIRMED (CI is not disabled in YAML; disabled at GitHub per constitution) |
| SPEC-E | PATCH /tenants/:id documented, no route | platform-tenant routes only GET /tenants/:id (:28) | CONFIRMED |
| SPEC-A | provider schedule writes unaudited | provider.routes.ts:16 PUT /:id/schedule; no `providers` in audit.registry.ts; no auditService in modules/provider | CONFIRMED; plus registry is opt-in with no completeness test (31 mounted segments not in registry, most self-audited) |
| ROOT | 3-decimal currencies stored/rounded at 2 dp | money.ts:4-6 roundMoney/money 2dp (float); billing-math.ts:15-18 cents; schema 48×Decimal(12,2), 9×Decimal(10,2); operating-countries KW→KWD | CONFIRMED |
| SPEC-F | e-invoice sandbox only + placeholder seller VAT not refused in prod | env.ts:295 sandbox only; :299-304 SELLER_* defaults incl. VAT 300000000000003; einvoicing/sandbox.ts:21 returns cleared/reported; en translation title_standard "Tax invoice" | CONFIRMED |
| C1 | C1-01 hall TV uses full staff session with appointments:read | client/src/App.tsx:146; appointment.routes.ts:24 /calls same permission as GET /appointments | CONFIRMED |
| C1 | C1-02 clinic_app granted on ALL tables incl. platform tables | prisma/roles.sql:32-38 GRANT ... ON ALL TABLES + default privileges; only identities revoked | CONFIRMED |
| C1 | C1-03 api/migrate/backup share env_file .env | deploy/compose.yaml:86,99,130 | CONFIRMED |
| C1 | C1-17 export download by token before authenticate | tenant-export.routes.ts:15 | CONFIRMED (by design; 5-min single-use token) |
| T2 | gap 5: appointment optimistic lock only compares server-read updated_at | appointment.service.ts:583-586 assertFresh compares client `updated_at` when sent (validator.ts:62 optional) + repository updateLocked compare-and-set | CORRECTED → P3: stale check skipped only when the client omits `updated_at` |
| T2 | encounter reopen allowed to any full-scope holder | encounter.service.ts:413-414 `scope !== 'all'` → 403 | CONFIRMED (spec says Admin only) |
| C3 | C3-01 backup image unbuildable (root .dockerignore excludes server/) | .dockerignore:1 `server/`; deploy/backup/Dockerfile:17-22 COPY server/...; compose.yaml:125-128 context `..`; **EXECUTED** `docker build --target build -f deploy/backup/Dockerfile .` → `"/server/package.json": not found` (runs/B01-backup-image-build.log); deploy.sh:103-105 downgrades to warning | CONFIRMED BY EXECUTION → P0 |
| C5 | C5-01 payment succeeded then invoice marked paid in separate writes; retry recharges | subscription.service.ts:335-350 settlePayment then settleInvoice (markInvoicePaid :301) not in one transaction; repository.ts:222-223 findPendingAttempt only `status: 'pending'`; succeededPaymentsOf :229 unused | CONFIRMED (needs a crash/DB error between writes; latent until a real gateway exists) |
| C5 | C5-04 printed invoice has no discount lines | client/src/reports/InvoiceReport.tsx totals block (subtotal/tax/total only), no `discount` reference in file | CONFIRMED |
| C5 | C5-05 Invoices Create can change draft line unit price; discount check covers only `discount` field | invoice.service.ts:990-996 setsLineDiscount/assertMayDiscountLines; routes PUT with invoices:create | CONFIRMED (control gap vs max_discount_pct) |
| C2 | C2-01 OWNER_ONLY_RESOURCES lacks domains/organization write | config/permissions.ts:199 `['subscription','support_access','tenant_data']`; domains write Owner-only in matrix :146; app-url.ts:9-18 mail links use active custom domain | CONFIRMED (Admin→Owner chain needs domain module + Owner clicking a link) |
| C2 | C2-02 reset-password and factor routes accept form bodies (no requireJsonBody / same-site) | auth.routes.ts:45; mfa.routes.ts:16-18; requireJsonBody only on :41 login and :56 choose | CONFIRMED |
| C4 | C4-01 patients.medical_notes never rendered | client grep: only type declarations api/patients.ts:59,114 | CONFIRMED |
| C4 | C4-02 raw (Universal) tooth numbers on plan/visit screens | TreatmentPlan.tsx:437 `#${item.tooth_number}`; EncounterPlansCard.tsx:71; VisitSummaryCard.tsx:143 raw vs :68 toothLabel(labelMode) | CONFIRMED |
| D-status | AUD-10 documents mirrored without encryption | deploy/backup/backup.sh:67-70 `rclone copy "$LOCAL_UPLOAD_DIR" "$BACKUP_REMOTE/files/"` (plain unless the operator configures an rclone crypt remote) | CONFIRMED OPEN |
| C7 | C7-06 manifest counts taken after pg_dump in a separate session | backup.sh:32 pg_dump, :36+ psql manifest; verify-restore.ts:62-71 exact equality | CONFIRMED (false verify failure on a busy database) |
| T1 | G2 visit reopen moves appointment completed → in_progress | appointment.service.ts:793-797 ENCOUNTER_SOURCES in_progress ← completed | CONFIRMED |
| T1 | G4 appointment start/complete only set status | appointment.controller.ts:90-91 `action('in_progress')`, `action('completed')` | CONFIRMED |
| T1 | G5 encounter writes unconditional | encounter.repository.ts:157-158 `update({ where: { id } })` | CONFIRMED |
| T1 | G6 audit entry can be lost (queue + direct write both fail) and is async after the response | audit.service.ts:135-146 | CONFIRMED |
| D-ops | DOC-OPS-03 required production variables placed after the first deploy | deployment.md §6 first deploy (:141) before §7b (:180-202) PLATFORM_* / master key; DATABASE_BYPASS_URL earlier in §4b (:109) | CONFIRMED (partly: bypass URL is earlier) |
| D-ops | DOC-OPS-08 identity-check connects with the default client (DATABASE_URL = clinic_app in the API image) | cli/identity-check.ts:64 `new PrismaClient()`; identity.md:21-26 | CONFIRMED |
| (own, EXEC) | Schema drift: migrations vs schema.prisma | `prisma migrate diff --from-migrations … --to-schema-datamodel … --exit-code` → "No difference detected." (runs/M04) | PASS |
| (own, EXEC) | rls-check as clinic_app on the migrated audit test DB | exit 0; 84 tables forced; 23 exempt; clinic_app not super/bypass; clinic_bypass BYPASSRLS; all 107 tables owned by postgres (runs/M05) | PASS |
| C1/C2 (EXEC) | SEC-07 clinic_app reads platform tables | `has_table_privilege('clinic_app', t, 'SELECT')` true for 6/7 of platform_admins, platform_audit_logs, leads, gateway_events, _prisma_migrations, platform_settings (identities false) | CONFIRMED BY EXECUTION |
| C7 (EXEC) | C7-09 fresh-cluster restore aborts before verification | rehearsal part 2: `pg_restore` exit 1, 111 × `role "…" does not exist`; restore.sh `set -eu` (:7) + pg_restore at :59 | CONFIRMED BY EXECUTION |
| C1 (EXEC) | AUD-07 dump role works under FORCE RLS | rehearsal: pg_dump -Fc as clinic_bypass → 677,870 bytes; restored rows verify-restore OK; rls-check after db:roles PASS | CONFIRMED (synthetic data) |
| (own, EXEC) | Server suite | 344 Jest processes, 471 suites, 7,704 passed / 26 failed (all "Exceeded timeout of 20000 ms for a hook") / 10 skipped; the 3 failing units re-run alone with --testTimeout=60000: 238 tests green | PASS (memory timeouts only) |
