# Research: Patient Documents (012)

Decisions taken while planning feature 012. Each entry records the **decision**, the **rationale** and the
**alternatives** that were rejected. The spec is [spec.md](./spec.md) (clarified 2026-09-25), the
authority is `docs/mvp-specification-v1.md` **v1.4** §16, amended before this plan.

---

## R1 — Module layout and routing

**Decision**: one new server module `server/src/modules/document/` —
`document.{routes,controller,service,repository,validator,constants,timeline,upload}.ts` — exposing two
routers mounted in `app.ts`:

- `documentRoutes` → `/api/v1/documents` (`POST /upload`, `GET /:id`, `GET /:id/download`, `PUT /:id`,
  `DELETE /:id`, `POST /:id/restore`);
- `patientDocumentRoutes` → `/api/v1/patients/:patientId/documents` (`GET /`), mounted **before**
  `/api/v1/patients` exactly as `patientPlanRoutes` (011) and `patientDentalChartRoutes` (010) are.

`document.upload.ts` holds the multipart middleware (R2); `document.timeline.ts` registers the timeline
source (R14) and is imported by the routes file for its side effect (the 011 pattern).

**Rationale**: matches the constitution VI module shape and the 010/011 precedent for patient-scoped
sub-collections. §16 paths are used verbatim; the only addition is the v1.4 `restore` endpoint.

**Alternatives**: putting `GET /patients/:id/documents` inside `patient.routes.ts` (rejected — it would
import the document service into the patient module and invert the dependency direction used by 010/011).

---

## R2 — Multipart parsing: `multer` 2.x (new runtime dependency)

**Decision**: add `multer@^2` (runtime) and `@types/multer` (dev). Use `multer({ storage: memoryStorage(),
limits: { fileSize: env.MAX_FILE_SIZE, files: 1, fields: 20, fieldSize: 64 * 1024 } }).single('file')`,
wrapped in `document.upload.ts` so that `MulterError`s become `AppError`s inside the module:

| Multer code | Response |
|---|---|
| `LIMIT_FILE_SIZE` | 413 `errors.document_too_large` (`{ max_mb: 20 }`) |
| `LIMIT_FILE_COUNT`, `LIMIT_UNEXPECTED_FILE` | 400 `errors.document_single_file` |
| `LIMIT_FIELD_COUNT`, `LIMIT_FIELD_VALUE`, `LIMIT_PART_COUNT` | 400 `errors.validation_error` |

Middleware order: `authenticate` → `requirePermission('documents','upload')` → `uploadSingle` → validator →
`validateRequest` → controller, so an unauthorised caller is refused (403) **before** any byte of the body is
buffered, and the RBAC replay still sees 403 for roles without the grant.

Memory storage is deliberate: a file is at most 20 MB, the file-signature check (R3) needs the first bytes,
and the storage driver (R4) receives a `Buffer` — which an S3-compatible driver can send as-is. Clinic-scale
concurrency (a few uploads at a time) keeps peak memory in the tens of MB.

**Rationale**: `multer` is the de-facto Express multipart parser (built on `busboy`), supports Express 5,
enforces the size limit **while streaming** (the request is aborted at 20 MB + 1 byte rather than after it
has been read), and populates `req.body` so express-validator runs unchanged on the text fields.

**Alternatives**:
- `busboy` directly — same engine, but ~100 lines of stream bookkeeping reimplemented in the module.
- `formidable` — writes temporary files to disk that then need moving and cleaning up; no benefit here.
- Raw `application/octet-stream` body with metadata in query/headers — no new dependency, but Arabic titles
  and descriptions in headers need custom encoding, and it is not what mobile/HTTP clients expect (§23
  "API is already RESTful and mobile-ready").
- Base64 inside JSON — +33 % payload (27 MB JSON for a 20 MB file) and the global JSON limit would need
  raising for every route.

Recorded in the plan's Complexity Tracking table (constitution: "adding a runtime dependency MUST be justified").

---

## R3 — File-type detection by signature (no dependency)

**Decision**: `server/src/shared/file-signature.ts` exports `detectFileType(buf: Buffer)` returning one of
the five supported types or `null`; the stored `mime_type` and the stored file's extension come from the
detected type, never from the client's file name or `Content-Type` (MVP v1.4 rule 13).

