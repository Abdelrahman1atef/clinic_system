import type { MessageChannel } from '@prisma/client';
import prisma from '../../config/db';

/** The provider each channel's setting row starts with (the env drivers of App. B keep these names). */
export const DEFAULT_PROVIDER: Record<MessageChannel, string> = { whatsapp: 'meta', sms: 'http', email: 'smtp' };

/** 027 (data-model.md *TenantChannelSetting*): one row per organisation and channel — insert-only, never overwrites. */
export const ensureSettings = async (organization_id: string): Promise<number> => {
  const channels = Object.keys(DEFAULT_PROVIDER) as MessageChannel[];
  const result = await prisma.tenantChannelSetting.createMany({
    data: channels.map((channel) => ({ organization_id, channel, provider: DEFAULT_PROVIDER[channel] })),
    skipDuplicates: true,
  });
  return result.count;
};

/**
 * Moves a channel that nobody has ever touched (`not_connected`, no `updated_by`) to `platform_default`, so today's
 * clinic keeps sending through the env identity exactly as before. Returns the number of rows changed.
 */
export const promoteUntouched = async (organization_id: string, channel: MessageChannel): Promise<number> => {
  const result = await prisma.tenantChannelSetting.updateMany({
    where: { organization_id, channel, status: 'not_connected', updated_by: null },
    data: { status: 'platform_default' },
  });
  return result.count;
};

/** The organisation that owns a WhatsApp phone number id (unique), whatever the channel's status. */
export const findOrganizationByPhoneNumberId = async (phone_number_id: string): Promise<string | null> =>
  (await prisma.tenantChannelSetting.findUnique({ where: { whatsapp_phone_number_id: phone_number_id }, select: { organization_id: true } }))
    ?.organization_id ?? null;

/** Organisations whose WhatsApp channel runs on the platform's own number (the shared sender identity). */
export const findPlatformDefaultOrganizationIds = async (channel: MessageChannel): Promise<string[]> =>
  (await prisma.tenantChannelSetting.findMany({ where: { channel, status: 'platform_default' }, select: { organization_id: true } })).map(
    (r) => r.organization_id
  );
