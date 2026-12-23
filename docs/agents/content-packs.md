# Pre-recorded clinic content that updates with the product

Decision record, 24 December 2026. Owner request (23 Dec): the product ships ready-made content — the suggested wording, the service catalogue, the allergy list, anything a new clinic would otherwise type — so an owner adds nothing himself; and when that content is revised in a later version, the clinic receives the revision instead of keeping whatever shipped on the day it was installed.

## The problem, precisely

Content is already shipped in code (`*.seed.ts`) and applied to a clinic at creation and at every boot. Two rules make it safe today and useless tomorrow:

- `clinical-catalog.service.ts` (`seedEntriesIn`) and `text-suggestion.service.ts` (`seedOrganization`) insert only the entries whose `seed_key` the clinic does not have. Existing rows are never updated (#604).
- Nothing records *which* shipped content a row was written with. So even if we wanted to update, the server cannot tell "the clinic edited this" from "this is the version we shipped two releases ago".

A correction — a mistyped ICD-10 title, a reworded sentence, a safer post-operative instruction — reaches only clinics created after the fix. Every running clinic keeps the old text for the life of the installation. And a seeded English name cannot even be corrected by hand: the API locks it (#602).

## The decision

**Every seeded row carries the fingerprint of the content the product shipped when it last wrote that row. An update writes a row only if its content still matches that fingerprint.**

Add `seed_hash VarChar(64) NULL` to `clinical_catalog_items` and `text_suggestions`. The fingerprint is the SHA-256 of the canonical JSON of exactly the fields the pack ships and an update would write.

At every reconcile (organisation creation, and the boot pass in `provisionAllOrganizations`):

| The row | Its content vs `seed_hash` | What happens |
| --- | --- | --- |
| does not exist | — | insert it (today's behaviour) |
| deleted or switched off by the clinic | — | leave it alone; never resurrect it |
| matches `seed_hash` | the clinic never changed what we shipped | **write the new content**, set the new fingerprint |
| differs from `seed_hash` | the clinic edited it | **never write it**; list it as an update the owner decides on |
| `seed_hash` is NULL | unknown (seeded before this change) | if the content matches the pack, adopt the fingerprint and touch nothing; otherwise treat as edited |

The invariant this buys: **the product never overwrites a word a clinic wrote.** It only ever replaces content that is still byte-for-byte what it shipped.

### Why this shape and not the alternatives

- **Overwrite on release** destroys clinic edits. A clinic's wording is clinical text a doctor chose; a product update must not silently rewrite a post-operative instruction.
- **Insert-only (today)** means content rots: #604.
- **A `modified_at` comparison** cannot tell "we shipped v2 and they still have v1" from "they edited v1", and it treats a re-save of unchanged text as an edit.
- **An overrides table** doubles every read path and every unique constraint, for content that is usually identical to the shipped copy.
- **Storing the full previous version per row** gives diffs nobody asked for; the base fingerprint answers the only question the merge asks.

### The clinic's side of a conflict

A conflict is listed for the owner with both texts side by side: *yours* and *the new wording*. Two actions:

- **Use the new wording** — writes the shipped content, sets the new fingerprint.
- **Keep mine** — sets the new fingerprint and changes no text. The entry stops being offered until the pack changes that entry again.

"Keep mine" is what makes the loop stable: it records that this clinic has decided, so the same difference is not raised every release.

### What an update never changes

`is_active`, `sort_order` and `deleted_at` are the clinic's state, not the pack's. They are excluded from the fingerprint and are never written by an update. An entry the clinic switched off stays off with the corrected text in place, ready if they switch it back on.

### Content sets this covers now

- `clinical_catalog_items` — allergies, diagnoses, symptoms, signs, chronic conditions. Editable by the clinic: Arabic name, synonyms, chart mapping. Shipped and correctable by an update: English name, code, and the same editable fields (#602).
- `text_suggestions` — the suggested wording for every field, both languages.

The same mechanism fits the drug catalogue, prescription sets, message templates and document wording; each is a later slice, not a different design.

### Not covered yet, and why

- **Services / price list.** `services` has no seed key: seeding matches on the English name, so a rename makes the next boot insert the service again (#603). The merge needs a stable identity before it can decide anything, so the seed key comes first.
- **Owner-facing UI.** The API is the first slice; the panel that shows the two texts and the two actions follows.

## How a clinic sees it

Two endpoints per pack, behind the permission that already guards its write path:

```
GET  /api/v1/clinical-catalog/content-updates          entries where both sides changed
POST /api/v1/clinical-catalog/content-updates/:seed_key/apply | /keep
GET  /api/v1/text-suggestions/content-updates
POST /api/v1/text-suggestions/content-updates/:seed_key/apply | /keep
```

The clinical-content page carries a card above its tabs: each entry shows *yours* beside *the new wording*, with "use the new
wording" or "keep mine" per entry and one bulk action, because on the first version that ships corrections an established
clinic sees every entry whose shipped text changed since it was installed. The card renders nothing when there is nothing
to decide.

`apply` writes the shipped content over the clinic's; `keep` records the new fingerprint and changes no text. Both are
audited against the row they changed - the generic middleware audits by `:id`, and these routes carry a seed key, so the
controller records the entry itself. Each reconcile logs one line per pack with what it added, updated and left for review.

## What must be true when this is done

1. A clinic created on version N, untouched, has the content of version N+1 after the update — with no action by anyone.
2. A clinic that edited an entry keeps its text after the update, and the entry appears once in the owner's list.
3. A clinic that deleted or switched off an entry does not get it back.
4. Running the reconcile twice changes nothing the second time.
5. No row is ever written whose content differs from its `seed_hash` — the guard is proved by a test that mutates it and watches the test fail.
