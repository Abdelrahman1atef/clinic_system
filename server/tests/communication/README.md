# Communication tests (023) — §21 coverage

Each MVP §21 *Communication* edge case (v1.18) and the measurable success criteria of
`specs/023-communication-center/spec.md`, mapped to the test that proves it.

| §21 # | Edge case | Test |
|---|---|---|
| 1 | Patient opted out of WhatsApp → fall back to SMS or skip | `appointment-triggers.test.ts` *falls back to SMS when WhatsApp is opted out (§21 #1)*; `worker.test.ts` *falls back to the next channel when WhatsApp is opted out (§21 #1)*; `send.test.ts` refuses a manual send on an opted-out channel (409 `message.opted_out`) |
| 2 | Invalid phone number → failed, error logged | `worker.test.ts` *fails an unusable recipient at once — one attempt, no provider call, no retry (§21 #2)* |
| 3 | WhatsApp rate limit → queue with exponential backoff | `worker.test.ts` *enqueues one job per message with 4 attempts and exponential backoff* and *fails after the 4th temporary failure (§21 #3, SC-005)*; `channels.test.ts` classifies Meta codes 130429 / 131048 / 131056 as temporary |
| 4 | Duplicate reminder → dedup (trigger + patient + date; confirmations by appointment) | `appointment-triggers.test.ts` *reminds a patient with two appointments the same day once per reminder (§21 #4)* and the two SC-002 tests below |
| 5 | Appointment cancelled, no-show or checked in before its reminder → none | `appointment-triggers.test.ts` *sends no 24-hour reminder … cancelled, missed or checked in (§21 #5)* |
| 6 | Appointment rescheduled → old one stops, new one confirmed and reminded | `appointment-triggers.test.ts` *stops the old appointment and confirms and reminds the rebooked one (§21 #6)* |
| 7 | Consent changed after queueing → consent at sending time | `worker.test.ts` *skips a message whose channel the patient opted out of after it was queued (§21 #7)* |
| 8 | Template edited after queueing → keeps its rendered text | `worker.test.ts` *keeps the text it was rendered with when its template is edited after queueing (§21 #8)* |
| 9 | No default template in the patient's language → other language, else skipped | `appointment-triggers.test.ts` *uses the other language's default template … with neither, skipped — no template (§21 #9)* |
| 10 | Due outside the send window → waits; dropped when its period ends first | `appointment-triggers.test.ts` *creates nothing outside the send window … (§21 #10)* |
| 11 | Trigger switched on → only messages due from then | `appointment-triggers.test.ts` *creates nothing for a mark before the trigger was switched on (§21 #11)*; `billing-followup-triggers.test.ts` *… a day whose window opened before the switch-on (§21 #11)* |
| 12 | Delivery report out of order → status never goes backwards | `webhook.test.ts` *never goes backwards: read before delivered → read (§21 Communication #12)*; `status.test.ts` (every transition of the state machine) |

| Criterion | Test / note |
|---|---|
| SC-001 (≤ 3 clicks) | client `test/components/messages/entry-points.test.tsx`, `SendMessageDialog.test.tsx` |
| SC-002 (0 duplicates, scheduler twice) | `appointment-triggers.test.ts` *sends the 24-hour reminder once at its mark, even when two ticks run at once* and *exactly one confirmation and one 24-hour reminder per booking … ticks running twice at once* (`Promise.all` of two `runTick`s; the `messages.dedup_key` unique index decides) |
| SC-003 (≤ 5 min) | Met by design: the tick runs every minute (`communication:tick`, `* * * * *`) and a reminder is created by the first tick after its due time, then sent by the worker at once |
| SC-004 (0 sends on an opted-out channel) | `send.test.ts` (manual refusal), `worker.test.ts` §21 #7, `appointment-triggers.test.ts` §21 #1 |
| SC-005 (≤ 4 attempts; invalid number 1) | `worker.test.ts` §21 #2 and #3 |
| SC-006 (§21 #1–#12 tested) | this table |
| SC-007 (count ≤ 1 min) | `notifications.test.ts` (count cache cleared on create / read / read-all; client poll 30 s) |
