-- rollback-safe: only new enum types are created; nothing is altered or removed.
-- CreateEnum
CREATE TYPE "PlanStatus" AS ENUM ('active', 'retired');

-- CreateEnum
CREATE TYPE "LimitKey" AS ENUM ('users', 'providers', 'branches', 'messages_per_month', 'storage_bytes');

-- CreateEnum
CREATE TYPE "StatusCause" AS ENUM ('operator', 'trial_ended');

-- CreateEnum
CREATE TYPE "SupportAccess" AS ENUM ('allowed_with_notice', 'approval_required', 'off');

-- CreateEnum
CREATE TYPE "SupportSessionMode" AS ENUM ('read_only', 'full');

-- CreateEnum
CREATE TYPE "SupportSessionStatus" AS ENUM ('pending', 'active', 'ended', 'declined', 'expired');

-- CreateEnum
CREATE TYPE "SupportSessionEndReason" AS ENUM ('operator', 'owner', 'expiry', 'setting_off', 'operator_signed_out', 'operator_changed', 'target_deactivated');

-- CreateEnum
CREATE TYPE "AnnouncementSeverity" AS ENUM ('info', 'warning', 'critical');

-- CreateEnum
CREATE TYPE "AnnouncementRoles" AS ENUM ('everyone', 'owners_admins');

-- CreateEnum
CREATE TYPE "SpecialtyStatus" AS ENUM ('requested', 'planned', 'in_development', 'beta', 'partial', 'available', 'declined');

-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('demo_request', 'specialty_request', 'trial', 'manual', 'referral');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('new', 'contacted', 'qualified', 'demo_scheduled', 'trial', 'won', 'lost', 'nurture');

-- CreateEnum
CREATE TYPE "LawfulBasis" AS ENUM ('consent', 'own_request', 'legitimate_interest');

-- CreateEnum
CREATE TYPE "LeadEventKind" AS ENUM ('created', 'status', 'note', 'call', 'assigned', 'request', 'demo', 'merged', 'converted', 'consent', 'erased', 'anonymised');

-- CreateEnum
CREATE TYPE "DemoChannel" AS ENUM ('call', 'whatsapp', 'video');

-- CreateEnum
CREATE TYPE "DemoStatus" AS ENUM ('requested', 'scheduled', 'done', 'no_show', 'cancelled');

-- CreateEnum
CREATE TYPE "CampaignHoldReason" AS ENUM ('plan_limit');
