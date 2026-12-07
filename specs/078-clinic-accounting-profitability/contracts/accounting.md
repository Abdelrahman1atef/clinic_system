# Accounting contracts

## Journal effects

Amounts below exclude tax unless specified. Split approved output tax into a liability and recoverable input tax into its own asset. Nonrecoverable purchase tax follows the cost of the underlying line. Retain invoice issue-time tax evidence. An unknown tax classification on money already accepted leaves gross cash recorded and the patient advance pending classification.

| Source | Debit | Credit |
|---|---|---|
| Opening | Opening assets and other debit balances | Opening liabilities, equity and other credit balances |
| Patient advance | Drawer/bank/processor clearing | Patient advances, and tax payable if determined |
| Invoice before delivery | Patient/insurer AR | Deferred service obligation and applicable tax |
| Apply advance | Patient advances | Invoice AR |
| Approved delivery | Deferred obligation up to covered amount, then unbilled asset | Earned service revenue |
| Bill delivered work | Patient/insurer AR | Unbilled asset and tax payable |
| Ordinary receipt | Drawer/bank/processor clearing | Patient/insurer AR or unapplied insurer liability |
| Credit | Earned revenue reduction and/or deferred obligation, applicable tax reversal | AR up to amount owed, then credit payable |
| Use credit | Credit payable | Target AR on application, drawer/bank on cash refund |
| Payment correction | AR reinstated | Actual cash returned |
| Denial | Revenue reduction, patient AR or credit loss per approved evidence | Insurer AR. Appeal keeps the balance under review |
| Supplier stock receipt | Inventory at provisional cost | Received goods awaiting bill |
| Matched bill | Clear receipt accrual, allocate signed price variance to stock and cost, recoverable tax | Supplier AP |
| Nonstock bill | Expense, prepaid asset or capital asset by line, recoverable tax | Supplier AP |
| Pay supplier or worker | AP or payroll payable | Bank or named drawer |
| Consumption / waste | Service cost / loss | Stock at carrying cost |
| Payroll accrual | Clinical cost or admin expense | Payroll payable |
| Rent release / depreciation | Expense by function | Prepayment / accumulated depreciation |
| Gross card settlement | Bank net and processing fee | Processor clearing gross |
| Funding / borrowing | Bank | Owner capital / loan liability |
| Debt service / drawings | Principal liability plus interest expense / owner equity | Bank |
| Physical handover | Destination cash | Source cash |
| Asset disposal | Proceeds and accumulated depreciation plus any loss | Asset cost plus any gain |

For unconditional earned consideration use unbilled receivables. Conditional rights use contract assets until unconditional. Use a documented approved performance date in the book timezone for procedures and milestones, clinical confirmation of delivery for consultations. A later confirmation keeps its effective date. Unmapped or ambiguous delivery waits in review. Recognize only net changes for corrected delivery. A standalone price revision reuses the prior obligation chain. Separate retained patient credits from advances for future service. Reverse payer allocations on insurer correction. A physical bank return requires its own actual movement. Never infer a second cash movement from settlement summary or bank match.

Feature 078 Owner policy (2026-12-04): patient credit retention does not create revenue or cash. Tax-bearing credit notes use the tax and payer allocations frozen on the original invoice line; applying or moving credit only transfers the credit liability against an eligible same-patient, same-branch receivable. Every credit movement keeps immutable source and destination references, amount, currency, actor, reason, idempotency key, and accounting source-event linkage. Cross-patient, cross-branch, cross-tenant, and insurer-to-patient transfers are prohibited. An advance reversal is a distinct linked inverse movement and is allowed only after all dependent applications/refunds/retained-credit movements have been reversed in authorized order.

## Cost and reconciliation conventions

Valuation pool is item/location, one method per book. Serialize moves per pool in effective-time order with stable sequence ties. Refuse negative stock pending receipt correction. Transfer quantity and carrying cost together. Reverse returns against original cost. Match partial quantities and split actual invoice price differences across affected stock and movements using FIFO links or recalculated moving averages. Review unmatched quantities. Post documented loss or write-down separately. Method conversion requires reconciled balances and a versioned effective date.

Straight-line schedules use equal full monthly installments for whole calendar-month terms. For partial months weight each month by covered days divided by days in that month and normalize weights over the term. Start depreciation on in-service date, stop before disposal date, cap at cost less residual. Put the rounding remainder in the last installment. Record maintenance as expense and approved improvements as capital additions with separate effective schedules. Complex leases and income taxes use supported approved journals. Avoid direct manual posting to control accounts. Corrections go through linked detailed items. Approved shared costs use conserved weights and separate management allocation dimensions.

