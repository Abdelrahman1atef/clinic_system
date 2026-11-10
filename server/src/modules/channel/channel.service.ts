import crypto from 'crypto';
import type { MessageChannel, Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, conflict, notFound } from '../../shared/errors';
import { assertPublicHttpsUrl, resolveVettedAddress, UnsafeRequestError } from '../../shared/http-guard';
import { smtpSecurity } from '../../shared/mailer';
import { isSecretBox, open, seal, type SecretBox } from '../../shared/secret-box';
import * as channelRepository from './channel.repository';
import type { SettingRow } from './channel.repository';
import { graph, graphErrorText } from './channel.graph';
import { runAsOrganization } from '../../shared/request-context';

/**
 * 027 (MVP v1.22 §13 rule 21, §25 P3–P4, P7): an organisation's own sender identity per channel. Credentials are sealed
 * (AES-256-GCM, a data key wrapped by the platform master key, the AAD binding the box to its organisation and channel)
 * and never leave this module in the clear except to build the driver that sends — every answer carries only a hint.
 */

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
 * Boot step, insert-only. Makes sure the organisation has its three setting rows and moves the untouched ones to
 * `platform_default` when the env provider for that channel is configured — so an existing clinic keeps sending as
 * before. A setting someone has changed or created on purpose (`updated_by` set — provisioning does) is never touched.
 */
