#!/bin/sh
# 079 WP-15 T122-05: the two readings the drill's verdict rests on - the comparison a cutover run reports, and whether that comparison says anything at all.
#
# Two empty results are equal, so without the shape check a restore that produced nothing would pass the row the drill exists to fail. Both live here rather
# than inside rehearse-local.sh so they can be exercised without a cluster: deploy/backup/tests/comparison-shape.test.sh carries one row per clause of the
# shape check - a good comparison, then one input per clause that must fail for that clause and no other - plus the reason the check exists and three
# inputs for comparison_of. A check that is only ever seen passing is not a check.
comparison_of() { # stdin = the CLI's JSON; echoes the comparison object, or empty when the run did not complete
  sed -n '/^{/,$p' | tr -d '\n' | sed 's/^[^{]*//' | \
    node -e 'let raw=""; process.stdin.on("data", (c) => raw += c).on("end", () => {
      try { const parsed = JSON.parse(raw); process.stdout.write(parsed.comparison ? JSON.stringify(parsed.comparison) : ""); } catch { process.stdout.write(""); }
    })'
}
# At least one branch, every branch carrying its four fields with the right types, both totals present as strings, and an after-total that is not zero. The
# zero total is the case the reviewer named: `>= 0` would pass an empty book, so the comparison of two empty books would be equal and the row would read
# "identical comparison" over nothing.
comparison_shaped() { # $1 = the comparison JSON; true when it says something
  printf '%s' "$1" | node -e 'let raw=""; process.stdin.on("data", (c) => raw += c).on("end", () => {
    try {
      const parsed = JSON.parse(raw);
      // No Array.isArray here on purpose: a branches that is not an array has no `every`, so the catch below refuses it and no JSON input can tell whether
      // the clause was there. The check is the catch, not a clause - do not re-add it. tests/comparison-shape.test.sh pins the refusal with its "branches
      // that is not an array" row; a clause nothing can reach is a clause nobody has seen work.
      const ok = parsed.branches.length > 0
        && parsed.branches.every((branch) => typeof branch.branchId === "string" && typeof branch.beforeValueMinor === "string"
          && typeof branch.afterValueMinor === "string" && typeof branch.agree === "boolean")
        && typeof parsed.beforeTotalMinor === "string" && typeof parsed.afterTotalMinor === "string"
        && Number(parsed.afterTotalMinor) > 0;
      process.exit(ok ? 0 : 1);
    } catch { process.exit(1); }
  })'
}
