# UI Contract: Clinical Findings (017)

## 1. Kit: `Combobox` (`client/src/components/ui/Combobox.tsx`, exported from `ui/index.ts`)

```ts
interface ComboboxProps<T> {
  name: string; label: string; labelHidden?: boolean; placeholder?: string;
  loadOptions: (query: string) => Promise<T[]>;   // debounced 250 ms; stale responses dropped
  getKey: (item: T) => string;
  renderOption: (item: T, active: boolean) => ReactNode;
  onSelect: (item: T) => void;                    // clears the query afterwards
  minChars?: number;                              // default 1; 0 = load on focus (most-used list)
  footer?: (query: string) => { label: string; onSelect: () => void } | null;   // e.g. Add "…" as free text
  emptyLabel?: string; loadingLabel?: string; disabled?: boolean;
}
```

- **Markup**:
  - the kit `Input` with `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"` and
    `aria-activedescendant`;
  - a `ul role="listbox"` of `li role="option" aria-selected`;
  - the footer as the last option.
- **Keys**: ↑/↓ move, Home/End, Enter selects, and Escape closes and then clears. Tab leaves. An outside pointer
  closes it.
- **Announcements**: the result count is announced in an `aria-live="polite"` region (`combobox.results`).
- **Styling**: tokens only. The list is `bg-surface shadow-md rounded-md`, and the active option `bg-primary-light`.
- **Gallery**: an entry in `pages/dev/Gallery.tsx` (en/ar).

## 2. `EncounterFindingsCard` (`client/src/components/encounters/findings/EncounterFindingsCard.tsx`)

```ts
interface EncounterFindingsCardProps {
  encounter: EncounterDetail;               // status, patient (id, date_of_birth), diagnoses
  onChange: (next: Diagnosis[]) => void;    // page keeps the list (upsert/remove)
}
```

**Layout**: `Card title={t('encounter.findings.title')}` with `data-section="findings"`.

**Search row** (when the user may write any kind on this open visit):
- the kind `SegmentedControl` `name="finding_kind"`: `all` + the kinds the user may write;
- the `Combobox` (`minChars=0`, most used on focus). Each option shows:
  - a code `Badge` (when there is one);
  - the name in the UI language, with the other language in `text-text-secondary`;
  - a kind `Badge` when the filter is `all`;
  - the tag "on this visit" when already present.
- The footer is `t('encounter.findings.add_free_text', { text })`. It opens `FindingDialog` with the kind taken from
  the filter; `all` gives `diagnosis` for doctors and `symptom` for assistants.

**Groups**, in the order diagnoses, symptoms, signs, chronic conditions. Each is an `h3` plus a list; empty groups
are hidden. A row (`data-finding-id`, `data-kind`) contains:
- the names and code;
- for **diagnoses**:
  - role `SegmentedControl` (`primary` / `secondary`);
  - certainty `SegmentedControl` (`suspected` / `provisional` / `confirmed`).

  Each saves on change through `updateDiagnosis`, disables while saving and rolls back with the server's message on
  refusal.
- the severity `Badge` (when set);
- **teeth**: `Chip`s in the user's notation (`toothLabel`), plus `PickOnChartButton`, which opens 016's
  `ToothPickerDialog mode="multiple"`; its confirm saves `tooth_numbers`;
- ***Add to chart*** — a secondary `Button`, shown when all of these hold: the visit is open,
  `can('dental_chart','write')`, the finding has teeth, and its catalogue item has a mapping. After success it
  shows a success `Badge` *Added to chart*;
- *Edit*, which opens `FindingDialog`, and *Remove* (confirm modal, as today).

