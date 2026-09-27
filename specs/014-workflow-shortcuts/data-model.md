# Data Model — 014 Workflow Shortcuts

One schema change (MVP v1.6 §6). Everything else in this feature is presentation over existing data.

## `users.preferences` (new column)

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `preferences` | `JSONB` | `NOT NULL DEFAULT '{}'` | Per-user interface preferences (§6 rule 9). Read and written only by the owning user. |

**Migration** `<ts>_user_preferences` (hand-written, data-preserving):

```sql
ALTER TABLE "users" ADD COLUMN "preferences" JSONB NOT NULL DEFAULT '{}';
```

Existing rows get `{}` (no preferences → every screen uses its normal default). No index: the column is only read
with its own row (by primary key). Row counts unchanged.

**Prisma**: `preferences Json @default("{}")` on `User`. `USER_PUBLIC_SELECT` (admin user views) does **not**
select it, so other users never see it; the login payload and `/users/me/preferences` do.

### Allowed keys (validated on write; research R4)

| Key | Allowed values | Default when absent | Used by |
|---|---|---|---|
| `last_booking_source` | `walk_in`, `phone`, `online`, `referral` (the `AppointmentSource` enum) | `walk_in` | Booking dialog source preset (FR-018) |
| `tooth_label_mode` | `universal`, `fdi`, `palmer` | `universal` | Chart, procedure tooth input, documents (FR-046) |
| `chart_work_view` | `existing`, `planned`, `both` | `both` | Chart work layer view (FR-046) |

- A write sends a partial object; each key is set, or removed when its value is `null`. Unknown keys and values
  outside the list → `400` validation envelope with a field error per key. The stored object is replaced by the merged result.
- Reads always return an object containing only known keys with valid values (anything else stored in the past is
  dropped on read), so clients can trust every value they get.

### Audit (§17)

`PATCH /users/me/preferences` writes one audit entry per successful request: `entity_type = user`,
`entity_id = <the user>`, `action = update`, `changes = { "preferences.<key>": { before, after } }` for each key
that actually changed (no entry when nothing changed). It is recorded by the preferences service, because the
generic audit middleware resolves ids from the URL before authentication and cannot see who `me` is (research R4).

## Browser-only state (not in the database)

| Key (sessionStorage) | Written | Read / cleared | Purpose |
|---|---|---|---|
| `auth.returnTo` | on session expiry: the in-app path + query the user was on | on the next successful sign-in (then removed) | FR-023 return to the page |
| `auth.lastEmail` | on session expiry: the signed-in user's email | pre-fills sign-in; removed on sign-in and on explicit sign-out | FR-023 email pre-fill |

`sessionStorage` (not `localStorage`) so closing the tab forgets both on a shared front-desk computer.

**Migration of the old per-browser preferences**: `localStorage['dental.labelMode']` and
`localStorage['dental.workView']` are read once after sign-in. When the account has no value for the matching key,
the browser value is sent with one `PATCH`; the browser keys are then removed either way (research R5).

## No other changes

No new entities, enums, relations or indexes. Returning-patient detection, preselected visit/plan, series entry and
row actions all use existing records and endpoints (see `contracts/endpoints.md`).
