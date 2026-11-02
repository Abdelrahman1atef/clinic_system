-- Rolls back 20261102300000_drop_appointment_number_seq: the (unused) counter exists again, starting after the highest number in use.
CREATE SEQUENCE IF NOT EXISTS "appointment_number_seq" START WITH 1 INCREMENT BY 1;
