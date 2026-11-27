-- 075: record clinical execution independently of the existing procedure lifecycle.
CREATE TYPE "ProcedureExecutionProgress" AS ENUM ('completed', 'partial', 'not_started');

ALTER TABLE "procedures" ADD COLUMN "execution_progress" "ProcedureExecutionProgress" NOT NULL DEFAULT 'completed';
