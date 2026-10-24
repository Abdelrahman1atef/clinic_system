-- 041 (MVP v1.40 §8 Waiting-Room Amendment rules 24–27): daily tickets per branch, who checked in, Call patient, the branch's
-- call mode. Additive only: new nullable columns / columns with defaults, a new enum, an index, a partial unique index and a
-- trigger. Nothing is back-filled (arrivals before v1.40 keep no ticket).

-- Rule 26: how *Call patient* reaches the waiting room, chosen by the Owner per branch.
CREATE TYPE "CallMode" AS ENUM ('table', 'sound', 'display');
ALTER TABLE "branches" ADD COLUMN "call_mode" "CallMode" NOT NULL DEFAULT 'table';

-- Rules 24–26 on the appointment.
ALTER TABLE "appointments"
  ADD COLUMN "ticket_number" INTEGER,
  ADD COLUMN "checked_in_by" UUID,
  ADD COLUMN "called_at" TIMESTAMP(3),
  ADD COLUMN "called_by" UUID,
  ADD COLUMN "call_count" INTEGER NOT NULL DEFAULT 0;

-- Rule 24: a ticket is given once per branch-day (never twice), and the calls feed reads a branch-day newest first.
CREATE UNIQUE INDEX "appointments_branch_date_ticket_key" ON "appointments" ("branch_id", "date", "ticket_number") WHERE "ticket_number" IS NOT NULL;
CREATE INDEX "appointments_branch_id_date_called_at_idx" ON "appointments" ("branch_id", "date", "called_at");

-- Rule 24: the first time an appointment gets its arrival time, it takes the next number of its branch-day — every arrival path
-- at once (check-in, walk-in check-in, the visit started straight from the booking, the walk-in visit). The counter row
-- `ticket:<branch>:<YYYY-MM-DD>` of `sequence_counters` is upserted like `nextSequenceTx`: its row lock serialises simultaneous
-- arrivals of one branch-day, and the value only grows. A ticket once given is never changed (`ticket_number IS NULL`).
-- Runs as the invoking role under the request's `app.organization_id` (row-level security on `sequence_counters` applies).
CREATE OR REPLACE FUNCTION appointments_ticket_fill() RETURNS trigger AS $$
BEGIN
  IF NEW.check_in_time IS NOT NULL AND NEW.ticket_number IS NULL THEN
    INSERT INTO "sequence_counters" ("organization_id", "name", "value")
    VALUES (NEW.organization_id, 'ticket:' || NEW.branch_id::text || ':' || to_char(NEW.date, 'YYYY-MM-DD'), 1)
    ON CONFLICT ("organization_id", "name") DO UPDATE SET "value" = "sequence_counters"."value" + 1, "updated_at" = now()
    RETURNING "value" INTO NEW.ticket_number;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "appointments_ticket_fill"
  BEFORE INSERT OR UPDATE OF "check_in_time" ON "appointments"
  FOR EACH ROW EXECUTE FUNCTION appointments_ticket_fill();
