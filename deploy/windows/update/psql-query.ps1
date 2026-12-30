# The one place this tree writes a psql invocation.
#
# Windows' psql does not permute its arguments. The flags have to come before the connection string, and anything after the dbname is an "extra
# command-line argument" that is ignored. So `psql -t -A -c '<query>' $url` runs the query, while `psql $url -t -A -c '<query>'` runs nothing: psql reads an
# empty stdin, prints a warning per ignored argument and exits 0. A caller that trusts the exit code learns nothing, and a caller that treats the output as
# rows learns whatever the warnings said.
#
# That has now happened three times in this tree. `verify-update.ps1` and `prove-update-gate.ps1` each wrote the invocation by hand, each got the order
# right the hard way (their first runs read an empty migration history), and each carries its own copy of `Get-LibpqUrl` beside it. The apply lane wrote a
# third copy with the connection string first, and its own lane redded on the membership rule with `psql: warning: extra command-line argument "-A"
# ignored` in the log - the rule doing its job on a step that had run no query at all.
#
# Why reading the source did not catch it: a wrong-order invocation is green on Linux and red only on Windows. The Linux build of psql permutes its
# arguments the way `getopt` does, so `psql $url -t -A -c '<query>'` runs the query there and passes; the Windows build does not permute, so the same line
# runs nothing. Every check on this side of the lane would have agreed with the broken line, which is why the lane is the judge and why the order is
# asserted as source rather than inferred from a passing run.
#
# A rule that has to be remembered in three places gets remembered differently, so it is written once here and the three call it. What keeps it that way
# is `server/tests/deploy/apply-lane.test.ts`: it reads this file for the order and reads the callers to check that none of them writes the invocation
# itself.

# A connection string goes through one door before psql sees it: libpq refuses Prisma's query parameters outright (`invalid URI query parameter:
# schema`), and every `.env` this installation writes carries `?schema=public`. The list is `libpqUrl`'s list in `server/src/recovery/rehearsal.ts`,
# because two lists that drift are two answers to the same question.
function Get-LibpqUrl {
  param([string]$Url)
  $refused = @('schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout')
  $queryAt = $Url.IndexOf('?')
  if ($queryAt -lt 0) { return $Url }
  $base = $Url.Substring(0, $queryAt)
  $kept = @()
  foreach ($pair in $Url.Substring($queryAt + 1).Split('&')) {
    if ($pair -eq '') { continue }
    if ($refused -contains $pair.Split('=')[0]) { continue }
    $kept += $pair
  }
  if ($kept.Count -eq 0) { return $base }
  return $base + '?' + ($kept -join '&')
}

function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

# Flags first, the connection string last. Read the header.
#
# stderr is discarded rather than merged into the rows: a caller parses every line this returns as a migration name, and `2>&1` would put a warning there.
# The cost is that a failure reports its exit code without psql's own words, which is the trade the gate already made before this file existed.
function Invoke-PsqlQuery {
  param(
    [Parameter(Mandatory)][string]$Psql,
    [Parameter(Mandatory)][string]$DatabaseUrl,
    [Parameter(Mandatory)][string]$Query
  )
  $lines = @(& $Psql -t -A -c $Query $DatabaseUrl 2>$null)
  return @{ Code = $LASTEXITCODE; Lines = $lines }
}
