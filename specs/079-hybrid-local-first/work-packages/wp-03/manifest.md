# WP-03 | T128 component and redistribution inventory

Draft deliverable for T128, 2026-12-16. Written against master `5e26f820`. Parent specification: [spec.md](spec.md). Master §7.2, §7.3, §23 and the package prompt govern it. Status: **Proposed**. This is an inventory and a list of obligations. It is not legal advice, and where a licence's effect on packaging is a judgement, it says so.

**Method.** Every version below was read from this repository at `5e26f820`: the two lockfiles (`package-lock.json`, `server/package-lock.json`), the Dockerfiles, `deploy/compose.yaml`, and the `LICENSE` files inside the installed trees. Vendor licence pages were read on 2026-12-16 and are listed in §7. Nothing here is recalled.

**How the version behind a digest was obtained, so it can be reproduced.** Not from the tag: `docker buildx imagetools inspect node:24-alpine` today reports a different digest than the repository pins, because the tags have moved since the pins were taken. The version comes from the pinned digest's own image configuration, through the registry API: fetch an anonymous pull token from `auth.docker.io`, request `registry-1.docker.io/v2/library/<repo>/manifests/<pinned digest>` to get the index, take the `linux/amd64` manifest from it, then fetch that manifest's config blob and read `config.Env` (`NODE_VERSION`, `PG_VERSION`, `REDIS_VERSION`) and `created`. The script that did it is 30 lines of Python against those three endpoints, and any reviewer can run the same three requests for any of the four pins. The result is the version actually inside the pinned bytes, which is the number a licence question turns on.

## 1. What actually ships

The clinic installation is five pieces: the API image, the web image, a database, a queue, and optionally an S3-compatible store. Everything else in the repository is build tooling and never reaches a clinic.

| Component | Version and pin | Licence | Ships to a clinic | Obligation |
|---|---|---|---|---|
| Node.js runtime | `node:24-alpine@sha256:8a32c8cf...` (`server/Dockerfile:27`, `deploy/web.Dockerfile:8`), resolves to **Node 24.22.2**, image built 2026-10-28 | MIT, with OpenSSL and other bundled components under their own terms | Yes, inside both images | Keep the image's own notices; the Node distribution carries them |
| API dependency tree | 23 direct production dependencies, `npm ci --omit=dev` (`server/Dockerfile:35`) | Predominantly MIT; see §3 | Yes | Notices for every package in the runtime tree |
| Prisma engine | `@prisma/client` and `prisma` 5.22, one native query engine binary per platform | Apache-2.0 | Yes | Notices; the engine is a separate binary and must be included per target architecture |
| Web static build | `client/dist`, `admin/dist`, `landing/dist` copied into the web image (`deploy/web.Dockerfile:56-60`) | Project code plus bundled third-party code | Yes | Notices for bundled code |
| Cairo font | 4 weights, `client/public/fonts/cairo/` with `OFL.txt` present | SIL Open Font License 1.1 | Yes | Ship `OFL.txt` beside the font; do not sell the font alone; do not use a reserved font name for a modified version |
| Caddy | `caddy:2.11.9-alpine@sha256:003a9780...` (`deploy/web.Dockerfile:55`), resolves to **Caddy v2.11.9**, image built 2026-11-05 | Apache-2.0 | Yes, it is the web image's runtime | Notices; state any modification |
| PostgreSQL | `postgres:15-alpine@sha256:54e0dd8e...` (`deploy/compose.yaml:221`), resolves to **PostgreSQL 15.19**, image built 2026-10-21. **Amended 19 December 2026:** the image is now `postgres:16-alpine@sha256:e7642ac3...`; the row records what was resolved when this manifest was written, and the version behind the new digest is to be recorded here the next time WP-03 runs | PostgreSQL License, BSD/MIT-like | Yes | Keep the copyright notice and the two disclaimers in all copies |
| Redis | `redis:7-alpine@sha256:8da19c73...` (`deploy/compose.yaml:238`), resolves to **Redis 7.4.12**, image built 2026-10-26 | **RSALv2 or SSPLv1, dual**, see §4.1 | Yes | Decided by OD-16 and T064, not by this document |
| MinIO, optional local S3 | `bitnamilegacy/minio:latest@sha256:451fe685...` (`deploy/compose.yaml:258`) | Upstream MinIO is AGPL-3.0; the Bitnami packaging adds its own terms | Only with the `local-s3` profile | See §4.4; the tag says `latest`, so the digest is the only real pin |
| Dental chart artwork | `react-odontogram` 0.6.0 shapes | MIT | Yes | Already noticed in `client/public/licenses/THIRD_PARTY_NOTICES.txt` |

