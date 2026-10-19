# Feature Specification: Dark Mode

**Feature Branch**: `030-dark-mode`

**Created**: 2026-10-19

**Status**: Draft

**Input**: User description: "Dark mode across the system — implements the theming rules of docs/rules.md (design tokens
only) for the clinic app (client/), the operator console (admin/) and the shared kit (packages/ui); amends MVP Spec §6 (a
per-user theme preference) and §3 (design-system theming); covers phases.md Phase 8c: Dark theme tokens, Theme choice,
Scope rules and gallery. A dark value for every colour token, no raw colours outside the tokens, WCAG AA contrast in both
themes; Light / Dark / System stored per user (clinic preferences; the operator's own account in the console); System
follows the device and reacts to changes; applied before first paint so there is no flash; charts, the dental chart, print
and PDF reports and exported images stay light; RTL unaffected; token and design-system tests check both themes; the
component gallery shows both themes; every new string en + ar. Out of scope: per-clinic branding, a public-site theme.
Acceptance: every page usable in dark mode, the choice follows the user across browsers, at most two clicks from the
account menu."

## Context

Every colour in the clinic app (`client/`) and the operator console (`admin/`) already comes from one set of named design
tokens in the shared kit, and architecture tests refuse raw colours anywhere else. That makes a second colour set — a dark
theme — possible without touching each screen: give every colour token a dark value, switch the set, and every screen
follows. Staff working long evening shifts at the front desk and doctors in dimmed treatment rooms have asked for it; the
owner queued it on 2026-10-17.

Some surfaces must **not** change colour, because their colours carry clinical or printed meaning: the tooth chart (dental
materials, conditions, anatomy layers), the periodontal graph and heat map, report and research charts, printed and PDF
documents, and exported images. These stay in their light colours inside a dark page ("light islands").

## Clarifications

### Session 2026-10-19

Answers chosen by the agent on the owner's instruction to proceed without stopping (2026-10-19), after checking current
practice (three-way Light / Dark / System choice with System as the common default; users expecting the choice to follow
their account; the `color-scheme` declaration plus a same-origin blocking script as the flash-free option under a strict
content-security policy; no clinical standard asks for dark chart palettes, so clinical colours keep their validated
light rendering).

- Q: What theme does someone get before they ever choose one? → A: System — follow the device's light/dark setting; on a
  device set to light (today's look) nothing changes for existing users.
- Q: Is the choice saved per account (follows the user everywhere) or per browser? → A: Per account. A user who wants
  different looks on different machines picks System and sets each device; the per-browser copy is only a first-paint
  cache (FR-015), never an independent setting.
- Q: Do photos, X-rays and scanned documents change in Dark? → A: Never — images are shown exactly as stored; only the
  viewer's frame and controls follow the theme (a dark frame around a radiograph is welcome, the image is untouched).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Work in a dark clinic app (Priority: P1)

A receptionist on an evening shift turns on the dark theme and every screen of the clinic app — sign-in, dashboard,
calendar, patient hub, visit, billing, messages, reports, settings, dialogs, menus, toasts and banners — shows light text on
dark surfaces that is easy to read.

**Why this priority**: The dark theme itself is the feature; without it nothing else matters.

**Independent Test**: Set the theme to Dark and open every page of the clinic app; no text, icon, border, focus ring or
status colour is hard to read.

**Acceptance Scenarios**:

1. **Given** the theme is Dark, **When** any page opens, **Then** surfaces are dark and text is light.
2. **Given** the theme is Dark, **When** a dialog, menu, toast or banner appears, **Then** it uses the dark colours too.
3. **Given** the theme is Dark, **When** a success, warning, info or danger message shows, **Then** its meaning is as clear as in Light.
4. **Given** the theme is Dark, **When** a control has keyboard focus, **Then** the focus ring is clearly visible.
5. **Given** the theme is Dark and the language is Arabic, **When** a page opens, **Then** the layout mirrors exactly as in Light.

---

### User Story 2 - Choose Light, Dark or System (Priority: P1)

A doctor opens the account menu and picks Light, Dark or System. The page changes at once, without reloading, and the
choice is saved to the doctor's account, so it is the same on the clinic computer and on the doctor's laptop.

**Why this priority**: A theme nobody can switch to is useless; the saved choice is what makes it follow the user.

**Independent Test**: Pick Dark from the account menu (two clicks), then sign in on a second browser — it opens Dark.

**Acceptance Scenarios**:

1. **Given** the account menu, **When** the user opens it, **Then** Light, Dark and System are offered with the current one marked.
2. **Given** the menu is open, **When** the user picks Dark, **Then** the page turns dark without a reload.
3. **Given** the user chose Dark, **When** they sign in on another browser, **Then** that browser opens Dark.
4. **Given** the theme is System, **When** the device switches between light and dark, **Then** the app follows within a second.
5. **Given** a user never chose, **When** they sign in, **Then** the theme is System.

---

### User Story 3 - No flash of the wrong theme (Priority: P2)

A user who chose Dark reloads the page, opens a new tab or signs in, and never sees a white flash before the dark theme
appears.

**Why this priority**: A bright flash in a dim room is exactly what dark mode is meant to avoid, but the app is usable
without this polish.

**Independent Test**: With Dark chosen, reload, open a new tab and sign out then in; no light frame appears.

**Acceptance Scenarios**:

1. **Given** Dark was chosen on this browser, **When** the page reloads, **Then** the first painted frame is already dark.
2. **Given** the sign-in page on a browser where Dark was last used, **When** it opens, **Then** it is dark before anyone signs in.
3. **Given** another user with Light signs in on the same browser, **When** sign-in completes, **Then** the page switches to Light once, without a reload.

---

### User Story 4 - Dark operator console (Priority: P2)

An operator chooses Light, Dark or System in the console, and the choice is saved on their own operator account.

**Why this priority**: The console uses the same kit, so it gets the theme almost for free; operators are fewer than
clinic staff, so it ranks below the clinic app.

**Independent Test**: In the console, pick Dark (at most two clicks) and sign in on another browser — it opens Dark; every
console page is readable.

**Acceptance Scenarios**:

1. **Given** the console, **When** the operator picks Dark, **Then** every console page turns dark without a reload.
2. **Given** the operator chose Dark, **When** they sign in elsewhere, **Then** the console opens Dark.
3. **Given** a console page with tables, tabs and status chips, **When** it opens in Dark, **Then** all of them are readable.

---

### User Story 5 - Clinical colours and printouts stay the same (Priority: P2)

A doctor in Dark mode opens the tooth chart, the periodontal graph and a report chart, then prints an invoice: the chart
colours, the graphs and the printed page look exactly as in Light.

**Why this priority**: Changing the colour of a material, a pocket depth or a printed invoice would change its meaning; it
is a safety rule, not decoration.

**Independent Test**: Compare the tooth chart, perio graph, a report chart, a printed report and an exported chart image in
Light and Dark — they are identical.

**Acceptance Scenarios**:

1. **Given** Dark, **When** the tooth chart opens (basic or advanced, with its legend), **Then** it keeps its light colours on a light panel.
2. **Given** Dark, **When** the periodontal graph, heat map or comparison opens, **Then** its colours are unchanged.
3. **Given** Dark, **When** a report or research chart shows, **Then** its series colours and background are unchanged.
4. **Given** Dark, **When** the user prints or saves a PDF of any document, **Then** the output is the light version.
5. **Given** Dark, **When** the user exports a chart image, **Then** the image is the light version.

---

### User Story 6 - Both themes checked in tests and the gallery (Priority: P3)

A developer opens the component gallery and sees every kit component in Light and in Dark side by side; the automated
tests fail if a colour token lacks a dark value or a raw colour appears.

**Why this priority**: Keeps the theme from decaying as features are added; it does not change what users see today.

**Independent Test**: Remove one token's dark value — the token test fails; open the gallery — every component shows twice.

**Acceptance Scenarios**:

1. **Given** a colour token without a dark value (and not listed as "same in both themes"), **When** the tests run, **Then** they fail.
2. **Given** the gallery, **When** it opens, **Then** each component appears in Light and in Dark.

---

### Edge Cases

- **Signed-out pages** (sign-in, password reset, factor set-up): use the last theme used on this browser; on a browser
  never used, follow the device (System).
- **Shared computer**: the browser remembers the last user's theme for the sign-in page; after sign-in the signed-in
  user's saved choice wins.
- **Saving fails** (offline, server busy): the chosen theme stays applied on this browser and the save is retried like
  other preferences; no error blocks the user.
- **Support session** (an operator viewing a clinic as a staff member, read-only): the operator may switch the theme for
  their own view, but it is never saved to the staff member's account.
- **Device without a light/dark setting**: System means Light.
- **Forced colours / high-contrast mode** of the operating system: the system's colours win in both themes; nothing must
  become invisible.
- **Light islands inside a dark page**: their edges stay visible (a border or margin separates them from the dark surface),
  and text inside them uses the light colours.
- **Pages printed while Dark**: always print in Light, including the browser's own print of a screen.
- **The bilingual maintenance page** shown when the API is down stays light (it is a static page outside the apps).
- **Third-party windows** (e.g. Meta's WhatsApp sign-up pop-up) keep their own look.
- **Photos, X-rays, scans and avatars**: shown exactly as stored in both themes; only the frame around them changes.

## Requirements *(mandatory)*

### Functional Requirements

**Dark theme**

- **FR-001**: Every colour design token MUST have a dark value, or be explicitly marked "same in both themes" (tokens used
  only inside light islands).
- **FR-002**: Switching theme MUST change only token values; no screen may need its own dark-mode styling.
- **FR-003**: In both themes, normal text MUST reach a contrast of at least 4.5:1 on its background, large text and
  meaningful non-text elements (control borders, focus rings, icons, status indicators) at least 3:1 (WCAG 2.2 AA).
- **FR-004**: Status colours (success, warning, info, danger) and visit-category colours MUST keep their meaning in Dark,
  each still paired with text or an icon (colour is never the only signal).
- **FR-005**: Shadows, dialog backdrops, selection highlight, hatching on unavailable calendar hours and the sign-in card
  effects MUST have dark-appropriate values.
- **FR-006**: The theme MUST NOT change layout, size, spacing, fonts or right-to-left mirroring.
- **FR-007**: Native browser controls (scroll bars, date and time pickers, check boxes) MUST follow the active theme.

**Theme choice**

- **FR-008**: Each clinic user MUST be able to choose Light, Dark or System; the choice is a personal preference saved to
  the user's account like the other interface preferences (validated, recorded in the audit log by the preference service).
- **FR-009**: Each operator MUST be able to choose Light, Dark or System in the console; the choice is saved on the
  operator's own account and recorded in the platform audit log.
- **FR-010**: The choice MUST be reachable in at most two clicks from the account menu in both apps (open the menu, pick a
  theme), and the current choice MUST be marked.
- **FR-011**: A new choice MUST apply at once, without a reload, in the tab where it was made and in the user's other open
  tabs of the same app on that browser.
- **FR-012**: System MUST follow the device's light/dark setting and react to a change while the app is open.
- **FR-013**: A user or operator who never chose MUST get System.
- **FR-014**: During a support session the theme MAY be switched for the operator's view but MUST NOT be saved to the staff
  member's account.

**First paint**

- **FR-015**: Each browser MUST remember the last applied choice locally (the choice only — no personal data) so the first
  painted frame of any page, signed in or not, uses the right theme.
- **FR-016**: After sign-in or session restore, the account's saved choice MUST replace the browser's remembered one, and the
  remembered one MUST be updated.
- **FR-017**: The early theme step MUST work under the existing content-security policy (no inline scripts).

**Light islands and output**

- **FR-018**: The tooth chart (basic and advanced, its legend and selection panel drawing), the periodontal graph, heat map
  and comparison, report bar charts, research charts and the 3D perio view MUST keep their light colours in Dark.
- **FR-019**: Printing, PDF output and exported images (chart images, glTF, QR codes, report documents) MUST be identical
  in both themes.
- **FR-020**: A light island MUST be visibly separated from the surrounding dark surface.
- **FR-020a**: Photos, radiographs, scanned documents and avatars MUST be shown unaltered in both themes (no filters or
  inversion); only the surrounding frame and controls follow the theme.

**Quality gates**

- **FR-021**: The token tests MUST fail when a colour token has no dark value and is not marked "same in both themes", and
  MUST keep failing on raw colours outside the tokens (both themes).
- **FR-022**: A contrast test MUST check the documented text-on-surface and status pairs in both themes against FR-003.
- **FR-023**: The component gallery (`/dev/gallery`) MUST show each kit component in Light and in Dark.
- **FR-024**: Every new string (theme names, menu labels, gallery headings) MUST exist in English and Arabic.

### Key Entities

- **Theme preference**: one of Light, Dark, System; belongs to one clinic user (interface preferences) or one operator
  (operator account). Default System. Changes are audited.
- **Remembered theme (per browser)**: the last applied choice on this browser, used only to paint the first frame and the
  signed-out pages; overwritten after each sign-in by the account's choice.
- **Light island**: a region whose colours never change with the theme (charts, the tooth chart, print output).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every page of the clinic app and the console passes an automated contrast check at WCAG 2.2 AA in both
  themes (zero failures on the documented token pairs; no unreadable text found in a walk of every page in Dark).
- **SC-002**: Changing the theme takes at most two clicks from the account menu and the page has the new theme in under a
  quarter of a second, with no reload.
- **SC-003**: Zero frames of the wrong theme are painted on reload, new tab, sign-in and sign-out (checked on a throttled
  reload with Dark chosen).
- **SC-004**: A choice made on one browser is in effect on a second browser at its next sign-in or page load, every time.
- **SC-005**: Printed and PDF documents, exported images and the tooth/perio/report charts are pixel-identical between
  Light and Dark.
- **SC-006**: 100 % of colour tokens have a dark value or an explicit "same in both themes" mark, and zero raw colours
  exist outside the token files.

## Assumptions

- Applies to `client/`, `admin/` and `packages/ui`; the public site (a later feature) is out of scope, as are per-clinic
  branding and custom colours.
- The default for everyone who never chose is System (follows the device); existing users on a light device see no change.
- The browser-remembered copy holds only the word light, dark or system — no user id or personal data — so it is not
  personal data and does not need consent.
- Charts stay light rather than gaining dark palettes: their colours were validated for colour-blind separation on a
  light surface (025 R15, 021 R16), and redoing that work is out of scope.
- The maintenance page served by the reverse proxy keeps its light look.
- No new permission is needed: everyone may choose their own theme.
- Contrast is checked on the token pairs the kit actually uses (text on bg/surface/subtle, status text on status
  background, primary on surface, borders on surface, focus ring on surface) rather than by rendering every page in a
  browser; a manual walk of every page in Dark complements it.
