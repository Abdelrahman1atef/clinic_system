import api from './client';

/** 028 US10 (MVP v1.23 section 25 P54): the platform's global settings - today only *passkey required*. */
export interface PlatformSettings {
  passkey_required: boolean;
}

export const get = async (): Promise<PlatformSettings> => (await api.get<PlatformSettings>('/settings')).data;

/** Needs a fresh authenticator code (the step-up dialog asks for it). */
export const update = async (input: PlatformSettings): Promise<PlatformSettings> => (await api.put<PlatformSettings>('/settings', input)).data;
