import { badRequest, conflict, forbidden } from '../../shared/errors';
import { checkImage } from '../../shared/images';
import { inSupportSession } from '../../shared/request-context';
import * as audit from '../audit/audit.service';
import * as repo from './provider-assets.repository';
import { assetKinds, type AssetKind } from './provider-assets.repository';

type Actor = { id: string; organization_id: string; branch_id: string };
export type AssetSelection = { use_signature?: boolean; use_stamp?: boolean };

const availability = (row: Awaited<ReturnType<typeof repo.getAssets>>) =>
  ({ signature: !!row?.signature, stamp: !!row?.stamp });

const assertProvider = async (actor: Actor) => {
  if (inSupportSession() || !(await repo.isProvider(actor.id, actor.organization_id))) throw forbidden();
};

export const getAvailability = async (actor: Actor) => {
  await assertProvider(actor);
  return availability(await repo.getAssets(actor.id, actor.organization_id));
};

export const setAsset = async (actor: Actor, requestedKind: string, file: Buffer | null) => {
  await assertProvider(actor);
  const kind = assetKinds.find((value): value is AssetKind => value === requestedKind);
  if (!kind) throw badRequest('errors.validation_error');
  let value: string | null = null;
  if (file) {
    const { mime } = checkImage(file);
    if (file.length > 256 * 1024) throw badRequest('errors.provider_asset_size');
    value = `data:${mime};base64,${file.toString('base64')}`;
  }
  const row = await repo.changeAsset(actor.id, actor.organization_id, kind, value);
  await audit.record({
    organization_id: actor.organization_id, branch_id: actor.branch_id, user_id: actor.id,
    action: 'update', entity_type: 'user', entity_id: actor.id,
    description: `provider_document_asset:${kind}:${value ? 'saved' : 'removed'}`,
  });
  return availability(row);
};

/** Copy only the issuer's explicitly selected assets. Issued records never read the current version on reprint. */
export const selectedAssets = async (actor: Actor, selection: AssetSelection) => {
  if (!selection.use_signature && !selection.use_stamp) return undefined;
  if (inSupportSession()) throw forbidden();
  const row = await repo.getAssets(actor.id, actor.organization_id);
  const signature = selection.use_signature ? row?.signature : null;
  const stamp = selection.use_stamp ? row?.stamp : null;
  if ((selection.use_signature && !signature) || (selection.use_stamp && !stamp)) throw conflict('errors.provider_asset_missing');
  return { signature: signature ?? null, stamp: stamp ?? null };
};
