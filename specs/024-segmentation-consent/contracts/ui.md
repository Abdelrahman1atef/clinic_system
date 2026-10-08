# UI Contract: Patient Segmentation and Marketing Consent (024)

Kit components only (`components/ui` — no new primitive), token utilities, every string `t()` in en + ar, RTL by
logical utilities. Entry points and click counts per `docs/rules.md` §6a.

## New pieces

| Piece | Where | Grant | Behaviour |
|---|---|---|---|
| `components/segments/filters.ts` | builder, describe | — | client mirror of `server/src/shared/segment-filters.ts` (`SEGMENT_FIELDS`, operators per field, `validateFilter`), parity-tested against `tests/fixtures/segment-filters-reference.json` (copy in `client/src/test/fixtures/`). |
| `components/segments/describe.ts` | list, builder, campaign detail | — | condition → words in the current language ("Last visit more than 180 days ago", "Tags contain VIP", "Branch is Main or North"); the whole filter joined by *and* / *or*. |
| `components/segments/presets.ts` | builder | — | four starts: *Recall due* (last visit more than 180 days ago, no upcoming appointment), *Owes money* (outstanding balance > 0), *Birthdays this month* (birth month = this month in the clinic's zone), *Agreed to marketing* (marketing consent = yes). |
| `components/segments/ConditionRow.tsx` | builder | SW to edit | field `Select` (grouped: Patient, Visits, Money, Marketing), operator `Select` (the field's operators), value control by kind: enum / boolean `SegmentedControl` or `Select`; `in` lists = `Combobox` of the known values + removable `Chip`s; numbers `Input type=number` (with the unit: years, days, visits, currency); dates `Input type=date`; `between` two controls; *Remove* icon button. Invalid → the row's error text (client `validateFilter`), no request. |
| `components/segments/SegmentPreview.tsx` | builder | SR | `StatCard`s: *Patients*, *Agreed to marketing*, *Reachable on WhatsApp / SMS / E-mail*; sample `Table` (number, name in the current language, age, phone, city, last visit, marketing ✓) with *open patient* links; skeleton while loading; `EmptyState` for 0. |
| `components/segments/SegmentPatients.tsx` | saved segment page | SR | the paged patients table (25 a page, `Pagination`). |
| `components/segments/ExportSegmentButton.tsx` | saved segment page header, list row action | SR | *Export* `Button` + `Checkbox` *Only patients who agreed to marketing* (page); one click downloads (`utils/download.ts` `saveBlob`); toast with the row count; 422 too large → error toast with the reason. |
| `components/campaigns/campaignStatus.ts` | campaign UI | — | mirror of `shared/campaign-status.ts` (`canMoveCampaign`, badge variants: scheduled info, sending primary, completed success, cancelled neutral); exclusion / cancel reason keys → text. |
| `components/campaigns/CampaignDialog.tsx` | opened from the segment page and the list row | SW+MS (button hidden otherwise) | Name `Input` (pre-filled *<segment> — <date>*). Channel `SegmentedControl` (WhatsApp / SMS / E-mail; channels without a provider disabled with *Not set up*; WhatsApp pre-selected when available, else the first available). Language tabs (`SegmentedControl` *Arabic* / *English*, each with a ✓ when filled): per language a template `Select` (active `marketing` templates of the channel and language, the default pre-selected; *Own text* option) or own text `Textarea` (+ subject `Input` for e-mail); custom message `Textarea` when the text has `{{custom_message}}`. Start `SegmentedControl` *Now* / *Later* (+ `Input type=datetime-local`, ≤ 30 days). Debounced (400 ms) dry run: audience line (*342 of 1 120 patients will receive it*) with the excluded reasons as `Badge`s; per language the rendered sample (with the opt-out line), length / limit, unfilled placeholders warned. WhatsApp own text → `Alert` *WhatsApp delivers marketing outside a conversation only with an approved template*. Primary button **Send to N patients** / **Schedule for N patients** (disabled while 0, invalid or loading) — the button names the count, it is the confirmation (§6a rule 3). Success: toast, dialog closes, navigate to the campaign page. |
| `components/campaigns/RecipientsTable.tsx` | campaign page | SR | filter `SegmentedControl` *All / Sent / Excluded / Not yet*; rows: patient (link to the hub's Messages tab), state, reason or message status `Badge` (023 `channels.ts` variants), times; paged. |
| `components/patients/ConsentChoices.tsx` | `PatientForm` (create mode only) | `patients:create` | the four `Toggle`s with their defaults (WhatsApp, SMS, e-mail on; *Marketing messages* off), and when marketing is on a method `SegmentedControl` (*In person* default / *By phone* / *Signed form*); values go to `PatientFormExtras.consent`. |
| `utils/download.ts` | export, 021 exports | — | `saveBlob(blob, fileName)` — replaces the page-local `triggerDownload` copies in `pages/AdminClinicalExport.tsx` and `components/exchange/ExportMenu.tsx`. |

## Pages (lazy, `App.tsx`, each behind `RequirePermission permission="segmentation:read"`)

| Page | Route | Content |
|---|---|---|
| `pages/Segments.tsx` | `/marketing/segments` | `PageHeader` *Segments* + *New segment* (SW). Search `Input` (name). `Table`: name (link), description, conditions in words (`describe`), patients (last count + *counted <time ago>*), created by, actions (*Send campaign* — SW+MS, *Export* — SR, *Delete* — SW with a confirm `Modal`). `EmptyState` with *New segment*. |
| `pages/SegmentBuilder.tsx` | `/marketing/segments/new`, `/marketing/segments/:id` | Header: name `Input`, description `Textarea` (collapsible), *Save* (SW; `useUnsavedChangesGuard` on unsaved edits). Preset `Chip`s (new segment only). *Match* `SegmentedControl` *all / any*; `ConditionRow` list + *Add condition* (≤ 20). `SegmentPreview` live. Saved segment: *Send campaign* (SW+MS), `ExportSegmentButton`, `SegmentPatients`, *Delete* (SW). Read-only view for SR without SW. |
| `pages/Campaigns.tsx` | `/marketing/campaigns` | `FilterBar` status; `Table`: name (link), segment, channel icon, status `Badge`, scheduled / started / completed, eligible, sent, failed, excluded. |
| `pages/Campaign.tsx` | `/marketing/campaigns/:id` | Header with status, *Cancel campaign* (SW+MS, scheduled / sending, confirm `Modal` naming how many are not yet sent). `StatsGrid`: matched, eligible, released, sent, delivered, read, failed, skipped, excluded (with the reasons). Conditions in words + segment link; the copied texts per language; `RecipientsTable`. Polls every 15 s while `sending`. |

## Changed pieces

| Piece | Change |
|---|---|
| `components/messages/ConsentCard.tsx` | marketing `Toggle` + method `SegmentedControl` when on (saved with the toggle; changing the method alone re-saves); a line *Agreed in person on 8 Oct 2026 — Sara* / *Withdrawn by phone on …* / *Stopped by WhatsApp reply on …*. |
| `components/patients/PatientForm.tsx` + `pages/AddPatient.tsx` | `ConsentChoices` in create mode; after `patientsApi.create`, `consentApi.update` when any choice differs from the defaults (a failure → warning toast, the patient stays registered). |
| `pages/AdminCommunication.tsx` | *Marketing window* (two time `Input`s) beside the send window, saved with *Save*; hint about Saudi promotional hours and Ramadan. |
| `components/messages/MessageTemplateDialog.tsx` | type `marketing` (*Marketing — used by campaigns*) with the common placeholder chips and, for WhatsApp, the hint *use an approved MARKETING template with the Stop promotions button*. |
| `components/messages/placeholders.ts` | `TEMPLATE_TYPES` + `marketing`, `ALLOWED_BY_TYPE.marketing = COMMON` (fixture updated in both workspaces). |
| `components/messages/SendMessageDialog.tsx` | `marketing` templates are not listed. |
| `components/messages/MessageHistory.tsx` + `channels.ts` | type label *Marketing*, a *Campaign: <name>* `Chip` linking to the campaign (SR), reasons `message.skip.marketing_opted_out` / `campaign_cancelled`; no *Resend* on campaign messages (`isResendable` also requires `campaign` to be null). |
| `pages/Messages.tsx` | the type filter offers *Marketing*. |
| `pages/PatientsList.tsx` | header *Segments* `Button` (SR) → `/marketing/segments`. |
| `layout/navigation.ts` | new section `nav.marketing`: *Segments* (`/marketing/segments`, `segmentation:read`, icon `Filter`), *Campaigns* (`/marketing/campaigns`, `segmentation:read`, icon `Megaphone`). |

## Entry points (step counts — quickstart records them)

| From | Action | Clicks |
|---|---|---|
| Sidebar *Marketing → Segments* | open the list | 1 |
| Segments → *New segment* → preset *Recall due* → name → *Save* | a saved recall segment | 3 + typing the name |
| Segment page or list row | *Send campaign* → (type the offer) → *Send to N patients* | **2** + typing (SC-004 ≤ 3) |
| Segment page or list row | *Export* | **1** |
| Campaigns → row → *Cancel campaign* → confirm | stop a campaign | 3 (the confirm is a genuine destructive confirmation) |
| Registration | *Marketing messages* toggle (method pre-set *In person*) | 1 |
| Patient hub → *Messages* tab → marketing toggle | record or withdraw consent | 2 |
| Notification *Campaign finished* | → campaign page | 1 |

## i18n

Namespaces: `segments.*` (list, builder, fields, operators, values, presets, preview, export, errors), `campaigns.*`
(dialog, statuses, reasons, page, recipients), `consent.method.*`, `consent.marketing_line.*`, `nav.marketing`,
`nav.segments`, `nav.campaigns`, `communication.marketing_window*`, `messages.types.marketing`,
`messages.reasons.marketing_opted_out` / `campaign_cancelled`. Server: `segment.*` (errors, export column headers,
value labels), `campaign.*` (errors, opt-out lines, `created`), `notification.campaign_completed.*` /
`campaign_cancelled.*`. Every key in en and ar; Arabic plural forms for counts.
