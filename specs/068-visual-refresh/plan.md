# Plan — 068 Visual refresh

**Spec**: [spec.md](spec.md) · **Design record**: [design.md](design.md)

## Approach

The look is changed where it is defined, so every screen follows without page edits:

1. **Tokens** (`packages/ui/styles/tokens.css`, `themes.css`): the deep-teal palette in both themes, the new `rail` tokens,
   smaller radii, flatter shadows.
2. **Kit components** (`packages/ui/src`): Card, StatCard, Button (+ `rail` variant), Badge, Chip, Table, Input controls,
   Toast, DetailCard, IconWrapper, EmptyState, Avatar.
3. **Base and effects** (`base.css`, `effects.css`): browser-drawn parts in the palette; the sign-in ground; the retired
   perforation, print animation and side-bar effects removed.
4. **Shells**: the clinic app's `Sidebar` (field tone on wide screens, sheet tone in the drawer) and both `AuthLayout`s;
   the console's `AppShell` menu.
5. **A few labels** in the clinic app that used small tracked capitals (intake values, patient overview, tooth history,
   audit before/after) and the visit-category label shape.

## Constitution check

| Principle | Result |
|---|---|
| IV Design System Only | Pass — tokens only, every new colour token has a dark value and a light-island copy (`themes.test.ts`), no raw values outside `styles/` |
| Language / RTL | Pass — no new strings; logical utilities only |
| Other principles (API envelope, layering, RBAC, audit, data) | Not touched — no server change |

## Risks

- Tests that assert class names: `Badge.test` (corner) and `AppShell.test` (active item) updated to the new classes.
- The public site inherits the tokens: its build and tests run in the gate.
