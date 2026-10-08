-- 023 (MVP v1.18 §13 rules 11 and 21): what the send worker needs to build a provider request without re-rendering —
-- the language the message was rendered in (the template's; the language code of an approved WhatsApp template) and
-- the rendered placeholder values in the template's `variables` order (the approved template's body parameters).

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "language" VARCHAR(2) NOT NULL DEFAULT 'ar',
ADD COLUMN     "template_params" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Hand-written CHECK (Prisma does not model it): the two languages templates are written in.
ALTER TABLE "messages" ADD CONSTRAINT "messages_language_check" CHECK ("language" IN ('ar', 'en'));
