# UI Contract: Patient Documents (012)

Client-side surfaces, what each role sees, and the component props that other features rely on.
Visibility here is cosmetic — the API enforces everything ([endpoints.md](./endpoints.md)). All text via
`t()` in `en` and `ar`; only `components/ui` primitives (constitution IV).

## Permission helpers (`components/documents/documents.ts`)

| Helper | Rule |
|---|---|
| `canRead` | `can('documents','read')` |
| `canUpload` | `can('documents','upload')` |
| `canEdit` | `canRead && canUpload` |
| `canSeePrivate(user)` | `user.is_provider \|\| roles ∋ owner \| admin` |
| `canArchive(user, doc)` | `canEdit && (doc.uploaded_by === user.id \|\| roles ∋ owner \| admin)` |
| `isPreviewable(mime)` | `image/jpeg`, `image/png`, `application/pdf` |
| `TOOTH_CATEGORIES` | `['xray', 'photo']` |

## Surfaces

| Surface | Where | Readers (`canRead`) | Upload-only (receptionist) | No access (accountant) |
|---|---|---|---|---|
| `PatientDocumentsSection` | Patient profile, after *Treatment plans* | list, filters (category, *Show archived*), pagination, open viewer, *Upload* if `canUpload` | *Upload* button + note "You can upload documents but not view them" | hidden |
| `DocumentUploadDialog` | from the section, the encounter card, the tooth card | ✅ | ✅ (no *Private*) | — |
| `DocumentViewer` | from lists, timeline item, tooth card, encounter card | preview (JPEG/PNG/PDF) or download notice (TIFF/DICOM), details, *Download*, *Edit* (`canEdit`), *Archive*/*Restore* (`canArchive`) | — | — |
| `EncounterDocumentsCard` | Encounter page, beside the plans card | visit's documents (non-archived) | *Upload* only (if the visit is not cancelled) | hidden |
| `ToothDocumentsCard` | Dental chart, one tooth selected | tagged X-rays/photos, *Upload X-ray or photo* if `canUpload` | *Upload X-ray or photo* only (a custom role with dental-chart read — receptionists cannot open the chart) | hidden |
| Timeline item `document` | Patient profile timeline | category badge, title, opens viewer | not returned by the API | not returned |

## `FilePicker` (new primitive, `components/ui/FilePicker.tsx`)

```text
props: {
  name: string; label?: string; hint?: string; error?: string;
  accept?: string;                // e.g. ".jpg,.jpeg,.png,.pdf,.tif,.tiff,.dcm,image/jpeg,…"
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}
```

Visually hidden `<input type="file">` + `Button` ("Choose files") + a drop zone (`onDragOver`/`onDrop`,
keyboard-reachable through the button). Wraps `FormField` for label/hint/error like `Input`. Listed in
`pages/dev/Gallery.tsx`; tested in `test/ui/FilePicker.test.tsx`.

## `DocumentUploadDialog`

```text
props: {
  open: boolean; onClose: () => void; onUploaded: (docs: DocumentDto[]) => void;
  patientId: string;
  encounterId?: string;            // pre-linked (encounter card); hides the visit picker
  defaultCategory?: DocumentCategory;
  defaultTeeth?: number[];         // tooth card
  labelMode?: LabelMode;           // tooth labels in the chart's notation
}
```

- Files: `FilePicker` (multiple), up to **20**; each row shows name, size, an optional *Title* input,
  progress, and after the run a result (✓ or the translated error). Client pre-check: > 20 MB or an
  extension outside `.jpg .jpeg .png .pdf .tif .tiff .dcm` is marked failed before sending.
- Shared details: *Category* (required, `Select`), *Description* (`Textarea`), *Teeth* (`TeethPicker`,
  only when the category is X-ray or photo), *Visit* (`Select` of the patient's non-cancelled encounters —
  hidden when `encounterId` is given or the user cannot read encounters), *Private* (`Checkbox`, only when
  `canSeePrivate`).
- Submit uploads one request per file, two at a time; *Retry failed* re-sends only failed rows; *Done*
  closes and calls `onUploaded` with the successes.

## `DocumentViewer`

```text
props: { documentId: string | null; onClose: () => void; onChanged?: (doc: DocumentDto) => void; labelMode?: LabelMode }
```

Loads `GET /documents/:id` then `GET /documents/:id/download?inline=true` as a blob for previewable
types; object URL revoked on close. Details: category, title/file name, type, size, uploaded (date, by),
visit link, teeth (label mode), private and archived markers. Actions per the helpers above; archive asks
for confirmation.

## `TeethPicker`

```text
props: { value: number[]; onChange: (teeth: number[]) => void; labelMode?: LabelMode; name: string; label?: string }
```

Four quadrant rows of toggle `Button`s (`aria-pressed`) for permanent teeth 1–32 in chart order, plus a
*Deciduous* toggle revealing 51–85 (FDI numbering, A–T labels in Universal mode); labels from
`components/dental/teeth.ts#toothLabel`. Never mirrored in RTL (`dir="ltr"` on the grid).

## `ToothDocumentsCard` / `EncounterDocumentsCard`

```text
ToothDocumentsCard:     { patientId: string; toothNumber: number; labelMode: LabelMode }
EncounterDocumentsCard: { patientId: string; encounterId: string; encounterStatus: EncounterStatus }
```

Both call `GET /patients/:patientId/documents` with `tooth` / `encounter_id`, list newest first, and open
the `DocumentViewer`. The tooth card offers *Upload X-ray or photo* (category `xray`, `defaultTeeth:
[toothNumber]`); the encounter card offers *Upload* (pre-linked) unless the visit is cancelled.