The existing `client/public/licenses/THIRD_PARTY_NOTICES.txt` covers the chart artwork and nothing else. It is a 60-line file with one entry, so it is not yet a notice file for the product; §6 says what has to replace it.

## 2. What does not ship, and why that matters

| Component | Where | Licence | Why it is out of scope |
|---|---|---|---|
| `sharp` and `@img/sharp-libvips-*` | `landing/package.json:43` | Apache-2.0 for `sharp`; **LGPL-3.0-or-later** for the bundled libvips binaries | The landing site is an Astro static build (`landing/package.json` scripts), so `sharp` is used at build time and `landing/dist` is static output. Verify before packaging: if any runtime path in the shipped image can load `sharp`, the LGPL obligations become real |
| `lightningcss` and its platform packages | root workspace, client and admin build | MPL-2.0 | A build-time CSS transform. MPL obligations attach to the MPL files themselves, and none are modified here |
| `caniuse-lite` | root workspace, build | CC-BY-4.0 | Build-time data, attribution only |
| `sentry` CLI 0.45.0 | `server/node_modules/sentry`, required by `@sentry/bundler-plugins` 11.11.0, both flagged production in the lock | **FSL-1.1-Apache-2.0** | It is in the production tree, so today it *would* ship. See §4.2 |

## 3. The dependency tree in numbers

Read from `package-lock.json` (the monorepo, 583 entries) and `server/package-lock.json` (the server tree, 703 entries) at `5e26f820`. They are different trees and the second is the one that ships, so they are counted separately and not merged into one figure.

**The server tree, which ships** (`npm ci --omit=dev`, `server/Dockerfile:35`), 703 entries:

| Licence | Entries |
|---|---:|
| MIT | 583 |
| Apache-2.0 | 42 |
| ISC | 37 |
| BSD-3-Clause | 15 |
| BlueOak-1.0.0 | 13 |
| BSD-2-Clause | 4 |
| (MIT OR CC0-1.0) | 2 |
| 0BSD | 2 |
| CC-BY-4.0 | 1 |
| MIT-0 | 1 |
| FSL-1.1-Apache-2.0 | 1 |
| No licence field | 2 |

**No LGPL and no MPL entry appears in the server tree.** Every LGPL component in the repository is one of `sharp`'s libvips binaries and every MPL one is `lightningcss`, and both are reachable only from the web and landing builds.

**The monorepo tree, which does not ship as such**, 583 entries: MIT 468, MPL-2.0 24, Apache-2.0 23, ISC 21, LGPL-3.0-or-later 10, BSD-2-Clause 10, BSD-3-Clause 5, BlueOak-1.0.0 4, Apache-2.0 AND LGPL-3.0-or-later 3, CC0-1.0 2, and one each of MIT-0, Apache-2.0 AND LGPL-3.0-or-later AND MIT, CC-BY-4.0 and 0BSD, plus 9 with no licence field.

**Across both, 1,286 entries, 11 of them without a licence field:**

| Entry | Tree | Resolution |
|---|---|---|
| `admin`, `client`, `landing`, `packages/ui` (0.0.0) | monorepo | Workspace packages of this repository. The product's own licence is the owner's decision, not a third-party obligation |
| `node_modules/@clinic/ui`, `node_modules/admin`, `node_modules/client`, `node_modules/landing` | monorepo | The workspace mirrors of the four above, in the same position |
| `png-js` 2.0.0 | monorepo | **Resolved:** `node_modules/png-js/LICENSE` is the MIT text, "Copyright (c) 2017 Devon Govett". Its `package.json` has no licence field, which is why the lockfile is empty, the same as the two below |
| `busboy` 1.6.0 | server | **Resolved:** its installed tree carries a `LICENSE` with the MIT permission text (Copyright Brian White) |
| `streamsearch` 1.1.0 | server | **Resolved:** the same MIT text in its installed `LICENSE` |

