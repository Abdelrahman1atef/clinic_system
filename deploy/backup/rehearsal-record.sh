#!/bin/sh
# T040-01 (079 WP-05): the record of a recovery rehearsal, against the §19.4 objectives.
#
# A rehearsal that prints PASS at the end is a claim; this writes the evidence down, one row per objective, with what was measured, what the
# target was, the verdict and where the number came from. It is deliberately a separate, dumb program: the rehearsal feeds it rows and it
# renders them, so the format is testable without Docker and a rehearsal cannot quietly drop an objective it did not measure.
#
#   rehearsal-record.sh [--json] < objectives.txt > record.md
#
# Input, one objective per line, pipe-separated (a line starting with `#` and a blank line are ignored):
#   name|target|measured|verdict|evidence
# `verdict` is PASS, FAIL, or empty. An empty verdict never becomes PASS: with no measurement it is rendered NOT MEASURED, with one it is
# NO VERDICT, and both fail the record. A number is evidence, not a judgement - a row whose producer did not judge the objective has not shown
# it, and inferring PASS from a measurement is the false OK this file exists to prevent. Any other value is recorded as INVALID and fails.
#
# Exit: 0 when every row is PASS, 1 otherwise. The record is written either way - a failed rehearsal is kept, which is why records exist.
set -eu

JSON=0
if [ "${1:-}" = "--json" ]; then JSON=1; fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cat >"$WORK/in"
# A last line with no trailing newline is a line: `read` returns non-zero on it and the loop would drop the final objective silently, which is
# the one failure a record must not have.
printf '\n' >>"$WORK/in"

FAILED=0
COUNT=0
: >"$WORK/rows"
while IFS='|' read -r NAME TARGET MEASURED VERDICT EVIDENCE; do
  case "${NAME:-}" in ''|'#'*) continue ;; esac
  COUNT=$((COUNT + 1))
  case "${VERDICT:-}" in
    PASS) ;;
    FAIL) FAILED=1 ;;
    '')
      # A measurement is not a verdict. The number stays in the record - it is evidence - but nothing infers a judgement from it.
      if [ -n "${MEASURED:-}" ]; then VERDICT="NO VERDICT"; else VERDICT="NOT MEASURED"; fi
      FAILED=1
      ;;
    *)
      # Anything else is a producer bug, not a pass. The value is kept so the record shows what was actually written.
      VERDICT="INVALID (${VERDICT})"
      FAILED=1
      ;;
  esac
  printf '%s\t%s\t%s\t%s\t%s\n' "$NAME" "${TARGET:--}" "${MEASURED:-}" "$VERDICT" "${EVIDENCE:-}" >>"$WORK/rows"
done <"$WORK/in"

if [ "$COUNT" = "0" ]; then
  echo "rehearsal-record: no objectives on stdin — a record with nothing in it is not a record" >&2
  exit 1
fi

RESULT=$([ "$FAILED" = "0" ] && echo PASSED || echo FAILED)

if [ "$JSON" = "1" ]; then
  printf '{\n  "objectives": [\n'
  awk -F'\t' '{ printf "%s    {\"objective\": \"%s\", \"target\": \"%s\", \"measured\": \"%s\", \"verdict\": \"%s\", \"evidence\": \"%s\"}", (NR > 1 ? "," : ""), $1, $2, $3, $4, $5 }' "$WORK/rows"
  printf '\n  ],\n  "result": "%s"\n}\n' "$RESULT"
else
  printf '# Recovery rehearsal record\n\n'
  printf 'Objectives from `master-plan-r3.md` §19.4. Every row names the target it is measured against and where its number came from.\n\n'
  printf '| Objective | Target | Measured | Verdict | Evidence |\n| --- | --- | --- | --- | --- |\n'
  awk -F'\t' '{ printf "| %s | %s | %s | %s | %s |\n", $1, $2, ($3 == "" ? "—" : $3), $4, ($5 == "" ? "—" : $5) }' "$WORK/rows"
  printf '\n**Result: %s**\n' "$RESULT"
  if [ "$FAILED" != "0" ]; then
    printf '\nA failed or incomplete rehearsal is recorded rather than discarded: the failures are the evidence, and an objective nobody\nmeasured is not a pass.\n'
  fi
fi

[ "$FAILED" = "0" ] || exit 1
