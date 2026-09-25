# Tasks: Patient Documents

**Input**: `/specs/012-documents/`: [spec.md](./spec.md), [plan.md](./plan.md),
[research.md](./research.md) (R1–R18), [data-model.md](./data-model.md),
[contracts/endpoints.md](./contracts/endpoints.md), [contracts/ui.md](./contracts/ui.md),
[quickstart.md](./quickstart.md)

**Tests**: required. Constitution IX gates the feature: acceptance scenarios and edge cases as tests, the
active ↔ archived state machine in both directions with every refused edge. SC-002/SC-003/SC-004/SC-005/
SC-006/SC-007 are checked by server tests, and SC-007's bilingual half by the locale parity guards.

**Format**: `- [ ] TID [P?] [Story?] description with file path`. `[P]` = different files, no unfinished dependency.

---

## Phase 1: Setup (shared infrastructure)

- [X] T001 Mark the Phase 3 item "Document upload" in `phases.md` as in progress for `012-documents` (replace the "specified and planned" note), before any code change (constitution II)
- [X] T002 Add `multer@^2` to `dependencies` and `@types/multer` to `devDependencies` in `server/package.json` (`cd server; npm install multer@^2; npm install -D @types/multer`) — the only new runtime dependency (plan Complexity Tracking, research R2)
- [X] T003 Add to `server/src/config/env.ts` (research R4, MVP Appendix B), with doc comments:
  - `UPLOAD_DIR`: `path.resolve(optional('UPLOAD_DIR', './uploads'))` (absolute, resolved against the working directory);
  - `MAX_FILE_SIZE`: `parseInt(optional('MAX_FILE_SIZE', '20971520'), 10)` (20 MiB, shown as "20 MB");
  - `STORAGE_DRIVER`: `optional('STORAGE_DRIVER', 'local')` — throw at import when it is not `local` (the only driver).
  Add the three keys to `server/.env.example` if the file exists.
- [X] T004 Point tests at a throw-away upload root:
  - `server/tests/setup/env.ts`: set `process.env.UPLOAD_DIR = path.join(os.tmpdir(), 'clinic-system-test-uploads')` when not already set;
  - `server/tests/setup/global-setup.ts`: `fs.rmSync(<that dir>, { recursive: true, force: true })` then `mkdirSync` at the start of every run.
- [X] T005 Add to `server/prisma/schema.prisma`, per [data-model.md](./data-model.md):
  - **Enum** `DocumentCategory` (`xray|lab_report|prescription|consent_form|photo|scan|other`) under `/// Spec §16 Module 12 — Document.category`.
  - **Model** `Document` (`@@map("documents")`): `id` uuid PK; `branch_id`, `patient_id` uuid; `encounter_id` uuid?; `uploaded_by` uuid; `file_name` `@db.VarChar(255)`; `file_path` `@db.VarChar(500)`; `file_size` Int; `mime_type` `@db.VarChar(100)`; `category DocumentCategory`; `title` `@db.VarChar(255)`?; `description` `@db.Text`?; `tooth_numbers Int[] @default([])`; `is_private Boolean @default(false)`; `archived_at DateTime?`; `archived_by` uuid?; `created_at @default(now())`; `updated_at @updatedAt`.
  - Relations: `branch`, `patient`, `encounter?`, `uploader` (`@relation("DocumentUploadedBy")`), `archiver?` (`@relation("DocumentArchivedBy")`); back-relations `Branch.documents`, `Patient.documents`, `Encounter.documents`, `User.documents_uploaded`, `User.documents_archived`.
  - Indexes (§19 v1.4): `@@index([patient_id, created_at])`, `@@index([encounter_id])`.
