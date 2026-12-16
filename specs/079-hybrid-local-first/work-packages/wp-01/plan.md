# WP-01 | Isolation and recovery plan

Follow [tasks](tasks.md) in prerequisite order. [Research](research.md) maps affected paths. Initial source diff must be empty.

## T117 before provisioning

On a representative physical Windows x64 host reserve a unique run ID, private network, isolated work directory, empty database and Redis data roots, upload and restore roots, ephemeral keys and a disposable client trust store. Record the OS build, CPU, RAM, disk headroom, runtime versions and resource ownership. Deny inherited secrets, environment files, shared volumes, public ingress and external traffic. Compare resolved addresses, paths, listeners and resource IDs to the manifest. Reject ambiguity, junctions to shared paths, collisions and shared ports including 5433, 5434, 6379 and 6381. Never stop an existing service to free a port.

## T006 to T009

Reserve free private ports per run for PostgreSQL 15, Redis 7, API, worker health and HTTPS. Restrict data services to proof processes. Use dedicated credentials and independent Redis with persistence and noeviction. Bind DATABASE_URL, DATABASE_BYPASS_URL and DATABASE_MIGRATION_URL to separate least-privilege app, audited bypass and migration roles on the proof cluster. Confine migration credentials to setup. Bind REDIS_URL and local UPLOAD_DIR explicitly. Verify identities again before writes.

Use locked production builds and NODE_ENV and APP_ENV production. Set CLIENT_URL, ADMIN_URL and CORS_ORIGINS to controlled HTTPS names resolved inside the private network. Use scoped TLS trust, secure cookies, platform IP allowlist, fresh secrets, private key files and an isolated backup heartbeat receiver. Disable external channels and gateway with supported none settings. Keep all production checks. Block if any required integration cannot be contained.

Apply recorded migrations and role provisioning only on the empty proof target. Verify RLS and grants. Bootstrap synthetic organizations and users through supported provisioning and authorized APIs. Require existing accounting access and opening prerequisites. Start one API and one worker authority with production assets. Confirm worker progress and readiness independently.

## T010 to T015

Use [acceptance](acceptance.md). Keep local networking intact during WAN denial and isolate restart faults to manifest-owned resources. For local-day cases include the last and first hours around local midnight and year turnover using the clinic zone. No shared clock changes.

## Stop and rollback

On leakage risk stop affected operations immediately. Preserve sanitized evidence, isolate proof services and review scope. For any genuine blocker keep the failed step open and create a remediation child there with change ID, candidate, reproduction, failed run, attempted configuration, packaging and orchestration alternatives, smallest proposed diff, regression tests and reversible rollback. Require separate written owner approval for each correction. Repeat affected steps and all 24 cases on the corrected build. No dependency on T016.

After evidence capture stop proof processes, revoke temporary credentials and trust, and dispose only of verified run-owned resources. Compare initial and final shared resource identities and working-tree state. If ownership is unclear quarantine and report. Preserve redacted evidence and supersession links.
