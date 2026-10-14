-- rollback-safe: enum values added, none removed
ALTER TYPE "OrganizationStatus" ADD VALUE IF NOT EXISTS 'trialing';
ALTER TYPE "OrganizationStatus" ADD VALUE IF NOT EXISTS 'past_due';
ALTER TYPE "OrganizationStatus" ADD VALUE IF NOT EXISTS 'cancelled';