All eleven unlabelled entries therefore resolve: eight are this repository's own workspace packages and mirrors, and the three third-party ones ship an MIT `LICENSE` file that the lockfile does not record. No unlabelled package remains in either tree, which is a better answer than the one this document gave an hour ago, when `png-js` was left standing as a gap without its file being opened.

## 4. The four items that carry a real obligation

### 4.1 Redis is the open one, and it is OD-16

Redis's own licensing page, read 2026-12-16: from Redis 8 onward Redis Open Source is offered under three licences the user selects between, RSALv2, SSPLv1 and AGPLv3. RSALv2 is described there as permissive and non-copyleft, with two limits: you may not commercialise the software or provide it to others as a managed service in a way that provides its functionality to third parties, and you may not remove licensing or copyright notices. Neither RSALv2 nor SSPLv1 is an open-source licence; AGPLv3 is.

**What the pinned image actually is, resolved rather than assumed.** `redis:7-alpine@sha256:8da19c73...` resolves to the amd64 image built 2026-10-26 with `REDIS_VERSION=7.4.12`. The licence text shipped at tag 7.4.12 states that from 2024-03-20 Redis follows a dual-licensing model, and contributions under 7.4 and later are governed by the user's choice of RSALv2 or SSPLv1. So the shipped Redis is **not** the BSD-licensed line, and the choice OD-16 has to make is between those two licences for this version, a later version that also offers AGPLv3, or a different store entirely.

**The pin has already drifted off its tag.** Today's `7-alpine` index digest is `sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe`, so the tag would now pull different bytes than the repository pins. That is the argument for recording the version behind every digest at release time: the digest keeps the installation reproducible, and the version is what says which licence applies.

What that means for a clinic installation, stated as a position rather than a verdict:

- A clinic running Redis inside its own appliance for its own staff is not providing Redis to third parties as a managed service, so the RSALv2 limits do not bite on that use, and the notices must be kept.
- The pinned tag is `redis:7-alpine` and **a digest pins the image, not the licence**. Which 7.x the digest resolves to decides which terms apply, and Redis 7.4 moved away from the previous permissive licence.
- If a copyleft-free position is wanted, Redis 8 and later offer AGPLv3 as one of the three options, which is open source but carries network-copyleft obligations of its own.

OD-16 is the owner's decision and T064 produces the evidence. This document does not choose between RSALv2, AGPLv3, or a different queue store. The owner's position, recorded 2026-12-16, is that Redis stays: it runs locally, the clinic already installs a container stack, and the licence question is a disclosure to make rather than a reason to replace the queue.

### 4.1a What a clinic must be told, once and plainly

This is the distributor's notice, not an argument. It belongs in the support statement and the installation notes (WP-06 packaging, WP-22 T052 runbooks) and it is reproduced here so it is written once and reviewed:

> This installation includes Redis 7.4.12, which is licensed by Redis Ltd. under the Redis Source Available License v2 (RSALv2) or the Server Side Public License v1 (SSPLv1), at your choice. Neither licence is an open-source licence. RSALv2 permits you to use, copy, distribute and make the software available, and to prepare derivative works, with two limits: you may not commercialise it or provide it to others as a managed service in a way that offers its functionality to third parties, and you may not remove its licensing or copyright notices. Running Redis inside your own clinic, for your own staff, on your own machine, is not a managed service to third parties, and is permitted. If you provide hosting to other organisations, that is a different use and you should take your own advice. The notices for Redis and for every other component in this installation are in the third-party notices file shipped with it.

The three sentences that carry the weight are the ones a clinic can act on: it is permitted on their own machine, it is not permitted to resell as a service, and the notices must stay with the software. The version is named because the licence changed at 7.4, so a future version change re-opens the statement.

### 4.2 The Sentry CLI is in the runtime tree under FSL

`sentry` 0.45.0 ships in the server's production tree: `@sentry/node` 11.11.0 (MIT) pulls `@sentry/bundler-plugins` 11.11.0 (MIT), which depends on `sentry` 0.45.0 under FSL-1.1-Apache-2.0. The licence file in the installed tree (`server/node_modules/sentry/LICENSE.md`) states that a Permitted Purpose is any purpose other than a Competing Use, that a Competing Use is making the software available to others in a commercial product or service that substitutes for the software, for another Sentry product, or offers substantially similar functionality, and that Permitted Purposes specifically include internal use and access. The licence converts to Apache 2.0 two years after each release.

