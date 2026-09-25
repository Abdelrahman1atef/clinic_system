# Implementation Plan: Patient Documents

**Branch**: `012-documents` | **Date**: 2026-09-25 | **Spec**: [spec.md](./spec.md)

## Summary

This adds a new server module, `document`, with the six §16 endpoints plus the v1.4
`POST /documents/:id/restore`, and the patient list `GET /patients/:patientId/documents`.

- **Upload**: one file per request, parsed by `multer` (memory storage, 20 MB limit enforced while
  streaming). The type is checked against the file's signature (`shared/file-signature.ts`), the file is
  written through a small storage port (`shared/storage.ts`, local disk now, S3-compatible later) under
  `{org}/{patient}/{year}/{document_id}.{ext}`, and the row is inserted. A failed insert removes the file.
- **Privacy**: a per-request *viewer* (`is_provider` or Owner/Admin) drives a privacy filter inside the
  repository, so private documents vanish from lists, totals, the timeline and the tooth filter, and
  direct requests get 404.
- **Rights**: metadata edits need `documents:read` **and** `documents:upload` (new `requirePermissions`
  helper). Archive and restore also need the uploader or an Owner/Admin (existing `isApprover`).
- **Serving**: files go through a new `fileResponse` helper in `utils/response.ts` (UTF-8 file names,
  `nosniff`, sandbox CSP, inline only for JPEG/PNG/PDF).
- **Audit**: the registry gains a `documents` resource plus two generic resolver options — `readSubs`
  (the download counts as a sensitive read) and `softDelete` (archive entries carry a diff).
- **Timeline**: the source contract gains an optional viewer so the `document` source can filter private
  items.

On the client:
- A new `FilePicker` UI primitive.
- A *Documents* section on the patient profile (list, filters, *Show archived*; upload-only users get
  just the upload action).
- A multi-file upload dialog: up to 20 files with shared details, per-file title, progress and result, and
  a retry for failed files.
- A document viewer (image/PDF preview, TIFF/DICOM download, edit, archive, restore) and a teeth picker.
- An encounter *Documents* card, a tooth card on the dental chart, and document items on the timeline.

The MVP spec was amended to **v1.4** before this plan (constitution I). Decisions R1–R18 are in
[research.md](./research.md). Other artifacts: [data-model.md](./data-model.md),
[contracts/endpoints.md](./contracts/endpoints.md), [contracts/ui.md](./contracts/ui.md) and
[quickstart.md](./quickstart.md).

## Technical Context

- **Languages and dependencies**: TypeScript 5.9 (server) / 6 (client). **One new runtime dependency**:
  `multer@^2` (+ `@types/multer` dev), justified in Complexity Tracking. File-type detection is hand-written
  (R3).
- **Storage**:
  - PostgreSQL: 1 table (`documents`) and 1 enum (`DocumentCategory`) in one migration `<ts>_documents`,
    with the §19 v1.4 indexes `(patient_id, created_at)` and `(encounter_id)`.
  - Files on the local file system under `UPLOAD_DIR` (default `./uploads`, git-ignored), behind the
    `FileStorage` port.
  - New env vars (Appendix B): `UPLOAD_DIR`, `MAX_FILE_SIZE` (20971520), `STORAGE_DRIVER` (`local`).
- **Redis**: no new keys. The audit queue is unchanged, and the timeline is not cached, so per-viewer
  filtering is safe.
- **Testing**:
  - Jest + Supertest (`server/tests/documents/*`, uploads to an OS temp dir, Redis required).
  - Vitest + RTL (`client/src/test/components/documents/*`, `test/ui/FilePicker.test.tsx`, extended page
    tests).
- **API surface**:
  - 7 new endpoints.
  - 1 changed endpoint: `GET /patients/:id/timeline` gains a `document` type.
