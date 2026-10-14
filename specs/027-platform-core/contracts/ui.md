# Contract: Screens and click counts (027)

Built only from `@clinic/ui` (kit + tokens), bilingual, RTL. Click counts from the landing screen after sign-in
(docs/rules.md §6a).

## Console (`admin/`, `admin.<domain>`)

| Screen | Route | Contents | Reached in |
|---|---|---|---|
| Sign in | `/sign-in` | E-mail, password → code (or recovery code link) | — |
| Factor set-up | `/factor-setup` | QR + secret, code confirm, recovery codes (copy / download, "I saved them") | forced |
| Overview | `/` | Tiles: by status, created 7 / 30 d, messages today by channel, queue health, errors last hour — each tile links to the filtered list | 0 |
| Clinics | `/tenants` | Table (name EN/AR, slug, type, country, status badge, branches, active users, patients, messages month, storage, created, last activity), search, filters, paging, *Export CSV*, *New clinic* | 1 |
| Clinic | `/tenants/:id` | Header (name, status badge, actions *Suspend* / *Reactivate* / *Cancel* by role) + tabs Profile (with status history) · Staff · Branches · Channels · Usage · Audit | 2 |
| New clinic | `/tenants/new` | One form: organisation, main branch, Owner; slug pre-filled from the English name | 2 |
| Staff search | `/staff` | E-mail search → rows with *Send reset link* / *Unlock* / *Sign out everywhere* (reason dialog) | 1 (+2 per action) |
| Health | `/health` | Readiness, queues table with *Retry failed*, webhook errors, failed messages per clinic | 1 |
| Audit log | `/audit` | Filters, table, *Export* (owner) | 1 |
| Administrators | `/admins` | Table, *Invite*, role change, deactivate, *Reset factor* (owner) | 1 |
| My account | `/account` | Password, regenerate recovery codes (count left), sign out | 1 |
| Accept invite | `/accept-invite?token` | Password → factor set-up | link |

Target counts: any clinic's status / staff / usage ≤ 2 clicks (SC-003); locked Owner helped ≤ 3 clicks from staff
search (SC-008): search (type) → *Unlock* → confirm reason. Step-up prompts are a dialog over the action (one code entry,
then the action continues).

## Clinic app (`client/`)

| Change | Where |
|---|---|
| `TenantStatusBanner` (past due: Owners; suspended: everyone; cancelled: Owners) | `layout/AppShell.tsx`, above the page |
| Read-only refusal toast + status refetch on 403 `organization_read_only` | `api/client.ts` error handling |
| Channel status card from `GET /communication/channels`, *Connect WhatsApp* / *Reconnect* (Embedded Signup) | `pages/AdminCommunication.tsx` (1 click from the communication page) |
| Acting platform administrator shown on audit entries | `pages/AdminAuditLog.tsx` |
