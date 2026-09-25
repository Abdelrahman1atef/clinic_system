# API Contract: Patient Documents (012)

Base `/api/v1`, JWT on every route, standard envelope `{ status, message, data | error }`, messages via
`req.t()` — except the file body of `/download`, which is the raw file (research R10). Shapes:
[data-model.md → DocumentDto](../data-model.md#api-representation-documentdto). "Viewer may see" = the
document is not private, or the caller is a provider or an Owner/Admin (R6). Ids of another organisation,
and private documents the viewer may not see, → 404 `errors.document_not_found`.

**Audit (R9)**: upload = `create document`; `PUT` and `POST /:id/restore` = `update document` with a
before/after diff; `DELETE` = `delete document` (archive) with an `archived_at`/`archived_by` diff;
`GET /documents/:id` and `GET /documents/:id/download` = `read document` (sensitive read, §17). Lists are
not recorded.

## Upload

### `POST /documents/upload` — `documents:upload`

`Content-Type: multipart/form-data`, exactly one file part named `file` (≤ `MAX_FILE_SIZE`, default 20 MB)
and text fields:

| Field | Rule |
|---|---|
| `patient_id` | uuid, required; patient of the caller's organisation, any status (v1.4 rule 12) |
| `category` | required, `xray \| lab_report \| prescription \| consent_form \| photo \| scan \| other` |
| `title` | optional, ≤ 255 |
| `description` | optional, ≤ 5000 |
| `encounter_id` | optional uuid; same patient; not `cancelled` |
| `is_private` | optional `true`/`false`; `true` only for providers and Owners/Admins |
| `tooth_numbers` | optional; repeated field or one comma-separated value; valid §10 numbers; only with `xray`/`photo` |

→ 201 `messages.document_uploaded`, DocumentDto (`archived_at: null`, `tooth_numbers` sorted/unique,
`mime_type` = detected type, `file_name` = last path segment of the uploaded name).

Errors:

| Status | Key | When |
|---|---|---|
| 400 | `errors.validation_error` + field `file` → `errors.document_file_required` | no file part |
| 400 | `errors.document_single_file` | more than one file part, or a part not named `file` |
| 413 | `errors.document_too_large` (`{{max_mb}}`) | file larger than the limit (aborted while streaming) |
| 400 | `errors.document_empty` | zero-byte file |
| 400 | `errors.document_type_unsupported` | signature is not JPEG/PNG/PDF/TIFF/DICOM (whatever the name or declared type) |
| 400 | field `tooth_numbers` → `errors.document_teeth_not_allowed` / `validation.invalid_value` | teeth on another category / invalid tooth number |
| 400 | field `encounter_id` → `errors.document_encounter_mismatch` / `errors.document_encounter_cancelled` | other patient or unknown / cancelled encounter |
| 403 | `errors.document_private_forbidden` | `is_private=true` from a caller who is neither provider nor Owner/Admin |
| 403 | `errors.forbidden` | no `documents:upload` (before the body is read) |
| 404 | `errors.patient_not_found` | patient of another organisation / unknown |

No row and no stored file remain after any error (FR-006, R5).

## Read

### `GET /patients/:patientId/documents` — `documents:read`

Query: `category?` (enum), `encounter_id?` (uuid), `tooth?` (valid tooth number — X-rays and photos tagged
with it), `archived?` (`exclude` default \| `include` \| `only`), `skip?`, `take?` (≤ 100, default 20).
Newest first (`created_at desc`); the viewer's privacy filter applies to items **and** `total`.
→ 200 `{ items: DocumentDto[], total, skip, take }`. 404 `errors.patient_not_found` for a patient of
another organisation.

### `GET /documents/:id` — `documents:read`

→ 200 DocumentDto (archived documents included). Recorded as `read document`.

### `GET /documents/:id/download` — `documents:read`

Query: `inline?` (`true` → `Content-Disposition: inline` when `mime_type` is JPEG/PNG/PDF; ignored for
TIFF/DICOM). → 200 raw bytes, identical to the upload, headers:

```text
Content-Type: <mime_type>
Content-Length: <file_size>
Content-Disposition: attachment|inline; filename="<ascii fallback>"; filename*=UTF-8''<percent-encoded file_name>
X-Content-Type-Options: nosniff
Cache-Control: private, no-store
Content-Security-Policy: sandbox
```

Recorded as `read document`. Errors (JSON envelope): 404 `errors.document_not_found`; 404
`errors.document_file_unavailable` when the stored file is missing or unreadable (also logged at `error`
level with the document id and storage key).

## Change

### `PUT /documents/:id` — `documents:read` + `documents:upload`

JSON body, all optional: `category`, `title` (`null` clears), `description` (`null` clears),
`tooth_numbers` (`[]` clears), `encounter_id` (`null` unlinks), `is_private`. Other keys are ignored.
Rules: the resulting category must allow any teeth kept or sent (`xray`/`photo`); moving the category away
from `xray`/`photo` without sending `tooth_numbers` clears them; changing `is_private` needs a provider or
Owner/Admin. → 200 `messages.document_updated`, DocumentDto.
Errors: 404 `errors.document_not_found`; 409 `errors.document_archived`; 403
`errors.document_private_forbidden`; 400 field errors as for upload.

### `DELETE /documents/:id` — `documents:read` + `documents:upload` (archive)

Caller must be the uploader or an Owner/Admin. Sets `archived_at`/`archived_by`; the file stays.
→ 200 `messages.document_archived`, DocumentDto.
Errors: 404 `errors.document_not_found`; 403 `errors.document_archive_forbidden`; 409
`errors.document_archived` (already archived).

### `POST /documents/:id/restore` — `documents:read` + `documents:upload` (MVP v1.4)

Same caller rule as archive. Clears `archived_at`/`archived_by`. → 200 `messages.document_restored`,
DocumentDto. Errors: 404; 403 `errors.document_archive_forbidden`; 409 `errors.document_not_archived`.

## Changes to existing endpoints

| Endpoint | Change |
|---|---|
| `GET /patients/:id/timeline` | New type `document` for callers with `documents:read`: `{ id, type: 'document', date: created_at, title_key: 'timeline.document', title_params: { title }, status: <category>, actor: uploader, ref: { entity_type: 'document', id } }` — non-archived documents the viewer may see (R14). `types` lists `document` only for those callers. |

No other endpoint changes; the dental chart reads tagged documents through `GET /patients/:patientId/documents?tooth=N` (R15).

## Translation keys

Server (en + ar), under `server/src/config/locales/{en,ar}/translation.json`:

| Key | en |
|---|---|
| `errors.document_not_found` | Document not found |
| `errors.document_file_required` | Choose a file to upload |
| `errors.document_single_file` | Upload one file per request |
| `errors.document_too_large` | The file is larger than {{max_mb}} MB |
| `errors.document_empty` | The file is empty |
| `errors.document_type_unsupported` | Unsupported file type — use JPEG, PNG, PDF, TIFF or DICOM |
| `errors.document_teeth_not_allowed` | Teeth can only be tagged on X-rays and photos |
| `errors.document_encounter_mismatch` | The visit does not belong to this patient |
| `errors.document_encounter_cancelled` | Documents cannot be linked to a cancelled visit |
| `errors.document_private_forbidden` | Only providers and administrators can change a document's privacy |
| `errors.document_archive_forbidden` | Only the person who uploaded this document or an administrator can archive or restore it |
| `errors.document_archived` | This document is archived |
| `errors.document_not_archived` | This document is not archived |
| `errors.document_file_unavailable` | The file is unavailable — please contact an administrator |
| `messages.document_uploaded` / `_updated` / `_archived` / `_restored` | Document uploaded / updated / archived / restored |
| `fields.file`, `fields.category`, `fields.title`, `fields.description`, `fields.tooth_numbers`, `fields.encounter_id`, `fields.is_private`, `fields.patient_id` | field labels (reuse existing ones where present) |

## RBAC replay additions (`tests/rbac/matrix.test.ts`)

| Method | Path | Permission(s) |
|---|---|---|
| POST | `/documents/upload` (JSON body, no file → 400 for allowed roles) | `documents:upload` |
| GET | `/patients/:patientId/documents` | `documents:read` |
| GET | `/documents/:id` | `documents:read` |
| GET | `/documents/:id/download` | `documents:read` |
| PUT | `/documents/:id` | `documents:read` + `documents:upload` |
| POST | `/documents/:id/restore` (per-role archived fixture uploaded by that role) | `documents:read` + `documents:upload` |
| DELETE | `/documents/:id` (per-role fixture uploaded by that role) | `documents:read` + `documents:upload` |

Expected cells (§20 + v1.4 note): Owner, Admin, Doctor, Assistant pass everything; Receptionist passes only
upload; Accountant is refused everywhere. The seven routes are also added to the contract list of
`tests/architecture/auth-matrix.test.ts` (anonymous → 401).
