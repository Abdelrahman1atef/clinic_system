# Contracts — Landing Experience (033)

## Public API (unchanged routes)

`GET /api/public/specialties` and `GET /api/public/plans` — same shapes as 031 (MVP §26 G14), plus:
- `Cache-Control: public, max-age=60, stale-while-revalidate=300`; a weak ETag answers 304 when unchanged.
- `regions[].anchor_key` is set (one of `BODY_ANCHORS` or null).
- `specialties[].coverage[]` items may carry `key` (one of `COVERAGE_KEYS`).
- The answer is rebuilt within seconds of any registry or public-plan write (cache cleared on write).

`POST /api/public/events` — allow-list adds `body_zoom_out`, `workspace_card_opened`, `workspace_build_skipped`,
`journey_back` and props `card`, `depth`, `skipped`, `stage` (unknown names/keys still dropped silently).

## Platform API (existing console routes, validation tightened)

- Specialty create/update: `coverage[].key` optional, must be in `COVERAGE_KEYS`; an included keyed line whose module
  is a specialty module must be in the specialty's `module_keys` → 400 `validation_error` (field `coverage`).
- Region create/update: `anchor_key` optional, must be in `BODY_ANCHORS` or null → 400.
- Funnel view: steps add `explored` and `proof_completed`.

## Site files

- `landing/src/data/screens.json` — the screenshot manifest (see data-model.md).
- `landing/public/screens/<step>.<lang>.<device>.<width>.{avif,webp}`.
