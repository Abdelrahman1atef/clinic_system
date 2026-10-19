-- 031 (MVP v1.26 §6 rule 25): a user created by an invitation cannot sign in until it is accepted.
-- Its own migration: ALTER TYPE ... ADD VALUE cannot be used in the same transaction that adds it.
ALTER TYPE "UserStatus" ADD VALUE IF NOT EXISTS 'invited';
