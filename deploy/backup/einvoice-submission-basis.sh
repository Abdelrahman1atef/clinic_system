#!/bin/sh
# T040-01 (079 WP-05): what the rehearsal can honestly say about duplicate external submissions, from the e-invoice configuration it read.
#
#   einvoice-submission-basis.sh <environments>
#
# `<environments>` is the distinct set of `einvoice_units.environment` values in the source database, comma-separated (`sandbox`,
# `simulation`, `production`, or a combination), `none` when the table holds no rows, or `query failed` when it could not be read.
#
# Prints three lines: measured, verdict, evidence. It is a separate program so the mapping is pinned by tests instead of reasoned about at
# review time - the values are the enum's own (`EInvoiceEnvironment`, schema.prisma), and the failure cases are distinct facts, not one bucket.
#
# The distinction that matters: "no live submission path" (nothing was sent to the tax authority, so nothing could be duplicated) is not the
# same claim as "a provider is live and this rehearsal does not count duplicates", and neither is the same as "the configuration could not be
# read". Only the first is a pass.
set -eu

ENVIRONMENTS=${1:-}

case "$ENVIRONMENTS" in
  none|sandbox)
    printf '%s\n' 'no live submission path'
    printf '%s\n' 'PASS'
    printf '%s\n' "einvoice_units is '$ENVIRONMENTS': sandbox is the tax authority's test endpoint, so nothing was submitted to the authority and no duplicate could arise. This row records the absence of a live submission path, not a count of duplicates observed."
    ;;
  *simulation*|*production*)
    printf '%s\n' ''
    printf '%s\n' 'FAIL'
    printf '%s\n' "einvoice_units is '$ENVIRONMENTS', so a submission to the tax authority can happen and this rehearsal does not count duplicates"
    ;;
  *)
    printf '%s\n' ''
    printf '%s\n' 'FAIL'
    printf '%s\n' "the e-invoice configuration could not be read ('$ENVIRONMENTS'), so this rehearsal does not measure duplicates"
    ;;
esac