const promoteEnvChannelsIn = async (organization_id: string): Promise<PromoteResult> => {
  const created = await channelRepository.ensureSettings(organization_id);
  // Audit 2026-10-19 (A11a-2, §25 P22): a clinic from self-service sign-up starts "not connected" like one created in the
  // console — its settings carry no user, so without this every boot moved it onto the platform's shared identity.
  if (await channelRepository.signedUpBySelfService(organization_id)) return { created, promoted: 0 };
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
 * Resolves a webhook entry's `metadata.phone_number_id`. A number registered to an organisation belongs to it; the
 * platform's own number (Meta provider on, no other owner) belongs to the organisations on `platform_default`; anything
 * else is nobody's — the caller skips the entry.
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

/** A manually connected number's setting, selected by the random token in its webhook address. */
export const settingByEndpointToken = (token: string) => channelRepository.findByEndpointToken(token);

// ---- credentials -----------------------------------------------------------------------------------------------------

export interface MetaCredentials {
  access_token: string;
  app_secret?: string;
  pin?: string;
}
export interface HttpCredentials {
  api_url: string;
  api_key: string;
}
export interface SmtpCredentials {
  host: string;
  port: number;
  user?: string;
  password?: string;
}
export type Credentials = MetaCredentials | HttpCredentials | SmtpCredentials;

const aadOf = (organization_id: string, channel: MessageChannel): string => `organization:${organization_id}:${channel}:credentials`;

/** The last four characters of the main secret, for the "…a1b2" hint shown beside a connected channel. */
const hintOf = (credentials: Credentials): string => {
  const secret = 'access_token' in credentials ? credentials.access_token : 'api_key' in credentials ? credentials.api_key : (credentials as SmtpCredentials).password ?? '';
  return secret.length >= 4 ? `…${secret.slice(-4)}` : '…';
};

const sealCredentials = (organization_id: string, channel: MessageChannel, credentials: Credentials): Prisma.InputJsonValue =>
  seal(JSON.stringify(credentials), aadOf(organization_id, channel)) as unknown as Prisma.InputJsonValue;

/** Opens a setting's credentials; null when there are none or they cannot be opened (the channel is then marked `error`). */
export const credentialsOf = (row: SettingRow): Credentials | null => {
  if (!isSecretBox(row.credentials)) return null;
  try {
    return JSON.parse(open(row.credentials as unknown as SecretBox, aadOf(row.organization_id, row.channel))) as Credentials;
  } catch (err) {
    logger.error('Channel credentials could not be opened', { organization_id: row.organization_id, channel: row.channel, error: (err as Error).message });
    return null;
  }
};

// ---- what is shown ------------------------------------------------------------------------------------------------------

/** A setting as the console and the clinic see it — never a secret, only a hint. */
export const presentSetting = (row: SettingRow) => ({
  channel: row.channel,
  provider: row.provider,
  connection: row.connection,
  status: row.status,
  sender: row.sender,
  marketing_sender: row.marketing_sender,
  reply_to: row.reply_to,
  whatsapp_phone_number_id: row.whatsapp_phone_number_id,
  whatsapp_business_account_id: row.whatsapp_business_account_id,
  credentials_hint: row.credentials_hint,
  verified_at: row.verified_at,
  last_error: row.last_error,
  last_error_at: row.last_error_at,
});

const CHANNELS: MessageChannel[] = ['whatsapp', 'sms', 'email'];

/** The console's view: one entry per channel (a missing row reads as the legacy `platform_default`). */
export const listForOrganization = async (organization_id: string) => {
  const rows = new Map((await channelRepository.findSettings(organization_id)).map((r) => [r.channel, r]));
  return {
    items: CHANNELS.map((channel) => {
      const row = rows.get(channel);
      return row ? presentSetting(row) : { channel, provider: channelRepository.DEFAULT_PROVIDER[channel], connection: null, status: 'platform_default', sender: null, marketing_sender: null, reply_to: null, whatsapp_phone_number_id: null, whatsapp_business_account_id: null, credentials_hint: null, verified_at: null, last_error: null, last_error_at: null };
    }),
  };
};

// ---- resolution at send time ---------------------------------------------------------------------------------------------

export type Resolution =
  | { kind: 'platform' }
  | { kind: 'unavailable' }
  | { kind: 'not_connected'; reason: string }
  | { kind: 'tenant'; row: SettingRow; credentials: Credentials };

/**
 * Which identity sends a message of this organisation on this channel. No setting row = the legacy platform identity
 * (an organisation created before 027 or by a test); `platform_default` = the env identity, if the platform has one;
 * `connected` = the organisation's own (decrypted here, for the driver only); anything else = nothing is sent, and never
 * through another identity.
 */
export const resolve = async (organization_id: string, channel: MessageChannel): Promise<Resolution> => {
  const row = await channelRepository.findSetting(organization_id, channel);
  if (!row) return { kind: 'platform' };
  if (row.status === 'platform_default') return envProviderConfigured(channel) ? { kind: 'platform' } : { kind: 'unavailable' };
  if (row.status !== 'connected') return { kind: 'not_connected', reason: row.status };
  const credentials = credentialsOf(row);
  if (!credentials) {
    await channelRepository.markError(organization_id, channel, 'Stored credentials could not be opened');
    return { kind: 'not_connected', reason: 'error' };
  }
  return { kind: 'tenant', row, credentials };
};

/** Whether anything can be sent on this channel for this organisation (automation, campaigns, the send box). */
export const isAvailable = async (organization_id: string, channel: MessageChannel): Promise<boolean> => {
  const resolution = await resolve(organization_id, channel);
  if (resolution.kind === 'platform') return envProviderConfigured(channel);
  return resolution.kind === 'tenant';
};

/** 028 (P37): whether messages on this channel go out under the clinic's own identity or the platform's shared one. */
export const sourceOf = async (organization_id: string, channel: MessageChannel): Promise<'own' | 'platform_default'> =>
  (await resolve(organization_id, channel)).kind === 'tenant' ? 'own' : 'platform_default';

/** The status of each channel for the clinic's own settings page (`GET /communication-settings` → `channels`). */
export const modesFor = async (organization_id: string): Promise<Record<MessageChannel, string>> => {
  const out = {} as Record<MessageChannel, string>;
  for (const channel of CHANNELS) {
    const resolution = await resolve(organization_id, channel);
    out[channel] =
      resolution.kind === 'tenant' ? (resolution.row.provider === 'meta' ? 'meta' : resolution.row.provider === 'http' ? 'http' : 'smtp')
      : resolution.kind === 'platform' ? { whatsapp: env.WHATSAPP_PROVIDER, sms: env.SMS_PROVIDER, email: env.EMAIL_PROVIDER }[channel]
      : 'none';
  }
  return out;
};

// ---- the operator's actions -----------------------------------------------------------------------------------------------

export interface CredentialsInput {
  provider: 'meta' | 'http' | 'smtp';
  sender?: string | null;
  /** Audit C6-11: the promotional sender ID the clinic registered with its SMS provider (campaign messages only; SMS channel only). */
  marketing_sender?: string | null;
  reply_to?: string | null;
  credentials: Record<string, unknown>;
  whatsapp_business_account_id?: string | null;
  whatsapp_phone_number_id?: string | null;
}

const PROVIDER_FOR: Record<MessageChannel, CredentialsInput['provider']> = { whatsapp: 'meta', sms: 'http', email: 'smtp' };

const invalid = (field: string): AppError => new AppError(400, 'errors.validation_error', [{ field, key: 'validation.invalid_value' }]);

/** Validates the provider-specific credentials; an SMS gateway address must be a public https address (SSRF guard). */
const parseCredentials = async (channel: MessageChannel, input: CredentialsInput): Promise<Credentials> => {
  if (input.provider !== PROVIDER_FOR[channel]) throw invalid('provider');
  const c = input.credentials;
  const text = (value: unknown, field: string, max = 2000): string => {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw invalid(`credentials.${field}`);
    return value.trim();
  };
  // 044 (MVP v1.42 §25 P20; audit MSG-01): the app secret is required — without it every webhook post of the number (its
  // STOP replies and delivery reports) was refused.
  if (input.provider === 'meta') return { access_token: text(c.access_token, 'access_token'), app_secret: text(c.app_secret, 'app_secret', 200) };
  if (input.provider === 'http') {
    const api_url = text(c.api_url, 'api_url', 500);
    try {
      await assertPublicHttpsUrl(api_url);
    } catch (err) {
      if (err instanceof UnsafeRequestError) throw new AppError(422, 'errors.channel_url_not_allowed', [{ field: 'credentials.api_url', key: 'errors.channel_url_not_allowed' }]);
      throw err;
    }
    return { api_url, api_key: text(c.api_key, 'api_key') };
  }
  const port = Number(c.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalid('credentials.port');
  const host = text(c.host, 'host', 255);
  // C3-06: an operator-set SMTP server is held to the same rule as an SMS gateway address - a public host, never an internal one.
  try {
    await resolveVettedAddress(host);
  } catch (err) {
    if (err instanceof UnsafeRequestError) throw new AppError(422, 'errors.channel_url_not_allowed', [{ field: 'credentials.host', key: 'errors.channel_url_not_allowed' }]);
    throw err;
  }
  return {
    host,
    port,
    ...(typeof c.user === 'string' && c.user ? { user: c.user } : {}),
    ...(typeof c.password === 'string' && c.password ? { password: c.password } : {}),
  };
};

/**
 * 044 (MVP v1.42 §13 rule 22, §25 P23; audit MSG-01): where a manually connected number's own Meta app posts — the address
 * and its verify token (the endpoint token), typed into Meta's dashboard by the operator. Only the save answer and the
 * step-up `GET …/whatsapp/webhook` carry it; never a list, the clinic's view, the audit or a log.
 */
const webhookOf = (row: SettingRow) =>
  row.channel === 'whatsapp' && row.connection === 'manual' && row.endpoint_token
    ? { url: `${env.CLIENT_URL.replace(/\/+$/, '')}/api/v1/webhooks/whatsapp/${row.endpoint_token}`, verify_token: row.endpoint_token }
    : null;

/** `GET /tenants/:id/channels/whatsapp/webhook` (channels:write, step-up): the address of a manually connected number. */
export const whatsappWebhook = async (organization_id: string) => {
  const row = await channelRepository.findSetting(organization_id, 'whatsapp');
  const webhook = row ? webhookOf(row) : null;
  if (!webhook) throw notFound('errors.channel_webhook_not_found');
  return webhook;
};

/**
 * `PUT /tenants/:id/channels/:channel` (operator, write-only credentials): stores the sealed credentials and the sender;
 * the channel waits as `not_connected` until a verification succeeds. A manually connected WhatsApp number also gets the
 * random webhook token its own Meta app posts to. Another clinic's phone number is refused.
 */
export const saveCredentials = async (organization_id: string, channel: MessageChannel, input: CredentialsInput, adminId: string) => {
  const credentials = await parseCredentials(channel, input);
  const phoneNumberId = input.whatsapp_phone_number_id?.trim() || null;
  if (channel === 'whatsapp') {
    if (!phoneNumberId) throw invalid('whatsapp_phone_number_id');
    if (await channelRepository.phoneNumberIdTakenBy(phoneNumberId, organization_id)) throw conflict('errors.phone_number_id_taken');
  }
  const existing = await channelRepository.findSetting(organization_id, channel);
  const row = await savingNumber(organization_id, channel, {
    provider: input.provider,
    connection: 'manual',
    status: 'not_connected',
    sender: input.sender ?? null,
    marketing_sender: channel === 'sms' ? (input.marketing_sender?.trim() || null) : null,
    reply_to: channel === 'email' ? (input.reply_to ?? null) : null,
    whatsapp_business_account_id: channel === 'whatsapp' ? (input.whatsapp_business_account_id?.trim() || null) : null,
    whatsapp_phone_number_id: channel === 'whatsapp' ? phoneNumberId : null,
    endpoint_token: channel === 'whatsapp' ? (existing?.endpoint_token ?? crypto.randomBytes(32).toString('hex')) : null,
    credentials: sealCredentials(organization_id, channel, credentials),
    credentials_hint: hintOf(credentials),
    verified_at: null,
    last_error: null,
    last_error_at: null,
    updated_by: adminId,
  });
  return { ...presentSetting(row), webhook: webhookOf(row) };
};

/**
 * E1 (audit C6-15): `phoneNumberIdTakenBy` and the save are two steps, so two clinics connecting the same number at once both pass the check and the
 * unique index refuses the second - which was a 500. It is the same answer as the check gives: 409 `errors.phone_number_id_taken`.
 */
const savingNumber = async (organization_id: string, channel: MessageChannel, data: Parameters<typeof channelRepository.saveSetting>[2]) => {
  try {
    return await channelRepository.saveSetting(organization_id, channel, data);
  } catch (err) {
    if (channelRepository.isDuplicateKey(err)) throw conflict('errors.phone_number_id_taken');
    throw err;
  }
};

/** The transports a verification uses — replaceable in tests. */
export const verifiers = {
  /** Meta: the token must be able to read the phone number; returns its display number. */
  meta: async (token: string, phoneNumberId: string): Promise<string | null> => {
    const reply = await graph('GET', `/${phoneNumberId}`, { token, query: { fields: 'display_phone_number,verified_name' } });
    if (!reply.ok) throw new Error(graphErrorText(reply));
    return typeof reply.body.display_phone_number === 'string' ? reply.body.display_phone_number : null;
  },
  /** SMS gateway: the address must answer from a public host (any HTTP answer below 500 proves it is reachable). */
  http: async (credentials: HttpCredentials): Promise<void> => {
    const { safeRequest } = await import('../../shared/http-guard');
    const reply = await safeRequest({ url: credentials.api_url, method: 'GET', headers: { Authorization: `Bearer ${credentials.api_key}` } });
    if (reply.status >= 500) throw new Error(`The gateway answered ${reply.status}`);
  },
  /** SMTP: the server must accept the login. */
  smtp: async (credentials: SmtpCredentials): Promise<void> => {
    const nodemailer = (await import('nodemailer')).default;
    const address = await resolveVettedAddress(credentials.host); // C3-06: connect to the vetted address, keep the name for TLS
    const transport = nodemailer.createTransport({
      host: address,
      port: credentials.port,
      tls: { servername: credentials.host },
      ...smtpSecurity(credentials.port),
      auth: credentials.user ? { user: credentials.user, pass: credentials.password } : undefined,
    });
    await transport.verify();
  },
};

/** `POST /tenants/:id/channels/:channel/verify`: success connects the channel; a failure keeps the provider's words. */
export const verify = async (organization_id: string, channel: MessageChannel, adminId: string) => {
  const row = await channelRepository.findSetting(organization_id, channel);
  const credentials = row ? credentialsOf(row) : null;
  if (!row || !credentials) throw new AppError(409, 'errors.channel_verify_failed');
  // 044 (audit MSG-01): a manual number saved before the app secret was required cannot receive its webhooks — say so.
  if (row.provider === 'meta' && row.connection === 'manual' && !(credentials as MetaCredentials).app_secret) {
    const failed = await channelRepository.saveSetting(organization_id, channel, {
      status: row.status === 'connected' || row.status === 'error' ? 'error' : row.status,
      last_error: 'The app secret is missing, so the number\'s webhook (STOP replies, delivery reports) cannot be checked — save the credentials again with the app secret.',
      last_error_at: new Date(),
      updated_by: adminId,
    });
    throw new AppError(422, 'errors.channel_verify_failed', { last_error: failed.last_error });
  }
  try {
    let sender = row.sender;
    if (row.provider === 'meta') sender = (await verifiers.meta((credentials as MetaCredentials).access_token, row.whatsapp_phone_number_id ?? '')) ?? sender;
    else if (row.provider === 'http') await verifiers.http(credentials as HttpCredentials);
    else await verifiers.smtp(credentials as SmtpCredentials);
    const updated = await channelRepository.saveSetting(organization_id, channel, { status: 'connected', sender, verified_at: new Date(), last_error: null, last_error_at: null, updated_by: adminId });
    return presentSetting(updated);
  } catch (err) {
    const message = (err as Error).message.slice(0, 300);
    const failed = await channelRepository.saveSetting(organization_id, channel, {
      status: row.status === 'connected' || row.status === 'error' ? 'error' : row.status,
      last_error: message,
      last_error_at: new Date(),
      updated_by: adminId,
    });
    throw new AppError(422, 'errors.channel_verify_failed', { last_error: failed.last_error });
  }
};

/** `POST …/disable`: nothing is sent on the channel (never through another identity) until the operator changes it. */
export const disable = async (organization_id: string, channel: MessageChannel, adminId: string) => {
  const row = await channelRepository.saveSetting(organization_id, channel, { status: 'disabled', updated_by: adminId });
  return presentSetting(row);
};

/** `POST …/platform-default`: `enabled` puts the clinic on the platform's own sender; otherwise it goes back to not connected. */
export const setPlatformDefault = async (organization_id: string, channel: MessageChannel, enabled: boolean, adminId: string) => {
  const row = await channelRepository.saveSetting(organization_id, channel, { status: enabled ? 'platform_default' : 'not_connected', updated_by: adminId });
  return presentSetting(row);
};

// ---- the clinic's own page ------------------------------------------------------------------------------------------------

/** Meta's Embedded Signup needs the app id, the configuration id and the app secret; without all three it is not offered. */
export const embeddedSignupConfig = () =>
  env.META_APP_ID && env.META_EMBEDDED_SIGNUP_CONFIG_ID && env.META_APP_SECRET
    ? { app_id: env.META_APP_ID, config_id: env.META_EMBEDDED_SIGNUP_CONFIG_ID, graph_version: env.META_GRAPH_VERSION }
    : null;

/** `GET /communication/channels`: status, sender and last error per channel — never a credential. */
export const channelsForClinic = async (organization_id: string) => {
  const { items } = await listForOrganization(organization_id);
  return {
    items: items.map((i) => ({ channel: i.channel, status: i.status, sender: i.sender, connection: i.connection, last_error: i.last_error })),
    embedded_signup: embeddedSignupConfig(),
  };
};

/**
 * `POST /communication/channels/whatsapp/connect` (Embedded Signup, research R6): the browser hands over a one-time code
 * and the ids Meta created; the server exchanges the code for a token, subscribes the platform app to the account,
 * registers the number (a random PIN, kept sealed) and reads its display number. Every Graph call goes through the SSRF-safe
 * client to the fixed Graph host. Any failed step leaves the channel as it was.
 */
export const connectWhatsApp = async (organization_id: string, input: { code: string; waba_id: string; phone_number_id: string }, userId: string) => {
  if (!embeddedSignupConfig()) throw new AppError(409, 'errors.channel_connect_failed');
  if (await channelRepository.phoneNumberIdTakenBy(input.phone_number_id, organization_id)) throw conflict('errors.phone_number_id_taken');
  const fail = (err?: unknown): never => {
    if (err) logger.warn('Embedded Signup failed', { organization_id, error: (err as Error).message });
    throw new AppError(422, 'errors.channel_connect_failed');
  };
  try {
    const exchange = await graph('GET', '/oauth/access_token', { query: { client_id: env.META_APP_ID as string, client_secret: env.META_APP_SECRET as string, code: input.code } });
    const token = exchange.body.access_token;
    if (!exchange.ok || typeof token !== 'string') return fail(new Error(graphErrorText(exchange)));
    const subscribed = await graph('POST', `/${input.waba_id}/subscribed_apps`, { token });
    if (!subscribed.ok) return fail(new Error(graphErrorText(subscribed)));
    const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const registered = await graph('POST', `/${input.phone_number_id}/register`, { token, body: { messaging_product: 'whatsapp', pin } });
    if (!registered.ok) return fail(new Error(graphErrorText(registered)));
    const details = await graph('GET', `/${input.phone_number_id}`, { token, query: { fields: 'display_phone_number,verified_name' } });
    if (!details.ok) return fail(new Error(graphErrorText(details)));
    const credentials: MetaCredentials = { access_token: token, pin };
    const row = await savingNumber(organization_id, 'whatsapp', {
      provider: 'meta',
      connection: 'embedded_signup',
      status: 'connected',
      sender: typeof details.body.display_phone_number === 'string' ? details.body.display_phone_number : null,
      whatsapp_business_account_id: input.waba_id,
      whatsapp_phone_number_id: input.phone_number_id,
      endpoint_token: null,
      credentials: sealCredentials(organization_id, 'whatsapp', credentials),
      credentials_hint: hintOf(credentials),
      verified_at: new Date(),
      last_error: null,
      last_error_at: null,
      updated_by: userId,
    });
    return presentSetting(row);
  } catch (err) {
    if (err instanceof AppError) throw err;
    return fail(err);
  }
};

export const requireOrganization = async (organization_id: string, exists: (id: string) => Promise<boolean>): Promise<void> => {
  if (!(await exists(organization_id))) throw notFound('errors.organization_not_found');
};

/** 028: promotes one organisation's untouched channels as that organisation (row-level security). */
export const promoteEnvChannels = (organization_id: string): Promise<PromoteResult> =>
  runAsOrganization(organization_id, () => promoteEnvChannelsIn(organization_id));
