# Quickstart: validating 022

## Prerequisites

- 021 implemented and merged (done 2026-10-06: visit category, coverage, hub/dashboard places, report pipeline).
- `docker compose up -d`; `cd server && npm run prisma:deploy && npm run seed`; both dev servers running.
- Users: owner, admin, doctor A and B (fees set for A only), receptionist, accountant. Insurance company "X".
- Patients: P1 cash (Saudi), P2 insurance X (co-pay 20 %, medication co-pay 30 %, valid card), P3 insurance with an
  expired card, P4 discount 10 % (non-Saudi).

## Automated checks

```powershell
cd server; npx jest --runInBand --forceExit; npm run lint; npm run build
cd ../client; npm test; npm run lint; npm run build
```

Must include the `billing-reference.json` parity tests (server + client), every invoice transition and refusal,
numbering under concurrency (20 parallel issues), §20 replay for every new route, §21 billing edge cases 1–13.

## Manual walk (English, then Arabic)

1. **Settings** — as admin set VAT 15 %, citizen exemption on, default new-consultation fee 150, follow-up fee 0;
   doctor A fees 200 / 50. Receptionist cannot open the settings.
2. **Services** — add a category and three services (one medication, one VAT-exempt); deactivate one; it disappears
   from the procedure dialog.
3. **Automatic draft** — doctor A completes a new-consultation visit for P1 with two procedures → *Next steps* shows
   *Open invoice*; draft: consultation 200 + procedures, VAT 0 (Saudi, exemption on).
4. **Follow-up** — the visit category is per patient *and* provider (MVP §9 rule 23): doctor A's next visit for P1 is a
   follow-up: 50. Doctor B's first visit for P1 is a new consultation (default 150); B's next visit for P1 is a
   follow-up with no consultation line (no fee of B's own, default 0). (*2026-10-08*, rule 27) If that follow-up of B
   has no procedure either, completing it makes **no draft**: *Next steps* shows "Did a procedure? Add it before leaving."
   and no invoice button, the header chip says *No charge — free follow-up* (a secondary *Create invoice* stays), the
   Today *Done* card shows *No charge* without *Create invoice*. With a 300 filling it gets a draft with one 300 line. A
   new consultation at a fee of 0 with no procedure is listed under Invoices → *Visits to invoice* → *Not invoiced*
   (1 click); as the accountant, *Mark no charge* with a reason (3 clicks + the reason) moves it to *No charge*; the
   receptionist sees no *Mark no charge*. Reopen a visit with a draft holding one procedure, cancel the procedure and
   complete again → the draft is cancelled ("Nothing to bill…") and the visit is no charge / not invoiced.
5. **Coverage** — P2 visit: shares 20 % / 80 %, medication line 30 %; P3: billed as cash with the expired warning;
   P4: 10 % discount, VAT 15 %.
6. **Issue and pay** — issue P1's invoice (INV-2026-00001), pay part then the rest from the dashboard *Done* card;
   print receipts in both languages; overpayment refused.
7. **Balance** — hub header, pre-visit card, Overview and *Billing* tab show the same figures; booking P1 while owing
   warns; an assistant sees no balance anywhere (no Invoices Read); the visit page header offers *Open invoice*.
8. **Plan** — invoice phase 1 of an accepted plan; perform a phase-1 item in a visit → not charged again.
9. **Refund / cancel / credit** — refund part of a payment (over-refund refused), cancel an unpaid invoice; reopen a
   visit whose invoice is issued, cancel one of its procedures → the *Create credit note* prompt → credit note.
10. **Insurer** — receivables for X show P2's insurer share; record a payment allocated to two invoices.
11. **Overdue and cash** — set payment terms 1 day, issue, move the date → overdue; cash summary totals match.
12. **My income** — doctor A sees own billed/collected; cannot open B; accountant can choose either.
