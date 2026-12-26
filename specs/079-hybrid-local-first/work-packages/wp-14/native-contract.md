# WP-14 T092-04 · The contract a native surface consumes

**Status:** specified and implemented as a type. `server/src/shared/notification-native.ts` is the source of truth; this page is what T093 builds against and what T094 asserts.

The surface is anything that renders a notification **outside the session**: a Windows toast, a tray balloon, a widget on a lock screen. It is written once and read by a person who may not be signed in, which is why the contract is a redaction first and a payload second.

## The envelope

| Field | Type | Why it is there |
|---|---|---|
| `unread_count` | `number` | The person's unread count, the same number the bell shows. On the envelope, not on each item: a per-item count is the same number repeated, and it invites a surface to sum it. |
| `items` | `NativeNotification[]` | The notifications, newest first - the same order the list endpoint answers. |

## The notification

| Field | Type | Why it is there |
|---|---|---|
| `id` | `string` | What a surface acts on: clicking it, dismissing it, deduplicating it. |
| `event_key` | `string \| null` | The event that produced it, so a surface can collapse two deliveries of the same event. Null when the event is not idempotent. |
| `title` | `string` | **Rendered here**, from a catalogue key. The surface gets words, never a key. |
| `body` | `string` | **Rendered here**, from the allow-listed parameters only (`NATIVE_PARAMS`). |
| `action_url` | `string \| null` | A client route. Not a token, not a callback, not a deep link that carries a grant. |

That is the whole shape: five fields per notification and two on the envelope, and a surface that needs another is a change to this page before it is a change to the code.

## What it is never handed

Each of these is a rule rather than an omission, and the reason is the same in every case: the surface is outside the session.

| Never | Why |
|---|---|
| `params` | The raw values. A patient's name lives here - the disclosure FR-056 exists to prevent. |
| The caller's token or session | The surface is already outside it; handing it one would put a credential where anyone can read it. |
| Any other user's rows | The envelope is addressed to one person by the transport, and a surface that could name another user would be a way to ask for their notifications. |
| `organization_id`, `user_id` | The envelope is addressed to one person by the transport. A field would invite a surface to rewrite it. |
| `is_read`, `read_at` | A lock screen is not a place to mark something read, and a surface that showed read state would be making a claim it cannot keep once the app changes it. |

## What a surface does with it

1. Renders `title` and `body` as given. It does not interpolate, translate or truncate into a different meaning.
2. Opens `action_url` in the app. The app re-checks the session and the permission; the surface is not an authorisation.
3. Marks nothing read. Read state changes in the app, where the person can see what they are acknowledging.
4. Collapses by `event_key` when it is not null, so a retry of the same event does not produce two toasts.

## What this does not decide

The transport (how the envelope reaches the surface) and the scheduling (when a surface chooses to show it) are T093's and the surface's own. This page decides **what may be in it**, and nothing in it is a value the privacy rule forbids.
