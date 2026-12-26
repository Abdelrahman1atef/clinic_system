# WP-14 | T093 — Windows-native notification APIs, qualified

**What this document is.** T093 in the master plan is *"Qualify Windows-native notification APIs"*, and its prerequisite is T092, which is now on master. It is a **qualification**, not the delivery path: it says which Windows API the clinic's host uses, on which editions, under which constraints, and what evidence would let somebody say it works. T094 builds tray behaviour on the answer; T096 builds the bridge; T097 measures it. None of those is here.

**The gap it inherits, stated first.** The evidence T093 owes is a run on a Windows host - the clinic's own machine, which is the owner's hardware and not this lane's. So this document is written to be **runnable the moment a host exists**: every question below has a yes/no or a number, and each names the machine and edition that closes it. Until then the row stays open on the run, not on the design.

## 1. What exists, read at `3415cc58`

- **The contract is decided and typed.** `server/src/shared/notification-native.ts` defines `NativeNotification` - five fields: `title`, `body`, `action_url`, `id`, `event_key` - and `NativeNotificationEnvelope` - two: `unread_count`, `items`. The comment above it is the rule: the surface is handed words, never a key and never a parameter it could interpolate.
- **The redaction is tested.** `server/tests/notifications/native-redaction.test.ts` asserts the five-and-two shape and that nothing outside the allow-list survives, so a surface that renders through `nativeRender` cannot show a patient's name.
- **Every event's keys are in one registry.** `NOTIFICATION_EVENTS` (`notification.constants.ts:165`) is a `Record` over an exhaustive union: appointment, bulk, bill, activity, `message_failed`, `failed_summary`, `campaign_completed`, `campaign_cancelled`. Two events carry an `event_key` prefix the others do not (`unpaid-admission:`, `message-failed:`), which is what dedupe across a restart depends on.
- **Delivery to the client is polling.** The bell polls; there is no push transport anywhere in `server/src` (WP-14's spec §2 says so and T092-05's audit confirms the shape of what is created).

## 2. What T093 qualifies

Six questions, each answerable on a Windows host in an afternoon. The first three are the API; the last three are the properties the product depends on.

1. **Which API.** A packaged or unpackaged Win32 app raising a toast: `Windows.UI.Notifications.ToastNotificationManager` with an `AppUserModelID`, versus a tray balloon, versus the Electron `Notification` API the shell already has. The answer names one and says why the others are out - the shell is Electron (master §7.2), so the Electron path is the one that exists today and the qualification is whether it carries an action URL, an id and a tag.
2. **Which editions.** Windows 10 (the owner's VM) and Windows 11 (his PC). A toast needs an installed shortcut with an `AppUserModelID` in the Start menu, which the installer does or does not create - that is the finding, and it decides whether T094's tray work can lean on toasts at all.
3. **What activation does.** Clicking a toast must open the app at `action_url`. The qualification records whether activation arrives in the main process, in a second instance, or nowhere when the app is closed, and what the shell does about a second instance.
4. **Dedupe across a restart.** The same notification raised twice - once before a restart and once after - must appear once. `event_key` is the key; the qualification says whether the platform's own tag/group mechanism can hold it, or whether the app must track delivered ids itself.
5. **Focus assist and quiet hours.** What the platform suppresses without telling the app, and whether the unread count in the envelope stays true when it does. A notification a person never saw must still be in the bell.
6. **Offline.** The host has no network in a clinic that lost it. A notification created locally must raise locally - nothing in the path may wait on the platform. This is the same property WP-02's local profile keeps for everything else.

## 3. The two entry conditions this qualification carries

Both are recorded in WP-14's task register and both are conditions on the delivery path, so T093's evidence has to include them:

1. **The delivery path takes each event's keys from `NOTIFICATION_EVENTS`.** Today the registry is read only by a test, so "covered by construction" is structural. The delivery path must read it, and a listener that names a key outside it must fail a case - a registry nothing reads is a list.
2. **The delivery path renders through `nativeRender`.** The defect tracked in #826 is notification parameters carrying patient names; a merge that mentions an issue has already been mistaken for evidence once here, so a sentence in a description does not count. The evidence is a case on the delivery path, and #826 is done when that case exists and passes.

Neither condition can be satisfied by a document; both are named here so the implementation does not have to rediscover them.

## 4. What this qualification does not decide

- **The tray and minimized behaviour** (T094).
- **The administration screens and the preference surface** (T095), beyond the model T092-03 already shipped.
- **The bridge's implementation** (T096) and the measured proof (T097).
- **Whether the toast is the only surface.** A clinic may want the bell alone; that is a product question for the owner and the qualification does not settle it.

## 5. The evidence T093 owes

A record with six rows - one per question in §2 - each naming the machine, the edition, the build, the result, and what was not tested. Two of them (the AppUserModelID shortcut and activation from a closed app) are the ones likely to fail, and a failed row is a result: it changes T094's design rather than blocking it.

The host is the owner's. Nothing here can be run in this lane, which is why the questions are written to be answered by someone sitting at the machine rather than by a test in a container.