**Read-only** (the visit is closed or the user can't write that kind): no controls. Certainty and role are shown as
`Badge`s.

## 3. `FindingDialog` (evolves `components/encounters/DiagnosisDialog.tsx`, same file renamed)

```ts
interface FindingDialogProps { open; encounterId; finding: Diagnosis | null; kind: FindingKind; hasPrimary?: boolean;
  onClose; onSaved(finding) }
```

**Fields**:
- `kind` is shown as a heading, not editable;
- `name`* and `code` (free text only; read-only for catalogue findings);
- `name_ar` (free text only);
- role and certainty (diagnoses only);
- severity `Select`;
- `description` and `notes` `Textarea`s.

A chronic-condition create shows the hint `encounter.findings.chronic_hint`: "It will also be added to the
patient's chronic conditions."

## 4. `pages/Encounter.tsx` changes

- **Diagnoses card**: replaced by `EncounterFindingsCard`. The remove-confirm modal is kept.
- **Assistant view**: `can('encounters','record_findings') && !can('encounters','update')`.
  - **Hidden**: *Complete visit*, *Attach document* (unless `documents:upload`), the Actions card (cancel, reopen,
    new plan), the notes *Save* (textareas disabled), follow-up save and booking, *Add procedure* and the procedure
    edit actions.
  - **Chart**: the chart opens read-only (no `onTreat`; `dental_chart:write` is false for assistants anyway).
- The alert banner is unchanged. It reflects a newly added chronic condition after the next load; the card also
  triggers a page `refresh()` of the patient alerts after a chronic save.

## 5. `pages/Encounters.tsx`

No UI change. Assistants now receive the in-progress visits of their branch from the server.

## 6. `pages/AdminClinicalCatalog.tsx` (`/admin/clinical-catalog`)

- **Route**: `<RequirePermission permission="clinical_catalog:read">`.
- **Nav item**: in the main section after *Treatment plans* — `nav.clinical_catalog`, icon `BookMarked`,
  permission `clinical_catalog:read`.
- **Header**: `PageHeader` with *Add entry* when `clinical_catalog:write`.
- **`FilterBar`**: search `Input`, kind `Select`, status `SegmentedControl` (active / inactive / all; inactive and
  all need write).
- **`TableCard`** columns:
  - code;
  - name (EN) and name (AR);
  - kind `Badge`;
  - chart mapping;
  - source `Badge` (*Seeded* / *Clinic*);
  - status;
  - actions *Edit* / *Deactivate* / *Reactivate* (write only).

  It uses `Pagination`.
- **Add/edit `Modal`**:
  - kind `SegmentedControl` (create only);
  - code `Input`;
  - name EN `Input`* and name AR `Input`* (`dir="rtl"`);
  - synonyms: an `Input` plus *Add*, shown as removable `Chip`s;
  - chart mapping `Select` (none, the condition types, statuses *missing* / *impacted*).

  For seeded entries, the code, English name and kind are read-only with the hint `catalog.system_hint`.

## 7. i18n keys (en + ar)

| Group | Keys |
|---|---|
| `encounter.findings` | `title`, `search_label`, `search_placeholder`, `add_free_text`, `on_this_visit`, `groups.{diagnosis,symptom,sign,chronic_condition}`, `kind.{all,diagnosis,symptom,sign,chronic_condition}`, `certainty.{suspected,provisional,confirmed}`, `role.{primary,secondary}`, `add_to_chart`, `added_to_chart`, `added_to_chart_toast`, `not_on_chart`, `chronic_hint`, `teeth`, `most_used` |
| `catalog` | `title`, `add`, `edit`, `code`, `name_en`, `name_ar`, `synonyms`, `synonym_add`, `mapping`, `mapping_none`, `source.{system,clinic}`, `status.{active,inactive,all}`, `deactivate`, `reactivate`, `system_hint`, `empty` |
| `combobox` | `results`, `loading`, `no_results` |
| other | `nav.clinical_catalog`, `resources.clinical_catalog`, `actions.record_findings`, `timeline.encounter_with_diagnoses` |

**Server keys**:
- `errors.catalog_code_taken`, `errors.catalog_mapping_one`, `errors.catalog_system_field`,
  `errors.catalog_item_not_found`, `errors.catalog_item_inactive`;
- `errors.finding_kind_immutable`, `errors.finding_kind_forbidden`, `errors.certainty_diagnosis_only`,
  `errors.type_diagnosis_only`;
- `messages.catalog_item_added`, `messages.catalog_item_updated`.