| Type | Signature | `mime_type` | Ext |
|---|---|---|---|
| JPEG | `FF D8 FF` at 0 | `image/jpeg` | `.jpg` |
| PNG | `89 50 4E 47 0D 0A 1A 0A` at 0 | `image/png` | `.png` |
| PDF | `%PDF-` within the first 1024 bytes (the tolerance PDF readers apply) | `application/pdf` | `.pdf` |
| TIFF | `49 49 2A 00` / `4D 4D 00 2A` (classic) or `49 49 2B 00` / `4D 4D 00 2B` (BigTIFF) at 0 | `image/tiff` | `.tif` |
| DICOM | `DICM` at byte 128 (DICOM Part 10 file preamble) | `application/dicom` | `.dcm` |

An empty file → 400 `errors.document_empty`; `null` → 400 `errors.document_type_unsupported`. GIF, WebP,
HEIC, Office files and archives are therefore refused, as §16 rule 1 lists only five formats.

**Rationale**: five fixed signatures are a dozen lines of code and fully unit-testable; checking content
closes the "executable renamed to `scan.jpg`" hole (spec US1 scenario 3).

**Alternatives**: the `file-type` package — ESM-only, which the `commonjs` server build cannot `require`
without dynamic-import workarounds, and it recognises hundreds of formats we must refuse anyway. Trusting
`file.mimetype` / the extension — rejected (client-controlled).

---

## R4 — Storage abstraction (`shared/storage.ts`) and file keys

**Decision**: a small storage port in `server/src/shared/storage.ts`:

```text
interface FileStorage {
  put(key, data: Buffer, contentType): Promise<void>
  open(key): Promise<{ stream: Readable; size: number } | null>   // null = missing
  remove(key): Promise<void>                                       // compensation only (R5), never user-facing
}
```

with one implementation, `LocalFileStorage(root)`, selected by `env.STORAGE_DRIVER` (`local`, the only
accepted value now). An S3-compatible driver later implements the same three calls; nothing else changes.

- **Key** (stored in `documents.file_path`): `{organization_id}/{patient_id}/{yyyy}/{document_id}{ext}` —
  forward slashes, relative, built only from UUIDs, the UTC upload year and the detected extension (§16
  rule 3: `uploads/{org_id}/{patient_id}/{year}/{filename}`, where `uploads/` is the configured root).
  Because the column holds a key and never an absolute path, moving `UPLOAD_DIR` or switching to object
  storage needs no data migration (§16 rule 4, FR-004).
- **Local writes**: `mkdir -p` the folder, write `<key>.part`, then `rename` — a reader never sees a
  half-written file. Every resolved path is checked to stay inside the root (defence in depth; keys are
  already UUID-only).
- **Environment** (Appendix B, `config/env.ts`): `UPLOAD_DIR` (default `./uploads`, resolved against the
  server's working directory; already git-ignored), `MAX_FILE_SIZE` (default `20971520` = 20 MiB, shown to
  users as "20 MB"), `STORAGE_DRIVER` (default `local`).
- **Tests**: `tests/setup/env.ts` points `UPLOAD_DIR` at an OS temp directory for the run; the global setup
  empties it, so no test ever writes into the development `uploads/` folder.

**Rationale**: the smallest seam that satisfies rule 4 and keeps all file-system code out of the service.

**Alternatives**: storing absolute paths (breaks on a root move); storing files in PostgreSQL `bytea`
(bloats backups and the database, contradicts §2 "Local FS → S3 compatible"); streaming multer's disk
storage straight into the final folder (the folder depends on the patient id, known only after validation).

---

## R5 — Upload atomicity (FR-006)

**Decision**: the service (1) validates metadata and loads the patient/encounter, (2) detects the type
(R3), (3) generates the document id (`randomUUID()`), (4) `storage.put(key, …)`, (5) inserts the row. If
the insert fails, it calls `storage.remove(key)` (best effort, logged) and rethrows. If `put` fails, nothing
was inserted. A crash between (4) and (5) can leave an unreferenced file; such a file is never listed or
served (every read goes through a row). An orphan sweep is out of scope and noted in `docs/status-report.md`.

