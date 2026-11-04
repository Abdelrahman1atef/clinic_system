# Contract: the `ZatcaGateway` port and its two implementations (063)

Lives in `server/src/shared/einvoicing/provider.ts` beside the platform's existing `EInvoicingProvider` (unchanged). The platform keeps using `EInvoicingProvider.submit`; the clinic feature uses `ZatcaGateway`. Both sandbox implementations share the one `setSandboxFailure` switch.

```ts
export interface UnitCredentials { certificatePem: string; secret: string }          // Basic auth: certificate = client id

export interface ZatcaGateway {
  readonly name: 'sandbox' | 'zatca';
  requestComplianceCsid(csrPem: string, otp: string): Promise<{ certificatePem: string; secret: string; requestId: string }>;
  submitComplianceDocument(xml: string, hash: string, uuid: string, creds: UnitCredentials): Promise<{ passed: boolean; pendingChecks: string[]; message?: string }>;
  requestProductionCsid(requestId: string, creds: UnitCredentials): Promise<{ certificatePem: string; secret: string; requestId: string; expiresAt: Date }>;
  renewProductionCsid(csrPem: string, otp: string, creds: UnitCredentials): Promise<{ certificatePem: string; secret: string; requestId: string; expiresAt: Date }>;
  report(xml: string, hash: string, uuid: string, creds: UnitCredentials): Promise<GatewayAnswer>;   // simplified
  clear(xml: string, hash: string, uuid: string, creds: UnitCredentials): Promise<GatewayAnswer & { clearedXml?: string }>; // standard
}
export type GatewayAnswer = { status: 'accepted' | 'rejected' | 'duplicate'; message?: string };
// Unreachable / timeout / 5xx => the call THROWS (the document stays pending and is retried); a 4xx validation refusal => status 'rejected'.
```

## `zatca` implementation

- Base URL by environment: `simulation` → `…/e-invoicing/simulation`, `production` → `…/e-invoicing/core`; the compliance-stage calls use the developer-portal / simulation path as ZATCA's current documentation says (research R10 item 4). Paths: `/compliance`, `/compliance/invoices`, `/production/csids`, `/invoices/reporting/single`, `/invoices/clearance/single`.
- Headers `Accept-Version: V2`, `Accept-Language: ar|en`, `Content-Type: application/json`; the OTP goes in an `OTP` header on the CSID calls; body fields `csr`, `invoiceHash`, `uuid`, `invoice` (base64 of the XML).
- Every call through `timedCall('zatca', operation, …)`; the log line carries the operation, status and duration only — never a body, certificate or secret.
- Timeouts: 10 s for onboarding, 8 s for report, 5 s for the post-commit clearance.

## `sandbox` implementation

Deterministic and in-process, for tests, demos and the clinic Sandbox environment: `requestComplianceCsid` accepts OTP `123456` (any other → rejected, `expired` OTP value `000000` → expired message); issues a self-signed test certificate; `submitComplianceDocument` passes each required type once and tracks `pendingChecks`; `requestProductionCsid` succeeds only after every check passed; `report` and `clear` follow `setSandboxFailure('none' | 'unavailable' | 'reject')` exactly as the platform sandbox does, and answer `duplicate` for a hash already seen. Sandbox documents are marked `environment = sandbox` and printed with the *test document* mark.

## Test doubles and vectors

- Unit tests for `ubl.ts` / `xades.ts` use fixed keys and times and compare with committed vectors (one invoice, one credit note, one with `VATEX-SA-HEA`); the SDK's own samples are used for the hash vector where their licence allows committing them, otherwise the hash is recomputed independently in the test with a second canonicaliser path.
- The architecture test asserts that nothing outside `shared/einvoicing` and the `clinic-einvoice` module imports `zatca-gateway.ts`, and that the platform modules do not import the clinic module.
