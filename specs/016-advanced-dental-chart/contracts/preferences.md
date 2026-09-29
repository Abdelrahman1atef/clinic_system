# Contract: `chart_style` preference (016, MVP §6 rule 9 v1.9)

The route and behaviour are unchanged (014). The allow-list gains one key.

## `PATCH /api/v1/users/me/preferences`

Auth: signed in; no role grant. Body: a partial preferences object.

```json
{ "chart_style": "advanced" }
```

| Case | Result |
|---|---|
| `"basic"` or `"advanced"` | 200, the merged preferences in the envelope (`successResponse`); one audit entry (`update`, entity `user`, diff `preferences.chart_style`) |
| `null` | 200, the key removed (the client default `basic` applies) |
| any other value (`"fancy"`, `1`) | 400 validation error on `chart_style` (the existing generic message, `req.t()`) |

## `POST /api/v1/auth/login` and a restored session

`user.preferences.chart_style` is included when set. A missing key means `basic`.

## Client

- `usePreference('chart_style')` returns `'basic' | 'advanced'`, defaulting to `'basic'`.
- `setPreference('chart_style', v)` updates every open view at once, then persists through the coalesced PATCH.
  If the PATCH fails, the value is kept for the session, as for the other keys.