- **Code layout**:
  - 1 new server module.
  - 2 new shared modules: `file-signature.ts` and `storage.ts`.
  - Extensions to `utils/response.ts` (`fileResponse`), `middleware/role.middleware.ts`
    (`requirePermissions`), `modules/audit` (`readSubs`, `softDelete`) and `patient.timeline.ts` (viewer).
  - Client: 1 new UI primitive, about 8 feature components in `components/documents/`, 1 API module and 3
    touched pages/sections.
- **Constitution**: principles I–IX all apply.
- **Targets**:
  - Upload plus categorise plus tag teeth in under 1 minute, and 8 photos in under 2 minutes (SC-001).
  - A 200-document list in under 2 s (paginated, indexed) (SC-006).
  - A 10 MB preview in under 5 s (SC-006).
  - Zero private leaks (SC-004), with the privacy filter in the repository.
  - Byte-identical downloads (SC-003).

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design — result unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities/endpoints match | ✅ | §16 entity with **every** v1.4 field (`tooth_numbers` replacing `tooth_number`, `archived_at`/`archived_by`, `updated_at`; no extra columns); all six §16 paths verbatim + v1.4 `POST /documents/:id/restore`; §7 `GET /patients/:id/documents`; rules 1–13; §19 v1.4 indexes; §20 Documents rows + v1.4 note. The deviations found while specifying and clarifying (several teeth on X-rays **and photos**, archive state, restore, edit/archive rights, one document per file, any patient status, signature-based type) were recorded by amending `docs/mvp-specification-v1.md` to **v1.4** before this plan |
| II | `phases.md` items identified | ✅ | Phase 3 "Document upload", annotated "specified and planned, feature 012"; retires the 010 hand-off (X-ray tooth tagging) and the 011 hand-off (signed acceptance upload) |
| III | en + ar for every string; `req.t()` | ✅ | server `errors.document_*` (14), `messages.document_*` (4), `fields.*`; client `documents.*`, `timeline.document`, `patient_profile.type_document`, `encounter.documents.*`, `dental.tooth_documents.*`, `ui.file_picker.*`; parity tests in both workspaces; file names/sizes/tooth labels rendered LTR inside RTL |
| IV | No raw form/button tags; new primitives in `components/ui/` | ✅ | the only `<input type="file">` lives in the **new primitive** `components/ui/FilePicker.tsx` (barrel, gallery, test); feature components use Modal, Table, DetailCard, Select, Input, Textarea, Checkbox, Badge, Button, EmptyState, Pagination; `<img>`/`<iframe>`/`<a download>` are not form controls |
| V | All responses through `utils/response.ts` | ✅ | JSON via `successResponse`/`createdResponse`/`errorResponse`; the file body via the new `fileResponse` **in** `utils/response.ts` (architecture test `envelope.test.ts` unchanged and green) |
| VI | Layers, validator on every write, migration, typed enums | ✅ | `document.{routes,controller,service,repository,validator,constants,timeline,upload}.ts`; Prisma only in `document.repository.ts`; validators on upload, update (and id-param validators on archive/restore); migration via `prisma migrate dev`; Prisma enum `DocumentCategory`; cross-module code in `shared/` (`file-signature`, `storage`), `requirePermissions` in the shared middleware |
| VII | JWT + §20 RBAC on every route; audit every write | ✅ | `authenticate` + `requirePermission`/`requirePermissions` on all 7 routes (403 before the body is buffered on upload); uploader/Owner-Admin rule in the service; privacy by provider/Owner-Admin (v1.4 rule 8); audit: create/update/archive-with-diff/restore and sensitive reads on detail **and** download (R9); `file_path` never in payloads or `changes`; files never publicly addressable (FR-005) |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ✅ | UUID PK (generated before the write); `created_at`/`updated_at`; archive = soft delete (never removed, rule 7); `branch_id` = uploader's branch, reads scoped by `patient.branch.organization_id`; §19 v1.4 indexes in the introducing migration; storage keys relative (no absolute paths persisted) |
| IX | Tests for acceptance criteria, transitions and edge cases | ✅ | R18: every US1–US6 scenario and spec edge case mapped to `tests/documents/*`; the active ↔ archived state machine tested in both directions with every refused edge (archive twice, restore active, edit archived); signature unit table; storage unit tests; RBAC replay +7 routes; auth-matrix contract +7; audit resolver cases; client tests for the primitive, dialogs, viewer, cards, section and pages |
| — | New runtime dependencies justified | ✅ | `multer` — see Complexity Tracking |

