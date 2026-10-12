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
