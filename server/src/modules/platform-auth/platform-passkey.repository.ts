// 028: global table (no organisation) — the audited bypass client, like every platform repository.
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/** 028 US10 (data-model.md *PlatformPasskey*): the WebAuthn credentials of platform administrators. */
export type PasskeyRow = NonNullable<Awaited<ReturnType<typeof findByCredentialId>>>;

export const listForAdmin = (adminId: string) => bypassPrisma.platformPasskey.findMany({ where: { platform_admin_id: adminId }, orderBy: { created_at: 'asc' } });

export const countForAdmin = (adminId: string) => bypassPrisma.platformPasskey.count({ where: { platform_admin_id: adminId } });

export const findByCredentialId = (credentialId: string) => bypassPrisma.platformPasskey.findUnique({ where: { credential_id: credentialId } });

export const findOwned = (id: string, adminId: string) => bypassPrisma.platformPasskey.findFirst({ where: { id, platform_admin_id: adminId } });

export interface NewPasskey {
  platform_admin_id: string;
  name: string;
  credential_id: string;
  public_key: Uint8Array;
  sign_count: number;
  backup_eligible: boolean;
  backup_state: boolean;
  transports: string[];
}

export const create = (data: NewPasskey) => bypassPrisma.platformPasskey.create({ data: { ...data, public_key: Buffer.from(data.public_key), sign_count: BigInt(data.sign_count) } });

export const touch = (id: string, signCount: number, backupState: boolean) =>
  bypassPrisma.platformPasskey.update({ where: { id }, data: { sign_count: BigInt(signCount), backup_state: backupState, last_used_at: new Date() } });

export const remove = async (id: string): Promise<void> => {
  await bypassPrisma.platformPasskey.delete({ where: { id } });
};
