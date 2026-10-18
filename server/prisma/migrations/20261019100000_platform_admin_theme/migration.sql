-- 030 (MVP v1.25 §3 T3, §25 PlatformAdmin.theme): the operator's console theme. Additive: an older release ignores it.
-- CreateEnum
CREATE TYPE "UiTheme" AS ENUM ('light', 'dark', 'system');

-- AlterTable
ALTER TABLE "platform_admins" ADD COLUMN "theme" "UiTheme" NOT NULL DEFAULT 'system';
