# CI performance lab — isolated experiment

Baseline application revision: 9481fbb28a815068bb12d0cc2bac8c2218d59255. Branch: feat/ci-performance-lab. No production application code, existing test harness, database migration, deployment or master branch is changed. This branch is not approved for merge or release. The experiment is Linux CI infrastructure, not Windows M1 evidence.

## Baseline evidence
Run 49499579038: backend shard 1 took 50m34s (236 suites / 3815 tests passed); shards 2/3 were cancelled after ~63m. Build 5m36s; E2E 10m22s (failed). These are historical observations, not the new controlled baseline.

## Experiment A — backend isolation and duration balancing
Same revision, same test suite, same runner class, same Jest flags, distinct GitHub-hosted runner per shard with its own disposable PostgreSQL 15 (5434), Redis 7 (6381), MinIO and upload root. Existing test guard and serial workers retained. Baseline 3 stock Jest shards, followed by 6 greedy duration-balanced shards using baseline per-suite timings. No production credentials, self-hosted runner or shared data; summaries omit raw test names/error bodies and hash test identities. All baseline suites and individual test outcomes (including skipped/pending) must match candidate exactly. Any failed/missing shard or mismatch blocks comparison. Timings report makespan between first Jest start and last finish, maximum shard duration and sum of Jest elapsed times (not billed runner minutes). Collect queue/job/setup time separately using Actions job timestamps.

Hypothesis: at least 25% improvement in measured makespan with no more than 25% increase in summed Jest time. Thresholds are proposed experiment criteria, not owner SLA. Run repeated comparisons and report variability before recommending adoption. Do not claim success from a partial or cancelled run. A failed baseline is a real blocker, not permission to exclude tests.

## Experiment B — trigger deduplication and Docker cache candidate
Branch-only ci.yml candidate restricts push-triggered full CI to master; pull requests still run full CI, including all existing tests, image scans, migrations and E2E. Before adoption verify branch-protection checks still fire, draft/ready transitions and master release remain covered. Add separate GitHub Actions cache scopes for API/web/backup build validation. Compare cold/warm job times and runner minutes before deciding whether cache cost is justified. Existing publish/E2E image building stays unchanged until a separate verified-image reuse experiment. No workflow merges or deployments.

## Experiment C — documentation classifier prototype
Conservative advisory classifier marks only added/modified Feature 079 Markdown planning paths as possible fast-route candidates. Unknown/mixed, governance, workflow, deleted/renamed and empty changes fall back to full. It does not suppress any required check. Audit test/build consumers, git diff completeness, symlinks and base/head behavior before enabling a fast route. A required aggregate gate must always run, fail closed and provide explicit applicability evidence. Existing full PR checks remain mandatory until separately approved.

## Further implementation, gated by evidence
- Profile slow suites using timings; inspect setup/teardown, fixture creation and open handles. Do not remove forceExit or increase Jest workers until isolated DB/Redis/upload resources and collision-free fixtures are demonstrated; retain one worker per shard.
- Prove 6-shard strategy in repeat runs, assess runner quota/cost and compare 8 only if warranted. Verify entire test inventory and statuses. Never shard dependent E2E journeys blindly.
- Prototype immutable exact-image reuse across build, E2E and publish (including backup image), verify digest, provenance, SBOM, APP_VERSION and rollback. Never publish a different untested image. Preserve scans; no registry writes in this lab.
- Integrate reproducible Feature 079 traceability and governance checks into CI separately; Windows proof and OD-40 require qualified hardware and separate owner approval.
- Consider a fast feedback workflow for affected changes only after dependency coverage tests. Maintain full applicable PR/release acceptance, backup drill and security gates. Record baseline, cold/warm samples, queue time, runner minutes, failure/retry and cancellation trends.

## Rollback and review
Keep branch isolated. Close lab PR or revert candidate changes on its branch if evidence is unfavorable. No merge without exact SHA, independent review, required CI and owner authorization. No changes to protection, billing, secrets or runner configuration. User must explicitly approve any expanded implementation that changes shared test contracts or production settings.