- [X] T006 Create and apply the migration: `cd server; npm run prisma:migrate -- --name documents` (never `db push`). Check `server/prisma/migrations/<ts>_documents/migration.sql` holds the enum, the table, the 5 foreign keys and both indexes.
- [X] T007 [P] Add the server keys from [contracts/endpoints.md § Translation keys](./contracts/endpoints.md#translation-keys) to `server/src/config/locales/en/translation.json` and `…/ar/translation.json` in lockstep:
  - 14 `errors.document_*` keys (`errors.document_too_large` takes `{{max_mb}}`);
  - `messages.document_{uploaded,updated,archived,restored}`;
  - `fields.{file,category,title,description,tooth_numbers,encounter_id,is_private,patient_id}` (reuse any that already exist);
  - `timeline.document` (`"Document uploaded: {{title}}"` / Arabic twin).
- [X] T008 [P] Add the client keys to `client/public/locales/en/translation.json` and `…/ar/translation.json` in lockstep (research R17):
  - `documents.*`: section title, empty states, upload-only note, filters, *Show archived*, categories (`documents.categories.<value>` for all 7), columns, file-type notes (`not_previewable`), viewer labels, actions (upload, download, edit, archive, restore, retry failed, done), confirmations, per-file results, private/archived markers, client pre-check errors (too large, unsupported extension, max 20 files);
  - `ui.file_picker.{choose,drop_here,selected}`;
  - `timeline.document`, `patient_profile.type_document`;
  - `encounter.documents.{title,empty,upload}`;
  - `dental.tooth_documents.{title,empty,upload}`.

---

## Phase 2: Foundational (blocks every user story)

- [X] T009 [P] Create `server/src/shared/file-signature.ts` (research R3): `export type DetectedFile = { mime: 'image/jpeg'|'image/png'|'application/pdf'|'image/tiff'|'application/dicom'; ext: '.jpg'|'.png'|'.pdf'|'.tif'|'.dcm' }` and `detectFileType(buf: Buffer): DetectedFile | null`:
  - JPEG `FF D8 FF` at 0;
  - PNG `89 50 4E 47 0D 0A 1A 0A` at 0;
  - PDF `%PDF-` within the first 1024 bytes;
  - TIFF `49 49 2A 00` / `4D 4D 00 2A` / BigTIFF `49 49 2B 00` / `4D 4D 00 2B` at 0;
  - DICOM `DICM` at byte 128;
  - anything else, or an empty buffer, → `null`.
  Also export `PREVIEWABLE_MIME = ['image/jpeg','image/png','application/pdf']`.
- [X] T010 [P] Write `server/tests/documents/signature.test.ts`: one case per signature (incl. both TIFF byte orders, BigTIFF, PDF header at offset 0 and at offset 512, DICOM with a 128-byte preamble). `null` for: an empty buffer, a PDF header beyond 1024 bytes, `DICM` at the wrong offset, a GIF (`GIF89a`), a ZIP/DOCX (`PK\x03\x04`), a Windows executable (`MZ`).
- [X] T011 [P] Create `server/src/shared/storage.ts` (research R4):
  - interface `FileStorage { put(key: string, data: Buffer, contentType: string): Promise<void>; open(key: string): Promise<{ stream: Readable; size: number } | null>; remove(key: string): Promise<void> }`;
  - `class LocalFileStorage implements FileStorage` rooted at a directory: `put` does `mkdir -p` + write `<path>.part` + `rename`, and on any write/rename failure deletes the `.part` file (ignoring ENOENT) and rethrows; `open` returns `null` on ENOENT; `remove` ignores ENOENT; every resolved path must stay inside the root (else throw);
  - `documentKey({ organizationId, patientId, documentId, ext, date })` → `` `${organizationId}/${patientId}/${yyyy}/${documentId}${ext}` `` (UTC year);
  - `storage()` returns a singleton `LocalFileStorage(env.UPLOAD_DIR)`, with `setStorage(s)` for tests.
- [X] T012 [P] Write `server/tests/documents/storage.test.ts`: key layout and UTC year boundary; `put` then `open` round-trips identical bytes and size; no `.part` file remains; `open` of a missing key → `null`; a key containing `..` is rejected; `remove` of a missing key resolves; a `put` whose write fails (e.g. `fs.promises.writeFile` mocked to reject) leaves no `.part` file and no final file.
- [X] T013 [P] Add `fileResponse(res, { stream, size, mimeType, fileName, inline })` to `server/src/utils/response.ts` (research R10). It sets:
  - `Content-Type`, `Content-Length`;
  - `Content-Disposition`: `inline` only when `inline && PREVIEWABLE_MIME.includes(mimeType)`, else `attachment`, with an ASCII fallback `filename="…"` (non-ASCII → `_`, quotes stripped) **and** `filename*=UTF-8''<encodeURIComponent(fileName)>`;
  - `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `Content-Security-Policy: sandbox`;
  - then pipes the stream; on a stream error it destroys the response and logs through `config/logger`.
  Keep `server/tests/architecture/envelope.test.ts` green (all `res.*` stays in this file).
- [X] T014 [P] Add `requirePermissions(...pairs: [resource: string, action: string][])` to `server/src/middleware/role.middleware.ts` (research R7): one `effectivePermissions` lookup; 401 `errors.account_inactive` / 403 `errors.forbidden` exactly like `requirePermission`; all pairs must be granted; `req.permission` = the first pair's resolved grant. Add cases to `server/tests/rbac/middleware.test.ts` (both held → next; one missing → 403; inactive → 401).
- [X] T015 Extend the audit resolver (research R9):
  - `server/src/modules/audit/audit.registry.ts`: `AuditedResource` gains `readSubs?: string[]` and `softDelete?: boolean`; `model` union gains `'document'`; append `{ route: 'documents', entityType: 'document', model: 'document', sensitiveRead: true, readSubs: ['download'], softDelete: true }`.
  - `server/src/modules/audit/audit.constants.ts` `resolveRoute`: `GET` with an id and a sub in `readSubs` (and `sensitiveRead`) → `read`; `DELETE` on a `softDelete` resource → `{ action: 'delete', …, needsBefore: true }`.
  - `server/src/middleware/audit.middleware.ts`: compute `changes` whenever the plan has a before-snapshot (`update`, or `delete` with `needsBefore`).
  - Add resolver cases to `server/tests/audit/middleware.test.ts`: `POST /documents/upload` → create; `GET /documents/:id` → read; `GET /documents/:id/download` → read; `PUT` → update; `POST /documents/:id/restore` → update; `DELETE` → delete with `needsBefore`; `GET /patients/:id/documents` → null. Update any `ENTITY_TYPES` expectation (e.g. `server/tests/dental/registry.test.ts`) for `document`.
- [X] T016 Extend the timeline seam (research R14):
  - `server/src/modules/patient/patient.timeline.ts`: `TimelineSource.load(patientId, organizationId, viewer?: TimelineViewer)` with `export interface TimelineViewer { id: string; permissions: Set<string> }`; `loadTimeline(…, permissions?, viewer?)` passes `viewer` to every source.
  - `server/src/modules/patient/patient.service.ts` `patientTimeline(…)`: accept and forward the viewer.
  - `server/src/modules/patient/patient.controller.ts` `getTimeline`: pass `{ id: currentUser(req).id, permissions: permissionSet }`.
  - Keep `server/tests/patients/timeline-duplicates.test.ts` and `server/tests/treatment-plans/timeline.test.ts` green (existing sources ignore the argument).
- [X] T017 Create the document module skeleton in `server/src/modules/document/`:
  - `document.constants.ts`: `DOCUMENT_CATEGORIES` (from `$Enums.DocumentCategory`), `TOOTH_CATEGORIES = ['xray','photo']`, `ARCHIVED_FILTERS = ['exclude','include','only']`, `MAX_TEETH = 52`, `MAX_TITLE = 255`, `MAX_DESCRIPTION = 5000`, `DTO_INCLUDE` (uploader/archiver name fields, encounter `id, encounter_number, encounter_date, status`).
  - `document.repository.ts` (the only Prisma user):
    - `privacyWhere(viewer)` → `{}` when `viewer.canSeePrivate`, else `{ is_private: false }`;
    - `findViewerUser(id, organization_id)` → `{ is_provider }`;
    - `findPatient(id, organization_id)` (any status, via `branch.organization_id`);
    - `findById(id, organization_id, viewer)` (scoped by `patient.branch.organization_id` **and** `privacyWhere`);
    - `create(data)`, `update(id, data)`.
  - `document.service.ts`:
    - `viewerOf(user: AuthUser): Promise<Viewer>` with `Viewer = { id, organization_id, branch_id, isApprover, canSeePrivate }`, `isApprover` from `permissionService.isApprover`, `canSeePrivate = is_provider || isApprover` (research R6);
    - `toDto(row)` producing [data-model.md → DocumentDto](./data-model.md#api-representation-documentdto) (column-named keys, `uploader`/`archiver`/`encounter` nested, `previewable`, **never** `file_path`).
  - `document.routes.ts`: export `documentRoutes` and `patientDocumentRoutes` (`Router({ mergeParams: true })`), both `.use(authenticate)`, import `./document.timeline` for its side effect (create an empty `document.timeline.ts` placeholder).
  - `server/src/app.ts`: mount `app.use('/api/v1/patients/:patientId/documents', patientDocumentRoutes)` **before** `/api/v1/patients`, and `app.use('/api/v1/documents', documentRoutes)`.
- [X] T018 [P] Create `server/src/modules/document/document.upload.ts` (research R2): `uploadSingle` = `multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_FILE_SIZE, files: 1, fields: 20, fieldSize: 64 * 1024 } }).single('file')`, wrapped so `MulterError`s become `AppError`s:
  - `LIMIT_FILE_SIZE` → 413 `errors.document_too_large` with params `{ max_mb: Math.round(env.MAX_FILE_SIZE / 1048576) }`;
  - `LIMIT_FILE_COUNT` / `LIMIT_UNEXPECTED_FILE` → 400 `errors.document_single_file`;
  - other limits → 400 `errors.validation_error`.
- [X] T019 [P] Create `client/src/api/documents.ts` (research R16):
  - types `DocumentCategory`, `DOCUMENT_CATEGORIES`, `DocumentDto` (per data-model), `DocumentList = { items, total, skip, take }`, `ListParams = { category?, encounter_id?, tooth?, archived?: 'exclude'|'include'|'only', skip?, take? }`;
  - `list(patientId, params)`, `get(id)`, `upload(form: FormData, onProgress?: (fraction: number) => void)` (axios `onUploadProgress`), `update(id, body)`, `archive(id)` (`DELETE`), `restore(id)`, `fetchFile(id, { inline })` (`responseType: 'blob'`, returns `Blob`).
- [X] T020 [P] In `client/src/api/client.ts` error path: when `error.response.data` is a `Blob` of type `application/json`, read it (`await blob.text()`), parse the envelope, and build the `ApiError` from it (message + field errors). Add cases to `client/src/test/api/client.test.ts`.
- [X] T021 [P] Create the primitive `client/src/components/ui/FilePicker.tsx` per [contracts/ui.md § FilePicker](./contracts/ui.md#filepicker-new-primitive-componentsuifilepickertsx):
  - props `name, label?, hint?, error?, accept?, multiple?, disabled?, onFiles(files: File[])`;
  - a visually hidden `<input type="file">` opened by a `Button` (`t('ui.file_picker.choose')`);
  - a drop zone with `onDragOver`/`onDrop` (`t('ui.file_picker.drop_here')`), token utilities only (`border-dashed border-border rounded-md p-ds-5`);
  - wrapped in `FormField`; the input is reset after each pick so the same file can be chosen again.
  Export it from `client/src/components/ui/index.ts`, add a section to `client/src/pages/dev/Gallery.tsx` (keeps `test/gallery.test.tsx` green), and write `client/src/test/ui/FilePicker.test.tsx` (button click forwards to the input; `onFiles` receives the chosen files; drop delivers files; `error` renders with `aria-invalid`; `disabled` blocks both).
- [X] T022 [P] Create `client/src/components/documents/documents.ts` per [contracts/ui.md § Permission helpers](./contracts/ui.md#permission-helpers-componentsdocumentsdocumentsts):
  - `TOOTH_CATEGORIES`, `isPreviewable(mime)`, `canSeePrivate(user)`, `canArchive(user, doc, can)`;
  - `formatSize(bytes, locale)` (`Intl.NumberFormat`, KB/MB);
  - `ACCEPT` (`.jpg,.jpeg,.png,.pdf,.tif,.tiff,.dcm` + MIME types), `MAX_FILES = 20`, `MAX_BYTES = 20 * 1024 * 1024`;
  - `precheck(file)` → `null | 'too_large' | 'unsupported'`.
  Write `client/src/test/components/documents/documents.test.ts`.

**Checkpoint**: schema migrated; signature, storage, file response, permission and audit seams tested; the
module is mounted with no routes yet.

---

## Phase 3: User Story 1 — upload a document to a patient's record (P1) 🎯 MVP

**Goal**: staff upload one file or a set of files (JPEG/PNG/PDF/DICOM/TIFF, ≤ 20 MB, checked by content)
with a category, optional title/description, teeth for X-rays/photos and — for providers and admins —
a private flag. Receptionists upload without read access.

**Independent Test**: [spec US1 Independent Test](./spec.md#user-story-1---upload-a-document-to-a-patients-record-priority-p1).
Upload a JPEG X-ray tagged 13–15, a PDF and a DICOM file; try a 25 MB file, a Word file and a renamed
executable; upload a consent form as the receptionist.

### Tests (write first, expect red)

- [X] T023 [P] [US1] Create `server/tests/documents/fixtures.ts`:
  - minimal valid buffers `jpeg()`, `png()`, `pdf()`, `tiff()`, `dicom()` (128-byte preamble + `DICM` + a few bytes), plus `gif()`, `exe()`, `empty()`, `big(bytes)`;
  - `seedDocumentsContext()`: `seedOrgBranchAdmin` + active, inactive and deceased patients + users per role (doctor flagged provider, assistant not provider) with tokens;
  - `uploadAs(token, fields, file: { buffer, name })` building the multipart request with Supertest `.field()` / `.attach()`.
- [X] T024 [US1] Write `server/tests/documents/upload.test.ts` covering spec US1 scenarios 1–7 and 10 and the upload edge cases (the visit clause of US1 scenario 8 is covered by T051):
  - 201 + DocumentDto per supported type, with `mime_type` = detected type, `file_name` = original name, `branch_id` = uploader's branch, `uploaded_by` = caller, `archived_at: null`;
  - stored file exists at `{UPLOAD_DIR}/{org}/{patient}/{yyyy}/{id}{ext}` and is byte-identical;
  - exactly `MAX_FILE_SIZE` bytes accepted, `+1` → 413 `errors.document_too_large`; empty → 400 `errors.document_empty`; GIF, DOCX and a renamed `.exe` (`scan.jpg`) → 400 `errors.document_type_unsupported`; after every refusal (413/400) the `UPLOAD_DIR` tree holds no new file and no row exists (SC-002);
  - no file → 400 with field `file`; two file parts → 400 `errors.document_single_file`;
  - teeth `2,3,4` on `xray` and `photo` stored sorted/unique (also as repeated fields); tooth `55` accepted; `33`/`0`/`90` → 400 `tooth_numbers`; teeth on `lab_report` → 400 `errors.document_teeth_not_allowed`;
  - `is_private=true` by a provider doctor and by the owner → stored private; by the assistant and the receptionist → 403 `errors.document_private_forbidden`;
  - receptionist upload → 201 with the submitted details; accountant → 403 before the body is read;
  - inactive and deceased patients → 201; a patient of another organisation → 404 `errors.patient_not_found`;
  - `file_name` with folder parts (`C:\\scans\\x.jpg`, `../x.jpg`) keeps only `x.jpg`; an Arabic file name is kept;
  - with the repository `create` mocked to throw, no row **and** no file remain (FR-006);
  - `title` > 255 / `description` > 5000 chars → 400 on the field.
- [X] T025 [P] [US1] Write `client/src/test/components/documents/TeethPicker.test.tsx`: renders 32 permanent toggles in chart order; toggling calls `onChange` with a sorted, unique list; the deciduous toggle reveals 51–85; labels follow `labelMode` (Universal `14` ↔ FDI `24`); `aria-pressed` reflects the value.
- [X] T026 [P] [US1] Write `client/src/test/components/documents/DocumentUploadDialog.test.tsx` (mock `api/documents`):
  - selecting 3 files calls `upload` once per file with the shared category, description, teeth and private values plus each file's own title;
  - per-file progress and ✓/error rows (a rejected file shows the translated API message);
  - *Retry failed* re-sends only failed files;
  - more than 20 files → error, nothing sent; a > 20 MB or `.docx` file is marked failed without a request;
  - the teeth picker only shows for X-ray/photo;
  - *Private* only when `canSeePrivate`; `onUploaded` receives the successes;
  - linking the current visit is tested in T052 once US4 adds the visit picker.

### Implementation

- [X] T027 [US1] Add `validateUpload` to `server/src/modules/document/document.validator.ts` (research R11):
  - `patient_id` `uuidBody` required; `category` `enumIn(DOCUMENT_CATEGORIES, optional=false)`;
  - `title` `optionalString(…, 255)`, `description` `optionalString(…, 5000)`;
  - `is_private` optional boolean (accepts `'true'`/`'false'`, `.toBoolean()`);
  - `tooth_numbers` optional — sanitise a repeated field or one comma-separated string to a sorted, unique `number[]`; each `isValidToothNumber` (`shared/teeth.ts`) else `validation.invalid_value`; at most 52;
  - a custom check on `req.file` → field `file`, `errors.document_file_required`;
  - messages as translation keys only (architecture test).
  Leave `encounter_id` for US4.
- [X] T028 [US1] Implement `upload(input, file, viewer)` in `server/src/modules/document/document.service.ts` (research R3, R5, R6, R11, R13):
  1. `findPatient` in the viewer's organisation (any status) else 404 `errors.patient_not_found`;
  2. teeth only when `category ∈ TOOTH_CATEGORIES` else `validationError([{ field: 'tooth_numbers', key: 'errors.document_teeth_not_allowed' }])`;
  3. `is_private === true && !viewer.canSeePrivate` → 403 `errors.document_private_forbidden`;
  4. `file.size === 0` → 400 `errors.document_empty`; `detectFileType(file.buffer)` null → 400 `errors.document_type_unsupported`;
  5. `id = randomUUID()`, key via `documentKey` (organisation from the patient's branch);
  6. `storage().put(key, buffer, mime)`;
  7. `repository.create({ id, branch_id: viewer.branch_id, patient_id, uploaded_by: viewer.id, file_name: basename (split on `/` and `\`, truncated to 255), file_path: key, file_size, mime_type: detected, category, title, description, tooth_numbers, is_private })`; on error `storage().remove(key)` (log failures) and rethrow;
  8. return `toDto`.
- [X] T029 [US1] Add `upload` to `server/src/modules/document/document.controller.ts` (builds the viewer with `viewerOf(currentUser(req))`, `pick`s the allowed fields, answers `createdResponse(res, dto, 'messages.document_uploaded')`) and the route `documentRoutes.post('/upload', requirePermission('documents','upload'), uploadSingle, validateUpload, validateRequest, c.upload)` in `document.routes.ts`.
- [X] T030 [P] [US1] Create `client/src/components/documents/TeethPicker.tsx` per [contracts/ui.md § TeethPicker](./contracts/ui.md#teethpicker):
  - toggle `Button`s (`aria-pressed`) in four quadrant rows, permanent 1–32 in chart order;
  - a *Deciduous* toggle revealing 51–85;
  - labels from `components/dental/teeth.ts#toothLabel(labelMode)`;
  - grid `dir="ltr"`.
- [X] T031 [US1] Create `client/src/components/documents/DocumentUploadDialog.tsx` per [contracts/ui.md § DocumentUploadDialog](./contracts/ui.md#documentuploaddialog):
  - `Modal` `lg` with `FilePicker multiple accept={ACCEPT}`; rows with name, size, optional *Title* `Input`, progress bar (token classes) and result;
  - shared *Category* `Select` (required), *Description* `Textarea`, `TeethPicker` only for X-ray/photo, *Private* `Checkbox` only when `canSeePrivate(user)`;
  - `precheck` and max 20 files; a queue sending **one `documentsApi.upload` per file, two at a time**, building `FormData` (`file`, `patient_id`, `category`, `title?`, `description?`, repeated `tooth_numbers`, `is_private`);
  - *Retry failed*, *Done* → `onUploaded(successes)`; all text via `t()`.
- [X] T032 [US1] Create `client/src/components/documents/PatientDocumentsSection.tsx`, first slice: a `DetailCard` titled `documents.title` with an *Upload* `Button` when `can('documents','upload')` opening `DocumentUploadDialog`; when the user can upload but not read, an `Alert`/text note `documents.upload_only_note` (the list arrives in US2). Render it in `client/src/pages/PatientProfile.tsx` after the treatment-plans section when `can('documents','read') || can('documents','upload')`.

**Checkpoint**: US1 green — uploads work end to end from the profile, including multi-file and receptionist uploads.

---

## Phase 4: User Story 2 — view and download a patient's documents (P1)

**Goal**: readers list, filter, preview (JPEG/PNG/PDF) and download (all types) a patient's documents;
private documents exist only for providers and Owners/Admins; every view and download is audited.

**Independent Test**: [spec US2 Independent Test](./spec.md#user-story-2---view-and-download-a-patients-documents-priority-p1).

### Tests (write first, expect red)

- [X] T033 [P] [US2] Write `server/tests/documents/read.test.ts`:
  - list newest first with `{ items, total, skip, take }`, default `take` 20, `take` > 100 → 400;
  - `category` filter; archived excluded by default (seed an archived row directly);
  - a patient of another organisation → 404; documents uploaded at a second branch of the same organisation are listed (FR-013);
  - `GET /documents/:id` → DocumentDto without `file_path`;
  - `/download` returns byte-identical content with `Content-Type`, `Content-Length`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `Content-Security-Policy: sandbox`;
  - `Content-Disposition` is `attachment` by default, `inline` with `?inline=true` for JPEG/PNG/PDF only (still `attachment` for TIFF/DICOM), and carries `filename*=UTF-8''…` for an Arabic name;
  - a deleted stored file → 404 `errors.document_file_unavailable` (spy on the logger: one `error` entry with the id);
  - the receptionist and the accountant → 403 on list, detail and download.
- [X] T034 [P] [US2] Write `server/tests/documents/privacy.test.ts` (SC-004):
  - with one private and two public documents, the assistant's list shows 2 with `total: 2`; `GET /:id` and `/download` of the private one → 404 `errors.document_not_found`;
  - the provider doctor, the owner and the admin see 3 (`total: 3`);
  - a non-provider doctor (custom fixture: doctor role, `is_provider=false`) sees 2.
- [X] T035 [P] [US2] Write `client/src/test/components/documents/DocumentViewer.test.tsx` (mock `api/documents`, stub `URL.createObjectURL`/`revokeObjectURL`):
  - JPEG → `<img>` with the object URL; PDF → `<iframe>`; TIFF/DICOM → `documents.not_previewable` + *Download*;
  - details (category, size, uploader, teeth in label mode, private/archived badges);
  - *Download* fetches the blob and clicks a temporary anchor with `download=file_name`;
  - the object URL is revoked on close; a failed blob fetch shows the translated error.
- [X] T036 [P] [US2] Write `client/src/test/components/documents/PatientDocumentsSection.test.tsx`: readers see the list (title fallback to file name, size, date, uploader, category badge, private badge), category filter and pagination call `list` with the right params, a row opens the viewer; upload-only users see no list and the note; users with neither grant see nothing.

### Implementation

- [X] T037 [US2] Add to `server/src/modules/document/document.repository.ts`:
  - `list(patient_id, filters, viewer, skip, take)` and `count(…)` sharing one `where` built from `patient_id`, `privacyWhere(viewer)`, `category?`, archived filter (`exclude` → `archived_at: null`, `only` → `not: null`, `include` → none), ordered `created_at desc`, including `DTO_INCLUDE`;
  - `findForDownload(id, organization_id, viewer)` returning `file_path`, `file_name`, `mime_type`, `file_size`.
- [X] T038 [US2] Add `validateList` (`category?` enum, `archived?` in `ARCHIVED_FILTERS`, `pagination()`, `patientId` param uuid) and `validateDocumentId` (`uuidParam('id')`; for download also `inline?` boolean) to `server/src/modules/document/document.validator.ts`.
- [X] T039 [US2] Add to `server/src/modules/document/document.service.ts`:
  - `listForPatient(patientId, query, viewer)` — patient in organisation else 404 `errors.patient_not_found`; `take` default 20; returns `{ items: dto[], total, skip, take }`;
  - `getOne(id, viewer)` → 404 `errors.document_not_found` when not found or not visible;
  - `openFile(id, viewer)` → `{ stream, size, mimeType, fileName }`; `storage().open(key)` null → `logger.error('document file unavailable', { id, key })` + 404 `errors.document_file_unavailable`.
- [X] T040 [US2] Add controllers `list`, `getOne`, `download` (`fileResponse(res, { …, inline: query.inline === true })`) in `server/src/modules/document/document.controller.ts` and routes in `document.routes.ts`:
  - `patientDocumentRoutes.get('/', requirePermission('documents','read'), validateList, validateRequest, c.list)`;
  - `documentRoutes.get('/:id', requirePermission('documents','read'), validateDocumentId, validateRequest, c.getOne)`;
  - `documentRoutes.get('/:id/download', requirePermission('documents','read'), validateDocumentId, validateRequest, c.download)`.
- [X] T041 [US2] Create `client/src/components/documents/DocumentViewer.tsx` per [contracts/ui.md § DocumentViewer](./contracts/ui.md#documentviewer):
  - `Modal` `lg`; loads `documentsApi.get(id)`, then for previewable types `fetchFile(id, { inline: true })` → object URL → `<img>` (JPEG/PNG, sized with layout utilities such as `max-h-[70vh] w-auto` — sizes are allowed, colours/radii/shadows stay tokens) or `<iframe title=…>` (PDF);
  - `DetailRow`s: category, title, file name (`dir="ltr"`), size, uploaded date/by, visit link, teeth (label mode), private/archived badges;
  - *Download* (blob → temporary `<a download>`); revoke URLs on close/unmount.
  (Edit/archive/restore actions arrive in US3.)
- [X] T042 [US2] Complete `client/src/components/documents/PatientDocumentsSection.tsx`:
  - for readers, a `Table` of `documentsApi.list(patientId, { category, skip, take: 20 })`, newest first, with columns category `Badge`, title/file name, type, size (`formatSize`), date, uploader, teeth, private `Badge`;
  - `FilterBar` with a category `Select`, `Pagination` with the total;
  - clicking a row opens `DocumentViewer`; refresh after uploads; `EmptyState` when empty.

**Checkpoint**: US1 + US2 = the minimum usable module (upload, list, preview, download, privacy, audit reads).

---

## Phase 5: User Story 3 — correct and archive documents (P2)

**Goal**: editors correct metadata; the uploader or an Owner/Admin archives and restores; archived
documents are read-only, hidden by default and still downloadable.

**Independent Test**: [spec US3 Independent Test](./spec.md#user-story-3---correct-and-archive-documents-priority-p2).

### Tests (write first, expect red)

- [X] T043 [P] [US3] Write `server/tests/documents/update.test.ts` (spec US3 1–3, 6):
  - `PUT` changes category/title/description/teeth and returns the DTO;
  - `title: null` clears; X-ray with teeth `[13,14]` → `photo` keeps the teeth, → `scan` clears them; `scan` + `tooth_numbers: [3]` → 400 `errors.document_teeth_not_allowed`;
  - `is_private` change by a provider/owner → stored; by the assistant → 403 `errors.document_private_forbidden`; the assistant sending `is_private: false` on a public document → 200;
  - keys `patient_id`, `file_name`, `mime_type`, `uploaded_by`, `archived_at` in the body are ignored;
  - `PUT` on an archived document → 409 `errors.document_archived`; the receptionist → 403;
  - `PUT` on a document of an inactive patient → 200 (FR-008a).
- [X] T044 [P] [US3] Write `server/tests/documents/archive.test.ts` — the active ↔ archived state machine (spec US3 4–8, data-model "State"):
  - the uploader archives → 200, `archived_at`/`archived_by` set, file still on disk, the default list excludes it, `archived=include`/`only` include it, `GET /:id` and `/download` still work;
  - archive again → 409 `errors.document_archived`;
  - a different doctor and the assistant (not uploaders) → 403 `errors.document_archive_forbidden`; the admin and the owner archive someone else's upload → 200;
  - restore by the uploader/admin → both columns `null`, back in the default list; restore of an active document → 409 `errors.document_not_archived`; restore by a non-uploader doctor → 403;
  - the receptionist (even as the uploader) → 403 `errors.forbidden` on archive and restore;
  - archive and restore on a document of a deceased patient → 200 (FR-008a).
- [X] T045 [P] [US3] Write `client/src/test/components/documents/DocumentEditDialog.test.tsx` and extend `DocumentViewer.test.tsx`:
  - *Edit* only when `canEdit`; *Archive* only for the uploader or owner/admin, with confirmation; *Restore* on archived documents;
  - *Edit* is hidden on archived documents;
  - the section's *Show archived* toggle calls `list` with `archived: 'include'` and shows the archived badge.

### Implementation

- [X] T046 [US3] Add `validateUpdate` to `server/src/modules/document/document.validator.ts`: `uuidParam('id')`; all optional — `category` enum, `title` (≤ 255, nullable), `description` (≤ 5000, nullable), `tooth_numbers` array of valid tooth numbers (≤ 52; `[]` allowed), `is_private` boolean.
- [X] T047 [US3] Add `update(id, body, viewer)`, `archive(id, viewer)` and `restore(id, viewer)` to `server/src/modules/document/document.service.ts` (research R6–R8, R11):
  - **update**: load visible document (404); archived → 409 `errors.document_archived`; `pick` allowed keys; resolve the resulting category — teeth sent with a non-tooth category → field error, category moved out of `TOOTH_CATEGORIES` without teeth sent → `tooth_numbers: []`; `is_private` differing from stored and `!viewer.canSeePrivate` → 403.
  - **archive**: visible (404); `uploaded_by !== viewer.id && !viewer.isApprover` → 403 `errors.document_archive_forbidden`; already archived → 409; set `archived_at: new Date(), archived_by: viewer.id`.
  - **restore**: same caller rule; not archived → 409 `errors.document_not_archived`; clear both.
  All return `toDto`.
- [X] T048 [US3] Add controllers and routes in `server/src/modules/document/document.{controller,routes}.ts`:
  - `documentRoutes.put('/:id', requirePermissions(['documents','read'],['documents','upload']), validateUpdate, validateRequest, c.update)` → `successResponse(…, 'messages.document_updated')`;
  - `documentRoutes.delete('/:id', requirePermissions(…), uuidParam('id'), validateRequest, c.archive)` → `'messages.document_archived'`;
  - `documentRoutes.post('/:id/restore', requirePermissions(…), uuidParam('id'), validateRequest, c.restore)` → `'messages.document_restored'`.
  Add `archived` filter support to `validateList`/`listForPatient` if not done in T037–T039.
- [X] T049 [US3] Create `client/src/components/documents/DocumentEditDialog.tsx`: `Modal` with *Category* `Select`, *Title* `Input`, *Description* `Textarea`, `TeethPicker` (X-ray/photo only; switching to another category clears it in the form), *Private* `Checkbox` (only `canSeePrivate`); field errors via `useFieldErrors`; `documentsApi.update`.
- [X] T050 [US3] Extend `client/src/components/documents/DocumentViewer.tsx` with actions per [contracts/ui.md](./contracts/ui.md#documentviewer): *Edit* (`canEdit && !archived` → `DocumentEditDialog`), *Archive* (`canArchive`, with a confirmation step inside the modal footer — never a browser dialog), *Restore* (`canArchive && archived`); toasts with the server message; `onChanged(doc)`. Add the *Show archived* `Toggle` to `PatientDocumentsSection.tsx` (`archived: 'include'`) and an *Archived* badge per row.

**Checkpoint**: US3 green — edits, archive and restore with the ownership rule; nothing is ever deleted.

---

## Phase 6: User Story 4 — attach documents during a visit (P2)

**Goal**: documents can be linked to a visit (same patient, not cancelled) at upload or later; the
encounter page lists and uploads the visit's documents.

**Independent Test**: [spec US4 Independent Test](./spec.md#user-story-4---attach-documents-during-a-visit-priority-p2).

### Tests (write first, expect red)

- [X] T051 [P] [US4] Write `server/tests/documents/encounter-link.test.ts`:
  - upload with `encounter_id` of an in-progress and of a completed encounter of the same patient → 201, the encounter row unchanged (`updated_at` equal);
  - another patient's encounter / another organisation's / unknown → 400 field `encounter_id` `errors.document_encounter_mismatch`; cancelled → `errors.document_encounter_cancelled`;
  - `PUT { encounter_id }` links, `{ encounter_id: null }` unlinks;
  - list `?encounter_id=` returns only that visit's documents; the DTO carries `encounter { id, encounter_number, encounter_date, status }`.
- [X] T052 [P] [US4] Write `client/src/test/components/documents/EncounterDocumentsCard.test.tsx` and extend `client/src/test/pages/Encounter.test.tsx`:
  - the card lists `list(patientId, { encounter_id })` results for readers;
  - *Upload* pre-links the visit (FormData carries `encounter_id`, no visit picker shown); no *Upload* on a cancelled visit;
  - hidden without documents grants.

### Implementation

- [X] T053 [US4] Server (research R12):
  - `document.repository.ts`: `findEncounter(id, organization_id)` (select `id, patient_id, status`, scoped by `branch.organization_id`);
  - `document.validator.ts`: `encounter_id` optional uuid on upload, nullable uuid on update, optional uuid filter on list;
  - `document.service.ts`: `assertEncounter(encounterId, patientId, organization_id)` — missing or other patient → `validationError([{ field: 'encounter_id', key: 'errors.document_encounter_mismatch' }])`, cancelled → `errors.document_encounter_cancelled` — used by `upload` and `update`; add `encounter_id` to the list `where`.
- [X] T054 [US4] Create `client/src/components/documents/EncounterDocumentsCard.tsx` per [contracts/ui.md](./contracts/ui.md#toothdocumentscard--encounterdocumentscard) and render it in `client/src/pages/Encounter.tsx` next to `EncounterPlansCard` when `can('documents','read') || can('documents','upload')`:
  - `Card` list for readers, rows opening `DocumentViewer`;
  - *Upload* (unless `status === 'cancelled'`) opening `DocumentUploadDialog` with `encounterId`.
  Add a *Visit* `Select` to `DocumentUploadDialog.tsx` and `DocumentEditDialog.tsx` (the patient's non-cancelled encounters from `api/encounters`, only when `can('encounters','read')` and no `encounterId` prop), and show the visit link in `DocumentViewer`.

**Checkpoint**: US4 green — §22 critical-path step 15 ("Doctor attaches X-ray document") works from the visit page.

---

## Phase 7: User Story 5 — documents on the patient timeline (P2)

**Goal**: each non-archived document the viewer may see appears on the unified timeline under its own
filterable type and opens the viewer.

**Independent Test**: [spec US5 Independent Test](./spec.md#user-story-5---documents-on-the-patient-timeline-priority-p2).

### Tests (write first, expect red)

- [X] T055 [P] [US5] Write `server/tests/documents/timeline.test.ts`:
  - `GET /patients/:id/timeline` lists `type: 'document'` items (date = `created_at`, `title_key: 'timeline.document'`, `title_params.title` = title or file name, `status` = category, `actor` = uploader, `ref.entity_type: 'document'`);
  - `types=document` filters to them; private items only for the provider doctor/owner/admin; archived items never;
  - the receptionist (patients read, no documents read) gets no document items and no `document` in `types`.
- [X] T056 [P] [US5] Extend `client/src/test/pages/PatientProfile.test.tsx`: a `document` timeline item renders its translated category badge and an *Open* action that opens `DocumentViewer` (mock `api/documents`); `patient_profile.type_document` appears in the type filter.

### Implementation

- [X] T057 [US5] Implement `server/src/modules/document/document.timeline.ts`: `registerTimelineSource({ type: 'document', permission: 'documents:read', load: async (patientId, organizationId, viewer) => … })`:
  - resolves `canSeePrivate` for `viewer.id` (same rule as `viewerOf`);
  - reads non-archived visible documents via a new `repository.findForTimeline(patientId, organizationId, privacy)`;
  - maps them per [contracts/endpoints.md § Changes to existing endpoints](./contracts/endpoints.md#changes-to-existing-endpoints).
- [X] T058 [US5] In `client/src/pages/PatientProfile.tsx`: for `item.type === 'document'` render an *Open* ghost `Button` that opens `DocumentViewer` with `item.ref.id`; make `statusLabel` translate `document` statuses with `documents.categories.<status>`; reload the timeline after uploads/edits/archives (`onChanged`/`onUploaded` from the section).

**Checkpoint**: US5 green — documents are part of the patient's story (§7, §16 rule 5).

---

## Phase 8: User Story 6 — X-rays and photos on the dental chart (P3)

**Goal**: selecting a tooth lists the X-rays and photos tagged with it (several teeth per document) and
offers an upload pre-tagged with that tooth.

**Independent Test**: [spec US6 Independent Test](./spec.md#user-story-6---x-rays-and-photos-on-the-dental-chart-priority-p3).

### Tests (write first, expect red)

- [X] T059 [P] [US6] Add to `server/tests/documents/read.test.ts` (or a new `tooth.test.ts`):
  - `?tooth=30` returns the X-ray tagged `[29,30,31]` and the photo tagged `[3,30]`, not the one tagged `[3]`, not archived ones;
  - the private one only for privileged viewers;
  - `?tooth=33` → 400.
- [X] T060 [P] [US6] Write `client/src/test/components/documents/ToothDocumentsCard.test.tsx` and extend `client/src/test/components/dental/DentalChartSection.test.tsx`:
  - with one tooth selected the card calls `list(patientId, { tooth })`, lists items with category badges, and opens the viewer;
  - *Upload X-ray or photo* opens the dialog with category `xray` and `defaultTeeth: [tooth]`;
  - the card is absent with several teeth selected or without documents grants;
  - labels follow the label mode.

### Implementation

- [X] T061 [US6] Server: add `tooth` to `validateList` (`query('tooth').optional().isInt().toInt()` + `isValidToothNumber`, else `validation.invalid_value`) and to the list `where` (`tooth_numbers: { has: tooth }`) in `server/src/modules/document/document.{validator,repository,service}.ts`.
- [X] T062 [US6] Create `client/src/components/documents/ToothDocumentsCard.tsx` and render it from `client/src/components/dental/DentalChartSection.tsx` under the `ToothPanel` when exactly one tooth is selected and `can('documents','read') || can('documents','upload')` (props `patientId`, `toothNumber`, `labelMode`). Readers get the list plus viewer; uploaders get *Upload X-ray or photo* → `DocumentUploadDialog` with `defaultCategory="xray"`, `defaultTeeth={[toothNumber]}` and `labelMode`. The dialogs stack over the encounter's chart modal like `ConditionDialog` (research R15).

**Checkpoint**: all six stories green.

---

## Phase 9: Polish & cross-cutting concerns

- [X] T063 Extend `server/tests/rbac/matrix.test.ts` with the **7** routes from [contracts/endpoints.md § RBAC replay additions](./contracts/endpoints.md#rbac-replay-additions-testsrbacmatrixtestts):
  - `GuardedRoute.permission` becomes `string | string[]` (all required) and `path` receives the role slug;
  - in `beforeAll`, create one shared public document (uploaded by the seeded admin) plus, per role, one active and one archived document uploaded by that role's user (`createUserWithRoles` returns `userId`), and write their files with `storage().put`;
  - upload is probed with a JSON body (allowed roles → 400, not 403);
  - expected cells: owner/admin/doctor/assistant pass everything; the receptionist passes only upload; the accountant is refused everywhere.
- [X] T064 [P] Add the 7 routes to the `CONTRACT` list of `server/tests/architecture/auth-matrix.test.ts` (anonymous → 401).
- [X] T065 [P] Write `server/tests/documents/audit.test.ts` (FR-022, SC-007), draining the audit queue:
  - upload → `create document`;
  - `PUT` → `update` with `title`/`tooth_numbers` before/after;
  - archive → `delete document` with `archived_at`/`archived_by` before/after;
  - restore → `update` with them cleared;
  - `GET /:id` and `/download` → `read document`;
  - no entry for the list;
  - no `file_path` in any `changes`.
- [X] T066 [P] Add a performance case to `server/tests/documents/read.test.ts` (SC-006): seed 200 documents for one patient; `GET /patients/:id/documents?take=100` answers within 2000 ms and `total` = 200.
- [X] T067 [P] Locale guards: `server/tests/locales/parity.test.ts` and `client/src/test/locales.test.ts` pass with the new keys (en/ar parity, no empty strings); add any new namespace to the client coverage list if the test enumerates namespaces.
- [X] T068 Run everything and fix until green:
  - server: `npm test`, `npm run lint`, `npm run build`;
  - client: `npm test`, `npm run lint`, `npm run build` (design-system, tokens, gallery and architecture guards included).
- [X] T069 Validate [quickstart.md](./quickstart.md) manual scenarios 1–13 against a dev database (`prisma:deploy` + `seed` + sample files). Record what the owner must test manually (SC-001 timings, SC-006 10 MB image preview in under 5 s on the clinic network, real DICOM/TIFF samples, Arabic file names in the browser's save dialog).
- [X] T070 Docs (constitution II, CLAUDE.md feature checklist):
  - tick `phases.md` "Document upload" honestly (⚠ note if anything is partial);
  - add the 012 row, verification results, manual checks and feature-log entry to `docs/status-report.md`, with known limitations: no DICOM viewer / TIFF preview, no orphan-file sweep (R5), no S3 driver yet (R4);
  - mark 012 implemented in `specs/README.md`;
  - update the `CLAUDE.md` project-structure block (new `document` module, `shared/{file-signature,storage}.ts`, `fileResponse`, `requirePermissions`, audit `readSubs`/`softDelete`, timeline viewer, `components/documents/`, `ui/FilePicker`, `api/documents.ts`, migration list, 28 models / 32 enums, `UPLOAD_DIR`/`MAX_FILE_SIZE`/`STORAGE_DRIVER`, `multer`);
  - set `spec.md` status to implemented.
- [X] T071 Commit in Conventional Commits groups:
  - `docs(012)` — spec, plan, tasks, MVP v1.4 amendment, phases (if not yet committed);
  - `feat(server)` — deps, env, schema/migration, shared file-signature/storage, response/middleware/audit seams;
  - `feat(server)` — the document module and timeline source;
  - `feat(client)` — `FilePicker`, API module, documents components, page integrations;
  - `test` and `docs` groups as needed.
  Then `git merge --no-ff 012-documents` into `master` and push both `master` and `012-documents` (CLAUDE.md: no pull requests).

---

## Dependencies & execution order

### Phase dependencies

- **Setup (Phase 1)**: T001 first; T002–T006 in order (deps → env → test env → schema → migration); T007/T008 in parallel with them.
- **Foundational (Phase 2)**: needs T002–T006. T009–T014, T018–T022 are independent `[P]`; T015 (audit) needs T005 (the `document` Prisma model); T016 is independent; T017 needs T005/T006 and T016 (it imports the timeline seam) and mounts the routers.
- **User stories (Phases 3–8)**: all need Phase 2.
  - **US1** needs nothing else.
  - **US2** can start after Phase 2, but its UI section extends US1's `PatientDocumentsSection` (T032).
  - **US3** needs US2's viewer (T041) for its UI; its server part only needs Phase 2.
  - **US4** needs US1's upload (T028, T031) and US3's update (T047, T049) to extend them.
  - **US5** needs US2's viewer (T041).
  - **US6** needs US1's dialog (T031) and US2's viewer (T041).
- **Polish (Phase 9)**: after the stories in scope.

### Within each story

Tests first (red) → repository/validator → service → controller/routes → client components → page
integration. Server and client halves of a story can proceed in parallel once the contract is fixed.

## Parallel opportunities

- **Phase 1**: T007 ∥ T008 ∥ T002–T006.
- **Phase 2**: T009 ∥ T011 ∥ T013 ∥ T014 ∥ T018 ∥ T019 ∥ T020 ∥ T021 ∥ T022; then T010 ∥ T012 (tests of T009/T011).
- **US1**: T023 ∥ T025 ∥ T026 (tests); T030 ∥ T027; server (T027–T029) ∥ client (T030–T032).
- **US2**: T033 ∥ T034 ∥ T035 ∥ T036; server T037–T040 ∥ client T041–T042.
- **US3**: T043 ∥ T044 ∥ T045; server T046–T048 ∥ client T049–T050.
- **US4–US6**: server and client halves in parallel; US5 and US6 are independent of each other.
- **Polish**: T064 ∥ T065 ∥ T066 ∥ T067 after T063.

### Parallel example: User Story 2

```text
Task: "Write server/tests/documents/read.test.ts"                     (T033)
Task: "Write server/tests/documents/privacy.test.ts"                  (T034)
Task: "Write client/src/test/components/documents/DocumentViewer.test.tsx" (T035)
Task: "Write client/src/test/components/documents/PatientDocumentsSection.test.tsx" (T036)
# then
Task: "Server list/detail/download (T037–T040)"   ∥   Task: "Client viewer + section list (T041–T042)"
```

## Implementation strategy

### MVP first

1. Phase 1 + Phase 2.
2. **US1 (upload)** + **US2 (view/download/privacy)** — together the minimum usable module (spec US2
   "Why this priority"). **Stop and validate** with quickstart scenarios 1–6.

### Incremental delivery

3. US3 (edit/archive/restore) → quickstart 7.
4. US4 (visit card) → quickstart 8 and the §22 critical path step 15.
5. US5 (timeline) → quickstart 9.
6. US6 (dental chart) → quickstart 10.
7. Phase 9 polish, docs, commit, merge.

Each story leaves the previous ones green; the 009/010/011 suites must stay green throughout (FR-024).