**Gate result**: PASS. The one Complexity Tracking entry is a justified dependency, not a principle
violation.

### Known-drift impact

None extended. The free-text `Service.status` (→ 013) and the service-level `Branch.code` uniqueness
(→ 006) are untouched.

## Research decisions (summary; full text in research.md)

- **R1**: module `document` with two routers. `/patients/:patientId/documents` is mounted before `/patients`.
- **R2**: `multer` 2 with memory storage, `limits.fileSize = MAX_FILE_SIZE`, and `files: 1`. Multer
  errors are mapped to `AppError`s in `document.upload.ts`. RBAC runs before the body is parsed.
- **R3**: `shared/file-signature.ts` checks the magic bytes of JPEG, PNG, PDF (first 1 KB), TIFF/BigTIFF
  and DICOM (`DICM`@128). The stored MIME type and extension are the detected ones.
- **R4**: `shared/storage.ts` defines the `FileStorage` port (`put`, `open`, `remove`) with a `LocalFileStorage`.
  - Key: `{org}/{patient}/{yyyy}/{id}{ext}`, stored in `file_path`.
  - Writes go to a `.part` file, then rename; resolved paths are checked to stay inside the root.
  - Tests use an OS temp dir.
- **R5**: the file is written first, then the row. The file is removed if the insert fails; a crash
  between the two can orphan a file, which is never served.
- **R6**: `viewerOf(user)` gives `canSeePrivate = is_provider || isApprover`. The privacy filter lives in
  every repository read. Private documents answer 404, and the flag is settable only by those who can see
  private documents.
- **R7**: `requirePermissions(...pairs)` covers read+upload for edit/archive/restore; uploader-or-approver
  is checked in the service. The RBAC replay accepts permission arrays and uses per-role fixtures.
- **R8**: `archived_at`/`archived_by`. Archive and restore return 409 on invalid transitions, as does
  editing an archived document. Lists take `archived=exclude|include|only`.
- **R9**: audit registry `documents` (`sensitiveRead`, `readSubs: ['download']`, `softDelete`). The
  payload uses the column names so the diffs are meaningful.
- **R10**: `fileResponse` sets `Content-Disposition` with RFC 5987 UTF-8, `nosniff`, `no-store` and
  `CSP: sandbox`, and serves `inline` only for previewable types. A missing file returns 404
  `document_file_unavailable` and is logged.
- **R11**: validators. `tooth_numbers` is accepted as a repeated or comma-separated multipart field.
  Category↔teeth coupling is enforced in the service, and `pick` prevents mass assignment.
- **R12**: an encounter link must be the same patient and not cancelled; completed visits are allowed and
  never written.
- **R13**: the patient must be in the caller's organisation, with any status. The row's branch is the
  uploader's branch, and lists span the whole organisation.
- **R14**: `TimelineSource.load(patientId, orgId, viewer?)`. The `document` source is gated by
  `documents:read`, and `status` carries the category.
- **R15**: the tooth card on the chart reads `GET /patients/:id/documents?tooth=N`, with no dental change.
  Stacking dialogs in the encounter chart modal follows the `ConditionDialog` precedent.
- **R16**:
  - Client API module, with Blob error parsing added to `api/client.ts`.
  - The `FilePicker` primitive and `components/documents/*`.
  - A per-file upload queue, two files at a time.
  - Object-URL previews.
  - Permission helpers that mirror the server.
- **R17**: en/ar key sets.
- **R18**: test plan for server and client.

## Project Structure

### Documentation (this feature)

