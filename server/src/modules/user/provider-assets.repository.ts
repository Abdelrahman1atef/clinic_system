import prisma from '../../config/db';

export const assetKinds = ['signature', 'stamp'] as const;
export type AssetKind = typeof assetKinds[number];

export const getAssets = (user_id: string, organization_id: string) =>
  prisma.providerDocumentAssets.findUnique({ where: { user_id, organization_id } });

export const isProvider = async (id: string, organization_id: string) =>
  (await prisma.user.findFirst({ where: { id, organization_id, is_provider: true }, select: { id: true } })) !== null;

export const changeAsset = (user_id: string, organization_id: string, kind: AssetKind, value: string | null) =>
  prisma.providerDocumentAssets.upsert({
    where: { user_id },
    create: { user_id, organization_id, [kind]: value },
    update: { [kind]: value },
  });
