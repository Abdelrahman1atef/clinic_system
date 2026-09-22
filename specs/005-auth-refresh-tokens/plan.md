# Implementation Plan: Complete Authentication Flow

**Branch**: `005-auth-refresh-tokens` | **Date**: 2026-09-21 | **Spec**: [spec.md](./spec.md)

**Input**: `/specs/005-auth-refresh-tokens/spec.md` (3 stories, 11 FRs, 4 SCs)

## Summary

Turn the four auth stubs into the §6 flow: opaque refresh tokens in Redis with rotation and per-user
revocation, 15-minute access JWTs, lockout after five failures (Redis counters), forgot/reset password
by single-use Redis tokens delivered through a mailer abstraction (SMTP via nodemailer, logging fallback,
in-memory outbox under test), plus the client side: silent single-flight refresh in the axios
interceptor, API-backed sign-out, forgot/reset pages. Decisions in [research.md](./research.md) R1–R7.

## Technical Context

**Language/Version**: TypeScript 5.9 (server) / TypeScript 6 (client)

**Primary Dependencies**: existing Express 5, ioredis, jsonwebtoken, bcryptjs; **nodemailer** (new, runtime, spec App. B SMTP); client: React 19, axios, kit. Dev: `@types/nodemailer`.

**Storage**: Redis only (keys in spec "Key Entities"); no schema change.

**Testing**: Jest + Supertest with Redis (`tests/auth/*`), client Vitest (interceptor with stubbed adapter, pages).

**Performance Goals**: refresh = 3–4 Redis commands; login adds 2 Redis commands.

**Constraints**: constitution V (envelope), VI (Redis access only through `auth.repository.ts`), VII (public endpoints: login/refresh/forgot/reset; logout authenticated), III (en/ar), IX (tests). Existing tests keep passing (login payload gains fields; `loginAs` unchanged).

**Scale/Scope**: 4 endpoints reworked, 1 mailer, 2 client pages, interceptor rewrite, ~30 locale keys.

## Constitution Check

| # | Gate | Pre | Post | Evidence |
|---|---|---|---|---|
| I | Spec §§ cited | ✅ | ✅ | §6 flow + rules 7–8 + endpoints; App. B env |
| II | `phases.md` items | ✅ | ✅ | Authentication ⚠, Login/Auth pages ⚠ |
| III | en + ar | ✅ | ✅ | server `errors/messages/fields/mail`, client `auth.*` |
| IV | Kit-only UI | ✅ | ✅ | AuthLayout + Input/Button/Alert; no new primitive |
| V | Envelope | ✅ | ✅ | all four endpoints via response helpers |
| VI | Layers | ✅ | ✅ | Redis calls in `auth.repository.ts`; mailer in `shared/mailer.ts`; no Prisma outside repositories |
| VII | Security | ✅ | ✅ | rotation, revocation, lockout, no enumeration, single-use reset |
| VIII | Data model | n/a | n/a | no tables |
| IX | Tests | ✅ | ✅ | SC-001/002/004 automated |
| — | New deps | ✅ | ✅ | nodemailer (App. B SMTP), justified R4 |

**Gate result**: PASS.

## Project Structure

```text
server/src/
├── config/env.ts                 # JWT_REFRESH_EXPIRES_IN, LOGIN_LOCK_MINUTES, LOGIN_MAX_FAILURES, CLIENT_URL, SMTP_*, EMAIL_FROM
├── shared/mailer.ts              # sendMail(): smtp | log | memory outbox
├── modules/auth/auth.repository.ts   # Prisma user lookups + Redis token/counter store
├── modules/auth/auth.service.ts      # login (lockout), refresh (rotate), logout, forgot, reset
├── modules/auth/auth.{controller,routes,validator,constants}.ts
└── tests/auth/{refresh,lockout,reset}.test.ts (+ updated tests/modules/auth.test.ts)

client/src/
├── api/{auth,client}.ts          # refresh/logout/forgot/reset; single-flight refresh interceptor
├── context/AuthContext.tsx       # refreshToken in session; logout → API
├── pages/{Login,ForgotPassword,ResetPassword}.tsx (+ routes)
└── test/{api/client.test.ts,pages/ForgotPassword.test.tsx,pages/ResetPassword.test.tsx,pages/Login.test.tsx}
```

## Complexity Tracking

None.
