# WP-03 | T064 Redis production and redistribution assessment

Deliverable for T064, which spec §5 defines as "written rights position per candidate, plus the application contract tests that candidate must pass". Written 2026-12-23 against master `b12641a3`. Status: **Decided** - not an open question, and not an implementation task.

## 1. The decision, and where it comes from

**A clinic installation runs no Redis at all.** The owner's decision that a clinic install runs one service, PostgreSQL, unless something truly cannot move (recorded 2026-12-18 and applied through 2026-12-20), and the work that made every caller survive a missing Redis, ended the question. This is the same position master §7.5 records in its 19 December amendment, and the reason #313 could be closed rather than deferred.

What a clinic's PostgreSQL holds instead:

| Was Redis | Now | Where |
|---|---|---|
| BullMQ job queue | `pg-boss` in the `pgboss` schema, under the `app_queue` role, reached through `DATABASE_QUEUE_URL` | `deploy/env.local.example`, `server/src/shared/queue.ts` |
| Sessions | `auth_sessions` through `app_session_store`, `SESSION_STORE=postgres` | `modules/auth/session-store.ts` |
| Sign-in and step-up challenges | `challenge.pg.ts` behind the `challenge.ts` seam, `CHALLENGE_STORE=postgres` | `shared/challenge.ts`, #313 |
| Rate-limit windows and claims | the session-store role's tables, `LIMITER_STORE=postgres` | `shared/rate-limit.ts`, #271, #272 |
| Cache | nothing: `CACHE_STORE=none`, and every cache call is wrapped so a miss is the loader | `shared/cache.ts` |

## 2. The rights position, per candidate

The candidates §7.3 of the master plan names, and what each is now for:

| Candidate | Licence | Position for a clinic installation | Position for the hosted platform |
|---|---|---|---|
| Redis 7.4.x (what `deploy/compose.yaml` pins, `redis:7-alpine`) | RSALv2 or SSPLv1, dual; neither is an open-source licence | **Not distributed to a clinic. No disclosure, no notice, no obligation** - the binary never reaches the customer | The operator runs it as infrastructure for its own tenants. Not redistributed; RSALv2's managed-service limit is the operator's own question |
| Redis 8.x | RSALv2, SSPLv1 or AGPLv3, chosen by the user | Not distributed | Same, with the AGPLv3 network-copyleft option available if the operator wants an open-source licence |
| Memurai (native Windows Redis) | Commercial; the developer licence is not usable for commercial customer installations | Not needed - there is no Redis to run on Windows | Not needed |
| pg-boss (PostgreSQL) | MIT | **The only queue a clinic runs.** Notice line only | Used by the local profile; the hosted platform may keep Redis |

**So the RSALv2/SSPLv1 disclosure the earlier version of this package drafted for a clinic is not owed to a clinic.** It is worth saying what replaced it rather than deleting the paragraph: the obligation moved from "tell every clinic which Redis licence they are receiving" to "do not ship Redis", which is a smaller obligation and a better one, because a licence a customer never receives is a licence they do not have to reason about.

Two consequences that stay real:

- **The hosted platform still needs its own position**, and it is the operator's: Redis is provisioned, not distributed. If the hosted platform ever ships a Redis binary to a customer, this assessment does not cover that deployment and would have to be redone for it.
- **`bullmq` and `ioredis` still ship** inside `payload\server\node_modules`, because the hosted profile uses them. Both are MIT. They are never reached on a clinic profile (`redis-callers.test.ts` below), so they are a size fact and a notice line, not a rights question.

## 3. The application contract tests a candidate must pass

A candidate store is qualified by these, not by its licence alone. They exist and run today, which is what makes this an assessment rather than a promise:

| Test | What it holds | Where |
|---|---|---|
| The queue driver's contract | deferred jobs, retries, an exhausted job, the round count written by a requeue, and a permanent failure - against the profile's real roles, not a superuser | `scripts/queue-driver-check.ts`, the `queue-driver` job in `.github/workflows/ci.yml`, which runs with **no Redis service** |
| No raw Redis call on a path a clinic's machine reaches | every file that touches the Redis client is listed with the reason it is safe on the local profile, and the debt list is empty | `server/tests/architecture/redis-callers.test.ts` |
| The profile with no Redis at all | the four switches an installation sets, exercised where there is no Redis to fall back on | `server/tests/config/no-redis-callers.test.ts` |
| Sign-in end to end with no Redis | the challenge store, sessions and the limiter all on Postgres | #360, #363, #313 |

A future candidate - a different queue, a different session store, anything that would put a service back on the clinic's machine - has to pass all four before it can be considered, and would then need its own rights assessment.

## 4. What would reopen this

1. **A clinic path that needs Redis.** None exists, and the architecture test above is what keeps it that way: a new file that reaches the client without a stated reason fails CI.
2. **A hosted deployment that ships a Redis binary to a customer.** That is a different distribution and needs its own assessment.
3. **A move off pg-boss** for a reason the clinic profile cares about (throughput, recovery behaviour). The contract tests in §3 are what such a move would have to satisfy.

## 5. Sources

- The profile's switches: `deploy/env.local.example`; the `queue-driver` job in `.github/workflows/ci.yml`.
- The seam and its two implementations: `server/src/shared/challenge.ts`, `server/src/shared/challenge.pg.ts`; #313's closing record.
- The sweep that made the callers safe: #370, `server/tests/architecture/redis-callers.test.ts` (debt list empty), `server/tests/config/no-redis-callers.test.ts`.
- Redis's own licensing terms, as the candidate table's source: https://redis.io/legal/licenses/ (the three-licence choice from Redis 8; the 7.4 dual licence) - read for the earlier pass of this package on 2026-12-16 and unchanged in substance for the purpose of a candidate that is no longer distributed.
- Master §7.3 and §7.5 (the 19 December amendment).
