# perio-reference.json

Hand-computed reference for the periodontal rules in `server/src/shared/perio.ts` (spec 019, research R3; 021
research R18 for the v1.16 additions). The client copies this file to `client/src/test/fixtures/` and asserts the
same results from its mirror; the server test fails when the two copies differ.

Keys:

- `exam_a` (earlier) and `exam_b` (later): arrays of `PerioToothInput`
  `{ tooth_number, skipped, mobility, furcation: {b,l,m,d}, sites: { mb|b|db|ml|l|dl: { probing_depth, gingival_margin, bleeding, suppuration } } }`.
  Only some teeth are listed; a tooth not listed simply contributes nothing.
  Covered: a skipped tooth carrying values (9 in A, ignored), unmeasured sites (a null depth, a null margin),
  a `+`-range depth (12), a negative margin (-1, -2), a tooth measured only in B (30), a tooth skipped in A only (9).
- `exam_c` (v1.16, MVP §10 P10–P13): the same shape plus `implant`, the recession set (`phenotype`, `ktw_b/l`,
  `miller_b/l`, `cej_visible_b/l`, `step_b/l`) and the site indices (`plaque`, `plaque_index`, `gingival_index`,
  `mpi`, `mbi`). Covered: plaque assessed on 9 sites (4 with plaque, one site left `null`), PI / GI on 4 sites, a
  skipped tooth carrying indices (9, ignored), Mombelli indices on an implant (30) and on a natural tooth (19, ignored
  by the summary but still an index set — the server refuses it on save), margins recorded without a depth, Cairo
  types RT1 (interproximal 0 and -1), RT2 (interproximal equal to the mid site) and RT3.
- `summary_a`, `summary_b`, `summary_c`: expected `summarize(exam)` (percentages and means to one decimal).
  P11 (`plaque_pct`, `mean_pi`, `mean_gi`, `mean_mpi`, `mean_mbi`, `recession_sites`) is `null` when no site was
  assessed for it; `recession_sites` counts sites with a margin > 0 among the sites with a margin, depth or not.
  `summary_c` by hand: 19 measured sites, depth sum 50 (2.6), CAL sum 54 (2.8), 2 bleeding (10.5 %); plaque 4/9
  (44.4 %), PI 6/4 (1.5), GI 7/4 (1.75 → 1.8), mPI 3/3, mBI 6/3, recession at 3 + 3 + 0 + 1 + 1 = 8 sites.
- `summary_empty`: expected `summarize([])`.
- `index_sets_a`, `index_sets_c`, `index_set_cases`: expected `indexSets(teeth)` — the P10 sets holding at least one
  value (skipped teeth count: their values are kept), in the order plaque, pi_gi, implant_indices, recession.
- `recession_cases`: `recessionOf(gingival_margin)` — the margin when > 0, else 0, null without a margin (P12).
- `cairo_cases`: `cairoType(exam_c tooth, side)` (P12) with the reason in `why`.
- `compare`: expected `compareExams(exam_a, exam_b)`.
  - `changes`: only sites with a depth in both exams on teeth skipped in neither; ordered by tooth number, then
    `mb, b, db, ml, l, dl`. `flag` is `worse` at +2 mm or more, `better` at -2 mm or less, else `null`; `class`
    spells the same read (`improved`/`stable`/`worse`). `delta_cal` is null unless both exams have an attachment
    level. `bop_a`/`bop_b` are the two exams' bleeding at that site.
  - `summary_delta`: `summary_b - summary_a` per key, rounded to one decimal for the percentages and means, and
    null if either side is null.
  - `closed_pockets` (v1.16 P22): sites now ≤ 4 mm without bleeding that were ≥ 5 mm, or 4 mm with bleeding
    (3/mb: 4 mm bleeding → 3 mm no bleeding; 3/db: 5 mm bleeding → 2 mm no bleeding).
  - `needs_treatment` (v1.16 P22): the later exam's sites ≥ 5 mm, or 4 mm with bleeding, deepest first
    (19/mb 10, 3/ml 6, 3/l 5, 8/b 4-with-bleeding).