**Rationale**: "record ⇒ file" is the invariant users can observe; "file ⇒ record" is housekeeping.

**Alternatives**: insert first, then write (a failed write leaves a row pointing at nothing — the worse
failure); a two-phase status column (`pending` → `stored`) — extra state for a failure mode with no user impact.

---

## R6 — Privacy: the document *viewer*

**Decision**: controllers build a `Viewer` once per request — `{ id, organization_id, branch_id,
canSeePrivate, isApprover }` — through `documentService.viewerOf(user)`: `isApprover` from the existing
`permissionService.isApprover` (Owner/Admin, 007/011), `canSeePrivate = user.is_provider || isApprover`
(MVP v1.4 rule 8). The repository applies the privacy filter in the `where` clause of **every** read — list,
count, timeline, tooth filter, single fetch — so a private document simply does not exist for the others
(404 `errors.document_not_found`, never 403; lists and totals never count it).

Setting `is_private` (on upload, or on `PUT` when the value differs from the stored one) needs
`canSeePrivate`, else 403 `errors.document_private_forbidden`. A non-privileged editor sending
`is_private: false` on a non-private document is a no-op and allowed.

**Rationale**: one filter in one place (the repository) is the only reliable way to guarantee SC-004
("zero private documents exposed … in lists, counts, details, downloads, the timeline or the dental chart").

**Alternatives**: filtering in the controller/service after loading (easy to forget on one path, and totals
would still count hidden rows); a separate `documents:read_private` permission (not in §20; the MVP spec
defines privacy by role/provider, and a catalogue change would need a §20 amendment).

---

## R7 — Authorisation: two grants and the archive rule

**Decision**:

| Route | Gate (middleware) | Extra check (service) |
|---|---|---|
| `POST /documents/upload` | `documents:upload` | privacy flag (R6) |
| `GET /patients/:patientId/documents`, `GET /documents/:id`, `GET /documents/:id/download` | `documents:read` | privacy filter (R6) |
| `PUT /documents/:id` | `documents:read` **and** `documents:upload` | privacy flag (R6); not archived |
| `DELETE /documents/:id`, `POST /documents/:id/restore` | `documents:read` **and** `documents:upload` | uploader **or** Owner/Admin → else 403 `errors.document_archive_forbidden` |

A new `requirePermissions(...pairs)` in `middleware/role.middleware.ts` checks several grants with **one**
`effectivePermissions` lookup (all must be held; `req.permission` carries the first). No permission
catalogue change: §20 keeps exactly `documents:read` and `documents:upload`.

The RBAC replay (`tests/rbac/matrix.test.ts`) accepts `permission` as a string **or** an array (all
required). For archive/restore, the replay creates one document per role **uploaded by that role's user**
(and an archived twin for restore), so the ownership rule never masks a matrix cell; the ownership refusals
themselves are tested in `tests/documents/archive.test.ts`.

**Rationale**: realises the clarified rules (spec Clarifications Q1, Q3; MVP v1.4 rule 9) with the existing
building blocks (`isApprover`, the permission middleware).

**Alternatives**: chaining two `requirePermission` calls (two DB lookups per request); adding a
`documents:archive` permission (not in §20).

---

## R8 — Archive and restore

**Decision**: `archived_at` / `archived_by` columns (MVP v1.4). `DELETE /documents/:id` archives (409
`errors.document_archived` when already archived); `POST /documents/:id/restore` clears both columns (409
`errors.document_not_archived` otherwise); `PUT` on an archived document → 409 `errors.document_archived`.
Lists accept `archived=exclude` (default) | `include` | `only`; the timeline and the tooth filter always
exclude archived documents; `GET /:id` and `/download` serve archived documents to readers who may see them.
Files are never removed by archive (§16 rule 7).

**Rationale**: `archived_at` doubles as the soft-delete marker required by constitution VIII.

---

## R9 — Audit (§17)

**Decision**: one registry entry plus two small, generic extensions of the audit resolver:

