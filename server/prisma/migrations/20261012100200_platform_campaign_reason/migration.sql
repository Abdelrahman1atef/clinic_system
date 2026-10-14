-- rollback-safe: enum value added, none removed
ALTER TYPE "CampaignCancelReason" ADD VALUE IF NOT EXISTS 'organization_cancelled';
