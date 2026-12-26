# UI Contract: Communication Center (023)

Kit components only (`components/ui`), token utilities, every string `t()` in en + ar, RTL by logical utilities.
Entry points follow `docs/rules.md` §6a (one or two clicks from where the user expects them).

## New pieces

| Piece | Where | Grant | Behaviour |
|---|---|---|---|
| `components/messages/SendMessageDialog.tsx` | opened from every entry point below | `messages:send` | Patient fixed; optional context (appointment / invoice / encounter) and preset template type. Channel `SegmentedControl` (WhatsApp / SMS / E-mail) — opted-out or missing-recipient channels disabled with the reason; first allowed channel pre-selected. Template `Select` filtered by channel, the patient's language first (default template of the preset type pre-selected); *Free text* option. Custom text `Textarea` when the template has `{{custom_message}}` or free text. Live preview (debounced `POST /messages/preview`): recipient, rendered text, unfilled placeholders highlighted (as `Badge` list), length / limit. *Send* disabled while unfilled placeholders or no allowed channel. On success: toast *Message queued*, dialog closes, `messages-changed` signal fires. |
| `components/messages/MessageHistory.tsx` | hub *Messages* tab, *Messages* page rows reuse its row | `messages:read` | Table: date, channel icon, type, template, sender (or *Automatic*), recipient, status `Badge` (queued info, sent primary, delivered/read success, failed danger, skipped neutral) with the reason as tooltip text; body expandable; *Resend* on failed/skipped rows (`messages:send`). Withheld text shows *Text hidden (payment message)*. Paged. |
| `components/messages/ConsentCard.tsx` | top of the hub *Messages* tab; read-only summary in the send dialog | read `patients:read`, edit `patients:update` | Four `Toggle`s (WhatsApp, SMS, E-mail — service messages; Marketing — separately labelled *Marketing messages*), saved on change (`PUT /patients/:id/consent`), last change date and user; without Update the toggles are read-only. |
| `components/messages/channels.ts` | shared | — | channel icons, labels, status badge variants, skip/fail reason keys → text. |
| `components/messages/placeholders.ts` | template editor, send dialog | — | client mirror of `server/src/shared/message-placeholders.ts` (placeholders, per-type allowed set, `extractPlaceholders`, `renderSample`), parity-tested against `tests/fixtures/message-placeholders-reference.json` in both workspaces. |
| `pages/Messages.tsx` (`/messages`, lazy) | sidebar *Messages* (nav section *Patients* after *Follow-ups*) | `messages:read` full (the route's guard checks the scope; doctors are sent to the dashboard) | `FilterBar`: date range (default last 7 days), status, channel, type, automatic/manual, patient (`PatientPicker`). `MessageHistory` rows with the patient column linking to the hub's Messages tab. |
| `pages/AdminCommunication.tsx` (`/admin/communication`, lazy) | sidebar admin section *Communication* | `message_templates:write` | Two sections. **Templates**: table (name, type, channel, language, default ✓, active) + *New template*; `MessageTemplateDialog` — name, type, channel, language, subject (e-mail), body `Textarea` with placeholder `Chip`s that insert at the cursor (only the type's allowed ones), WhatsApp approved template name (WhatsApp), default and active toggles, sample preview (`renderSample`), field errors from the server. **Automatic messages**: a card per trigger — on/off `Toggle`, channel order (ordered `Chip` toggles with up/down), delay (invoice issued: minutes; overdue: days), a warning `Alert` when a channel is not set up on the server or a default template is missing in a language; send window (two time `Input`s); *Save*. Channel status line: WhatsApp / SMS / E-mail — *Connected* / *Development log* / *Not set up*. |
| `layout/AlertsBell.tsx` (extended) | top bar | signed-in | One count = alerts + unread notifications. The list shows *Notifications* (the caller's unread ones, newest first, bold; time ago) then the 021 alerts. Clicking a notification marks it read and follows its link; *Mark all as read* button. Polls with the existing interval; `GET /notifications?unread=true&take=10` - the unread view is the filtered stream, not a sort, because a cursor cannot name `is_read` (079 T092-02, #828). |

## Entry points (step counts)

| From | Action | Opens | Clicks to send |
|---|---|---|---|
| Patient hub header (`PatientHubHeader`) | *Message* button (`messages:send`) | `SendMessageDialog` (no context, preset `general`) | Message → (template) → Send = **2–3** (SC-001) |
| Hub *Messages* tab | *Send message* button | same | 2–3 |
| `AppointmentDialog` (scheduled / confirmed) | *Send reminder* | dialog, context appointment, preset `appointment_reminder` | **2** |
| `pages/Invoice.tsx` header (issued with patient balance) | *Send payment reminder* | dialog, context invoice, preset `payment_reminder` | **2** |
| `BillingTab` (patient balance > 0) | *Send payment reminder* | dialog, no invoice (all open invoices), preset `payment_reminder` | 2 |
| `pages/FollowUps.tsx` row | *Send follow-up message* | dialog, context encounter, preset `follow_up` | 2 |
| Notification | click | its link (appointment → `/appointments?date=…&appointment=…`; message failure → hub Messages tab) | 1 |

## Hub tab

`hubTabs.ts`: `messages` tab after `billing`, granted by `can('messages', 'read')` (doctors see it; the API limits
them to their own patients and an empty, explained state otherwise). `PatientHub.tsx` mounts
`<MessagesTab patient=… />` = `ConsentCard` + *Send message* + `MessageHistory`.

## Navigation

`navigation.ts`: *Messages* (`/messages`, `messages:read`) in the patients section; *Communication*
(`/admin/communication`, `message_templates:write`) in the admin section. `App.tsx`: both lazy, each behind
`RequirePermission`.

## i18n

Namespaces: `messages.*` (dialog, history, statuses, reasons, page), `communication.*` (admin page, triggers,
channels), `consent.*`, `notifications.*` (bell, notification titles/bodies by key), `nav.messages`,
`nav.communication`. Every key in en and ar; Arabic plural forms for counts (zero/one/two/few/many/other).