```text
specs/012-documents/
├── plan.md  research.md  data-model.md  quickstart.md  checklists/requirements.md
└── contracts/{endpoints.md, ui.md}
```

### Source Code (repository root)

```text
docs/mvp-specification-v1.md                               # v1.4 (done before this plan)
server/package.json                                        # + multer, @types/multer (dev)
server/prisma/schema.prisma                                # Document model + DocumentCategory enum + back-relations
server/prisma/migrations/<ts>_documents/migration.sql
server/src/config/env.ts                                   # UPLOAD_DIR, MAX_FILE_SIZE, STORAGE_DRIVER
server/src/shared/file-signature.ts                        # detectFileType (R3)
server/src/shared/storage.ts                               # FileStorage port + LocalFileStorage + storage() (R4)
server/src/utils/response.ts                               # + fileResponse (R10)
server/src/middleware/role.middleware.ts                   # + requirePermissions (R7)
server/src/middleware/audit.middleware.ts                  # diff whenever a before-snapshot exists (R9)
server/src/modules/audit/{audit.registry,audit.constants}.ts   # documents resource; readSubs, softDelete (R9)
server/src/modules/document/document.{routes,controller,service,repository,validator,constants,timeline,upload}.ts
server/src/modules/patient/{patient.timeline,patient.service,patient.controller}.ts   # viewer passed to sources (R14)
server/src/config/locales/{en,ar}/translation.json
server/src/app.ts                                          # mount /patients/:patientId/documents (before /patients), /documents
server/tests/setup/{env,global-setup}.ts                   # UPLOAD_DIR → temp dir, emptied per run
server/tests/documents/{signature,storage,upload,read,privacy,update,archive,timeline,audit}.test.ts
server/tests/rbac/matrix.test.ts                           # +7 routes, permission arrays, per-role document fixtures
server/tests/architecture/auth-matrix.test.ts              # +7 contract routes
server/tests/audit/*                                       # resolver: readSubs, softDelete

client/src/api/documents.ts                                # types + endpoint helpers (FormData, blob)
client/src/api/client.ts                                   # parse JSON error envelopes from Blob bodies
client/src/components/ui/FilePicker.tsx (+ index.ts export) # new primitive
client/src/components/documents/{PatientDocumentsSection,DocumentUploadDialog,DocumentViewer,DocumentEditDialog,TeethPicker,EncounterDocumentsCard,ToothDocumentsCard}.tsx, documents.ts
client/src/components/dental/DentalChartSection.tsx        # ToothDocumentsCard when one tooth is selected
client/src/pages/{PatientProfile,Encounter}.tsx            # documents section / card, timeline document items → viewer
client/src/pages/dev/Gallery.tsx                           # FilePicker entry
client/public/locales/{en,ar}/translation.json
client/src/test/ui/FilePicker.test.tsx
client/src/test/components/documents/*.test.tsx
client/src/test/api/documents.test.ts
client/src/test/pages/{PatientProfile,Encounter}.test.tsx  # extended
```

**Structure Decision**: this is a web application built from the existing `server/` and `client/`
workspaces. Documents are one new server module and one new client component folder, following the
010/011 layout. Cross-module effects travel only through `shared/` (signature, storage), the audit
registry, and the timeline source seam.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| New runtime dependency `multer@^2` (+ `@types/multer` dev) | Multipart parsing that enforces the 20 MB limit while streaming, has Express 5 support, and fills `req.body` so express-validator runs unchanged (R2) | `busboy` directly: re-implements multer's stream bookkeeping. Raw octet-stream with header metadata: awkward for Arabic text and non-standard for mobile clients. Base64 JSON: 33 % larger bodies and a raised global JSON limit. `formidable`: temp files to clean up for no gain |

The small extensions below are what principles V–VII require, not exceptions to them:
- `fileResponse` in `utils/response.ts`;
- `requirePermissions`;
- the audit `readSubs`/`softDelete` options;
- the optional timeline viewer.

The `FilePicker` primitive is the principle IV route for a new control.
