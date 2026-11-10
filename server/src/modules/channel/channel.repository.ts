import { Prisma, type ChannelConnection, type ChannelStatus, type MessageChannel } from '@prisma/client';
import prisma from '../../config/db';
// 028: webhook routing finds the organisation from a number / token before any organisation is known — bypass client.
import { bypassDb } from '../../config/db-bypass';
import { runAsOrganization } from '../../shared/request-context';

/** The provider each channel's setting row starts with (the env drivers of App. B keep these names). */
export const DEFAULT_PROVIDER: Record<MessageChannel, string> = { whatsapp: 'meta', sms: 'http', email: 'smtp' };

/** 027 (data-model.md *TenantChannelSetting*): one row per organisation and channel — insert-only, never overwrites. */
const ensureSettingsIn = async (organization_id: string, updated_by: string | null): Promise<number> => {
  const channels = Object.keys(DEFAULT_PROVIDER) as MessageChannel[];
  const result = await prisma.tenantChannelSetting.createMany({
    data: channels.map((channel) => ({ organization_id, channel, provider: DEFAULT_PROVIDER[channel], updated_by })),
    skipDuplicates: true,
  });
  return result.count;
};

/**
 * Moves a channel that nobody has ever touched (`not_connected`, no `updated_by`) to `platform_default`, so today's
 * clinic keeps sending through the env identity exactly as before. Returns the number of rows changed.
 */
export const promoteUntouched = async (organization_id: string, channel: MessageChannel): Promise<number> => {
  const result = await runAsOrganization(organization_id, () => prisma.tenantChannelSetting.updateMany({
    where: { organization_id, channel, status: 'not_connected', updated_by: null },
    data: { status: 'platform_default' },
  }));
  return result.count;
};

/** Audit 2026-10-19 (A11a-2): whether the clinic was created by public self-service sign-up (031). */
export const signedUpBySelfService = async (organization_id: string): Promise<boolean> =>
  Boolean((await prisma.organization.findUnique({ where: { id: organization_id }, select: { signup_at: true } }))?.signup_at);

/** The organisation that owns a WhatsApp phone number id (unique), whatever the channel's status. */
export const findOrganizationByPhoneNumberId = async (phone_number_id: string): Promise<string | null> =>
  (await bypassDb.tenantChannelSetting.findUnique({ where: { whatsapp_phone_number_id: phone_number_id }, select: { organization_id: true } }))
    ?.organization_id ?? null;

/** Organisations whose WhatsApp channel runs on the platform's own number (the shared sender identity). */
export const findPlatformDefaultOrganizationIds = async (channel: MessageChannel): Promise<string[]> =>
  (await bypassDb.tenantChannelSetting.findMany({ where: { channel, status: 'platform_default' }, select: { organization_id: true } })).map(
    (r) => r.organization_id
  );

// ---- reading and writing one organisation's settings ---------------------------------------------------------------

export type SettingRow = NonNullable<Awaited<ReturnType<typeof findSetting>>>;

export const findSetting = (organization_id: string, channel: MessageChannel) =>
  runAsOrganization(organization_id, () => prisma.tenantChannelSetting.findUnique({ where: { organization_id_channel: { organization_id, channel } } }));

export const findSettings = (organization_id: string) =>
  runAsOrganization(organization_id, () => prisma.tenantChannelSetting.findMany({ where: { organization_id }, orderBy: { channel: 'asc' } }));

/** A manually connected number's webhook: the random token in the URL selects the setting (and its app secret). */
export const findByEndpointToken = (endpoint_token: string) => bypassDb.tenantChannelSetting.findUnique({ where: { endpoint_token } });

export interface SettingWrite {
  provider?: string;
  connection?: ChannelConnection | null;
  status?: ChannelStatus;
  sender?: string | null;
  marketing_sender?: string | null;
  reply_to?: string | null;
  whatsapp_business_account_id?: string | null;
  whatsapp_phone_number_id?: string | null;
  endpoint_token?: string | null;
  credentials?: Prisma.InputJsonValue | typeof Prisma.DbNull;
  credentials_hint?: string | null;
  verified_at?: Date | null;
  last_error?: string | null;
  last_error_at?: Date | null;
  updated_by?: string | null;
}

/** Creates the row if it is missing, otherwise changes only the fields given. */
/** `P2002`: a unique index refused the write (the WhatsApp number is connected to another clinic - E1, audit C6-15). */
export const isDuplicateKey = (err: unknown): boolean => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

export const saveSetting = (organization_id: string, channel: MessageChannel, data: SettingWrite) =>
  runAsOrganization(organization_id, () =>
    prisma.tenantChannelSetting.upsert({
      where: { organization_id_channel: { organization_id, channel } },
      update: data,
      create: { organization_id, channel, provider: data.provider ?? DEFAULT_PROVIDER[channel], ...data },
    })
  );

/** Records a failure on a connected channel (a rejected token, a failed verification) without touching anything else. */
export const markError = (organization_id: string, channel: MessageChannel, message: string) =>
  runAsOrganization(organization_id, () =>
    prisma.tenantChannelSetting.updateMany({
      where: { organization_id, channel, status: { in: ['connected', 'error'] } },
      data: { status: 'error', last_error: message.slice(0, 300), last_error_at: new Date() },
    })
  );

export const phoneNumberIdTakenBy = async (phone_number_id: string, except_organization_id: string): Promise<boolean> =>
  (await bypassDb.tenantChannelSetting.count({ where: { whatsapp_phone_number_id: phone_number_id, NOT: { organization_id: except_organization_id } } })) > 0;

/** The clinic's display name — the "from" name on e-mail sent through the platform's own sender. */
export const organizationName = async (organization_id: string): Promise<string | null> =>
  (await runAsOrganization(organization_id, () => prisma.organization.findUnique({ where: { id: organization_id }, select: { name: true } })))?.name ?? null;

/**
 * E1 (audit C6-09): where a patient's reply to an e-mail sent through the platform's own sender should go - the clinic's e-mail: its main
 * branch's, else the first branch that has one. Null when no branch has an e-mail.
 */
export const organizationReplyTo = async (organization_id: string): Promise<string | null> => {
  const branches = await runAsOrganization(organization_id, () =>
    prisma.branch.findMany({ where: { organization_id, email: { not: null }, status: 'active' }, orderBy: [{ is_main: 'desc' }, { created_at: 'asc' }], select: { email: true }, take: 1 })
  );
  return branches[0]?.email?.trim() || null;
};

/** Every stored credential box (key rotation and the start-up key check only). */
export const findAllSealed = () => bypassDb.tenantChannelSetting.findMany({ where: { credentials: { not: Prisma.DbNull } }, select: { id: true, credentials: true } });

export const saveSealed = (id: string, credentials: Prisma.InputJsonValue) => bypassDb.tenantChannelSetting.update({ where: { id }, data: { credentials } });

/** 028: creates one organisation's channel settings as that organisation (row-level security). */
export const ensureSettings = (organization_id: string, updated_by: string | null = null): Promise<number> =>
  runAsOrganization(organization_id, () => ensureSettingsIn(organization_id, updated_by));
