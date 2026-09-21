# Quickstart — 003 rbac-permissions

## 1. Apply and verify the migration (dev database)

```powershell
cd server
npx prisma migrate status                       # 1 pending: *_rbac_permissions
npm run prisma:deploy                           # renames tables in place, adds RBAC tables
npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url "postgresql://postgres:mysecretpassword@localhost:5432/clinic_system_shadow"
#   → "No difference detected"
npm run seed                                    # syncs the catalogue, provisions the 6 system roles, admin → owner
```

Expected: every row of the ten renamed tables still there (compare `SELECT count(*)` before/after);
`\dt` shows only snake_case plural names.

## 2. Automated checks

```powershell
cd server; npm test        # includes tests/rbac/matrix.test.ts — 6 roles × every guarded route vs §20
cd client; npm test        # AdminRoles, role assignment, permission-aware navigation, can()
```

## 3. Manual walk-through

1. Sign in as `admin@clinic.com` (owner). Sidebar profile block reads **Owner / المالك**.
2. *Admin → Users → Add user*: submit with no role → inline "at least one role is required".
   Pick **Receptionist**, save → toast, row shows a *Receptionist* badge.
3. *Edit roles* on that user → switch to **Doctor** → save. Sign out; sign in as that user:
   Administration section absent; *Add patient* hidden; `/admin/users` redirects to dashboard.
4. Back as owner: *Admin → Roles* → choose **Receptionist** → untick *Patients → Create* → Save.
   Sign in as a receptionist → *Add patient* disappears; `POST /api/v1/patients` with their token → 403.
5. Choose **Owner** in the Roles page → every toggle disabled, info banner "owner permissions cannot be changed".
6. *New role* → "Lab Tech" / `lab_tech` → appears with an empty matrix; delete it → gone.
7. Try removing the owner role from the only owner → 409 banner "the organisation must keep at least one owner".
8. Switch to Arabic and repeat 2–6: all labels, resource and action names, badges and errors in Arabic.
