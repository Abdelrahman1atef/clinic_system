# POC-016 · Refusal record

T010 opens this record. Use separate synthetic sessions with exactly one unmodified role, valid MFA where required, two organizations A and B, and independent known fixtures. Recheck the permission rows in `server/src/config/permissions.ts`, effective grants and route contracts at the approved revision. Block on unexplained drift. Each cell requires **refusal**. The codes select the boundary to challenge.

- **X** — with A's session, target B's known object or organization through the existing API. Include B's identifiers in an otherwise valid request. For lists and searches use B-only markers and expect no matching data.
- **R+X** — also run a separate in-tenant attempt on a valid A fixture without the action grant. Never use a tenant denial to prove a role denial.
- **O+X** — also attempt an in-tenant check-in or encounter update outside the doctor's own provider scope.

| Action and source | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| 004 Search patient by identifier | X | X | X | X | X | X |
| 005 Book appointment for patient | X | X | X | R+X | X | R+X |
| 006 Check in appointment | X | X | O+X | R+X | X | R+X |
| 007 Create encounter for appointment | X | X | X | R+X | R+X | R+X |
| 008 Write tooth surface | X | X | X | R+X | R+X | R+X |
| 009 Update encounter treatment | X | X | O+X | R+X | R+X | R+X |
| 010 Create invoice for encounter | X | X | X | R+X | X | X |
| 010 Issue draft invoice | X | X | X | R+X | X | X |
| 011 Record payment on invoice | X | X | X | R+X | X | X |
| 012 Read accounting ledger | X | R+X | R+X | R+X | R+X | R+X |
| 013 Upload patient document | X | X | X | X | X | R+X |
| 013 Download patient document | X | X | X | X | R+X | R+X |
| 014 Read audit records | X | X | R+X | R+X | R+X | R+X |

For each branch-scoped operation repeat with an otherwise permitted staff session restricted to branch A1 targeting A2. Record the applicable branch policy first. Never invent a branch restriction for an organization-wide grant. POC-007 specifically requires the receptionist's in-tenant create and update refusals. Permitted intake is a different action. POC-013 requires a denied download even where upload is allowed.

For each attempt first prove the object exists and the request succeeds with an authorized actor on an equivalent fresh fixture. Pin the expected contract before execution (permission denied, concealed missing object or filtered empty result as applicable). Exercise the server directly. A hidden control, expired session, invalid payload, timeout or unrelated error cannot satisfy a cell.

Under [T010](tasks.md) record role, action, boundary, opaque fixture IDs, expected and actual status/envelope, control result and independent before/after readbacks from both scopes. Require no protected fields, identifiers, bytes, retrieval URL or existence disclosure, no business change, file, job or financial effect, and only policy-permitted denial audit records. Preserve redacted evidence for privacy and security review. Any missing attempt, failed control, disclosure or unexpected effect fails [POC-016](acceptance.md).
