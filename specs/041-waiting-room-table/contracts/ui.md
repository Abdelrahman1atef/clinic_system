# Contracts — interface (041)

## Waiting room (clinic dashboard, `WaitingList`)

- Header keeps: refresh title, date picker, *Walk-in*, waitlist link; adds a **Table / Cards** segmented switch (preference
  `waiting_view`, default table).
- **Table view** (`WaitingTable`, lazy): status filter chips with counts — *All · At the desk · Waiting · In chair · Done*;
  one table of arrived appointments ordered by ticket (no ticket → after, by arrival time):

  | Column | Content |
  |---|---|
  | Ticket | the number, large, tabular; "—" when none |
  | Actions | icon buttons (≤ 4 visible) + *More* menu; each has `aria-label` and a hover/focus label |
  | File no. | `patient_number` (LTR) |
  | Patient | name in the interface language (button opening the pre-visit panel as on cards), alert icons, intake tick |
  | Doctor / room | provider name (interface language), room |
  | Visit | category badge (new / follow-up / emergency) |
  | Arrived | date and time of `check_in_time` |
  | Waiting | "12 min" since arrival, or "in chair 8 min" since the visit started |
  | Status | status badge + *Called 10:42* (×n) |
  | Payment | Paid / Part paid / To pay / Draft / — (the 037 chip) |
  | Checked in by | name · employee number |
  | Fee taken by | (Payments Read only) first recorder's name · code, *+n* button opening a popover listing every payment (amount, method, time, recorder; refunds marked) |

  Visible action icons by state (permission permitting): Waiting → *Call*, *Start visit*; In chair → *Open visit*; At the desk
  → *Take payment*; Done → *Receipt* / *Open invoice* / *Record payment* as the card offers; all → *Patient file*. *More*
  holds the card's remaining actions (record intake, let in without payment, book follow-up, create invoice, …).
  Past dates: no Actions column content. Narrow screens (< 640 px): the ticket column is pinned and carries the name and file number (their own columns hide); the
  actions come next and scroll with the rest.
- **Cards view**: today's groups as now; cards show the ticket and *Called hh:mm* and gain *Call*.
- *Not arrived* and *No-show / Cancelled* stay as card lists under the table.
- In `sound`/`display` modes a new call by someone else chimes (after the first interaction with the page) and reloads.

## Waiting-hall page (`/waiting-display`, lazy, Appointments Read)

- Full-screen, no app shell; the clinic's name; *Start* button (enables sound, requests full screen when allowed).
- Latest call: ticket (very large), doctor, room; below: the five previous calls (ticket, doctor, room, time).
- No patient name, file number, phone or photo — ever.
- Mode not `display` → "The waiting-hall screen is off for this branch" (+ who can turn it on).
- Polls every 5 s while visible; Arabic and English (the user's language), mirrored in Arabic.

## Branch settings (`/admin/branch`)

- New card **Calling patients** (Owner/Admin): segmented control *Table only* / *Table and sound* / *Table, sound and
  waiting-hall screen*, each with a one-line description; with *display*, a link *Open the waiting-hall screen* (new tab).
