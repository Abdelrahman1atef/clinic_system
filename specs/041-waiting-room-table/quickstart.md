# Quickstart: Waiting-room table (041)

## Prerequisites

- `docker compose up -d` (Postgres 5433, Redis 6379); `cd server && npm run prisma:deploy` (applies
  `20261024120000_waiting_room_table`).
- Dev API (`npm run dev` in `server`, or `npx tsx src/server.ts` with the dev database URLs) and the clinic app (`npm run dev`
  in `client`).
- A clinic with at least one doctor, one receptionist (with an employee number), billing *payment before the waiting room* on
  and a consultation fee above 0.

## Automated checks

```bash
cd server && npx jest tests/waiting-room                 # tickets (incl. 20 parallel arrivals), call, feed, fee payments, settings
cd server && npx jest tests/rbac tests/architecture       # new routes in the matrices
cd client && npx vitest run src/test/components/appointments src/test/pages/WaitingDisplay.test.tsx src/test/pages/AdminBranchSettings.test.tsx
cd client && npm run build:check                         # first download ≤ 267 KB
```

## Live checks (local browser, Arabic and English)

1. **Tickets** — check in three patients (one walk-in, one with *Check in and pay*): the table shows 1, 2, 3 by arrival; the
   one still to pay already has a ticket. A doctor's walk-in visit (no appointment) gives that patient the next ticket.
2. **Table** — every column shows; filters narrow and count; action icons show their names on hover and keyboard focus; *More*
   holds the rest; yesterday shows no actions; at ~390 px the pinned first column shows ticket, name and file number, the actions come next and the rest scrolls; the
   page itself never scrolls sideways.
3. **Switch** — choose *Cards*, reload: cards stay; cards show ticket and *Called*.
4. **Call** — *Call* a waiting patient twice: *Called hh:mm ×2*, still *Waiting*; no *Call* at the desk or in the chair.
5. **Fee taker** — take the fee in two parts as two users: *Fee taken by* first recorder +1 with both in the popover; a doctor
   sees the payment chip only.
6. **Call mode** — Branch settings → *Calling patients*: *Table and sound* → a call from another browser chimes here within
   10 s; *Table, sound and waiting-hall screen* → open `/waiting-display`, press *Start*: the ticket, doctor and room show large
   within 10 s with a chime, no patient name anywhere; *Table only* → the hall page says it is off.
