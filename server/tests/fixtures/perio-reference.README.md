# perio-reference.json

Hand-computed reference for the periodontal rules in `server/src/shared/perio.ts` (spec 019, research R3).
The client copies this file to `client/src/test/fixtures/` and asserts the same results from its mirror.

Keys:

- `exam_a` (earlier) and `exam_b` (later): arrays of `PerioToothInput`
  `{ tooth_number, skipped, mobility, furcation: {b,l,m,d}, sites: { mb|b|db|ml|l|dl: { probing_depth, gingival_margin, bleeding, suppuration } } }`.
  Only some teeth are listed; a tooth not listed simply contributes nothing.
  Covered: a skipped tooth carrying values (9 in A, ignored), unmeasured sites (a null depth, a null margin),
  a `+`-range depth (12), a negative margin (-1, -2), a tooth measured only in B (30), a tooth skipped in A only (9).
- `summary_a`, `summary_b`: expected `summarize(exam)` (percentages and means to one decimal).
- `summary_empty`: expected `summarize([])`.
- `compare`: expected `compareExams(exam_a, exam_b)`.
  - `changes`: only sites with a depth in both exams on teeth skipped in neither; ordered by tooth number, then
    `mb, b, db, ml, l, dl`. `flag` is `worse` at +2 mm or more, `better` at -2 mm or less, else `null`.
    `delta_cal` is null unless both exams have an attachment level.
  - `summary_delta`: `summary_b - summary_a` per key, rounded to one decimal for `bop_pct`, `mean_pd`, `mean_cal`
    and null if either side is null.
