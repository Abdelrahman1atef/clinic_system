# Quickstart: validating clinic e-invoicing (063)

Everything below runs on the disposable test stack (Postgres 5434, Redis DB 8) and the in-process sandbox — never the owner's 5433 database. A real ZATCA simulation walk is a separate manual step (end of this file).

## 1. Automated checks (when implemented)

```powershell
cd server
$env:DATABASE_URL = '<disposable 5434 url>'; $env:REDIS_DB = '8'
npx prisma generate
npm run typecheck
# one Jest process per file:
npx jest tests/einvoicing/ubl.test.ts            # builder vectors, tags, BR rules
npx jest tests/einvoicing/xades.test.ts          # hash transform, signature, certificate chain
npx jest tests/einvoicing/csr.test.ts            # secp256k1 CSR, subject fields
npx jest tests/einvoicing/chain-concurrency.test.ts   # 1,000 concurrent issues: no gap, no fork (SC-003)
npx jest tests/einvoicing/issue-flow.test.ts     # cash, citizen (Z + HEA + national ID), non-citizen, credit note, switch off, before onboarding
npx jest tests/einvoicing/report-worker.test.ts  # pending, unavailable, reject, 20 h / 24 h notices, duplicate answer
npx jest tests/einvoicing/onboarding.test.ts     # OTP, checks, production CSID, renew, revoke
npx jest tests/einvoicing/permissions.test.ts tests/einvoicing/isolation.test.ts tests/einvoicing/no-secret-leak.test.ts
npx jest tests/migrations/clinic-einvoicing.test.ts tests/architecture/clinic-einvoice.test.ts tests/architecture/rls-bypass-migrations.test.ts
cd ../client; npm run typecheck; npm test -- --run AdminEInvoicing; npm run lint; npm run build:check
```

## 2. Manual walk on the dev stack (sandbox)

1. Start the stack as usual (`DEV_QUICK_LOGIN=true`); sign in as the Owner.
2. *Administration → ZATCA e-invoicing*: the status says *Not set up*, the switch is off and disabled.
3. Enter the VAT number (15 digits), legal name (Arabic), address; Save. Choose *Sandbox*; *Start onboarding*; enter OTP `123456`; run the compliance checks (all pass); *Request production certificate* → *Onboarded — Sandbox*, expiry date shown. Turn the switch on.
4. Register a patient, run a visit, issue the invoice: it shows an *e-invoice* chip (*Pending report*, *Test document*), the print carries the QR; scan it and read nine fields.
5. Issue a second invoice: chain number +1 (Status panel *Last number*), its previous hash is the first's hash.
6. As a citizen patient (nationality = branch country, clinic citizen exemption on): the document is zero-rated with the healthcare reason and the national ID; remove the patient's national ID and the issue is refused with *add the national ID*.
7. Issue a credit note on an issued invoice: it references the invoice, has its own QR and the next number. Try *Cancel* on an issued invoice: refused, with a pointer to *Credit note*.
8. Set the sandbox to *unavailable* (dev console button / `setSandboxFailure`): invoices stay *Pending*; the Status panel shows the oldest age; back-date `first_pending_at` 21 h in the database test helper: one warning appears; switch the sandbox to *reject*: the document shows *Rejected* with the reason; use *Credit and reissue*.
9. Turn the switch off: a new invoice is Phase 1 (basic QR) with the non-compliance warning for the Owner; turn it on: the chain continues.
10. Arabic: repeat steps 3–7 with the language set to Arabic; the page and the print read right-to-left.

## 3. Real simulation walk (planner / owner, once before the first production clinic)

Needs: the clinic's VAT number, a Fatoora portal login, the simulation portal OTP. Choose *Simulation*, follow the screen; then issue one invoice and one credit note from a test patient and confirm in the Fatoora portal that both appear as *reported*. Record in `docs/audits/` which ZATCA answers differed from the sandbox (this closes research R10 items 4–5).

## 4. Done when

All automated checks green, steps 1–10 walked in English and Arabic, the real simulation walk recorded, the planner has accepted the two seam answers (insurer share, certificate behaviour), the MVP spec is at v1.63 and `phases.md` is ticked with ⚠ for anything still waiting on the owner.
