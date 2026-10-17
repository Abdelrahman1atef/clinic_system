import * as repo from './platform-settings.repository';

/** 028 US10 (MVP v1.23 section 25 P54): the platform's global settings. Today one: `passkey_required`. */
export interface PlatformSettings {
  passkey_required: boolean;
}

export const passkeyRequired = async (): Promise<boolean> => (await repo.find('passkey_required'))?.value === true;

export const get = async (): Promise<PlatformSettings> => ({ passkey_required: await passkeyRequired() });

export const update = async (adminId: string, patch: Partial<PlatformSettings>) => {
  const before = await get();
  if (patch.passkey_required !== undefined) await repo.upsert('passkey_required', patch.passkey_required, adminId);
  const after = await get();
  return { settings: after, before };
};
