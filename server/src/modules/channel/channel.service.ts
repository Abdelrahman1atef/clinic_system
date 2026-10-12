import type { MessageChannel } from '@prisma/client';
import { env } from '../../config/env';
import * as channelRepository from './channel.repository';

/** Whether the platform's own env driver exists for a channel (`none` = nothing configured). */
const envProviderConfigured = (channel: MessageChannel): boolean => {
  if (channel === 'whatsapp') return env.WHATSAPP_PROVIDER !== 'none';
  if (channel === 'sms') return env.SMS_PROVIDER !== 'none';
  return env.EMAIL_PROVIDER !== 'none';
};

export interface PromoteResult {
  created: number;
  promoted: number;
}

/**
 * 027 (T008): boot step, insert-only. Makes sure the organisation has its three setting rows and moves the untouched
 * ones to `platform_default` when the env provider for that channel is configured — so an existing clinic keeps
 * sending as before. A setting an operator has changed (`updated_by` set) is never touched.
 */
export const promoteEnvChannels = async (organization_id: string): Promise<PromoteResult> => {
  const created = await channelRepository.ensureSettings(organization_id);
  let promoted = 0;
  for (const channel of Object.keys(channelRepository.DEFAULT_PROVIDER) as MessageChannel[]) {
    if (envProviderConfigured(channel)) promoted += await channelRepository.promoteUntouched(organization_id, channel);
  }
  return { created, promoted };
};

/** Who a webhook entry belongs to: one organisation (its own number) or the organisations sharing the platform number. */
export interface EntryOwner {
  organizationIds: string[];
  /** True on the platform's shared number — a patient's reply there belongs to whoever messaged them last. */
  shared: boolean;
}

/**
 * 027 (D-1, D-2, P23): resolves a webhook entry's `metadata.phone_number_id`. A number registered to an organisation
 * belongs to it; the platform's own number (Meta provider on, no other owner) belongs to the organisations on
 * `platform_default`; anything else is nobody's — the caller skips the entry.
 */
export const ownerOfNumber = async (phoneNumberId: string | null): Promise<EntryOwner | null> => {
  if (phoneNumberId) {
    const owner = await channelRepository.findOrganizationByPhoneNumberId(phoneNumberId);
    if (owner) return { organizationIds: [owner], shared: false };
  }
  const isPlatformNumber =
    env.WHATSAPP_PROVIDER === 'meta' && (!env.WHATSAPP_PHONE_NUMBER_ID || phoneNumberId === env.WHATSAPP_PHONE_NUMBER_ID);
  if (!isPlatformNumber) return null;
  const organizationIds = await channelRepository.findPlatformDefaultOrganizationIds('whatsapp');
  return organizationIds.length > 0 ? { organizationIds, shared: true } : null;
};
