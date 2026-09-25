# Quickstart: Patient Documents (012)

Validation guide. Contracts: [endpoints](./contracts/endpoints.md), [UI](./contracts/ui.md); model:
[data-model.md](./data-model.md); decisions: [research.md](./research.md).

## Prerequisites

```powershell
docker compose up -d                       # postgres:15 (5433) + redis:7 (6379)
cd server; npm install; npm run prisma:deploy; npm run seed; npm run dev
cd client; npm run dev
```

- `npm install` pulls the new `multer` dependency (R2).
- Files land in `server/uploads/` (`UPLOAD_DIR`, git-ignored). Optional overrides in `server/.env`:
  `UPLOAD_DIR`, `MAX_FILE_SIZE` (default `20971520`), `STORAGE_DRIVER` (`local`).
- The seed owner `admin@clinic.com` is not a provider. Create users for the other roles under
  *Admin → Users* (a doctor flagged as provider, an assistant, a receptionist, an accountant).
- Sample files: a JPEG and a PNG photo, a PDF, a TIFF, a DICOM `.dcm` (any anonymised sample), a Word
  file, a file larger than 20 MB, and a `.exe` renamed to `scan.jpg`.

## Automated

```powershell
cd server; npm test -- tests/documents tests/rbac tests/audit tests/architecture tests/patients tests/locales
cd server; npm test                         # full suite — 009/010/011 stay green (FR-024)
cd server; npm run lint; npm run build
cd client; npm test; npm run lint; npm run build
```

Expected: all green. `tests/documents/*` cover US1–US6 scenarios and the edge cases (R18); the RBAC replay
covers the 7 new routes for 6 roles; `tests/architecture/*` confirm no raw `res.*` outside
`utils/response.ts` and 401 for anonymous callers on every new route.

## Manual scenarios

1. **Upload (US1)**: as the doctor, open a patient → *Documents → Upload*. Pick the JPEG, PDF and DICOM
   files together. Category *X-ray*, teeth 13–15, the current visit if any. Each row shows progress and ✓;
   three documents appear, newest first, each with its own file name.
2. **Refusals (US1 2–3)**: upload the 21 MB file, the Word file and the renamed `.exe` in one batch with a
   valid PNG → the PNG succeeds; the other three show "larger than 20 MB" / "Unsupported file type"; *Retry
   failed* re-sends only those. Nothing extra appears in the list or in `server/uploads/`.
3. **Teeth rules**: choose category *Lab report* — the teeth picker disappears. Via the API, send
   `tooth_numbers=3` with `category=lab_report` → 400 on `tooth_numbers`.
4. **Private (US1 5, US2 4)**: as the doctor, upload a private PDF. Sign in as the assistant: the list,
   total, timeline and tooth card do not show it; `GET /api/v1/documents/<id>` answers 404. As the
   assistant, the upload dialog has no *Private* option.
5. **Receptionist (US1 6)**: sign in as the receptionist; the profile shows *Upload* and a note but no list.
   Upload a consent form → confirmation with its name and category. `GET /patients/<id>/documents` → 403.
   The accountant sees no documents section at all.
6. **View and download (US2)**: open the JPEG and the PDF → previewed in the viewer; open the TIFF/DICOM →
   "cannot be previewed" with *Download*. Download the DICOM and compare checksums with the original
   (`Get-FileHash`) — identical. Upload a file with an Arabic name (e.g. `أشعة.jpg`) and download it — the
   saved name is Arabic.
7. **Edit and archive (US3)**: edit a document's title and teeth; change an X-ray to *Photo* (teeth kept)
   then to *Scan* (teeth cleared). As a second doctor (not the uploader) → no *Archive* action; the API
   answers 403. As the uploader → *Archive* (confirm): gone from the list and timeline, visible under
   *Show archived*, still downloadable, *Edit* disabled. *Restore* → back everywhere. As the admin, archive
   another user's upload → allowed.
8. **Visit (US4)**: open an in-progress encounter → *Documents* card → *Upload* (pre-linked). The document
   shows on the visit and in the profile list with a link to the visit. Complete the visit; linking a
   document to it still works. Try linking to a cancelled visit → refused.
9. **Timeline (US5)**: the patient timeline shows "Document uploaded" entries with a category badge;
   filter by *Documents*; clicking opens the viewer. As the receptionist, no document entries or filter.
10. **Dental chart (US6)**: in the profile's dental chart select tooth 14 → the tooth card lists the X-ray
    tagged 13–15 and the private one (as the doctor only). Switch the chart to FDI → tags read 11–13 style
    labels. *Upload X-ray or photo* opens the dialog with X-ray and tooth 14 pre-selected. Repeat inside the
    encounter's dental-chart modal.
11. **Patient status (Clarification Q5)**: mark a patient inactive (*delete*), then upload a lab report for
    them → accepted.
12. **Audit (FR-022)**: *Admin → Audit log*, entity *document*: create entries for uploads, update entries
    with before/after for the edit, archive and restore, and read entries for each view and download.
13. **Arabic**: switch to العربية — every label, category, result and error is Arabic; file names, sizes and
    tooth labels stay left-to-right; the teeth grid is not mirrored.

Record the outcome in `docs/status-report.md` (verified section, owner's manual checklist row, known
limitations: no DICOM viewer or TIFF preview, orphan-file sweep not implemented, S3 driver not yet written).
