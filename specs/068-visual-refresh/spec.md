# Feature 068 — Visual refresh (deep teal)

**Branch**: `068-visual-refresh` · **Lane**: 2 (several screens, owner's written request, no behaviour change) · **Status**: built

## The owner's request (2026-11-23, verbatim)

> i need skill to redign the apps it look very very ai design install skills to use it to make it ui desgin better
>
> start the implementaion in worktree and then merge
>
> keep the skiliton of ui the current it the bones keep it as it just chenge in desgin from out side keep the layout as it
> of there is option to make the skiliton easyer in use it is ok make it if not keep it and just change in design of componant

## Decisions (owner, 2026-11-23, through the question tool)

| # | Question | Answer |
|---|---|---|
| D1 | Colour style | **Deep teal**: a deep pine-teal side menu with white text, white work areas, teal buttons, thin borders instead of soft shadows, small corners; patient and appointment rows keep a clear colour band per visit category |
| D2 | Font | **Keep Cairo** |
| D3 | Layout | **Unchanged**: same screens, same places, same navigation; only the look of the components changes |

## What the old look got wrong

The kit shipped the generic "AI dashboard" look: Tailwind's default blue (`#2563eb`) and slate greys as the whole palette,
14–24 px corners on every box, layered soft shadows and a hover lift on cards, square tinted tiles behind every icon, a
gradient behind initials, a coloured halo under the primary button, a stripe down one side of the selected menu item and
of every toast, small tracked capitals as labels, and a radial-gradient sign-in backdrop.

## Requirements

- **FR-001** The palette is the deep-teal world (D1) in the design tokens: primary actions and links in teal, green-tinted
  neutrals for grounds, text and borders, status colours with their meaning kept (success moves to a leaf green so it
  never reads as the primary).
- **FR-002** The side menu of the clinic app and the operator console is a committed teal field (new tokens
  `--color-rail*`); the selected item has its own fill, never a stripe down one side. The narrow-screen drawer, a white
  panel, keeps light colours.
- **FR-003** Corners are small (controls 6 px, panels 8 px, dialogs 10 px). Panels sit on hairline borders with no shadow;
  shadows remain only on layers that float (menus, popovers, dialogs, toasts) and carry a real offset.
- **FR-004** Components lose the template tells: no hover lift on stat cards and no icon tile there (a plain icon in its
  tone), square-cornered badges, chips and visit-category labels (the medicine-pack label), a two-pixel teal edge on a
  focused input instead of a soft halo, a full border in its tone on a toast, plain icons in empty states, a solid soft
  teal behind initials, sentence-case field labels.
- **FR-005** The sign-in screens of both apps sit on two flat fields (the rail's teal above, the page ground below).
- **FR-006** Browser-drawn parts follow the palette: native check boxes / radios (`accent-color`), the caret, scroll bars,
  link underline offset; table figures use tabular numerals.
- **FR-007** Both themes keep WCAG 2.2 AA for every documented pair, including the new rail pairs (tested).
- **FR-008** No layout, route, behaviour, permission, API or copy change. Clinical chart colours, print and PDF output are
  untouched.

## Out of scope

- A redesign of the public site's own scenes (`landing/`): it inherits the new tokens and the kit (primary colour,
  corners) but its stage colours in `scene.css` are unchanged.
- The tooth chart, perio and research charts (light islands with clinical colours) and every printed or PDF document.
- A font change (D2).

## Success criteria

- **SC-001** Kit, clinic app, console and public-site gates green (AGENTS.md §3).
- **SC-002** The new look checked in a browser in light and dark, English and Arabic (RTL), desktop and phone.
- **SC-003** No token test, theme test or architecture check weakened; the rail pairs added to the contrast test.