```text
{ route: 'documents', entityType: 'document', model: 'document', sensitiveRead: true,
  readSubs: ['download'], softDelete: true }
```

- `readSubs` — `GET /documents/:id/download` is recorded as a **read** of the document (today only
  `GET /:id` without a sub-path is). Previews use the same endpoint, so every view, preview and download is
  audited (FR-022). The middleware already records reads on the response `finish` event, which also fires
  for streamed bodies.
- `softDelete` — `DELETE` on such a resource takes a before-snapshot, and the middleware computes the diff
  for any plan that has one (today: `update` only). Archive entries therefore carry
  `archived_at`/`archived_by` before → after, like restore (`POST /:id/restore`, an update) and `PUT`.
- `POST /documents/upload` resolves to a **create** (no id in the path; the entity id comes from the
  response `data.id`).
- `GET /patients/:id/documents` is not recorded (lists never are).

The API payload uses the column names (`tooth_numbers`, `is_private`, `category`, `title`, `description`,
`encounter_id`, `archived_at`, `archived_by`, `uploaded_by`) so the snapshot/payload diff is meaningful;
people appear under separate keys (`uploader`, `archiver`). `file_path` is never in a payload, hence never
in `changes`.

**Rationale**: keeps the §17 "middleware captures everything" model — no direct `auditService.record`
calls are needed for documents.

---

## R10 — Serving files: `fileResponse` in `utils/response.ts`

**Decision**: add `fileResponse(res, { stream, size, mimeType, fileName, inline })` to
`server/src/utils/response.ts` — the only file allowed to touch `res` (architecture test `envelope.test.ts`).
Headers:

- `Content-Type` = stored (detected) type; `Content-Length` = size; `X-Content-Type-Options: nosniff`;
- `Content-Disposition`: `attachment` by default; `inline` only when `?inline=true` **and** the type is
  JPEG/PNG/PDF; always with an ASCII fallback plus `filename*=UTF-8''…` (RFC 6266 / 5987) so Arabic names
  survive (spec US2 scenario 3);