Payroll eligibility defaults to net earned amount or receipts allocated to delivered work per signed version. Match applications and refunds to original earnings once. Unknown provider split or contract goes to review. Bank matching supports one-to-many and many-to-one, with explicit fees. Deduplicate by bank account and source transaction ID, or statement ID/line with overlapping date/amount/reference candidates reviewed before posting. Payroll import uses source batch/row plus employee/period/component business key. Preview, apply valid independently balanced items, retain conflicts for review, and replay stored outcomes.

## Period transitions and concurrency

Source capture and posting accept effective dates from the book cutover onward. Source integrations skip historical activity before calling accounting so existing clinic workflows can continue. Independently documented cutover entries may establish nonzero opening balances. Record actual new cash movements under the normal custody rules and use the review workflow when their accounting classification needs evidence.

Open → in review → published. A reviewer can return a period to open. Use a transaction-scoped per-book/period lock shared by source capture and posting and exclusive for close. Acquire multiple periods in chronological order. Freeze a cutoff while holding exclusive access, check captured events, source completeness, open-item controls, custody/bank differences, cost schedules, exceptions and independent approval in the publishing transaction. Any unresolved balance-affecting item keeps the result provisional. An outstanding receivable or documented timing difference can carry forward. An event arriving after publication records a late exception. Keep clinical activity available. Ordinary late estimates or accrual settlements post in the open month by effective policy. For material errors the actual Owner records a reason, reopens affected closed months newest first, flags dependent results under revision, then independently reapproves oldest first. Each publication stores the previous revision and its evidence.

## Access and API

| Operation | Default and boundary |
|---|---|
| Book setup and delegation | Actual Owner within entity. Delegate finance duties by explicit grants. |
| Prepare, reconcile, preview imports | Accountant within assigned branches. Payroll detail requires separate grant. |
| Approve, release outgoing payment | Delegated finance approver or Owner, different person from preparer on this revision. Change to amounts, allocation, payee or account invalidates approval. Approved source authorizes its derived journal. |
| Close / reopen | Entity-wide approver independent of close preparer / actual Owner only. |
| View / export | Owner or expressly authorized finance staff. Separate export grant plus underlying row and field scope. Omitted branch selects active branch for limited users. Consolidation needs all-branch access. |
| Clinical, cashier, support | Existing collection and care permissions. No automatic payroll or accounting rights. Deny support accounting writes, sensitive detail, downloads and exports. |

Under /api/v1/accounting expose book, accounts, openings, deliveries, advances, supplier-bills, receipts, stock-movements, payroll, contracts, assets, bank-statements, reconciliations, journals, exceptions, periods and reports. List/detail GET scoped before query. POST creates drafts or source commands. POST /{resource}/{id}/submit, /approve or /reverse uses expected revision and reason for correction. POST /imports/preview and /imports/{id}/apply return row outcomes. POST /periods/{id}/close and /reopen return status and publication version. GET /reports/{kind} takes period, revision and permitted branch/dimensions, with CSV or bilingual presentation. Source drill-down and download reauthorize at read. Include revision and resolved visibility in cache keys. Use existing API envelope, locale keys and decimal strings. Money commands require durable idempotency key and payload hash, same request returns prior result, changed payload or stale revision returns 409, invalid financial input 422, missing grant 403, inaccessible entity 404.

`POST /accounting/openings` activates a prepared book. The body has `bookId`, `lines` (account and branch IDs, debit and credit), and `items` (account and branch IDs, source kind and ID, and signed amount). The amount fields are `debitMinor`, `creditMinor`, and `signedMinor` and take base-10 minor-unit strings. The book is the operation identity, so a repeated submission of the same opening returns the existing journal without creating a second one. Empty arrays activate a zero-opening book and return a null journal ID. Activation fixes the book currency even for a zero opening.

`POST /accounting/book` prepares the clinic's book with `cutover_day`, `fiscal_start_month`, `stock_method` and its bilingual account definitions. Currency, minor digits and timezone come from the clinic. `GET /accounting/book` returns the book and each account's signed debit-minus-credit balance as `balance_minor`. `PUT /accounting/book/reminders` sets the applicable pending reminders from `deposit_tax`, `prior_corrections`, `payer_terms` and `doctor_contracts`. Reminders can remain pending after activation.
