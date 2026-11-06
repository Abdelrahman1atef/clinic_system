# Public API contract — `/api/public` (031, MVP §26 G14–G26, §6 rule 25)

No token. Envelope from `utils/response.ts`. CORS: `PUBLIC_SITE_URL` and `CLIENT_URL`, no credentials. JSON bodies ≤ 32 KB.
Every **write** needs the solved challenge (`pow` object) and passes the `public-address` limit (20/hour per address);
writes with a contact also pass `public-contact`. 429 answers carry `retry_after` seconds. Validation errors: 400 with
`error: [{ field, message }]` — never the submitted values.

## Reads

| Route | Answer |
|---|---|
| `GET /specialties` | `{ version, regions: [{ slug, name, name_ar, anchor_key, parent, sort_order, specialties: [slug] }], specialties: [{ slug, name, name_ar, status, parent, children: [slug], summary, summary_ar, coverage: [{ text, text_ar, included }], is_featured, sort_order, request_count }] }` — no *declined*; `request_count` = qualified distinct leads rounded down to the ten when ≥ 10, else `null`. Cache 10 min. |
| `GET /plans` | `{ plans: [{ code, name, name_ar, price_monthly, price_yearly, currency, limits, module_keys, sort_order }] }` — active and public only. *(amended 2026-11-06, DOC-02: the amounts are VAT-exclusive SAR; checkout adds `BILLING_VAT_RATE` (15 %) on top, `server/src/shared/subscription-math.ts:39-45`, `server/src/modules/subscription/subscription.invoices.ts:66`. The landing pricing section carries only the note "Prices are indicative", `landing/src/i18n/en.ts:164`.)* |
| `GET /challenge` | `{ id, algorithm: "SHA-256", salt, challenge, max_number, expires_at, signature }` |

## Writes

`pow` = `{ id, salt, challenge, max_number, expires_at, signature, number }`.

### `POST /specialty-requests`

```json
{ "specialty": "dermatology", "specialty_text": null, "name": "…", "role": "doctor", "clinic_name": null,
  "country": "SA", "city": "Riyadh", "phone": "+9665…", "email": null, "need": null,
  "design_partner": false, "consents": { "contact": true, "marketing": false, "progress": true },
  "language": "ar", "attribution": { "utm": { "source": "…" }, "first_touch": { "path": "/", "specialty": "dermatology" } },
  "pow": { … } }
```

- `specialty` (registry slug) or `specialty_text` (≤ 100) required; `name` ≤ 120; `role` ∈ `owner|doctor|manager|other`;
  `country` supported ISO-2; one of `phone` / `email` required; `need` ≤ 280; `consents.contact` must be `true`.
- 200 `{ status: "received" }` or `{ status: "already_listed" }`.

### `POST /demo-requests`

`{ name, clinic_name, role, city, country, phone, email?, preferred_time: 'morning'|'afternoon'|'evening'|'any',
channel: 'call'|'whatsapp'|'video', specialty?, consents: { contact: true, marketing? }, language, attribution?, pow }`
→ 200 `{ status: "received" }`.

### `GET /unsubscribe?token=` → `{ status: "valid" | "invalid" }` · `POST /unsubscribe { token }` → `{ status: "unsubscribed" }` (400 invalid token). No bot check (the token is the proof).

### `POST /events`

`{ events: [{ name, props?, session_id, language, path }] }` (1–20) → 202 `{ status: "accepted", stored }`. Unknown names
and keys are dropped silently. Limited per address (300/hour), no bot check.

### `GET /signup` → `{ terms_version, link_hours }` (404 when `SIGNUP_ENABLED=false`) — the sign-up page's read.

### `POST /signup`

```json
{ "clinic_name": "…", "clinic_name_ar": null, "first_name": "…", "last_name": "…", "email": "…", "phone": "…",
  "password": "…", "country": "SA", "city": "…", "specialty": "dentistry", "terms_version": "2026-10-19",
  "accept_terms": true, "language": "ar", "attribution": {}, "pow": { … } }
```

→ 200 `{ status: "check_email" }` or `{ status: "sign_in_instead" }` (e-mail already a user). 400 for a specialty not
*available*/*partial* (`field: specialty`), a weak password, `accept_terms` not true or a stale `terms_version`.
404 when `SIGNUP_ENABLED=false`.

### `POST /signup/resend { email, pow }` → 200 `{ status: "check_email" }` always.

### `POST /signup/verify { token }`

→ 200 login payload (as `POST /api/v1/auth/login`: `token`, `user`, … plus the `clinic_rt` cookie) **or** a
factor challenge (`{ challenge: 'factor_setup', challenge_token }`) for the new Owner; `{ status: "already_verified" }`
when the clinic exists; 400 `errors.signup_token_invalid` for an unknown or expired token.

### `POST /invitations/accept { token, password }`

→ 200 login payload or factor challenge; 400 `errors.invitation_invalid` for a used, replaced or expired token or a weak
password (`field: password`).
