# Contract: Design-System Controls & Field-Error Display

**Location**: `client/src/components/ui/`. Page and layout components MUST use these instead of raw
`<input>`, `<select>`, `<textarea>`, `<button>` (constitution IV; verified by `design-system.test.ts`).

## `Input` (existing — props unchanged, behaviour documented)

```ts
interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;      // rendered above; required → red asterisk
  error?: string;      // rendered below in red; sets red border
}
```
- Localised required-field message via `setCustomValidity(t('common.required_field'))`.
- Inherits `dir` from the document (`rtl` in Arabic) — no extra props.

## `Select` (new)

```ts
interface SelectOption { value: string; label: string }
interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  placeholder?: string;          // rendered as a disabled first option when provided
  options: SelectOption[];       // labels are already translated by the caller
}
```
- Native `<select>`; identical box styling, label, asterisk and error slot as `Input`.
- Same localised required-field behaviour as `Input`.
- `forwardRef<HTMLSelectElement>`; `displayName = 'Select'`.

## `Button` (existing — unchanged)

`variant: 'primary' | 'secondary' | 'danger'`, `isLoading` spinner, disabled when loading.

## `Alert` (new, presentational)

```ts
interface AlertProps { variant: 'error' | 'success' | 'info'; children: ReactNode; className?: string }
```
- Replaces the ad-hoc `bg-red-50 text-red-700` banners in pages and the `ErrorBoundary` panel body.

## Field-error display rule (clarification Q3)

When a request fails with the validation envelope:

1. The page stores `ApiError.fieldErrors` (see `api-envelope.md`).
2. Each control receives `error={fieldErrors[name]}` — the message appears **directly under** that
   control; controls without an error show nothing.
3. An `Alert variant="error"` with `ApiError.message` (e.g. "Validation failed" / "فشل التحقق") is
   shown **at the top of the form**.
4. Errors clear for a field when its value changes; the banner clears on the next submit.
5. Non-validation errors (401/403/404/409/500) show only the banner with `ApiError.message`.

Pages affected in this feature: `Login`, `AddPatient`, `AdminUsers` (create/edit form), `AdminOrg`.

## `ErrorBoundary`

- Text via `t('errors.something_went_wrong')`, `t('errors.unexpected')`, `t('common.refresh_page')`.
- Uses `Alert` and `Button`; no raw tags.
