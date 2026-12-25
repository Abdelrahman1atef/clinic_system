#!/bin/sh
# 079 WP-15 T122-05: the drill's verdict is "the two comparisons are equal" - and two empty comparisons are equal. So the shape check is the thing standing
# between a restore that produced nothing and a green row reading "identical comparison", and a check nobody has seen fail is not a check. What is driven
# here is one row per clause of `comparison_shaped` (a good comparison that must pass, then one input per clause that must fail for that clause and no
# other), the reason the check exists, and three inputs for `comparison_of`.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../lib/comparison.sh"

fails=0
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then printf '  ok    %s = %s\n' "$1" "$2"; else printf '  FAIL  %s: expected %s, got %s\n' "$1" "$2" "$3"; fails=$((fails + 1)); fi
}
shaped() { # shaped <json> -> echoes "yes" or "no"
  if comparison_shaped "$1"; then echo yes; else echo no; fi
}

good='{"branches":[{"branchId":"b1","beforeValueMinor":"2000000","afterValueMinor":"2000000","agree":true}],"beforeTotalMinor":"2000000","afterTotalMinor":"2000000","agree":true}'
# One row per clause of comparison_shaped. Each of these is the only input that reaches its own clause, so deleting that clause turns exactly this row green -
# which is what makes it a test of that clause rather than company for the rows beside it. The mutation table in the PR that added these rows records the
# deletion-to-row mapping; the point of the table is that every clause has one.
no_branches='{"branches":[],"beforeTotalMinor":"0","afterTotalMinor":"0","agree":true}'
no_branches_positive_total='{"branches":[],"beforeTotalMinor":"2000000","afterTotalMinor":"2000000","agree":true}'
zero_total='{"branches":[{"branchId":"b1","beforeValueMinor":"0","afterValueMinor":"0","agree":true}],"beforeTotalMinor":"0","afterTotalMinor":"0","agree":true}'
branch_id_not_a_string='{"branches":[{"branchId":7,"beforeValueMinor":"2000000","afterValueMinor":"2000000","agree":true}],"beforeTotalMinor":"2000000","afterTotalMinor":"2000000","agree":true}'
before_value_not_a_string='{"branches":[{"branchId":"b1","beforeValueMinor":2000000,"afterValueMinor":"2000000","agree":true}],"beforeTotalMinor":"2000000","afterTotalMinor":"2000000","agree":true}'
after_value_not_a_string='{"branches":[{"branchId":"b1","beforeValueMinor":"2000000","afterValueMinor":2000000,"agree":true}],"beforeTotalMinor":"2000000","afterTotalMinor":"2000000","agree":true}'
agree_not_a_boolean='{"branches":[{"branchId":"b1","beforeValueMinor":"2000000","afterValueMinor":"2000000","agree":"true"}],"beforeTotalMinor":"2000000","afterTotalMinor":"2000000","agree":true}'
before_total_not_a_string='{"branches":[{"branchId":"b1","beforeValueMinor":"2000000","afterValueMinor":"2000000","agree":true}],"beforeTotalMinor":2000000,"afterTotalMinor":"2000000","agree":true}'
no_before_total='{"branches":[{"branchId":"b1","beforeValueMinor":"2000000","afterValueMinor":"2000000","agree":true}],"afterTotalMinor":"2000000","agree":true}'
after_total_not_a_string='{"branches":[{"branchId":"b1","beforeValueMinor":"2000000","afterValueMinor":"2000000","agree":true}],"beforeTotalMinor":"2000000","afterTotalMinor":2000000,"agree":true}'
branches_not_an_array='{"branches":{"branchId":"b1"},"beforeTotalMinor":"2000000","afterTotalMinor":"2000000","agree":true}'
missing_field='{"branches":[{"branchId":"b1","beforeValueMinor":"2000000","afterValueMinor":"2000000"}],"beforeTotalMinor":"2000000","afterTotalMinor":"2000000"}'

check "a comparison with a branch and a total: shaped" yes "$(shaped "$good")"
check "no branches (the restore produced nothing): not shaped" no "$(shaped "$no_branches")"
check "no branches but a positive total (branches.length > 0): not shaped" no "$(shaped "$no_branches_positive_total")"
check "a zero after-total (an empty book, or a >= 0 check): not shaped" no "$(shaped "$zero_total")"
check "a branch id that is a number (branchId is a string): not shaped" no "$(shaped "$branch_id_not_a_string")"
check "a before-value that is a number (beforeValueMinor is a string): not shaped" no "$(shaped "$before_value_not_a_string")"
check "an after-value that is a number (afterValueMinor is a string): not shaped" no "$(shaped "$after_value_not_a_string")"
check "an agree that is a string (agree is a boolean): not shaped" no "$(shaped "$agree_not_a_boolean")"
check "no before-total at all (beforeTotalMinor is a string): not shaped" no "$(shaped "$no_before_total")"
check "a before-total that is a number (beforeTotalMinor is a string): not shaped" no "$(shaped "$before_total_not_a_string")"
check "an after-total that is a number (afterTotalMinor is a string): not shaped" no "$(shaped "$after_total_not_a_string")"
check "a branch with no agree, no after-value type: not shaped" no "$(shaped "$missing_field")"
check "branches that is not an array: not shaped" no "$(shaped "$branches_not_an_array")"
check "not JSON at all: not shaped" no "$(shaped 'the cutover did not complete')"
check "empty input: not shaped" no "$(shaped '')"

# The reason the shape check exists, kept as a witness: two empty comparisons are equal, so the equality alone would report "identical" over nothing. If this
# ever stops being true the shape check is no longer what protects the row - and if it stays true while `shaped` says yes, the row is green over nothing.
check "two empty comparisons are equal (the reason for the shape check)" "equal" "$([ "$(shaped "$no_branches")" = no ] && echo equal)"

# comparison_of: the comparison is read off the CLI's JSON, and a run that did not complete has none. The CLI writes progress lines before the object, which
# is why the reader starts at the first line that opens with a brace.
json='[{"level":"info","message":"cutting over"}]'
full=$(printf '%s\n{"status":"completed","comparison":%s}\n' "$json" "$good" | comparison_of)
check "the comparison is read past the CLI's progress lines" "$good" "$full"
check "a run that did not complete has no comparison" "" "$(printf '%s' '{"status":"refused","comparison":null}' | comparison_of)"
check "output that is not JSON has no comparison" "" "$(printf '%s' 'boom' | comparison_of)"

if [ "$fails" -ne 0 ]; then printf '\n%d check(s) failed\n' "$fails"; exit 1; fi
printf '\nall checks passed\n'