- `Cache-Control: private, no-store`; `Content-Security-Policy: sandbox` (a PDF opened directly from the
  API origin cannot run script with the API's origin).

The controller calls `storage.open(key)` first; `null` → 404 `errors.document_file_unavailable` and a
`logger.error` with the document id and key (spec edge case "stored file missing"). Stream errors after the
headers are sent destroy the response and are logged.

**Alternatives**: `res.download` / `res.sendFile` in the controller (breaks constitution V and the
architecture test); signed public URLs (a file must never be reachable without an authorised request, FR-005).

---

## R11 — Validation

**Decision** (`document.validator.ts`, express-validator, translation-key messages):

- **Upload** (multipart text fields): `patient_id` (UUID, required); `category` (enum, required);
  `title` (≤ 255), `description` (≤ 5000); `encounter_id` (UUID, optional); `is_private` (boolean,
  optional — multipart sends `'true'`/`'false'`); `tooth_numbers` (optional; repeated field **or** one
  comma-separated value, sanitised to a sorted, de-duplicated integer array; each must pass
  `shared/teeth.isValidToothNumber`; at most 52 entries); the file itself (custom check on `req.file`,
  field `file`, `errors.document_file_required`).
- **Update** (JSON): the same metadata fields, all optional; `encounter_id: null` unlinks; `tooth_numbers:
  []` clears; unknown keys are dropped with `pick` (no mass assignment of `patient_id`, `file_*`,
  `uploaded_by`, `archived_*`).
- **Category ↔ teeth** (service, because it needs the resulting category): teeth on a category other than
  `xray`/`photo` → field error `tooth_numbers` / `errors.document_teeth_not_allowed`; a `PUT` that moves the
  category away from `xray`/`photo` without sending teeth clears them (FR-007).
- **List query**: `category`, `encounter_id`, `tooth` (valid tooth number), `archived`
  (`exclude|include|only`), `skip`/`take` (`shared/validation.pagination`, max 100).

---

## R12 — Encounter link

**Decision**: `document.repository.findEncounter(id, organization_id)` (select `id, patient_id, status,
encounter_number, encounter_date`). Linking requires the same patient (field error `encounter_id` /
`errors.document_encounter_mismatch`) and a status other than `cancelled`
(`errors.document_encounter_cancelled`); `in_progress` and `completed` are both fine and the encounter row is
never written (FR-008). An encounter of another organisation is "not found" (field error
`errors.document_encounter_mismatch`, so its existence is not revealed).

---

## R13 — Patient and branch scoping

**Decision**: the patient must belong to the caller's organisation (`patient.branch.organization_id`),
**whatever its status** (MVP v1.4 rule 12, spec Clarification Q5) — otherwise 404 `errors.patient_not_found`.
A new document takes the **caller's** `branch_id` (§16 `branch_id`, operational entity). A patient's list
covers every branch of the organisation (FR-013), like the patient record itself. Documents of another
organisation are never found.

---

## R14 — Timeline source with a viewer

**Decision**: `TimelineSource.load` gains an optional third argument `viewer: { id: string; permissions:
Set<string> }`; `loadTimeline` passes it through and `patient.controller.getTimeline` supplies it (it already
resolves the permission set). Existing sources ignore it. The document source:

- `type: 'document'`, `permission: 'documents:read'` (callers without the grant see neither items nor the
  filter option — the 011 R13 mechanism);
- loads the patient's **non-archived** documents visible to the viewer (R6 via `viewerOf(viewer.id)`);
- item: `date` = upload time, `title_key: 'timeline.document'` with `{ title }` (title, else file name),
  `status` = category (the client already translates `status` per type → `documents.categories.*`),
  `actor` = uploader, `ref: { entity_type: 'document', id }`.

The timeline is not cached (only profile and search are), so per-viewer filtering is safe.

**Alternatives**: filtering private items in the controller after loading (the source would need to leak
`is_private` into generic timeline items).

---

## R15 — Documents on the odontogram

**Decision**: no dental-module change. When exactly one tooth is selected, `DentalChartSection` renders a
new `ToothDocumentsCard` (readers only) that calls `GET /patients/:patientId/documents?tooth=N`; teeth are
only ever stored on X-rays and photos, so the filter returns exactly those. The card lists them newest first
(category badge, date, title) and opens the `DocumentViewer`; uploaders get *Upload X-ray or photo*
(category `xray`, tooth pre-selected). Tooth labels follow the chart's label mode (`toothLabel`).

Opening the viewer or the upload dialog from the chart **inside the encounter's dental-chart modal** stacks
a second native `<dialog>` — the same pattern `ConditionDialog` already uses there (010); the platform's
top layer handles focus and Escape.

**Alternatives**: adding tagged documents to the dental teeth payload (couples dental to documents and
costs a query on every chart load for data only one tooth needs).

---

## R16 — Client structure

**Decision**:

- `client/src/api/documents.ts` — types, `list`, `get`, `upload(form, onProgress)`, `update`, `archive`,
  `restore`, `fetchFile(id, { inline })` (`responseType: 'blob'`). `api/client.ts`'s error path learns to
  read a JSON envelope out of a `Blob` body, so a failed download still shows the translated message.
- **New UI primitive** `components/ui/FilePicker.tsx` (barrel export, gallery entry, unit test): a
  visually hidden `<input type="file" multiple accept>` driven by a `Button` plus a drag-and-drop zone,
  reporting `File[]` — raw `<input>` tags are forbidden outside `components/ui` (constitution IV).
- `components/documents/`: `PatientDocumentsSection` (profile; list, filters incl. *Show archived*,
  pagination; upload-only users see just the upload action and an explanatory note),
  `DocumentUploadDialog` (up to 20 files, shared details, optional per-file title, per-file progress and
  result, *Retry failed*), `DocumentViewer` (Modal `lg`: `<img>` / `<iframe>` from an object URL for
  JPEG/PNG/PDF, a download notice for TIFF/DICOM, details, *Download*, *Edit*, *Archive*/*Restore*),
  `DocumentEditDialog`, `TeethPicker` (toggle-button grid by quadrant, permanent + optional deciduous rows,
  labels in the chart's label mode), `EncounterDocumentsCard`, `ToothDocumentsCard`, and `documents.ts`
  helpers (`CATEGORIES`, `isPreviewable`, `formatSize`, `canSeePrivate(user)`, `canArchive(user, doc)`,
  `TOOTH_CATEGORIES`).
- Uploads run as a client-side queue, **one request per file**, two at a time (MVP v1.4 rule 11 — the
  server stays single-file, so each file is its own audited create and a failure never affects the
  others). The client pre-checks size (> 20 MB) and extension to fail fast; the server stays authoritative.
- Object URLs are revoked when the viewer closes; downloads use a temporary object URL and an anchor with
  `download`.
- Permissions mirror the server for display only: `can('documents','read'|'upload')`,
  `canSeePrivate = user.is_provider || roles ∋ owner|admin` (both already in the login payload),
  `canArchive = can read+upload && (doc.uploaded_by === user.id || roles ∋ owner|admin)`.

**Alternatives**: a batch endpoint accepting many files (one request, but a partial failure would need a
multi-status response and breaks the one-audit-entry-per-create pattern); a third-party upload widget
(new dependency for a single dialog).

---

## R17 — Localisation

**Decision**: server `errors.*` (14 keys — see [contracts/endpoints.md](./contracts/endpoints.md#translation-keys)),
`messages.document_{uploaded,updated,archived,restored}`, `fields.{file,category,title,description,
tooth_numbers,encounter_id,is_private,patient_id}`; client `documents.*` (section, dialogs, viewer,
categories, archive states, file-type notes, results), `timeline.document`, `patient_profile.type_document`,
`encounter.documents.*`, `dental.tooth_documents.*`, `ui.file_picker.*`. Every key in `en` and `ar`
(parity tests in both workspaces). File names, sizes (`Intl.NumberFormat`) and tooth labels render
left-to-right inside RTL layouts (`dir="ltr"` spans), as plan numbers do in 011.

---

## R18 — Test plan

**Server** (`server/tests/documents/`, Jest + Supertest, Redis required as for 011):

| File | Covers |
|---|---|
| `signature.test.ts` | R3 unit table: each signature, BigTIFF, PDF offset, DICOM preamble, empty, renamed executable, GIF |
| `storage.test.ts` | R4: key layout, `.part` + rename, containment guard, `open` on a missing key → `null` |
| `upload.test.ts` | US1 scenarios 1–10: each type, 20 MB boundary (413 at +1 byte), empty, unsupported, disguised, teeth rules, private flag by role, receptionist response, inactive/deceased patients, encounter link rules, rollback when the insert fails (no stray file) |
| `read.test.ts` | US2: list order/pagination/filters (category, encounter, tooth, archived), detail, download bytes identical, Arabic file name header, inline only for JPEG/PNG/PDF, missing file → 404 + log |
| `privacy.test.ts` | R6/SC-004: private hidden from assistant in list, total, detail, download, timeline, tooth filter; visible to provider, owner, admin |
| `update.test.ts` | US3 1–3: metadata edit, category ↔ teeth coupling, privacy flag rules, archived → 409, mass-assignment ignored |
| `archive.test.ts` | US3 4–8: uploader vs other doctor vs admin, archive twice, restore, restore non-archived, receptionist refused |
| `timeline.test.ts` | US5: items, privacy, archived excluded, type hidden without `documents:read` |
| `audit.test.ts` (or `tests/audit/*` additions) | create, update diff, archive diff, restore diff, read on `GET /:id` and on `/download` |

Plus: `tests/rbac/matrix.test.ts` (+7 routes, array permissions, per-role fixtures), `tests/architecture/
auth-matrix.test.ts` contract list (+7 routes), `tests/audit` resolver cases for `readSubs`/`softDelete`,
`tests/locales` parity.

**Client** (Vitest + RTL): `ui/FilePicker.test.tsx`; `components/documents/{PatientDocumentsSection,
DocumentUploadDialog,DocumentViewer,DocumentEditDialog,TeethPicker,EncounterDocumentsCard,
ToothDocumentsCard}.test.tsx`; `api/documents.test.ts` (FormData, blob error parsing); page tests extended
(`PatientProfile` section + timeline item, `Encounter` card); gallery and locale parity tests.