Reading that against this product: a clinic appliance that includes the Sentry CLI does not substitute for Sentry's product, so this is a Permitted Purpose, and the notices must be kept. Two things follow that are worth doing regardless of that reading:

1. **Verify whether the CLI is loaded at runtime at all.** It exists to support bundler plugins, which are build-time, and nothing in `src` imports it: the server imports `@sentry/node` (`shared/error-tracking.ts`), not `sentry`. Its only dependent is `@sentry/bundler-plugins`, whose only dependent is `@sentry/node`. So it ships and never loads, and because it is a transitive production dependency of a direct one, "prune it" is not a `npm prune` and not a Dockerfile line: it needs an `overrides` entry in `server/package.json` pinning or excluding it, with the image rebuilt and the dependency tree re-inspected afterwards. The alternative is to keep it and list it, which is honest and costs a notice line.
2. If it stays, it is listed in the notices with its licence name, because "MIT, mostly" is exactly the kind of claim that becomes a problem later.

### 4.3 The font is already compliant, and must stay so

Cairo ships as four weights in `client/public/fonts/cairo/`, with `OFL.txt` beside them. The obligation is to keep that file with the font, not to rename a modified version to a reserved name, and not to sell the font on its own. Any future font addition needs the same treatment, and the packaging step should fail when a font file has no licence beside it.

### 4.4 MinIO, if the local S3 profile is used

`bitnamilegacy/minio:latest@sha256:451fe685...` is pinned by digest but its tag says `latest`, so the only stable identity is the digest. Upstream MinIO is AGPL-3.0 and the Bitnami packaging adds terms of its own. A clinic installation that uses the `local-s3` profile distributes it. Either the profile is documented as requiring the same acceptance as Redis, or the default installation does not include it. This is a packaging decision for WP-06, and it is recorded here so it is not discovered at the first install.

## 5. What T128 must produce before packaging

1. A notices file generated from the **runtime** trees only, not from the monorepo lockfiles: one entry per package that actually ships, with its licence text or a link plus the copyright line.
2. A per-image component manifest with digests, so the inventory is bound to an artifact rather than to a tag.
3. The resolved version behind every digest tag at release time (`redis:7-alpine`, `postgres:15-alpine`, `bitnamilegacy/minio:latest`), because a digest pins bytes and not a licence. §1 records today's resolution for four of the five; MinIO's is still open, and its tag says `latest`.
4. A packaging check that fails when a shipped package has no licence field, when a font file has no licence beside it, or when a package in the runtime tree is not in the notices file.
5. A recorded disposition for each of §4.1 to §4.4, with the owner's decision where the decision is his.

## 6. Gaps in what exists today

| Gap | Current state | Needed |
|---|---|---|
| Product notice file | One entry, for chart artwork | Generated from the runtime trees |
| Licence check in CI | None found for shipped artifacts | The check in §5.4 |
| Digest-to-version record | Digests are pinned; versions behind them are now recorded for node (24.22.2), postgres (15.19), redis (7.4.12) and caddy (2.11.9); MinIO is a digest under a `latest` tag and its version is still unrecorded | Recorded per release, MinIO included |
| Runtime-tree audit | No separation between what ships and what builds | The manifest in §5.2 |
| Unlabelled packages | 11 entries across both trees, all resolved by reading the licence files they ship (workspace packages, `png-js`, `busboy`, `streamsearch`) | Nothing outstanding; the generated notices file replaces the lockfile as the record |

## 7. Sources

- Redis licensing overview, RSALv2, SSPLv1 and AGPLv3 described, read 2026-12-16: https://redis.io/legal/licenses/
- Functional Source License, read 2026-12-16: https://fsl.software/ ; the binding text used above is the `LICENSE.md` in `server/node_modules/sentry`
- PostgreSQL License, read 2026-12-16: https://www.postgresql.org/about/licence/
- Repository facts: `server/Dockerfile`, `deploy/web.Dockerfile`, `deploy/compose.yaml`, `package-lock.json`, `server/package-lock.json`, `landing/package.json`, `client/public/fonts/cairo/OFL.txt`

## 8. What this does not decide

- Redis licensing is OD-16, evidence by T064. §4.1 gives the shape of the choice and no verdict.
- ARM64 packaging depends on T063; an engine or runtime that does not exist for that architecture cannot be redistributed for it.
- No pricing, customer right or compliance claim appears here.
